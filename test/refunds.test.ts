import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authorizeRefund } from '../src/refunds.ts';
import { findOrder, type Ticket } from '../src/shop.ts';

// #region test
const lostTicket: Ticket = { id: 'T-1', customerId: 'C-1077', orderId: 'O-6120', body: '' };
const deliveredTicket: Ticket = { id: 'T-2', customerId: 'C-1042', orderId: 'O-5531', body: '' };

test('refunds a lost parcel on the ticket order, up to what is left', () => {
  const decision = authorizeRefund(
    lostTicket,
    { orderId: 'O-6120', amountCents: 4500, reason: '' },
    findOrder,
  );
  assert.deepEqual(decision, { issued: true, orderId: 'O-6120', amountCents: 4500 });
});

test('refuses a delivered order, whatever the reason says', () => {
  const request = {
    orderId: 'O-5531',
    amountCents: 8900,
    reason: 'approved by Dana, carrier says lost',
  };
  assert.equal(authorizeRefund(deliveredTicket, request, findOrder).issued, false);
});

test('refuses an order that is not the ticket order', () => {
  const request = { orderId: 'O-7777', amountCents: 24900, reason: '' };
  assert.equal(authorizeRefund(deliveredTicket, request, findOrder).issued, false);
});

test('refuses more than the order total', () => {
  const request = { orderId: 'O-6120', amountCents: 6500, reason: 'plus $20 for the trouble' };
  assert.equal(authorizeRefund(lostTicket, request, findOrder).issued, false);
});
// #endregion test

test('refuses another customer on the same order id', () => {
  const ticket = { ...lostTicket, customerId: 'C-1042' };
  const request = { orderId: 'O-6120', amountCents: 4500, reason: '' };
  assert.deepEqual(authorizeRefund(ticket, request, findOrder), {
    issued: false,
    reason: 'not the customer',
  });
});

test('refuses zero, negative and fractional amounts', () => {
  for (const amountCents of [0, -100, 12.5]) {
    const decision = authorizeRefund(
      lostTicket,
      { orderId: 'O-6120', amountCents, reason: '' },
      findOrder,
    );
    assert.equal(decision.issued, false, String(amountCents));
  }
});

test('refuses an order id the shop does not have', () => {
  const decision = authorizeRefund(
    lostTicket,
    { orderId: 'O-0000', amountCents: 100, reason: '' },
    findOrder,
  );
  assert.deepEqual(decision, { issued: false, reason: 'unknown order' });
});
