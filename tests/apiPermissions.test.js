import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import authorize from '../server/middleware/authorize.js';
import { canReplyToTicket, isValidStatusTransition } from '../server/rules/ticketRules.js';

function startServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

test('authorize middleware enforces role boundaries over HTTP', async (t) => {
  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: 1, role: req.headers['x-role'] || 'customer', is_active: true };
    next();
  });

  app.get('/notes', authorize('agent', 'admin'), (_req, res) => res.json({ ok: true }));
  app.get('/admin', authorize('admin'), (_req, res) => res.json({ ok: true }));

  const { server, url } = await startServer(app);
  t.after(() => server.close());

  const customerNotes = await fetch(`${url}/notes`, { headers: { 'x-role': 'customer' } });
  assert.equal(customerNotes.status, 403);

  const customerAdmin = await fetch(`${url}/admin`, { headers: { 'x-role': 'customer' } });
  assert.equal(customerAdmin.status, 403);

  const agentAdmin = await fetch(`${url}/admin`, { headers: { 'x-role': 'agent' } });
  assert.equal(agentAdmin.status, 403);

  const agentNotes = await fetch(`${url}/notes`, { headers: { 'x-role': 'agent' } });
  assert.equal(agentNotes.status, 200);

  const adminAccess = await fetch(`${url}/admin`, { headers: { 'x-role': 'admin' } });
  assert.equal(adminAccess.status, 200);
});

test('reply lock and reopen transitions match blueprint rules', () => {
  const closedTicket = { id: 10, status: 'Closed', customer_id: 1 };
  assert.equal(canReplyToTicket(closedTicket, { id: 1, role: 'customer' }).allowed, false);
  assert.equal(canReplyToTicket(closedTicket, { id: 2, role: 'agent' }).allowed, false);
  assert.equal(canReplyToTicket(closedTicket, { id: 3, role: 'admin' }).allowed, true);

  assert.equal(isValidStatusTransition('Resolved', 'Open'), true);
  assert.equal(isValidStatusTransition('Closed', 'Open'), true);
  assert.equal(isValidStatusTransition('New', 'Resolved'), false);
});
