package com.audiostickers.stickerkit

import android.content.Context
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.Surface
import android.view.TextureView

/**
 * Reproduce en bucle solo el tramo [startMs, startMs + durationMs] (spec:
 * src/native/StickerVideoViewNativeComponent.ts). TextureView y no SurfaceView: el contenedor
 * de React Native lo recorta y redondea como a cualquier otra vista. El video se estira a la
 * vista; JS le da la proporción del archivo.
 */
class StickerVideoView(context: Context, private val onError: (String) -> Unit) :
  TextureView(context), TextureView.SurfaceTextureListener {
  var uri = ""
  var startMs = 0
  var durationMs = 0
  var paused = true
  var muted = false

  private var surface: Surface? = null
  private var player: MediaPlayer? = null
  private var loadedUri = ""
  private var prepared = false
  private var appliedStart = -1
  private var appliedDuration = -1
  private val main = Handler(Looper.getMainLooper())

  /** MediaPlayer no tiene bucle por tramo: se vigila la posición mientras suena. */
  private val loop = object : Runnable {
    override fun run() {
      val p = player ?: return
      if (prepared && p.isPlaying && p.currentPosition >= startMs + durationMs) seekToStart()
      main.postDelayed(this, 30)
    }
  }

  init {
    surfaceTextureListener = this
    isOpaque = false
  }

  /** Aplica las props después de cada actualización. */
  fun apply() {
    if (uri != loadedUri) return load()
    val p = player ?: return
    if (!prepared) return
    if (startMs != appliedStart || durationMs != appliedDuration) {
      appliedStart = startMs
      appliedDuration = durationMs
      seekToStart()
    }
    val volume = if (muted) 0f else 1f
    p.setVolume(volume, volume)
    main.removeCallbacks(loop)
    if (paused) {
      if (p.isPlaying) p.pause()
    } else {
      if (!p.isPlaying) p.start()
      main.post(loop)
    }
  }

  private fun seekToStart() {
    player?.seekTo(startMs.toLong(), MediaPlayer.SEEK_CLOSEST)
  }

  private fun load() {
    release()
    // Sin superficie todavía: se carga en onSurfaceTextureAvailable.
    val target = surface ?: return
    loadedUri = uri
    if (uri.isEmpty()) return
    try {
      player = MediaPlayer().apply {
        setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
            .build(),
        )
        setDataSource(context, Uri.parse(uri))
        setSurface(target)
        setOnPreparedListener {
          prepared = true
          apply()
        }
        setOnCompletionListener {
          // El tramo llega al final del archivo: vuelve al inicio si sigue en reproducción.
          if (!paused) {
            seekToStart()
            it.start()
          }
        }
        setOnErrorListener { _, what, extra ->
          onError("No se pudo reproducir el video ($what/$extra)")
          true
        }
        prepareAsync()
      }
    } catch (e: Exception) {
      release()
      onError(e.message ?: "No se pudo reproducir el video")
    }
  }

  fun release() {
    main.removeCallbacks(loop)
    player?.release()
    player = null
    prepared = false
    loadedUri = ""
    appliedStart = -1
    appliedDuration = -1
  }

  override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
    surface = Surface(texture)
    apply()
  }

  override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
    release()
    surface?.release()
    surface = null
    return true
  }

  override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = Unit

  override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit
}
