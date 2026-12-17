import express from 'express';
import pool from '../db/pool.js';
import requireAuth from '../middleware/auth.js';
import authorize from '../middleware/authorize.js';
import { canReplyToTicket } from '../rules/ticketRules.js';
import { logActivity, createNotification } from '../rules/auditLogger.js';

const router = express.Router();
router.use(requireAuth);

function parsePositiveInt(value) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

async function getAuthorizedTicket(ticketId, user, res) {
  const result = await pool.query(
    'SELECT id, ticket_number, customer_id, agent_id, status FROM tickets WHERE id = $1',
    [ticketId]
  );
  const ticket = result.rows[0];
  if (!ticket) {
    res.status(404).json({ error: 'Ticket not found.' });
    return null;
  }

  const canAccess =
    user.role === 'agent' ||
    user.role === 'admin' ||
    ticket.customer_id === user.id;

  if (!canAccess) {
    res.status(403).json({ error: 'You do not have permission to access this ticket.' });
    return null;
  }

  return ticket;
}

// GET /api/tickets/:id/messages
router.get('/:id/messages', async (req, res) => {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ error: 'Invalid ticket ID.' });
    }

    const ticket = await getAuthorizedTicket(ticketId, req.user, res);
    if (!ticket) return;

    const result = await pool.query(
      `SELECT
         m.id,
         m.ticket_id,
         m.sender_id,
         u.full_name AS sender_name,
         u.role AS sender_role,
         m.body,
         m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.ticket_id = $1
       ORDER BY m.created_at ASC, m.id ASC`,
      [ticketId]
    );

    return res.status(200).json({ messages: result.rows });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load messages.' });
  }
});

// POST /api/tickets/:id/messages
router.post('/:id/messages', async (req, res) => {
  const client = await pool.connect();
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ error: 'Invalid ticket ID.' });
    }

    const ticket = await getAuthorizedTicket(ticketId, req.user, res);
    if (!ticket) return;

    const replyCheck = canReplyToTicket(ticket, req.user);
    if (!replyCheck.allowed) {
      return res.status(400).json({ error: replyCheck.reason });
    }

    const body = String(req.body.body ?? req.body.message ?? '').trim();
    if (!body) {
      return res.status(400).json({ error: 'Message body is required.' });
    }

    await client.query('BEGIN');

    const insertResult = await client.query(
      `INSERT INTO messages (ticket_id, sender_id, body)
       VALUES ($1, $2, $3)
       RETURNING id, ticket_id, sender_id, body, created_at`,
      [ticketId, req.user.id, body]
    );

    await client.query(
      'UPDATE tickets SET last_activity_at = NOW() WHERE id = $1',
      [ticketId]
    );

    const action = req.user.role === 'customer' ? 'customer_replied' : 'agent_replied';
    await logActivity(client, {
      ticketId,
      actorId: req.user.id,
      action,
      details: { message_id: insertResult.rows[0].id },
    });

    if (req.user.role === 'customer' && ticket.agent_id && ticket.agent_id !== req.user.id) {
      await createNotification(client, {
        userId: ticket.agent_id,
        ticketId,
        content: `New customer reply on ${ticket.ticket_number}.`,
      });
    } else if (req.user.role !== 'customer' && ticket.customer_id !== req.user.id) {
      await createNotification(client, {
        userId: ticket.customer_id,
        ticketId,
        content: `New support reply on ${ticket.ticket_number}.`,
      });
    }

    await client.query('COMMIT');

    const created = await pool.query(
      `SELECT
         m.id,
         m.ticket_id,
         m.sender_id,
         u.full_name AS sender_name,
         u.role AS sender_role,
         m.body,
         m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.id = $1`,
      [insertResult.rows[0].id]
    );

    return res.status(201).json({ message: created.rows[0] });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    return res.status(500).json({ error: 'Failed to send message.' });
  } finally {
    client.release();
  }
});

// GET /api/tickets/:id/notes (agent & admin only)
router.get('/:id/notes', authorize('agent', 'admin'), async (req, res) => {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ error: 'Invalid ticket ID.' });
    }

    const existing = await pool.query('SELECT id FROM tickets WHERE id = $1', [ticketId]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: 'Ticket not found.' });
    }

    const result = await pool.query(
      `SELECT
         n.id,
         n.ticket_id,
         n.author_id,
         u.full_name AS author_name,
         u.role AS author_role,
         n.content,
         n.created_at
       FROM internal_notes n
       JOIN users u ON u.id = n.author_id
       WHERE n.ticket_id = $1
       ORDER BY n.created_at ASC, n.id ASC`,
      [ticketId]
    );

    return res.status(200).json({ notes: result.rows });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load internal notes.' });
  }
});

// POST /api/tickets/:id/notes (agent & admin only)
router.post('/:id/notes', authorize('agent', 'admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ error: 'Invalid ticket ID.' });
    }

    const existing = await client.query('SELECT id FROM tickets WHERE id = $1', [ticketId]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: 'Ticket not found.' });
    }

    const content = String(req.body.content ?? req.body.note ?? '').trim();
    if (!content) {
      return res.status(400).json({ error: 'Note content is required.' });
    }

    await client.query('BEGIN');

    const insertResult = await client.query(
      `INSERT INTO internal_notes (ticket_id, author_id, content)
       VALUES ($1, $2, $3)
       RETURNING id, ticket_id, author_id, content, created_at`,
      [ticketId, req.user.id, content]
    );

    await client.query(
      'UPDATE tickets SET last_activity_at = NOW() WHERE id = $1',
      [ticketId]
    );

    await logActivity(client, {
      ticketId,
      actorId: req.user.id,
      action: 'internal_note_added',
      details: { note_id: insertResult.rows[0].id },
    });

    await client.query('COMMIT');

    const created = await pool.query(
      `SELECT
         n.id,
         n.ticket_id,
         n.author_id,
         u.full_name AS author_name,
         u.role AS author_role,
         n.content,
         n.created_at
       FROM internal_notes n
       JOIN users u ON u.id = n.author_id
       WHERE n.id = $1`,
      [insertResult.rows[0].id]
    );

    return res.status(201).json({ note: created.rows[0] });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    return res.status(500).json({ error: 'Failed to create internal note.' });
  } finally {
    client.release();
  }
});

// GET /api/tickets/:id/activity - Activity log for authorized ticket viewers
router.get('/:id/activity', async (req, res) => {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ error: 'Invalid ticket ID.' });
    }

    const ticket = await getAuthorizedTicket(ticketId, req.user, res);
    if (!ticket) return;

    const result = await pool.query(
      `SELECT
         a.id,
         a.ticket_id,
         a.actor_id,
         u.full_name AS actor_name,
         u.role AS actor_role,
         a.action,
         a.details,
         a.created_at
       FROM activity_logs a
       JOIN users u ON u.id = a.actor_id
       WHERE a.ticket_id = $1
       ORDER BY a.created_at ASC, a.id ASC`,
      [ticketId]
    );

    return res.status(200).json({ activity: result.rows });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load activity log.' });
  }
});

export default router;
