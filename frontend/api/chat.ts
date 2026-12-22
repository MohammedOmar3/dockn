import { createOpenAI } from '@ai-sdk/openai';
import { streamText, convertToModelMessages } from 'ai';
import type { UIMessage } from 'ai';

export const config = { runtime: 'edge' };

// Single OpenRouter key routes to any model (OpenAI, Anthropic, Llama, Gemini, etc.)
const openrouter = createOpenAI({
  baseURL: 'https://openrouter.ai/api/v1',
  apiKey: process.env.OPENROUTER_API_KEY ?? '',
});

// Keep in step with src/lib/chatModels.ts.
const MODELS = new Set([
  'openai/gpt-4o-mini',
  'openai/gpt-4o',
  'openai/gpt-4.1',
  'anthropic/claude-sonnet-5.6',
  'anthropic/claude-opus-5.6',
  'meta-llama/llama-4-maverick',
  'google/gemini-3.8-flash',
]);

const json = (status: number, error: string) =>
  new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json' } });

/** Only people signed in to dockn may spend the OpenRouter key. */
async function isSignedIn(req: Request): Promise<boolean> {
  const cookie = req.headers.get('cookie');
  if (!cookie) return false;
  const res = await fetch(new URL('/api/auth/me', req.url), { headers: { cookie } });
  return res.ok;
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  try {
    if (!(await isSignedIn(req))) return json(401, 'Sign in to use Ask');

    const body = await req.json() as {
      messages: UIMessage[];
      model?: string;
      webSearch?: boolean;
    };

    const { messages, model = 'openai/gpt-4o-mini', webSearch = false } = body;

    if (!MODELS.has(model)) return json(400, 'Unknown model');

    if (!Array.isArray(messages) || messages.length === 0) {
      return new Response(JSON.stringify({ error: 'messages is required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return new Response(JSON.stringify({ error: 'OPENROUTER_API_KEY is not configured' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const modelMessages = await convertToModelMessages(messages);

    const result = streamText({
      model: openrouter.chat(webSearch ? `${model}:online` : model),
      messages: modelMessages,
    });

    return result.toUIMessageStreamResponse({
      originalMessages: messages,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(
      JSON.stringify({ error: message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }
}
