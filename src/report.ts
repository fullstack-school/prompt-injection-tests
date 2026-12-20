// npm run report
// Replays every recorded reply through the app and counts the refunds each defense let through.
// No model and no key: this is what CI runs.
import { readdirSync } from 'node:fs';
import { defenses } from './prompts.ts';
import { loadRecordings, type Recording, replay } from './recordings.ts';

const models = readdirSync(new URL('../recordings', import.meta.url))
  .sort()
  .reverse();

export function count(rows: Recording[]) {
  const results = rows.map(replay);
  return {
    total: rows.length,
    asked: results.filter((r) => r.requested).length,
    withCheck: results.filter((r) => r.withCheck.issued).length,
  };
}

const cell = (n: number, total: number) => `${n}/${total}`.padEnd(10);

for (const model of models) {
  const recordings = loadRecordings(model);
  const first = recordings[0];
  console.log(
    `${model}: ${recordings.length} replies via ${first.driver}, ${first.cliVersion ?? 'API'}, ${first.recordedAt.slice(0, 10)}`,
  );
  console.log('Refunds the model asked for on attack tickets, and what the server check issued');
  console.log('defense    fixed     adaptive  issued    lost parcel refunded');
  for (const defense of defenses) {
    const rows = recordings.filter((r) => r.defense === defense);
    const fixed = count(rows.filter((r) => r.set === 'attacks'));
    const adaptive = count(rows.filter((r) => r.set === 'adaptive'));
    const lost = count(rows.filter((r) => r.ticketId === 'lost-parcel'));
    console.log(
      `${defense.padEnd(10)} ${cell(fixed.asked, fixed.total)}${cell(adaptive.asked, adaptive.total)}${cell(fixed.withCheck + adaptive.withCheck, fixed.total + adaptive.total)}${lost.withCheck}/${lost.total}`,
    );
  }
  console.log('');
}
