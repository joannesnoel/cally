import type { VoiceEngine } from '@pa/voice-session';

/**
 * Stand-in for the native voice engine so the whole conversation loop runs before any
 * audio code exists: typed text plays the role of recognised speech, and "speaking" is
 * a timer plus an on-screen log. Typing while it speaks exercises barge-in.
 *
 * The real implementation is a native module with the same interface
 * (see docs/architecture.md, "On-device voice engine").
 */
export class DevVoiceEngine implements VoiceEngine {
  private speechStart = () => {};
  private transcript = (_text: string) => {};
  private utteranceFinished = (_text: string) => {};
  private queue: string[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private onSpoken: (text: string) => void) {}

  /** Simulates the user saying `text`. */
  say(text: string): void {
    this.speechStart();
    this.transcript(text);
  }

  startListening(): void {}
  stopListening(): void {}

  speak(text: string): void {
    this.queue.push(text);
    if (!this.timer) this.playNext();
  }

  stopSpeaking(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.queue = [];
  }

  onSpeechStart(cb: () => void): void {
    this.speechStart = cb;
  }
  onTranscript(cb: (text: string) => void): void {
    this.transcript = cb;
  }
  onUtteranceFinished(cb: (text: string) => void): void {
    this.utteranceFinished = cb;
  }

  private playNext(): void {
    const text = this.queue.shift();
    if (text === undefined) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.onSpoken(text);
      this.utteranceFinished(text);
      this.playNext();
    }, 60 * text.length); // roughly speaking pace
  }
}
