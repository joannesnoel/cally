package net.creativelogik.apps.cally.voiceengine

import android.Manifest
import android.os.Build
import expo.modules.interfaces.permissions.PermissionsResponseListener
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CallyVoiceEngineModule : Module() {
  private var engine: VoiceEngine? = null

  override fun definition() = ModuleDefinition {
    Name("CallyVoiceEngine")

    Events("onSpeechStart", "onTranscript", "onUtteranceFinished", "onVoiceSelected", "onError")

    AsyncFunction("requestPermissions") { promise: Promise ->
      val permissions = appContext.permissions ?: throw Exceptions.AppContextLost()
      permissions.askForPermissions(
        PermissionsResponseListener { result ->
          promise.resolve(result[Manifest.permission.RECORD_AUDIO]?.status == PermissionsStatus.GRANTED)
        },
        Manifest.permission.RECORD_AUDIO
      )
    }

    Function("start") { locale: String? ->
      engine?.stop()
      engine = null
      // Feeding our own audio to the system recogniser needs Android 13.
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
        sendEvent("onError", mapOf("code" to "unsupported_os", "message" to "Hands-free voice needs Android 13 or newer."))
        return@Function
      }
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      engine = VoiceEngine(context.applicationContext, locale) { event, body -> sendEvent(event, body) }
        .also { it.start() }
    }

    Function("stop") {
      engine?.stop()
      engine = null
    }

    Function("speak") { id: Int, text: String ->
      engine?.speak(id, text)
    }

    Function("stopSpeaking") {
      engine?.stopSpeaking()
    }

    OnDestroy {
      engine?.stop()
      engine = null
    }
  }
}
