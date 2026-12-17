export async function logActivity(db, { ticketId, actorId, action, details = null }) {
  await db.query(
    `INSERT INTO activity_logs (ticket_id, actor_id, action, details)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [ticketId, actorId, action, details ? JSON.stringify(details) : null]
  );
}

export async function createNotification(db, { userId, ticketId = null, content }) {
  if (!userId || !content) return;
  await db.query(
    `INSERT INTO notifications (user_id, ticket_id, content)
     VALUES ($1, $2, $3)`,
    [userId, ticketId, content]
  );
}
