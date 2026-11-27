import CryptoKit
import Foundation

/// Formato de un sticker con sonido de WhatsApp (ver docs/arquitectura.md).
enum WhatsAppFormat {
  /// El servidor de WhatsApp rechaza stickers más grandes (HTTP 413).
  static let maxStickerBytes = 1_000_000
  /// WhatsApp Web no reproduce audios más grandes.
  static let maxAudioBytes = 1_000_000
  static let side = 512

  static func sha256Base64(_ data: Data) -> String {
    Data(SHA256.hash(data: data)).base64EncodedString()
  }

  /// Los stickers del mismo paquete y autor comparten id para agruparse en WhatsApp.
  static func packId(packName: String, publisher: String) -> String {
    if packName.isEmpty && publisher.isEmpty { return UUID().uuidString.lowercased() }
    let digest = Array(SHA256.hash(data: Data("audio-stickers|\(packName)|\(publisher)".utf8)).prefix(16))
    let hex = digest.map { String(format: "%02x", $0) }.joined()
    let i = hex.startIndex
    func cut(_ a: Int, _ b: Int) -> Substring { hex[hex.index(i, offsetBy: a)..<hex.index(i, offsetBy: b)] }
    return "\(cut(0, 8))-\(cut(8, 12))-\(cut(12, 16))-\(cut(16, 20))-\(cut(20, 32))"
  }

  static let metadataKeys = ["packId", "packName", "publisher", "accessibilityText", "publisherEmail", "publisherWebsite", "privacyPolicyWebsite", "licenseAgreementWebsite"]

  /// Se valida también en nativo: no se truncan silenciosamente los datos escritos.
  static func normalizedMetadata(_ input: [String: Any], fallbackPackId: String? = nil) throws -> [String: Any] {
    var out: [String: Any] = [:]
    for key in metadataKeys {
      let value = (input[key] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      let limit = key.hasSuffix("Website") ? 2048 : key == "publisherEmail" ? 254 : key == "accessibilityText" ? 250 : 128
      guard value.utf16.count <= limit else { throw StickerError("El campo \(key) supera el largo permitido") }
      if key.hasSuffix("Website"), !value.isEmpty {
        guard let url = URLComponents(string: value), ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
              let host = url.host, !host.isEmpty, !value.contains(where: { $0.isWhitespace }) else { throw StickerError("El enlace debe comenzar con https:// o http://") }
      }
      out[key] = value
    }
    let email = out["publisherEmail"] as? String ?? ""
    if !email.isEmpty, email.range(of: #"^[^\s@]+@[^\s@]+\.[^\s@]+$"#, options: .regularExpression) == nil { throw StickerError("Revisá el correo del autor") }
    var emojis: [String] = []
    for emoji in input["emojis"] as? [String] ?? ["🔊"] {
      let value = emoji.trimmingCharacters(in: .whitespacesAndNewlines)
      if value.isEmpty || emojis.contains(value) { continue }
      guard value.utf16.count <= 32, value.unicodeScalars.contains(where: { ($0.properties.isEmoji && $0.value > 127) || $0.value == 0x20e3 }),
            !value.unicodeScalars.contains(where: { [.uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter].contains($0.properties.generalCategory) }),
            !value.contains(where: { $0.isWhitespace }) else { throw StickerError("Usá emojis como etiquetas, separados por espacios") }
      emojis.append(value)
    }
    guard emojis.count <= 3 else { throw StickerError("Elegí hasta 3 emojis") }
    out["emojis"] = emojis
    if (out["packId"] as? String ?? "").isEmpty {
      out["packId"] = fallbackPackId ?? packId(packName: out["packName"] as? String ?? "", publisher: out["publisher"] as? String ?? "")
    }
    return out
  }

  /// Campos conocidos de WhatsApp y datos propios bajo un espacio de nombres.
  static func metadata(_ values: [String: Any], soundSha256: String, existing: [String: Any] = [:]) throws -> Data {
    var meta = existing
    meta["sticker-pack-id"] = values["packId"]
    meta["emojis"] = values["emojis"] ?? ["🔊"]
    meta["sound-sha256"] = soundSha256
    for (key, tag) in [("packName", "sticker-pack-name"), ("publisher", "sticker-pack-publisher")] {
      let value = values[key] as? String ?? ""
      meta[tag] = value.isEmpty ? nil : value
    }
    var extra = meta["audio-stickers"] as? [String: Any] ?? [:]
    for key in metadataKeys where !["packId", "packName", "publisher"].contains(key) {
      let value = values[key] as? String ?? ""
      extra[key] = value.isEmpty ? nil : value
    }
    meta["audio-stickers"] = extra.isEmpty ? nil : extra
    return try JSONSerialization.data(withJSONObject: meta, options: [.sortedKeys, .withoutEscapingSlashes])
  }

  /// Lee los chunks sin tocar los cuadros comprimidos. Rechaza tamaños truncados.
  static func chunks(_ webp: Data) throws -> [(String, Data)] {
    let bytes = [UInt8](webp)
    func u32(_ i: Int) -> Int { Int(bytes[i]) | Int(bytes[i + 1]) << 8 | Int(bytes[i + 2]) << 16 | Int(bytes[i + 3]) << 24 }
    guard bytes.count >= 12, String(bytes: bytes[0..<4], encoding: .ascii) == "RIFF",
          String(bytes: bytes[8..<12], encoding: .ascii) == "WEBP", u32(4) == bytes.count - 8 else { throw StickerError("WebP inválido") }
    var result: [(String, Data)] = []
    var i = 12
    while i < bytes.count {
      guard i + 8 <= bytes.count else { throw StickerError("WebP truncado") }
      let size = u32(i + 4)
      let end = i + 8 + size
      guard end + (size & 1) <= bytes.count else { throw StickerError("WebP truncado") }
      result.append((String(bytes: bytes[i..<i + 4], encoding: .ascii) ?? "", Data(bytes[i + 8..<end])))
      i = end + (size & 1)
    }
    return result
  }

  static func embeddedMetadata(_ webp: Data) throws -> [String: Any] {
    guard let raw = try chunks(webp).first(where: { $0.0 == "EXIF" })?.1 else { return [:] }
    let bytes = [UInt8](raw.starts(with: Data([69, 120, 105, 102, 0, 0])) ? raw.dropFirst(6) : raw)
    guard bytes.count >= 8 else { throw StickerError("EXIF inválido") }
    let little = bytes[0] == 0x49 && bytes[1] == 0x49
    guard little || (bytes[0] == 0x4d && bytes[1] == 0x4d) else { throw StickerError("EXIF inválido") }
    func number(_ i: Int, _ n: Int) throws -> Int {
      guard i >= 0, i <= bytes.count - n else { throw StickerError("EXIF truncado") }
      return (0..<n).reduce(0) { $0 | Int(bytes[i + $1]) << ((little ? $1 : n - 1 - $1) * 8) }
    }
    guard try number(2, 2) == 42 else { throw StickerError("EXIF inválido") }
    let ifd = try number(4, 4)
    let count = try number(ifd, 2)
    guard ifd <= bytes.count - 2, count <= (bytes.count - ifd - 2) / 12 else { throw StickerError("EXIF truncado") }
    for n in 0..<count {
      let entry = ifd + 2 + n * 12
      if try number(entry, 2) != 0x5741 { continue }
      let size = try number(entry + 4, 4)
      let offset = size <= 4 ? entry + 8 : try number(entry + 8, 4)
      guard offset <= bytes.count, size <= bytes.count - offset else { throw StickerError("EXIF truncado") }
      guard let json = try JSONSerialization.jsonObject(with: Data(bytes[offset..<offset + size])) as? [String: Any] else { throw StickerError("Metadatos inválidos") }
      return json
    }
    return [:]
  }

  static func replacingMetadata(_ webp: Data, json: Data) throws -> Data {
    var parts = try chunks(webp).filter { $0.0 != "EXIF" }
    guard let index = parts.firstIndex(where: { $0.0 == "VP8X" }), parts[index].1.count == 10 else { throw StickerError("Falta la cabecera WebP extendida") }
    parts[index].1[0] |= 0x08
    let insert = parts.firstIndex(where: { $0.0 == "XMP " }) ?? parts.count
    parts.insert(("EXIF", exif(json: json)), at: insert)
    var body = Data("WEBP".utf8)
    for (tag, payload) in parts {
      body.append(Data(tag.utf8))
      withUnsafeBytes(of: UInt32(payload.count).littleEndian) { body.append(contentsOf: $0) }
      body.append(payload)
      if payload.count % 2 != 0 { body.append(0) }
    }
    var out = Data("RIFF".utf8)
    withUnsafeBytes(of: UInt32(body.count).littleEndian) { out.append(contentsOf: $0) }
    out.append(body)
    guard out.count <= maxStickerBytes else { throw StickerError("Los metadatos hacen que el sticker supere 1 MB. Acortá los datos.") }
    return out
  }

  static func values(from meta: [String: Any], fallback: [String: Any]) -> [String: Any] {
    var result = fallback
    let extra = meta["audio-stickers"] as? [String: Any] ?? [:]
    for key in metadataKeys { result[key] = extra[key] ?? result[key] ?? "" }
    for (key, tag) in [("packId", "sticker-pack-id"), ("packName", "sticker-pack-name"), ("publisher", "sticker-pack-publisher")] {
      result[key] = meta[tag] ?? result[key] ?? ""
    }
    result["emojis"] = meta["emojis"] ?? result["emojis"] ?? ["🔊"]
    return result
  }

  /// Bloque TIFF big-endian con un único tag 0x5741 ("WA", tipo UNDEFINED) que apunta al JSON.
  static func exif(json: Data) -> Data {
    var out = Data()
    func u16(_ v: UInt16) { out.append(contentsOf: [UInt8(v >> 8), UInt8(v & 0xff)]) }
    func u32(_ v: UInt32) { out.append(contentsOf: [UInt8(v >> 24), UInt8((v >> 16) & 0xff), UInt8((v >> 8) & 0xff), UInt8(v & 0xff)]) }
    out.append(contentsOf: [0x4d, 0x4d, 0x00, 0x2a]) // "MM", 42
    u32(8) // primer IFD
    u16(1) // una entrada
    u16(0x5741)
    u16(7) // UNDEFINED
    u32(UInt32(json.count))
    u32(26) // los datos van justo después del IFD
    u32(0) // no hay más IFD
    out.append(json)
    return out
  }

  /// WAV PCM 16 bits para escuchar el sonido dentro de la app (Ogg/Opus no se reproduce en todas partes).
  static func wav(_ pcm: [Float], sampleRate: Int) -> Data {
    var out = Data()
    func u32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { out.append(contentsOf: $0) } }
    func u16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { out.append(contentsOf: $0) } }
    let dataBytes = UInt32(pcm.count * 2)
    out.append(contentsOf: Array("RIFF".utf8)); u32(36 + dataBytes)
    out.append(contentsOf: Array("WAVEfmt ".utf8)); u32(16); u16(1); u16(1)
    u32(UInt32(sampleRate)); u32(UInt32(sampleRate * 2)); u16(2); u16(16)
    out.append(contentsOf: Array("data".utf8)); u32(dataBytes)
    out.reserveCapacity(out.count + pcm.count * 2)
    for s in pcm {
      let v = Int16(max(-1, min(1, s)) * Float(Int16.max))
      u16(UInt16(bitPattern: v))
    }
    return out
  }
}

/// Ogg (RFC 3533) con Opus (RFC 7845), mono.
enum OggOpus {
  private static let crcTable: [UInt32] = (0..<256).map { i in
    var r = UInt32(i) << 24
    for _ in 0..<8 { r = (r & 0x8000_0000) != 0 ? (r << 1) ^ 0x04c1_1db7 : r << 1 }
    return r
  }

  static func crc(_ bytes: Data) -> UInt32 {
    var c: UInt32 = 0
    for b in bytes { c = (c << 8) ^ crcTable[Int(((c >> 24) ^ UInt32(b)) & 0xff)] }
    return c
  }

  private static func page(type: UInt8, granule: UInt64, serial: UInt32, sequence: UInt32, packets: [Data]) -> Data {
    var lacing: [UInt8] = []
    for p in packets {
      var n = p.count
      while n >= 255 { lacing.append(255); n -= 255 }
      lacing.append(UInt8(n))
    }
    precondition(lacing.count <= 255, "Ogg: demasiados segmentos en una página")
    var out = Data("OggS".utf8)
    out.append(0)
    out.append(type)
    withUnsafeBytes(of: granule.littleEndian) { out.append(contentsOf: $0) }
    withUnsafeBytes(of: serial.littleEndian) { out.append(contentsOf: $0) }
    withUnsafeBytes(of: sequence.littleEndian) { out.append(contentsOf: $0) }
    out.append(contentsOf: [0, 0, 0, 0]) // CRC, se completa abajo
    out.append(UInt8(lacing.count))
    out.append(contentsOf: lacing)
    for p in packets { out.append(p) }
    let c = crc(out)
    out.replaceSubrange(22..<26, with: withUnsafeBytes(of: c.littleEndian) { Data($0) })
    return out
  }

  /// `packets`: paquetes Opus de 20 ms (960 muestras a 48 kHz).
  static func build(packets: [Data], preSkip: Int, totalSamples: Int, sampleRate: Int = 48_000) -> Data {
    let serial = UInt32.random(in: 1...UInt32.max)
    var head = Data("OpusHead".utf8)
    head.append(1) // versión
    head.append(1) // canales
    withUnsafeBytes(of: UInt16(preSkip).littleEndian) { head.append(contentsOf: $0) }
    withUnsafeBytes(of: UInt32(sampleRate).littleEndian) { head.append(contentsOf: $0) }
    head.append(contentsOf: [0, 0, 0]) // ganancia 0, mapeo 0
    let vendor = Data("audio-stickers".utf8)
    var tags = Data("OpusTags".utf8)
    withUnsafeBytes(of: UInt32(vendor.count).littleEndian) { tags.append(contentsOf: $0) }
    tags.append(vendor)
    tags.append(contentsOf: [0, 0, 0, 0]) // sin comentarios

    var out = page(type: 0x02, granule: 0, serial: serial, sequence: 0, packets: [head])
    out.append(page(type: 0, granule: 0, serial: serial, sequence: 1, packets: [tags]))
    let finalGranule = UInt64(preSkip + totalSamples)
    var sequence: UInt32 = 2
    var index = 0
    while index < packets.count {
      // ~1 s por página, sin pasar de 255 segmentos.
      var group: [Data] = []
      var segments = 0
      while index < packets.count, group.count < 50 {
        let s = packets[index].count / 255 + 1
        if segments + s > 255 { break }
        group.append(packets[index]); segments += s; index += 1
      }
      let last = index >= packets.count
      let granule = last ? finalGranule : min(finalGranule, UInt64(preSkip + index * 960))
      out.append(page(type: last ? 0x04 : 0, granule: granule, serial: serial, sequence: sequence, packets: group))
      sequence += 1
    }
    return out
  }
}

/// Sobre cifrado que viaja por el relay hasta la extensión. El relay solo ve bytes opacos.
///
///     "STK1" | nonce (12) | AES-256-GCM( u32be largoCabecera | cabecera JSON | webp | ogg ) | tag (16)
///
/// "STK1" va como dato autenticado. La clave (32 bytes) viaja solo en el QR.
enum Envelope {
  static let magic = Data("STK1".utf8)

  static func seal(webp: Data, ogg: Data, header: [String: Any], key: Data) throws -> Data {
    var h = header
    h["v"] = 1
    h["webpBytes"] = webp.count
    h["oggBytes"] = ogg.count
    let json = try JSONSerialization.data(withJSONObject: h, options: [.sortedKeys])
    var plain = Data()
    withUnsafeBytes(of: UInt32(json.count).bigEndian) { plain.append(contentsOf: $0) }
    plain.append(json)
    plain.append(webp)
    plain.append(ogg)
    let box = try AES.GCM.seal(plain, using: SymmetricKey(data: key), authenticating: magic)
    guard let combined = box.combined else { throw StickerError("No se pudo cifrar el sticker") }
    return magic + combined
  }
}

struct StickerError: LocalizedError {
  let message: String
  init(_ message: String) { self.message = message }
  var errorDescription: String? { message }
}
