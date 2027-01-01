package app.budget.planner

import android.graphics.Canvas
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.view.Surface
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import java.io.File

/** Plays the card once and films it into an MP4. A phone that can't film the full size gets a smaller one. */
suspend fun makeVideo(out: File, draw: (Canvas, Float) -> Unit) {
    try { film(out, 1080, 1350, draw) } catch (e: CancellationException) { throw e } catch (e: Exception) { film(out, 720, 900, draw) }
}

private suspend fun film(out: File, width: Int, height: Int, draw: (Canvas, Float) -> Unit) {
    val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
        setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        setInteger(MediaFormat.KEY_BIT_RATE, 8_000_000)
        setInteger(MediaFormat.KEY_FRAME_RATE, 30)
        setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
    }
    val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
    var surface: Surface? = null
    var muxer: MediaMuxer? = null
    var track = -1
    var first = -1L
    try {
        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        surface = codec.createInputSurface()
        codec.start()
        val file = MediaMuxer(out.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4).also { muxer = it }
        val info = MediaCodec.BufferInfo()
        /** Writes what is ready. Returns true after the last piece. */
        fun write(wait: Long): Boolean {
            while (true) {
                val i = codec.dequeueOutputBuffer(info, wait)
                if (i == MediaCodec.INFO_TRY_AGAIN_LATER) return false
                if (i == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) { track = file.addTrack(codec.outputFormat); file.start() }
                if (i < 0) continue
                if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                    check(track >= 0)
                    if (first < 0) first = info.presentationTimeUs
                    info.presentationTimeUs -= first
                    file.writeSampleData(track, codec.getOutputBuffer(i)!!, info)
                }
                codec.releaseOutputBuffer(i, false)
                if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return true
            }
        }
        val start = System.nanoTime()
        var frame = 0
        do {
            currentCoroutineContext().ensureActive()
            val ms = ((System.nanoTime() - start) / 1_000_000f).coerceAtMost(VIDEO_MS)
            val canvas = surface.lockHardwareCanvas()
            try {
                canvas.scale(width / CARD_WIDTH.toFloat(), height / CARD_HEIGHT.toFloat())
                draw(canvas, ms)
            } finally { surface.unlockCanvasAndPost(canvas) }
            write(0)
            frame++
            delay(((start + frame * 33_333_333L - System.nanoTime()) / 1_000_000).coerceAtLeast(0))
        } while (ms < VIDEO_MS)
        codec.signalEndOfInputStream()
        val limit = System.nanoTime() + 15_000_000_000
        while (!write(50_000)) { currentCoroutineContext().ensureActive(); check(System.nanoTime() < limit) { "The video never finished" } }
        file.stop()
    } catch (e: Throwable) {
        out.delete()
        throw e
    } finally {
        runCatching { codec.stop() }
        codec.release()
        surface?.release()
        runCatching { muxer?.release() }
    }
}
