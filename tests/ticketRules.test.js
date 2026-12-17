import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_TRANSITIONS,
  isValidStatusTransition,
  canReplyToTicket,
  formatNextTicketNumber,
} from '../server/rules/ticketRules.js';

test('allows valid workflow transitions and blocks invalid ones', () => {
  assert.equal(isValidStatusTransition('New', 'Open'), true);
  assert.equal(isValidStatusTransition('Open', 'In Progress'), true);
  assert.equal(isValidStatusTransition('In Progress', 'Resolved'), true);
  assert.equal(isValidStatusTransition('Resolved', 'Closed'), true);

  assert.equal(isValidStatusTransition('New', 'Resolved'), false);
  assert.equal(isValidStatusTransition('Closed', 'Resolved'), false);
  assert.ok(Array.isArray(ALLOWED_TRANSITIONS.New));
});

test('blocks non-admin replies on closed tickets', () => {
  const closedTicket = { id: 1, status: 'Closed' };
  const customer = { id: 2, role: 'customer' };
  const agent = { id: 3, role: 'agent' };
  const admin = { id: 4, role: 'admin' };

  assert.equal(canReplyToTicket(closedTicket, customer).allowed, false);
  assert.equal(canReplyToTicket(closedTicket, agent).allowed, false);
  assert.equal(canReplyToTicket(closedTicket, admin).allowed, true);
});

test('formats sequential RD-00001 ticket numbers from database query result', async () => {
  const mockDb = {
    async query() {
      return { rows: [{ next_num: 42 }] };
    },
  };
  const nextNumber = await formatNextTicketNumber(mockDb);
  assert.equal(nextNumber, 'RD-00042');
});
