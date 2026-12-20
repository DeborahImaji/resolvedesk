import express from 'express';
import pool from '../db/pool.js';
import requireAuth from '../middleware/auth.js';
import authorize from '../middleware/authorize.js';
import {
  formatNextTicketNumber,
  isValidStatusTransition,
} from '../rules/ticketRules.js';
import {
  logActivity,
  createNotification,
} from '../rules/auditLogger.js';

const router = express.Router();
router.use(requireAuth);

const PRIORITY_MAP = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

const STATUS_MAP = {
  new: 'New',
  open: 'Open',
  in_progress: 'In Progress',
  'in progress': 'In Progress',
  awaiting_customer: 'Awaiting Customer',
  'awaiting customer': 'Awaiting Customer',
  resolved: 'Resolved',
  closed: 'Closed',
};

function parsePositiveInt(value) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function normalizePriority(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const key = String(raw).trim().toLowerCase();
  return PRIORITY_MAP[key] || null;
}

function normalizeStatus(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const key = String(raw).trim().toLowerCase();
  return STATUS_MAP[key] || null;
}

const TICKET_SELECT = `
  SELECT
    t.id,
    t.ticket_number,
    t.subject,
    t.description,
    t.status,
    t.priority,
    t.category_id,
    c.name AS category_name,
    t.customer_id,
    cu.full_name AS customer_name,
    cu.email AS customer_email,
    t.agent_id,
    au.full_name AS agent_name,
    t.created_at,
    t.last_activity_at,
    t.resolved_at
  FROM tickets t
  LEFT JOIN categories c ON c.id = t.category_id
  JOIN users cu ON cu.id = t.customer_id
  LEFT JOIN users au ON au.id = t.agent_id
`;

// POST /api/tickets - Create a ticket
router.post('/', async (req, res) => {
  const client = await pool.connect();
  try {
    const body = req.body || {};
    const subject = String(body.subject ?? '').trim();
    const description = String(body.description ?? '').trim();
    const rawPriority = body.priority;
    const rawCategoryId = body.category_id ?? body.categoryId;

    if (subject.length < 3) {
      return res.status(400).json({ error: 'Subject must be at least 3 characters.' });
    }
    if (description.length < 5) {
      return res.status(400).json({ error: 'Description must be at least 5 characters.' });
    }

    const priority =
      rawPriority === undefined || rawPriority === null || String(rawPriority).trim() === ''
        ? 'Medium'
        : normalizePriority(rawPriority);
    if (!priority) {
      return res.status(400).json({ error: 'Invalid priority value.' });
    }

    let categoryId = null;
    if (rawCategoryId !== undefined && rawCategoryId !== null && String(rawCategoryId).trim() !== '') {
      categoryId = parsePositiveInt(rawCategoryId);
      if (!categoryId) {
        return res.status(400).json({ error: 'Invalid category_id.' });
      }
      const catCheck = await client.query(
        'SELECT id FROM categories WHERE id = $1 AND is_active = TRUE',
        [categoryId]
      );
      if (catCheck.rows.length === 0) {
        return res.status(400).json({ error: 'Category not found or inactive.' });
      }
    } else {
      const defaultCat = await client.query(
        'SELECT id FROM categories WHERE is_active = TRUE ORDER BY id ASC LIMIT 1'
      );
      categoryId = defaultCat.rows[0]?.id ?? null;
      if (!categoryId) {
        return res.status(400).json({ error: 'No active ticket category available.' });
      }
    }

    await client.query('BEGIN');

    const ticketNumber = await formatNextTicketNumber(client);

    const insertResult = await client.query(
      `INSERT INTO tickets (ticket_number, subject, description, status, priority, category_id, customer_id, last_activity_at)
       VALUES ($1, $2, $3, 'New', $4, $5, $6, NOW())
       RETURNING id, ticket_number`,
      [ticketNumber, subject, description, priority, categoryId, req.user.id]
    );

    const newTicketId = insertResult.rows[0].id;
    const createdTicketNumber = insertResult.rows[0].ticket_number;

    await logActivity(client, {
      ticketId: newTicketId,
      actorId: req.user.id,
      action: 'ticket_created',
      details: { ticket_number: createdTicketNumber, status: 'New', priority },
    });

    await client.query('COMMIT');

    const created = await pool.query(`${TICKET_SELECT} WHERE t.id = $1`, [newTicketId]);
    return res.status(201).json({ ticket: created.rows[0] });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    return res.status(500).json({ error: 'Failed to create ticket.' });
  } finally {
    client.release();
  }
});

// GET /api/tickets - List tickets (scoped by role + optional search/filters)
router.get('/', async (req, res) => {
  try {
    const conditions = [];
    const values = [];
    let idx = 1;

    if (req.user.role === 'customer') {
      conditions.push(`t.customer_id = $${idx++}`);
      values.push(req.user.id);
    }

    if (req.query.status) {
      const status = normalizeStatus(req.query.status);
      if (!status) {
        return res.status(400).json({ error: 'Invalid status filter.' });
      }
      conditions.push(`t.status = $${idx++}`);
      values.push(status);
    }

    if (req.query.priority) {
      const priority = normalizePriority(req.query.priority);
      if (!priority) {
        return res.status(400).json({ error: 'Invalid priority filter.' });
      }
      conditions.push(`t.priority = $${idx++}`);
      values.push(priority);
    }

    if (req.query.category_id) {
      const categoryId = parsePositiveInt(req.query.category_id);
      if (!categoryId) {
        return res.status(400).json({ error: 'Invalid category_id filter.' });
      }
      conditions.push(`t.category_id = $${idx++}`);
      values.push(categoryId);
    }

    if (req.query.search && String(req.query.search).trim() !== '') {
      const term = `%${String(req.query.search).trim()}%`;
      conditions.push(`(t.subject ILIKE $${idx} OR t.ticket_number ILIKE $${idx})`);
      values.push(term);
      idx++;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(
      `${TICKET_SELECT} ${whereClause} ORDER BY t.last_activity_at DESC, t.created_at DESC`,
      values
    );

    return res.status(200).json({ tickets: result.rows });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch tickets.' });
  }
});

// GET /api/tickets/:id - Fetch single ticket
router.get('/:id', async (req, res) => {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ error: 'Invalid ticket ID.' });
    }

    const result = await pool.query(`${TICKET_SELECT} WHERE t.id = $1`, [ticketId]);
    const ticket = result.rows[0];
    if (!ticket) {
      return res.status(404).json({ error: 'Ticket not found.' });
    }

    const canAccess =
      req.user.role === 'agent' ||
      req.user.role === 'admin' ||
      ticket.customer_id === req.user.id;

    if (!canAccess) {
      return res.status(403).json({ error: 'You do not have permission to view this ticket.' });
    }

    return res.status(200).json({ ticket });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch ticket.' });
  }
});

// PATCH /api/tickets/:id - Update status, priority, or assigned agent (agent/admin)
router.post('/:id/reopen', async (req, res) => {
  const client = await pool.connect();
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ error: "Invalid ticket ID." });
    }

    const existingRes = await client.query(
      `SELECT id, ticket_number, status, customer_id, agent_id
       FROM tickets WHERE id = $1`,
      [ticketId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return res.status(404).json({ error: "Ticket not found." });
    }

    const isOwner = existing.customer_id === req.user.id;
    const isAdmin = req.user.role === "admin";
    const isAgent = req.user.role === "agent";

    if (req.user.role === "customer" && !isOwner) {
      return res.status(403).json({ error: "Forbidden." });
    }

    if (existing.status === "Closed" && !isAdmin) {
      return res.status(403).json({
        error: "Only an administrator can reopen a closed ticket.",
      });
    }

    if (existing.status !== "Resolved" && existing.status !== "Closed") {
      return res.status(400).json({
        error: `Cannot reopen a ticket with status "${existing.status}".`,
      });
    }

    if (!isValidStatusTransition(existing.status, "Open")) {
      return res.status(400).json({
        error: `Cannot transition ticket from "${existing.status}" to "Open".`,
      });
    }

    await client.query("BEGIN");

    const updatedRes = await client.query(
      `UPDATE tickets
       SET status = 'Open', resolved_at = NULL, last_activity_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [ticketId]
    );

    await logActivity(client, {
      ticketId,
      actorId: req.user.id,
      action: "ticket_reopened",
      details: { from: existing.status, to: "Open" },
    });

    if (existing.agent_id && existing.agent_id !== req.user.id) {
      await createNotification(client, {
        userId: existing.agent_id,
        ticketId,
        content: `Ticket ${existing.ticket_number} was reopened by ${req.user.role}.`,
      });
    }

    if (existing.customer_id !== req.user.id) {
      await createNotification(client, {
        userId: existing.customer_id,
        ticketId,
        content: `Ticket ${existing.ticket_number} was reopened.`,
      });
    }

    await client.query("COMMIT");
    return res.json({ ticket: updatedRes.rows[0] });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("POST /api/tickets/:id/reopen error:", err);
    return res.status(500).json({ error: "Failed to reopen ticket." });
  } finally {
    client.release();
  }
});

router.patch('/:id', authorize('agent', 'admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ error: 'Invalid ticket ID.' });
    }

    const existingRes = await client.query(
      `SELECT id, ticket_number, status, priority, customer_id, agent_id
       FROM tickets WHERE id = $1`,
      [ticketId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return res.status(404).json({ error: 'Ticket not found.' });
    }

    const updates = [];
    const values = [];
    let idx = 1;

    let nextStatus = null;
    if (req.body.status !== undefined) {
      nextStatus = normalizeStatus(req.body.status);
      if (!nextStatus) {
        return res.status(400).json({ error: 'Invalid status value.' });
      }
      if (!isValidStatusTransition(existing.status, nextStatus)) {
        return res.status(400).json({
          error: `Cannot transition ticket from "${existing.status}" to "${nextStatus}".`,
        });
      }
      updates.push(`status = $${idx++}`);
      values.push(nextStatus);

      if (nextStatus === 'Resolved') {
        updates.push(`resolved_at = COALESCE(resolved_at, NOW())`);
      } else if (existing.status === 'Resolved' && nextStatus !== 'Closed') {
        updates.push(`resolved_at = NULL`);
      }
    }

    let nextPriority = null;
    if (req.body.priority !== undefined) {
      nextPriority = normalizePriority(req.body.priority);
      if (!nextPriority) {
        return res.status(400).json({ error: 'Invalid priority value.' });
      }
      updates.push(`priority = $${idx++}`);
      values.push(nextPriority);
    }

    const rawAgent = req.body.agent_id ?? req.body.agentId ?? req.body.assigned_to ?? req.body.assignedTo;
    let nextAgentId = existing.agent_id;
    let agentFieldChanged = false;

    if (rawAgent !== undefined) {
      agentFieldChanged = true;
      if (rawAgent === null || rawAgent === '') {
        nextAgentId = null;
        updates.push(`agent_id = NULL`);
      } else {
        const parsedAgentId = parsePositiveInt(rawAgent);
        if (!parsedAgentId) {
          return res.status(400).json({ error: 'Invalid agent_id user ID.' });
        }
        const userCheck = await client.query(
          `SELECT id, is_active FROM users WHERE id = $1 AND role IN ('agent', 'admin')`,
          [parsedAgentId]
        );
        if (userCheck.rows.length === 0) {
          return res.status(400).json({ error: 'Assignee must be an agent or admin.' });
        }
        if (!userCheck.rows[0].is_active) {
          return res.status(400).json({ error: 'Cannot assign ticket to an inactive agent.' });
        }
        nextAgentId = parsedAgentId;
        updates.push(`agent_id = $${idx++}`);
        values.push(parsedAgentId);
      }
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No valid ticket fields provided.' });
    }

    await client.query('BEGIN');

    updates.push(`last_activity_at = NOW()`);
    values.push(ticketId);

    await client.query(
      `UPDATE tickets SET ${updates.join(', ')} WHERE id = $${idx}`,
      values
    );

    if (nextStatus && nextStatus !== existing.status) {
      const action =
        nextStatus === 'Resolved'
          ? 'ticket_resolved'
          : nextStatus === 'Closed'
            ? 'ticket_closed'
            : existing.status === 'Closed' || existing.status === 'Resolved'
              ? 'ticket_reopened'
              : 'status_changed';

      await logActivity(client, {
        ticketId,
        actorId: req.user.id,
        action,
        details: { from: existing.status, to: nextStatus },
      });

      await createNotification(client, {
        userId: existing.customer_id,
        ticketId,
        content: `Ticket ${existing.ticket_number} status updated to "${nextStatus}".`,
      });
    }

    if (nextPriority && nextPriority !== existing.priority) {
      await logActivity(client, {
        ticketId,
        actorId: req.user.id,
        action: 'priority_changed',
        details: { from: existing.priority, to: nextPriority },
      });
    }

    if (agentFieldChanged && nextAgentId !== existing.agent_id) {
      await logActivity(client, {
        ticketId,
        actorId: req.user.id,
        action: existing.agent_id ? 'ticket_reassigned' : 'ticket_assigned',
        details: { from_agent_id: existing.agent_id, to_agent_id: nextAgentId },
      });

      if (nextAgentId && nextAgentId !== req.user.id) {
        await createNotification(client, {
          userId: nextAgentId,
          ticketId,
          content: `Ticket ${existing.ticket_number} has been assigned to you.`,
        });
      }
    }

    await client.query('COMMIT');

    const updated = await pool.query(`${TICKET_SELECT} WHERE t.id = $1`, [ticketId]);
    return res.status(200).json({ ticket: updated.rows[0] });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    return res.status(500).json({ error: 'Failed to update ticket.' });
  } finally {
    client.release();
  }
});

export default router;
