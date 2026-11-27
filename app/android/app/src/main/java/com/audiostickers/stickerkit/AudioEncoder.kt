package com.audiostickers.stickerkit

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import java.io.File
import java.nio.ByteOrder

/** Audio del sticker: tramo de un video o de una grabación → PCM mono 48 kHz → Opus 32 kbps en Ogg. */
object AudioEncoder {
  const val SAMPLE_RATE = 48_000
  /** Opus usa cuadros de 20 ms. */
  private const val FRAME_SAMPLES = 960
  private const val TIMEOUT_US = 10_000L

  class Result(val ogg: ByteArray, val pcm: FloatArray) {
    val durationMs: Int get() = (pcm.size.toLong() * 1000 / SAMPLE_RATE).toInt()
  }

  fun encode(file: File, startMs: Int, durationMs: Int): Result {
    val pcm = readPcm(file, startMs, durationMs)
    if (pcm.size < FRAME_SAMPLES) throw StickerException("El tramo no tiene sonido")
    fadeEdges(pcm)
    var bitrate = 32_000
    while (true) {
      val (packets, preSkip) = encodeOpus(pcm, bitrate)
      val ogg = OggOpus.build(packets, preSkip, pcm.size)
      if (ogg.size <= WhatsAppFormat.MAX_AUDIO_BYTES || bitrate <= 12_000) return Result(ogg, pcm)
      bitrate /= 2
    }
  }

  /** Decodifica el tramo pedido, mezcla a mono y re-muestrea a 48 kHz. */
  private fun readPcm(file: File, startMs: Int, durationMs: Int): FloatArray {
    val extractor = MediaExtractor()
    extractor.setDataSource(file.absolutePath)
    val track = (0 until extractor.trackCount).firstOrNull {
      extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
    } ?: run { extractor.release(); throw StickerException("El archivo no tiene audio") }
    val format = extractor.getTrackFormat(track)
    extractor.selectTrack(track)
    val startUs = startMs * 1000L
    val endUs = startUs + durationMs * 1000L
    extractor.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)

    val decoder = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
    decoder.configure(format, null, null, 0)
    decoder.start()
    var sampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
    var channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
    var floatPcm = false
    val mono = FloatList()
    val info = MediaCodec.BufferInfo()
    var inputDone = false
    try {
      while (true) {
        if (!inputDone) {
          val index = decoder.dequeueInputBuffer(TIMEOUT_US)
          if (index >= 0) {
            val size = extractor.readSampleData(decoder.getInputBuffer(index)!!, 0)
            if (size < 0 || extractor.sampleTime > endUs) {
              decoder.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputDone = true
            } else {
              decoder.queueInputBuffer(index, 0, size, extractor.sampleTime, 0)
              extractor.advance()
            }
          }
        }
        val out = decoder.dequeueOutputBuffer(info, TIMEOUT_US)
        when {
          out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
            val f = decoder.outputFormat
            sampleRate = f.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            channels = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            floatPcm = f.containsKey(MediaFormat.KEY_PCM_ENCODING) &&
              f.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT
          }
          out >= 0 -> {
            val buffer = decoder.getOutputBuffer(out)!!.order(ByteOrder.nativeOrder())
            buffer.position(info.offset)
            buffer.limit(info.offset + info.size)
            val frames = info.size / (channels * if (floatPcm) 4 else 2)
            for (i in 0 until frames) {
              var sum = 0f
              for (c in 0 until channels) sum += if (floatPcm) buffer.float else buffer.short / 32768f
              val t = info.presentationTimeUs + i * 1_000_000L / sampleRate
              if (t in startUs until endUs) mono.add(sum / channels)
            }
            decoder.releaseOutputBuffer(out, false)
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
          }
        }
      }
    } finally {
      decoder.stop()
      decoder.release()
      extractor.release()
    }
    return resample(mono.toArray(), sampleRate, SAMPLE_RATE)
  }

  private fun resample(input: FloatArray, from: Int, to: Int): FloatArray {
    if (from == to || input.isEmpty()) return input
    val outLength = (input.size.toLong() * to / from).toInt()
    val ratio = from.toDouble() / to
    return FloatArray(outLength) { i ->
      val pos = i * ratio
      val a = pos.toInt().coerceAtMost(input.size - 1)
      val b = (a + 1).coerceAtMost(input.size - 1)
      val frac = (pos - a).toFloat()
      input[a] * (1 - frac) + input[b] * frac
    }
  }

  /** Fundido de 8 ms en los bordes para que el corte no haga "clic". */
  private fun fadeEdges(pcm: FloatArray) {
    val n = minOf(SAMPLE_RATE * 8 / 1000, pcm.size / 2)
    for (i in 0 until n) {
      val g = i.toFloat() / n
      pcm[i] *= g
      pcm[pcm.size - 1 - i] *= g
    }
  }

  private fun encodeOpus(pcm: FloatArray, bitrate: Int): Pair<List<ByteArray>, Int> {
    val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, SAMPLE_RATE, 1).apply {
      setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
      setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, FRAME_SAMPLES * 2 * 4)
    }
    val encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS)
    encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
    encoder.start()
    val packets = mutableListOf<ByteArray>()
    var preSkip = 312 // retardo típico de libopus a 48 kHz
    val info = MediaCodec.BufferInfo()
    var offset = 0
    var inputDone = false
    try {
      while (true) {
        if (!inputDone) {
          val index = encoder.dequeueInputBuffer(TIMEOUT_US)
          if (index >= 0) {
            val buffer = encoder.getInputBuffer(index)!!.order(ByteOrder.nativeOrder())
            buffer.clear()
            val count = minOf(FRAME_SAMPLES, pcm.size - offset)
            for (i in 0 until count) buffer.putShort((pcm[offset + i].coerceIn(-1f, 1f) * Short.MAX_VALUE).toInt().toShort())
            val pts = offset * 1_000_000L / SAMPLE_RATE
            offset += count
            inputDone = offset >= pcm.size
            encoder.queueInputBuffer(index, 0, count * 2, pts, if (inputDone) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
          }
        }
        val out = encoder.dequeueOutputBuffer(info, TIMEOUT_US)
        when {
          out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
            // csd-1: retardo del codificador en nanosegundos (RFC 7845 "pre-skip").
            encoder.outputFormat.getByteBuffer("csd-1")?.order(ByteOrder.LITTLE_ENDIAN)?.let {
              if (it.remaining() >= 8) preSkip = (it.getLong(it.position()) * SAMPLE_RATE / 1_000_000_000L).toInt()
            }
          }
          out >= 0 -> {
            if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0 && info.size > 0) {
              val buffer = encoder.getOutputBuffer(out)!!
              buffer.position(info.offset)
              packets.add(ByteArray(info.size).also { buffer.get(it) })
            }
            encoder.releaseOutputBuffer(out, false)
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
          }
        }
      }
    } finally {
      encoder.stop()
      encoder.release()
    }
    if (packets.isEmpty()) throw StickerException("Falló la codificación Opus")
    return packets to preSkip
  }

  private class FloatList {
    private var data = FloatArray(SAMPLE_RATE * 4)
    private var size = 0
    fun add(v: Float) {
      if (size == data.size) data = data.copyOf(data.size * 2)
      data[size++] = v
    }
    fun toArray(): FloatArray = data.copyOf(size)
  }
}
