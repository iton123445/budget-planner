package app.budget.planner

import androidx.compose.animation.core.animateOffsetAsState
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.zIndex
import kotlin.math.roundToInt
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.dp
import kotlinx.serialization.json.*
import java.time.*
import java.time.format.TextStyle
import java.util.Locale

sealed interface Form {
    data class Income(val record: Record?) : Form
    data class Bill(val record: Record?) : Form
    data class Expense(val record: Record) : Form
    data class Payday(val record: Record?) : Form
    data class Saving(val sign: Int) : Form
    data object Plan : Form
    data object Arrange : Form
    /** [party]: it was just earned, so pieces rain down. */
    data class Recap(val end: String, val count: Int, val party: Boolean) : Form
    data class Category(val existing: String? = null) : Form
}
const val BAD_AMOUNT = "Enter an amount above zero, like 1,500 or 99.50."
val WEEK = listOf(1, 2, 3, 4, 5, 6, 0)
fun weekday(n: Int, style: TextStyle = TextStyle.FULL): String = DayOfWeek.of(if (n == 0) 7 else n).getDisplayName(style, Locale.getDefault())
private fun plain(cents: Long) = if (cents == 0L) "" else "%d.%02d".format(Locale.ROOT, cents / 100, cents % 100)

fun scheduleText(p: Record): String {
    if (p.str("unit") == "week" && p.num("interval") == 1L && p.ints("days").toSet().size == 7) return "Every day"
    val days = if (p.str("unit") == "month") p.ints("days").sorted().map { it.toString() } else WEEK.filter { it in p.ints("days") }.map { weekday(it) }
    val list = if (days.size < 2) days.joinToString() else days.dropLast(1).joinToString(", ") + " and " + days.last()
    return if (p.str("unit") == "month") "Every month on day $list" else if (p.num("interval") == 1L) "Every $list" else "Every ${p.num("interval")} weeks on $list"
}

@Composable
private fun Field(label: String, value: String, number: Boolean = false, tooLong: Int = 80, whole: Boolean = false, onChange: (String) -> Unit) = OutlinedTextField(
    value, { if (it.length <= tooLong) onChange(it) }, Modifier.fillMaxWidth(), label = { Text(label) }, singleLine = true, shape = RoundedCornerShape(12.dp),
    keyboardOptions = KeyboardOptions(keyboardType = if (whole) KeyboardType.Number else if (number) KeyboardType.Decimal else KeyboardType.Text))

@Composable
private fun Toggle(label: String, on: Boolean, onChange: (Boolean) -> Unit) = Row(Modifier.fillMaxWidth().heightIn(min = 52.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
    Text(label, Modifier.weight(1f), fontWeight = FontWeight.Medium)
    Switch(on, onChange)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DateField(label: String, date: String, pastOnly: Boolean = false, onChange: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    OutlinedButton({ open = true }, Modifier.fillMaxWidth().height(56.dp), shape = RoundedCornerShape(12.dp)) {
        Text(if (date.isEmpty()) label else "$label: ${fullDate(date)}")
    }
    if (open) {
        val picker = rememberDatePickerState(LocalDate.parse(date.ifEmpty { today() }).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(), selectableDates = object : SelectableDates {
            private val last = LocalDate.now()
            override fun isSelectableDate(utcTimeMillis: Long) = !pastOnly || !Instant.ofEpochMilli(utcTimeMillis).atZone(ZoneOffset.UTC).toLocalDate().isAfter(last)
            override fun isSelectableYear(year: Int) = !pastOnly || year <= last.year
        })
        DatePickerDialog({ open = false }, confirmButton = {
            TextButton({
                picker.selectedDateMillis?.let { onChange(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString()) }
                open = false
            }) { Text("Choose") }
        }, dismissButton = { TextButton({ open = false }) { Text("Cancel") } }) { DatePicker(picker) }
    }
}

fun fullDate(date: String) = "${dayName(date)}, ${date.take(4)}"

/** A date that can be left empty or removed. */
@Composable
private fun OptionalDate(label: String, date: String, onChange: (String) -> Unit) = Column {
    DateField(if (date.isEmpty()) "$label (optional)" else label, date, onChange = onChange)
    if (date.isNotEmpty()) TextButton({ onChange("") }) { Text("Remove ${label.lowercase()}") }
}

/** Scrolling a form past its end would drag the whole sheet and shake it. The sheet moves only by its handle. */
object KeepSheetStill : NestedScrollConnection {
    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource) = available
    override suspend fun onPostFling(consumed: Velocity, available: Velocity) = available
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun IconPicker(chosen: String, choose: (String) -> Unit) {
    Text("Icon (optional)", fontWeight = FontWeight.SemiBold)
    val p = LocalPalette.current
    val names = listOf("") + ICONS.keys
    SameSize(6, names.size) { i, size ->
            val name = names[i]
            val on = chosen == name
            Box(size.heightIn(min = 48.dp).clip(RoundedCornerShape(14.dp)).background(if (on) p.ink else p.bg).selectable(on, role = Role.RadioButton) { choose(name) }
                .semantics { contentDescription = ICONS[name]?.first ?: "No icon" }, Alignment.Center) {
                val icon = pickedIcon(name)
                if (icon == null) Text("None", fontSize = 14.sp, maxLines = 1, color = if (on) p.bg else p.ink) else Icon(painterResource(icon), null, Modifier.size(22.dp), tint = if (on) p.bg else p.ink)
            }
    }
}

/** [save] returns what is wrong, or null when it saved. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Sheet(title: String, close: () -> Unit, save: () -> String?, saveText: String = "Save", delete: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    var problem by remember { mutableStateOf<String?>(null) }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.imePadding().nestedScroll(KeepSheetStill).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 24.dp), Arrangement.spacedBy(14.dp)) {
            Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            content()
            problem?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Button({ problem = save(); if (problem == null) close() }, Modifier.fillMaxWidth().height(52.dp)) { Text(saveText) }
            if (delete != null) TextButton({ delete(); close() }, Modifier.fillMaxWidth()) { Text("Delete", color = MaterialTheme.colorScheme.error) }
        }
    }
}

/** The same tiles as on Home, to drag into another order after holding one. */
@Composable
private fun ArrangeTiles(order: List<String>, records: List<Record>, change: (List<String>) -> Unit) {
    val p = LocalPalette.current
    val touch = LocalHapticFeedback.current
    val now by rememberUpdatedState(order)
    val set by rememberUpdatedState(change)
    var held by remember { mutableStateOf<String?>(null) }
    var at by remember { mutableStateOf(Offset.Zero) }
    fun move(name: String, to: Int) { if (to in now.indices && to != now.indexOf(name)) set((now - name).toMutableList().apply { add(to, name) }) }
    BoxWithConstraints(Modifier.fillMaxWidth().height(72.dp * ((order.size + 2) / 3))) {
        val density = LocalDensity.current
        val gap = with(density) { 8.dp.toPx() }
        val tall = with(density) { 64.dp.toPx() }
        val wide = (constraints.maxWidth - 2 * gap) / 3
        fun slot(i: Int) = Offset(i % 3 * (wide + gap), i / 3 * (tall + gap))
        order.forEachIndexed { i, name ->
            key(name) {
                val home by animateOffsetAsState(slot(i), label = "slot")
                val on = held == name
                Surface(Modifier.zIndex(if (on) 1f else 0f).offset { (if (on) at else home).let { IntOffset(it.x.roundToInt(), it.y.roundToInt()) } }
                    .size(with(density) { wide.toDp() }, 64.dp).testTag("arrange-$name")
                    .pointerInput(name, wide) {
                        detectDragGesturesAfterLongPress({ at = slot(now.indexOf(name)); held = name; touch.performHapticFeedback(HapticFeedbackType.LongPress) }, { held = null }, { held = null }) { event, by ->
                            event.consume()
                            at += by
                            val column = ((at.x + wide / 2) / (wide + gap)).toInt().coerceIn(0, 2)
                            val row = ((at.y + tall / 2) / (tall + gap)).toInt().coerceAtLeast(0)
                            move(name, (row * 3 + column).coerceAtMost(now.lastIndex))
                        }
                    }
                    .semantics {
                        stateDescription = "Number ${i + 1} of ${order.size}"
                        customActions = listOf(CustomAccessibilityAction("Move earlier") { move(name, i - 1); true }, CustomAccessibilityAction("Move later") { move(name, i + 1); true })
                    },
                    RoundedCornerShape(16.dp), if (on) p.goodBg else p.panel, p.ink, shadowElevation = if (on) 8.dp else 0.dp, border = BorderStroke(1.dp, if (on) p.accent else p.line)) {
                    Column(Modifier.padding(4.dp), Arrangement.spacedBy(4.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
                        Icon(painterResource(categoryIcon(name, records)), null, Modifier.size(20.dp))
                        Text(name, fontSize = 14.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}

/** Lays things out in equal columns, so choices and buttons that belong together are all the same size. */
@Composable
fun SameSize(columns: Int, count: Int, gap: Int = 8, cell: @Composable (Int, Modifier) -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(gap.dp)) {
    for (row in (0 until count).chunked(columns)) Row(Modifier.fillMaxWidth().height(IntrinsicSize.Max), Arrangement.spacedBy(gap.dp)) {
        for (i in row) cell(i, Modifier.weight(1f).fillMaxHeight())
        repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
    }
}

/** One choice out of several. With an icon, the icon sits above the text. */
@Composable
fun Choice(on: Boolean, text: String, modifier: Modifier = Modifier, icon: Int? = null, onClick: () -> Unit) {
    val p = LocalPalette.current
    Surface(on, onClick, modifier.heightIn(min = if (icon == null) 46.dp else 64.dp), shape = RoundedCornerShape(if (icon == null) 23.dp else 16.dp), color = if (on) p.ink else p.panel,
        contentColor = if (on) p.bg else p.ink, border = BorderStroke(1.dp, if (on) p.ink else p.line)) {
        Column(Modifier.padding(horizontal = 4.dp, vertical = 6.dp), Arrangement.spacedBy(4.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            if (icon != null) Icon(painterResource(icon), null, Modifier.size(20.dp))
            Text(text, fontSize = 14.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center, maxLines = if (icon == null) 2 else 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** Weekdays or dates of the month to choose. */
@Composable
private fun DayChips(unit: String, days: Set<Int>, change: (Set<Int>) -> Unit) {
    Text(if (unit == "month") "On these dates" else "On these days", fontWeight = FontWeight.SemiBold)
    val all = if (unit == "month") (1..31).toList() else WEEK
    SameSize(if (unit == "month") 7 else 4, all.size, if (unit == "month") 6 else 8) { i, size ->
        val n = all[i]
        Choice(n in days, if (unit == "month") "$n" else weekday(n, TextStyle.SHORT), size) { change(if (n in days) days - n else days + n) }
    }
    if (unit == "month") Text("In shorter months, 29 to 31 means the last day.", color = LocalPalette.current.muted)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FormSheet(form: Form, records: List<Record>, startDate: String, close: () -> Unit, actions: Actions) {
    val money = remember(records) { Money(records) }
    val delete = actions::delete
    when (form) {
        is Form.Income -> {
            val r = form.record
            var name by rememberSaveable { mutableStateOf(r?.str("name") ?: "") }
            var cents by rememberSaveable { mutableStateOf(plain(r?.cents ?: 0)) }
            var date by rememberSaveable { mutableStateOf(r?.date ?: startDate) }
            var received by rememberSaveable { mutableStateOf(r?.flag("received") ?: true) }
            var salary by rememberSaveable { mutableStateOf(r?.flag("salary") ?: false) }
            Sheet(if (r == null) "Add income" else "Edit income", close, {
                val c = parseCents(cents)
                val early = received && date > today()
                if (c != null && !early) actions.save("income", r?.id, name.trim().ifEmpty { "Income" }.let { n ->
                    if (r != null) "$n updated." else if (received) "$n: ${money(c)} received." else "$n: ${money(c)} expected on ${dayName(date)}."
                }, R.drawable.ic_arrow_down_left, buildJsonObject {
                    put("name", name.trim().ifEmpty { "Income" }); put("cents", c); put("date", date); put("received", received); put("salary", salary)
                })
                if (c == null) BAD_AMOUNT else if (early) "Money you\u2019ve received can\u2019t have a future date. Change the date, or turn off \u201creceived\u201d." else null
            }, delete = r?.let { { delete(it, "Deleted ${it.str("name")}.") } }) {
                Field("Name", name) { name = it }
                Field("Amount", cents, true) { cents = it }
                DateField("Date", date, received) { date = it }
                Toggle("I\u2019ve received this money", received) { received = it }
                Toggle("Count as salary", salary) { salary = it }
            }
        }
        is Form.Bill -> {
            val r = form.record
            var name by rememberSaveable { mutableStateOf(r?.str("name") ?: "") }
            var cents by rememberSaveable { mutableStateOf(plain(r?.cents ?: 0)) }
            var due by rememberSaveable { mutableStateOf(r?.str("due") ?: startDate) }
            var often by rememberSaveable { mutableStateOf(if (r == null || r.flag("monthly")) (if ((r?.num("months") ?: 0) > 0) "months" else "${maxOf(1, r?.num("every") ?: 1)}") else "once") }
            var months by rememberSaveable { mutableStateOf(r?.num("months")?.takeIf { it > 0 }?.toString() ?: "") }
            var icon by rememberSaveable { mutableStateOf(r?.str("icon") ?: "") }
            Sheet(if (r == null) "Add bill" else "Edit bill", close, {
                val c = parseCents(cents)
                val count = if (often == "months") months.trim().toIntOrNull()?.takeIf { it in 1..360 } else 0
                if (c != null && count != null) actions.save("bill", r?.id, name.trim().ifEmpty { "Bill" }.let {
                    if (r != null) "$it updated." else if (count > 0) "$it added: ${money(c)} for ${plural(count, "month")}." else "$it added: ${money(c)}, due ${dayName(due)}."
                }, R.drawable.ic_receipt_text, buildJsonObject {
                    put("name", name.trim().ifEmpty { "Bill" }); put("cents", c); put("due", due); put("monthly", often != "once"); put("months", count); put("every", often.toIntOrNull() ?: 1); put("icon", icon)
                })
                if (c == null) BAD_AMOUNT else if (count == null) "Enter how many months you\u2019ll pay, from 1 to 360." else null
            }, delete = r?.let { { delete(it, "Deleted ${it.str("name")}. Past payments stay.") } }) {
                Field("Name", name) { name = it }
                Field("Amount", cents, true) { cents = it }
                DateField(if (r == null) "Due date" else "First due date", due) { due = it }
                Text("How often", fontWeight = FontWeight.SemiBold)
                val choices = listOf("1" to "Every month", "months" to "For a number of months", "2" to "Every 2 months", "3" to "Every 3 months", "6" to "Every 6 months", "12" to "Every year", "once" to "Just once")
                SameSize(2, choices.size) { i, size -> Choice(often == choices[i].first, choices[i].second, size) { often = choices[i].first } }
                if (often == "months") {
                    Field("Months to pay", months, tooLong = 3, whole = true) { months = it }
                    Text(if (r == null) "Already started? Use your next due date and the months you have left." else "Counted from the first due date.", color = LocalPalette.current.muted)
                }
                IconPicker(icon) { icon = it }
            }
        }
        is Form.Expense -> {
            val r = form.record
            var cents by rememberSaveable { mutableStateOf(plain(r.cents)) }
            var category by rememberSaveable { mutableStateOf(r.str("category")) }
            var note by rememberSaveable { mutableStateOf(r.str("note")) }
            var date by rememberSaveable { mutableStateOf(r.date) }
            Sheet("Edit spending", close, {
                val c = parseCents(cents)
                if (c != null) actions.save("expense", r.id, "Spending updated.", R.drawable.ic_check, buildJsonObject { put("cents", c); put("category", category); put("note", note.trim()); put("date", date) })
                if (c == null) BAD_AMOUNT else null
            }, delete = { delete(r, "Spending deleted.") }) {
                Field("Amount", cents, true) { cents = it }
                CategoryChips(category, (categories(records) + r.str("category")).distinct(), records) { category = it }
                Field("Note (optional)", note, tooLong = 200) { note = it }
                DateField("Date", date, true) { date = it }
            }
        }
        is Form.Payday -> {
            val r = form.record
            var name by rememberSaveable { mutableStateOf(r?.str("name") ?: "Salary") }
            var cents by rememberSaveable { mutableStateOf(plain(r?.cents ?: 0)) }
            var unit by rememberSaveable { mutableStateOf(r?.str("unit") ?: "week") }
            var interval by rememberSaveable { mutableStateOf(r?.num("interval") ?: 1L) }
            var days by remember { mutableStateOf(r?.ints("days")?.toSet() ?: setOf(5)) }
            var from by rememberSaveable { mutableStateOf(r?.str("from") ?: today()) }
            var notify by rememberSaveable { mutableStateOf(r?.flag("notify") ?: true) }
            Sheet(if (r == null) "Add salary days" else "Edit salary days", close, {
                val c = parseCents(cents)
                if (c == null) BAD_AMOUNT else if (days.isEmpty()) "Choose at least one day." else {
                    // A changed schedule applies from today, so it doesn't invent paydays in the past.
                    val changed = r != null && (r.str("unit") != unit || r.num("interval") != interval || r.ints("days").toSet() != days)
                    val start = if (changed && from == r!!.str("from") && from < today()) today() else from
                    val data = buildJsonObject {
                        put("name", name.trim().ifEmpty { "Salary" }); put("cents", c); put("notify", notify); put("unit", unit); put("interval", interval)
                        put("days", JsonArray(days.sorted().map { JsonPrimitive(it) })); put("from", start)
                    }
                    val next = Record("", "payday", 0, false, data)
                    actions.save("payday", r?.id, "${next.str("name")} days ${if (r == null) "added" else "updated"}: ${scheduleText(next)}.", R.drawable.ic_wallet, data)
                    null
                }
            }, delete = r?.let { { delete(it, "Deleted ${it.str("name")}. Salary you received stays.") } }) {
                Field("Name", name) { name = it }
                Field("Amount each time", cents, true) { cents = it }
                Text("Repeats", fontWeight = FontWeight.SemiBold)
                SameSize(2, 5) { i, size ->
                    val n = i + 1L
                    if (n < 5) Choice(unit == "week" && interval == n, if (n == 1L) "Every week" else "Every $n weeks", size) { if (unit != "week") days = setOf(5); unit = "week"; interval = n }
                    else Choice(unit == "month", "Every month", size) { if (unit != "month") days = setOf(15, 30); unit = "month"; interval = 1 }
                }
                DayChips(unit, days) { days = it }
                DateField("Starting from", from) { from = it }
                Toggle("Notify me on my phone", notify) { notify = it }
            }
        }
        is Form.Saving -> {
            val total = records.live("saving").sumOf { it.cents }
            var cents by rememberSaveable { mutableStateOf("") }
            var date by rememberSaveable { mutableStateOf(startDate) }
            val title = if (form.sign > 0) "Move to savings" else "Take from savings"
            Sheet(title, close, {
                val c = parseCents(cents)
                if (c == null) BAD_AMOUNT else if (form.sign < 0 && c > total) "You have ${money(total)} in savings." else {
                    actions.save("saving", null, "${money(c)} ${if (form.sign > 0) "moved to" else "taken from"} savings.${if (form.sign > 0) " Keep it up!" else ""}", R.drawable.ic_piggy_bank,
                        buildJsonObject { put("cents", c * form.sign); put("date", date); put("leftover", false) }, if (form.sign > 0) Tone.GOOD else Tone.WARN)
                    null
                }
            }, title) {
                Field("Amount", cents, true) { cents = it }
                DateField("Date", date, true) { date = it }
            }
        }
        is Form.Category -> {
            val existing = form.existing
            var name by rememberSaveable { mutableStateOf("") }
            var icon by rememberSaveable { mutableStateOf((iconNames(records)[existing ?: ""] as? JsonPrimitive)?.contentOrNull ?: "") }
            fun withIcon(category: String, settings: JsonObject): JsonObject {
                val icons: MutableMap<String, JsonElement> = iconNames(records).toMutableMap()
                if (icon.isEmpty()) icons.remove(category) else icons[category] = JsonPrimitive(icon)
                return JsonObject(settings + ("icons" to JsonObject(icons)))
            }
            Sheet(if (existing != null) "Icon for $existing" else "Add category", close, {
                val own = settingList(records, "categories")
                val n = name.trim()
                if (existing != null) {
                    actions.save("settings", "settings", "$existing has a new icon.", pickedIcon(icon) ?: CATEGORIES[existing] ?: R.drawable.ic_tag, withIcon(existing, settingsOf(records)))
                    null
                } else if (n.isEmpty()) "Enter a name."
                else if (categories(records).any { it.equals(n, ignoreCase = true) }) "You already have $n."
                else if (own.size >= 20) "You can have 20 categories of your own. Remove one in Settings first."
                else {
                    // Adding a usual one that was removed brings it back.
                    val usual = CATEGORIES.keys.find { it.equals(n, ignoreCase = true) }
                    val saved = usual ?: n
                    actions.save("settings", "settings", "$saved added to your categories.", pickedIcon(icon) ?: CATEGORIES[saved] ?: R.drawable.ic_tag,
                        withIcon(saved, if (usual != null) withList(records, "hidden", settingList(records, "hidden") - usual) else withList(records, "categories", own + n)))
                    null
                }
            }, if (existing != null) "Save" else "Add") {
                if (existing == null) Field("Name", name, tooLong = 24) { name = it }
                IconPicker(icon) { icon = it }
            }
        }
        is Form.Recap -> RecapSheet(form, records, money, close)
        Form.Arrange -> {
            var order by rememberSaveable { mutableStateOf(categories(records)) }
            Sheet("Arrange categories", close, {
                actions.save("settings", "settings", "Your categories are in their new order.", R.drawable.ic_tag, withList(records, "order", order))
                null
            }) {
                Text("Hold one, then drag it where you want it. The first one is picked for you on Home.", color = LocalPalette.current.muted)
                ArrangeTiles(order, records) { order = it }
            }
        }
        Form.Plan -> {
            val s = settingsOf(records)
            fun start(key: String) = plain(s[key]?.jsonPrimitive?.longOrNull ?: 0)
            var plan by rememberSaveable { mutableStateOf(start("savingsPlan")) }
            var goalName by rememberSaveable { mutableStateOf(s["goalName"]?.jsonPrimitive?.contentOrNull ?: "") }
            var goal by rememberSaveable { mutableStateOf(start("goalCents")) }
            fun read(t: String) = if (Regex("""\s*(0+(\.0+)?)?\s*""").matches(t)) 0L else parseCents(t)
            val old = savingSchedule(records)
            val daily = old != null && scheduleText(old) == "Every day"
            var often by rememberSaveable { mutableStateOf(if (old == null) "any" else if (daily) "day" else if (old.str("unit") == "month") "month" else "${old.num("interval")}") }
            var days by remember { mutableStateOf(if (old == null || daily) setOf(5) else old.ints("days").toSet()) }
            var notify by rememberSaveable { mutableStateOf(old?.flag("notify") ?: true) }
            var first by rememberSaveable { mutableStateOf(planDate(records, "savingsStart")) }
            var last by rememberSaveable { mutableStateOf(planDate(records, "savingsEnd")) }
            val basis = s - setOf("savingsSchedule", "savingsStart", "savingsEnd")
            fun stop() = actions.save("settings", "settings", "Savings plan stopped. Money you saved stays.", R.drawable.ic_piggy_bank, JsonObject(basis + ("savingsPlan" to JsonPrimitive(0))))
            Sheet("Savings plan", close, {
                val p = read(plan)
                val g = read(goal)
                val chosen = if (often == "day") (0..6).toSet() else days
                if (p == null || g == null) BAD_AMOUNT else if (often != "any" && p > 0 && chosen.isEmpty()) "Choose at least one day."
                else if (p > 0 && first.isNotEmpty() && last.isNotEmpty() && last < first) "The end date is before the start date." else {
                    val unit = if (often == "month") "month" else "week"
                    val interval = often.toLongOrNull() ?: 1L
                    // Unless a new start date says otherwise, new or changed days count from today, so nothing is missing from before.
                    val same = old != null && old.str("unit") == unit && old.num("interval") == interval && old.ints("days").toSet() == chosen
                    val now = today()
                    val from = if (first.isNotEmpty() && (first != planDate(records, "savingsStart") || first > now)) first else if (same && old!!.str("from") < now) old.str("from") else now
                    val dates = if (p == 0L) emptyMap() else mapOf("savingsStart" to first, "savingsEnd" to last).filterValues { it.isNotEmpty() }.mapValues { JsonPrimitive(it.value) }
                    val schedule = if (often == "any" || p == 0L) emptyMap<String, JsonElement>() else mapOf<String, JsonElement>("savingsSchedule" to buildJsonObject {
                        put("unit", unit); put("interval", interval); put("days", JsonArray(chosen.sorted().map { JsonPrimitive(it) })); put("notify", notify); put("from", from)
                    })
                    val basics = mapOf<String, JsonElement>("savingsPlan" to JsonPrimitive(p), "goalCents" to JsonPrimitive(g), "goalName" to JsonPrimitive(goalName.trim()))
                    if (p == 0L && start("savingsPlan").isNotEmpty()) actions.save("settings", "settings", "Savings plan stopped. Money you saved stays.", R.drawable.ic_piggy_bank, JsonObject(basis + basics))
                    else actions.save("settings", "settings", "Savings plan updated.", R.drawable.ic_piggy_bank, JsonObject(basis + basics + dates + schedule))
                    null
                }
            }) {
                Text("When to save", fontWeight = FontWeight.SemiBold)
                val choices = listOf("any" to "Any time in the month", "day" to "Every day", "1" to "Every week", "2" to "Every 2 weeks", "3" to "Every 3 weeks", "4" to "Every 4 weeks", "month" to "On dates each month")
                SameSize(2, choices.size) { i, size ->
                    val (key, label) = choices[i]
                    Choice(often == key, label, size) { if ((often == "month") != (key == "month")) days = if (key == "month") setOf(15, 30) else setOf(5); often = key }
                }
                if (often != "any" && often != "day") DayChips(if (often == "month") "month" else "week", days) { days = it }
                Field(if (often == "any") "Save each month" else "Save each time", plan, true) { plan = it }
                if (often != "any") Toggle("Remind me on my phone", notify) { notify = it }
                OptionalDate("Start date", first) { first = it }
                OptionalDate("End date", last) { last = it }
                Field("Saving for", goalName) { goalName = it }
                Field("Goal amount", goal, true) { goal = it }
                Text("Home sets this money aside so you don\u2019t spend it. It counts as saved only when you say so. With no dates, the plan keeps going until you change it.", color = LocalPalette.current.muted)
                if (start("savingsPlan").isNotEmpty()) TextButton({ stop(); close() }) { Text("Stop plan") }
            }
        }
    }
}

fun withList(records: List<Record>, key: String, names: List<String>) = JsonObject(settingsOf(records) + (key to JsonArray(names.map { JsonPrimitive(it) })))
fun newId() = java.util.UUID.randomUUID().toString()
fun settingsOf(records: List<Record>): JsonObject = JsonObject(
    mapOf("currency" to JsonPrimitive("USD"), "savingsPlan" to JsonPrimitive(0), "goalName" to JsonPrimitive(""), "goalCents" to JsonPrimitive(0)) +
        (records.live("settings").firstOrNull()?.data ?: emptyMap()))
