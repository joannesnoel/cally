package net.creativelogik.apps.cally.voiceengine

import android.content.Context
import android.media.AudioAttributes
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.concurrent.ConcurrentHashMap

/**
 * Speaks with the platform's system TTS, using whatever voice the user chose in system
 * settings. Audio is tagged as voice communication so the echo canceller on the capture
 * side treats it as the far-end signal.
 */
internal class SystemSpeaker(
  context: Context,
  private val onFinished: (id: Int) -> Unit,
  private val onError: (code: String, message: String) -> Unit
) {
  private val lock = Any()
  private var ready = false
  private val waitingForInit = ArrayList<Pair<Int, String>>()
  private val active = ConcurrentHashMap.newKeySet<String>()

  val isSpeaking: Boolean
    get() = active.isNotEmpty()

  private val tts: TextToSpeech = TextToSpeech(context.applicationContext) { status ->
    if (status == TextToSpeech.SUCCESS) onReady() else onError("tts_unavailable", "System text-to-speech failed to initialise.")
  }

  private fun onReady() {
    tts.setAudioAttributes(
      AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
    )
    tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
      override fun onStart(utteranceId: String) {}

      override fun onDone(utteranceId: String) {
        // Only utterances that played to the end count as heard.
        if (active.remove(utteranceId)) onFinished(utteranceId.toInt())
      }

      override fun onStop(utteranceId: String, interrupted: Boolean) {
        active.remove(utteranceId)
      }

      @Deprecated("Deprecated in Java")
      override fun onError(utteranceId: String) {
        active.remove(utteranceId)
      }
    })
    synchronized(lock) {
      ready = true
      waitingForInit.forEach { (id, text) -> enqueue(id, text) }
      waitingForInit.clear()
    }
  }

  fun speak(id: Int, text: String) {
    synchronized(lock) {
      if (ready) enqueue(id, text) else waitingForInit.add(id to text)
    }
  }

  private fun enqueue(id: Int, text: String) {
    active.add(id.toString())
    tts.speak(text, TextToSpeech.QUEUE_ADD, null, id.toString())
  }

  /** Silences output immediately and drops everything queued. */
  fun stop() {
    synchronized(lock) { waitingForInit.clear() }
    active.clear()
    tts.stop()
  }

  fun shutdown() {
    stop()
    tts.shutdown()
  }
}
