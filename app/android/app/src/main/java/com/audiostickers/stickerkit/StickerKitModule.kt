package com.audiostickers.stickerkit

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.media.MediaMetadataRetriever
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.util.AtomicFile
import androidx.activity.ComponentActivity
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.audiostickers.specs.NativeStickerKitSpec
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Base64
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONObject

/** Implementación Android del módulo `StickerKit` (spec: src/native/NativeStickerKit.ts). */
class StickerKitModule(private val context: ReactApplicationContext) : NativeStickerKitSpec(context) {
  private val worker = Executors.newSingleThreadExecutor()
  private val io = Executors.newCachedThreadPool()
  private val main = Handler(Looper.getMainLooper())
  private var recorder: MediaRecorder? = null
  private var recordingFile: File? = null
  private var player: MediaPlayer? = null

  companion object {
    private const val MAX_VISUAL_MS = 6_000
    private const val MAX_AUDIO_MS = 10_000
    private val ID_RE = Regex("^[0-9a-f-]{36}$")
    private val ROOM_RE = Regex("^[A-Za-z0-9_-]{22}$")
  }

  // Archivos

  private val stickersDir: File get() = File(context.filesDir, "stickers").apply { mkdirs() }

  private fun stickerDir(id: String): File {
    if (!ID_RE.matches(id)) throw StickerException("Sticker inválido")
    return File(stickersDir, id)
  }

  private fun fileOf(uri: String): File = File(Uri.parse(uri).path ?: uri)

  private fun tempFile(ext: String) = File(context.cacheDir, "${UUID.randomUUID()}.$ext")

  private fun readInfo(dir: File): WritableMap? {
    val json = File(dir, "info.json").takeIf { it.exists() }?.readText() ?: return null
    val webp = File(dir, "sticker.webp").readBytes()
    val meta = WhatsAppFormat.embeddedMetadata(webp)
    val o = WhatsAppFormat.values(meta, JSONObject(json))
    return Arguments.createMap().apply {
      putString("id", o.getString("id"))
      putString("webpUri", Uri.fromFile(File(dir, "sticker.webp")).toString())
      putString("previewAudioUri", Uri.fromFile(File(dir, "preview.wav")).toString())
      putInt("webpBytes", webp.size)
      putInt("oggBytes", o.getInt("oggBytes"))
      putInt("audioMs", o.getInt("audioMs"))
      putInt("fps", o.getInt("fps"))
      putInt("quality", o.getInt("quality"))
      for (key in WhatsAppFormat.metadataKeys) putString(key, o.optString(key))
      putArray("emojis", Arguments.createArray().apply {
        val emojis = o.getJSONArray("emojis")
        for (i in 0 until emojis.length()) pushString(emojis.getString(i))
      })
      putString("metadataJson", meta.toString())
      putString("soundSha256", meta.optString("sound-sha256"))
      putDouble("updatedAt", o.optDouble("updatedAt", o.getDouble("createdAt")))
      putDouble("createdAt", o.getDouble("createdAt"))
    }
  }

  private fun reject(promise: Promise, code: String, e: Throwable) = promise.reject(code, e.message ?: code, e)

  // Selección de archivos

  override fun pickMedia(kind: String, promise: Promise) {
    val activity = context.currentActivity as? ComponentActivity
      ?: return promise.reject("no_ui", "No hay pantalla activa")
    main.post {
      val key = "stickerkit-pick-${UUID.randomUUID()}"
      val onResult = { uri: Uri? ->
        if (uri == null) promise.resolve(null)
        else io.execute {
          try {
            promise.resolve(describe(copyToCache(uri, kind), kind))
          } catch (e: Exception) {
            reject(promise, "pick_failed", e)
          }
        }
      }
      if (kind == "audio") {
        lateinit var launcher: androidx.activity.result.ActivityResultLauncher<String>
        launcher = activity.activityResultRegistry.register(key, ActivityResultContracts.GetContent()) { uri ->
          launcher.unregister()
          onResult(uri)
        }
        launcher.launch("audio/*")
      } else {
        lateinit var launcher: androidx.activity.result.ActivityResultLauncher<PickVisualMediaRequest>
        launcher = activity.activityResultRegistry.register(key, ActivityResultContracts.PickVisualMedia()) { uri ->
          launcher.unregister()
          onResult(uri)
        }
        val type = if (kind == "video") ActivityResultContracts.PickVisualMedia.VideoOnly else ActivityResultContracts.PickVisualMedia.ImageOnly
        launcher.launch(PickVisualMediaRequest(type))
      }
    }
  }

  /** Copia el archivo elegido informando el avance ("import"; -1 si no se conoce el tamaño). */
  private fun copyToCache(uri: Uri, kind: String): File {
    val ext = when (kind) { "video" -> "mp4"; "image" -> "img"; else -> "audio" }
    val out = tempFile(ext)
    val resolver = context.contentResolver
    val total = resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { c ->
      if (c.moveToFirst() && !c.isNull(0)) c.getLong(0) else -1L
    } ?: -1L
    progress("import", -1.0)
    try {
      resolver.openInputStream(uri)?.use { input ->
        out.outputStream().use { output ->
          val buffer = ByteArray(256 * 1024)
          var copied = 0L
          var lastPercent = 0
          while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            output.write(buffer, 0, n)
            copied += n
            val percent = if (total > 0) (copied * 100 / total).toInt().coerceAtMost(99) else 0
            if (percent > lastPercent) {
              lastPercent = percent
              progress("import", percent / 100.0)
            }
          }
        }
      } ?: throw StickerException("No se pudo abrir el archivo")
    } catch (e: Exception) {
      out.delete()
      throw e
    }
    progress("import", 1.0)
    return out
  }

  private fun describe(file: File, kind: String): WritableMap {
    val map = Arguments.createMap().apply {
      putString("uri", Uri.fromFile(file).toString())
      putString("kind", kind)
    }
    if (kind == "image") {
      var w = 0
      var h = 0
      ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, info, _ ->
        w = info.size.width; h = info.size.height
        decoder.setTargetSize(1, 1) // solo el tamaño
      }.recycle()
      map.putInt("durationMs", 0); map.putInt("width", w); map.putInt("height", h); map.putBoolean("hasAudio", false)
      return map
    }
    val r = MediaMetadataRetriever()
    try {
      r.setDataSource(file.absolutePath)
      fun meta(key: Int) = r.extractMetadata(key)?.toIntOrNull() ?: 0
      val rotated = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION) % 180 != 0
      val w = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
      val h = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
      map.putInt("durationMs", meta(MediaMetadataRetriever.METADATA_KEY_DURATION))
      map.putInt("width", if (rotated) h else w)
      map.putInt("height", if (rotated) w else h)
      map.putBoolean("hasAudio", r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) == "yes")
    } finally {
      r.release()
    }
    return map
  }

  override fun frameAt(uri: String, timeMs: Double, promise: Promise) {
    io.execute {
      val r = MediaMetadataRetriever()
      try {
        r.setDataSource(fileOf(uri).absolutePath)
        val frame = r.getScaledFrameAtTime((timeMs * 1000).toLong(), MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 720, 720)
          ?: throw StickerException("No se pudo leer el video")
        val out = tempFile("jpg")
        out.outputStream().use { frame.compress(Bitmap.CompressFormat.JPEG, 80, it) }
        frame.recycle()
        promise.resolve(Uri.fromFile(out).toString())
      } catch (e: Exception) {
        reject(promise, "frame_failed", e)
      } finally {
        r.release()
      }
    }
  }

  // Grabación (el permiso lo pide JS con PermissionsAndroid)

  override fun requestMicrophone(promise: Promise) {
    promise.resolve(ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
  }

  override fun startRecording(promise: Promise) {
    try {
      stopPlayback()
      val file = tempFile("m4a")
      val r = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) MediaRecorder(context) else @Suppress("DEPRECATION") MediaRecorder()
      r.setAudioSource(MediaRecorder.AudioSource.MIC)
      r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
      r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
      r.setAudioSamplingRate(48_000)
      r.setAudioChannels(1)
      r.setAudioEncodingBitRate(128_000)
      r.setMaxDuration(MAX_AUDIO_MS)
      r.setOutputFile(file.absolutePath)
      r.prepare()
      r.start()
      recorder = r
      recordingFile = file
      promise.resolve(null)
    } catch (e: Exception) {
      reject(promise, "record_failed", e)
    }
  }

  override fun stopRecording(promise: Promise) {
    val r = recorder ?: return promise.resolve(null)
    val file = recordingFile
    recorder = null
    recordingFile = null
    try {
      r.stop()
    } catch (e: RuntimeException) {
      // grabación demasiado corta
      r.release()
      return promise.resolve(null)
    }
    r.release()
    io.execute {
      try {
        promise.resolve(file?.let { describe(it, "audio") })
      } catch (e: Exception) {
        reject(promise, "record_failed", e)
      }
    }
  }

  // Crear

  override fun createSticker(request: ReadableMap, promise: Promise) {
    worker.execute {
      try {
        promise.resolve(create(request))
      } catch (e: Throwable) {
        reject(promise, "create_failed", e)
      }
    }
  }

  private fun progress(stage: String, value: Double) {
    val map = Arguments.createMap().apply {
      putString("stage", stage)
      putDouble("progress", value)
    }
    main.post { emitOnProgress(map) }
  }

  private fun create(r: ReadableMap): WritableMap {
    fun str(k: String) = if (r.hasKey(k)) r.getString(k) ?: "" else ""
    fun int(k: String) = if (r.hasKey(k)) r.getDouble(k).toInt() else 0
    val metadata = WhatsAppFormat.normalizedMetadata(JSONObject(r.toHashMap()))
    val source = fileOf(str("sourceUri"))
    val isVideo = str("sourceKind") == "video"
    fun num(k: String, fallback: Double) = if (r.hasKey(k) && !r.isNull(k)) r.getDouble(k) else fallback
    val framing = StickerEncoder.Framing(str("fit") != "contain", num("zoom", 1.0), num("offsetX", 0.0), num("offsetY", 0.0))
    val visualStart = maxOf(0, int("startMs"))
    val visualMs = int("durationMs").coerceIn(200, MAX_VISUAL_MS)
    val ownAudio = str("audioUri").isEmpty()
    if (!isVideo && ownAudio) throw StickerException("Elegí o grabá un sonido para la foto")
    val audioFile = if (ownAudio) source else fileOf(str("audioUri"))
    val audioStart = if (ownAudio) visualStart else maxOf(0, int("audioStartMs"))
    val audioMs = if (ownAudio) visualMs else int("audioDurationMs").coerceIn(200, MAX_AUDIO_MS)

    progress("audio", 0.0)
    val audio = AudioEncoder.encode(audioFile, audioStart, audioMs)
    val exif = WhatsAppFormat.exif(
      WhatsAppFormat.metadata(metadata, WhatsAppFormat.sha256Base64(audio.ogg)),
    )
    val frames = if (isVideo) {
      StickerEncoder.videoFrames(source, visualStart, visualMs, framing) { progress("frames", it) }
    } else {
      listOf(StickerEncoder.imageFrame(source, framing))
    }
    val result = try {
      StickerEncoder.encode(frames, if (isVideo) visualMs else audio.durationMs, exif) { progress("encode", it) }
    } finally {
      frames.forEach { it.recycle() }
    }

    val id = UUID.randomUUID().toString()
    val dir = stickerDir(id).apply { mkdirs() }
    File(dir, "sticker.webp").writeBytes(result.webp)
    File(dir, "audio.ogg").writeBytes(audio.ogg)
    File(dir, "preview.wav").writeBytes(WhatsAppFormat.wav(audio.pcm, AudioEncoder.SAMPLE_RATE))
    File(dir, "info.json").writeText(
      JSONObject()
        .put("id", id)
        .put("webpBytes", result.webp.size)
        .put("oggBytes", audio.ogg.size)
        .put("audioMs", audio.durationMs)
        .put("fps", result.fps)
        .put("quality", result.quality)
        .put("createdAt", System.currentTimeMillis().toDouble())
        .apply {
          put("updatedAt", getDouble("createdAt"))
          for (key in WhatsAppFormat.metadataKeys + "emojis") put(key, metadata.get(key))
        }.toString(),
    )
    progress("done", 1.0)
    return readInfo(dir)!!
  }

  override fun listStickers(promise: Promise) {
    worker.execute {
      val list = Arguments.createArray()
      stickersDir.listFiles()?.mapNotNull { dir -> runCatching { readInfo(dir)?.let { it to it.getDouble("createdAt") } }.getOrNull() }
        ?.sortedByDescending { it.second }
        ?.forEach { list.pushMap(it.first) }
      promise.resolve(list)
    }
  }

  private fun writeAtomic(file: File, bytes: ByteArray) {
    val atomic = AtomicFile(file)
    val stream = atomic.startWrite()
    try { stream.write(bytes); atomic.finishWrite(stream) }
    catch (e: Exception) { atomic.failWrite(stream); throw e }
  }

  override fun updateStickerMetadata(id: String, metadata: ReadableMap, promise: Promise) {
    worker.execute {
      try {
        val dir = stickerDir(id)
        val webpFile = File(dir, "sticker.webp")
        val original = webpFile.readBytes()
        val existing = WhatsAppFormat.embeddedMetadata(original)
        val info = WhatsAppFormat.values(existing, JSONObject(File(dir, "info.json").readText()))
        val input = JSONObject(metadata.toHashMap())
        val samePack = input.optString("packName").trim() == info.optString("packName") && input.optString("publisher").trim() == info.optString("publisher")
        val values = WhatsAppFormat.normalizedMetadata(input, if (samePack) info.optString("packId").takeIf { it.isNotEmpty() } else null)
        val json = WhatsAppFormat.metadata(values, WhatsAppFormat.sha256Base64(File(dir, "audio.ogg").readBytes()), existing)
        val updated = WhatsAppFormat.replacingMetadata(original, json)
        for (key in WhatsAppFormat.metadataKeys + "emojis") info.put(key, values.get(key))
        info.put("webpBytes", updated.size).put("updatedAt", System.currentTimeMillis().toDouble())
        writeAtomic(webpFile, updated)
        try { writeAtomic(File(dir, "info.json"), info.toString().toByteArray()) }
        catch (e: Exception) { writeAtomic(webpFile, original); throw e }
        promise.resolve(readInfo(dir) ?: throw StickerException("No se pudo leer el sticker actualizado"))
      } catch (e: Exception) { reject(promise, "metadata_failed", e) }
    }
  }

  private fun metadataReport(id: String): String {
    val dir = stickerDir(id)
    val info = JSONObject(File(dir, "info.json").readText())
    val webp = File(dir, "sticker.webp").readBytes()
    val exif = WhatsAppFormat.embeddedMetadata(webp)
    fun date(key: String) = java.time.Instant.ofEpochMilli(info.optDouble(key, info.getDouble("createdAt")).toLong()).toString()
    return JSONObject().put("schemaVersion", 1).put("exif", exif).put("sticker", JSONObject()
      .put("id", id).put("createdAt", date("createdAt")).put("updatedAt", date("updatedAt"))
      .put("image", JSONObject().put("format", "image/webp").put("width", 512).put("height", 512).put("bytes", webp.size).put("fps", info.getInt("fps")).put("quality", info.getInt("quality")))
      .put("audio", JSONObject().put("format", "audio/ogg; codecs=opus").put("bytes", info.getInt("oggBytes")).put("durationMs", info.getInt("audioMs")).put("sampleRate", 48000).put("channels", 1).put("sha256", exif.optString("sound-sha256")))
    ).toString(2)
  }

  override fun copyMetadata(id: String, promise: Promise) {
    worker.execute {
      try {
        val report = metadataReport(id)
        main.post {
          try {
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            clipboard.setPrimaryClip(ClipData.newPlainText("Metadatos del sticker", report))
            promise.resolve(null)
          } catch (e: Exception) { reject(promise, "metadata_failed", e) }
        }
      } catch (e: Exception) { reject(promise, "metadata_failed", e) }
    }
  }

  override fun shareMetadata(id: String, promise: Promise) {
    worker.execute {
      try {
        val exportDir = File(context.cacheDir, "metadata").apply { mkdirs() }
        val file = File(exportDir, "sticker-${UUID.randomUUID()}.json").apply { writeText(metadataReport(id)) }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        main.post {
          try {
            val send = Intent(Intent.ACTION_SEND).apply {
              type = "application/json"
              putExtra(Intent.EXTRA_STREAM, uri)
              clipData = ClipData.newUri(context.contentResolver, "Metadatos", uri)
              addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            (context.currentActivity ?: context).startActivity(Intent.createChooser(send, "Exportar metadatos").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            promise.resolve(null)
          } catch (e: Exception) { reject(promise, "metadata_failed", e) }
        }
      } catch (e: Exception) { reject(promise, "metadata_failed", e) }
    }
  }

  override fun getMetadataDefaults(promise: Promise) {
    promise.resolve(prefs.getString("metadataDefaults", "") ?: "")
  }

  override fun setMetadataDefaults(value: String, promise: Promise) {
    try {
      val values = WhatsAppFormat.normalizedMetadata(JSONObject(value)).put("accessibilityText", "")
      prefs.edit().putString("metadataDefaults", values.toString()).apply()
      promise.resolve(null)
    } catch (e: Exception) { reject(promise, "metadata_failed", e) }
  }

  override fun deleteSticker(id: String, promise: Promise) {
    try {
      stickerDir(id).deleteRecursively()
      promise.resolve(null)
    } catch (e: Exception) {
      reject(promise, "delete_failed", e)
    }
  }

  // Escuchar

  override fun playAudio(uri: String) {
    main.post {
      stopPlayback()
      try {
        player = MediaPlayer().apply {
          setDataSource(fileOf(uri).absolutePath)
          prepare()
          start()
        }
      } catch (e: Exception) {
        android.util.Log.w("StickerKit", "play", e)
      }
    }
  }

  override fun stopAudio() {
    main.post { stopPlayback() }
  }

  private fun stopPlayback() {
    player?.release()
    player = null
  }

  // Entregar

  private fun stickerUri(id: String): Uri =
    FileProvider.getUriForFile(context, "${context.packageName}.files", File(stickerDir(id), "sticker.webp"))

  override fun copySticker(id: String, promise: Promise) {
    try {
      val uri = stickerUri(id)
      val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      clipboard.setPrimaryClip(ClipData.newUri(context.contentResolver, "Sticker", uri))
      promise.resolve(null)
    } catch (e: Exception) {
      reject(promise, "copy_failed", e)
    }
  }

  override fun openWhatsApp(promise: Promise) {
    val pm = context.packageManager
    val intent = listOf("com.whatsapp", "com.whatsapp.w4b").firstNotNullOfOrNull { pm.getLaunchIntentForPackage(it) }
    if (intent == null) return promise.resolve(false)
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
    promise.resolve(true)
  }

  override fun shareSticker(id: String, promise: Promise) {
    try {
      val send = Intent(Intent.ACTION_SEND).apply {
        type = "image/webp"
        putExtra(Intent.EXTRA_STREAM, stickerUri(id))
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      val chooser = Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      (context.currentActivity ?: context).startActivity(chooser)
      promise.resolve(null)
    } catch (e: Exception) {
      reject(promise, "share_failed", e)
    }
  }

  // WhatsApp Web

  override fun scanCode(promise: Promise) {
    val activity = context.currentActivity ?: return promise.reject("no_ui", "No hay pantalla activa")
    val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
    GmsBarcodeScanning.getClient(activity, options).startScan()
      .addOnSuccessListener { promise.resolve(it.rawValue) }
      .addOnCanceledListener { promise.resolve(null) }
      .addOnFailureListener { reject(promise, "scanner_unavailable", it) }
  }

  // Privado de la app y excluido de copias de seguridad (allowBackup="false").
  private val prefs get() = context.getSharedPreferences("stickerkit", Context.MODE_PRIVATE)

  override fun getPairing(promise: Promise) {
    promise.resolve(prefs.getString("pairing", "") ?: "")
  }

  override fun setPairing(value: String, promise: Promise) {
    prefs.edit().apply { if (value.isEmpty()) remove("pairing") else putString("pairing", value) }.apply()
    promise.resolve(null)
  }

  override fun sendToBrowser(id: String, relayUrl: String, room: String, key: String, promise: Promise) {
    io.execute {
      try {
        val keyBytes = runCatching { Base64.getUrlDecoder().decode(key) }.getOrNull()
        if (!relayUrl.startsWith("https://") || !ROOM_RE.matches(room) || keyBytes?.size != 32) {
          throw StickerException("Vinculación inválida: escaneá el código de nuevo")
        }
        val dir = stickerDir(id)
        val info = JSONObject(File(dir, "info.json").readText())
        val body = Envelope.seal(
          File(dir, "sticker.webp").readBytes(),
          File(dir, "audio.ogg").readBytes(),
          JSONObject().put("audioMs", info.getInt("audioMs")).put("side", WhatsAppFormat.SIDE).put("animated", true)
            .apply {
              val meta = WhatsAppFormat.values(WhatsAppFormat.embeddedMetadata(File(dir, "sticker.webp").readBytes()), info)
              for (field in listOf("packId", "packName", "publisher", "emojis", "accessibilityText")) put(field, meta.get(field))
            },
          keyBytes,
        )
        val conn = URL("${relayUrl.trimEnd('/')}/rooms/$room/stickers").openConnection() as HttpURLConnection
        try {
          conn.requestMethod = "POST"
          conn.doOutput = true
          conn.connectTimeout = 15_000
          conn.readTimeout = 30_000
          conn.setRequestProperty("Content-Type", "application/octet-stream")
          conn.setFixedLengthStreamingMode(body.size)
          conn.outputStream.use { it.write(body) }
          val status = conn.responseCode
          if (status != 202) {
            val message = runCatching {
              JSONObject(conn.errorStream?.bufferedReader()?.readText() ?: "").optString("error")
            }.getOrNull()
            throw StickerException(message?.takeIf { it.isNotEmpty() } ?: "El relay respondió $status")
          }
        } finally {
          conn.disconnect()
        }
        promise.resolve(null)
      } catch (e: Exception) {
        reject(promise, "send_failed", e)
      }
    }
  }

  override fun invalidate() {
    recorder?.release()
    recorder = null
    main.post { stopPlayback() }
    worker.shutdownNow()
    io.shutdown()
    super.invalidate()
  }
}
