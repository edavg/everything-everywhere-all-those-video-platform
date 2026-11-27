package com.audiostickers.stickerkit

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.json.JSONArray
import org.json.JSONObject

private fun webp(parts: List<Pair<String, ByteArray>>): ByteArray {
  val body = ByteArrayOutputStream().apply {
    write("WEBP".toByteArray())
    for ((tag, payload) in parts) {
      write(tag.toByteArray())
      write(ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(payload.size).array())
      write(payload)
      if (payload.size and 1 != 0) write(0)
    }
  }.toByteArray()
  return ByteBuffer.allocate(8 + body.size).order(ByteOrder.LITTLE_ENDIAN).put("RIFF".toByteArray()).putInt(body.size).put(body).array()
}

private fun rejects(message: String, block: () -> Unit) {
  var rejected = false
  try { block() } catch (e: Exception) { rejected = true }
  check(rejected) { message }
}

fun main() {
  for (emoji in listOf("🔊", "😂", "🤣", "😍", "❤️", "😎", "😭", "😡", "👋", "🎉", "🔥", "👏", "1️⃣", "#️⃣", "👩‍❤️‍👩")) {
    WhatsAppFormat.normalizedMetadata(JSONObject().put("emojis", JSONArray().put(emoji)))
  }
  val soundHash = WhatsAppFormat.sha256Base64("same audio".toByteArray())
  val first = WhatsAppFormat.normalizedMetadata(JSONObject()
    .put("packName", " Reacciones ").put("publisher", " Eduardo ")
    .put("emojis", JSONArray(listOf("👨‍👩‍👧‍👦", "🇵🇾", "👍🏽", "👍🏽")))
    .put("publisherWebsite", "https://example.com").put("publisherEmail", "autor@example.com"))
  check(first.getString("packName") == "Reacciones")
  check(first.getJSONArray("emojis").length() == 3)
  check(first.getString("packId") == WhatsAppFormat.packId("Reacciones", "Eduardo"))
  val json = WhatsAppFormat.metadata(first, soundHash, JSONObject().put("custom-unknown", "preservar"))
  val original = webp(listOf(
    "VP8X" to byteArrayOf(0x0a, 0, 0, 0, -1, 1, 0, -1, 1, 0),
    "ANIM" to byteArrayOf(0, 0, 0, 0, 0, 0), "ANMF" to byteArrayOf(1, 2, 3, 4, 5),
    "EXIF" to WhatsAppFormat.exif(json), "XMP " to "preserve xmp".toByteArray(),
  ))
  val meta = WhatsAppFormat.embeddedMetadata(original)
  check(meta.getString("sticker-pack-id") == first.getString("packId"))
  check(meta.getJSONObject("audio-stickers").getString("publisherEmail") == "autor@example.com")
  val second = JSONObject(first.toString()).put("publisher", "Nuevo autor").put("publisherEmail", "").put("emojis", JSONArray().put("😂"))
  val updated = WhatsAppFormat.replacingMetadata(original, WhatsAppFormat.metadata(second, soundHash, meta))
  val updatedMeta = WhatsAppFormat.embeddedMetadata(updated)
  check(updatedMeta.getString("sticker-pack-publisher") == "Nuevo autor")
  check(updatedMeta.getString("custom-unknown") == "preservar")
  check(updatedMeta.getString("sound-sha256") == soundHash)
  check(!updatedMeta.getJSONObject("audio-stickers").has("publisherEmail"))
  val before = WhatsAppFormat.chunks(original).filter { it.first != "EXIF" }
  val after = WhatsAppFormat.chunks(updated).filter { it.first != "EXIF" }
  check(before.size == after.size)
  for ((a, b) in before.zip(after)) check(a.first == b.first && a.second.contentEquals(b.second))
  check(WhatsAppFormat.replacingMetadata(updated, WhatsAppFormat.metadata(second, soundHash, updatedMeta)).contentEquals(updated))
  val blank = WhatsAppFormat.normalizedMetadata(JSONObject().put("emojis", JSONArray()), "stable-unnamed")
  check(blank.getString("packId") == "stable-unnamed")
  val cleared = WhatsAppFormat.embeddedMetadata(WhatsAppFormat.replacingMetadata(updated, WhatsAppFormat.metadata(blank, soundHash, updatedMeta)))
  check(!cleared.has("sticker-pack-name") && !cleared.has("sticker-pack-publisher") && !cleared.has("audio-stickers"))
  check(cleared.getString("sound-sha256") == soundHash)
  check(WhatsAppFormat.values(meta, JSONObject().put("createdAt", 123)).getString("publisher") == "Eduardo")
  rejects("No acepta RIFF truncado") { WhatsAppFormat.embeddedMetadata(original.copyOf(original.size - 1)) }
  rejects("No acepta URL ejecutable") { WhatsAppFormat.normalizedMetadata(JSONObject().put("publisherWebsite", "javascript:alert(1)")) }
  rejects("No acepta correo inválido") { WhatsAppFormat.normalizedMetadata(JSONObject().put("publisherEmail", "bad@")) }
  rejects("No acepta más de tres etiquetas") { WhatsAppFormat.normalizedMetadata(JSONObject().put("emojis", JSONArray(listOf("😂", "🔊", "🔥", "👏")))) }
  rejects("No acepta texto como emoji") { WhatsAppFormat.normalizedMetadata(JSONObject().put("emojis", JSONArray().put("hola"))) }
  rejects("No acepta más de 1 MB") { WhatsAppFormat.replacingMetadata(original, ByteArray(1_000_000)) }
  println("Kotlin metadata tests passed: binary round-trip, lossless update, migration, validation and size limit")
}
