import express from 'express';
import pool from '../db/pool.js';
import requireAuth from '../middleware/auth.js';
import authorize from '../middleware/authorize.js';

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

function generateTicketNumber() {
  const rand = Math.floor(100000 + Math.random() * 900000);
  return `TKT-${rand}`;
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
      const catCheck = await pool.query('SELECT id FROM categories WHERE id = $1', [categoryId]);
      if (catCheck.rows.length === 0) {
        return res.status(400).json({ error: 'Category not found.' });
      }
    } else {
      const defaultCat = await pool.query('SELECT id FROM categories ORDER BY id ASC LIMIT 1');
      categoryId = defaultCat.rows[0]?.id ?? null;
      if (!categoryId) {
        return res.status(400).json({ error: 'No ticket category available.' });
      }
    }

    const ticketNumber = generateTicketNumber();

    const insertResult = await pool.query(
      `INSERT INTO tickets (ticket_number, subject, description, status, priority, category_id, customer_id, last_activity_at)
       VALUES ($1, $2, $3, 'New', $4, $5, $6, NOW())
       RETURNING id`,
      [ticketNumber, subject, description, priority, categoryId, req.user.id]
    );

    const created = await pool.query(`${TICKET_SELECT} WHERE t.id = $1`, [insertResult.rows[0].id]);
    return res.status(201).json({ ticket: created.rows[0] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to create ticket.' });
  }
});

// GET /api/tickets - List tickets (scoped by role + optional filters)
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
router.patch('/:id', authorize('agent', 'admin'), async (req, res) => {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ error: 'Invalid ticket ID.' });
    }

    const existing = await pool.query('SELECT id FROM tickets WHERE id = $1', [ticketId]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: 'Ticket not found.' });
    }

    const updates = [];
    const values = [];
    let idx = 1;

    if (req.body.status !== undefined) {
      const status = normalizeStatus(req.body.status);
      if (!status) {
        return res.status(400).json({ error: 'Invalid status value.' });
      }
      updates.push(`status = $${idx++}`);
      values.push(status);

      if (status === 'Resolved') {
        updates.push(`resolved_at = COALESCE(resolved_at, NOW())`);
      } else {
        updates.push(`resolved_at = NULL`);
      }
    }

    if (req.body.priority !== undefined) {
      const priority = normalizePriority(req.body.priority);
      if (!priority) {
        return res.status(400).json({ error: 'Invalid priority value.' });
      }
      updates.push(`priority = $${idx++}`);
      values.push(priority);
    }

    const rawAgent = req.body.agent_id ?? req.body.agentId ?? req.body.assigned_to ?? req.body.assignedTo;
    if (rawAgent !== undefined) {
      if (rawAgent === null || rawAgent === '') {
        updates.push(`agent_id = NULL`);
      } else {
        const agentId = parsePositiveInt(rawAgent);
        if (!agentId) {
          return res.status(400).json({ error: 'Invalid agent_id user ID.' });
        }
        const userCheck = await pool.query(
          `SELECT id FROM users WHERE id = $1 AND role IN ('agent', 'admin')`,
          [agentId]
        );
        if (userCheck.rows.length === 0) {
          return res.status(400).json({ error: 'Assignee must be an active agent or admin.' });
        }
        updates.push(`agent_id = $${idx++}`);
        values.push(agentId);
      }
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No valid ticket fields provided.' });
    }

    updates.push(`last_activity_at = NOW()`);
    values.push(ticketId);

    await pool.query(
      `UPDATE tickets SET ${updates.join(', ')} WHERE id = $${idx}`,
      values
    );

    const updated = await pool.query(`${TICKET_SELECT} WHERE t.id = $1`, [ticketId]);
    return res.status(200).json({ ticket: updated.rows[0] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update ticket.' });
  }
});

export default router;
