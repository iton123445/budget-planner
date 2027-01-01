package app.budget.planner

import kotlinx.serialization.json.*
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeParseException

// The backup file. web/public/backup.js uses the same format and the same checks.
private val json = Json { encodeDefaults = true; ignoreUnknownKeys = true }
private typealias Check = (JsonElement?) -> Boolean

private fun string(v: JsonElement?) = (v as? JsonPrimitive)?.takeIf { it.isString }?.content
private fun number(v: JsonElement?) = (v as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull
private val text: Check = { v -> string(v)?.let { it.length <= 200 } == true }
private val cents: Check = { v -> number(v) != null }
private val flag: Check = { v -> (v as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull != null }
private fun isDay(v: String?) = v != null && Regex("""\d{4}-\d\d-\d\d""").matches(v) && try { LocalDate.parse(v); true } catch (e: DateTimeParseException) { false }
private val day: Check = { v -> isDay(string(v)) }
private fun list(check: Check): Check = { v -> v == null || (v is JsonArray && v.all { check(it) }) }
private val maybeDay: Check = { v: JsonElement? -> v == null || day(v) }
private val SCHEDULE: Map<String, Check> = mapOf("notify" to flag, "unit" to { v: JsonElement? -> string(v) in listOf("week", "month") },
    "interval" to { v: JsonElement? -> number(v) in 1L..4L }, "from" to day,
    "days" to { v: JsonElement? -> v is JsonArray && v.isNotEmpty() && v.all { d -> number(d) in 0L..31L } })
private val FIELDS: Map<String, Map<String, Check>> = mapOf(
    "income" to mapOf("name" to text, "cents" to cents, "date" to day, "received" to flag),
    "bill" to mapOf("name" to text, "cents" to cents, "due" to day, "monthly" to flag, "months" to { v: JsonElement? -> v == null || number(v) in 0L..360L }, "every" to { v: JsonElement? -> v == null || number(v) in 1L..12L }, "icon" to { v: JsonElement? -> v == null || text(v) }),
    "payment" to mapOf("billId" to text, "name" to text, "cents" to cents, "month" to { v: JsonElement? -> isDay(string(v)?.plus("-01")) }, "paidOn" to day),
    "expense" to mapOf("cents" to cents, "category" to text, "note" to text, "date" to day),
    "saving" to mapOf("cents" to cents, "date" to day, "leftover" to flag),
    "settings" to mapOf("currency" to { v: JsonElement? -> string(v)?.matches(Regex("[A-Z]{3}")) == true }, "savingsPlan" to cents, "savingsStart" to maybeDay, "savingsEnd" to maybeDay, "savingsSchedule" to { v: JsonElement? -> v == null || (v is JsonObject && SCHEDULE.all { (key, check) -> check(v[key]) }) }, "goalName" to text, "goalCents" to cents,
        "categories" to list(text), "order" to list(text), "recapHide" to list(text), "hidden" to list(text), "icons" to { v: JsonElement? -> v == null || (v is JsonObject && v.values.all { text(it) }) }, "remind" to list { number(it) in 0L..31L }),
    "rollover" to mapOf("choice" to text),
    "payday" to mapOf("name" to text, "cents" to cents) + SCHEDULE
)
private operator fun LongRange.contains(n: Long?) = n != null && n >= first && n <= last

fun makeBackup(records: Collection<Record>): String = buildJsonObject {
    put("app", "budget-planner"); put("version", 1); put("savedAt", Instant.now().toString())
    put("records", json.encodeToJsonElement(records.toList()))
}.toString()

class BadBackup(message: String) : Exception(message)

fun readBackup(content: String): List<Record> {
    val file = try { json.parseToJsonElement(content) as? JsonObject } catch (e: IllegalArgumentException) { null }
    val rows = file?.get("records") as? JsonArray
    if (string(file?.get("app")) != "budget-planner" || rows == null) throw BadBackup("That file isn\u2019t a budget planner backup.")
    val records = try { rows.map { json.decodeFromJsonElement<Record>(it) } } catch (e: IllegalArgumentException) { emptyList() }
    // A deleted entry may be empty: clearing all data erases its details.
    val good = records.size == rows.size && records.all { r -> r.id.length in 1..100 && FIELDS[r.type]?.all { (key, check) -> r.deleted || check(r.data[key]) } == true }
    if (!good) throw BadBackup("This backup is damaged, so nothing was restored.")
    return records
}

/** What to put back: missing, deleted or changed entries. Anything added since the backup stays. */
fun toRestore(now: Map<String, Record>, saved: List<Record>) = saved.filter { r ->
    val c = now[r.id]
    c == null || (!r.deleted && (c.deleted || c.data != r.data))
}
