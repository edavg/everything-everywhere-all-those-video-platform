import Foundation

@main struct MetadataTests {
  static func check(_ condition: @autoclosure () -> Bool, _ message: String) {
    precondition(condition(), message)
  }
  static func rejects(_ message: String, _ operation: () throws -> Void) {
    do { try operation(); fatalError(message) } catch { }
  }
  static func webp(_ parts: [(String, Data)]) -> Data {
    var body = Data("WEBP".utf8)
    for (tag, payload) in parts {
      body.append(Data(tag.utf8))
      withUnsafeBytes(of: UInt32(payload.count).littleEndian) { body.append(contentsOf: $0) }
      body.append(payload)
      if payload.count % 2 != 0 { body.append(0) }
    }
    var result = Data("RIFF".utf8)
    withUnsafeBytes(of: UInt32(body.count).littleEndian) { result.append(contentsOf: $0) }
    result.append(body)
    return result
  }
  static func main() throws {
    let keycap = try WhatsAppFormat.normalizedMetadata(["emojis": ["1️⃣"]])
    check(keycap["emojis"] as? [String] == ["1️⃣"], "Admite emojis de teclas numéricas")
    for emoji in ["🔊", "😂", "🤣", "😍", "❤️", "😎", "😭", "😡", "👋", "🎉", "🔥", "👏", "#️⃣", "👩‍❤️‍👩"] {
      _ = try WhatsAppFormat.normalizedMetadata(["emojis": [emoji]])
    }
    let soundHash = WhatsAppFormat.sha256Base64(Data("same audio".utf8))
    let first = try WhatsAppFormat.normalizedMetadata([
      "packName": " Reacciones ", "publisher": " Eduardo ",
      "emojis": ["👨‍👩‍👧‍👦", "🇵🇾", "👍🏽", "👍🏽"], "publisherWebsite": "https://example.com",
      "publisherEmail": "autor@example.com", "accessibilityText": "Una familia que se ríe",
    ])
    check(first["packName"] as? String == "Reacciones", "Recorta espacios")
    check((first["emojis"] as? [String])?.count == 3, "Deduplica sin romper emojis")
    check(first["packId"] as? String == WhatsAppFormat.packId(packName: "Reacciones", publisher: "Eduardo"), "ID de paquete estable")
    let json = try WhatsAppFormat.metadata(first, soundSha256: soundHash, existing: ["custom-unknown": "preservar"])
    let original = webp([
      ("VP8X", Data([0x0a, 0, 0, 0, 0xff, 1, 0, 0xff, 1, 0])),
      ("ANIM", Data([0, 0, 0, 0, 0, 0])), ("ANMF", Data([1, 2, 3, 4, 5])),
      ("EXIF", WhatsAppFormat.exif(json: json)), ("XMP ", Data("preserve xmp".utf8)),
    ])
    let meta = try WhatsAppFormat.embeddedMetadata(original)
    check(meta["sticker-pack-id"] as? String == first["packId"] as? String, "Lee EXIF big endian")
    check((meta["audio-stickers"] as? [String: Any])?["publisherEmail"] as? String == "autor@example.com", "Datos adicionales portables")
    var second = first
    second["publisher"] = "Nuevo autor"
    second["emojis"] = ["😂"]
    second["publisherEmail"] = ""
    let updated = try WhatsAppFormat.replacingMetadata(original, json: WhatsAppFormat.metadata(second, soundSha256: soundHash, existing: meta))
    let updatedMeta = try WhatsAppFormat.embeddedMetadata(updated)
    check(updatedMeta["sticker-pack-publisher"] as? String == "Nuevo autor", "Actualiza autor")
    check(updatedMeta["custom-unknown"] as? String == "preservar", "Conserva campos desconocidos")
    check(updatedMeta["sound-sha256"] as? String == soundHash, "Conserva vínculo con audio")
    check((updatedMeta["audio-stickers"] as? [String: Any])?["publisherEmail"] == nil, "Permite borrar opcionales")
    let before = try WhatsAppFormat.chunks(original).filter { $0.0 != "EXIF" }
    let after = try WhatsAppFormat.chunks(updated).filter { $0.0 != "EXIF" }
    check(before.count == after.count, "Conserva todos los chunks")
    for (a, b) in zip(before, after) { check(a.0 == b.0 && a.1 == b.1, "No cambia imagen, animación ni XMP") }
    let again = try WhatsAppFormat.replacingMetadata(updated, json: WhatsAppFormat.metadata(second, soundSha256: soundHash, existing: updatedMeta))
    check(again == updated, "Edición idempotente")
    let exifCount = try WhatsAppFormat.chunks(again).filter { $0.0 == "EXIF" }.count
    check(exifCount == 1, "Sin EXIF duplicado")
    let blank = try WhatsAppFormat.normalizedMetadata(["emojis": []], fallbackPackId: "stable-unnamed")
    check(blank["packId"] as? String == "stable-unnamed", "No cambia ID de stickers sin nombre al editar")
    let cleared = try WhatsAppFormat.embeddedMetadata(WhatsAppFormat.replacingMetadata(updated, json: WhatsAppFormat.metadata(blank, soundSha256: soundHash, existing: updatedMeta)))
    check(cleared["sticker-pack-name"] == nil && cleared["sticker-pack-publisher"] == nil && cleared["audio-stickers"] == nil, "Limpia todos los datos propios")
    check(cleared["sound-sha256"] as? String == soundHash, "Limpiar no borra el hash requerido")
    // El mismo tag en TIFF little endian, incluida la firma Exif opcional.
    var le = Data([69, 120, 105, 102, 0, 0, 0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x41, 0x57, 7, 0])
    withUnsafeBytes(of: UInt32(json.count).littleEndian) { le.append(contentsOf: $0) }
    le.append(contentsOf: [26, 0, 0, 0, 0, 0, 0, 0]); le.append(json)
    let little = try WhatsAppFormat.embeddedMetadata(webp([("EXIF", le)]))
    check(little["sticker-pack-id"] as? String == first["packId"] as? String, "Lee little endian y prefijo Exif")
    let legacy = WhatsAppFormat.values(from: meta, fallback: ["createdAt": 123])
    check(legacy["publisher"] as? String == "Eduardo" && legacy["createdAt"] as? Int == 123, "Migra stickers anteriores desde EXIF")
    rejects("No acepta RIFF truncado") { _ = try WhatsAppFormat.embeddedMetadata(original.dropLast()) }
    rejects("No acepta tamaños EXIF fuera de rango") { _ = try WhatsAppFormat.embeddedMetadata(webp([("EXIF", Data([77, 77, 0, 42, 0, 0, 0, 8, 0, 1]))])) }
    rejects("No acepta URL ejecutable") { _ = try WhatsAppFormat.normalizedMetadata(["publisherWebsite": "javascript:alert(1)"]) }
    rejects("No acepta correo inválido") { _ = try WhatsAppFormat.normalizedMetadata(["publisherEmail": "bad@"] ) }
    rejects("No acepta más de 3 etiquetas") { _ = try WhatsAppFormat.normalizedMetadata(["emojis": ["😂", "🔊", "🔥", "👏"]]) }
    rejects("No acepta texto como emoji") { _ = try WhatsAppFormat.normalizedMetadata(["emojis": ["hola"]]) }
    rejects("No acepta más de 1 MB") { _ = try WhatsAppFormat.replacingMetadata(original, json: Data(repeating: 65, count: 1_000_000)) }
    print("Metadata native tests passed: binary round-trip, lossless update, migration, validation, bounds and size limit")
  }
}
