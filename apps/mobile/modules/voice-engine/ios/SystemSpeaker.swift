import AVFoundation

/// Speaks with the system voice (`AVSpeechSynthesizer`), but plays the audio through our
/// own `AVAudioEngine` instead of letting the synthesizer play it. Sharing one engine with
/// the microphone is what lets voice processing cancel the assistant's voice out of the
/// mic signal, and it lets us cut playback instantly. All methods must be called on `queue`.
final class SystemSpeaker {
  private let engine: AVAudioEngine
  private let queue: DispatchQueue
  private let locale: String?
  private let onFinished: (Int) -> Void

  private let player = AVAudioPlayerNode()
  private let synthesizer = AVSpeechSynthesizer()
  private var playerFormat: AVAudioFormat?
  /// Best installed voice for `locale`, resolved when the session starts so a voice the
  /// user downloaded since the last session is picked up. Nil falls back to the system default.
  private var voice: AVSpeechSynthesisVoice?

  private var waiting: [(id: Int, text: String)] = []
  private var synthesizing = false
  /// Buffers scheduled but not yet played, per utterance.
  private var unplayed: [Int: Int] = [:]
  /// Utterances whose synthesis has completed.
  private var synthesized: Set<Int> = []
  /// Bumped on stop so callbacks from cancelled work are ignored.
  private var generation = 0

  var isSpeaking: Bool { synthesizing || !waiting.isEmpty || !unplayed.isEmpty }

  init(engine: AVAudioEngine, queue: DispatchQueue, locale: String?, onFinished: @escaping (Int) -> Void) {
    self.engine = engine
    self.queue = queue
    self.locale = locale
    self.onFinished = onFinished
  }

  /// The voice utterances will use, for reporting to the app. Set by `attach()`.
  private(set) var selectedVoice: VoiceSelection.Choice?

  /// Call before the engine starts.
  func attach() {
    selectedVoice = VoiceSelection.best(forLocale: locale)
    voice = selectedVoice?.voice
    engine.attach(player)
    connect(format: AVAudioFormat(standardFormatWithSampleRate: 22_050, channels: 1))
  }

  func speak(id: Int, text: String) {
    waiting.append((id, text))
    synthesizeNext()
  }

  /// Silences output immediately and drops everything queued.
  func stop() {
    generation += 1
    waiting.removeAll()
    unplayed.removeAll()
    synthesized.removeAll()
    synthesizing = false
    synthesizer.stopSpeaking(at: .immediate)
    player.stop()
  }

  private func connect(format: AVAudioFormat?) {
    engine.disconnectNodeOutput(player)
    engine.connect(player, to: engine.mainMixerNode, format: format)
    playerFormat = format
  }

  private func synthesizeNext() {
    guard !synthesizing, !waiting.isEmpty else { return }
    let (id, text) = waiting.removeFirst()
    let current = generation
    synthesizing = true
    unplayed[id] = 0

    let utterance = AVSpeechUtterance(string: text)
    // Without this the synthesizer uses the compact voice even when a Premium one is installed.
    utterance.voice = voice
    synthesizer.write(utterance) { [weak self] buffer in
      guard let self, let pcm = buffer as? AVAudioPCMBuffer else { return }
      self.queue.async { self.handle(pcm, id: id, generation: current) }
    }
  }

  private func handle(_ pcm: AVAudioPCMBuffer, id: Int, generation current: Int) {
    guard current == generation else { return }

    // A zero-length buffer marks the end of synthesis for this utterance.
    if pcm.frameLength == 0 {
      synthesized.insert(id)
      synthesizing = false
      finishIfPlayed(id)
      synthesizeNext()
      return
    }

    guard let playable = Self.floatBuffer(from: pcm), engine.isRunning else { return }
    if playerFormat != playable.format {
      connect(format: playable.format)
    }
    unplayed[id, default: 0] += 1
    player.scheduleBuffer(playable, completionCallbackType: .dataPlayedBack) { [weak self] _ in
      guard let self else { return }
      self.queue.async {
        guard current == self.generation, let left = self.unplayed[id] else { return }
        self.unplayed[id] = left - 1
        self.finishIfPlayed(id)
      }
    }
    if !player.isPlaying {
      player.play()
    }
  }

  /// Reports an utterance as heard only once all of its audio has actually played.
  private func finishIfPlayed(_ id: Int) {
    guard synthesized.contains(id), unplayed[id] == 0 else { return }
    synthesized.remove(id)
    unplayed[id] = nil
    onFinished(id)
  }

  /// System voices often produce 16-bit buffers; the player node wants deinterleaved float.
  private static func floatBuffer(from buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
    let source = buffer.format
    if source.commonFormat == .pcmFormatFloat32 && !source.isInterleaved {
      return buffer
    }
    guard
      let target = AVAudioFormat(standardFormatWithSampleRate: source.sampleRate, channels: source.channelCount),
      let converter = AVAudioConverter(from: source, to: target),
      let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: buffer.frameLength)
    else { return nil }
    do {
      try converter.convert(to: output, from: buffer)
      return output
    } catch {
      return nil
    }
  }
}
