package com.audiostickers.stickerkit

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.graphics.RectF
import android.media.MediaMetadataRetriever
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Imagen del sticker: cuadros de un video (o una foto) → WebP animado 512×512 con el EXIF de WhatsApp.
 * Cada cuadro se codifica con el WebP del sistema (Bitmap.compress) y el contenedor animado se arma acá.
 */
object StickerEncoder {
  private const val SIDE = WhatsAppFormat.SIDE
  private const val CAPTURE_FPS = 15
  /** Combinaciones (fps, calidad) de mejor a peor; se usa la primera que entra en 1 MB. */
  private val ATTEMPTS = listOf(15 to 80, 15 to 65, 15 to 50, 12 to 50, 10 to 45, 10 to 35, 8 to 30, 6 to 25)

  class Result(val webp: ByteArray, val fps: Int, val quality: Int)

  private class EncodedFrame(val payload: ByteArray, val hasAlpha: Boolean)

  // Captura

  fun videoFrames(file: File, startMs: Int, durationMs: Int, framing: Framing, progress: (Double) -> Unit): List<Bitmap> {
    val retriever = MediaMetadataRetriever()
    try {
      retriever.setDataSource(file.absolutePath)
      val count = maxOf(1, durationMs * CAPTURE_FPS / 1000)
      return (0 until count).map { i ->
        // A mitad del intervalo de cada cuadro: en el borde a veces llega el cuadro anterior.
        val us = ((startMs + (i + 0.5) * 1000.0 / CAPTURE_FPS) * 1000).toLong()
        val frame = retriever.getScaledFrameAtTime(us, MediaMetadataRetriever.OPTION_CLOSEST, 1024, 1024)
          ?: throw StickerException("No se pudo leer el video")
        progress((i + 1).toDouble() / count)
        render(frame, framing).also { frame.recycle() }
      }
    } finally {
      retriever.release()
    }
  }

  fun imageFrame(file: File, framing: Framing): Bitmap {
    // ImageDecoder respeta la orientación EXIF.
    val source = ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, info, _ ->
      val scale = minOf(1.0, 1024.0 / maxOf(info.size.width, info.size.height))
      decoder.setTargetSize((info.size.width * scale).toInt(), (info.size.height * scale).toInt())
      decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
    }
    return render(source, framing).also { source.recycle() }
  }

  /** Encuadre elegido por el usuario (misma fórmula que src/framing.ts). */
  class Framing(val cover: Boolean, zoom: Double, offsetX: Double, offsetY: Double) {
    /** ≥ 1: multiplica la escala de cover/contain. */
    val zoom = if (zoom.isFinite()) zoom.coerceIn(1.0, 4.0).toFloat() else 1f
    /** Desplazamiento del centro, en lados del cuadrado (y crece hacia abajo). */
    val offsetX = if (offsetX.isFinite()) offsetX.coerceIn(-2.0, 2.0).toFloat() else 0f
    val offsetY = if (offsetY.isFinite()) offsetY.coerceIn(-2.0, 2.0).toFloat() else 0f
  }

  private fun render(image: Bitmap, framing: Framing): Bitmap {
    val out = Bitmap.createBitmap(SIDE, SIDE, Bitmap.Config.ARGB_8888)
    val w = image.width.toFloat()
    val h = image.height.toFloat()
    val side = SIDE.toFloat()
    val scale = (if (framing.cover) maxOf(side / w, side / h) else minOf(side / w, side / h)) * framing.zoom
    val dw = w * scale
    val dh = h * scale
    val left = (side - dw) / 2 + framing.offsetX * side
    val top = (side - dh) / 2 + framing.offsetY * side
    Canvas(out).drawBitmap(
      image, null, RectF(left, top, left + dw, top + dh),
      Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG),
    )
    return out
  }

  // Codificación

  /**
   * Animación: los cuadros capturados a 15 fps se re-muestrean a cada fps probado.
   * Una foto se guarda como animación de un cuadro que dura lo que el audio.
   */
  fun encode(frames: List<Bitmap>, durationMs: Int, exif: ByteArray, progress: (Double) -> Unit): Result {
    for ((n, attempt) in ATTEMPTS.withIndex()) {
      val (fps, quality) = attempt
      val timeline: List<Pair<Bitmap, Int>> = if (frames.size == 1) {
        listOf(frames[0] to maxOf(durationMs, 100))
      } else {
        val count = maxOf(1, durationMs * fps / 1000)
        (0 until count).map { i ->
          val t = (i + 0.5) / fps
          val src = minOf(frames.size - 1, (t * CAPTURE_FPS).toInt())
          frames[src] to ((i + 1) * durationMs / count - i * durationMs / count)
        }
      }
      val cache = HashMap<Bitmap, EncodedFrame>()
      val encoded = timeline.map { (bitmap, ms) -> cache.getOrPut(bitmap) { encodeFrame(bitmap, quality) } to ms }
      val webp = buildAnimated(mergeRepeats(encoded), exif)
      progress((n + 1).toDouble() / ATTEMPTS.size)
      if (webp.size <= WhatsAppFormat.MAX_STICKER_BYTES) return Result(webp, if (frames.size == 1) 0 else fps, quality)
    }
    throw StickerException("El sticker no entra en 1 MB. Probá con un tramo más corto.")
  }

  /** Codifica un cuadro como WebP fijo y devuelve sus sub-chunks de imagen (ALPH + VP8 / VP8L). */
  private fun encodeFrame(bitmap: Bitmap, quality: Int): EncodedFrame {
    val bytes = ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.WEBP_LOSSY, quality, it) }.toByteArray()
    val parts = readChunks(bytes).filter { it.first in setOf("ALPH", "VP8 ", "VP8L") }
    if (parts.none { it.first == "VP8 " || it.first == "VP8L" }) throw StickerException("WebP sin imagen")
    val payload = ByteArrayOutputStream()
    for ((fourcc, data) in parts) payload.write(chunk(fourcc, data))
    return EncodedFrame(payload.toByteArray(), parts.any { it.first == "ALPH" || it.first == "VP8L" })
  }

  /** Cuadros iguales seguidos se funden en uno más largo. */
  private fun mergeRepeats(frames: List<Pair<EncodedFrame, Int>>): List<Pair<EncodedFrame, Int>> {
    val out = mutableListOf<Pair<EncodedFrame, Int>>()
    for ((frame, ms) in frames) {
      val last = out.lastOrNull()
      if (last != null && last.first.payload.contentEquals(frame.payload)) out[out.size - 1] = last.first to last.second + ms
      else out.add(frame to ms)
    }
    return out
  }

  private fun buildAnimated(frames: List<Pair<EncodedFrame, Int>>, exif: ByteArray): ByteArray {
    val anyAlpha = frames.any { it.first.hasAlpha }
    val vp8x = ByteArray(10)
    vp8x[0] = (0x02 or 0x08 or (if (anyAlpha) 0x10 else 0)).toByte() // animación, EXIF, alfa
    u24(vp8x, 4, SIDE - 1)
    u24(vp8x, 7, SIDE - 1)
    val body = ByteArrayOutputStream()
    body.write("WEBP".toByteArray())
    body.write(chunk("VP8X", vp8x))
    body.write(chunk("ANIM", ByteArray(6))) // fondo transparente, bucle infinito
    for ((frame, ms) in frames) {
      val header = ByteArray(16)
      u24(header, 6, SIDE - 1)
      u24(header, 9, SIDE - 1)
      u24(header, 12, ms.coerceIn(8, 0xffffff)) // la guía de WhatsApp pide ≥ 8 ms por cuadro
      header[15] = 0x02 // sin mezcla: cada cuadro reemplaza al anterior
      body.write(chunk("ANMF", header + frame.payload))
    }
    body.write(chunk("EXIF", exif))
    val content = body.toByteArray()
    return ByteBuffer.allocate(8 + content.size).order(ByteOrder.LITTLE_ENDIAN)
      .put("RIFF".toByteArray()).putInt(content.size).put(content).array()
  }

  private fun readChunks(bytes: ByteArray): List<Pair<String, ByteArray>> {
    if (String(bytes, 0, 4) != "RIFF" || String(bytes, 8, 4) != "WEBP") throw StickerException("WebP inválido")
    val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    val out = mutableListOf<Pair<String, ByteArray>>()
    var i = 12
    while (i + 8 <= bytes.size) {
      val fourcc = String(bytes, i, 4)
      val size = buf.getInt(i + 4)
      out.add(fourcc to bytes.copyOfRange(i + 8, minOf(bytes.size, i + 8 + size)))
      i += 8 + size + (size and 1)
    }
    return out
  }

  private fun chunk(fourcc: String, data: ByteArray): ByteArray {
    val pad = data.size and 1
    return ByteBuffer.allocate(8 + data.size + pad).order(ByteOrder.LITTLE_ENDIAN)
      .put(fourcc.toByteArray()).putInt(data.size).put(data).array()
  }

  private fun u24(arr: ByteArray, off: Int, v: Int) {
    arr[off] = (v and 0xff).toByte()
    arr[off + 1] = ((v shr 8) and 0xff).toByte()
    arr[off + 2] = ((v shr 16) and 0xff).toByte()
  }
}
