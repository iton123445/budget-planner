package app.budget.planner

import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.abs

fun spanName(count: Int) = if (count == 12) "1-year" else "$count-month"
fun monthYear(m: String) = "${shortMonth(m)} ${m.take(4)}"

/** What happened over the last months, with the good parts first. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RecapSheet(form: Form.Recap, records: List<Record>, money: Money, close: () -> Unit) {
    val p = LocalPalette.current
    var count by rememberSaveable { mutableIntStateOf(form.count) }
    val r = remember(records, count) { recap(records, form.end, count) }
    var picked by remember(count) { mutableStateOf(r.best) }
    var sharing by rememberSaveable { mutableStateOf(false) }
    val rain = remember { Animatable(if (form.party) 0f else 1f) }
    LaunchedEffect(Unit) { rain.animateTo(1f, tween(2800, easing = LinearEasing)) }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.nestedScroll(KeepSheetStill).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 24.dp), Arrangement.spacedBy(16.dp)) {
            if (sharing) {
                ShareRecap(r, count, form.end, money) { sharing = false }
                return@Column
            }
            Text(if (count == 12) "Your last year" else "Your last $count months", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            SameSize(4, 4, 6) { i, size -> val n = (i + 1) * 3; Choice(n == count, if (n == 12) "1 year" else "$n months", size.testTag("recap-$n")) { count = n } }
            val deep = p.onDeep()
            CompositionLocalProvider(LocalPalette provides deep, LocalContentColor provides deep.ink) {
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(p.deep).drawWithContent {
                    drawContent()
                    if (rain.value < 1f) repeat(24) { i ->
                        val at = (rain.value * 1.6f - (i * 7 % 10) * .06f).coerceIn(0f, 1f)
                        val middle = Offset(size.width * ((i * 37 + 5) % 100) / 100f + (i * 13 % 9 - 4) * 8.dp.toPx() * at, (size.height + 40.dp.toPx()) * at * at - 20.dp.toPx())
                        val bit = Size(9.dp.toPx(), 14.dp.toPx())
                        rotate(360f * at * (if (i % 2 == 0) 1 else -1), middle) {
                            drawRoundRect(listOf(p.savings, p.free, p.bills, p.spent)[i % 4], middle - Offset(bit.width / 2, bit.height / 2), bit, CornerRadius(3.dp.toPx()))
                        }
                    }
                }.padding(24.dp), Arrangement.spacedBy(10.dp)) {
                    Text("${monthYear(r.months.first().first)} to ${monthYear(form.end)}" + if (form.end == monthOf(today())) ", so far" else "", fontSize = 15.sp)
                    val (title, cents) = if (r.saved > 0) "You saved" to r.saved else if (r.paid > 0) "You paid in bills" to r.paid else "You received" to r.received
                    Column {
                        Text(title, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                        CountUp(cents, money, deep.good)
                    }
                    Text(praise(r, count) { money(it) })
                }
            }
            if (r.received != 0L || r.paid != 0L || r.spent != 0L || r.saved != 0L) {
                val left = r.received - r.paid - r.spent - r.saved
                SameSize(2, 4) { i, size ->
                    when (i) {
                        0 -> Stat(R.drawable.ic_arrow_down_left, "Received", money(r.received), "", size)
                        1 -> Stat(R.drawable.ic_receipt_text, "Bills paid", money(r.paid), if (r.bills > 0) plural(r.bills, "bill") else "", size)
                        2 -> Stat(R.drawable.ic_shopping_bag, "Spent", money(r.spent), "", size)
                        else -> Stat(R.drawable.ic_wallet, if (left < 0) "Used from before" else "Left over", money(abs(left)), "", size)
                    }
                }
            }
            if (r.best != null) Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Saved each month", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                val top = r.months.maxOf { it.second }.toFloat()
                var target by remember { mutableFloatStateOf(0f) }
                LaunchedEffect(Unit) { target = 1f }
                val grow by animateFloatAsState(target, tween(500), label = "bars")
                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    for ((m, saved) in r.months) Column(Modifier.weight(1f).clip(RoundedCornerShape(8.dp)).clickable { picked = m }
                        .semantics(true) { contentDescription = savedText(m, saved, money) }.padding(horizontal = 2.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Box(Modifier.widthIn(max = 36.dp).fillMaxWidth().height(96.dp), Alignment.BottomCenter) {
                            Box(Modifier.fillMaxWidth().height((96 * grow * maxOf(0L, saved) / top).dp).background(if (m == r.best) p.savings else p.accent.copy(alpha = .35f), RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp)))
                        }
                        HorizontalDivider(color = p.line)
                        Text(if (count > 6) shortMonth(m).take(1) else shortMonth(m), Modifier.padding(vertical = 8.dp), fontSize = 13.sp, maxLines = 1, fontWeight = if (m == picked) FontWeight.ExtraBold else FontWeight.Medium)
                    }
                }
                picked?.let { m -> Text((if (m == r.best) "Best month: " else "") + savedText(m, r.months.first { it.first == m }.second, money) + ".", color = p.muted) }
            }
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (r.finished.isNotEmpty()) Win(R.drawable.ic_check, "Fully paid: ${r.finished.joinToString(", ")}.")
                if (r.onTime > 0) Win(R.drawable.ic_calendar, "${plural(r.onTime, "bill")} paid on time.")
                r.top?.let { (name, cents) -> Win(categoryIcon(name, records), "Most of your spending was $name: ${money(cents)}.") }
            }
            if (r.received != 0L || r.paid != 0L || r.spent != 0L || r.saved != 0L) ButtonPair("Share", { sharing = true }, "Done", close)
            else Button(close, Modifier.fillMaxWidth().height(52.dp)) { Text("Done") }
        }
    }
}

private fun savedText(m: String, saved: Long, money: Money) = "${monthName(m)}: ${money(abs(saved))} ${if (saved < 0) "taken out" else "saved"}"

@Composable
private fun CountUp(cents: Long, money: Money, color: Color) {
    val up = remember { Animatable(0f) }
    LaunchedEffect(cents) { up.snapTo(0f); up.animateTo(1f, tween(900, easing = FastOutSlowInEasing)) }
    val text = money(if (up.value >= 1f) cents else (cents * up.value.toDouble()).toLong())
    Text(text, color = color, fontWeight = FontWeight.ExtraBold, letterSpacing = (-1).sp, maxLines = 1, fontSize = if (money(cents).length > 12) 30.sp else 40.sp, lineHeight = 48.sp)
}

@Composable
private fun Stat(icon: Int, label: String, value: String, note: String, modifier: Modifier) {
    val p = LocalPalette.current
    Column(modifier.background(p.bg, RoundedCornerShape(16.dp)).padding(14.dp), Arrangement.spacedBy(2.dp)) {
        Icon(painterResource(icon), null, Modifier.padding(bottom = 4.dp).size(22.dp), tint = p.accent)
        Text(label, color = p.muted, fontSize = 15.sp)
        Text(value, fontWeight = FontWeight.Bold, fontSize = 17.sp)
        if (note.isNotEmpty()) Text(note, color = p.muted, fontSize = 14.sp)
    }
}

@Composable
private fun Win(icon: Int, text: String) = Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
    Icon(painterResource(icon), null, Modifier.size(22.dp), tint = LocalPalette.current.accent)
    Text(text)
}
