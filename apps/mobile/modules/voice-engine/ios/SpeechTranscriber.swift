import AVFoundation
import Speech

/// Transcribes one utterance at a time with Apple's on-device speech recogniser.
///
/// Every `begin` is answered by exactly one `onTranscript` call (empty text when nothing
/// was recognised), which is what the session state machine relies on. All methods must
/// be called on `queue`.
final class SpeechTranscriber {
  private let queue: DispatchQueue
  private let recognizer: SFSpeechRecognizer?
  private let onTranscript: (String) -> Void
  private let onError: (String, String) -> Void

  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  /// An utterance has begun and its transcript has not been delivered yet.
  private var active = false
  /// Audio for the utterance is complete; waiting for the recogniser's result.
  private(set) var isFinalizing = false
  private var generation = 0

  init(
    locale: String?,
    queue: DispatchQueue,
    onTranscript: @escaping (String) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    self.queue = queue
    self.onTranscript = onTranscript
    self.onError = onError
    recognizer = SFSpeechRecognizer(locale: locale.map(Locale.init(identifier:)) ?? Locale.current)
  }

  /// Starts a new utterance, seeded with audio captured just before speech was detected.
  func begin(preRoll: [AVAudioPCMBuffer]) {
    generation += 1
    let current = generation
    active = true
    isFinalizing = false

    // Never fall back to server recognition: audio must stay on the device.
    guard let recognizer, recognizer.isAvailable, recognizer.supportsOnDeviceRecognition else {
      onError("stt_unavailable", "On-device speech recognition is not available for this language on this phone.")
      request = nil
      return
    }

    let request = SFSpeechAudioBufferRecognitionRequest()
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = false
    preRoll.forEach { request.append($0) }
    self.request = request

    task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      guard let self else { return }
      self.queue.async {
        guard current == self.generation else { return }
        if let result, result.isFinal {
          self.deliver(result.bestTranscription.formattedString)
        } else if error != nil {
          // Includes "no speech detected"; either way the turn produced no text.
          self.deliver("")
        }
      }
    }
  }

  func append(_ buffer: AVAudioPCMBuffer) {
    guard active, !isFinalizing else { return }
    request?.append(buffer)
  }

  /// Marks the end of the utterance; the transcript follows via `onTranscript`.
  func finish() {
    guard active, !isFinalizing else { return }
    guard let request else {
      deliver("")
      return
    }
    isFinalizing = true
    request.endAudio()

    let current = generation
    queue.asyncAfter(deadline: .now() + 6) { [weak self] in
      guard let self, current == self.generation, self.isFinalizing else { return }
      self.task?.cancel()
      self.deliver("")
    }
  }

  func cancel() {
    generation += 1
    task?.cancel()
    task = nil
    request = nil
    active = false
    isFinalizing = false
  }

  private func deliver(_ text: String) {
    guard active else { return }
    active = false
    isFinalizing = false
    request = nil
    task = nil
    onTranscript(text)
  }
}
