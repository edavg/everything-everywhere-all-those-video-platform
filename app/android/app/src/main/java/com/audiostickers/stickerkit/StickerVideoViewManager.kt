package com.audiostickers.stickerkit

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.ViewManagerDelegate
import com.facebook.react.uimanager.events.Event
import com.facebook.react.viewmanagers.StickerVideoViewManagerDelegate
import com.facebook.react.viewmanagers.StickerVideoViewManagerInterface

/** Expone `StickerVideoView` a React Native (interfaz y delegado generados por codegen). */
@ReactModule(name = StickerVideoViewManager.NAME)
class StickerVideoViewManager :
  SimpleViewManager<StickerVideoView>(), StickerVideoViewManagerInterface<StickerVideoView> {
  companion object {
    const val NAME = "StickerVideoView"
  }

  private val delegate = StickerVideoViewManagerDelegate(this)

  override fun getDelegate(): ViewManagerDelegate<StickerVideoView> = delegate

  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext): StickerVideoView {
    lateinit var view: StickerVideoView
    view = StickerVideoView(context) { message ->
      UIManagerHelper.getEventDispatcherForReactTag(context, view.id)
        ?.dispatchEvent(PlaybackErrorEvent(UIManagerHelper.getSurfaceId(context), view.id, message))
    }
    return view
  }

  override fun setUri(view: StickerVideoView, value: String?) {
    view.uri = value ?: ""
  }

  override fun setStartMs(view: StickerVideoView, value: Int) {
    view.startMs = value
  }

  override fun setDurationMs(view: StickerVideoView, value: Int) {
    view.durationMs = value
  }

  override fun setPaused(view: StickerVideoView, value: Boolean) {
    view.paused = value
  }

  override fun setMuted(view: StickerVideoView, value: Boolean) {
    view.muted = value
  }

  override fun onAfterUpdateTransaction(view: StickerVideoView) {
    super.onAfterUpdateTransaction(view)
    view.apply()
  }

  override fun onDropViewInstance(view: StickerVideoView) {
    view.release()
    super.onDropViewInstance(view)
  }

  override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> =
    mapOf(PlaybackErrorEvent.NAME to mapOf("registrationName" to "onPlaybackError"))

  private class PlaybackErrorEvent(surfaceId: Int, viewId: Int, private val message: String) :
    Event<PlaybackErrorEvent>(surfaceId, viewId) {
    companion object {
      const val NAME = "topPlaybackError"
    }

    override fun getEventName() = NAME

    override fun getEventData(): WritableMap? = Arguments.createMap().apply { putString("message", message) }
  }
}
