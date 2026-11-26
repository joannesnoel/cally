import { type Phase, VoiceSessionController } from '@pa/voice-session';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { Button, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { DevVoiceEngine } from './src/voice/devEngine';
import { WebSocketTransport } from './src/voice/transport';

// Android emulators reach the host machine at ws://10.0.2.2:8787.
const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'ws://localhost:8787';
const DEV_TOKEN = process.env.EXPO_PUBLIC_DEV_TOKEN ?? 'dev-token';

/**
 * Development harness for the voice session loop. Uses DevVoiceEngine (typed text in,
 * on-screen text out) until the native voice engine replaces it.
 */
export default function App() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [connection, setConnection] = useState<'connecting' | 'open' | 'closed'>('connecting');
  const [log, setLog] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const session = useRef<{ engine: DevVoiceEngine; controller: VoiceSessionController }>(null);

  useEffect(() => {
    const engine = new DevVoiceEngine((text) => setLog((lines) => [...lines, `Assistant: ${text}`]));
    const transport = new WebSocketTransport(API_URL, DEV_TOKEN, setConnection);
    const controller = new VoiceSessionController(engine, transport);
    const unsubscribe = controller.subscribe((state) => setPhase(state.phase));
    session.current = { engine, controller };
    return () => {
      controller.stop();
      unsubscribe();
      transport.close();
    };
  }, []);

  const active = phase !== 'idle';

  function say() {
    const text = draft.trim();
    if (!text) return;
    setLog((lines) => [...lines, `You: ${text}`]);
    session.current?.engine.say(text);
    setDraft('');
  }

  return (
    <View style={styles.container}>
      <Text style={styles.status}>
        Server: {connection} · Session: {phase}
      </Text>
      <Button
        title={active ? 'End session' : 'Start session'}
        disabled={connection !== 'open'}
        onPress={() => (active ? session.current?.controller.stop() : session.current?.controller.start())}
      />
      <ScrollView style={styles.log}>
        {log.map((line, index) => (
          <Text key={index} style={styles.line}>
            {line}
          </Text>
        ))}
      </ScrollView>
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
