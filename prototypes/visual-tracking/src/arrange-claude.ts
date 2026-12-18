/**
 * Style hints for room-arrange from Claude (Anthropic API), for the demo page and examples.
 *
 * NOT part of the SDK: the SDK stays model-neutral (arrangePrompt / parseArrangeHints work with any LLM) and
 * holds no keys. A game calls its model from its own server; this file is a ready example of such a call.
 * In the demo the person pastes their own key: it stays in the tab and goes only to api.anthropic.com
 * (browser use: dangerouslyAllowBrowser — acceptable for a personal test page, never for a shipped game).
 */
import type Anthropic from '@anthropic-ai/sdk';
import { ARRANGE_HINTS_SCHEMA, arrangePrompt, parseArrangeHints, type ArrangeHint, type ArrangeItem } from './room-arrange.ts';
import type { RoomGeometry } from './room-geometry.ts';

export const CLAUDE_ARRANGE_MODEL = 'claude-opus-5-5';

export interface ClaudeHintsOptions {
  /** An Anthropic API key (demo) or an existing client (server code: `new Anthropic()` reads the environment). */
  apiKey?: string;
  client?: Anthropic;
  model?: string;
  /** For tests: replaces fetch. */
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

export interface ClaudeHintsResult {
  hints: ArrangeHint[];
  /** What parseArrangeHints dropped, plus a refusal note. */
  warnings: string[];
  /** The model's raw answer (for a debug view). */
  text: string;
  model: string;
}

/** ARRANGE_HINTS_SCHEMA without numeric bounds (structured outputs support a subset of JSON Schema; parseArrangeHints checks bounds anyway). */
function outputSchema(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(ARRANGE_HINTS_SCHEMA, (k, v) => (k === 'minimum' ? undefined : v)));
}

/**
 * Ask Claude for style hints: one Messages request with arrangePrompt as the text and the hints schema as
 * the output format. Every hint still goes through parseArrangeHints, and every pose through arrangeRoom.
 */
export async function claudeArrangeHints(g: RoomGeometry, items: readonly ArrangeItem[], style: string, opts: ClaudeHintsOptions): Promise<ClaudeHintsResult> {
  let client = opts.client;
  if (!client) {
    const { default: AnthropicClient } = await import('@anthropic-ai/sdk');
    client = new AnthropicClient({
      apiKey: opts.apiKey,
      dangerouslyAllowBrowser: true,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    });
  }
  const model = opts.model ?? CLAUDE_ARRANGE_MODEL;
  const response = await client.beta.messages.create(
    {
      model,
      max_tokens: 4000,
      // Simple task: low effort keeps the answer quick. Refusals fall back to the server's default model.
      output_config: { effort: 'low', format: { type: 'json_schema', schema: outputSchema() } },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{ role: 'user', content: arrangePrompt(g, items, style) }],
    },
    { signal: opts.signal },
  );
  if (response.stop_reason === 'refusal') return { hints: [], warnings: ['the model declined'], text: '', model: response.model };
  let text = '';
  for (const block of response.content) if (block.type === 'text') text += block.text;
  const { hints, warnings } = parseArrangeHints(text, items, g);
  if (response.stop_reason === 'max_tokens') warnings.push('answer cut off (max_tokens)');
  return { hints, warnings, text, model: response.model };
}
