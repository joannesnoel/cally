import AVFoundation
import ExpoModulesCore
import Speech

public class CallyVoiceEngineModule: Module {
  private var engine: VoiceEngine?

  public func definition() -> ModuleDefinition {
    Name("CallyVoiceEngine")

    Events("onSpeechStart", "onTranscript", "onUtteranceFinished", "onError")

    AsyncFunction("requestPermissions") { (promise: Promise) in
      AVAudioSession.sharedInstance().requestRecordPermission { microphone in
        guard microphone else {
          promise.resolve(false)
          return
        }
        SFSpeechRecognizer.requestAuthorization { status in
          promise.resolve(status == .authorized)
        }
      }
    }

    Function("start") { (locale: String?) in
      self.engine?.stop()
      let engine = VoiceEngine(locale: locale) { [weak self] event, body in
        self?.sendEvent(event, body)
      }
      self.engine = engine
      engine.start()
    }

    Function("stop") {
      self.engine?.stop()
      self.engine = nil
    }

    Function("speak") { (id: Int, text: String) in
      self.engine?.speak(id: id, text: text)
    }

    Function("stopSpeaking") {
      self.engine?.stopSpeaking()
    }

    OnDestroy {
      self.engine?.stop()
      self.engine = nil
    }
  }
}
