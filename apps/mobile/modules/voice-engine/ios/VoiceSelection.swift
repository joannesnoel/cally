import AVFoundation

/// Chooses which installed system voice the assistant speaks with.
///
/// iOS ships only the compact ("default" quality) voice for each language. The user can
/// download Enhanced and Premium voices in Settings › Accessibility › Spoken Content › Voices,
/// but an app cannot start that download, and the synthesizer keeps using the compact voice
/// unless the utterance names a better one. So: look at what is installed for the session's
/// language and prefer the highest quality, using the exact region as a tie-breaker.
enum VoiceSelection {
  struct Choice {
    let voice: AVSpeechSynthesisVoice
    /// "premium", "enhanced" or "default", matching Apple's quality tiers.
    var quality: String { VoiceSelection.label(for: voice.quality) }

    var description: [String: Any] {
      ["identifier": voice.identifier, "name": voice.name, "language": voice.language, "quality": quality]
    }
  }

  /// `locale` is a BCP 47 tag; nil means the device language. Nil result means iOS has no
  /// voice at all for that language, in which case the synthesizer's own default is used.
  static func best(forLocale locale: String?) -> Choice? {
    let wanted = (locale ?? AVSpeechSynthesisVoice.currentLanguageCode()).replacingOccurrences(of: "_", with: "-")
    let language = wanted.split(separator: "-").first.map(String.init) ?? wanted

    let candidates = AVSpeechSynthesisVoice.speechVoices().filter { voice in
      guard isSuitable(voice) else { return false }
      return voice.language.caseInsensitiveCompare(wanted) == .orderedSame
        || voice.language.lowercased().hasPrefix(language.lowercased() + "-")
    }

    // Quality dominates: a Premium voice from another region of the same language beats a
    // compact voice from the user's own region. Same quality: prefer the exact region.
    let ranked = candidates.max { a, b in score(a, wanted: wanted) < score(b, wanted: wanted) }
    return ranked.map(Choice.init)
  }

  private static func score(_ voice: AVSpeechSynthesisVoice, wanted: String) -> Int {
    let exact = voice.language.caseInsensitiveCompare(wanted) == .orderedSame ? 1 : 0
    return voice.quality.rawValue * 2 + exact
  }

  /// Novelty voices (Bells, Zarvox, …) and a user's own cloned Personal Voice are never the
  /// right voice for an assistant, even though they are listed for the language.
  private static func isSuitable(_ voice: AVSpeechSynthesisVoice) -> Bool {
    if #available(iOS 17.0, *) {
      if voice.voiceTraits.contains(.isNoveltyVoice) || voice.voiceTraits.contains(.isPersonalVoice) {
        return false
      }
    }
    return true
  }

  private static func label(for quality: AVSpeechSynthesisVoiceQuality) -> String {
    switch quality {
    case .premium: return "premium"
    case .enhanced: return "enhanced"
    default: return "default"
    }
  }
}
