import express from 'express';
import pool from '../db/pool.js';
import requireAuth from '../middleware/auth.js';

const router = express.Router();
router.use(requireAuth);

function parsePositiveInt(value) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

// GET /api/notifications - List current user's notifications + unread count
router.get('/', async (req, res) => {
  try {
    const onlyUnread = String(req.query.unread || '').toLowerCase() === 'true';

    const listResult = await pool.query(
      `SELECT
         n.id,
         n.user_id,
         n.ticket_id,
         t.ticket_number,
         n.content,
         n.is_read,
         n.created_at
       FROM notifications n
       LEFT JOIN tickets t ON t.id = n.ticket_id
       WHERE n.user_id = $1
         ${onlyUnread ? 'AND n.is_read = FALSE' : ''}
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT 100`,
      [req.user.id]
    );

    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS unread_count
       FROM notifications
       WHERE user_id = $1 AND is_read = FALSE`,
      [req.user.id]
    );

    return res.status(200).json({
      notifications: listResult.rows,
      unread_count: countResult.rows[0]?.unread_count ?? 0,
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load notifications.' });
  }
});

// PATCH /api/notifications/read-all - Mark all of current user's notifications as read
router.patch('/read-all', async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE notifications
       SET is_read = TRUE
       WHERE user_id = $1 AND is_read = FALSE`,
      [req.user.id]
    );

    return res.status(200).json({ updated_count: result.rowCount ?? 0 });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to mark notifications as read.' });
  }
});

// PATCH /api/notifications/:id/read - Mark one notification as read
router.patch('/:id/read', async (req, res) => {
  try {
    const notifId = parsePositiveInt(req.params.id);
    if (!notifId) {
      return res.status(400).json({ error: 'Invalid notification ID.' });
    }

    const result = await pool.query(
      `UPDATE notifications
       SET is_read = TRUE
       WHERE id = $1 AND user_id = $2
       RETURNING id, user_id, ticket_id, content, is_read, created_at`,
      [notifId, req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Notification not found.' });
    }

    return res.status(200).json({ notification: result.rows[0] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update notification.' });
  }
});

export default router;
