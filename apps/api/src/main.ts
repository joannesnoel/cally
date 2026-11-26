import { AnthropicProvider } from './llm/anthropic';
import { EchoProvider } from './llm/echo';
import { buildServer } from './server';

const devToken = process.env.DEV_AUTH_TOKEN ?? 'dev-token';
const llm = process.env.LLM_PROVIDER === 'echo' ? new EchoProvider(40) : new AnthropicProvider();

const app = await buildServer({
  llm,
  authenticate: (token) => (token === devToken ? 'dev-user' : null),
});
await app.listen({ port: Number(process.env.PORT ?? 8787), host: '0.0.0.0' });
