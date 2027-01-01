package app.budget.planner

import android.Manifest
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.input.nestedscroll.nestedScroll
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import java.io.IOException
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.roundToLong
import kotlin.math.sin

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Look.load(this)
        enableEdgeToEdge()
        setContent { BudgetTheme { Surface(Modifier.fillMaxSize()) { Root() } } }
    }
    override fun onStart() { super.onStart(); Store.syncSoon() }
}

/** "categories" are the user's own, "hidden" the usual ones they removed. */
fun settingList(records: List<Record>, key: String) = (records.live("settings").firstOrNull()?.data?.get(key) as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
/** The categories to choose from, in the user's own order. New ones come last. */
fun categories(records: List<Record>): List<String> {
    val order = settingList(records, "order")
    return (CATEGORIES.keys.toList() - settingList(records, "hidden").toSet() + settingList(records, "categories")).sortedBy { order.indexOf(it).let { i -> if (i < 0) order.size else i } }
}
/** Icons to pick for a category or bill, with the names read out for them. The website has the same ones. */
val ICONS = linkedMapOf(
    "paw-print" to ("Pets" to R.drawable.ic_paw_print), "graduation-cap" to ("School" to R.drawable.ic_graduation_cap), "book-open" to ("Books" to R.drawable.ic_book_open), "car" to ("Car" to R.drawable.ic_car), "fuel" to ("Fuel" to R.drawable.ic_fuel),
    "plane" to ("Travel" to R.drawable.ic_plane), "gift" to ("Gifts" to R.drawable.ic_gift), "smartphone" to ("Phone" to R.drawable.ic_smartphone), "laptop" to ("Laptop" to R.drawable.ic_laptop), "tv" to ("TV" to R.drawable.ic_tv),
    "wifi" to ("Internet" to R.drawable.ic_wifi), "zap" to ("Electricity" to R.drawable.ic_zap), "droplet" to ("Water" to R.drawable.ic_droplet), "flame" to ("Gas" to R.drawable.ic_flame), "house" to ("Home" to R.drawable.ic_house),
    "shirt" to ("Clothes" to R.drawable.ic_shirt), "dumbbell" to ("Gym" to R.drawable.ic_dumbbell), "gamepad-2" to ("Games" to R.drawable.ic_gamepad_2), "coffee" to ("Coffee" to R.drawable.ic_coffee), "baby" to ("Baby" to R.drawable.ic_baby),
    "heart" to ("Heart" to R.drawable.ic_heart), "pill" to ("Medicine" to R.drawable.ic_pill), "shield" to ("Insurance" to R.drawable.ic_shield), "credit-card" to ("Card" to R.drawable.ic_credit_card), "landmark" to ("Bank" to R.drawable.ic_landmark),
    "briefcase" to ("Work" to R.drawable.ic_briefcase), "scissors" to ("Haircut" to R.drawable.ic_scissors), "wrench" to ("Repairs" to R.drawable.ic_wrench), "utensils" to ("Food" to R.drawable.ic_utensils), "bus" to ("Transport" to R.drawable.ic_bus),
    "shopping-bag" to ("Shopping" to R.drawable.ic_shopping_bag), "heart-pulse" to ("Health" to R.drawable.ic_heart_pulse), "party-popper" to ("Fun" to R.drawable.ic_party_popper), "users" to ("Family" to R.drawable.ic_users), "piggy-bank" to ("Savings" to R.drawable.ic_piggy_bank),
    "wallet" to ("Money" to R.drawable.ic_wallet))
fun pickedIcon(name: String?): Int? = ICONS[name]?.second
fun iconNames(records: List<Record>) = (records.live("settings").firstOrNull()?.data?.get("icons") as? JsonObject) ?: JsonObject(emptyMap())
fun categoryIcon(name: String, records: List<Record>) = pickedIcon((iconNames(records)[name] as? JsonPrimitive)?.contentOrNull) ?: CATEGORIES[name] ?: R.drawable.ic_tag
val CATEGORIES = linkedMapOf("Food" to R.drawable.ic_utensils, "Transport" to R.drawable.ic_bus, "Shopping" to R.drawable.ic_shopping_bag,
    "Health" to R.drawable.ic_heart_pulse, "Fun" to R.drawable.ic_party_popper, "Family" to R.drawable.ic_users, "Other" to R.drawable.ic_ellipsis)
private val TABS = linkedMapOf("Home" to R.drawable.ic_house, "Bills" to R.drawable.ic_receipt_text, "Money" to R.drawable.ic_wallet,
    "Savings" to R.drawable.ic_piggy_bank, "Settings" to R.drawable.ic_settings)

@Composable
private fun Root() {
    val state by Store.state.collectAsState()
    val status by Store.status.collectAsState()
    var greet by remember { mutableStateOf(false) }
    if (state.token == null || status.loggedOut) Login(state, status) { greet = true } else Planner(state, status, greet) { greet = false }
}

/** One piece of the logo: its shape on a 54 by 54 grid, its middle, and where it waits before jumping in. */
private class Piece(val color: Color, val path: String, val middle: Offset, val from: Offset, val turn: Float, val delay: Float)
private val LOGO = listOf(
    Piece(Color.White, "M5 0h4a5 5 0 0 1 5 5v44a5 5 0 0 1-5 5h-4a5 5 0 0 1-5-5v-44a5 5 0 0 1 5-5z", Offset(7f, 27f), Offset(-30f, 34f), -70f, 300f),
    Piece(Color(0xFFF6C044), "M22 0h9.5a12.5 12.5 0 0 1 0 25h-9.5a4 4 0 0 1-4-4v-17a4 4 0 0 1 4-4z", Offset(31f, 12.5f), Offset(38f, -26f), 95f, 400f),
    Piece(Color(0xFF3FCF8E), "M22 29h19.5a12.5 12.5 0 0 1 0 25h-19.5a4 4 0 0 1-4-4v-17a4 4 0 0 1 4-4z", Offset(36f, 41.5f), Offset(34f, 30f), -120f, 500f))

private val LOGO_PATHS by lazy { LOGO.map { PathParser().parsePathString(it.path).toPath().asAndroidPath() } }
/** The logo for pictures and videos. [jump] says how far each piece is, from 0 (apart) to 1 (in place). */
fun drawLogo(canvas: android.graphics.Canvas, x: Float, y: Float, scale: Float, colors: List<Int>? = null, jump: (Int) -> Float) {
    val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
    LOGO.forEachIndexed { i, piece ->
        val done = jump(i)
        val left = (1 - done) * (1 - done) * (1 - done)
        canvas.save()
        canvas.translate(x, y)
        canvas.scale(scale, scale)
        canvas.translate(piece.from.x * left, piece.from.y * left)
        canvas.rotate(piece.turn * left, piece.middle.x, piece.middle.y)
        paint.color = colors?.get(i) ?: piece.color.toArgb()
        paint.alpha = (255 * (done * 3).coerceAtMost(1f)).toInt()
        canvas.drawPath(LOGO_PATHS[i], paint)
        canvas.restore()
    }
}

/** The pieces wait apart, then jump together. It repeats every 8 seconds unless [still], and on a tap; the phone's own "remove animations" setting skips it. */
@Composable
private fun Logo(modifier: Modifier, still: Boolean) {
    val quiet by rememberUpdatedState(still)
    var plays by remember { mutableIntStateOf(0) }
    val time = remember { Animatable(0f) }
    val shapes = remember { LOGO.map { PathParser().parsePathString(it.path).toPath() } }
    val brand = colorResource(R.color.brand)
    LaunchedEffect(plays) {
        while (true) {
            time.snapTo(0f)
            time.animateTo(1800f, tween(1800, easing = LinearEasing))
            do delay(8_000) while (quiet)
        }
    }
    Canvas(modifier.size(88.dp).clickable(remember { MutableInteractionSource() }, null, onClickLabel = "Play the logo animation") { plays++ }) {
        val ms = time.value
        val unit = size.width / 108f
        val landed = ((ms - 1400f) / 400f).coerceIn(0f, 1f)
        val squash = sin(landed * 2f * PI.toFloat()) * .08f * (1f - landed)
        withTransform({ scale(1f + squash, 1f - squash) }) {
            val grown = EaseOutBack.transform((ms / 450f).coerceIn(0f, 1f))
            withTransform({ scale(grown, grown) }) { drawRoundRect(brand, cornerRadius = CornerRadius(25f * unit)) }
            LOGO.forEachIndexed { i, piece ->
                val at = ((ms - piece.delay) / 1000f).coerceIn(0f, 1f)
                val shown = (at / .25f).coerceIn(0f, 1f)
                val jump = ((at - .35f) / .65f).coerceIn(0f, 1f)
                val left = 1f - EaseOutBack.transform(jump)
                withTransform({
                    scale(unit, unit, Offset.Zero)
                    translate(24.3f, 24.3f)
                    scale(1.1f, 1.1f, Offset.Zero)
                    translate(piece.from.x * left, piece.from.y * left - 30f * sin(jump * PI.toFloat()))
                    rotate(piece.turn * left, piece.middle)
                    scale(shown, shown, piece.middle)
                }) { drawPath(shapes[i], piece.color) }
            }
        }
    }
}

@Composable
private fun Login(state: State, status: SyncStatus, loggingIn: () -> Unit) {
    var site by rememberSaveable { mutableStateOf(state.site.ifEmpty { BuildConfig.SITE_URL }) }
    var name by rememberSaveable { mutableStateOf(state.user?.name ?: "") }
    var password by remember { mutableStateOf("") }
    var removing by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    var typing by remember { mutableStateOf(false) }
    // After too many wrong passwords: the username that has to wait, until when, and the seconds left.
    var lockedName by rememberSaveable { mutableStateOf("") }
    var lockedUntil by rememberSaveable { mutableStateOf(0L) }
    var left by remember { mutableStateOf(0L) }
    LaunchedEffect(lockedUntil) {
        if (lockedUntil <= 0) return@LaunchedEffect
        while (true) {
            val ms = lockedUntil - System.currentTimeMillis()
            left = (ms + 999).coerceAtLeast(0) / 1000
            if (left <= 0) break
            delay((ms % 1000).let { if (it == 0L) 1000 else it })
        }
        if (name.trim().lowercase() == lockedName) problem = ""
        lockedUntil = -1 // Waited long enough.
    }
    val waiting = left > 0 && name.trim().lowercase() == lockedName
    val canSubmit = !busy && !waiting && site.isNotBlank() && name.isNotBlank() && password.isNotEmpty()
    val submit: () -> Unit = {
        busy = true; problem = ""; loggingIn(); focus.clearFocus()
        scope.launch {
            try { Store.login(site, name.trim(), password) }
            catch (e: ApiError) {
                problem = e.message!!
                if (e.wait > 0) { lockedName = name.trim().lowercase(); lockedUntil = System.currentTimeMillis() + e.wait * 1000L }
            }
            catch (e: IOException) { problem = "The planner could not be reached. Check your connection." }
            catch (e: IllegalArgumentException) { problem = "That website address doesn\u2019t look right." }
            busy = false
        }
    }
    Column(Modifier.fillMaxSize().onFocusChanged { typing = it.hasFocus }.systemBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(24.dp), Arrangement.spacedBy(16.dp, Alignment.CenterVertically)) {
        Logo(Modifier.align(Alignment.CenterHorizontally), still = typing)
        Text("Budget planner", Modifier.fillMaxWidth(), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        Text(if (status.loggedOut) status.text else "Log in with your username and password.", Modifier.fillMaxWidth(), color = LocalPalette.current.muted, textAlign = TextAlign.Center)
        // Only a build without its own website has to ask for one.
        if (BuildConfig.SITE_URL.isEmpty()) OutlinedTextField(site, { site = it }, Modifier.fillMaxWidth().testTag("site"), label = { Text("Website address") }, singleLine = true, shape = RoundedCornerShape(12.dp),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next))
        OutlinedTextField(name, { name = it.take(30) }, Modifier.fillMaxWidth().testTag("name"), label = { Text("Username") }, singleLine = true, shape = RoundedCornerShape(12.dp),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Next))
        OutlinedTextField(password, { password = it }, Modifier.fillMaxWidth().testTag("password"), label = { Text("Password") }, singleLine = true, shape = RoundedCornerShape(12.dp),
            visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { if (canSubmit) submit() }))
        if (problem.isNotEmpty()) Text(problem, color = MaterialTheme.colorScheme.error)
        else if (lockedUntil == -1L && !busy) Text("You can try to log in again now.", color = LocalPalette.current.good)
        Button(submit, Modifier.fillMaxWidth().height(52.dp), enabled = canSubmit) { Text(if (busy) "Logging in\u2026" else if (waiting) "Try again in " + (if (left >= 3600) "%d:%02d:%02d".format(java.util.Locale.ROOT, left / 3600, left / 60 % 60, left % 60) else if (left < 60) "$left" else "%d:%02d".format(java.util.Locale.ROOT, left / 60, left % 60)) else "Log in") }
        if (state.token != null) TextButton({ removing = true }, Modifier.fillMaxWidth()) { Text("Remove ${state.user?.name ?: "this account"} from this phone", color = MaterialTheme.colorScheme.error) }
    }
    if (removing) AlertDialog({ removing = false }, title = { Text("Remove this account from this phone?") },
        text = { Text(if (state.pending.isEmpty()) "Its entries stay in the account." else "Entries not synced yet (${state.pending.size}) will be lost.") },
        confirmButton = { TextButton({ removing = false; name = ""; scope.launch { Store.logout() } }) { Text("Remove") } }, dismissButton = { TextButton({ removing = false }) { Text("Cancel") } })
}

/** GOOD: saved or money in. WARN: deleted or money out. INFO: moved around or undone. */
enum class Tone { GOOD, WARN, INFO }
private class Note(override val message: String, val icon: Int, val tone: Tone, canUndo: Boolean) : SnackbarVisuals {
    override val actionLabel = if (canUndo) "Undo" else null
    override val withDismissAction = false
    override val duration = SnackbarDuration.Short
}

@Composable
private fun NoteBar(data: SnackbarData) {
    val p = LocalPalette.current
    val note = data.visuals as? Note
    val (bg, ink) = when (note?.tone) { Tone.WARN -> p.warnBg to p.warn; Tone.INFO -> p.tile to p.accent; else -> p.goodBg to p.good }
    Snackbar(Modifier.padding(12.dp), action = data.visuals.actionLabel?.let { { TextButton(data::performAction) { Text(it, color = p.bg, fontWeight = FontWeight.Bold) } } }, shape = RoundedCornerShape(16.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(36.dp).background(bg, RoundedCornerShape(12.dp)), Alignment.Center) { Icon(painterResource(note?.icon ?: R.drawable.ic_check), null, Modifier.size(20.dp), tint = ink) }
            Text(data.visuals.message)
        }
    }
}

/** True in an earlier month that only shows what happened, until someone chooses to edit it. */
private val LocalViewOnly = compositionLocalOf { false }

/** What every screen can do. Each change says what happened. */
class Actions(val open: (Form) -> Unit, val go: (String) -> Unit, private val month: () -> String, private val setMonth: (String) -> Unit, val backup: () -> Unit, val restore: () -> Unit, val clear: (String?) -> Unit,
              private val stamp: (String) -> Unit, private val show: (String, Int, Tone, (() -> Unit)?) -> Unit) {
    private fun now() = Store.state.value.records
    private fun removeId(id: String) { now()[id]?.let { if (!it.deleted) Store.remove(it) } }
    fun say(text: String, icon: Int = R.drawable.ic_check, tone: Tone = Tone.GOOD, undo: (() -> Unit)? = null) = show(text, icon, tone, undo)

    /** Saves an entry and says so. Undo puts back what was there before. */
    fun save(type: String, id: String?, text: String, icon: Int, data: JsonObject, tone: Tone = Tone.GOOD) {
        val key = id ?: newId()
        // A planned salary isn't stored until it changes, so look it up in the schedule.
        val old = now()[key]?.takeIf { !it.deleted }
            ?: if (type == "income" && id != null && ":" in id) incomeFor(now().values.toList(), monthOf(id.substringAfterLast(':'))).find { it.id == id } else null
        Store.put(type, key, data = data)
        say(text, icon, tone) { if (old != null) Store.put(old.type, old.id, data = old.data) else removeId(key) }
    }
    private fun freeNow(date: String, money: Money): String {
        if (monthOf(date) != monthOf(today())) return ""
        val free = summary(now().values.toList(), monthOf(today())).free
        return if (free < 0) " You\u2019re short by ${money(-free)}." else " Free to spend: ${money(free)}."
    }
    fun showMonth(m: String) {
        if (m == month()) return
        setMonth(m)
        val records = now().values.toList()
        val received = summary(records, m).received
        say((if (m == monthOf(today())) "Back to this month" else "Now showing") + ": ${monthName(m)}." + if (received > 0) " ${Money(records)(received)} received." else " No money received.", R.drawable.ic_calendar, Tone.INFO)
    }
    fun receive(r: Record, money: Money) {
        fun mark(received: Boolean) = Store.put("income", r.id, data = JsonObject(r.data + ("received" to JsonPrimitive(received))))
        mark(true)
        val salary = r.flag("salary")
        say("${if (salary) "Salary of " else ""}${money(r.cents)} received.${freeNow(r.date, money)}", if (salary) R.drawable.ic_wallet else R.drawable.ic_arrow_down_left) { mark(false) }
    }
    fun spend(cents: Long, category: String, date: String, money: Money) {
        val id = newId()
        Store.put("expense", id, data = buildJsonObject { put("cents", cents); put("category", category); put("note", ""); put("date", date) })
        say("${money(cents)} spent on $category.${freeNow(date, money)}", categoryIcon(category, now().values.toList()), Tone.WARN) { removeId(id) }
    }
    fun leftover(month: String, cents: Long, save: Boolean, money: Money) {
        val moved = newId()
        if (save) Store.put("saving", moved, data = buildJsonObject { put("cents", cents); put("date", lastDay(month)); put("leftover", true) })
        Store.put("rollover", "rollover:$month", data = buildJsonObject { put("choice", if (save) "save" else "carry") })
        say("${money(cents)} ${if (save) "moved to savings" else "carried over to this month"}.", if (save) R.drawable.ic_piggy_bank else R.drawable.ic_check) { removeId("rollover:$month"); removeId(moved) }
    }
    fun putAside(due: SavingDue, money: Money) = save("saving", null, "${money(due.cents)} saved. Keep it up!", R.drawable.ic_piggy_bank,
        buildJsonObject { put("cents", due.cents); put("date", today()); put("leftover", false) })
    fun seenRecap(end: String) = Store.put("rollover", "recap:$end", data = buildJsonObject { put("choice", "skip") })
    fun skipSaving(due: SavingDue) {
        val ids = due.skip.map { "saveskip:$it" }
        ids.forEach { Store.put("rollover", it, data = buildJsonObject { put("choice", "skip") }) }
        say("Skipped. Nothing was saved.", R.drawable.ic_piggy_bank, Tone.INFO) { ids.forEach(::removeId) }
    }
    fun togglePaid(d: Due, money: Money) {
        val id = d.paymentId ?: "${d.billId}:${d.month}"
        if (d.paidOn != null) {
            val old = now()[id]
            removeId(id)
            say("${d.name} is unpaid again.", R.drawable.ic_undo_2, Tone.INFO) { if (old != null) Store.put(old.type, old.id, data = old.data) }
            return
        }
        Store.put("payment", id, data = buildJsonObject { put("billId", d.billId); put("name", d.name); put("cents", d.cents); put("month", d.month); put("paidOn", today()) })
        val records = now().values.toList()
        stamp(d.name)
        val plan = plans(records).find { it.billId == d.billId }
        val more = if (plan != null) (if (plan.left > 0) " ${plural(plan.left, "month")} left. Keep it up!" else " That was the last one. Fully paid, well done!")
            else if (billsFor(records, monthOf(today())).all { it.paidOn != null }) " Every bill this month is paid. Keep it up!" else ""
        say("${d.name} is paid: ${money(d.cents)}.$more") { removeId(id) }
    }
    fun delete(r: Record, text: String) {
        Store.remove(r)
        say(text, R.drawable.ic_trash_2, Tone.WARN) { Store.put(r.type, r.id, data = r.data) }
    }
}

@Composable
private fun Planner(state: State, status: SyncStatus, greet: Boolean, greeted: () -> Unit) {
    val records = remember(state.records) { state.records.values.toList() }
    val money = remember(records) { Money(records) }
    var tab by rememberSaveable { mutableStateOf("Home") }
    var month by rememberSaveable { mutableStateOf(monthOf(today())) }
    // The earlier month being changed. Leaving that month ends it.
    var editing by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(month) { if (editing != month) editing = "" }
    // Screens visited, as "tab month", so Back returns to them. Each also keeps how far it was scrolled.
    var trail by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var cameFrom by rememberSaveable { mutableStateOf("") }
    val places = rememberSaveableStateHolder()
    /** [shortcut]: opened from a card on another screen, so it starts at the top and offers a way back. */
    fun go(to: String, shortcut: Boolean) {
        if (to == tab) return
        if (shortcut) places.removeState("$to $month")
        trail = trail.filter { it.substringBefore(' ') != tab } + "$tab $month"
        cameFrom = if (shortcut) tab else ""
        tab = to
    }
    fun back() {
        val last = trail.lastOrNull() ?: "Home $month"
        trail = trail.dropLast(1)
        cameFrom = ""
        tab = last.substringBefore(' '); month = last.substringAfter(' ')
    }
    var form by remember { mutableStateOf<Form?>(null) }
    var picking by remember { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    fun show(text: String, icon: Int, tone: Tone, undo: (() -> Unit)?) {
        scope.launch {
            snackbar.currentSnackbarData?.dismiss()
            if (snackbar.showSnackbar(Note(text, icon, tone, undo != null)) == SnackbarResult.ActionPerformed && undo != null) {
                undo()
                show("Undone.", R.drawable.ic_undo_2, Tone.INFO, null)
            }
        }
    }
    fun message(text: String, good: Boolean = true) = show(text, if (good) R.drawable.ic_check else R.drawable.ic_ellipsis, if (good) Tone.GOOD else Tone.WARN, null)
    var restoring by remember { mutableStateOf<List<Record>?>(null) }
    val saveFile = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) scope.launch {
            val saved = withContext(Dispatchers.IO) {
                try {
                    context.contentResolver.openOutputStream(uri, "wt")!!.use { it.write(makeBackup(Store.state.value.records.values).encodeToByteArray()) }
                    true
                } catch (e: IOException) { android.util.Log.e("Backup", "Could not write", e); false }
            }
            message(if (saved) "Backup saved. Keep it somewhere private." else "The backup could not be saved there. Try another folder.", saved)
        }
    }
    val openFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            try { restoring = withContext(Dispatchers.IO) { readBackup(context.contentResolver.openInputStream(uri)!!.use { it.readBytes().decodeToString() }) } }
            catch (e: BadBackup) { message(e.message!!, false) }
            catch (e: IOException) { message("That file could not be opened.", false) }
        }
    }
    restoring?.let { saved ->
        AlertDialog({ restoring = null }, title = { Text("Restore this backup?") }, text = { Text("Entries in it replace the ones here. Anything you added since then stays.") },
            confirmButton = { TextButton({
                restoring = null
                val n = Store.restore(saved)
                message(if (n == 0) "Everything in this backup is already here." else if (n == 1) "1 entry restored." else "$n entries restored.")
            }) { Text("Restore") } }, dismissButton = { TextButton({ restoring = null }) { Text("Cancel") } })
    }
    // The bill just paid, and a number so paying the same one again stamps again.
    var stamped by remember { mutableStateOf<Pair<String, Int>?>(null) }
    val actions = remember {
        Actions({ form = it }, { go(it, true) }, { month }, { month = it }, backup = { saveFile.launch("budget-backup-${today()}.json") },
            restore = { openFile.launch(arrayOf("application/json", "application/octet-stream", "text/plain")) }, clear = { period ->
                scope.launch {
                    val everywhere = Store.clear { clearing(it, period, today(), JsonObject(settingsOf(emptyList()) + ("currency" to settingsOf(it).getValue("currency")))) }
                    context.getSystemService(android.app.NotificationManager::class.java).cancelAll()
                    show((if (period == null) "All data cleared. You can start fresh." else "${periodName(period)} is cleared.") + if (everywhere) "" else " Your account and other devices will follow when you\u2019re online.", R.drawable.ic_trash_2, Tone.WARN, null)
                }
            }, stamp = { stamped = it to (stamped?.second ?: 0) + 1 }, show = ::show)
    }
    LaunchedEffect(Unit) { if (greet) { greeted(); actions.say("Welcome back.") } }
    if (Build.VERSION.SDK_INT >= 33) {
        val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
        LaunchedEffect(Unit) { ask.launch(Manifest.permission.POST_NOTIFICATIONS) }
    }
    BackHandler(tab != "Home" || trail.isNotEmpty()) { back() }

    Scaffold(snackbarHost = { SnackbarHost(snackbar) { NoteBar(it) } }, bottomBar = {
        NavigationBar { TABS.forEach { (name, icon) -> NavigationBarItem(tab == name, { go(name, false) }, { Icon(painterResource(icon), null) }, label = { Text(name, maxLines = 1, fontSize = 12.sp, letterSpacing = 0.sp, fontWeight = if (tab == name) FontWeight.Bold else FontWeight.Medium) }) } }
    }) { inside ->
        Column(Modifier.padding(inside).consumeWindowInsets(inside).imePadding().fillMaxSize().wrapContentWidth().widthIn(max = 640.dp).fillMaxWidth()) {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f).clip(RoundedCornerShape(8.dp)).clickable(onClickLabel = "Choose another month") { picking = true }.heightIn(min = 48.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                    Text(monthName(month), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    Icon(painterResource(R.drawable.ic_chevron_right), null, Modifier.size(22.dp).rotate(90f), tint = LocalPalette.current.accent)
                }
                IconButton({ actions.showMonth(addMonths(month, -1)) }) { Icon(painterResource(R.drawable.ic_chevron_left), "Previous month") }
                IconButton({ actions.showMonth(addMonths(month, 1)) }, enabled = month < monthOf(today())) { Icon(painterResource(R.drawable.ic_chevron_right), "Next month") }
            }
            if (status.text.isNotEmpty()) Text(status.text, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), color = LocalPalette.current.muted)
            if (cameFrom.isNotEmpty()) TextButton({ back() }, Modifier.padding(start = 8.dp)) {
                Icon(painterResource(R.drawable.ic_chevron_left), null, Modifier.size(20.dp)); Spacer(Modifier.width(4.dp)); Text("Back to $cameFrom", fontWeight = FontWeight.SemiBold)
            }
            if (editing == month && month < monthOf(today()) && tab != "Settings") PastBar(month, true, { editing = "" }, { actions.showMonth(monthOf(today())) }, Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
            AnimatedContent(tab to month, Modifier.fillMaxSize(), transitionSpec = {
                val side = targetState.second.compareTo(initialState.second)
                if (side == 0) fadeIn() togetherWith fadeOut()
                else (slideInHorizontally { if (side > 0) it / 4 else -it / 4 } + fadeIn()) togetherWith (slideOutHorizontally { if (side > 0) -it / 4 else it / 4 } + fadeOut())
            }, label = "screen") { (shown, m) ->
                val viewOnly = m < monthOf(today()) && editing != m && shown != "Settings"
                CompositionLocalProvider(LocalViewOnly provides viewOnly) { places.SaveableStateProvider("$shown $m") {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(20.dp, 12.dp, 20.dp, 32.dp)) {
                    if (viewOnly) item("past") { PastBar(m, false, { editing = m }, { actions.showMonth(monthOf(today())) }, Modifier.padding(bottom = 16.dp)) }
                    when (shown) {
                        "Home" -> home(records, m, money, actions)
                        "Bills" -> bills(records, m, money, actions)
                        "Money" -> moneyScreen(records, m, money, actions)
                        "Savings" -> savings(records, m, money, actions)
                        else -> settings(records, state.pending.size, state.user, money, actions) { scope.launch { Store.logout() }; android.widget.Toast.makeText(context, "You\u2019re logged out.", android.widget.Toast.LENGTH_SHORT).show() }
                    }
                }
                } }
            }
        }
    }
    stamped?.let { now -> key(now.second) { Stamp(now.first) { if (stamped == now) stamped = null } } }
    if (picking) MonthPicker(records, month, { picking = false }) { actions.showMonth(it); picking = false }
    val start = if (month == monthOf(today())) today() else "$month-01"
    form?.let { f -> key(f) { FormSheet(f, records, start, { form = null }, actions) } }
}

/** A rubber stamp when a bill gets paid. Taps go through it, and screen readers hear the message below instead. */
@Composable
private fun Stamp(name: String, done: () -> Unit) {
    val time = remember { Animatable(0f) }
    LaunchedEffect(Unit) { time.animateTo(1f, tween(1500, easing = LinearEasing)); done() }
    fun between(from: Float, to: Float, a: Float, b: Float) = a + (b - a) * ((time.value - from) / (to - from)).coerceIn(0f, 1f)
    val green = Color(0xFF1F9D6B)
    Box(Modifier.fillMaxSize().clearAndSetSemantics { testTag = "stamp" }, Alignment.Center) {
        Column(Modifier.graphicsLayer {
            val t = time.value
            alpha = if (t < .78f) between(0f, .16f, 0f, 1f) else between(.78f, 1f, 1f, 0f)
            rotationZ = between(0f, .16f, -22f, -12f)
            val size = if (t < .16f) between(0f, .16f, 2.6f, .94f) else if (t < .24f) between(.16f, .24f, .94f, 1.03f) else between(.24f, .3f, 1.03f, 1f)
            scaleX = size; scaleY = size
        }.widthIn(max = 300.dp).background(Color(0xF0FFFDF6), RoundedCornerShape(18.dp)).border(6.dp, green, RoundedCornerShape(18.dp)).padding(12.dp).border(2.dp, green, RoundedCornerShape(8.dp)).padding(28.dp, 6.dp, 28.dp, 12.dp),
            horizontalAlignment = Alignment.CenterHorizontally) {
            Text("Paid", color = Color(0xFF14654A), fontSize = 60.sp, lineHeight = 66.sp, fontWeight = FontWeight.ExtraBold)
            Text(name, color = Color(0xFF14654A), fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

private fun periodName(period: String) = if (period.length == 4) period else monthName(period)

/** All twelve months of a year. Months that haven't started can't be opened. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MonthPicker(records: List<Record>, month: String, close: () -> Unit, choose: (String) -> Unit) {
    val p = LocalPalette.current
    val now = monthOf(today())
    var year by remember { mutableIntStateOf(month.take(4).toInt()) }
    val used = remember(records) { usedMonths(records).toSet() }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.nestedScroll(KeepSheetStill).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 24.dp), Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton({ year-- }, enabled = year > 2000) { Icon(painterResource(R.drawable.ic_chevron_left), "Previous year") }
                Text("$year", Modifier.weight(1f), textAlign = TextAlign.Center, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                IconButton({ year++ }, enabled = year < now.take(4).toInt()) { Icon(painterResource(R.drawable.ic_chevron_right), "Next year") }
            }
            for (row in (1..12).chunked(4)) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (n in row) {
                    val m = "%04d-%02d".format(java.util.Locale.ROOT, year, n)
                    val chosen = m == month
                    Button({ choose(m) }, Modifier.weight(1f).height(60.dp).semantics { contentDescription = monthName(m) + if (m in used) ", has entries" else "" }, enabled = m <= now,
                        shape = RoundedCornerShape(14.dp), contentPadding = PaddingValues(0.dp), colors = ButtonDefaults.buttonColors(if (chosen) p.ink else p.bg, if (chosen) p.bg else p.ink)) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(shortMonth(m))
                            Box(Modifier.padding(top = 4.dp).size(6.dp).background(if (m in used) p.free else Color.Transparent, RoundedCornerShape(3.dp)))
                        }
                    }
                }
            }
            Button({ choose(now) }, Modifier.fillMaxWidth().padding(top = 8.dp)) { Text("This month") }
        }
    }
}

/* ---------- pieces ---------- */
@Composable
private fun PastBar(month: String, editing: Boolean, edit: (Boolean) -> Unit, back: () -> Unit, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    val now = monthOf(today())
    Column(modifier.fillMaxWidth().background(if (editing) p.warnBg else p.panel, RoundedCornerShape(20.dp)).border(1.dp, if (editing) p.warn else p.line, RoundedCornerShape(20.dp)).padding(16.dp), Arrangement.spacedBy(10.dp)) {
        Column {
            Text(if (editing) "You\u2019re editing ${monthName(month)}" else "You\u2019re viewing ${monthName(month)}", fontWeight = FontWeight.Bold)
            Text(if (editing) "The current month is ${monthName(now)}." else "View only, so nothing changes by mistake.", fontSize = 15.sp, lineHeight = 21.sp)
        }
        ButtonPair(if (editing) "Done editing" else "Edit ${shortMonth(month)} ${month.take(4)}", { edit(!editing) }, "Back to ${shortMonth(now)} ${now.take(4)}", back)
    }
}

@Composable
private fun Title(text: String, action: String? = null, onAction: () -> Unit = {}) = Row(Modifier.fillMaxWidth().padding(top = 28.dp, bottom = 4.dp).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
    Text(text, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontSize = 18.sp, fontWeight = FontWeight.Bold)
    if (action != null && !LocalViewOnly.current) TextButton(onAction) { Icon(painterResource(R.drawable.ic_plus), null, Modifier.size(20.dp)); Spacer(Modifier.width(6.dp)); Text(action) }
}

private fun totalOf(dues: List<Due>, money: Money) = "${money(dues.sumOf { it.cents })} in total for ${plural(dues.size, "bill")}."
@Composable
private fun Total(text: String) = Text(text, Modifier.padding(bottom = 4.dp), fontWeight = FontWeight.SemiBold)

@Composable
private fun Empty(text: String) = Text(text, Modifier.padding(vertical = 8.dp), color = LocalPalette.current.muted)

@Composable
private fun IconTile(icon: Int, good: Boolean = false) {
    val p = LocalPalette.current
    Box(Modifier.size(46.dp).background(if (good) p.goodBg else p.tile, RoundedCornerShape(14.dp)), Alignment.Center) {
        Icon(painterResource(icon), null, Modifier.size(22.dp), tint = if (good) p.good else p.ink)
    }
}

@Composable
private fun DateTile(date: String, late: Boolean) {
    val p = LocalPalette.current
    Column(Modifier.size(46.dp).background(if (late) p.warnBg else p.tile, RoundedCornerShape(14.dp)), Arrangement.Center, Alignment.CenterHorizontally) {
        Text("${date.drop(8).toInt()}", color = if (late) p.warn else p.ink, fontWeight = FontWeight.Bold, fontSize = 16.sp, lineHeight = 18.sp)
        Text(shortMonth(monthOf(date)), color = if (late) p.warn else p.muted, fontWeight = FontWeight.Medium, fontSize = 12.sp, lineHeight = 14.sp)
    }
}

@Composable
private fun Entry(modifier: Modifier, tile: @Composable () -> Unit, title: String, sub: String?, amount: String, color: Color, subColor: Color = LocalPalette.current.muted,
                  onClick: (() -> Unit)? = null, icon: Int? = null, button: (@Composable () -> Unit)? = null) {
    val edit = onClick.takeUnless { LocalViewOnly.current }
    Row(modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).then(if (edit != null) Modifier.clickable(onClickLabel = "Edit $title", onClick = edit) else Modifier)
        .padding(vertical = 10.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
        tile()
        Column(Modifier.weight(1f)) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (icon != null) Icon(painterResource(icon), null, Modifier.size(20.dp), tint = LocalPalette.current.accent)
                Text(title, fontWeight = FontWeight.SemiBold)
            }
            if (!sub.isNullOrEmpty()) Text(sub, color = subColor, fontSize = 15.sp, lineHeight = 21.sp)
        }
        Column(horizontalAlignment = Alignment.End) {
            if (amount.isNotEmpty()) Text(amount, color = color, fontWeight = FontWeight.Bold, maxLines = 1)
            button?.invoke()
        }
    }
}

@Composable
private fun SmallButton(text: String, description: String, good: Boolean = true, enabled: Boolean = true, onClick: () -> Unit) {
    if (LocalViewOnly.current) return
    val p = LocalPalette.current
    Button(onClick, Modifier.semantics { contentDescription = description }, enabled, contentPadding = PaddingValues(horizontal = 16.dp),
        colors = ButtonDefaults.buttonColors(if (good) p.goodBg else p.line, if (good) p.good else p.ink)) { Text(text) }
}

@Composable
private fun BigNumber(cents: Long, money: Money, color: Color) {
    val moving by animateFloatAsState(cents.toFloat(), tween(600), label = "amount")
    val shown = if (abs(moving - cents.toFloat()) < 1f) cents else moving.roundToLong()
    val text = money(abs(shown))
    Text(text, Modifier.testTag("big"), color = color, fontWeight = FontWeight.ExtraBold, letterSpacing = (-1).sp, maxLines = 1,
        fontSize = if (text.length > 13) 30.sp else if (text.length > 10) 38.sp else 46.sp, lineHeight = 52.sp)
}

@Composable
private fun Hero(color: Color, content: @Composable ColumnScope.() -> Unit) {
    val bg by animateColorAsState(color, tween(400), label = "hero")
    val p = LocalPalette.current
    val inside = if (color == p.deep) p.onDeep() else p
    CompositionLocalProvider(LocalPalette provides inside, LocalContentColor provides inside.ink) {
        Column(Modifier.fillMaxWidth().background(bg, RoundedCornerShape(28.dp)).padding(24.dp), Arrangement.spacedBy(16.dp), content = content)
    }
}

@Composable
fun CategoryChips(chosen: String, names: List<String>, records: List<Record>, add: (() -> Unit)? = null, choose: (String) -> Unit) {
    SameSize(3, names.size + if (add != null) 1 else 0) { i, size ->
        if (i < names.size) Choice(chosen == names[i], names[i], size, categoryIcon(names[i], records)) { choose(names[i]) }
        else Choice(false, "New", size.semantics { contentDescription = "New category" }, R.drawable.ic_plus) { add?.invoke() }
    }
}

@Composable
private fun BillEntry(d: Due, records: List<Record>, money: Money, actions: Actions, modifier: Modifier) {
    val p = LocalPalette.current
    val late = d.paidOn == null && d.due!! < today()
    val bill = records.live("bill").find { it.id == d.billId }
    Entry(modifier, { if (d.paidOn != null) IconTile(R.drawable.ic_check, true) else DateTile(d.due!!, late) }, d.name, dueText(d), money(d.cents),
        if (d.paidOn != null) p.good else if (late) p.warn else p.ink, if (late) p.warn else p.muted, bill?.let { { actions.open(Form.Bill(it)) } }, pickedIcon(bill?.str("icon"))) {
        if (d.paidOn == null) SmallButton("Paid", "Mark ${d.name} as paid") { actions.togglePaid(d, money) }
        else SmallButton("Undo", "Undo payment for ${d.name}", false) { actions.togglePaid(d, money) }
    }
}

/* ---------- screens ---------- */
/** A main button and another one, the same size. */
@Composable
fun ButtonPair(main: String, onMain: () -> Unit, other: String, onOther: () -> Unit) = SameSize(2, 2) { i, size ->
    val inside = PaddingValues(horizontal = 6.dp, vertical = 8.dp)
    if (i == 0) Button(onMain, size.heightIn(min = 48.dp), contentPadding = inside) { Text(main, textAlign = TextAlign.Center) }
    else Button(onOther, size.heightIn(min = 48.dp), contentPadding = inside, colors = ButtonDefaults.buttonColors(LocalPalette.current.line, LocalPalette.current.ink)) { Text(other, textAlign = TextAlign.Center) }
}

private fun LazyListScope.home(records: List<Record>, month: String, money: Money, actions: Actions) {
    val s = summary(records, month)
    val current = month == monthOf(today())
    val waiting = if (current) dueIncome(records, today()).reversed() else emptyList()
    // Always first, so cards that arrive after a sync show up instead of landing above the screen.
    item("top") { Spacer(Modifier.height(1.dp)) }
    val ready = if (current) recapReady(records, today()) else null
    if (ready != null && ready.count > 0) item("recap-ready") {
        val p = LocalPalette.current
        Column(Modifier.animateItem().padding(bottom = 16.dp).fillMaxWidth().background(p.lowBg, RoundedCornerShape(20.dp)).padding(20.dp), Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(painterResource(R.drawable.ic_party_popper), null, Modifier.size(24.dp), tint = p.low)
                Text("Your ${spanName(ready.count)} recap is ready", fontWeight = FontWeight.Bold, fontSize = 18.sp)
            }
            Text("See what you received, paid and saved.")
            ButtonPair("See my recap", { actions.open(Form.Recap(ready.end, ready.count, true)); actions.seenRecap(ready.end) }, "Later") { actions.seenRecap(ready.end) }
        }
    }
    if (current) leftoverPrompt(records, today())?.let { left ->
        item("leftover") {
            fun choose(save: Boolean) = actions.leftover(left.month, left.cents, save, money)
            Column(Modifier.animateItem().padding(bottom = 16.dp).fillMaxWidth().background(LocalPalette.current.goodBg, RoundedCornerShape(20.dp)).padding(20.dp), Arrangement.spacedBy(12.dp)) {
                Text("You have ${money(left.cents)} left from ${monthName(left.month)}. What should happen to it?", fontWeight = FontWeight.SemiBold)
                ButtonPair("Move to savings", { choose(true) }, "Carry it over") { choose(false) }
            }
        }
    }
    if (waiting.isNotEmpty()) item("waiting") {
        Column(Modifier.animateItem().padding(bottom = 16.dp).fillMaxWidth().background(LocalPalette.current.goodBg, RoundedCornerShape(20.dp)).padding(20.dp), Arrangement.spacedBy(8.dp)) {
            Text(if (waiting.any { it.flag("salary") && it.date == today() }) "It\u2019s salary day" else "Did this money arrive?", fontWeight = FontWeight.Bold, fontSize = 18.sp)
            waiting.take(2).forEach { r ->
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Column {
                        Text(r.str("name"), fontWeight = FontWeight.SemiBold)
                        Text("${money(r.cents)}, ${dayName(r.date)}", style = MaterialTheme.typography.bodyMedium)
                    }
                    ButtonPair("Received", { actions.receive(r, money) }, "Change") { actions.open(Form.Income(r)) }
                }
            }
            if (waiting.size > 2) TextButton({ actions.go("Money") }) { Text("See all ${waiting.size}") }
        }
    }
    if (current) savingDue(records, today())?.let { due ->
        item("put-aside") {
            Column(Modifier.animateItem().padding(bottom = 16.dp).fillMaxWidth().background(LocalPalette.current.goodBg, RoundedCornerShape(20.dp)).padding(20.dp), Arrangement.spacedBy(8.dp)) {
                Text("Time to save", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                Text("${money(due.cents)} for " + if (due.skip.size > 1) "${due.skip.size} saving days, up to ${dayName(due.date)}." else "${dayName(due.date)}.")
                ButtonPair("I saved it", { actions.putAside(due, money) }, "Skip") { actions.skipSaving(due) }
            }
        }
    }
    item("free") {
        val p = LocalPalette.current
        val low = s.free >= 0 && s.free < maxOf(1L, s.received + s.carried) * 0.15
        val (bg, ink) = if (s.free < 0) p.warnBg to p.warn else if (low) p.lowBg to p.low else p.deep to p.onDeep().good
        val saved = s.saved + s.reserve
        Hero(bg) {
            Column {
                Text(if (s.free < 0) "Short by" else if (low && s.received + s.carried > 0) "Free to spend, running low" else "Free to spend", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                BigNumber(s.free, money, ink)
                Text(if (s.free < 0) "Your bills, savings and spending add up to more than you\u2019ve received."
                    else "Out of ${money(s.received)} received" + (if (s.carried != 0L) " and ${money(s.carried)} carried over" else "") + ".")
            }
            if (current && s.free > 0) {
                val inside = LocalPalette.current
                val last = lastDay(monthOf(today()))
                val (days, cents) = perDay(s.free, today())
                Row(Modifier.fillMaxWidth().background(inside.panel.copy(alpha = .65f), RoundedCornerShape(16.dp)).padding(14.dp, 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Icon(painterResource(R.drawable.ic_calendar), null, Modifier.size(22.dp))
                    Column {
                        Text("${money(cents)} a day", Modifier.testTag("per-day"), fontWeight = FontWeight.Bold, fontSize = 18.sp)
                        Text(if (days == 1) "Today is the last day of the month" else "Spend about this much and it lasts until ${dayName(last)}", fontSize = 14.sp, lineHeight = 20.sp)
                    }
                }
            }
            val bar = LocalPalette.current
            SplitBar(listOf(bar.bills to s.bills, bar.savings to saved, bar.spent to s.spent, bar.free to s.free))
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(8.dp)) {
                    Key(bar.bills, "Bills", money(s.bills), if (s.unpaid > 0) (if (s.unpaid == s.bills) "Not paid yet" else "${money(s.unpaid)} unpaid") else if (s.bills > 0) "All paid" else "") { actions.go("Bills") }
                    Key(bar.savings, "Savings", money(saved), if (s.reserve > 0) (if (s.reserve == saved) "Not saved yet" else "${money(s.reserve)} not saved yet") else if (s.saved > 0) "Saved" else "") { actions.go("Savings") }
                }
                Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(8.dp)) {
                    Key(bar.spent, "Spent", money(s.spent), "") { actions.go("Money") }
                    Key(bar.free, "Free", money(maxOf(0, s.free)), "", null)
                }
            }
            if (s.expected > 0) Text("${money(s.expected)} more is expected this month. It isn\u2019t counted yet.")
        }
    }
    if (current) cheer(records, today()) { money(it) }?.let { line ->
        item("cheer") {
            val p = LocalPalette.current
            Row(Modifier.animateItem().padding(top = 16.dp).fillMaxWidth().background(p.tile, RoundedCornerShape(20.dp)).padding(20.dp, 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Icon(painterResource(R.drawable.ic_party_popper), null, Modifier.size(24.dp), tint = p.accent)
                Text(line, fontWeight = FontWeight.SemiBold)
            }
        }
    }
    item("quick") {
        if (LocalViewOnly.current) return@item
        var amount by rememberSaveable { mutableStateOf("") }
        var category by rememberSaveable { mutableStateOf(categories(records).first()) }
        var bad by remember { mutableStateOf(false) }
        val names = categories(records)
        // Saved, because the keyboard can push this off the screen while a category is being added.
        var known by rememberSaveable { mutableStateOf(names) }
        // Picks a category that was just added, and lets go of one that was removed.
        LaunchedEffect(names) {
            val added = names - known.toSet()
            if (added.size == 1) category = added.first() else if (category !in names) category = names.first()
            known = names
        }
        val focus = LocalFocusManager.current
        Row(Modifier.padding(top = 28.dp, bottom = 4.dp).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Log spending", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontSize = 18.sp, fontWeight = FontWeight.Bold)
            TextButton({ actions.open(Form.Arrange) }) { Text("Arrange") }
        }
        CategoryChips(category, names, records, { actions.open(Form.Category()) }) { category = it }
        Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            OutlinedTextField(amount, { amount = it.take(15); bad = false }, Modifier.weight(1f).testTag("amount"), label = { Text("Amount") }, singleLine = true, isError = bad, shape = RoundedCornerShape(12.dp),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
            Button({
                val cents = parseCents(amount)
                bad = cents == null
                if (cents != null) {
                    actions.spend(cents, category, if (current) today() else "$month-01", money)
                    amount = ""
                    focus.clearFocus() // Hides the keyboard, which would cover the message.
                }
            }, Modifier.height(52.dp)) { Text("Add") }
        }
        if (bad) Text(BAD_AMOUNT, color = MaterialTheme.colorScheme.error)
    }
    item("bills-title") { Title("Bills to pay", "Add bill") { actions.open(Form.Bill(null)) } }
    val coming = billsFor(records, month).filter { it.paidOn == null }
    if (coming.isEmpty()) item("no-bills") { Empty("Nothing left to pay this month.") }
    else item("coming-total") { Total("${money(coming.sumOf { it.cents })} unpaid for ${plural(coming.size, "bill")}.") }
    items(coming, { "${it.billId}:${it.month}" }) { BillEntry(it, records, money, actions, Modifier.animateItem()) }
    val later = if (current) upcomingBills(records, month) else emptyList()
    if (later.isNotEmpty()) item("later") {
        val p = LocalPalette.current
        Row(Modifier.animateItem().padding(top = 16.dp).fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(p.tile).clickable { actions.go("Bills") }.padding(20.dp, 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Coming up later", fontWeight = FontWeight.SemiBold)
                Text(totalOf(later, money), color = p.muted, fontSize = 15.sp)
            }
            Icon(painterResource(R.drawable.ic_chevron_right), null, Modifier.size(22.dp), tint = p.accent)
        }
    }
    if (ready != null) item("recap") {
        val p = LocalPalette.current
        Row(Modifier.animateItem().padding(top = 16.dp).fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(p.tile).clickable { actions.open(Form.Recap(month, 3, false)) }.padding(20.dp, 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Your recap", fontWeight = FontWeight.SemiBold)
                Text("The last 3, 6, 9 or 12 months." + if (ready.count == 0) " The next big one is ready in ${monthName(ready.next)}." else "", color = p.muted, fontSize = 15.sp, lineHeight = 21.sp)
            }
            Icon(painterResource(R.drawable.ic_chevron_right), null, Modifier.size(22.dp), tint = p.accent)
        }
    }
}

@Composable
private fun RowScope.Key(color: Color, name: String, amount: String, note: String, onClick: (() -> Unit)?) {
    val shape = RoundedCornerShape(14.dp)
    Column(Modifier.weight(1f).fillMaxHeight().clip(shape).background(LocalPalette.current.panel.copy(alpha = .75f)).then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(12.dp, 10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(10.dp).background(color, RoundedCornerShape(3.dp)))
            Text(name, Modifier.padding(start = 8.dp), style = MaterialTheme.typography.bodyMedium)
        }
        Text(amount, fontWeight = FontWeight.Bold, maxLines = 1)
        if (note.isNotEmpty()) Text(note, fontSize = 14.sp, lineHeight = 19.sp)
    }
}

@Composable
private fun SplitBar(parts: List<Pair<Color, Long>>) {
    val total = parts.sumOf { maxOf(0L, it.second) }
    Row(Modifier.fillMaxWidth().height(20.dp).clip(RoundedCornerShape(10.dp)), Arrangement.spacedBy(4.dp)) {
        if (total == 0L) Box(Modifier.weight(1f).fillMaxHeight().background(LocalPalette.current.line))
        parts.forEach { (color, cents) ->
            var target by remember { mutableFloatStateOf(0f) }
            LaunchedEffect(cents, total) { target = if (total == 0L) 0f else maxOf(0L, cents).toFloat() / total }
            val part by animateFloatAsState(target, tween(600), label = "part")
            if (part > .002f) Box(Modifier.weight(part).fillMaxHeight().background(color, RoundedCornerShape(6.dp)))
        }
    }
}

@Composable
private fun PlanEntry(plan: Plan, records: List<Record>, money: Money, actions: Actions, modifier: Modifier) {
    val p = LocalPalette.current
    val bill = records.live("bill").find { it.id == plan.billId }
    val part by animateFloatAsState(plan.paid.toFloat() / plan.of, tween(700), label = "plan")
    Column(modifier) {
        Entry(Modifier, { IconTile(if (plan.left > 0) pickedIcon(bill?.str("icon")) ?: R.drawable.ic_receipt_text else R.drawable.ic_check, plan.left == 0) }, plan.name,
            if (plan.left > 0) "${plan.paid} of ${plan.of} paid, ${plural(plan.left, "month")} left. Last one ${dayName(plan.last)}, ${plan.last.take(4)}." else "All ${plan.of} paid. Well done!",
            if (plan.left > 0) money(plan.cents) else "Done", if (plan.left > 0) p.ink else p.good, onClick = bill?.let { { actions.open(Form.Bill(it)) } },
            button = if (plan.left > 0) ({ Text("left to pay", color = p.muted, style = MaterialTheme.typography.bodySmall) }) else null)
        LinearProgressIndicator({ part }, Modifier.fillMaxWidth().height(8.dp), color = p.savings, trackColor = p.line, gapSize = 0.dp, drawStopIndicator = {})
    }
}

// How the Bills page is filtered and sorted. Back to normal when the app restarts, so no bill stays hidden.
private var billShow by mutableStateOf("all")
private var billSort by mutableStateOf("due")
@Composable
private fun BillChoices(label: String, chosen: String, options: List<Pair<String, String>>, pick: (String) -> Unit) = Column(Modifier.padding(top = 8.dp)) {
    Text(label, Modifier.padding(bottom = 4.dp), color = LocalPalette.current.muted, style = MaterialTheme.typography.bodySmall)
    SameSize(3, options.size) { i, size -> Choice(chosen == options[i].first, options[i].second, size.testTag("bills-${options[i].first}")) { pick(options[i].first) } }
}

private fun LazyListScope.bills(records: List<Record>, month: String, money: Money, actions: Actions) {
    val bills = billsFor(records, month)
    val next = if (month == monthOf(today())) upcomingBills(records, month) else emptyList()
    val many = bills.size + next.size > 1
    val show = if (many) billShow else "all"
    val sort = if (many) billSort else "due"
    val list = arrangeBills(bills, show, sort)
    val unpaid = bills.count { it.paidOn == null }
    val s = summary(records, month)
    item("title") { Title("Bills", "Add bill") { actions.open(Form.Bill(null)) } }
    if (bills.isNotEmpty()) item("total") { Total("${money(s.unpaid)} unpaid, ${money(s.bills - s.unpaid)} paid.") }
    if (many) item("choices") {
        Column(Modifier.padding(bottom = 12.dp)) {
            BillChoices("Show", show, listOf("all" to "All (${bills.size})", "unpaid" to "Unpaid ($unpaid)", "paid" to "Paid (${bills.size - unpaid})")) { billShow = it }
            BillChoices("Sort by", sort, listOf("due" to "Due date", "amount" to "Highest", "name" to "Name")) { billSort = it }
        }
    }
    if (list.isEmpty()) item("empty") { Empty(if (show == "unpaid" && bills.isNotEmpty()) "Nothing left to pay this month." else if (show == "paid" && bills.isNotEmpty()) "Nothing paid yet this month." else "No bills this month. Add rent, internet or anything with a due date.") }
    items(list, { it.paymentId ?: "${it.billId}:${it.month}" }) { BillEntry(it, records, money, actions, Modifier.animateItem()) }
    if (show == "paid") return
    val running = plans(records).filter { it.left > 0 || monthOf(it.finishedOn!!) == monthOf(today()) }
    if (running.isNotEmpty()) item("plans-title") { Title("Payment plans") }
    items(running, { "plan-${it.billId}" }) { PlanEntry(it, records, money, actions, Modifier.animateItem()) }
    if (next.isNotEmpty()) item("next-title") { Title("Coming up"); Total(totalOf(next, money)) }
    items(arrangeBills(next, "all", sort), { "next-${it.billId}:${it.month}" }) { BillEntry(it, records, money, actions, Modifier.animateItem()) }
}

private fun LazyListScope.moneyScreen(records: List<Record>, month: String, money: Money, actions: Actions) {
    val salary = salaryFor(records, month)
    val income = incomeFor(records, month)
    val spent = records.live("expense").filter { monthOf(it.date) == month }.sortedByDescending { it.date }
    if (salary.count > 0 || records.live("payday").isNotEmpty()) item("salary") {
        val p = LocalPalette.current
        Hero(p.deep) {
            Column {
                Text("Salary this month", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                BigNumber(salary.received + salary.expected, money, p.onDeep().good)
                Text("${plural(salary.count, "payday")}: ${money(salary.received)} received, ${money(salary.expected)} still to come.")
            }
            SalaryChart(records, month, money, actions)
        }
    }
    item("income-title") { Title("Income", "Add income") { actions.open(Form.Income(null)) } }
    if (income.isEmpty()) item("no-income") { Empty("No income this month yet.") }
    items(income, { it.id }) { r ->
        val p = LocalPalette.current
        val got = r.flag("received")
        Entry(Modifier.animateItem(), { IconTile(R.drawable.ic_arrow_down_left, got) }, r.str("name"), (if (got) "Received " else "Expected ") + dayName(r.date),
            if (got) money.signed(r.cents) else money(r.cents), if (got) p.good else p.muted, onClick = { actions.open(Form.Income(r)) },
            button = if (got) null else ({ SmallButton("Received", "Received ${r.str("name")}", enabled = r.date <= today()) { actions.receive(r, money) } }))
    }
    if (spent.isNotEmpty()) {
        item("by-title") { Title("Spending by category") }
        items(spent.map { it.str("category") }.distinct().map { c -> c to spent.filter { it.str("category") == c }.sumOf { it.cents } }.filter { it.second > 0 }.sortedByDescending { it.second }, { "by-" + it.first }) { (name, cents) ->
            Entry(Modifier.animateItem(), { IconTile(categoryIcon(name, records)) }, name, null, money(cents), LocalPalette.current.ink)
        }
    }
    item("spent-title") { Title("Spending") }
    if (spent.isEmpty()) item("no-spent") { Empty("No spending this month. Log it from Home.") }
    items(spent, { it.id }) { r ->
        val note = r.str("note")
        Entry(Modifier.animateItem(), { IconTile(categoryIcon(r.str("category"), records)) }, note.ifEmpty { r.str("category") },
            (if (note.isEmpty()) "" else r.str("category") + ", ") + dayName(r.date), money.signed(-r.cents), LocalPalette.current.warn, onClick = { actions.open(Form.Expense(r)) })
    }
}

/** Salary for the last six months; tapping a month opens it. */
@Composable
private fun SalaryChart(records: List<Record>, month: String, money: Money, actions: Actions) {
    val p = LocalPalette.current
    val months = (-5..0).map { addMonths(month, it) }.map { it to salaryFor(records, it) }
    val top = maxOf(1L, months.maxOf { it.second.received + it.second.expected }).toFloat()
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        months.forEach { (m, v) ->
            var target by remember { mutableFloatStateOf(0f) }
            LaunchedEffect(top) { target = 1f }
            val grow by animateFloatAsState(target, tween(500), label = "bar")
            Column(Modifier.weight(1f).clip(RoundedCornerShape(10.dp)).clickable { actions.showMonth(m) }
                .semantics(true) { contentDescription = "${monthName(m)}: ${money(v.received)} received, ${money(v.expected)} to come" }, horizontalAlignment = Alignment.CenterHorizontally) {
                Column(Modifier.fillMaxWidth().height(96.dp).clip(RoundedCornerShape(10.dp)).background(p.panel.copy(alpha = .6f)), Arrangement.Bottom) {
                    Box(Modifier.fillMaxWidth().height((94 * grow * v.expected / top).dp).background(p.free.copy(alpha = .35f)))
                    if (v.expected > 0 && v.received > 0) Spacer(Modifier.height(2.dp))
                    Box(Modifier.fillMaxWidth().height((94 * grow * v.received / top).dp).background(p.free))
                }
                Text(shortMonth(m), Modifier.padding(vertical = 8.dp), fontSize = 13.sp, fontWeight = if (m == month) FontWeight.ExtraBold else FontWeight.Medium)
            }
        }
    }
}

private fun LazyListScope.savings(records: List<Record>, month: String, money: Money, actions: Actions) {
    val now = summary(records, month)
    val list = records.live("saving").sortedByDescending { it.date }
    val total = list.sumOf { it.cents }
    val s = settingsOf(records)
    val goal = s.getValue("goalCents").jsonPrimitive.longOrNull ?: 0
    val plan = s.getValue("savingsPlan").jsonPrimitive.longOrNull ?: 0
    val goalName = s.getValue("goalName").jsonPrimitive.contentOrNull ?: ""
    item("saved") {
        val p = LocalPalette.current
        Hero(p.tile) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Saved so far", Modifier.weight(1f), fontWeight = FontWeight.Bold, fontSize = 18.sp)
                if (!LocalViewOnly.current) TextButton({ actions.open(Form.Plan) }) { Text("Edit plan") }
            }
            BigNumber(total, money, p.ink)
            if (goal > 0) {
                val part by animateFloatAsState((total.toFloat() / goal).coerceIn(0f, 1f), tween(700), label = "goal")
                LinearProgressIndicator({ part }, Modifier.fillMaxWidth().height(14.dp), color = p.savings, trackColor = p.panel, gapSize = 0.dp, drawStopIndicator = {})
            }
            Text((if (goal > 0) "${maxOf(0, total * 100 / goal)}% of ${money(goal)}${if (goalName.isEmpty()) "" else " for $goalName"}." else "Set a goal to see your progress.") +
                if (plan > 0) " You plan to save ${money(plan)} ${savingSchedule(records)?.let { scheduleText(it).replace("Every", "every") } ?: "each month"}${planDate(records, "savingsStart").let { if (it.isEmpty()) "" else " from ${fullDate(it)}" }}${planDate(records, "savingsEnd").let { if (it.isEmpty()) "" else " until ${fullDate(it)}" }}." else "")
            if (plan > 0) Text("${monthName(month)}: ${money(maxOf(0L, now.saved))} saved, ${money(now.reserve)} not saved yet.", fontWeight = FontWeight.SemiBold)
            if (!LocalViewOnly.current) {
                Button({ actions.open(Form.Saving(1)) }, Modifier.fillMaxWidth()) { Text("Move to savings") }
                OutlinedButton({ actions.open(Form.Saving(-1)) }, Modifier.fillMaxWidth(), enabled = total > 0) { Text("Take from savings") }
            }
        }
    }
    item("title") { Title("History") }
    if (list.isEmpty()) item("empty") { Empty("Nothing saved yet.") }
    items(list, { it.id }) { r ->
        val p = LocalPalette.current
        Entry(Modifier.animateItem(), { IconTile(R.drawable.ic_piggy_bank, r.cents > 0) }, if (r.cents < 0) "Taken out" else if (r.flag("leftover")) "Month\u2019s leftover" else "Saved", dayName(r.date),
            money.signed(r.cents), if (r.cents > 0) p.good else p.warn, button = { if (!LocalViewOnly.current) TextButton({ actions.delete(r, "Savings entry deleted.") }) { Text("Delete", color = p.warn) } })
    }
}

/** Whether Settings lists every category or only the first two. */
private var allCategories by mutableStateOf(false)

/** A row that opens to show more, so Settings stays short. */
@Composable
private fun Fold(icon: Int, title: String, sub: String, inside: @Composable ColumnScope.() -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    val turn by animateFloatAsState(if (open) 90f else 0f, label = "turn")
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable(onClickLabel = if (open) "Hide" else "Show") { open = !open }.padding(vertical = 10.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
            IconTile(icon)
            Column(Modifier.weight(1f)) {
                Text(title, fontWeight = FontWeight.SemiBold)
                Text(sub, color = LocalPalette.current.muted, fontSize = 15.sp, lineHeight = 21.sp)
            }
            Icon(painterResource(R.drawable.ic_chevron_right), null, Modifier.size(22.dp).rotate(turn))
        }
        AnimatedVisibility(open) { Column(Modifier.padding(bottom = 16.dp), Arrangement.spacedBy(8.dp), content = inside) }
    }
}

private fun LazyListScope.settings(records: List<Record>, pending: Int, user: User?, money: Money, actions: Actions, logout: () -> Unit) {
    item("title") { Title("Salary days", "Add") { actions.open(Form.Payday(null)) } }
    val paydays = records.live("payday")
    if (paydays.isEmpty()) item("empty") { Empty("Add the days you get paid, like every Friday or the 15th and 30th. They\u2019ll show up in your income.") }
    items(paydays, { it.id }) { r ->
        Entry(Modifier.animateItem(), { IconTile(R.drawable.ic_wallet, true) }, r.str("name"), "${scheduleText(r)}. Reminder ${if (r.flag("notify")) "on" else "off"}.", money(r.cents),
            LocalPalette.current.ink, onClick = { actions.open(Form.Payday(r)) })
    }
    item("categories-title") { Title("Spending categories", "Add") { allCategories = true; actions.open(Form.Category()) } }
    val names = categories(records)
    val long = names.size > 3
    items(if (long && !allCategories) names.take(2) else names, { "category-$it" }) { name ->
        Entry(Modifier.animateItem(), { IconTile(categoryIcon(name, records)) }, name, null, "", LocalPalette.current.ink, onClick = { actions.open(Form.Category(name)) }, button = if (names.size == 1) null else ({
            TextButton({
                val own = settingList(records, "categories")
                actions.save("settings", "settings", "$name removed. Past spending keeps it.", R.drawable.ic_trash_2,
                    if (name in own) JsonObject(withList(records, "categories", own - name) + ("icons" to JsonObject(iconNames(records) - name))) else withList(records, "hidden", settingList(records, "hidden") + name), Tone.WARN)
            }, Modifier.semantics { contentDescription = "Remove $name" }) { Text("Remove", color = LocalPalette.current.warn) }
        }))
    }
    if (names.size > 1) item("categories-more") {
        SameSize(if (long) 2 else 1, if (long) 2 else 1) { i, size ->
            if (i == 0) FilledTonalButton({ actions.open(Form.Arrange) }, size) { Text("Arrange") }
            else FilledTonalButton({ allCategories = !allCategories }, size) { Text(if (allCategories) "Show less" else "Show all ${names.size}") }
        }
    }
    item("look") {
        var choosing by remember { mutableStateOf(false) }
        val context = LocalContext.current
        Title("Look")
        @OptIn(ExperimentalMaterial3Api::class)
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
            listOf(Triple("device", "Auto", R.drawable.ic_smartphone), Triple("light", "Light", R.drawable.ic_sun), Triple("dark", "Dark", R.drawable.ic_moon)).forEachIndexed { i, (key, label, icon) ->
                SegmentedButton(Look.theme == key, {
                    Look.choose(context, key)
                    actions.say(when (key) { "light" -> "Light mode is on."; "dark" -> "Dark mode is on."; else -> "Colors now follow your phone." }, icon, Tone.INFO)
                }, SegmentedButtonDefaults.itemShape(i, 3), icon = { Icon(painterResource(icon), null, Modifier.size(18.dp)) }) { Text(label) }
            }
        }
        Text("Auto follows your phone.", Modifier.padding(vertical = 8.dp), color = LocalPalette.current.muted)
        OutlinedButton({ choosing = true }, Modifier.fillMaxWidth().height(52.dp)) { Text("Currency: ${money.code}") }
        if (choosing) AlertDialog({ choosing = false }, confirmButton = { TextButton({ choosing = false }) { Text("Cancel") } }, title = { Text("Currency") }, text = {
            LazyColumn {
                items(java.util.Currency.getAvailableCurrencies().sortedBy { it.currencyCode }) { c ->
                    Text("${c.currencyCode} (${c.displayName})", Modifier.fillMaxWidth().clickable {
                        actions.save("settings", "settings", "Amounts now show in ${c.currencyCode}.", R.drawable.ic_wallet, JsonObject(settingsOf(records) + ("currency" to JsonPrimitive(c.currencyCode))))
                        choosing = false
                    }.padding(vertical = 14.dp), fontWeight = if (c.currencyCode == money.code) FontWeight.Bold else FontWeight.Normal)
                }
            }
        })
    }
    item("reminders") {
        val on = remindDays(records)
        val choices = listOf(14 to "2 weeks before", 7 to "1 week before", 5 to "5 days before", 3 to "3 days before", 2 to "2 days before", 1 to "1 day before", 0 to "On the day")
        Title("More")
        Fold(R.drawable.ic_bell, "Bill reminders", choices.filter { it.first in on }.joinToString(", ") { it.second.lowercase() }.replaceFirstChar { it.uppercase() }.ifEmpty { "Only for overdue bills" }) {
        Text("When this phone reminds you, at about 9 in the morning. Overdue bills remind you every day.", color = LocalPalette.current.muted)
        SameSize(2, choices.size) { i, size ->
            val (n, label) = choices[i]
            Choice(n in on, label, size) {
                val next = if (n in on) on - n else (on + n).sortedDescending()
                actions.save("settings", "settings", "Reminder ${if (n in on) "off" else "on"}: ${label.lowercase()}.", R.drawable.ic_receipt_text,
                    JsonObject(settingsOf(records) + ("remind" to JsonArray(next.map { JsonPrimitive(it) }))), Tone.INFO)
            }
        }
        }
    }
    item("general") {
        var leaving by remember { mutableStateOf(false) }
        var clearing by remember { mutableStateOf(false) }
        Fold(R.drawable.ic_shield, "Your data", "Back up, restore or clear") {
            Text("A backup saves every entry to a file. Anyone who has the file can read it, so keep it somewhere private.", color = LocalPalette.current.muted)
            OutlinedButton(actions.backup, Modifier.fillMaxWidth()) { Text("Save a backup") }
            OutlinedButton(actions.restore, Modifier.fillMaxWidth()) { Text("Restore a backup") }
            OutlinedButton({ clearing = true }, Modifier.fillMaxWidth()) { Text("Clear data", color = MaterialTheme.colorScheme.error) }
        }
        Fold(R.drawable.ic_users, "Your account", if (user != null) "Logged in as ${user.name}" else "Log out") {
            Text(if (user?.owner == true) "To change your password or manage people, open the website." else "To change your username or password, open Settings on the website.", color = LocalPalette.current.muted)
            OutlinedButton({ if (pending > 0) leaving = true else logout() }, Modifier.fillMaxWidth()) { Text("Log out") }
        }
        Empty("This planner only tracks money. It never connects to your bank.")
        if (clearing) {
            var typed by remember { mutableStateOf("") }
            // null: nothing chosen yet, "": everything.
            var what by remember { mutableStateOf<String?>(null) }
            val months = usedMonths(records)
            AlertDialog({ clearing = false }, title = { Text("Clear data") }, text = {
                Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
                    @Composable fun Choices(title: String, choices: List<Pair<String, String>>) {
                        if (choices.isEmpty()) return
                        Text(title, fontWeight = FontWeight.SemiBold)
                        Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) { choices.forEach { (key, label) -> Choice(what == key, label, Modifier.width(136.dp)) { what = key } } }
                    }
                    Choices("One month", months.map { it to monthName(it) })
                    Choices("A whole year", months.map { it.take(4) }.distinct().map { it to it })
                    Choices("Or", listOf("" to "Everything"))
                    Text(when (what) {
                        null -> "Pick a month, a year or everything."
                        "" -> "Deletes all your income, salary days, bills, spending, savings and settings. Your login and currency stay."
                        else -> "Deletes the income, spending, savings and paid bills from ${periodName(what!!)}. Salary days, repeating bills and unpaid bills stay. Money left over from then no longer counts in later months."
                    })
                    Text("This can\u2019t be undone. Without a backup, those entries are gone for good, on every device you use.", color = MaterialTheme.colorScheme.error, fontWeight = FontWeight.Bold)
                    TextButton(actions.backup) { Text("Save a backup first") }
                    OutlinedTextField(typed, { typed = it.take(10) }, Modifier.fillMaxWidth().testTag("sure"), label = { Text("Type DELETE to confirm") }, singleLine = true,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false))
                }
            }, confirmButton = { TextButton({ clearing = false; actions.clear(what!!.ifEmpty { null }) }, enabled = what != null && typed.trim().equals("DELETE", ignoreCase = true),
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) { Text("Delete") } },
                dismissButton = { TextButton({ clearing = false }) { Text("Cancel") } })
        }
        if (leaving) AlertDialog({ leaving = false }, confirmButton = { TextButton({ leaving = false; logout() }) { Text("Log out") } }, dismissButton = { TextButton({ leaving = false }) { Text("Stay") } },
            title = { Text("Log out before syncing?") }, text = { Text("Entries not synced yet ($pending) will be lost.") })
    }
}
