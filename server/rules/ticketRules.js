export const ALLOWED_TRANSITIONS = {
  New: ['Open', 'In Progress', 'Closed'],
  Open: ['In Progress', 'Awaiting Customer', 'Resolved', 'Closed'],
  'In Progress': ['Awaiting Customer', 'Resolved', 'Open'],
  'Awaiting Customer': ['In Progress', 'Open', 'Resolved', 'Closed'],
  Resolved: ['Closed', 'Open'],
  Closed: ['Open'],
};

export function isValidStatusTransition(currentStatus, nextStatus) {
  if (currentStatus === nextStatus) return true;
  const allowed = ALLOWED_TRANSITIONS[currentStatus] || [];
  return allowed.includes(nextStatus);
}

export function canReplyToTicket(ticket, user) {
  if (!ticket || !user) return { allowed: false, reason: 'Unauthorized.' };
  if (ticket.status === 'Closed' && user.role !== 'admin') {
    return {
      allowed: false,
      reason: 'Ticket is closed. Reopen the ticket before posting new replies.',
    };
  }
  return { allowed: true };
}

export async function formatNextTicketNumber(db) {
  const result = await db.query(
    `SELECT COALESCE(MAX(CAST(SUBSTRING(ticket_number FROM '(\\d+)$') AS INTEGER)), 0) + 1 AS next_num
     FROM tickets
     WHERE ticket_number ~ '^RD-\\d+$'`
  );
  const nextNum = Number(result.rows[0]?.next_num || 1);
  return `RD-${String(nextNum).padStart(5, '0')}`;
}
