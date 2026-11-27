import AVFoundation
import CoreGraphics
import ImageIO
import libwebp

/// Imagen del sticker: cuadros de un video (o una foto) → WebP animado 512×512 con el EXIF de WhatsApp.
enum StickerEncoder {
  static let side = WhatsAppFormat.side
  static let captureFps = 15
  /// Combinaciones (fps, calidad) de mejor a peor; se usa la primera que entra en 1 MB.
  static let attempts: [(fps: Int, quality: Float)] = [(15, 80), (15, 65), (15, 50), (12, 50), (10, 45), (10, 35), (8, 30), (6, 25)]

  enum Fit: String { case contain, cover }

  /// Encuadre elegido por el usuario (misma fórmula que src/framing.ts).
  struct Framing {
    var fit: Fit = .cover
    /// ≥ 1: multiplica la escala de `fit`.
    var zoom: CGFloat = 1
    /// Desplazamiento del centro, en lados del cuadrado (y crece hacia abajo).
    var offsetX: CGFloat = 0
    var offsetY: CGFloat = 0

    init(fit: Fit, zoom: Double, offsetX: Double, offsetY: Double) {
      self.fit = fit
      self.zoom = zoom.isFinite ? CGFloat(min(4, max(1, zoom))) : 1
      self.offsetX = offsetX.isFinite ? CGFloat(min(2, max(-2, offsetX))) : 0
      self.offsetY = offsetY.isFinite ? CGFloat(min(2, max(-2, offsetY))) : 0
    }
  }

  /// Cuadro listo para codificar: RGBA sin premultiplicar, 512×512.
  struct Frame { let rgba: [UInt8] }

  struct Result {
    let webp: Data
    let fps: Int
    let quality: Int
  }

  // MARK: - Captura

  static func videoFrames(url: URL, startMs: Int, durationMs: Int, framing: Framing, progress: (Double) -> Void) async throws -> [Frame] {
    let asset = AVURLAsset(url: url)
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 1024, height: 1024)
    generator.requestedTimeToleranceBefore = .zero
    generator.requestedTimeToleranceAfter = .zero
    let count = max(1, durationMs * captureFps / 1000)
    var frames: [Frame] = []
    frames.reserveCapacity(count)
    for i in 0..<count {
      try Task.checkCancellation()
      // A mitad del intervalo de cada cuadro: en el borde a veces llega el cuadro anterior.
      let ms = Double(startMs) + (Double(i) + 0.5) * 1000 / Double(captureFps)
      let (image, _) = try await generator.image(at: CMTime(seconds: ms / 1000, preferredTimescale: 600))
      frames.append(render(image, framing: framing))
      progress(Double(i + 1) / Double(count))
    }
    return frames
  }

  static func imageFrame(url: URL, framing: Framing) throws -> Frame {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true, // respeta la orientación EXIF
            kCGImageSourceThumbnailMaxPixelSize: 1024,
          ] as CFDictionary)
    else { throw StickerError("No se pudo abrir la imagen") }
    return render(image, framing: framing)
  }

  static func render(_ image: CGImage, framing: Framing) -> Frame {
    var pixels = [UInt8](repeating: 0, count: side * side * 4)
    pixels.withUnsafeMutableBytes { raw in
      let ctx = CGContext(
        data: raw.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
      ctx.interpolationQuality = .high
      let w = CGFloat(image.width), h = CGFloat(image.height), s = CGFloat(side)
      let scale = (framing.fit == .cover ? max(s / w, s / h) : min(s / w, s / h)) * framing.zoom
      let dw = w * scale, dh = h * scale
      // CoreGraphics tiene el origen abajo: el desplazamiento vertical se invierte.
      ctx.draw(image, in: CGRect(x: (s - dw) / 2 + framing.offsetX * s, y: (s - dh) / 2 - framing.offsetY * s, width: dw, height: dh))
    }
    // CoreGraphics premultiplica; libwebp espera RGBA directo.
    for i in stride(from: 0, to: pixels.count, by: 4) {
      let a = pixels[i + 3]
      if a == 0 || a == 255 { continue }
      for c in 0..<3 { pixels[i + c] = UInt8(min(255, Int(pixels[i + c]) * 255 / Int(a))) }
    }
    return Frame(rgba: pixels)
  }

  // MARK: - Codificación

  /// Animación: los cuadros capturados a `captureFps` se re-muestrean a cada fps probado.
  /// Una foto se guarda como animación de un cuadro que dura lo que el audio
  /// (los stickers con sonido reales son todos animados).
  static func encode(frames: [Frame], durationMs: Int, exif: Data, progress: (Double) -> Void) throws -> Result {
    for (n, attempt) in attempts.enumerated() {
      try Task.checkCancellation()
      let webp: Data
      if frames.count == 1 {
        webp = try encodeAnimation([(frames[0], max(durationMs, 100))], quality: attempt.quality, exif: exif)
      } else {
        let count = max(1, durationMs * attempt.fps / 1000)
        let timeline = (0..<count).map { i -> (Frame, Int) in
          let t = (Double(i) + 0.5) / Double(attempt.fps)
          let src = min(frames.count - 1, Int(t * Double(captureFps)))
          let dur = (i + 1) * durationMs / count - i * durationMs / count
          return (frames[src], dur)
        }
        webp = try encodeAnimation(timeline, quality: attempt.quality, exif: exif)
      }
      progress(Double(n + 1) / Double(attempts.count))
      if webp.count <= WhatsAppFormat.maxStickerBytes {
        return Result(webp: webp, fps: frames.count == 1 ? 0 : attempt.fps, quality: Int(attempt.quality))
      }
    }
    throw StickerError("El sticker no entra en 1 MB. Probá con un tramo más corto.")
  }

  private static func encodeAnimation(_ timeline: [(Frame, Int)], quality: Float, exif: Data) throws -> Data {
    var options = WebPAnimEncoderOptions()
    guard WebPAnimEncoderOptionsInitInternal(&options, WEBP_MUX_ABI_VERSION) != 0 else { throw StickerError("libwebp") }
    options.anim_params.loop_count = 0
    options.anim_params.bgcolor = 0 // fondo transparente
    options.allow_mixed = 0
    guard let encoder = WebPAnimEncoderNewInternal(Int32(side), Int32(side), &options, WEBP_MUX_ABI_VERSION) else {
      throw StickerError("libwebp")
    }
    defer { WebPAnimEncoderDelete(encoder) }

    var config = WebPConfig()
    guard WebPConfigInitInternal(&config, WEBP_PRESET_DEFAULT, quality, WEBP_ENCODER_ABI_VERSION) != 0 else { throw StickerError("libwebp") }
    config.quality = quality
    config.method = 4
    config.alpha_quality = 80

    var timestamp: Int32 = 0
    for (frame, duration) in timeline {
      var picture = WebPPicture()
      guard WebPPictureInitInternal(&picture, WEBP_ENCODER_ABI_VERSION) != 0 else { throw StickerError("libwebp") }
      picture.use_argb = 1
      picture.width = Int32(side)
      picture.height = Int32(side)
      let imported = frame.rgba.withUnsafeBufferPointer { WebPPictureImportRGBA(&picture, $0.baseAddress, Int32(side * 4)) }
      defer { WebPPictureFree(&picture) }
      guard imported != 0, WebPAnimEncoderAdd(encoder, &picture, timestamp, &config) != 0 else {
        throw StickerError("No se pudo codificar un cuadro")
      }
      timestamp += Int32(max(duration, 8)) // la guía de WhatsApp pide ≥ 8 ms por cuadro
    }
    // Una animación necesita al menos dos cuadros: si es una sola imagen, se repite.
    if timeline.count == 1 {
      var picture = WebPPicture()
      _ = WebPPictureInitInternal(&picture, WEBP_ENCODER_ABI_VERSION)
      picture.use_argb = 1
      picture.width = Int32(side)
      picture.height = Int32(side)
      _ = timeline[0].0.rgba.withUnsafeBufferPointer { WebPPictureImportRGBA(&picture, $0.baseAddress, Int32(side * 4)) }
      defer { WebPPictureFree(&picture) }
      _ = WebPAnimEncoderAdd(encoder, &picture, timestamp, &config)
      timestamp += 8
    }
    guard WebPAnimEncoderAdd(encoder, nil, timestamp, nil) != 0 else { throw StickerError("libwebp") }

    var assembled = WebPData()
    guard WebPAnimEncoderAssemble(encoder, &assembled) != 0 else { throw StickerError("No se pudo armar la animación") }
    defer { WebPFree(UnsafeMutableRawPointer(mutating: assembled.bytes)) }

    guard let mux = WebPMuxCreateInternal(&assembled, 0, WEBP_MUX_ABI_VERSION) else { throw StickerError("libwebp") }
    defer { WebPMuxDelete(mux) }
    var out = WebPData()
    let status: WebPMuxError = exif.withUnsafeBytes { raw in
      var exifData = WebPData(bytes: raw.bindMemory(to: UInt8.self).baseAddress, size: exif.count)
      guard WebPMuxSetChunk(mux, "EXIF", &exifData, 1) == WEBP_MUX_OK else { return WEBP_MUX_BAD_DATA }
      return WebPMuxAssemble(mux, &out)
    }
    guard status == WEBP_MUX_OK else { throw StickerError("No se pudo agregar el EXIF") }
    defer { WebPFree(UnsafeMutableRawPointer(mutating: out.bytes)) }
    return Data(bytes: out.bytes, count: out.size)
  }
}
