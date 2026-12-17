import express from 'express';
import bcrypt from 'bcryptjs';
import pool from '../db/pool.js';
import requireAuth from '../middleware/auth.js';
import authorize from '../middleware/authorize.js';
import { isValidStatusTransition } from '../rules/ticketRules.js';
import { logActivity, createNotification } from '../rules/auditLogger.js';

const router = express.Router();
router.use(requireAuth, authorize('admin'));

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

function normalizeStatus(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  return STATUS_MAP[String(raw).trim().toLowerCase()] || null;
}

function isValidEmail(email = '') {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim());
}

// GET /api/admin/users
router.get('/users', async (req, res) => {
  try {
    const roleFilter = req.query.role ? String(req.query.role).trim().toLowerCase() : null;
    const allowedRoles = ['customer', 'agent', 'admin'];

    if (roleFilter && !allowedRoles.includes(roleFilter)) {
      return res.status(400).json({ error: 'Invalid role filter.' });
    }

    const result = roleFilter
      ? await pool.query(
          `SELECT id, full_name, email, role, is_active, created_at
           FROM users
           WHERE role = $1
           ORDER BY created_at DESC, id DESC`,
          [roleFilter]
        )
      : await pool.query(
          `SELECT id, full_name, email, role, is_active, created_at
           FROM users
           ORDER BY created_at DESC, id DESC`
        );

    return res.status(200).json({ users: result.rows });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load users.' });
  }
});

// POST /api/admin/users - Create a new agent, customer, or admin account
router.post('/users', async (req, res) => {
  try {
    const fullName = String(req.body.full_name ?? req.body.fullName ?? '').trim();
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const password = String(req.body.password ?? '');
    const role = String(req.body.role ?? 'agent').trim().toLowerCase();

    if (fullName.length < 2) {
      return res.status(400).json({ error: 'Full name must be at least 2 characters.' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'A valid email address is required.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    if (!['customer', 'agent', 'admin'].includes(role)) {
      return res.status(400).json({ error: 'Invalid user role.' });
    }

    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const inserted = await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, $4, TRUE)
       RETURNING id, full_name, email, role, is_active, created_at`,
      [fullName, email, passwordHash, role]
    );

    return res.status(201).json({ user: inserted.rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    return res.status(500).json({ error: 'Failed to create user account.' });
  }
});

// PATCH /api/admin/users/:id/status - Activate or deactivate account (non-destructive)
router.patch('/users/:id/status', async (req, res) => {
  try {
    const userId = parsePositiveInt(req.params.id);
    if (!userId) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }
    if (typeof req.body.is_active !== 'boolean') {
      return res.status(400).json({ error: 'is_active must be a boolean.' });
    }
    if (userId === req.user.id && !req.body.is_active) {
      return res.status(400).json({ error: 'You cannot deactivate your own admin account.' });
    }

    const updated = await pool.query(
      `UPDATE users
       SET is_active = $1
       WHERE id = $2
       RETURNING id, full_name, email, role, is_active, created_at`,
      [req.body.is_active, userId]
    );

    if (updated.rows.length === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }

    return res.status(200).json({ user: updated.rows[0] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update account status.' });
  }
});

// GET /api/admin/categories
router.get('/categories', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, description, is_active
       FROM categories
       ORDER BY id ASC`
    );
    return res.status(200).json({ categories: result.rows });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch categories.' });
  }
});

// POST /api/admin/categories
router.post('/categories', async (req, res) => {
  try {
    const name = String(req.body.name ?? '').trim();
    const description =
      req.body.description === undefined || req.body.description === null
        ? null
        : String(req.body.description).trim();

    if (name.length < 2) {
      return res.status(400).json({ error: 'Category name must be at least 2 characters.' });
    }

    const inserted = await pool.query(
      `INSERT INTO categories (name, description, is_active)
       VALUES ($1, $2, TRUE)
       RETURNING id, name, description, is_active`,
      [name, description || null]
    );

    return res.status(201).json({ category: inserted.rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'A category with this name already exists.' });
    }
    return res.status(500).json({ error: 'Failed to create category.' });
  }
});

// PATCH /api/admin/categories/:id
router.patch('/categories/:id', async (req, res) => {
  try {
    const categoryId = parsePositiveInt(req.params.id);
    if (!categoryId) {
      return res.status(400).json({ error: 'Invalid category ID.' });
    }

    const updates = [];
    const values = [];
    let idx = 1;

    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim();
      if (name.length < 2) {
        return res.status(400).json({ error: 'Category name must be at least 2 characters.' });
      }
      updates.push(`name = $${idx++}`);
      values.push(name);
    }

    if (req.body.description !== undefined) {
      const desc = req.body.description === null ? null : String(req.body.description).trim();
      updates.push(`description = $${idx++}`);
      values.push(desc || null);
    }

    if (req.body.is_active !== undefined) {
      if (typeof req.body.is_active !== 'boolean') {
        return res.status(400).json({ error: 'is_active must be a boolean.' });
      }
      updates.push(`is_active = $${idx++}`);
      values.push(req.body.is_active);
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No valid category fields provided.' });
    }

    values.push(categoryId);
    const updated = await pool.query(
      `UPDATE categories
       SET ${updates.join(', ')}
       WHERE id = $${idx}
       RETURNING id, name, description, is_active`,
      values
    );

    if (updated.rows.length === 0) {
      return res.status(404).json({ error: 'Category not found.' });
    }

    return res.status(200).json({ category: updated.rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'A category with this name already exists.' });
    }
    return res.status(500).json({ error: 'Failed to update category.' });
  }
});

// POST /api/admin/tickets/bulk-status
router.post('/tickets/bulk-status', async (req, res) => {
  const client = await pool.connect();
  try {
    const rawIds = Array.isArray(req.body.ticket_ids) ? req.body.ticket_ids : [];
    const ticketIds = [...new Set(rawIds.map(parsePositiveInt).filter(Boolean))];
    const nextStatus = normalizeStatus(req.body.status);

    if (ticketIds.length === 0) {
      return res.status(400).json({ error: 'Provide at least one valid ticket ID.' });
    }
    if (!nextStatus) {
      return res.status(400).json({ error: 'Invalid target status.' });
    }

    const foundRes = await client.query(
      `SELECT id, ticket_number, status, customer_id
       FROM tickets
       WHERE id = ANY($1::int[])`,
      [ticketIds]
    );

    if (foundRes.rows.length !== ticketIds.length) {
      return res.status(404).json({ error: 'One or more tickets were not found.' });
    }

    for (const ticket of foundRes.rows) {
      if (!isValidStatusTransition(ticket.status, nextStatus)) {
        return res.status(400).json({
          error: `Ticket ${ticket.ticket_number} cannot transition from "${ticket.status}" to "${nextStatus}".`,
        });
      }
    }

    await client.query('BEGIN');

    for (const ticket of foundRes.rows) {
      if (ticket.status === nextStatus) continue;

      const resolvedClause =
        nextStatus === 'Resolved'
          ? 'resolved_at = COALESCE(resolved_at, NOW())'
          : ticket.status === 'Resolved' && nextStatus !== 'Closed'
            ? 'resolved_at = NULL'
            : 'resolved_at = resolved_at';

      await client.query(
        `UPDATE tickets
         SET status = $1, ${resolvedClause}, last_activity_at = NOW()
         WHERE id = $2`,
        [nextStatus, ticket.id]
      );

      await logActivity(client, {
        ticketId: ticket.id,
        actorId: req.user.id,
        action: 'bulk_status_updated',
        details: { from: ticket.status, to: nextStatus },
      });

      await createNotification(client, {
        userId: ticket.customer_id,
        ticketId: ticket.id,
        content: `Ticket ${ticket.ticket_number} status updated to "${nextStatus}".`,
      });
    }

    await client.query('COMMIT');

    return res.status(200).json({
      updated_count: foundRes.rows.length,
      status: nextStatus,
      ticket_ids: ticketIds,
    });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    return res.status(500).json({ error: 'Failed to perform bulk status update.' });
  } finally {
    client.release();
  }
});

// GET /api/admin/analytics - Live SQL aggregate metrics
router.get('/analytics', async (req, res) => {
  try {
    const [
      createdOverTime,
      resolvedOverTime,
      byCategory,
      byPriority,
      avgResolution,
      perAgent,
    ] = await Promise.all([
      pool.query(
        `SELECT DATE_TRUNC('day', created_at)::date AS day, COUNT(*)::int AS count
         FROM tickets
         GROUP BY 1
         ORDER BY 1 ASC`
      ),
      pool.query(
        `SELECT DATE_TRUNC('day', resolved_at)::date AS day, COUNT(*)::int AS count
         FROM tickets
         WHERE resolved_at IS NOT NULL
         GROUP BY 1
         ORDER BY 1 ASC`
      ),
      pool.query(
        `SELECT c.id AS category_id, c.name AS category_name, COUNT(t.id)::int AS count
         FROM categories c
         LEFT JOIN tickets t ON t.category_id = c.id
         GROUP BY c.id, c.name
         ORDER BY count DESC, c.name ASC`
      ),
      pool.query(
        `SELECT priority, COUNT(*)::int AS count
         FROM tickets
         GROUP BY priority
         ORDER BY count DESC, priority ASC`
      ),
      pool.query(
        `SELECT
           ROUND(
             AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)) / 3600.0)::numeric,
             2
           ) AS avg_resolution_hours,
           COUNT(*)::int AS resolved_total
         FROM tickets
         WHERE resolved_at IS NOT NULL`
      ),
      pool.query(
        `SELECT
           u.id AS agent_id,
           u.full_name AS agent_name,
           u.is_active,
           COUNT(t.id)::int AS total_assigned,
           COUNT(t.id) FILTER (WHERE t.status IN ('Resolved', 'Closed'))::int AS handled_resolved_or_closed
         FROM users u
         LEFT JOIN tickets t ON t.agent_id = u.id
         WHERE u.role IN ('agent', 'admin')
         GROUP BY u.id, u.full_name, u.is_active
         ORDER BY handled_resolved_or_closed DESC, u.full_name ASC`
      ),
    ]);

    return res.status(200).json({
      tickets_created_over_time: createdOverTime.rows,
      tickets_resolved_over_time: resolvedOverTime.rows,
      by_category: byCategory.rows,
      by_priority: byPriority.rows,
      resolution_metrics: avgResolution.rows[0] || {
        avg_resolution_hours: null,
        resolved_total: 0,
      },
      per_agent: perAgent.rows,
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to compute analytics.' });
  }
});

export default router;
