import { type Phase, type VoiceEngine, VoiceSessionController } from '@pa/voice-session';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { Button, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { NativeVoiceEngine, type VoiceInfo, bestNativeVoice, isNativeVoiceEngineAvailable } from './modules/voice-engine';
import { DevVoiceEngine } from './src/voice/devEngine';
import { WebSocketTransport } from './src/voice/transport';

// Android emulators reach the host machine at ws://10.0.2.2:8787.
const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'ws://localhost:8787';
const DEV_TOKEN = process.env.EXPO_PUBLIC_DEV_TOKEN ?? 'dev-token';

/**
 * Development harness for the voice session loop.
 *
 * In a development build it uses the native voice engine (real microphone and speech).
 * Where the native module is absent (Expo Go), it falls back to DevVoiceEngine: typed
 * text in, on-screen text out.
 */
export default function App() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [connection, setConnection] = useState<'connecting' | 'open' | 'closed'>('connecting');
  const [log, setLog] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const controllerRef = useRef<VoiceSessionController>(null);
  const devEngineRef = useRef<DevVoiceEngine>(null);
  // Before the first session this is what a session would pick; afterwards, what it did pick.
  const [voice, setVoice] = useState<VoiceInfo | null>(() => bestNativeVoice());

  useEffect(() => {
    const append = (line: string) => setLog((lines) => [...lines, line]);
    const transport = new WebSocketTransport(API_URL, DEV_TOKEN, setConnection);

    let engine: VoiceEngine;
    let dispose = () => {};
    if (isNativeVoiceEngineAvailable) {
      const native = new NativeVoiceEngine();
      native.onTranscript((text) => text && append(`You: ${text}`));
      native.onUtteranceFinished((text) => append(`Cally: ${text}`));
      native.onVoiceSelected(setVoice);
      native.onError((error) => append(`[${error.code}] ${error.message}`));
      dispose = () => native.dispose();
      engine = native;
    } else {
      const dev = new DevVoiceEngine((text) => append(`Cally: ${text}`));
      devEngineRef.current = dev;
      engine = dev;
    }

    const controller = new VoiceSessionController(engine, transport);
    const unsubscribe = controller.subscribe((state) => setPhase(state.phase));
    controllerRef.current = controller;
    return () => {
      controller.stop();
      unsubscribe();
      dispose();
      transport.close();
    };
  }, []);

  const active = phase !== 'idle';

  function say() {
    const text = draft.trim();
    if (!text) return;
    setLog((lines) => [...lines, `You: ${text}`]);
    devEngineRef.current?.say(text);
    setDraft('');
  }

  return (
    <View style={styles.container}>
      <Text style={styles.status}>
        Server: {connection} · Session: {phase} · Voice: {isNativeVoiceEngineAvailable ? 'native' : 'typed (dev)'}
      </Text>
      {voice && (
        <Text style={styles.status}>
          Speaking as {voice.name} ({voice.language}, {voice.quality})
          {voice.quality !== 'premium' &&
            '. For a better voice, download a Premium voice in Settings › Accessibility › Spoken Content › Voices.'}
        </Text>
      )}
      <Button
        title={active ? 'End session' : 'Start session'}
        disabled={connection !== 'open'}
        onPress={() => (active ? controllerRef.current?.stop() : controllerRef.current?.start())}
      />
      <ScrollView style={styles.log}>
        {log.map((line, index) => (
          <Text key={index} style={styles.line}>
            {line}
          </Text>
        ))}
      </ScrollView>
      {!isNativeVoiceEngineAvailable && (
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={say}
          editable={active}
          placeholder={active ? 'Type what you would say…' : 'Start a session first'}
          returnKeyType="send"
          submitBehavior="submit"
        />
      )}
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff', paddingTop: 64, paddingHorizontal: 16, paddingBottom: 32, gap: 12 },
  status: { fontSize: 14, color: '#555' },
  log: { flex: 1 },
  line: { fontSize: 16, marginBottom: 8 },
  input: { borderWidth: 1, borderColor: '#ccc', borderRadius: 8, padding: 12, fontSize: 16 },
});
