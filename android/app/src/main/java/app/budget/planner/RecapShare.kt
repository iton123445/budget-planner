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
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import java.io.File

private const val WHITE = 0xFFFFFFFF.toInt()
private const val PALE = 0xFFCFE5DA.toInt()
private const val GOLD = 0xFFF6C044.toInt()
private const val GREEN = 0xFF3FCF8E.toInt()

/** Paints the picture people can post. drawShare in app.js draws the same one. */
fun drawShare(context: Context, r: Recap, count: Int, end: String, words: ShareWords): Bitmap {
    val bitmap = Bitmap.createBitmap(1080, 1350, Bitmap.Config.ARGB_8888)
    val c = Canvas(bitmap)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = context.resources.getFont(R.font.jakarta) }
    fun text(value: String, x: Float, y: Float, size: Int, weight: Int, color: Int, width: Float = 900f) {
        paint.fontVariationSettings = "'wght' $weight"
        paint.color = color
        var fit = size
        paint.textSize = fit.toFloat()
        while (paint.measureText(value) > width && fit > 20) { fit -= 4; paint.textSize = fit.toFloat() }
        c.drawText(value, x, y, paint)
    }
    fun block(x: Float, y: Float, width: Float, height: Float, radius: Float, color: Int) {
        paint.color = color
        c.drawRoundRect(x, y, x + width, y + height, radius, radius, paint)
    }
    c.drawColor(context.getColor(R.color.brand))
    val colors = listOf(GOLD, GREEN, 0xFFFF8468.toInt(), 0xFF9DB9FF.toInt())
    for (k in 0 until 4) {
        for (i in 0 until 5) {
            c.save()
            c.translate(670f + i * 80 + (k * 37 + i * 23) % 50, 55f + k * 85 + (i * 53 + k * 29) % 60)
            c.rotate(Math.toDegrees(i * 1.3 + k).toFloat())
            block(-11f, -17f, 22f, 34f, 7f, colors[(i * 3 + k * 2 + k / 2) % 4])
            c.restore()
        }
    }
    drawLogo(c, 90f, 90f, 1.6f)
    val range = "${monthYear(r.months.first().first)} to ${monthYear(end)}"
    text("Budget planner", 200f, 148f, 40, 700, WHITE, 420f)
    text("My ${spanName(count)} recap", 90f, 330f, 56, 800, WHITE, 540f)
    text(range, 90f, 388f, 36, 500, PALE, 540f)
    text(words.label, 90f, 530f, 48, 700, WHITE)
    text(words.big, 90f, 690f, 170, 800, 0xFF8DF0BD.toInt())
    text(words.line, 90f, 765f, 44, 500, WHITE)
    var y = 880f
    if (r.best != null) {
        val top = r.months.maxOf { it.second }.toFloat()
        val slot = 900f / count
        val wide = minOf(slot - 12, 110f)
        r.months.forEachIndexed { i, (m, saved) ->
            val tall = maxOf(0L, saved) / top * 200
            val x = 90 + slot * i + (slot - wide) / 2
            c.save()
            c.clipRect(0f, 0f, 1080f, 1060f)
            if (tall > 0) block(x, 1060 - tall, wide, tall + 10, 10f, if (m == r.best) GOLD else 0xFF4F8F76.toInt())
            c.restore()
            paint.textAlign = Paint.Align.CENTER
            text(if (count > 6) shortMonth(m).take(1) else shortMonth(m), x + wide / 2, 1105f, 32, 500, PALE, slot)
            paint.textAlign = Paint.Align.LEFT
        }
        block(90f, 1060f, 900f, 3f, 0f, 0xFF2E5F4C.toInt())
        y = 1195f
    }
    words.facts.forEachIndexed { i, fact ->
        block(90f, y + i * 66 - 29, 30f, 30f, 9f, GREEN)
        text(fact, 142f, y + i * 66, 40, 700, WHITE, 848f)
    }
    return bitmap
}

/** An address other apps may read the picture from, for as long as they are sharing it. */
fun shareUri(context: Context, bitmap: Bitmap): Uri {
    val file = File(File(context.cacheDir, "share").apply { mkdirs() }, "budget-recap.png")
    file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    return FileProvider.getUriForFile(context, "${context.packageName}.files", file)
}

@Composable
fun ShareRecap(r: Recap, count: Int, end: String, money: Money, back: () -> Unit) {
    val context = LocalContext.current
    var shown by rememberSaveable { mutableStateOf(false) }
    val words = remember(r, count, shown) { shareWords(r, count, if (shown) { cents -> money(cents) } else null) }
    val bitmap = remember(words) { drawShare(context, r, count, end, words) }
    fun failed() = Toast.makeText(context, "That didn\u2019t work. Please try again.", Toast.LENGTH_LONG).show()
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("image/png")) { uri ->
        if (uri != null) runCatching { context.contentResolver.openOutputStream(uri)!!.use { check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)) } }
            .onSuccess { Toast.makeText(context, "Picture saved.", Toast.LENGTH_SHORT).show() }.onFailure { failed() }
    }
    Text("Share my recap", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
    Box(Modifier.fillMaxWidth(), Alignment.Center) {
        Image(bitmap.asImageBitmap(), "${words.label} ${words.big} ${words.line}", Modifier.height(360.dp).aspectRatio(.8f).clip(RoundedCornerShape(20.dp)))
    }
    Column {
        Toggle("Show my amounts", shown) { shown = it }
        Text("Off: no money amounts on the picture.", color = LocalPalette.current.muted, fontSize = 15.sp)
    }
    ButtonPair("Share", {
        runCatching {
            val uri = shareUri(context, bitmap)
            val send = Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            send.clipData = ClipData.newRawUri(null, uri)
            context.startActivity(Intent.createChooser(send, null))
        }.onFailure { failed() }
    }, "Save picture") { runCatching { save.launch("budget-recap-$end.png") }.onFailure { failed() } }
    TextButton(back, Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Back to my recap") }
}
