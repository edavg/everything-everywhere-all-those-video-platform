package com.audiostickers.stickerkit

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONArray
import org.json.JSONObject

class StickerException(message: String) : Exception(message)

/** Formato de un sticker con sonido de WhatsApp (ver docs/arquitectura.md). Igual que WhatsAppFormat.swift. */
object WhatsAppFormat {
  /** El servidor de WhatsApp rechaza stickers más grandes (HTTP 413). */
  const val MAX_STICKER_BYTES = 1_000_000
  /** WhatsApp Web no reproduce audios más grandes. */
  const val MAX_AUDIO_BYTES = 1_000_000
  const val SIDE = 512

  fun sha256Base64(data: ByteArray): String =
    Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(data))

  /** Los stickers del mismo paquete y autor comparten id para agruparse en WhatsApp. */
  fun packId(packName: String, publisher: String): String {
    if (packName.isEmpty() && publisher.isEmpty()) return UUID.randomUUID().toString()
    val digest = MessageDigest.getInstance("SHA-256").digest("audio-stickers|$packName|$publisher".toByteArray())
    val hex = digest.take(16).joinToString("") { "%02x".format(it) }
    return "${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20, 32)}"
  }

  val metadataKeys = listOf("packId", "packName", "publisher", "accessibilityText", "publisherEmail", "publisherWebsite", "privacyPolicyWebsite", "licenseAgreementWebsite")

  fun normalizedMetadata(input: JSONObject, fallbackPackId: String? = null): JSONObject {
    val out = JSONObject()
    for (key in metadataKeys) {
      val value = input.optString(key).trim()
      val limit = when { key.endsWith("Website") -> 2048; key == "publisherEmail" -> 254; key == "accessibilityText" -> 250; else -> 128 }
      if (value.length > limit) throw StickerException("El campo $key supera el largo permitido")
      if (key.endsWith("Website") && value.isNotEmpty()) {
        val url = runCatching { java.net.URI(value) }.getOrNull()
        if (url == null || url.scheme?.lowercase() !in listOf("http", "https") || url.host.isNullOrEmpty() || value.any { it.isWhitespace() }) {
          throw StickerException("El enlace debe comenzar con https:// o http://")
        }
      }
      out.put(key, value)
    }
    val email = out.optString("publisherEmail")
    if (email.isNotEmpty() && !Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(email)) throw StickerException("Revisá el correo del autor")
    val emojis = mutableListOf<String>()
    val source = input.optJSONArray("emojis") ?: JSONArray().put("🔊")
    for (i in 0 until source.length()) {
      val value = source.getString(i).trim()
      if (value.isEmpty() || value in emojis) continue
      val hasEmoji = value.codePoints().anyMatch { it in 0x1F000..0x1FAFF || it in 0x2300..0x27FF || it in 0x2B00..0x2BFF || it in listOf(0xA9, 0xAE, 0x203C, 0x2049, 0x20E3, 0x2122, 0x2139, 0x3030, 0x303D, 0x3297, 0x3299) }
      if (value.length > 32 || !hasEmoji || value.any { it.isLetter() || it.isWhitespace() }) throw StickerException("Usá emojis como etiquetas, separados por espacios")
      emojis.add(value)
    }
    if (emojis.size > 3) throw StickerException("Elegí hasta 3 emojis")
    out.put("emojis", JSONArray(emojis))
    if (out.optString("packId").isEmpty()) out.put("packId", fallbackPackId ?: packId(out.optString("packName"), out.optString("publisher")))
    return out
  }

  /** Conserva claves desconocidas; los datos propios llevan su espacio de nombres. */
  fun metadata(values: JSONObject, soundSha256: String, existing: JSONObject = JSONObject()): ByteArray {
    val meta = JSONObject(existing.toString())
      .put("sticker-pack-id", values.getString("packId"))
      .put("emojis", values.optJSONArray("emojis") ?: JSONArray().put("🔊"))
      .put("sound-sha256", soundSha256)
    for ((key, tag) in listOf("packName" to "sticker-pack-name", "publisher" to "sticker-pack-publisher")) {
      val value = values.optString(key)
      if (value.isEmpty()) meta.remove(tag) else meta.put(tag, value)
    }
    val extra = meta.optJSONObject("audio-stickers") ?: JSONObject()
    for (key in metadataKeys.filter { it !in listOf("packId", "packName", "publisher") }) {
      val value = values.optString(key)
      if (value.isEmpty()) extra.remove(key) else extra.put(key, value)
    }
    if (extra.length() == 0) meta.remove("audio-stickers") else meta.put("audio-stickers", extra)
    return meta.toString().replace("\\/", "/").toByteArray(Charsets.UTF_8)
  }

  fun chunks(webp: ByteArray): List<Pair<String, ByteArray>> {
    if (webp.size < 12 || String(webp, 0, 4, Charsets.US_ASCII) != "RIFF" || String(webp, 8, 4, Charsets.US_ASCII) != "WEBP") throw StickerException("WebP inválido")
    val buffer = ByteBuffer.wrap(webp).order(ByteOrder.LITTLE_ENDIAN)
    if (buffer.getInt(4) != webp.size - 8) throw StickerException("WebP inválido")
    val result = mutableListOf<Pair<String, ByteArray>>()
    var i = 12
    while (i < webp.size) {
      if (i > webp.size - 8) throw StickerException("WebP truncado")
      val size = buffer.getInt(i + 4)
      if (size < 0 || size.toLong() + 8 + (size and 1) > webp.size - i) throw StickerException("WebP truncado")
      result.add(String(webp, i, 4, Charsets.US_ASCII) to webp.copyOfRange(i + 8, i + 8 + size))
      i += 8 + size + (size and 1)
    }
    return result
  }

  fun embeddedMetadata(webp: ByteArray): JSONObject {
    var bytes = chunks(webp).firstOrNull { it.first == "EXIF" }?.second ?: return JSONObject()
    if (bytes.size >= 6 && bytes.copyOfRange(0, 6).contentEquals(byteArrayOf(69, 120, 105, 102, 0, 0))) bytes = bytes.copyOfRange(6, bytes.size)
    if (bytes.size < 8) throw StickerException("EXIF inválido")
    val little = bytes[0] == 0x49.toByte() && bytes[1] == 0x49.toByte()
    if (!little && !(bytes[0] == 0x4d.toByte() && bytes[1] == 0x4d.toByte())) throw StickerException("EXIF inválido")
    fun number(offset: Int, n: Int): Int {
      if (offset < 0 || offset > bytes.size - n) throw StickerException("EXIF truncado")
      var value = 0L
      for (i in 0 until n) value = value or ((bytes[offset + i].toLong() and 0xff) shl ((if (little) i else n - 1 - i) * 8))
      if (value > Int.MAX_VALUE) throw StickerException("EXIF inválido")
      return value.toInt()
    }
    if (number(2, 2) != 42) throw StickerException("EXIF inválido")
    val ifd = number(4, 4)
    val count = number(ifd, 2)
    if (count > (bytes.size - ifd - 2) / 12) throw StickerException("EXIF truncado")
    for (n in 0 until count) {
      val entry = ifd + 2 + n * 12
      if (number(entry, 2) != 0x5741) continue
      val size = number(entry + 4, 4)
      val offset = if (size <= 4) entry + 8 else number(entry + 8, 4)
      if (offset > bytes.size || size > bytes.size - offset) throw StickerException("EXIF truncado")
      return JSONObject(String(bytes, offset, size, Charsets.UTF_8))
    }
    return JSONObject()
  }

  fun replacingMetadata(webp: ByteArray, json: ByteArray): ByteArray {
    val parts = chunks(webp).filter { it.first != "EXIF" }.toMutableList()
    val vp8x = parts.indexOfFirst { it.first == "VP8X" }
    if (vp8x < 0 || parts[vp8x].second.size != 10) throw StickerException("Falta la cabecera WebP extendida")
    parts[vp8x].second[0] = (parts[vp8x].second[0].toInt() or 0x08).toByte()
    val xmp = parts.indexOfFirst { it.first == "XMP " }
    parts.add(if (xmp < 0) parts.size else xmp, "EXIF" to exif(json))
    val body = ByteArrayOutputStream().apply {
      write("WEBP".toByteArray())
      for ((tag, payload) in parts) {
        write(tag.toByteArray(Charsets.US_ASCII))
        write(ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(payload.size).array())
        write(payload)
        if (payload.size and 1 != 0) write(0)
      }
    }.toByteArray()
    val result = ByteBuffer.allocate(8 + body.size).order(ByteOrder.LITTLE_ENDIAN).put("RIFF".toByteArray()).putInt(body.size).put(body).array()
    if (result.size > MAX_STICKER_BYTES) throw StickerException("Los metadatos hacen que el sticker supere 1 MB. Acortá los datos.")
    return result
  }

  fun values(meta: JSONObject, fallback: JSONObject): JSONObject {
    val result = JSONObject(fallback.toString())
    val extra = meta.optJSONObject("audio-stickers") ?: JSONObject()
    for (key in metadataKeys) result.put(key, extra.opt(key) ?: result.opt(key) ?: "")
    for ((key, tag) in listOf("packId" to "sticker-pack-id", "packName" to "sticker-pack-name", "publisher" to "sticker-pack-publisher")) result.put(key, meta.opt(tag) ?: result.opt(key) ?: "")
    result.put("emojis", meta.optJSONArray("emojis") ?: result.optJSONArray("emojis") ?: JSONArray().put("🔊"))
    return result
  }

  /** Bloque TIFF big-endian con un único tag 0x5741 ("WA", tipo UNDEFINED) que apunta al JSON. */
  fun exif(json: ByteArray): ByteArray =
    ByteBuffer.allocate(26 + json.size).order(ByteOrder.BIG_ENDIAN).apply {
      put(byteArrayOf(0x4d, 0x4d, 0x00, 0x2a)) // "MM", 42
      putInt(8) // primer IFD
      putShort(1) // una entrada
      putShort(0x5741)
      putShort(7) // UNDEFINED
      putInt(json.size)
      putInt(26) // los datos van justo después del IFD
      putInt(0) // no hay más IFD
      put(json)
    }.array()

  /** WAV PCM 16 bits para escuchar el sonido dentro de la app. */
  fun wav(pcm: FloatArray, sampleRate: Int): ByteArray {
    val data = pcm.size * 2
    return ByteBuffer.allocate(44 + data).order(ByteOrder.LITTLE_ENDIAN).apply {
      put("RIFF".toByteArray()); putInt(36 + data)
      put("WAVEfmt ".toByteArray()); putInt(16); putShort(1); putShort(1)
      putInt(sampleRate); putInt(sampleRate * 2); putShort(2); putShort(16)
      put("data".toByteArray()); putInt(data)
      for (s in pcm) putShort((s.coerceIn(-1f, 1f) * Short.MAX_VALUE).toInt().toShort())
    }.array()
  }
}

/** Ogg (RFC 3533) con Opus (RFC 7845), mono. Igual que OggOpus en Swift. */
object OggOpus {
  private val crcTable = IntArray(256) { i ->
    var r = i shl 24
    repeat(8) { r = if (r and 0x80000000.toInt() != 0) (r shl 1) xor 0x04c11db7 else r shl 1 }
    r
  }

  fun crc(bytes: ByteArray): Int {
    var c = 0
    for (b in bytes) c = (c shl 8) xor crcTable[((c ushr 24) xor (b.toInt() and 0xff)) and 0xff]
    return c
  }

  private fun page(type: Int, granule: Long, serial: Int, sequence: Int, packets: List<ByteArray>): ByteArray {
    val lacing = ByteArrayOutputStream()
    for (p in packets) {
      var n = p.size
      while (n >= 255) { lacing.write(255); n -= 255 }
      lacing.write(n)
    }
    check(lacing.size() <= 255) { "Ogg: demasiados segmentos en una página" }
    val size = 27 + lacing.size() + packets.sumOf { it.size }
    val buf = ByteBuffer.allocate(size).order(ByteOrder.LITTLE_ENDIAN)
    buf.put("OggS".toByteArray()).put(0).put(type.toByte()).putLong(granule).putInt(serial).putInt(sequence).putInt(0)
    buf.put(lacing.size().toByte()).put(lacing.toByteArray())
    for (p in packets) buf.put(p)
    val out = buf.array()
    ByteBuffer.wrap(out, 22, 4).order(ByteOrder.LITTLE_ENDIAN).putInt(crc(out))
    return out
  }

  /** `packets`: paquetes Opus de 20 ms (960 muestras a 48 kHz). */
  fun build(packets: List<ByteArray>, preSkip: Int, totalSamples: Int, sampleRate: Int = 48_000): ByteArray {
    val serial = SecureRandom().nextInt()
    val head = ByteBuffer.allocate(19).order(ByteOrder.LITTLE_ENDIAN)
      .put("OpusHead".toByteArray()).put(1).put(1).putShort(preSkip.toShort()).putInt(sampleRate).putShort(0).put(0)
      .array()
    val vendor = "audio-stickers".toByteArray()
    val tags = ByteBuffer.allocate(8 + 4 + vendor.size + 4).order(ByteOrder.LITTLE_ENDIAN)
      .put("OpusTags".toByteArray()).putInt(vendor.size).put(vendor).putInt(0)
      .array()
    val out = ByteArrayOutputStream()
    out.write(page(0x02, 0, serial, 0, listOf(head)))
    out.write(page(0, 0, serial, 1, listOf(tags)))
    val finalGranule = (preSkip + totalSamples).toLong()
    var sequence = 2
    var index = 0
    while (index < packets.size) {
      // ~1 s por página, sin pasar de 255 segmentos.
      val group = mutableListOf<ByteArray>()
      var segments = 0
      while (index < packets.size && group.size < 50) {
        val s = packets[index].size / 255 + 1
        if (segments + s > 255) break
        group.add(packets[index]); segments += s; index++
      }
      val last = index >= packets.size
      val granule = if (last) finalGranule else minOf(finalGranule, (preSkip + index * 960).toLong())
      out.write(page(if (last) 0x04 else 0, granule, serial, sequence++, group))
    }
    return out.toByteArray()
  }
}

/**
 * Sobre cifrado que viaja por el relay hasta la extensión (igual que Envelope en Swift):
 *     "STK1" | nonce (12) | AES-256-GCM( u32be largoCabecera | cabecera JSON | webp | ogg ) | tag (16)
 */
object Envelope {
  private val MAGIC = "STK1".toByteArray()

  fun seal(webp: ByteArray, ogg: ByteArray, header: JSONObject, key: ByteArray): ByteArray {
    header.put("v", 1).put("webpBytes", webp.size).put("oggBytes", ogg.size)
    val json = header.toString().toByteArray()
    val plain = ByteBuffer.allocate(4 + json.size + webp.size + ogg.size)
      .putInt(json.size).put(json).put(webp).put(ogg).array()
    val nonce = ByteArray(12).also { SecureRandom().nextBytes(it) }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
    cipher.updateAAD(MAGIC)
    return MAGIC + nonce + cipher.doFinal(plain)
  }
}
