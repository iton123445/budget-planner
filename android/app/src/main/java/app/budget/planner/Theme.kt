package app.budget.planner

import android.icu.text.NumberFormat
import android.content.Context
import android.icu.util.Currency
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.LocalActivity
import androidx.activity.enableEdgeToEdge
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
    val bills: Color, val savings: Color, val spent: Color, val free: Color, val deep: Color
) {
    /** Colors for what sits on the deep green card. */
    fun onDeep() = copy(panel = Color(0xFF2A6350), ink = Color(0xFFFFFFFF), muted = Color(0xFFCFE5DA), accent = Color(0xFF8DF0BD), good = Color(0xFF8DF0BD), line = Color(0xFF2E5F4C), bills = Color(0xFFFF8468), free = Color(0xFF3FCF8E), savings = Color(0xFFF6C044), spent = Color(0xFF9DB9FF))
}
private val Light = Palette(Color(0xFFF5F8F6), Color(0xFFFFFFFF), Color(0xFF0F1F19), Color(0xFF43534B), Color(0xFFDBE4DF), Color(0xFF14624A), Color(0xFFFFFFFF),
    Color(0xFFE3EFE8), Color(0xFF0A6B41), Color(0xFFD6F3E3), Color(0xFF7A4E00), Color(0xFFFFEDC2), Color(0xFFB3231A), Color(0xFFFFE3DE),
    Color(0xFFE8593A), Color(0xFFEDA812), Color(0xFF4A72D9), Color(0xFF17A566), Color(0xFF10382B))
private val Dark = Palette(Color(0xFF0D1512), Color(0xFF17221D), Color(0xFFEEF6F1), Color(0xFFB7C7BE), Color(0xFF2A3932), Color(0xFF74E3B2), Color(0xFF05271B),
    Color(0xFF1C2F27), Color(0xFF6FE3AD), Color(0xFF143A2B), Color(0xFFF8C954), Color(0xFF3A2E12), Color(0xFFFF9D92), Color(0xFF42201D),
    Color(0xFFFF8468), Color(0xFFF6C044), Color(0xFF8FB0FF), Color(0xFF3FCF8E), Color(0xFF14402F))
val LocalPalette = staticCompositionLocalOf { Light }

@OptIn(ExperimentalTextApi::class)
private val Jakarta = FontFamily(listOf(400, 500, 600, 700, 800).map {
    Font(R.font.jakarta, FontWeight(it), variationSettings = FontVariation.Settings(FontVariation.weight(it)))
})
private fun TextStyle.ours() = copy(fontFamily = Jakarta, fontFeatureSettings = "tnum")

/** Light or dark, chosen for this phone only: "device", "light" or "dark". */
object Look {
    var theme by mutableStateOf("device")
        private set
    private fun saved(context: Context) = context.getSharedPreferences("look", Context.MODE_PRIVATE)
    /** The look of the recap people share, kept for next time. */
    var design by mutableStateOf(Design.CLASSIC)
        private set
    fun load(context: Context) {
        theme = saved(context).getString("theme", null) ?: "device"
        design = Design.entries.find { it.name == saved(context).getString("design", null) } ?: Design.CLASSIC
    }
    fun chooseDesign(context: Context, value: Design) { design = value; saved(context).edit().putString("design", value.name).apply() }
    fun choose(context: Context, value: String) { theme = value; saved(context).edit().putString("theme", value).apply() }
}

@Composable
fun BudgetTheme(content: @Composable () -> Unit) {
    val dark = when (Look.theme) { "light" -> false; "dark" -> true; else -> isSystemInDarkTheme() }
    val activity = LocalActivity.current as? ComponentActivity
    // Keeps the clock and battery readable on the chosen background.
    LaunchedEffect(dark) {
        val bars = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT) { dark }
        activity?.enableEdgeToEdge(bars, bars)
    }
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
        n < 0 -> "Unpaid, overdue by ${plural(-n, "day")}"
        n == 0 -> "Unpaid, due today"
        n == 1 -> "Unpaid, due tomorrow"
        n <= 14 -> "Unpaid, due in $n days"
        else -> "Unpaid, due ${dayName(d.due)}"
    } + part
}
