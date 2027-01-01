package app.budget.planner

import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class CalcTest {
    private val cases = Json.parseToJsonElement(File("../../shared/cases.json").readText()).jsonArray.map { it.jsonObject }
    private fun JsonObject.text(key: String) = getValue(key).jsonPrimitive.content

    @Test fun sharedCases() {
        assertTrue(cases.size >= 22)
        for (c in cases) {
            val name = c.text("name")
            val records = c.getValue("records").jsonArray.map { Json.decodeFromJsonElement<Record>(it) }
            fun numbers(all: List<Record>) = summary(all, c.text("month")).let { s -> mapOf("carried" to s.carried, "received" to s.received, "expected" to s.expected, "bills" to s.bills, "unpaid" to s.unpaid,
                "saved" to s.saved, "reserve" to s.reserve, "spent" to s.spent, "free" to s.free, "leftover" to s.leftover, "savingsTotal" to s.savingsTotal) }
            assertEquals(name, c.getValue("summary").jsonObject.mapValues { it.value.jsonPrimitive.long }, numbers(records))
            val now = c.text("today")
            assertEquals(name, c.getValue("reminders").jsonArray.map { it.jsonObject }.map { Triple(it.text("name"), it.text("due"), it.getValue("days").jsonPrimitive.int) },
                reminders(records, now).map { (d, days) -> Triple(d.name, d.due, days) })
            assertEquals(name, (c["prompt"] as? JsonObject)?.let { Leftover(it.text("month"), it.getValue("cents").jsonPrimitive.long) }, leftoverPrompt(records, now))
            c["upcoming"]?.let { list -> assertEquals(name, list.jsonArray.map { it.jsonPrimitive.content }, upcomingBills(records, c.text("month")).map { it.due }) }
            assertEquals(name, c.getValue("cheer").jsonPrimitive.contentOrNull, cheer(records, now) { "$it" })
            assertEquals(name, (c["saving"] as? JsonObject)?.let { d -> SavingDue(d.getValue("cents").jsonPrimitive.long, d.text("date"), d.getValue("skip").jsonArray.map { it.jsonPrimitive.content }) }, savingDue(records, now))
            c["plans"]?.let { list -> assertEquals(name, list.jsonArray.map { it.jsonObject }.map { p -> listOf(p.text("name"), p.text("paid"), p.text("of"), p.text("left"), p.text("cents"), p.text("last")) },
                plans(records).map { listOf(it.name, "${it.paid}", "${it.of}", "${it.left}", "${it.cents}", it.last) }) }
            c["recap"]?.jsonObject?.let { want ->
                val r = recap(records, want.text("end"), want.getValue("count").jsonPrimitive.int)
                val got = buildJsonObject {
                    putJsonArray("months") { r.months.forEach { (m, saved) -> addJsonObject { put("month", m); put("saved", saved) } } }
                    put("received", r.received); put("paid", r.paid); put("spent", r.spent); put("saved", r.saved); put("bills", r.bills); put("onTime", r.onTime); put("best", r.best)
                    putJsonArray("finished") { r.finished.forEach { add(it) } }
                    put("top", r.top?.let { (n, cents) -> buildJsonObject { put("name", n); put("cents", cents) } } ?: JsonNull)
                    put("before", r.before)
                }
                assertEquals(name, want.getValue("is").toString(), got.toString())
                assertEquals(name, want.text("praise"), praise(r, want.getValue("count").jsonPrimitive.int) { "$it" })
                val none = recapShown(r, listOf("saved", "received", "paid", "spent"))
                assertEquals(name, listOf(0L, 0L, 0L, 0L), listOf(none.saved, none.received, none.paid, none.spent))
                assertTrue(name, none.best == null && none.top == null && none.before == null && none.finished.isEmpty() && none.months.all { it.second == 0L })
                assertEquals(name, r, recapShown(r, emptyList()))
                val words = listOf(shareWords(r, want.getValue("count").jsonPrimitive.int, null), shareWords(r, want.getValue("count").jsonPrimitive.int) { "$it" })
                assertEquals(name, want.getValue("share").jsonArray.map { w -> w.jsonObject.let { o -> ShareWords(o.text("label"), o.text("big"), o.text("line"), o.getValue("facts").jsonArray.map { it.jsonPrimitive.content }) } }, words)
                assertEquals(name, listOf("0%", "4%", "8%"), listOf(0f, .5f, 1f).map { countingUp(words[0], r, it, null) })
                assertEquals(name, listOf("0", "25000", "50000"), listOf(0f, .5f, 1f).map { part -> countingUp(words[1], r, part) { "$it" } })
            }
            c["ready"]?.jsonObject?.let { assertEquals(name, RecapReady(it.getValue("count").jsonPrimitive.int, it.text("end"), it.text("next")), recapReady(records, now)) }
            c["clear"]?.jsonObject?.let { want ->
                val none = JsonObject(emptyMap())
                val changed = clearing(records, want.text("period"), c.text("today"), none)
                fun ids(key: String) = want.getValue(key).jsonArray.map { it.jsonPrimitive.content }
                assertEquals(name, ids("gone"), changed.filter { it.deleted && it.data.isEmpty() }.map { it.id }.sorted())
                assertEquals(name, ids("skipped"), changed.filter { !it.deleted }.map { it.id }.sorted())
                val after = (records.associateBy { it.id } + changed.associateBy { it.id }).values.toList()
                assertEquals(name, want.getValue("summary").jsonObject.mapValues { it.value.jsonPrimitive.long }, numbers(after))
                assertEquals(name, emptyList<Record>(), clearing(after, want.text("period"), c.text("today"), none))
                assertTrue(name, clearing(records, null, c.text("today"), none).all { it.data.isEmpty() && it.deleted == (it.type != "settings") })
            }
            val salary = c["salary"]?.jsonObject ?: continue
            assertEquals(name, Salary(salary.getValue("received").jsonPrimitive.long, salary.getValue("expected").jsonPrimitive.long, salary.getValue("count").jsonPrimitive.int),
                salaryFor(records, c.text("month")))
            assertEquals(name, c.getValue("due").jsonArray.map { it.jsonPrimitive.content }, dueIncome(records, now).map { it.date })
            assertEquals(name, c.getValue("paydays").jsonArray.map { it.jsonObject.text("date") }, paydayReminders(records, now).map { it.date })
        }
    }

    @Test fun backups() {
        for (c in cases) {
            val all = c.getValue("records").jsonArray.map { Json.decodeFromJsonElement<Record>(it) }
            assertEquals(all, readBackup(makeBackup(all)))
        }
        val erased = listOf(Record("x", "bill", 5, true, JsonObject(emptyMap())))
        assertEquals(erased, readBackup(makeBackup(erased)))
        assertThrows(BadBackup::class.java) { readBackup(makeBackup(erased.map { it.copy(deleted = false) })) }
        fun rec(id: String, cents: Int, deleted: Boolean = false) = Record(id, "expense", 5, deleted, buildJsonObject { put("cents", cents); put("category", "Food"); put("note", ""); put("date", "2027-01-01") })
        val good = makeBackup(listOf(rec("a", 1)))
        for (bad in listOf("", "hello", "[]", "{}", good.replace("expense", "x"), good.replace(":1,\"category", ":\"1\",\"category"), good.replace("2027-01-01", "2027-02-30")))
            assertThrows(bad, BadBackup::class.java) { readBackup(bad) }
        val now = listOf(rec("same", 1), rec("changed", 9), rec("lost", 3, true), rec("added-later", 4), rec("kept", 6)).associateBy { it.id }
        assertEquals(listOf("changed", "lost", "gone"), toRestore(now, listOf(rec("same", 1), rec("changed", 2), rec("lost", 3), rec("gone", 5), rec("kept", 6, true))).map { it.id })
    }

    @Test fun freeMoneyPerDay() {
        assertEquals(PerDay(31, 136204), perDay(4222350, "2027-01-01"))
        assertEquals(PerDay(1, 5000), perDay(5000, "2027-01-31"))
        assertEquals(PerDay(3, 33), perDay(100, "2028-02-27"))
    }

    @Test fun amounts() {
        assertEquals(150050L, parseCents("1,500.50"))
        assertEquals(10L, parseCents("0.1"))
        assertEquals(2000L, parseCents(" 20 "))
        for (bad in listOf("", "0", "-5", "1.234", "abc", "1e5", "99999999999")) assertNull(bad, parseCents(bad))
    }

    // Expected value made with Node's crypto, so the phone and the website accept the same password.
    @Test fun passwordMatchesWebsite() = assertEquals("4f329475c2790635ec48991d799afc41ac5807010573a6da5fefc28221106488",
        stretch("p\u00e4ssword-\u00f1-123", "00112233445566778899aabbccddeeff"))
}
