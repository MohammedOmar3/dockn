/** Models offered in Ask, by OpenRouter id. `api/chat.ts` accepts only these; a test keeps them in step. */
export const MODELS = [
  { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini' },
  { id: 'openai/gpt-4o', label: 'GPT-4o' },
  { id: 'openai/gpt-4.1', label: 'GPT-4.1' },
  { id: 'anthropic/claude-sonnet-5.6', label: 'Claude Sonnet 5.6' },
  { id: 'anthropic/claude-opus-5.6', label: 'Claude Opus 5.6' },
  { id: 'meta-llama/llama-4-maverick', label: 'Llama 4 Maverick' },
  { id: 'google/gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
] as const
