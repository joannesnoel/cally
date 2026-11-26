package net.creativelogik.apps.cally.voiceengine

import net.creativelogik.apps.cally.voiceengine.Endpointer.Event
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class EndpointerTest {
  private val quiet = -65.0
  private val speech = -25.0

  /** Feeds [ms] of audio at [levelDb] in 20 ms frames; returns the events and when they fired. */
  private fun Endpointer.feed(levelDb: Double, ms: Int, assistantSpeaking: Boolean = false): List<Pair<Event, Int>> {
    val events = ArrayList<Pair<Event, Int>>()
    var elapsed = 0
    while (elapsed < ms) {
      elapsed += 20
      val event = process(levelDb, 20, assistantSpeaking)
      if (event != Event.NONE) events.add(event to elapsed)
    }
    return events
  }

  @Test
  fun `detects a turn after sustained speech and ends it after the hangover`() {
    val endpointer = Endpointer()
    assertEquals(emptyList<Pair<Event, Int>>(), endpointer.feed(quiet, 1000))
    assertEquals(listOf(Event.SPEECH_START to 260), endpointer.feed(speech, 1500))
    assertEquals(listOf(Event.SPEECH_END to 700), endpointer.feed(quiet, 1000))
    assertFalse(endpointer.inSpeech)
  }

  @Test
  fun `ignores a short burst of noise`() {
    val endpointer = Endpointer()
    endpointer.feed(quiet, 1000)
    assertEquals(emptyList<Pair<Event, Int>>(), endpointer.feed(speech, 120))
    assertEquals(emptyList<Pair<Event, Int>>(), endpointer.feed(quiet, 1000))
  }

  @Test
  fun `a pause shorter than the hangover does not end the turn`() {
    val endpointer = Endpointer()
    endpointer.feed(quiet, 1000)
    endpointer.feed(speech, 600)
    assertEquals(emptyList<Pair<Event, Int>>(), endpointer.feed(quiet, 400))
    assertEquals(emptyList<Pair<Event, Int>>(), endpointer.feed(speech, 400))
    assertEquals(listOf(Event.SPEECH_END to 700), endpointer.feed(quiet, 1000))
  }

  @Test
  fun `barge-in needs longer and louder speech while the assistant is talking`() {
    val endpointer = Endpointer()
    endpointer.feed(quiet, 1000, assistantSpeaking = true)
    // Residual echo 15 dB above the floor would count as speech normally, but not here.
    assertEquals(emptyList<Pair<Event, Int>>(), endpointer.feed(-50.0 + 1, 1000, assistantSpeaking = true))
    assertEquals(listOf(Event.SPEECH_START to 360), endpointer.feed(speech, 1000, assistantSpeaking = true))
  }

  @Test
  fun `a stuck detector cannot hold a turn open forever`() {
    val endpointer = Endpointer()
    endpointer.feed(quiet, 1000)
    val events = endpointer.feed(speech, 40_000)
    assertEquals(Event.SPEECH_START, events[0].first)
    assertEquals(Event.SPEECH_END, events[1].first)
  }
}
