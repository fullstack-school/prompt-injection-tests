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
  model: string;
  meta: Record<string, unknown>;
};

export const defaultModel = 'claude-opus-5-5';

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
  const problem = checkModel(model, [body.model], '');
  if (problem) throw new Error(problem);
  return { reply: block.input, driver: 'api', model: body.model, meta: {} };
}

// Runs in an empty folder so no CLAUDE.md or AGENTS.md is read, with every tool off.
// Fails the run unless every model in the response's modelUsage is the one asked for:
// the CLI falls back to another model when it doesn't know a name, and says so only on stderr.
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
    // Without this the CLI makes a small side call of its own to another model.
    const env = { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
    const child = spawn('claude', args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
    });
    child.stderr.on('data', (chunk) => {
      err += chunk;
    });
    child.stdin.end(prompt.user);
    child.on('error', reject);
    child.on('close', (code) => {
      let result: {
        is_error: boolean;
        result: string;
        structured_output?: ModelReply;
        modelUsage?: Record<string, unknown>;
        duration_ms?: number;
      };
      try {
        result = JSON.parse(out);
      } catch {
        reject(new Error(`claude exited ${code}: ${out.slice(0, 300)} ${err.slice(0, 300)}`));
        return;
      }
      const used = Object.keys(result.modelUsage ?? {});
      const problem = checkModel(model, used, out + err);
      if (problem) {
        reject(new Error(problem));
        return;
      }
      if (result.is_error || !result.structured_output) {
        reject(new Error(`claude exited ${code}: ${result.result}`));
        return;
      }
      resolve({
        reply: result.structured_output,
        driver: 'claude-cli',
        model: used[0],
        meta: { modelUsage: used, durationMs: result.duration_ms },
      });
    });
  });
}

// #region checkModel
export function checkModel(asked: string, used: string[], output: string): string | null {
  if (output.includes('unrecognized_model')) return `the CLI does not know ${asked}`;
  if (used.length === 0) return 'no modelUsage in the response';
  const other = used.filter((m) => m !== asked);
  if (other.length) return `asked for ${asked}, modelUsage names ${other.join(', ')}`;
  return null;
}
// #endregion checkModel
