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

data class Due(val billId: String, val month: String, val name: String, val due: String?, val cents: Long, val paidOn: String?, val paymentId: String?, val part: Int = 0, val of: Int = 0)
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
data class Leftover(val month: String, val cents: Long)
data class Salary(val received: Long, val expected: Long, val count: Int)

fun monthOf(date: String) = date.take(7)
fun addMonths(month: String, n: Int) = YearMonth.parse(month).plusMonths(n.toLong()).toString()
fun lastDay(month: String) = YearMonth.parse(month).atEndOfMonth().toString()
fun daysBetween(from: String, to: String) = ChronoUnit.DAYS.between(LocalDate.parse(from), LocalDate.parse(to)).toInt()
fun today() = LocalDate.now().toString()
private fun onDay(month: String, day: Int) = YearMonth.parse(month).let { it.atDay(minOf(day, it.lengthOfMonth())) }.toString()

fun List<Record>.live(type: String) = filter { it.type == type && !it.deleted }

private fun duesUntil(records: List<Record>, month: String, bills: List<Record> = records.live("bill")): List<Due> {
    val payments = records.live("payment").flatMap { listOf("${it.str("billId")}:${it.str("month")}" to it, it.str("billId") to it) }.toMap()
    return bills.flatMap { b ->
        val first = monthOf(b.str("due"))
        val day = b.str("due").drop(8).toInt()
        val months = if (b.flag("monthly")) generateSequence(first) { addMonths(it, 1) } else sequenceOf(first)
        val of = if (b.flag("monthly")) b.num("months").toInt() else 0
        (if (of > 0) months.take(of) else months).takeWhile { it <= month }.mapIndexed { i, m ->
            val p = payments[if (b.flag("monthly")) "${b.id}:$m" else b.id]
            Due(b.id, m, b.str("name"), onDay(m, day), p?.cents ?: b.cents, p?.str("paidOn"), p?.id, i + 1, of)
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
    val dues = duesUntil(records, month).filter { monthOf(it.due!!) == month || it.paidOn == null || monthOf(it.paidOn) == month }
    val shown = dues.mapNotNull { it.paymentId }.toSet()
    val others = records.live("payment").filter { it.id !in shown && monthOf(it.str("paidOn")) == month }
        .map { Due(it.str("billId"), it.str("month"), it.str("name"), null, it.cents, it.str("paidOn"), it.id) }
    return (dues + others).sortedWith(compareBy({ it.paidOn != null }, { it.due ?: "" }))
}

/** Dates a salary schedule falls on. Weeks start on Monday and count from the schedule's first week. */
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
fun upcomingBills(records: List<Record>, month: String): List<Due> {
    val next = addMonths(month, 1)
    return records.live("bill").flatMap { b ->
        val first = monthOf(b.str("due"))
        val m = maxOf(first, next)
        if (!b.flag("monthly") && first <= month) emptyList()
        else duesUntil(records, m, listOf(b)).filter { it.month == m && it.paidOn == null }
    }.sortedBy { it.due }
}

fun summary(records: List<Record>, month: String): Summary {
    val end = lastDay(month)
    val income = records.live("income").filter { it.flag("received") }
    val payments = records.live("payment")
    val expenses = records.live("expense")
    val savings = records.live("saving")
    fun List<Record>.within(key: String = "date") = filter { monthOf(it.str(key)) == month }
    fun List<Record>.before(key: String = "date") = filter { monthOf(it.str(key)) < month }.sumOf { it.cents }
    val planned = savings.within().filter { !it.flag("leftover") && it.cents > 0 }.sumOf { it.cents }
    val unpaid = duesUntil(records, month).filter { it.paidOn == null || it.paidOn > end }.sumOf { it.cents }
    return Summary(
        carried = income.before() - payments.before("paidOn") - expenses.before() - savings.before(),
        received = income.within().sumOf { it.cents },
        expected = incomeFor(records, month).filter { !it.flag("received") }.sumOf { it.cents },
        bills = payments.within("paidOn").sumOf { it.cents } + unpaid,
        unpaid = unpaid,
        saved = savings.within().sumOf { it.cents },
        reserve = maxOf(0L, (records.live("settings").firstOrNull()?.num("savingsPlan") ?: 0L) - planned),
        spent = expenses.within().sumOf { it.cents },
        savingsTotal = savings.sumOf { it.cents }
    )
}

/** Bills to notify about today: 3 days before, 1 day before, on the day, and every day while overdue. */
fun reminders(records: List<Record>, now: String): List<Pair<Due, Int>> =
    duesUntil(records, addMonths(monthOf(now), 1)).filter { it.paidOn == null }
        .map { it to daysBetween(now, it.due!!) }.filter { (_, days) -> days <= 1 || days == 3 }.sortedBy { it.first.due }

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
