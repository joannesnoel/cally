package net.creativelogik.apps.cally.voiceengine

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import androidx.annotation.RequiresApi
import kotlin.concurrent.thread

/**
 * Owns the whole audio path for a hands-free session: echo-cancelled capture, speech
 * detection, transcription and speech output. See docs/architecture.md.
 */
@RequiresApi(Build.VERSION_CODES.TIRAMISU)
internal class VoiceEngine(
  private val context: Context,
  private val locale: String?,
  private val emit: (event: String, body: Map<String, Any?>) -> Unit
) {
  private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private val reportError = { code: String, message: String ->
    emit("onError", mapOf("code" to code, "message" to message))
  }
  private val speaker = SystemSpeaker(
    context,
    onFinished = { id -> emit("onUtteranceFinished", mapOf("id" to id)) },
    onError = reportError
  )
  private val transcriber = SpeechTranscriber(
    context,
    locale,
    SAMPLE_RATE,
    onTranscript = { text -> emit("onTranscript", mapOf("text" to text)) },
    onError = reportError
  )

  @Volatile
  private var running = false
  private var captureThread: Thread? = null

  fun start() {
    if (running) return
    if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      reportError("no_permission", "Microphone permission has not been granted.")
      return
    }
    // Communication mode is what engages the platform's echo canceller.
    audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
    routeToSpeakerUnlessHeadset()
    running = true
    captureThread = thread(name = "cally-capture") { captureLoop() }
  }

  fun stop() {
    if (!running) return
    running = false
    captureThread?.join(500)
    captureThread = null
    speaker.shutdown()
    transcriber.release()
    audioManager.clearCommunicationDevice()
    audioManager.mode = AudioManager.MODE_NORMAL
  }

  fun speak(id: Int, text: String) = speaker.speak(id, text)

  fun stopSpeaking() = speaker.stop()

  private fun routeToSpeakerUnlessHeadset() {
    val devices = audioManager.availableCommunicationDevices
    val headset = devices.any {
      it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
        it.type == AudioDeviceInfo.TYPE_USB_HEADSET ||
        it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
        it.type == AudioDeviceInfo.TYPE_BLE_HEADSET
    }
    if (headset) return
    devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
      ?.let { audioManager.setCommunicationDevice(it) }
  }

  @Suppress("MissingPermission") // checked in start()
  private fun captureLoop() {
    val minBuffer = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val record = AudioRecord(
      MediaRecorder.AudioSource.VOICE_COMMUNICATION,
      SAMPLE_RATE,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
      maxOf(minBuffer, FRAME_SAMPLES * 2 * 10)
    )
    if (record.state != AudioRecord.STATE_INITIALIZED) {
      record.release()
      running = false
      reportError("audio_start_failed", "Could not open the microphone.")
      return
    }

    val echoCanceler = if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(record.audioSessionId) else null
    echoCanceler?.enabled = true
    val noiseSuppressor = if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(record.audioSessionId) else null
    noiseSuppressor?.enabled = true
    if (echoCanceler == null) {
      reportError("no_echo_cancellation", "This device has no echo canceller; interrupting the assistant on loudspeaker may be unreliable.")
    }

    val endpointer = Endpointer()
    val preRoll = ArrayDeque<ShortArray>()
    val buffer = ShortArray(FRAME_SAMPLES)

    try {
      record.startRecording()
      while (running) {
        val read = record.read(buffer, 0, buffer.size)
        if (read < 0) {
          reportError("audio_failed", "Microphone read failed ($read).")
          break
        }
        if (read == 0) continue
        val frame = buffer.copyOf(read)

        if (transcriber.isFinalizing) {
          // Known limitation: speech that resumes while the previous utterance is still
          // being recognised is not captured as a new turn.
          endpointer.reset()
        } else {
          val level = Endpointer.levelDb(frame, read)
          when (endpointer.process(level, FRAME_MS, speaker.isSpeaking)) {
            Endpointer.Event.SPEECH_START -> {
              // Cut the assistant off here rather than waiting for JS to ask: it saves a
              // bridge round trip on the most latency-sensitive path (barge-in).
              speaker.stop()
              emit("onSpeechStart", emptyMap())
              transcriber.begin(preRoll.toList())
              transcriber.write(frame)
            }
            Endpointer.Event.SPEECH_END -> {
              transcriber.write(frame)
              transcriber.finish()
            }
            Endpointer.Event.NONE -> if (endpointer.inSpeech) transcriber.write(frame)
          }
        }

        preRoll.addLast(frame)
        if (preRoll.size > PRE_ROLL_FRAMES) preRoll.removeFirst()
      }
    } finally {
      echoCanceler?.release()
      noiseSuppressor?.release()
      try {
        record.stop()
      } catch (_: IllegalStateException) {
      }
      record.release()
    }
  }

  private companion object {
    const val SAMPLE_RATE = 16_000
    const val FRAME_MS = 20
    const val FRAME_SAMPLES = SAMPLE_RATE * FRAME_MS / 1000
    /** Audio kept from before speech onset, so the first syllable is not lost. */
    const val PRE_ROLL_FRAMES = 600 / FRAME_MS
  }
}
