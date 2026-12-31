package app.budget.planner

import android.icu.text.NumberFormat
import android.icu.util.Currency
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter

/** Same colors as web/public/style.css. Green: money in or fine. Amber: low. Red: money out, overdue or short. */
data class Palette(
    val bg: Color, val panel: Color, val ink: Color, val muted: Color, val line: Color, val accent: Color, val onAccent: Color, val tile: Color,
    val good: Color, val goodBg: Color, val low: Color, val lowBg: Color, val warn: Color, val warnBg: Color,
    val bills: Color, val savings: Color, val spent: Color, val free: Color
)
private val Light = Palette(Color(0xFFF7F8FB), Color.White, Color(0xFF131A2E), Color(0xFF59627A), Color(0xFFE2E6EF), Color(0xFF2F55E8), Color.White, Color(0xFFE4EAFF),
    Color(0xFF0B7A4B), Color(0xFFD9F5E6), Color(0xFF8A5A00), Color(0xFFFFF0CC), Color(0xFFC0271D), Color(0xFFFFE5E1),
    Color(0xFFEE6547), Color(0xFFF0AE14), Color(0xFF7683A3), Color(0xFF17A566))
private val Dark = Palette(Color(0xFF10141F), Color(0xFF1A2030), Color(0xFFECEFFA), Color(0xFFA3ACC4), Color(0xFF2A3246), Color(0xFF93ABFF), Color(0xFF0E1535), Color(0xFF1D2747),
    Color(0xFF5FDCA0), Color(0xFF14382A), Color(0xFFF6C044), Color(0xFF3A2E12), Color(0xFFFF9A8F), Color(0xFF42201D),
    Color(0xFFFF8468), Color(0xFFF6C044), Color(0xFF93A0C0), Color(0xFF3FCF8E))
val LocalPalette = staticCompositionLocalOf { Light }

@OptIn(ExperimentalTextApi::class)
private val Jakarta = FontFamily(listOf(400, 500, 600, 700, 800).map {
    Font(R.font.jakarta, FontWeight(it), variationSettings = FontVariation.Settings(FontVariation.weight(it)))
})
private fun TextStyle.ours() = copy(fontFamily = Jakarta, fontFeatureSettings = "tnum")

@Composable
fun BudgetTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val p = if (dark) Dark else Light
    val base = if (dark) darkColorScheme() else lightColorScheme()
    val colors = base.copy(
        primary = p.accent, onPrimary = p.onAccent, background = p.bg, onBackground = p.ink, surface = p.bg, onSurface = p.ink, onSurfaceVariant = p.muted,
        surfaceContainer = p.panel, surfaceContainerLow = p.panel, surfaceContainerHigh = p.panel, surfaceContainerHighest = p.line,
        secondaryContainer = p.tile, onSecondaryContainer = p.accent, outlineVariant = p.line, error = p.warn,
        inverseSurface = p.ink, inverseOnSurface = p.bg, inversePrimary = p.bg
    )
    val t = Typography()
    val type = Typography(t.displayLarge.ours(), t.displayMedium.ours(), t.displaySmall.ours(), t.headlineLarge.ours(), t.headlineMedium.ours(), t.headlineSmall.ours(),
        t.titleLarge.ours(), t.titleMedium.ours(), t.titleSmall.ours(), t.bodyLarge.ours(), t.bodyMedium.ours(), t.bodySmall.ours(), t.labelLarge.ours(), t.labelMedium.ours(), t.labelSmall.ours())
    CompositionLocalProvider(LocalPalette provides p) { MaterialTheme(colors, typography = type, content = content) }
}

/** Formats cents in the owner's currency. */
class Money(records: List<Record>) {
    val code = records.live("settings").firstOrNull()?.str("currency")?.ifEmpty { null } ?: "USD"
    private val format = NumberFormat.getCurrencyInstance().apply {
        try { currency = Currency.getInstance(code) } catch (e: IllegalArgumentException) { android.util.Log.w("Money", e) }
    }
    operator fun invoke(cents: Long): String = format.format(cents / 100.0)
    fun signed(cents: Long) = (if (cents > 0) "+" else if (cents < 0) "\u2212" else "") + invoke(kotlin.math.abs(cents))
}

fun plural(n: Int, word: String) = "$n $word" + if (n == 1) "" else "s"
fun monthName(month: String): String = YearMonth.parse(month).format(DateTimeFormatter.ofPattern("LLLL yyyy"))
fun shortMonth(month: String): String = YearMonth.parse(month).format(DateTimeFormatter.ofPattern("LLL"))
fun dayName(date: String): String = LocalDate.parse(date).format(DateTimeFormatter.ofPattern("MMM d"))
fun dueText(d: Due): String {
    val part = if (d.of == 0) "" else if (d.part == d.of) ", last payment" else ", payment ${d.part} of ${d.of}"
    if (d.paidOn != null) return "Paid ${dayName(d.paidOn)}$part"
    val n = daysBetween(today(), d.due!!)
    return when {
        n < 0 -> "Overdue by ${plural(-n, "day")}"
        n == 0 -> "Due today"
        n == 1 -> "Due tomorrow"
        n <= 14 -> "Due in $n days"
        else -> "Due ${dayName(d.due)}"
    } + part
}
