import AVFoundation

/// Decides when the user starts and stops speaking, from audio level alone.
///
/// Placeholder detector (energy above an adaptive noise floor), mirroring the Android
/// implementation. A model-based VAD such as Silero can replace the `isSpeech` decision
/// without touching the timing logic.
final class Endpointer {
  enum Event { case none, speechStart, speechEnd }

  private let onsetMs = 250.0
  /// Longer onset while the assistant is talking, so residual echo does not barge in.
  private let bargeInOnsetMs = 350.0
  private let hangoverMs = 700.0
  private let maxUtteranceMs = 30_000.0

  private(set) var inSpeech = false
  private var noiseFloorDb = -60.0
  private var speechRunMs = 0.0
  private var silenceRunMs = 0.0
  private var utteranceMs = 0.0

  func reset() {
    inSpeech = false
    speechRunMs = 0
    silenceRunMs = 0
    utteranceMs = 0
  }

  func process(levelDb: Double, durationMs: Double, assistantSpeaking: Bool) -> Event {
    let margin = assistantSpeaking ? 18.0 : 12.0
    let isSpeech = levelDb > noiseFloorDb + margin && levelDb > -50

    // Follow the noise floor down quickly and up slowly; barely move it during speech.
    let rate: Double
    if levelDb < noiseFloorDb {
      rate = 0.2
    } else if isSpeech || inSpeech {
      rate = 0.002
    } else {
      rate = 0.02
    }
    noiseFloorDb = min(-35, max(-80, noiseFloorDb + (levelDb - noiseFloorDb) * rate))

    if !inSpeech {
      speechRunMs = isSpeech ? speechRunMs + durationMs : max(0, speechRunMs - durationMs)
      if speechRunMs >= (assistantSpeaking ? bargeInOnsetMs : onsetMs) {
        inSpeech = true
        silenceRunMs = 0
        utteranceMs = speechRunMs
        return .speechStart
      }
      return .none
    }

    utteranceMs += durationMs
    silenceRunMs = isSpeech ? 0 : silenceRunMs + durationMs
    if silenceRunMs >= hangoverMs || utteranceMs >= maxUtteranceMs {
      reset()
      return .speechEnd
    }
    return .none
  }

  /// RMS level of the first channel in dBFS (0 = full scale).
  static func levelDb(_ buffer: AVAudioPCMBuffer) -> Double {
    let count = Int(buffer.frameLength)
    guard count > 0 else { return -100 }
    var sum = 0.0
    if let channels = buffer.floatChannelData {
      let samples = channels[0]
      for i in 0..<count {
        let s = Double(samples[i])
        sum += s * s
      }
    } else if let channels = buffer.int16ChannelData {
      let samples = channels[0]
      for i in 0..<count {
        let s = Double(samples[i]) / 32768.0
        sum += s * s
      }
    } else {
      return -100
    }
    let rms = (sum / Double(count)).squareRoot()
    return rms <= 0.00001 ? -100 : 20 * log10(rms)
  }
}
