import AVFoundation
import PhotosUI
import Security
import UIKit
import UniformTypeIdentifiers
import VisionKit

/// Implementación iOS del módulo `StickerKit` (spec: src/native/NativeStickerKit.ts).
/// RCTStickerKit.mm la expone a React Native.
@objc(StickerKitImpl)
public final class StickerKitImpl: NSObject {
  public typealias Resolve = (Any?) -> Void
  public typealias Reject = (String, String) -> Void

  @objc public var onProgress: ((String, Double) -> Void)?

  private let metadataQueue = DispatchQueue(label: "com.audiostickers.metadata", qos: .userInitiated)

  private var pickerDelegate: NSObject?
  private var recorder: AVAudioRecorder?
  private var player: AVAudioPlayer?

  private static let maxVisualMs = 6_000
  private static let maxAudioMs = 10_000

  // MARK: - Archivos

  private static var stickersDir: URL {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    let dir = base.appendingPathComponent("Stickers", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  private static func tempURL(_ ext: String) -> URL {
    FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).\(ext)")
  }

  private static func fileURL(_ uri: String) -> URL {
    uri.hasPrefix("file://") ? URL(string: uri)! : URL(fileURLWithPath: uri)
  }

  private static func stickerDir(_ id: String) throws -> URL {
    guard id.range(of: "^[0-9a-f-]{36}$", options: .regularExpression) != nil else { throw StickerError("Sticker inválido") }
    return stickersDir.appendingPathComponent(id, isDirectory: true)
  }

  private static func readInfo(_ dir: URL) -> [String: Any]? {
    guard let data = try? Data(contentsOf: dir.appendingPathComponent("info.json")),
          var info = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    guard let webp = try? Data(contentsOf: dir.appendingPathComponent("sticker.webp")),
          let meta = try? WhatsAppFormat.embeddedMetadata(webp) else { return nil }
    info = WhatsAppFormat.values(from: meta, fallback: info)
    info["webpBytes"] = webp.count
    info["updatedAt"] = info["updatedAt"] ?? info["createdAt"] ?? 0
    info["metadataJson"] = (try? JSONSerialization.data(withJSONObject: meta, options: [.sortedKeys, .withoutEscapingSlashes])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    info["soundSha256"] = meta["sound-sha256"] as? String ?? ""
    // Las rutas absolutas cambian entre instalaciones: se arman al leer.
    info["webpUri"] = dir.appendingPathComponent("sticker.webp").absoluteString
    info["previewAudioUri"] = dir.appendingPathComponent("preview.wav").absoluteString
    return info
  }

  // MARK: - Selección de archivos

  @objc public func pickMedia(_ kind: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    DispatchQueue.main.async {
      guard let presenter = Self.topViewController() else { return reject("no_ui", "No hay pantalla activa") }
      if kind == "audio" {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.audio, .movie], asCopy: true)
        let delegate = DocumentDelegate { [weak self] url in
          self?.pickerDelegate = nil
          guard let url else { return resolve(nil) }
          self?.onProgress?("import", -1)
          Task { await Self.describe(url: url, kind: "audio", resolve: resolve, reject: reject) }
        }
        picker.delegate = delegate
        self.pickerDelegate = delegate
        presenter.present(picker, animated: true)
        return
      }
      var config = PHPickerConfiguration()
      config.filter = kind == "video" ? .videos : .images
      config.selectionLimit = 1
      config.preferredAssetRepresentationMode = .current
      let picker = PHPickerViewController(configuration: config)
      let type: UTType = kind == "video" ? .movie : .image
      let delegate = PhotoDelegate { [weak self] provider in
        self?.pickerDelegate = nil
        guard let provider else { return resolve(nil) }
        // Un video pesado o guardado en iCloud puede tardar: se informa el avance real
        // de la carga (incluye la descarga desde iCloud) en cuanto se cierra el selector.
        let report = self?.onProgress
        report?("import", -1)
        var lastPercent = -1
        var observation: NSKeyValueObservation?
        let loading = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
          observation?.invalidate()
          guard let url else { return reject("pick_failed", error?.localizedDescription ?? "No se pudo abrir el archivo") }
          // El archivo temporal desaparece al volver: se mueve (sin volver a leerlo).
          let copy = Self.tempURL(url.pathExtension.isEmpty ? (kind == "video" ? "mov" : "jpg") : url.pathExtension)
          do { try FileManager.default.moveItem(at: url, to: copy) } catch {
            return reject("pick_failed", error.localizedDescription)
          }
          report?("import", 1)
          Task { await Self.describe(url: copy, kind: kind, resolve: resolve, reject: reject) }
        }
        observation = loading.observe(\.fractionCompleted) { progress, _ in
          let percent = Int(progress.fractionCompleted * 100)
          guard percent > lastPercent, percent < 100 else { return }
          lastPercent = percent
          report?("import", Double(percent) / 100)
        }
      }
      picker.delegate = delegate
      self.pickerDelegate = delegate
      presenter.present(picker, animated: true)
    }
  }

  private static func describe(url: URL, kind: String, resolve: Resolve, reject: Reject) async {
    do {
      if kind == "image" {
        guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
              let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any] else {
          return reject("bad_image", "No se pudo abrir la imagen")
        }
        let w = props[kCGImagePropertyPixelWidth] as? Int ?? 0, h = props[kCGImagePropertyPixelHeight] as? Int ?? 0
        let rotated = [5, 6, 7, 8].contains(props[kCGImagePropertyOrientation] as? Int ?? 1)
        return resolve(media(url, kind, 0, rotated ? h : w, rotated ? w : h, false))
      }
      let asset = AVURLAsset(url: url)
      let duration = try await asset.load(.duration)
      let audio = try await asset.loadTracks(withMediaType: .audio)
      var size = CGSize.zero
      if let video = try await asset.loadTracks(withMediaType: .video).first {
        let (natural, transform) = try await video.load(.naturalSize, .preferredTransform)
        size = natural.applying(transform)
      }
      resolve(media(url, kind, Int(duration.seconds * 1000), Int(abs(size.width)), Int(abs(size.height)), !audio.isEmpty))
    } catch {
      reject("bad_media", error.localizedDescription)
    }
  }

  private static func media(_ url: URL, _ kind: String, _ ms: Int, _ w: Int, _ h: Int, _ hasAudio: Bool) -> [String: Any] {
    ["uri": url.absoluteString, "kind": kind, "durationMs": ms, "width": w, "height": h, "hasAudio": hasAudio]
  }

  @objc public func frameAt(_ uri: String, timeMs: Double, resolve: @escaping Resolve, reject: @escaping Reject) {
    Task {
      do {
        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: Self.fileURL(uri)))
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 720, height: 720)
        let (image, _) = try await generator.image(at: CMTime(seconds: timeMs / 1000, preferredTimescale: 600))
        let out = Self.tempURL("jpg")
        try UIImage(cgImage: image).jpegData(compressionQuality: 0.8)?.write(to: out)
        resolve(out.absoluteString)
      } catch {
        reject("frame_failed", error.localizedDescription)
      }
    }
  }

  // MARK: - Grabación

  @objc public func requestMicrophone(_ resolve: @escaping Resolve) {
    AVAudioApplication.requestRecordPermission { resolve($0) }
  }

  @objc public func startRecording(_ resolve: @escaping Resolve, reject: @escaping Reject) {
    do {
      stopPlayback()
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
      try session.setActive(true)
      let recorder = try AVAudioRecorder(url: Self.tempURL("m4a"), settings: [
        AVFormatIDKey: kAudioFormatMPEG4AAC,
        AVSampleRateKey: 48_000,
        AVNumberOfChannelsKey: 1,
        AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
      ])
      guard recorder.record(forDuration: TimeInterval(Self.maxAudioMs) / 1000) else {
        return reject("record_failed", "No se pudo empezar a grabar")
      }
      self.recorder = recorder
      resolve(nil)
    } catch {
      reject("record_failed", error.localizedDescription)
    }
  }

  @objc public func stopRecording(_ resolve: @escaping Resolve, reject: @escaping Reject) {
    guard let recorder else { return resolve(nil) }
    recorder.stop()
    self.recorder = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    Task { await Self.describe(url: recorder.url, kind: "audio", resolve: resolve, reject: reject) }
  }

  // MARK: - Crear

  @objc public func createSticker(_ request: [String: Any], resolve: @escaping Resolve, reject: @escaping Reject) {
    Task.detached(priority: .userInitiated) { [weak self] in
      do {
        resolve(try await self?.create(request))
      } catch {
        reject("create_failed", error.localizedDescription)
      }
    }
  }

  private func create(_ r: [String: Any]) async throws -> [String: Any] {
    func str(_ k: String) -> String { r[k] as? String ?? "" }
    func int(_ k: String) -> Int { Int((r[k] as? Double) ?? Double(r[k] as? Int ?? 0)) }
    let metadata = try WhatsAppFormat.normalizedMetadata(r)
    let source = Self.fileURL(str("sourceUri"))
    let isVideo = str("sourceKind") == "video"
    func num(_ k: String, _ fallback: Double) -> Double { (r[k] as? Double) ?? (r[k] as? Int).map(Double.init) ?? fallback }
    let framing = StickerEncoder.Framing(
      fit: StickerEncoder.Fit(rawValue: str("fit")) ?? .cover,
      zoom: num("zoom", 1), offsetX: num("offsetX", 0), offsetY: num("offsetY", 0))
    let visualStart = max(0, int("startMs"))
    let visualMs = min(Self.maxVisualMs, max(200, int("durationMs")))

    let audioURL = str("audioUri").isEmpty ? source : Self.fileURL(str("audioUri"))
    let audioStart = str("audioUri").isEmpty ? visualStart : max(0, int("audioStartMs"))
    let audioMs = str("audioUri").isEmpty ? visualMs : min(Self.maxAudioMs, max(200, int("audioDurationMs")))
    if !isVideo && str("audioUri").isEmpty { throw StickerError("Elegí o grabá un sonido para la foto") }

    onProgress?("audio", 0)
    let audio = try await AudioEncoder.encode(url: audioURL, startMs: audioStart, durationMs: audioMs)
    let soundSha = WhatsAppFormat.sha256Base64(audio.ogg)
    let exif = WhatsAppFormat.exif(json: try WhatsAppFormat.metadata(metadata, soundSha256: soundSha))

    let frames: [StickerEncoder.Frame]
    if isVideo {
      frames = try await StickerEncoder.videoFrames(url: source, startMs: visualStart, durationMs: visualMs, framing: framing) { [weak self] p in
        self?.onProgress?("frames", p)
      }
    } else {
      frames = [try StickerEncoder.imageFrame(url: source, framing: framing)]
    }
    let result = try StickerEncoder.encode(frames: frames, durationMs: isVideo ? visualMs : audio.durationMs, exif: exif) { [weak self] p in
      self?.onProgress?("encode", p)
    }

    let id = UUID().uuidString.lowercased()
    let dir = try Self.stickerDir(id)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    try result.webp.write(to: dir.appendingPathComponent("sticker.webp"))
    try audio.ogg.write(to: dir.appendingPathComponent("audio.ogg"))
    try WhatsAppFormat.wav(audio.pcm, sampleRate: AudioEncoder.sampleRate).write(to: dir.appendingPathComponent("preview.wav"))
    var info: [String: Any] = [
      "id": id,
      "webpBytes": result.webp.count,
      "oggBytes": audio.ogg.count,
      "audioMs": audio.durationMs,
      "fps": result.fps,
      "quality": result.quality,
      "createdAt": Date().timeIntervalSince1970 * 1000,
    ]
    info.merge(metadata) { _, new in new }
    info["updatedAt"] = info["createdAt"]
    try JSONSerialization.data(withJSONObject: info).write(to: dir.appendingPathComponent("info.json"))
    onProgress?("done", 1)
    return Self.readInfo(dir) ?? info
  }

  @objc public func listStickers(_ resolve: @escaping Resolve) {
    metadataQueue.async {
      let dirs = (try? FileManager.default.contentsOfDirectory(at: Self.stickersDir, includingPropertiesForKeys: nil)) ?? []
      let list = dirs.compactMap(Self.readInfo).sorted { ($0["createdAt"] as? Double ?? 0) > ($1["createdAt"] as? Double ?? 0) }
      resolve(list)
    }
  }

  @objc public func updateStickerMetadata(_ id: String, metadata: [String: Any], resolve: @escaping Resolve, reject: @escaping Reject) {
    metadataQueue.async {
      do {
        let dir = try Self.stickerDir(id)
        guard var info = Self.readInfo(dir) else { throw StickerError("No se encontró el sticker") }
        let samePack = (metadata["packName"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) == (info["packName"] as? String ?? "") &&
          (metadata["publisher"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) == (info["publisher"] as? String ?? "")
        let values = try WhatsAppFormat.normalizedMetadata(metadata, fallbackPackId: samePack ? info["packId"] as? String : nil)
        let webpURL = dir.appendingPathComponent("sticker.webp")
        let original = try Data(contentsOf: webpURL)
        let soundHash = WhatsAppFormat.sha256Base64(try Data(contentsOf: dir.appendingPathComponent("audio.ogg")))
        let json = try WhatsAppFormat.metadata(values, soundSha256: soundHash, existing: WhatsAppFormat.embeddedMetadata(original))
        let updated = try WhatsAppFormat.replacingMetadata(original, json: json)
        info.merge(values) { _, new in new }
        info["webpBytes"] = updated.count
        info["updatedAt"] = Date().timeIntervalSince1970 * 1000
        for key in ["webpUri", "previewAudioUri", "metadataJson", "soundSha256"] { info.removeValue(forKey: key) }
        let savedInfo = try JSONSerialization.data(withJSONObject: info)
        try updated.write(to: webpURL, options: .atomic)
        do { try savedInfo.write(to: dir.appendingPathComponent("info.json"), options: .atomic) }
        catch { try original.write(to: webpURL, options: .atomic); throw error }
        guard let result = Self.readInfo(dir) else { throw StickerError("No se pudo leer el sticker actualizado") }
        resolve(result)
      } catch { reject("metadata_failed", error.localizedDescription) }
    }
  }

  private static func metadataReport(_ id: String) throws -> Data {
    guard let info = readInfo(try stickerDir(id)) else { throw StickerError("No se encontró el sticker") }
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    func date(_ key: String) -> String { formatter.string(from: Date(timeIntervalSince1970: (info[key] as? Double ?? 0) / 1000)) }
    let exif = try JSONSerialization.jsonObject(with: Data((info["metadataJson"] as? String ?? "{}").utf8))
    let report: [String: Any] = ["schemaVersion": 1, "exif": exif, "sticker": [
      "id": id, "createdAt": date("createdAt"), "updatedAt": date("updatedAt"),
      "image": ["format": "image/webp", "width": 512, "height": 512, "bytes": info["webpBytes"] ?? 0, "fps": info["fps"] ?? 0, "quality": info["quality"] ?? 0],
      "audio": ["format": "audio/ogg; codecs=opus", "bytes": info["oggBytes"] ?? 0, "durationMs": info["audioMs"] ?? 0, "sampleRate": 48000, "channels": 1, "sha256": info["soundSha256"] ?? ""],
    ]]
    return try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
  }

  @objc public func copyMetadata(_ id: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    metadataQueue.async {
      do {
        let text = String(data: try Self.metadataReport(id), encoding: .utf8)
        DispatchQueue.main.async { UIPasteboard.general.string = text; resolve(nil) }
      } catch { reject("metadata_failed", error.localizedDescription) }
    }
  }

  @objc public func shareMetadata(_ id: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    metadataQueue.async {
      do {
        let file = Self.tempURL("json")
        try Self.metadataReport(id).write(to: file, options: .atomic)
        DispatchQueue.main.async {
          guard let presenter = Self.topViewController() else { return reject("no_ui", "No hay pantalla activa") }
          let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
          sheet.popoverPresentationController?.sourceView = presenter.view
          sheet.popoverPresentationController?.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 1, height: 1)
          presenter.present(sheet, animated: true) { resolve(nil) }
        }
      } catch { reject("metadata_failed", error.localizedDescription) }
    }
  }

  @objc public func getMetadataDefaults(_ resolve: @escaping Resolve) {
    resolve(UserDefaults.standard.string(forKey: "stickerMetadataDefaults") ?? "")
  }

  @objc public func setMetadataDefaults(_ value: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    do {
      guard let object = try JSONSerialization.jsonObject(with: Data(value.utf8)) as? [String: Any] else { throw StickerError("Metadatos inválidos") }
      var values = try WhatsAppFormat.normalizedMetadata(object)
      values["accessibilityText"] = ""
      let json = try JSONSerialization.data(withJSONObject: values, options: [.sortedKeys, .withoutEscapingSlashes])
      UserDefaults.standard.set(String(data: json, encoding: .utf8), forKey: "stickerMetadataDefaults")
      resolve(nil)
    } catch { reject("metadata_failed", error.localizedDescription) }
  }

  @objc public func deleteSticker(_ id: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    do {
      try FileManager.default.removeItem(at: try Self.stickerDir(id))
      resolve(nil)
    } catch {
      reject("delete_failed", error.localizedDescription)
    }
  }

  // MARK: - Escuchar

  @objc public func playAudio(_ uri: String) {
    DispatchQueue.main.async {
      do {
        try AVAudioSession.sharedInstance().setCategory(.playback)
        try AVAudioSession.sharedInstance().setActive(true)
        self.player = try AVAudioPlayer(contentsOf: Self.fileURL(uri))
        self.player?.play()
      } catch {
        NSLog("[StickerKit] play: %@", error.localizedDescription)
      }
    }
  }

  @objc public func stopAudio() {
    DispatchQueue.main.async { self.stopPlayback() }
  }

  private func stopPlayback() {
    player?.stop()
    player = nil
  }

  // MARK: - Entregar

  @objc public func copySticker(_ id: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    do {
      let webp = try Data(contentsOf: try Self.stickerDir(id).appendingPathComponent("sticker.webp"))
      DispatchQueue.main.async {
        // Solo WebP: si hubiera también PNG, WhatsApp lo pegaría como foto.
        UIPasteboard.general.setItems([[UTType.webP.identifier: webp]], options: [.expirationDate: Date().addingTimeInterval(600)])
        resolve(nil)
      }
    } catch {
      reject("copy_failed", error.localizedDescription)
    }
  }

  @objc public func openWhatsApp(_ resolve: @escaping Resolve) {
    DispatchQueue.main.async {
      UIApplication.shared.open(URL(string: "whatsapp://")!) { resolve($0) }
    }
  }

  @objc public func shareSticker(_ id: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    DispatchQueue.main.async {
      guard let presenter = Self.topViewController(), let dir = try? Self.stickerDir(id) else {
        return reject("share_failed", "No se pudo compartir")
      }
      let sheet = UIActivityViewController(activityItems: [dir.appendingPathComponent("sticker.webp")], applicationActivities: nil)
      sheet.completionWithItemsHandler = { _, _, _, _ in resolve(nil) }
      sheet.popoverPresentationController?.sourceView = presenter.view
      presenter.present(sheet, animated: true)
    }
  }

  // MARK: - WhatsApp Web

  @objc public func scanCode(_ resolve: @escaping Resolve, reject: @escaping Reject) {
    // El escáner solo está disponible con el permiso de cámara ya concedido.
    AVCaptureDevice.requestAccess(for: .video) { granted in
      guard granted else {
        return reject("camera_denied", "Permití el acceso a la cámara en Ajustes para escanear el código")
      }
      self.presentScanner(resolve, reject: reject)
    }
  }

  private func presentScanner(_ resolve: @escaping Resolve, reject: @escaping Reject) {
    DispatchQueue.main.async {
      guard DataScannerViewController.isSupported, DataScannerViewController.isAvailable else {
        return reject("scanner_unavailable", "Este dispositivo no puede escanear códigos (o falta el permiso de cámara)")
      }
      guard let presenter = Self.topViewController() else { return reject("no_ui", "No hay pantalla activa") }
      let scanner = DataScannerViewController(
        recognizedDataTypes: [.barcode(symbologies: [.qr])], qualityLevel: .balanced,
        isHighFrameRateTrackingEnabled: false, isHighlightingEnabled: true)
      let delegate = ScannerDelegate { [weak self, weak scanner] value in
        self?.pickerDelegate = nil
        scanner?.dismiss(animated: true)
        resolve(value)
      }
      scanner.delegate = delegate
      self.pickerDelegate = delegate
      scanner.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { _ in delegate.finish(nil) })
      let nav = UINavigationController(rootViewController: scanner)
      nav.presentationController?.delegate = delegate
      presenter.present(nav, animated: true) { try? scanner.startScanning() }
    }
  }

  private static let keychainAccount = "pairing"

  @objc public func getPairing(_ resolve: @escaping Resolve) {
    var out: AnyObject?
    let status = SecItemCopyMatching([
      kSecClass: kSecClassGenericPassword, kSecAttrAccount: Self.keychainAccount, kSecReturnData: true,
    ] as CFDictionary, &out)
    resolve(status == errSecSuccess ? String(data: out as? Data ?? Data(), encoding: .utf8) ?? "" : "")
  }

  @objc public func setPairing(_ value: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    let query = [kSecClass: kSecClassGenericPassword, kSecAttrAccount: Self.keychainAccount] as CFDictionary
    SecItemDelete(query)
    if value.isEmpty { return resolve(nil) }
    let status = SecItemAdd([
      kSecClass: kSecClassGenericPassword, kSecAttrAccount: Self.keychainAccount, kSecValueData: Data(value.utf8),
      kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ] as CFDictionary, nil)
    status == errSecSuccess ? resolve(nil) : reject("keychain", "No se pudo guardar la vinculación (\(status))")
  }

  @objc public func sendToBrowser(_ id: String, relayUrl: String, room: String, key: String,
                                  resolve: @escaping Resolve, reject: @escaping Reject) {
    Task {
      do {
        guard let relay = URL(string: relayUrl), relay.scheme == "https",
              room.range(of: "^[A-Za-z0-9_-]{22}$", options: .regularExpression) != nil,
              let keyData = Self.base64Url(key), keyData.count == 32
        else { throw StickerError("Vinculación inválida: escaneá el código de nuevo") }
        let dir = try Self.stickerDir(id)
        let info = Self.readInfo(dir) ?? [:]
        let body = try Envelope.seal(
          webp: Data(contentsOf: dir.appendingPathComponent("sticker.webp")),
          ogg: Data(contentsOf: dir.appendingPathComponent("audio.ogg")),
          header: ["audioMs": info["audioMs"] ?? 0, "side": WhatsAppFormat.side, "animated": true,
            "packId": info["packId"] ?? "", "packName": info["packName"] ?? "", "publisher": info["publisher"] ?? "",
            "emojis": info["emojis"] ?? ["🔊"], "accessibilityText": info["accessibilityText"] ?? ""],
          key: keyData)
        var request = URLRequest(url: relay.appendingPathComponent("rooms/\(room)/stickers"))
        request.httpMethod = "POST"
        request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 30
        let (data, response) = try await URLSession.shared.upload(for: request, from: body)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 202 else {
          let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
          throw StickerError(message ?? "El relay respondió \(status)")
        }
        resolve(nil)
      } catch {
        reject("send_failed", error.localizedDescription)
      }
    }
  }

  private static func base64Url(_ text: String) -> Data? {
    var s = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    s += String(repeating: "=", count: (4 - s.count % 4) % 4)
    return Data(base64Encoded: s)
  }

  // MARK: - UI

  private static func topViewController() -> UIViewController? {
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive } ?? UIApplication.shared.connectedScenes.first as? UIWindowScene
    var top = scene?.windows.first { $0.isKeyWindow }?.rootViewController ?? scene?.windows.first?.rootViewController
    while let presented = top?.presentedViewController { top = presented }
    return top
  }
}

private final class PhotoDelegate: NSObject, PHPickerViewControllerDelegate {
  let done: (NSItemProvider?) -> Void
  init(_ done: @escaping (NSItemProvider?) -> Void) { self.done = done }
  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    done(results.first?.itemProvider)
  }
}

private final class DocumentDelegate: NSObject, UIDocumentPickerDelegate {
  let done: (URL?) -> Void
  init(_ done: @escaping (URL?) -> Void) { self.done = done }
  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { done(urls.first) }
  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { done(nil) }
}

private final class ScannerDelegate: NSObject, DataScannerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
  private var completion: ((String?) -> Void)?
  init(_ completion: @escaping (String?) -> Void) { self.completion = completion }

  func finish(_ value: String?) {
    completion?(value)
    completion = nil
  }

  func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
    for case let .barcode(code) in items {
      if let value = code.payloadStringValue { return finish(value) }
    }
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { finish(nil) }
}
