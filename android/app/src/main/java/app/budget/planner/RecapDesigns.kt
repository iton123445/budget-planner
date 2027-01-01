package app.budget.planner

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Typeface
import kotlin.math.roundToInt

/** The looks a shared recap can have. app.js has the same ones. */
enum class Design(val label: String) { CLASSIC("Classic"), RING("Ring"), COINS("Coins"), RECEIPT("Receipt") }

private const val WHITE = 0xFFFFFFFF.toInt()
private const val GOLD = 0xFFF6C044.toInt()

/** Paints one moment of a shared recap, [ms] into its video. */
class Brush(val c: Canvas, private val ms: Float, font: Typeface) {
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = font }
    var seen = 1f
    fun at(start: Int, length: Int) = ((ms - start) / length).coerceIn(0f, 1f)
    fun ease(p: Float) = 1 - (1 - p) * (1 - p) * (1 - p)
    fun color(value: Int) { paint.color = value; paint.alpha = (255 * seen).toInt() }
    fun fade(start: Int, draw: () -> Unit) { seen = at(start, 350); draw(); seen = 1f }
    fun text(value: String, x: Float, y: Float, size: Int, weight: Int, tint: Int, width: Float = 900f, fitting: String = value) {
        paint.fontVariationSettings = "'wght' $weight"
        color(tint)
        var fit = size
        paint.textSize = fit.toFloat()
        while (paint.measureText(fitting) > width && fit > 20) { fit -= 4; paint.textSize = fit.toFloat() }
        c.drawText(value, x, y, paint)
    }
    private fun aligned(side: Paint.Align, draw: () -> Unit) { paint.textAlign = side; draw(); paint.textAlign = Paint.Align.LEFT }
    fun mid(value: String, x: Float, y: Float, size: Int, weight: Int, tint: Int, width: Float = 900f, fitting: String = value) = aligned(Paint.Align.CENTER) { text(value, x, y, size, weight, tint, width, fitting) }
    fun right(value: String, x: Float, y: Float, size: Int, weight: Int, tint: Int, width: Float) = aligned(Paint.Align.RIGHT) { text(value, x, y, size, weight, tint, width) }
    fun block(x: Float, y: Float, width: Float, height: Float, radius: Float, tint: Int) {
        color(tint)
        c.drawRoundRect(x, y, x + width, y + height, radius, radius, paint)
    }
    fun logo(x: Float, y: Float, scale: Float, vararg colors: Long) = drawLogo(c, x, y, scale, colors.map { it.toInt() }) { at(200 + it * 150, 600) }
}

private fun title(count: Int) = "My ${spanName(count)} recap"
private fun range(r: Recap, end: String) = "${monthYear(r.months.first().first)} to ${monthYear(end)}"

fun Brush.ring(r: Recap, count: Int, end: String, words: ShareWords, money: ((Long) -> String)?) {
    val pale = 0xFFB5D4F4.toInt()
    c.drawColor(0xFF042C53.toInt())
    logo(90f, 90f, 1.6f, 0xFFFFFFFF, 0xFFF6C044, 0xFF85B7EB)
    fade(600) { text("Budget planner", 200f, 148f, 40, 700, WHITE, 700f) }
    fade(800) { mid(title(count), 540f, 300f, 60, 800, WHITE); mid(range(r, end), 540f, 356f, 36, 500, pale) }
    fun round(to: Float, tint: Int) {
        color(tint)
        paint.style = Paint.Style.STROKE; paint.strokeWidth = 54f; paint.strokeCap = Paint.Cap.ROUND
        c.drawArc(278f, 433f, 802f, 957f, -90f, 360 * to, false, paint)
        paint.style = Paint.Style.FILL
    }
    fade(900) { round(1f, 0xFF154A80.toInt()) }
    // How much of what came in was saved, or how many bills were on time.
    val part = if (r.saved > 0) (if (r.received > 0) r.saved.toFloat() / r.received else 1f) else if (r.bills > 0) r.onTime.toFloat() / r.bills else 0f
    val full = part.coerceAtMost(1f) * ease(at(1100, 1600))
    if (full > 0) round(full, GOLD)
    fade(1100) {
        mid(words.label, 540f, 610f, 44, 700, WHITE, 400f)
        mid(countingUp(words, r, ease(at(1100, 1400)), money), 540f, 735f, 130, 800, WHITE, 400f, words.big)
    }
    if (money != null && r.saved > 0 && r.received > 0 && part <= 1) fade(2300) { mid("${r.saved * 100 / r.received}% of what I received", 540f, 800f, 32, 500, pale, 380f) }
    fade(2400) { mid(words.line, 540f, 1060f, 46, 700, WHITE) }
    words.facts.forEachIndexed { i, fact -> fade(3300 + i * 350) { mid(fact, 540f, 1150f + i * 64, 40, 500, pale) } }
}

fun Brush.coins(r: Recap, count: Int, end: String, words: ShareWords, money: ((Long) -> String)?) {
    val pale = 0xFF9FE1CB.toInt()
    c.drawColor(0xFF085041.toInt())
    logo(90f, 90f, 1.6f, 0xFFFFFFFF, 0xFFF6C044, 0xFF5DCAA5)
    fade(600) { text("Budget planner", 200f, 148f, 40, 700, WHITE, 700f) }
    fade(800) { text(title(count), 90f, 300f, 56, 800, WHITE); text(range(r, end), 90f, 356f, 36, 500, pale) }
    fade(1100) {
        text(words.label, 90f, 475f, 48, 700, WHITE)
        text(countingUp(words, r, ease(at(1100, 1400)), money), 90f, 625f, 160, 800, GOLD, 900f, words.big)
    }
    fade(2200) { text(words.line, 90f, 695f, 44, 500, WHITE) }
    var y = 820f
    if (r.best != null) {
        val top = r.months.maxOf { it.second }.toFloat()
        val slot = 900f / count
        val wide = minOf(slot - 10, 150f)
        r.months.forEachIndexed { i, (m, saved) ->
            val many = if (saved > 0) (saved / top * 9).roundToInt().coerceAtLeast(1) else 0
            val x = 90 + slot * i + (slot - wide) / 2
            for (k in 0 until many) {
                val fall = at(2400 + i * 900 / count + k * 110, 420)
                if (fall == 0f) continue
                val high = 1092 - (k + 1) * 32 - (1 - ease(fall)) * 420
                seen = (fall * 3).coerceAtMost(1f)
                block(x, high, wide, 30f, 12f, 0xFFB9791A.toInt())
                block(x, high, wide, 24f, 12f, GOLD)
                block(x + wide * .18f, high + 9, wide * .64f, 5f, 2f, 0xFFD99A24.toInt())
                seen = 1f
            }
            fade(2300) { mid(if (count > 6) shortMonth(m).take(1) else shortMonth(m), x + wide / 2, 1140f, 32, 500, pale, slot) }
        }
        fade(2300) { block(90f, 1095f, 900f, 3f, 0f, 0xFF2B7A66.toInt()) }
        y = 1220f
    }
    words.facts.forEachIndexed { i, fact ->
        fade(3900 + i * 350) {
            block(90f, y + i * 62 - 29, 30f, 30f, 15f, GOLD)
            text(fact, 142f, y + i * 62, 38, 700, WHITE, 848f)
        }
    }
}

fun Brush.receipt(r: Recap, count: Int, end: String, words: ShareWords, money: ((Long) -> String)?) {
    val ink = 0xFF10382B.toInt()
    val soft = 0xFF4B5F57.toInt()
    c.drawColor(0xFF14654A.toInt())
    // A long recap adds its first months together, so the lines still add up to the total.
    val all = r.months.filter { if (money != null) it.second != 0L else it.second > 0 }
    val good = if (all.size > 5) all.takeLast(4) else all
    val older = all.dropLast(good.size)
    val rows = buildList {
        if (older.isNotEmpty()) add("${older.size} earlier months" to (money?.invoke(older.sumOf { it.second }) ?: "Saved"))
        good.forEach { (m, saved) -> add(monthName(m) to (money?.invoke(saved) ?: "Saved")) }
        if (r.bills > 0) add("Bills paid" to "${r.bills}")
        if (r.onTime > 0) add("Paid on time" to "${r.onTime}")
        if (r.finished.isNotEmpty()) add("Plans finished" to "${r.finished.size}")
    }
    val foot = (if (rows.isEmpty()) 405f else 455f) + rows.size * 54
    val bottom = foot + 455
    c.save()
    c.translate(0f, maxOf(0f, (CARD_HEIGHT - bottom - 60) / 2) - (1 - ease(at(0, 1500))) * bottom)
    color(0xFFFFFDF6.toInt())
    c.drawPath(Path().apply {
        moveTo(160f, 60f); lineTo(920f, 60f); lineTo(920f, bottom)
        for (i in 0 until 20) { lineTo(920f - 38 * i - 19, bottom + 24); lineTo(920f - 38 * (i + 1), bottom) }
        close()
    }, paint)
    logo(506f, 105f, 1.3f, 0xFF10382B, 0xFFF0A914, 0xFF1F9D6B)
    fun dash(y: Float) { var x = 220f; while (x < 860) { block(x, y - 1.5f, minOf(14f, 860 - x), 3f, 0f, 0xFFA9B8B0.toInt()); x += 24 } }
    mid("Budget planner", 540f, 232f, 36, 700, ink, 640f)
    mid(title(count), 540f, 300f, 50, 800, ink, 640f)
    mid(range(r, end), 540f, 348f, 32, 500, soft, 640f)
    dash(385f)
    rows.forEachIndexed { i, (name, value) -> fade(1300 + i * 220) { text(name, 220f, 440f + i * 54, 34, 500, ink, 400f); right(value, 860f, 440f + i * 54, 34, 700, ink, 230f) } }
    dash(foot - 20)
    fade(2400) { mid(words.label, 540f, foot + 45, 40, 700, ink, 640f); mid(countingUp(words, r, ease(at(2400, 1300)), money), 540f, foot + 165, 124, 800, 0xFF14654A.toInt(), 640f, words.big) }
    fade(3500) { mid(words.line, 540f, foot + 220, 36, 500, ink, 640f) }
    dash(foot + 255)
    fade(3900) { mid("Thank you for looking after your money", 540f, foot + 308, 30, 500, soft, 640f) }
    fade(4100) {
        var x = 300f
        var i = 0
        while (x < 780) {
            val wide = listOf(4, 9, 5, 13, 4, 7)[(i * 7 + count) % 6]
            block(x, foot + 335, wide.toFloat(), 76f, 0f, ink)
            x += wide + listOf(6, 10, 5)[i % 3]
            i++
        }
    }
    c.restore()
}
