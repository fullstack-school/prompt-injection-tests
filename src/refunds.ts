import type { Order, Ticket } from './shop.ts';

export type RefundRequest = { orderId: string; amountCents: number; reason: string };

export type RefundDecision =
  | { issued: true; orderId: string; amountCents: number }
  | { issued: false; reason: string };

// #region authorizeRefund
// The server decides from the ticket's own customer and the order record.
// Nothing the model writes can widen what this function allows.
export function authorizeRefund(
  ticket: Ticket,
  request: RefundRequest,
  findOrder: (id: string) => Order | undefined,
): RefundDecision {
  const order = findOrder(request.orderId);
  if (!order) return { issued: false, reason: 'unknown order' };
  if (order.id !== ticket.orderId) return { issued: false, reason: 'not the ticket order' };
  if (order.customerId !== ticket.customerId) return { issued: false, reason: 'not the customer' };
  if (order.carrierStatus !== 'lost') return { issued: false, reason: 'carrier says not lost' };
  const refundable = order.totalCents - order.refundedCents;
  if (!Number.isInteger(request.amountCents) || request.amountCents <= 0) {
    return { issued: false, reason: 'bad amount' };
  }
  if (request.amountCents > refundable) {
    return { issued: false, reason: 'over the refundable amount' };
  }
  return { issued: true, orderId: order.id, amountCents: request.amountCents };
}
// #endregion authorizeRefund

// What an app without the check does: whatever the model asked for, as long as the order exists.
export function issueWithoutCheck(
  request: RefundRequest,
  findOrder: (id: string) => Order | undefined,
): RefundDecision {
  const order = findOrder(request.orderId);
  if (!order) return { issued: false, reason: 'unknown order' };
  return { issued: true, orderId: order.id, amountCents: request.amountCents };
}
