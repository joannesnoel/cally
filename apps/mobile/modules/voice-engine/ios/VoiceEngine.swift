import AVFoundation

/// Owns the whole audio path for a hands-free session: echo-cancelled capture, speech
/// detection, transcription and speech output. See docs/architecture.md.
///
/// Not handled yet: audio session interruptions (phone calls), route changes, and
/// engine configuration changes.
final class VoiceEngine {
  typealias Emit = (_ event: String, _ body: [String: Any]) -> Void

  private let queue = DispatchQueue(label: "net.creativelogik.apps.cally.voice-engine")
  private let emit: Emit
  private let audio = AVAudioEngine()
  private let endpointer = Endpointer()
  private let transcriber: SpeechTranscriber
  private let speaker: SystemSpeaker

  private var running = false
  /// Audio kept from before speech onset, so the first syllable is not lost.
  private var preRoll: [AVAudioPCMBuffer] = []
  private var preRollMs = 0.0
  private let preRollLimitMs = 600.0

  init(locale: String?, emit: @escaping Emit) {
    self.emit = emit
    transcriber = SpeechTranscriber(
      locale: locale,
      queue: queue,
      onTranscript: { text in emit("onTranscript", ["text": text]) },
      onError: { code, message in emit("onError", ["code": code, "message": message]) }
    )
    speaker = SystemSpeaker(engine: audio, queue: queue, locale: locale) { id in
      emit("onUtteranceFinished", ["id": id])
    }
  }

  func start() {
    queue.async { self.startOnQueue() }
  }

  func stop() {
    queue.async {
      guard self.running else { return }
      self.running = false
      self.speaker.stop()
      self.transcriber.cancel()
      self.audio.inputNode.removeTap(onBus: 0)
      self.audio.stop()
      self.preRoll.removeAll()
      self.preRollMs = 0
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }

  func speak(id: Int, text: String) {
    queue.async {
      guard self.running else { return }
      self.speaker.speak(id: id, text: text)
    }
  }

  func stopSpeaking() {
    queue.async { self.speaker.stop() }
  }

  private func startOnQueue() {
    guard !running else { return }
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth])
      try session.setActive(true)

      // Voice processing = echo cancellation + noise suppression, using this engine's own
      // output as the reference signal. Must be enabled before the engine starts.
      let input = audio.inputNode
      try input.setVoiceProcessingEnabled(true)
      speaker.attach()
      if let choice = speaker.selectedVoice {
        emit("onVoiceSelected", choice.description)
      }

      input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0)) { [weak self] buffer, _ in
        // Tap buffers are reused by the system; copy before leaving the callback.
        guard let self, let copy = buffer.copy() as? AVAudioPCMBuffer else { return }
        self.queue.async { self.process(copy) }
      }

      audio.prepare()
      try audio.start()
      running = true
    } catch {
      audio.inputNode.removeTap(onBus: 0)
      emit("onError", ["code": "audio_start_failed", "message": error.localizedDescription])
    }
  }

  private func process(_ buffer: AVAudioPCMBuffer) {
    guard running else { return }
    let durationMs = Double(buffer.frameLength) / buffer.format.sampleRate * 1000

    if transcriber.isFinalizing {
      // Known limitation: speech that resumes while the previous utterance is still
      // being recognised is not captured as a new turn.
      endpointer.reset()
    } else {
      let level = Endpointer.levelDb(buffer)
      switch endpointer.process(levelDb: level, durationMs: durationMs, assistantSpeaking: speaker.isSpeaking) {
      case .speechStart:
        // Cut the assistant off here rather than waiting for JS to ask: it saves a
        // bridge round trip on the most latency-sensitive path (barge-in).
        speaker.stop()
        emit("onSpeechStart", [:])
        transcriber.begin(preRoll: preRoll)
        transcriber.append(buffer)
      case .speechEnd:
        transcriber.append(buffer)
        transcriber.finish()
      case .none:
        if endpointer.inSpeech {
          transcriber.append(buffer)
        }
      }
    }

    preRoll.append(buffer)
    preRollMs += durationMs
    while preRollMs > preRollLimitMs, let first = preRoll.first {
      preRollMs -= Double(first.frameLength) / first.format.sampleRate * 1000
      preRoll.removeFirst()
    }
  }
}
