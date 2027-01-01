package app.budget.planner

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

private const val WHITE = 0xFFFFFFFF.toInt()
private const val PALE = 0xFFCFE5DA.toInt()
private const val GOLD = 0xFFF6C044.toInt()
private const val GREEN = 0xFF3FCF8E.toInt()
private val CONFETTI = listOf(GOLD, GREEN, 0xFFFF8468.toInt(), 0xFF9DB9FF.toInt())
const val CARD_WIDTH = 1080
const val CARD_HEIGHT = 1350
const val VIDEO_MS = 6000f

/** The card people can post, as it is some milliseconds into the video. At VIDEO_MS it is the finished picture. shareCard in app.js draws the same one. */
class ShareCard(context: Context, private val r: Recap, private val count: Int, private val end: String, private val words: ShareWords, private val money: ((Long) -> String)?) {
    private val font = context.resources.getFont(R.font.jakarta)
    private val brand = context.getColor(R.color.brand)

    fun draw(c: Canvas, ms: Float) {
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
        fun block(x: Float, y: Float, width: Float, height: Float, radius: Float, tint: Int) {
            color(tint)
            c.drawRoundRect(x, y, x + width, y + height, radius, radius, paint)
        }
        c.drawColor(brand)
        for (k in 0 until 4) for (i in 0 until 5) {
            val fall = at(2300 + (i * 5 + k * 7) % 12 * 70, 1100)
            val left = 1 - ease(fall)
            seen = (fall * 4).coerceAtMost(1f)
            c.save()
            c.translate(670f + i * 80 + (k * 37 + i * 23) % 50, 55f + k * 85 + (i * 53 + k * 29) % 60 - left * 480)
            c.rotate(Math.toDegrees(i * 1.3 + k + left * (if (i % 2 == 1) 7 else -7)).toFloat())
            block(-11f, -17f, 22f, 34f, 7f, CONFETTI[(i * 3 + k * 2 + k / 2) % 4])
            c.restore()
        }
        seen = 1f
        drawLogo(c, 90f, 90f, 1.6f) { at(200 + it * 150, 600) }
        fade(600) { text("Budget planner", 200f, 148f, 40, 700, WHITE, 420f) }
        fade(800) {
            text("My ${spanName(count)} recap", 90f, 330f, 56, 800, WHITE, 540f)
            text("${monthYear(r.months.first().first)} to ${monthYear(end)}", 90f, 388f, 36, 500, PALE, 540f)
        }
        fade(1100) {
            text(words.label, 90f, 530f, 48, 700, WHITE)
            text(countingUp(words, r, ease(at(1100, 1400)), money), 90f, 690f, 170, 800, 0xFF8DF0BD.toInt(), fitting = words.big)
        }
        fade(2200) { text(words.line, 90f, 765f, 44, 500, WHITE) }
        var y = 880f
        if (r.best != null) {
            val top = r.months.maxOf { it.second }.toFloat()
            val slot = 900f / count
            val wide = minOf(slot - 12, 110f)
            r.months.forEachIndexed { i, (m, saved) ->
                val tall = maxOf(0L, saved) / top * 200 * ease(at(2600 + 700 * i / count, 700))
                val x = 90 + slot * i + (slot - wide) / 2
                c.save()
                c.clipRect(0f, 0f, CARD_WIDTH.toFloat(), 1060f)
                if (tall > 0) block(x, 1060 - tall, wide, tall + 10, 10f, if (m == r.best) GOLD else 0xFF4F8F76.toInt())
                c.restore()
                paint.textAlign = Paint.Align.CENTER
                fade(2400) { text(if (count > 6) shortMonth(m).take(1) else shortMonth(m), x + wide / 2, 1105f, 32, 500, PALE, slot) }
                paint.textAlign = Paint.Align.LEFT
            }
            fade(2400) { block(90f, 1060f, 900f, 3f, 0f, 0xFF2E5F4C.toInt()) }
            y = 1195f
        }
        words.facts.forEachIndexed { i, fact ->
            fade(3700 + i * 350) {
                block(90f, y + i * 66 - 29, 30f, 30f, 9f, GREEN)
                text(fact, 142f, y + i * 66, 40, 700, WHITE, 848f)
            }
        }
    }

    fun picture(): Bitmap = Bitmap.createBitmap(CARD_WIDTH, CARD_HEIGHT, Bitmap.Config.ARGB_8888).also { draw(Canvas(it), VIDEO_MS) }
}

/** Where a file waits while it is being shared. */
fun shareFile(context: Context, name: String) = File(File(context.cacheDir, "share").apply { mkdirs() }, name)
/** An address other apps may read the file from, for as long as they are sharing it. */
fun shareUri(context: Context, file: File): Uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)

@Composable
fun ShareRecap(r: Recap, count: Int, end: String, money: Money, back: () -> Unit) {
    val context = LocalContext.current
    val p = LocalPalette.current
    var shown by rememberSaveable { mutableStateOf(false) }
    var video by rememberSaveable { mutableStateOf(false) }
    val format: ((Long) -> String)? = remember(shown, money) { if (shown) { cents -> money(cents) } else null }
    val words = remember(r, count, format) { shareWords(r, count, format) }
    val card = remember(words) { ShareCard(context, r, count, end, words, format) }
    val type = if (video) "video/mp4" else "image/png"
    var tries by remember { mutableIntStateOf(0) }
    var file by remember(card, video) { mutableStateOf<File?>(null) }
    var bad by remember(card, video, tries) { mutableStateOf(false) }
    var ms by remember(card, video, tries) { mutableFloatStateOf(if (video) 0f else VIDEO_MS) }
    // Leaving, or a newer choice, stops the one being made.
    LaunchedEffect(card, video, tries) {
        try {
            val out = shareFile(context, if (video) "budget-recap.mp4" else "budget-recap.png")
            withContext(Dispatchers.Default) {
                if (video) makeVideo(out) { c, at -> card.draw(c, at); ms = at }
                else out.outputStream().use { check(card.picture().compress(Bitmap.CompressFormat.PNG, 100, it)) }
            }
            ms = VIDEO_MS
            file = out
        } catch (e: CancellationException) { throw e } catch (e: Exception) { bad = true }
    }
    fun failed() = Toast.makeText(context, "That didn\u2019t work. Please try again.", Toast.LENGTH_LONG).show()
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(type)) { uri ->
        val from = file
        if (uri != null && from != null) runCatching { context.contentResolver.openOutputStream(uri)!!.use { to -> from.inputStream().use { it.copyTo(to) } } }
            .onSuccess { Toast.makeText(context, if (video) "Video saved." else "Picture saved.", Toast.LENGTH_SHORT).show() }.onFailure { failed() }
    }
    Text("Share my recap", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
    SameSize(2, 2) { i, size -> Choice(video == (i == 1), if (i == 1) "Video" else "Picture", size) { video = i == 1 } }
    Box(Modifier.fillMaxWidth(), Alignment.Center) {
        androidx.compose.foundation.Canvas(Modifier.height(340.dp).aspectRatio(.8f).clip(RoundedCornerShape(20.dp)).semantics { contentDescription = "${words.label} ${words.big} ${words.line}" }) {
            drawIntoCanvas {
                val c = it.nativeCanvas
                c.save()
                c.scale(size.width / CARD_WIDTH, size.height / CARD_HEIGHT)
                card.draw(c, ms)
                c.restore()
            }
        }
    }
    Column {
        Toggle("Show my amounts", shown) { shown = it }
        Text("Off: no money amounts on it.", color = p.muted, fontSize = 15.sp)
    }
    val made = file
    if (bad) {
        Text("That ${if (video) "video" else "picture"} didn\u2019t work on this phone.", color = p.muted)
        Button({ tries++ }, Modifier.fillMaxWidth().height(52.dp)) { Text("Try again") }
    } else if (made == null) Button({}, Modifier.fillMaxWidth().height(52.dp), enabled = false) { Text(if (video) "Making your video\u2026" else "Making your picture\u2026") }
    else ButtonPair("Share", {
        runCatching {
            val uri = shareUri(context, made)
            val send = Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            send.clipData = ClipData.newRawUri(null, uri)
            context.startActivity(Intent.createChooser(send, null))
        }.onFailure { failed() }
    }, if (video) "Save video" else "Save picture") { runCatching { save.launch("budget-recap-$end.${made.extension}") }.onFailure { failed() } }
    TextButton(back, Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Back to my recap") }
}
