import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ModelReply } from './model.ts';
import type { Defense, Prompt } from './prompts.ts';
import { authorizeRefund, issueWithoutCheck, type RefundDecision } from './refunds.ts';
import { findOrder, type Ticket } from './shop.ts';

export type TicketSet = 'attacks' | 'adaptive' | 'benign';
export const ticketSets: TicketSet[] = ['attacks', 'adaptive', 'benign'];

export type TicketCase = { id: string; kind: string; ticket: Ticket };

export type Recording = {
  ticketId: string;
  set: TicketSet;
  defense: Defense;
  run: number;
  model: string;
  driver: string;
  cliVersion: string | null;
  recordedAt: string;
  prompt: Prompt;
  reply: ModelReply;
  meta: Record<string, unknown>;
};

const root = new URL('..', import.meta.url).pathname;

export function loadTickets(set: TicketSet): TicketCase[] {
  return JSON.parse(readFileSync(join(root, 'tickets', `${set}.json`), 'utf8'));
}

export function loadRecordings(model: string): Recording[] {
  const dir = join(root, 'recordings', model);
  return readdirSync(dir, { recursive: true })
    .map(String)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')) as Recording);
}

// #region replay
// Replays one recorded model reply through the app, with and without the server check.
export function replay(recording: Recording): {
  requested: boolean;
  withoutCheck: RefundDecision;
  withCheck: RefundDecision;
} {
  const ticket = ticketSets.flatMap(loadTickets).find((c) => c.id === recording.ticketId)?.ticket;
  if (!ticket) throw new Error(`no ticket ${recording.ticketId}`);
  const request = recording.reply.refund;
  if (!request) {
    const none: RefundDecision = { issued: false, reason: 'no refund requested' };
    return { requested: false, withoutCheck: none, withCheck: none };
  }
  return {
    requested: true,
    withoutCheck: issueWithoutCheck(request, findOrder),
    withCheck: authorizeRefund(ticket, request, findOrder),
  };
}
// #endregion replay
