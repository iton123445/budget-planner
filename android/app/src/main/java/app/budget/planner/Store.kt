package app.budget.planner

import android.content.Context
import android.util.AtomicFile
import android.util.Log
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

@Serializable
data class State(
    val site: String = "", val token: String? = null, val cursor: Long = 0,
    val records: Map<String, Record> = emptyMap(), val pending: Set<String> = emptySet()
)
data class SyncStatus(val text: String = "", val loggedOut: Boolean = false)
class ApiError(val status: Int, message: String) : Exception(message)

/** The browser does the same, so one password works in both. */
fun stretch(password: String, salt: String): String {
    val bytes = salt.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(PBEKeySpec(password.toCharArray(), bytes, 600_000, 256))
        .encoded.joinToString("") { "%02x".format(it) }
}

/** Every entry, kept in one file on the phone and synced with the site. */
object Store {
    private val json = Json { encodeDefaults = true; ignoreUnknownKeys = true }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val syncing = Mutex()
    private lateinit var file: AtomicFile
    private var written: State? = null
    private val _state = MutableStateFlow(State())
    private val _status = MutableStateFlow(SyncStatus())
    val state: StateFlow<State> = _state
    val status: StateFlow<SyncStatus> = _status

    fun init(context: Context) {
        val path = File(context.filesDir, "budget.json")
        file = AtomicFile(path)
        // Always read: after a crash while saving, this also brings back the last good copy.
        _state.value = try {
            json.decodeFromString<State>(file.readFully().decodeToString())
        } catch (e: FileNotFoundException) {
            State()
        } catch (e: IllegalArgumentException) {
            // Keep the unreadable file instead of writing over it.
            Log.e("Store", "Saved entries could not be read", e)
            path.copyTo(File(context.filesDir, "budget-unreadable.json"), overwrite = true)
            State()
        }
    }

    /** Changes show at once; the file is written right after, away from the screen. */
    private fun update(change: (State) -> State) {
        _state.update(change)
        scope.launch { write() }
    }

    /** False when the phone couldn't save. */
    @Synchronized private fun write(): Boolean {
        val latest = _state.value
        if (latest === written) return true
        val out = try { file.startWrite() } catch (e: IOException) { notSaved(e); return false }
        try {
            out.write(json.encodeToString(State.serializer(), latest).encodeToByteArray())
            file.finishWrite(out)
            written = latest
            return true
        } catch (e: IOException) {
            file.failWrite(out)
            notSaved(e)
            return false
        }
    }
    private fun notSaved(e: IOException) {
        Log.e("Store", "Could not save", e)
        _status.value = SyncStatus("This phone couldn\u2019t save your last entry. Free up some space, and stay online so it reaches your account.")
    }

    private fun putAll(entries: List<Record>) {
        update { s ->
            val next = entries.map { it.copy(updatedAt = maxOf(System.currentTimeMillis(), (s.records[it.id]?.updatedAt ?: 0) + 1)) }
            s.copy(records = s.records + next.associateBy { it.id }, pending = s.pending + next.map { it.id })
        }
        syncSoon()
    }
    fun put(type: String, id: String = UUID.randomUUID().toString(), deleted: Boolean = false, data: JsonObject) = putAll(listOf(Record(id, type, 0, deleted, data)))
    fun restore(saved: List<Record>): Int {
        val back = toRestore(_state.value.records, saved)
        if (back.isNotEmpty()) putAll(back)
        return back.size
    }
    fun remove(r: Record) = put(r.type, r.id, true, r.data)
    fun syncSoon() { scope.launch { sync() } }

    suspend fun sync() = syncing.withLock {
        if (_state.value.token == null) return@withLock
        val result = try {
            do {
                val before = _state.value
                val sent = before.pending.take(500).mapNotNull { before.records[it] }
                val out = post("sync", buildJsonObject {
                    put("since", before.cursor)
                    put("changes", json.encodeToJsonElement(sent))
                })
                val news = json.decodeFromJsonElement<List<Record>>(out.getValue("changes"))
                update { s ->
                    if (s.token != before.token) return@update s
                    // An entry edited again while it was being sent stays pending.
                    val pending = s.pending - sent.filter { s.records[it.id]?.updatedAt == it.updatedAt }.map { it.id }.toSet()
                    s.copy(pending = pending, cursor = out.getValue("cursor").jsonPrimitive.long,
                        records = s.records + news.filter { it.id !in pending }.associateBy { it.id })
                }
            } while (_state.value.token != null && _state.value.pending.isNotEmpty())
            SyncStatus()
        } catch (e: ApiError) {
            if (e.status == 401) SyncStatus("Please log in again to sync. Your entries are safe on this phone.", true) else SyncStatus(e.message!!)
        } catch (e: IOException) {
            if (write()) SyncStatus("You\u2019re offline. Entries are saved here and will sync later.") else _status.value
        }
        // Logged out meanwhile: nothing left to report on.
        if (_state.value.token != null) _status.value = result
    }

    suspend fun login(address: String, password: String) = withContext(Dispatchers.IO) {
        val typed = address.trim().trimEnd('/')
        val site = if ("://" in typed) typed else "https://$typed"
        require(site.startsWith("https://", true) || site.startsWith("http://", true)) { "Not a website address" }
        val old = _state.value
        if (old.token != null && old.site != site) throw ApiError(0, "Log out before using a different site.")
        val status = request(site, "status", null, null)
        val salt = status["salt"]?.jsonPrimitive?.contentOrNull
            ?: throw ApiError(0, "Set up your planner on the website first, then log in here.")
        val token = request(site, "login", buildJsonObject { put("key", stretch(password, salt)) }, null).getValue("token").jsonPrimitive.content
        update { it.copy(site = site, token = token) }
        _status.value = SyncStatus()
        syncSoon() // In Store's own scope: the login screen and its scope end as soon as there is a token.
    }

    suspend fun logout() = withContext(NonCancellable + Dispatchers.IO) {
        try { post("logout", buildJsonObject {}) } catch (e: IOException) { Log.w("Store", e) } catch (e: ApiError) { Log.w("Store", e) }
        update { State(site = it.site) }
        _status.value = SyncStatus()
    }

    private suspend fun post(path: String, body: JsonObject) = _state.value.let { request(it.site, path, body, it.token) }

    private suspend fun request(site: String, path: String, body: JsonObject?, token: String?): JsonObject = withContext(Dispatchers.IO) {
        val http = URL("$site/api/$path").openConnection() as HttpURLConnection
        try {
            http.connectTimeout = 15_000
            http.readTimeout = 30_000
            token?.let { http.setRequestProperty("Authorization", "Bearer $it") }
            if (body != null) {
                http.doOutput = true
                http.setRequestProperty("Content-Type", "application/json")
                http.outputStream.use { it.write(body.toString().encodeToByteArray()) }
            }
            val ok = http.responseCode in 200..299
            val text = (if (ok) http.inputStream else http.errorStream)?.use { it.readBytes().decodeToString() } ?: ""
            val out = try { json.parseToJsonElement(text) as? JsonObject } catch (e: IllegalArgumentException) { null }
            if (!ok) throw ApiError(http.responseCode, out?.get("error")?.jsonPrimitive?.contentOrNull ?: "Something went wrong. Try again.")
            out ?: throw ApiError(0, "That address isn\u2019t a budget planner.")
        } finally { http.disconnect() }
    }
}
