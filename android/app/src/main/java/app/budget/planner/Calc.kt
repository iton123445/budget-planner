package app.budget.planner

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit

// The same rules live in web/public/calc.js. Both are checked by shared/cases.json.

@Serializable
data class Record(val id: String, val type: String, val updatedAt: Long = 0, val deleted: Boolean = false, val data: JsonObject) {
    fun str(key: String) = (data[key] as? JsonPrimitive)?.contentOrNull ?: ""
    fun flag(key: String) = (data[key] as? JsonPrimitive)?.booleanOrNull ?: false
    fun num(key: String) = (data[key] as? JsonPrimitive)?.longOrNull ?: 0L
    fun ints(key: String) = (data[key] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.intOrNull } ?: emptyList()
    val cents get() = num("cents")
    val date get() = str("date")
}

data class Due(val billId: String, val month: String, val name: String, val due: String?, val cents: Long, val paidOn: String?, val paymentId: String?, val part: Int = 0, val of: Int = 0, val skipped: Boolean = false)
data class Plan(val billId: String, val name: String, val each: Long, val paid: Int, val of: Int, val cents: Long, val last: String, val finishedOn: String?) {
    val left get() = of - paid
}
data class Summary(
    val carried: Long, val received: Long, val expected: Long, val bills: Long, val unpaid: Long,
    val saved: Long, val reserve: Long, val spent: Long, val savingsTotal: Long
) {
    val leftover get() = carried + received - bills - saved - spent
    val free get() = leftover - reserve
}
data class Recap(val months: List<Pair<String, Long>>, val received: Long, val paid: Long, val spent: Long, val saved: Long, val bills: Int, val onTime: Int,
                 val best: String?, val finished: List<String>, val top: Pair<String, Long>?, val before: Long?)
/** [count] is 0 when no recap is waiting. [next] is the month the following one is ready. */
data class RecapReady(val count: Int, val end: String, val next: String)
data class Leftover(val month: String, val cents: Long)
data class SavingDue(val cents: Long, val date: String, val skip: List<String>)
data class PerDay(val days: Int, val cents: Long)
data class Salary(val received: Long, val expected: Long, val count: Int)

fun monthOf(date: String) = date.take(7)
fun addMonths(month: String, n: Int) = YearMonth.parse(month).plusMonths(n.toLong()).toString()
fun lastDay(month: String) = YearMonth.parse(month).atEndOfMonth().toString()
fun daysBetween(from: String, to: String) = ChronoUnit.DAYS.between(LocalDate.parse(from), LocalDate.parse(to)).toInt()
/** What is free, spread over the days left this month, today included. */
fun perDay(free: Long, now: String) = (daysBetween(now, lastDay(monthOf(now))) + 1).let { PerDay(it, Math.floorDiv(free, it.toLong())) }
fun today() = LocalDate.now().toString()
private fun onDay(month: String, day: Int) = YearMonth.parse(month).let { it.atDay(minOf(day, it.lengthOfMonth())) }.toString()

fun List<Record>.live(type: String) = filter { it.type == type && !it.deleted }

private fun Record.every() = maxOf(1, num("every").toInt())
private fun duesUntil(records: List<Record>, month: String, bills: List<Record> = records.live("bill")): List<Due> {
    val payments = records.live("payment").flatMap { listOf("${it.str("billId")}:${it.str("month")}" to it, it.str("billId") to it) }.toMap()
    return bills.flatMap { b ->
        val first = monthOf(b.str("due"))
        val day = b.str("due").drop(8).toInt()
        val months = if (b.flag("monthly")) generateSequence(first) { addMonths(it, b.every()) } else sequenceOf(first)
        val of = if (b.flag("monthly")) b.num("months").toInt() else 0
        (if (of > 0) months.take(of) else months).takeWhile { it <= month }.mapIndexed { i, m ->
            val p = payments[if (b.flag("monthly")) "${b.id}:$m" else b.id]
            Due(b.id, m, b.str("name"), onDay(m, day), p?.cents ?: b.cents, p?.str("paidOn"), p?.id, i + 1, of, p?.flag("skipped") == true)
        }.toList()
    }
}

/** Bills paid over a set number of months: how far along each one is. */
fun plans(records: List<Record>): List<Plan> = records.live("bill").filter { it.flag("monthly") && it.num("months") > 0 }.map { b ->
    val all = duesUntil(records, addMonths(monthOf(b.str("due")), b.num("months").toInt() - 1), listOf(b))
    val paid = all.filter { it.paidOn != null }
    Plan(b.id, b.str("name"), b.cents, paid.size, all.size, (all.size - paid.size) * b.cents, all.last().due!!, if (paid.size == all.size) paid.maxOf { it.paidOn!! } else null)
}.sortedBy { it.last }

private val EVERY_DAY = listOf("Small steps add up. Keep it up!", "Every entry makes your money clearer. Keep going!", "You\u2019re looking after your money. Well done!")
/** One encouraging line for today, based on how the month is really going. Null until there is something to go on. */
fun cheer(records: List<Record>, now: String, money: (Long) -> String): String? {
    val month = monthOf(now)
    val all = plans(records)
    val s = summary(records, month)
    if (records.none { !it.deleted && it.type != "settings" }) return null
    all.find { it.finishedOn != null && monthOf(it.finishedOn) == month }?.let { return "${it.name} is fully paid. That\u2019s ${money(it.each)} a month you can keep. Well done!" }
    if (s.free < 0) return "This month is tight, but you can turn it around. Start with one thing you can skip."
    all.find { it.left == 1 }?.let { return "One last payment and ${it.name} is done. You\u2019re almost there!" }
    val day = LocalDate.parse(now).toEpochDay()
    val dues = billsFor(records, month)
    val goal = records.live("settings").firstOrNull()?.num("goalCents") ?: 0L
    val lines = buildList {
        if (dues.isNotEmpty() && dues.all { it.paidOn != null }) add("Every bill this month is paid. Keep it up!")
        if (goal > 0 && s.savingsTotal >= goal) add("You reached your savings goal. Well done!")
        if (s.saved > 0) add("You saved ${money(s.saved)} this month. Keep it up!")
        all.filter { it.paid > 0 && it.left > 0 }.forEach { add("${it.paid} of ${it.of} payments done on ${it.name}. Keep going!") }
        add(EVERY_DAY[(day % EVERY_DAY.size).toInt()])
    }
    return lines[(day % lines.size).toInt()]
}

/** Bills to show for a month: due in it, still unpaid from before, or paid during it. */
fun billsFor(records: List<Record>, month: String): List<Due> {
    val dues = duesUntil(records, month).filter { !it.skipped && (monthOf(it.due!!) == month || it.paidOn == null || monthOf(it.paidOn) == month) }
    val shown = dues.mapNotNull { it.paymentId }.toSet()
    val others = records.live("payment").filter { it.id !in shown && !it.flag("skipped") && monthOf(it.str("paidOn")) == month }
        .map { Due(it.str("billId"), it.str("month"), it.str("name"), null, it.cents, it.str("paidOn"), it.id) }
    return (dues + others).sortedWith(compareBy({ it.paidOn != null }, { it.due ?: "" }))
}

/** Dates a salary or saving schedule falls on. Weeks start on Monday and count from the schedule's first week. */
private fun paydayDates(p: Record, start: String, end: String): List<String> {
    val from = p.str("from")
    val first = maxOf(from, start)
    if (first > end) return emptyList()
    val days = p.ints("days")
    val dates = if (p.str("unit") == "month") {
        generateSequence(monthOf(first)) { addMonths(it, 1) }.takeWhile { it <= monthOf(end) }.flatMap { m -> days.filter { it > 0 }.map { onDay(m, it) } }
    } else {
        fun week(d: LocalDate) = Math.floorDiv(d.toEpochDay() + 3, 7L)
        val base = week(LocalDate.parse(from))
        generateSequence(LocalDate.parse(first)) { it.plusDays(1) }.takeWhile { it.toString() <= end }
            .filter { it.dayOfWeek.value % 7 in days && (week(it) - base) % maxOf(1, p.num("interval")) == 0L }.map { it.toString() }
    }
    return dates.filter { it in first..end }.distinct().sorted().toList()
}

/** A month's income, including salary days not recorded yet. Those have `updatedAt` 0. A deleted one stays skipped. */
fun incomeFor(records: List<Record>, month: String): List<Record> {
    val known = records.filter { it.type == "income" }.map { it.id }.toSet()
    val planned = records.live("payday").flatMap { p ->
        paydayDates(p, "$month-01", lastDay(month)).map { date ->
            Record("${p.id}:$date", "income", data = buildJsonObject {
                put("name", p.str("name")); put("cents", p.cents); put("date", date); put("received", false); put("salary", true)
            })
        }
    }
    return (records.live("income").filter { monthOf(it.date) == month } + planned.filter { it.id !in known }).sortedBy { it.date }
}

/** Income that should have arrived by now, this month or last, but isn't marked received. */
fun dueIncome(records: List<Record>, now: String): List<Record> {
    val month = monthOf(now)
    return (incomeFor(records, addMonths(month, -1)) + incomeFor(records, month)).filter { !it.flag("received") && it.date <= now }
}

/** Salary to notify about: on the day and for two days after, until it is marked received. */
fun paydayReminders(records: List<Record>, now: String): List<Record> {
    val on = records.live("payday").filter { it.flag("notify") }
    return dueIncome(records, now).filter { r -> daysBetween(r.date, now) <= 2 && on.any { r.id.startsWith(it.id + ":") } }
}

fun salaryFor(records: List<Record>, month: String): Salary {
    val list = incomeFor(records, month).filter { it.flag("salary") }
    return Salary(list.filter { it.flag("received") }.sumOf { it.cents }, list.filter { !it.flag("received") }.sumOf { it.cents }, list.size)
}

/** The next unpaid date after [month] for each bill. */
/** Bills to look at: "all", "unpaid" or "paid", by "due", "amount" (highest first) or "name". Unpaid ones always come first. */
fun arrangeBills(list: List<Due>, show: String, by: String): List<Due> {
    val order: Comparator<Due> = when (by) { "amount" -> compareByDescending { it.cents }; "name" -> compareBy { it.name.lowercase() }; else -> compareBy { it.due ?: "" } }
    return list.filter { show == "all" || (show == "paid") == (it.paidOn != null) }.sortedWith(compareBy<Due> { it.paidOn != null }.then(order).thenBy { it.due ?: "" })
}

fun upcomingBills(records: List<Record>, month: String): List<Due> {
    val next = addMonths(month, 1)
    return records.live("bill").flatMap { b ->
        val first = monthOf(b.str("due"))
        val m = maxOf(first, next)
        if (!b.flag("monthly") && first <= month) emptyList()
        else duesUntil(records, addMonths(m, b.every() - 1), listOf(b)).filter { it.month >= m }.take(1).filter { it.paidOn == null }
    }.sortedBy { it.due }
}

/** When to save: a unit, interval, days and start like a salary schedule's. Null when it's any time in the month. */
fun savingSchedule(records: List<Record>): Record? = (records.live("settings").firstOrNull()?.data?.get("savingsSchedule") as? JsonObject)?.let { Record("", "payday", data = it) }
/** The plan's "savingsStart" or "savingsEnd", or "" when not set. */
fun planDate(records: List<Record>, key: String): String = records.live("settings").firstOrNull()?.str(key) ?: ""
/** Saving days from [start] to [end], without the skipped ones or those after the plan's own end. */
private fun savingDates(records: List<Record>, schedule: Record, start: String, end: String): List<String> {
    val skipped = records.live("rollover").map { it.id }.toSet()
    val last = planDate(records, "savingsEnd")
    return paydayDates(schedule, start, end).filter { (last.isEmpty() || it <= last) && "saveskip:$it" !in skipped }
}
/** Money put aside for the plan in a month. What was saved before a schedule started doesn't count for it. */
private fun savedForPlan(records: List<Record>, month: String, from: String) =
    records.live("saving").filter { monthOf(it.date) == month && it.date >= from && !it.flag("leftover") && it.cents > 0 }.sumOf { it.cents }

/** What should have been saved by now this month but wasn't: the amount, its latest day, and the days to skip instead. */
fun savingDue(records: List<Record>, now: String): SavingDue? {
    val schedule = savingSchedule(records) ?: return null
    val each = records.live("settings").first().num("savingsPlan")
    if (each <= 0) return null
    val dates = savingDates(records, schedule, "${monthOf(now)}-01", now)
    val cents = dates.size * each - savedForPlan(records, monthOf(now), schedule.str("from"))
    return if (cents > 0) SavingDue(cents, dates.last(), dates.takeLast(((cents + each - 1) / each).toInt())) else null
}

fun summary(records: List<Record>, month: String): Summary {
    val end = lastDay(month)
    val income = records.live("income").filter { it.flag("received") }
    val payments = records.live("payment")
    val expenses = records.live("expense")
    val savings = records.live("saving")
    fun List<Record>.within(key: String = "date") = filter { monthOf(it.str(key)) == month }
    fun List<Record>.before(key: String = "date") = filter { monthOf(it.str(key)) < month }.sumOf { it.cents }
    val schedule = savingSchedule(records)
    val last = planDate(records, "savingsEnd")
    // Without saving days, a plan counts for every month it touches.
    val times = if (schedule != null) savingDates(records, schedule, "$month-01", end).size
        else if (planDate(records, "savingsStart") <= end && (last.isEmpty() || last >= "$month-01")) 1 else 0
    val unpaid = duesUntil(records, month).filter { it.paidOn == null || it.paidOn > end }.sumOf { it.cents }
    return Summary(
        carried = income.before() - payments.before("paidOn") - expenses.before() - savings.before(),
        received = income.within().sumOf { it.cents },
        expected = incomeFor(records, month).filter { !it.flag("received") }.sumOf { it.cents },
        bills = payments.within("paidOn").sumOf { it.cents } + unpaid,
        unpaid = unpaid,
        saved = savings.within().sumOf { it.cents },
        reserve = maxOf(0L, (records.live("settings").firstOrNull()?.num("savingsPlan") ?: 0L) * times - savedForPlan(records, month, schedule?.str("from") ?: "")),
        spent = expenses.within().sumOf { it.cents },
        savingsTotal = savings.sumOf { it.cents }
    )
}

val REMIND = listOf(3, 1, 0)
fun remindDays(records: List<Record>) = records.live("settings").firstOrNull()?.takeIf { it.data["remind"] is JsonArray }?.ints("remind") ?: REMIND
/** Bills to notify about today: on the chosen days before (0 is the day itself), and every day while overdue. */
fun reminders(records: List<Record>, now: String): List<Pair<Due, Int>> =
    duesUntil(records, addMonths(monthOf(now), 1)).filter { it.paidOn == null }
        .map { it to daysBetween(now, it.due!!) }.filter { (_, days) -> days < 0 || days in remindDays(records) }.sortedBy { it.first.due }

private fun Record.day() = date.ifEmpty { str("paidOn") }
/** Months with entries, newest first. */
fun usedMonths(records: List<Record>) = records.filter { !it.deleted && !it.flag("skipped") }.map { it.day() }.filter { it.isNotEmpty() }.map(::monthOf).distinct().sortedDescending()

/**
 * What to change to erase a month ("2027-01"), a year ("2027") or, without a period, everything. Erased entries become empty deleted ones.
 * Within a period, bills still to pay stay. A repeating bill's payment becomes a hidden one of 0, so that month doesn't turn overdue again.
 */
fun clearing(records: List<Record>, period: String?, now: String, settings: JsonObject): List<Record> {
    fun gone(r: Record) = Record(r.id, r.type, 0, true, JsonObject(emptyMap()))
    val full = records.filter { !it.deleted || it.data.isNotEmpty() }
    if (period == null) return full.filter { it.type != "settings" }.map(::gone) + Record("settings", "settings", 0, false, settings)
    val known = records.map { it.id }.toSet()
    val bills = records.live("bill").associateBy { it.id }
    val months = (if (period.length == 7) listOf(period) else (1..12).map { "$period-" + "$it".padStart(2, '0') }).filter { it <= monthOf(now) }
    val stored = full.filter { it.day().startsWith(period) }.flatMap { r ->
        val bill = bills[r.str("billId")]
        when {
            r.type != "payment" || r.deleted || bill == null -> listOf(gone(r))
            !bill.flag("monthly") -> listOf(gone(r), gone(bill))
            r.flag("skipped") -> emptyList()
            else -> listOf(Record(r.id, r.type, 0, false, JsonObject(r.data + mapOf("name" to JsonPrimitive(""), "cents" to JsonPrimitive(0), "skipped" to JsonPrimitive(true)))))
        }
    }
    // Salary days nobody recorded would otherwise show up as expected again.
    return stored + months.flatMap { incomeFor(records, it) }.filter { it.id !in known && it.date <= now }.map(::gone)
}

/** What happened in the [count] months up to [end]. "before" is what was saved in as many months before that, if the planner was in use then. */
fun recap(records: List<Record>, end: String, count: Int): Recap {
    val list = (1 - count..0).map { addMonths(end, it) }
    fun of(type: String, day: String = "date") = records.live(type).filter { monthOf(it.str(day)) in list }
    fun savedIn(m: String) = records.live("saving").filter { monthOf(it.date) == m }.sumOf { it.cents }
    val months = list.map { it to savedIn(it) }
    val payments = of("payment", "paidOn").filter { !it.flag("skipped") }
    val spending = of("expense")
    val earlier = addMonths(list.first(), -count)
    val first = usedMonths(records).lastOrNull()
    return Recap(
        months, of("income").filter { it.flag("received") }.sumOf { it.cents }, payments.sumOf { it.cents }, spending.sumOf { it.cents }, months.sumOf { it.second },
        payments.size, duesUntil(records, addMonths(end, 12)).count { it.paidOn != null && !it.skipped && monthOf(it.paidOn) in list && it.paidOn <= it.due!! },
        months.maxBy { it.second }.takeIf { it.second > 0 }?.first, plans(records).filter { it.finishedOn != null && monthOf(it.finishedOn) in list }.map { it.name },
        spending.groupBy { it.str("category") }.map { (name, all) -> name to all.sumOf { it.cents } }.sortedWith(compareByDescending<Pair<String, Long>> { it.second }.thenBy { it.first }).firstOrNull(),
        if (first != null && first <= earlier) (0 until count).sumOf { savedIn(addMonths(earlier, it)) } else null
    )
}
/** One kind, true sentence about a recap. */
fun praise(r: Recap, count: Int, money: (Long) -> String): String {
    val part = if (r.received > 0) r.saved * 100 / r.received else 0
    return when {
        r.received == 0L && r.paid == 0L && r.spent == 0L && r.saved == 0L -> "Nothing here yet. Your recap fills up as you log income, bills and savings."
        r.saved > 0 && r.before != null && r.saved > r.before -> "That\u2019s ${money(r.saved - r.before)} more than the ${if (count == 12) "year" else "$count months"} before. Great job!"
        r.saved > 0 && part in 1..100 -> "You kept $part% of everything you received. Great job!"
        r.saved > 0 -> "Every bit you save counts. Keep it up!"
        r.bills > 0 -> "You paid ${r.bills} ${if (r.bills == 1) "bill" else "bills"}. That takes discipline. Well done!"
        else -> "You kept track of your money. That\u2019s how it starts. Keep going!"
    }
}
data class ShareWords(val label: String, val big: String, val line: String, val facts: List<String>)
/** The big words of the share video on the way up: [part] goes from 0 to 1. */
fun countingUp(words: ShareWords, r: Recap, part: Float, money: ((Long) -> String)?): String = when {
    part >= 1f -> words.big
    money != null && (r.saved > 0 || r.bills > 0) -> money(Math.round((if (r.saved > 0) r.saved else r.paid) * part.toDouble()))
    else -> words.big.replace(Regex("^\\d+")) { Math.round(it.value.toInt() * part).toString() }
}
/** A recap without the parts someone chose to hide, so nothing built from it can show them. [hide] holds saved, received, paid, spent or left. */
fun recapShown(full: Recap, hide: List<String>): Recap {
    var r = full
    if ("saved" in hide) r = r.copy(saved = 0, best = null, before = null, months = r.months.map { it.first to 0L })
    if ("received" in hide) r = r.copy(received = 0)
    if ("paid" in hide) r = r.copy(paid = 0, bills = 0, onTime = 0, finished = emptyList())
    if ("spent" in hide) r = r.copy(spent = 0, top = null)
    return r
}
/** The words on the picture people can share. Without [money] it shows no amounts at all. Names of bills and categories never appear. */
fun shareWords(r: Recap, count: Int, money: ((Long) -> String)?): ShareWords {
    val part = if (r.received > 0) r.saved * 100 / r.received else 0
    val span = if (count == 12) "1 year" else "$count months"
    val bills = "${r.bills} ${if (r.bills == 1) "bill" else "bills"}"
    val (label, big, line) = when {
        r.saved > 0 && money != null -> Triple("I saved", money(r.saved), "in $span")
        r.saved > 0 && part in 1..100 -> Triple("I saved", "$part%", "of everything I received")
        r.saved > 0 -> Triple("I saved money in", "${r.months.count { it.second > 0 }} of $count", "months")
        r.bills > 0 && money != null -> Triple("I paid", money(r.paid), "in bills over $span")
        r.bills > 0 -> Triple("I paid", bills, "in $span")
        else -> Triple("I\u2019m", "tracking", "my money")
    }
    val facts = mutableListOf<String>()
    if (r.bills > 0) facts += if (r.bills == 1 && r.onTime == 1) "$bills paid on time" else if (r.onTime == r.bills) "$bills paid, all on time" else if (r.onTime > 0) "$bills paid, ${r.onTime} on time" else "$bills paid"
    if (r.finished.isNotEmpty()) facts += "${r.finished.size} payment ${if (r.finished.size == 1) "plan" else "plans"} finished"
    return ShareWords(label, big, line, facts)
}
/** The recap that is ready this month: after every 3 months of using the planner, for 3, 6, 9 or 12 months. */
fun recapReady(records: List<Record>, now: String): RecapReady? {
    val month = monthOf(now)
    val first = usedMonths(records).lastOrNull()?.takeIf { it <= month } ?: return null
    val used = ChronoUnit.MONTHS.between(YearMonth.parse(first), YearMonth.parse(month)).toInt()
    val end = addMonths(month, -1)
    val waiting = used > 0 && used % 3 == 0 && records.live("rollover").none { it.id == "recap:$end" }
    return RecapReady(if (!waiting) 0 else if (used % 12 == 0) 12 else used % 12, end, addMonths(month, 3 - used % 3))
}

fun leftoverPrompt(records: List<Record>, now: String): Leftover? {
    val month = addMonths(monthOf(now), -1)
    if (records.live("rollover").any { it.id == "rollover:$month" }) return null
    return summary(records, month).leftover.takeIf { it > 0 }?.let { Leftover(month, it) }
}

/** "1,500.50" -> 150050, or null when it is not a usable amount. */
fun parseCents(text: String): Long? {
    val t = text.trim().replace(",", "")
    if (!Regex("""\d{1,9}(\.\d{1,2})?""").matches(t)) return null
    return (t.substringBefore('.').toLong() * 100 + t.substringAfter('.', "").padEnd(2, '0').toLong()).takeIf { it > 0 }
}
