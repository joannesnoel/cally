import type { VoiceEngine } from '@pa/voice-session';
import { type NativeModule, requireOptionalNativeModule } from 'expo';

type NativeEvents = {
  onSpeechStart(): void;
  onTranscript(event: { text: string }): void;
  onUtteranceFinished(event: { id: number }): void;
  onError(event: VoiceEngineError): void;
};

export interface VoiceEngineError {
  code: string;
  message: string;
}

declare class CallyVoiceEngineModule extends NativeModule<NativeEvents> {
  /** Microphone (and, on iOS, speech recognition) permission. */
  requestPermissions(): Promise<boolean>;
  /** `locale` is a BCP 47 tag; null uses the device language. */
  start(locale: string | null): void;
  stop(): void;
  speak(id: number, text: string): void;
  stopSpeaking(): void;
}

// Null in Expo Go and in any build made before the module was added.
const native = requireOptionalNativeModule<CallyVoiceEngineModule>('CallyVoiceEngine');

export const isNativeVoiceEngineAvailable = native != null;

/** The real on-device voice engine, adapted to the interface the session controller uses. */
export class NativeVoiceEngine implements VoiceEngine {
  private module: CallyVoiceEngineModule;
  private subscriptions: { remove(): void }[] = [];
  private utterances = new Map<number, string>();
  private nextId = 1;
  private wantListening = false;
  private errorListeners: ((error: VoiceEngineError) => void)[] = [];

  constructor(private locale: string | null = null) {
    if (!native) throw new Error('CallyVoiceEngine native module is not in this build.');
    this.module = native;
  }

  startListening(): void {
    this.wantListening = true;
    this.module.requestPermissions().then((granted) => {
      if (!this.wantListening) return; // session ended while the prompt was up
      if (granted) return this.module.start(this.locale);
      const error = { code: 'no_permission', message: 'Microphone or speech recognition permission was denied.' };
      this.errorListeners.forEach((cb) => cb(error));
    });
  }

  stopListening(): void {
    this.wantListening = false;
    this.utterances.clear();
    this.module.stop();
  }

  speak(text: string): void {
    const id = this.nextId++;
    this.utterances.set(id, text);
    this.module.speak(id, text);
  }

  stopSpeaking(): void {
    this.utterances.clear();
    this.module.stopSpeaking();
  }

  onSpeechStart(cb: () => void): void {
    this.subscriptions.push(
      this.module.addListener('onSpeechStart', () => {
        // The native side has already silenced playback; anything queued was not heard.
        this.utterances.clear();
        cb();
      }),
    );
  }

  onTranscript(cb: (text: string) => void): void {
    this.subscriptions.push(this.module.addListener('onTranscript', (event) => cb(event.text)));
  }

  onUtteranceFinished(cb: (text: string) => void): void {
    this.subscriptions.push(
      this.module.addListener('onUtteranceFinished', (event) => {
        const text = this.utterances.get(event.id);
        if (text === undefined) return;
        this.utterances.delete(event.id);
        cb(text);
      }),
    );
  }

  onError(cb: (error: VoiceEngineError) => void): void {
    this.errorListeners.push(cb);
    this.subscriptions.push(this.module.addListener('onError', cb));
  }

  dispose(): void {
    this.stopListening();
    this.subscriptions.forEach((subscription) => subscription.remove());
    this.subscriptions = [];
  }
}
