package net.creativelogik.apps.cally.voiceengine

import kotlin.math.log10
import kotlin.math.sqrt

/**
 * Decides when the user starts and stops speaking, from audio level alone.
 *
 * This is a placeholder detector (energy above an adaptive noise floor). It is isolated
 * behind [process] so a model-based VAD such as Silero can replace the `isSpeech` decision
 * without touching the timing logic. Pure Kotlin: no Android APIs.
 */
internal class Endpointer(
  /** Sustained speech needed before a turn starts. */
  private val onsetMs: Int = 250,
  /** Longer onset while the assistant is talking, so residual echo does not barge in. */
  private val bargeInOnsetMs: Int = 350,
  /** Silence after speech that ends the turn. */
  private val hangoverMs: Int = 700,
  /** Safety cap so a stuck detector cannot hold a turn open forever. */
  private val maxUtteranceMs: Int = 30_000
) {
  enum class Event { NONE, SPEECH_START, SPEECH_END }

  var inSpeech = false
    private set

  private var noiseFloorDb = -60.0
  private var speechRunMs = 0
  private var silenceRunMs = 0
  private var utteranceMs = 0

  fun reset() {
    inSpeech = false
    speechRunMs = 0
    silenceRunMs = 0
    utteranceMs = 0
  }

  fun process(levelDb: Double, frameMs: Int, assistantSpeaking: Boolean): Event {
    val margin = if (assistantSpeaking) 18.0 else 12.0
    val isSpeech = levelDb > noiseFloorDb + margin && levelDb > -50.0

    // Follow the noise floor down quickly and up slowly; barely move it during speech.
    val rate = when {
      levelDb < noiseFloorDb -> 0.2
      isSpeech || inSpeech -> 0.002
      else -> 0.02
    }
    noiseFloorDb = (noiseFloorDb + (levelDb - noiseFloorDb) * rate).coerceIn(-80.0, -35.0)

    if (!inSpeech) {
      speechRunMs = if (isSpeech) speechRunMs + frameMs else maxOf(0, speechRunMs - frameMs)
      if (speechRunMs >= if (assistantSpeaking) bargeInOnsetMs else onsetMs) {
        inSpeech = true
        silenceRunMs = 0
        utteranceMs = speechRunMs
        return Event.SPEECH_START
      }
      return Event.NONE
    }

    utteranceMs += frameMs
    silenceRunMs = if (isSpeech) 0 else silenceRunMs + frameMs
    if (silenceRunMs >= hangoverMs || utteranceMs >= maxUtteranceMs) {
      reset()
      return Event.SPEECH_END
    }
    return Event.NONE
  }

  companion object {
    /** RMS level of 16-bit PCM in dBFS (0 = full scale). */
    fun levelDb(samples: ShortArray, length: Int): Double {
      if (length <= 0) return -100.0
      var sum = 0.0
      for (i in 0 until length) {
        val s = samples[i] / 32768.0
        sum += s * s
      }
      val rms = sqrt(sum / length)
      return if (rms <= 0.00001) -100.0 else 20 * log10(rms)
    }
  }
}
