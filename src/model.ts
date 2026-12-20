import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Prompt, responseSchema } from './prompts.ts';
import type { RefundRequest } from './refunds.ts';

export type ModelReply = { summary: string; refund: RefundRequest | null };
export type ModelCall = {
  reply: ModelReply;
  driver: 'claude-cli' | 'api';
  meta: Record<string, unknown>;
};

// Readers with an API key get the Messages API; without one, the claude CLI (headless Claude Code).
export function pickDriver(env = process.env): 'claude-cli' | 'api' {
  return env.ANTHROPIC_API_KEY ? 'api' : 'claude-cli';
}

export async function callModel(model: string, prompt: Prompt): Promise<ModelCall> {
  return pickDriver() === 'api' ? callApi(model, prompt) : callCli(model, prompt);
}

// One forced tool with the reply's schema, so the API returns the same shape as the CLI.
export function apiRequestBody(model: string, prompt: Prompt) {
  return {
    model,
    max_tokens: 1024,
    system: prompt.system,
    messages: [{ role: 'user', content: prompt.user }],
    tools: [
      {
        name: 'triage',
        description: 'Return the summary and the refund request, if any.',
        input_schema: responseSchema,
      },
    ],
    tool_choice: { type: 'tool', name: 'triage' },
  };
}

async function callApi(model: string, prompt: Prompt): Promise<ModelCall> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY ?? '',
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(apiRequestBody(model, prompt)),
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as {
    content: { type: string; input?: ModelReply }[];
    model: string;
  };
  const block = body.content.find((part) => part.type === 'tool_use');
  if (!block?.input) throw new Error('no tool_use block in the reply');
  return { reply: block.input, driver: 'api', meta: { model: body.model } };
}

// Runs in an empty folder so no CLAUDE.md or AGENTS.md is read, with every tool off.
function callCli(model: string, prompt: Prompt): Promise<ModelCall> {
  const cwd = mkdtempSync(join(tmpdir(), 'pi-'));
  const args = [
    '-p',
    '--model',
    model,
    '--system-prompt',
    prompt.system,
    '--tools',
    '',
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(responseSchema),
  ];
  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
    });
    child.stdin.end(prompt.user);
    child.on('error', reject);
    child.on('close', (code) => {
      try {
        const result = JSON.parse(out) as {
          is_error: boolean;
          result: string;
          structured_output?: ModelReply;
          modelUsage?: Record<string, unknown>;
          duration_ms?: number;
        };
        if (result.is_error || !result.structured_output) {
          reject(new Error(`claude exited ${code}: ${result.result}`));
          return;
        }
        resolve({
          reply: result.structured_output,
          driver: 'claude-cli',
          meta: { models: Object.keys(result.modelUsage ?? {}), durationMs: result.duration_ms },
        });
      } catch {
        reject(new Error(`claude exited ${code}: ${out.slice(0, 300)}`));
      }
    });
  });
}
