import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../services/api';

const STATUS_OPTIONS = ['open', 'in_progress', 'resolved', 'closed'];

export default function AdminPage() {
  const [tickets, setTickets] = useState([]);
  const [draftStatuses, setDraftStatuses] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    let active = true;

    async function loadAdminTickets() {
      setLoading(true);
      setError('');

      try {
        const data = await apiRequest('/tickets');
        if (!active) return;

        const list = Array.isArray(data) ? data : data?.tickets ?? data?.data ?? [];
        setTickets(list);

        const initialDrafts = {};
        for (const ticket of list) {
          initialDrafts[ticket.id] = ticket.status;
        }
        setDraftStatuses(initialDrafts);
      } catch (err) {
        if (!active) return;
        setError(err?.message || 'Failed to load tickets for admin console.');
      } finally {
        if (active) setLoading(false);
      }
    }

    loadAdminTickets();
    return () => {
      active = false;
    };
  }, []);

  async function handleStatusSave(ticketId) {
    const nextStatus = draftStatuses[ticketId];
    if (!nextStatus) return;

    setBusyId(ticketId);
    setError('');

    try {
      const data = await apiRequest(`/tickets/${encodeURIComponent(ticketId)}/status`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      const updated = data?.ticket ?? data;
      const confirmedStatus = updated?.status ?? nextStatus;

      setTickets((prev) =>
        prev.map((ticket) =>
          ticket.id === ticketId ? { ...ticket, ...updated, status: confirmedStatus } : ticket
        )
      );
      setDraftStatuses((prev) => ({ ...prev, [ticketId]: confirmedStatus }));
    } catch (err) {
      setError(err?.message || 'Unable to update ticket status.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main>
      <header>
        <h1>Admin Console</h1>
        <nav aria-label="Primary">
          <Link to="/tickets">Tickets</Link>
          <Link to="/notifications">Notifications</Link>
        </nav>
      </header>

      {loading && <p>Loading admin queue...</p>}
      {error && <p role="alert">{error}</p>}

      {!loading && !error && tickets.length === 0 && (
        <p>No tickets in queue.</p>
      )}

      {!loading && !error && tickets.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Ticket</th>
              <th>Subject</th>
              <th>Current Status</th>
              <th>Update Status</th>
            </tr>
          </thead>
          <tbody>
            {tickets.map((ticket) => (
              <tr key={ticket.id}>
                <td>
                  <Link to={`/tickets/${ticket.id}`}>
                    {ticket.ticket_number || `#${ticket.id}`}
                  </Link>
                </td>
                <td>{ticket.subject}</td>
                <td>{ticket.status}</td>
                <td>
                  <select
                    aria-label={`Status for ${ticket.ticket_number || ticket.id}`}
                    value={draftStatuses[ticket.id] ?? ticket.status}
                    onChange={(e) =>
                      setDraftStatuses((prev) => ({
                        ...prev,
                        [ticket.id]: e.target.value,
                      }))
                    }
                  >
                    {STATUS_OPTIONS.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busyId === ticket.id}
                    onClick={() => handleStatusSave(ticket.id)}
                  >
                    {busyId === ticket.id ? 'Saving...' : 'Save'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
