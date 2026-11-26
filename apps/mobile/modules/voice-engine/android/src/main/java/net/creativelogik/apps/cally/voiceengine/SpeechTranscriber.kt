package net.creativelogik.apps.cally.voiceengine

import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.annotation.RequiresApi
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import java.util.concurrent.LinkedBlockingQueue
import kotlin.concurrent.thread

/**
 * Transcribes one utterance at a time with the system's on-device speech recogniser.
 *
 * The recogniser is fed our own echo-cancelled audio through a pipe (API 33+) instead of
 * opening the microphone itself, so it hears what the VAD heard and nothing leaves the
 * device. Every [begin] is answered by exactly one [onTranscript] call (empty text when
 * nothing was recognised), which is what the session state machine relies on.
 */
@RequiresApi(Build.VERSION_CODES.TIRAMISU)
internal class SpeechTranscriber(
  private val context: Context,
  private val localeTag: String?,
  private val sampleRate: Int,
  private val onTranscript: (String) -> Unit,
  private val onError: (code: String, message: String) -> Unit
) {
  private val main = Handler(Looper.getMainLooper())
  private val audio = LinkedBlockingQueue<ShortArray>()

  /** An utterance has begun and its transcript has not been delivered yet. */
  @Volatile
  private var active = false

  /** Audio for the utterance is complete; waiting for the recogniser's result. */
  @Volatile
  var isFinalizing = false
    private set

  // Main-thread state.
  private var recognizer: SpeechRecognizer? = null
  private var readEnd: ParcelFileDescriptor? = null
  private val timeout = Runnable { deliver("") }

  /** Starts a new utterance, seeded with audio captured just before speech was detected. */
  fun begin(preRoll: List<ShortArray>) {
    active = true
    isFinalizing = false
    audio.clear()
    audio.addAll(preRoll)

    val pipe = try {
      ParcelFileDescriptor.createPipe()
    } catch (e: IOException) {
      onError("stt_failed", "Could not open the audio pipe: ${e.message}")
      main.post { deliver("") }
      return
    }
    startWriter(pipe[1])
    main.post { startRecognition(pipe[0]) }
  }

  fun write(frame: ShortArray) {
    if (active && !isFinalizing) audio.add(frame)
  }

  /** Marks the end of the utterance; the transcript follows via [onTranscript]. */
  fun finish() {
    if (!active || isFinalizing) return
    isFinalizing = true
    audio.add(END)
    main.postDelayed(timeout, RESULT_TIMEOUT_MS)
  }

  fun release() {
    active = false
    isFinalizing = false
    audio.add(END)
    main.post {
      main.removeCallbacks(timeout)
      closeReadEnd()
      recognizer?.destroy()
      recognizer = null
    }
  }

  /** Drains queued audio into the pipe off the capture thread, so capture never blocks. */
  private fun startWriter(writeEnd: ParcelFileDescriptor) {
    thread(name = "cally-stt-writer") {
      try {
        ParcelFileDescriptor.AutoCloseOutputStream(writeEnd).use { out ->
          while (true) {
            val frame = audio.take()
            if (frame === END) break
            val bytes = ByteBuffer.allocate(frame.size * 2).order(ByteOrder.LITTLE_ENDIAN)
            bytes.asShortBuffer().put(frame)
            out.write(bytes.array())
          }
        }
      } catch (_: IOException) {
        // The recogniser closed its end early (it decided the utterance was over).
      } catch (_: InterruptedException) {
      }
    }
  }

  private fun startRecognition(source: ParcelFileDescriptor) {
    closeReadEnd()
    readEnd = source
    if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) {
      // Never fall back to a cloud recogniser: audio must stay on the device.
      onError("stt_unavailable", "On-device speech recognition is not available on this phone.")
      deliver("")
      return
    }
    val recognizer = this.recognizer ?: SpeechRecognizer.createOnDeviceSpeechRecognizer(context).also {
      it.setRecognitionListener(listener)
      this.recognizer = it
    }
    val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
      putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      putExtra(RecognizerIntent.EXTRA_LANGUAGE, localeTag ?: Locale.getDefault().toLanguageTag())
      putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, source)
      putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
      putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
      putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, sampleRate)
    }
    recognizer.startListening(intent)
  }

  /** Main thread. Delivers the transcript for the current utterance exactly once. */
  private fun deliver(text: String) {
    main.removeCallbacks(timeout)
    closeReadEnd()
    if (!active) return
    active = false
    isFinalizing = false
    audio.add(END) // stop the writer if the recogniser finished before we did
    onTranscript(text)
  }

  private fun closeReadEnd() {
    try {
      readEnd?.close()
    } catch (_: IOException) {
    }
    readEnd = null
  }

  private val listener = object : RecognitionListener {
    override fun onResults(results: Bundle) {
      deliver(results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty())
    }

    override fun onError(error: Int) {
      val nothingHeard = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
      if (!nothingHeard) onError("stt_failed", "Speech recogniser error $error.")
      deliver("")
    }

    override fun onReadyForSpeech(params: Bundle?) {}
    override fun onBeginningOfSpeech() {}
    override fun onRmsChanged(rmsdB: Float) {}
    override fun onBufferReceived(buffer: ByteArray?) {}
    override fun onEndOfSpeech() {}
    override fun onPartialResults(partialResults: Bundle?) {}
    override fun onEvent(eventType: Int, params: Bundle?) {}
  }

  private companion object {
    val END = ShortArray(0)
    const val RESULT_TIMEOUT_MS = 6_000L
  }
}
