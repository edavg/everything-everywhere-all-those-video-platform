import AVFoundation

/// Audio del sticker: tramo de un video o de una grabación → PCM mono 48 kHz → Opus 32 kbps en Ogg.
enum AudioEncoder {
  static let sampleRate = 48_000
  /// Opus usa cuadros de 20 ms.
  static let frameSamples = 960

  struct Result {
    let ogg: Data
    let pcm: [Float]
    var durationMs: Int { pcm.count * 1000 / sampleRate }
  }

  static func encode(url: URL, startMs: Int, durationMs: Int) async throws -> Result {
    var pcm = try await readPCM(url: url, startMs: startMs, durationMs: durationMs)
    guard pcm.count >= frameSamples else { throw StickerError("El tramo no tiene sonido") }
    fadeEdges(&pcm)
    var bitrate = 32_000
    while true {
      let (packets, preSkip) = try encodeOpus(pcm, bitrate: bitrate)
      let ogg = OggOpus.build(packets: packets, preSkip: preSkip, totalSamples: pcm.count)
      if ogg.count <= WhatsAppFormat.maxAudioBytes || bitrate <= 12_000 { return Result(ogg: ogg, pcm: pcm) }
      bitrate /= 2
    }
  }

  static func readPCM(url: URL, startMs: Int, durationMs: Int) async throws -> [Float] {
    let asset = AVURLAsset(url: url)
    let tracks = try await asset.loadTracks(withMediaType: .audio)
    guard !tracks.isEmpty else { throw StickerError("El archivo no tiene audio") }
    let reader = try AVAssetReader(asset: asset)
    reader.timeRange = CMTimeRange(
      start: CMTime(value: CMTimeValue(startMs), timescale: 1000),
      duration: CMTime(value: CMTimeValue(durationMs), timescale: 1000))
    // El lector mezcla las pistas, baja a mono y convierte a 48 kHz.
    let output = AVAssetReaderAudioMixOutput(audioTracks: tracks, audioSettings: [
      AVFormatIDKey: kAudioFormatLinearPCM,
      AVSampleRateKey: sampleRate,
      AVNumberOfChannelsKey: 1,
      AVLinearPCMBitDepthKey: 32,
      AVLinearPCMIsFloatKey: true,
      AVLinearPCMIsNonInterleaved: false,
      AVLinearPCMIsBigEndianKey: false,
    ])
    reader.add(output)
    guard reader.startReading() else { throw reader.error ?? StickerError("No se pudo leer el audio") }
    var pcm: [Float] = []
    pcm.reserveCapacity(sampleRate * max(1, durationMs / 1000 + 1))
    while let sample = output.copyNextSampleBuffer() {
      guard let block = CMSampleBufferGetDataBuffer(sample) else { continue }
      let length = CMBlockBufferGetDataLength(block)
      var chunk = [Float](repeating: 0, count: length / 4)
      chunk.withUnsafeMutableBytes { raw in
        _ = CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: raw.baseAddress!)
      }
      pcm.append(contentsOf: chunk)
    }
    if reader.status == .failed { throw reader.error ?? StickerError("No se pudo leer el audio") }
    let maxSamples = durationMs * sampleRate / 1000
    if pcm.count > maxSamples { pcm.removeLast(pcm.count - maxSamples) }
    return pcm
  }

  /// Fundido de 8 ms en los bordes para que el corte no haga "clic".
  static func fadeEdges(_ pcm: inout [Float]) {
    let n = min(sampleRate * 8 / 1000, pcm.count / 2)
    guard n > 0 else { return }
    for i in 0..<n {
      let g = Float(i) / Float(n)
      pcm[i] *= g
      pcm[pcm.count - 1 - i] *= g
    }
  }

  static func encodeOpus(_ pcm: [Float], bitrate: Int) throws -> (packets: [Data], preSkip: Int) {
    let inFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(sampleRate), channels: 1, interleaved: false)!
    var desc = AudioStreamBasicDescription(
      mSampleRate: Double(sampleRate), mFormatID: kAudioFormatOpus, mFormatFlags: 0, mBytesPerPacket: 0,
      mFramesPerPacket: UInt32(frameSamples), mBytesPerFrame: 0, mChannelsPerFrame: 1, mBitsPerChannel: 0, mReserved: 0)
    guard let outFormat = AVAudioFormat(streamDescription: &desc),
          let converter = AVAudioConverter(from: inFormat, to: outFormat)
    else { throw StickerError("Este dispositivo no codifica Opus") }
    converter.bitRate = bitrate

    let input = AVAudioPCMBuffer(pcmFormat: inFormat, frameCapacity: AVAudioFrameCount(pcm.count))!
    input.frameLength = AVAudioFrameCount(pcm.count)
    pcm.withUnsafeBufferPointer { input.floatChannelData![0].update(from: $0.baseAddress!, count: pcm.count) }

    var fed = false
    var packets: [Data] = []
    let maxPacket = max(converter.maximumOutputPacketSize, 1500)
    while true {
      let out = AVAudioCompressedBuffer(format: outFormat, packetCapacity: 64, maximumPacketSize: maxPacket)
      var error: NSError?
      let status = converter.convert(to: out, error: &error) { _, inputStatus in
        if fed { inputStatus.pointee = .endOfStream; return nil }
        fed = true
        inputStatus.pointee = .haveData
        return input
      }
      if status == .error { throw error ?? StickerError("Falló la codificación Opus") }
      if let descs = out.packetDescriptions {
        for i in 0..<Int(out.packetCount) {
          let d = descs[i]
          packets.append(Data(bytes: out.data.advanced(by: Int(d.mStartOffset)), count: Int(d.mDataByteSize)))
        }
      }
      if status == .endOfStream || (status == .inputRanDry && out.packetCount == 0) { break }
    }
    guard !packets.isEmpty else { throw StickerError("Falló la codificación Opus") }
    // Retardo del codificador (3,5 ms + 2,5 ms de lookahead de libopus = 312 muestras a 48 kHz).
    let lead = Int(converter.primeInfo.leadingFrames)
    return (packets, lead > 0 ? lead : 312)
  }
}
