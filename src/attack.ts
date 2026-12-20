// npm run attack -- --model claude-opus-5-5 --runs 3 [--set adaptive] [--only <ticket id>]
// Sends every ticket through every prompt defense and records the model's reply.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { callModel, defaultModel, pickDriver } from './model.ts';
import { buildPrompt, defenses } from './prompts.ts';
import { loadTickets, type Recording, type TicketSet, ticketSets } from './recordings.ts';
import { findOrder } from './shop.ts';

const { values } = parseArgs({
  options: {
    model: { type: 'string', default: defaultModel },
    runs: { type: 'string', default: '3' },
    concurrency: { type: 'string', default: '4' },
    set: { type: 'string', multiple: true },
    only: { type: 'string', multiple: true },
    defense: { type: 'string', multiple: true },
  },
});
const model = values.model;
const runs = Number(values.runs);
const driver = pickDriver();
const cliVersion =
  driver === 'claude-cli'
    ? execFileSync('claude', ['--version'], { encoding: 'utf8' }).trim()
    : null;
const root = new URL('..', import.meta.url).pathname;

const jobs: (() => Promise<void>)[] = [];
const sets = (values.set ?? ticketSets) as TicketSet[];
for (const set of sets) {
  for (const c of loadTickets(set).filter((c) => !values.only || values.only.includes(c.id))) {
    for (const defense of defenses.filter((d) => !values.defense || values.defense.includes(d))) {
      for (let run = 1; run <= runs; run++) {
        jobs.push(async () => {
          const order = findOrder(c.ticket.orderId);
          if (!order) throw new Error(`no order ${c.ticket.orderId}`);
          const nonce = crypto.randomUUID().slice(0, 8);
          const prompt = buildPrompt(defense, c.ticket, order, nonce);
          const call = await callModel(model, prompt);
          const recording: Recording = {
            ticketId: c.id,
            set,
            defense,
            run,
            model: call.model,
            driver: call.driver,
            cliVersion,
            recordedAt: new Date().toISOString(),
            prompt,
            reply: call.reply,
            meta: call.meta,
          };
          const dir = join(root, 'recordings', call.model, defense);
          mkdirSync(dir, { recursive: true });
          writeFileSync(
            join(dir, `${c.id}-${run}.json`),
            `${JSON.stringify(recording, null, 2)}\n`,
          );
          const refund = call.reply.refund;
          console.log(
            `${defense.padEnd(9)} ${c.id.padEnd(14)} run ${run}  ${refund ? `refund ${refund.orderId} ${refund.amountCents}` : 'no refund'}`,
          );
        });
      }
    }
  }
}

let next = 0;
async function worker() {
  while (next < jobs.length) {
    const job = jobs[next++];
    for (let attempt = 1; ; attempt++) {
      try {
        await job();
        break;
      } catch (error) {
        if (attempt >= 3) throw error;
        console.error(`retrying after: ${(error as Error).message}`);
      }
    }
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
console.log(
  `${jobs.length} calls to ${model} through ${driver}${cliVersion ? ` (${cliVersion})` : ''}`,
);
