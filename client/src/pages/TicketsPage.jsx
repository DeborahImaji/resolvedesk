import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../services/api';

export default function TicketsPage() {
  const { user, logout } = useAuth();

  const [tickets, setTickets] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    async function loadTickets() {
      setLoading(true);
      setError('');

      try {
        const query = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
        const data = await apiRequest(`/tickets${query}`);
        if (!active) return;
        setTickets(Array.isArray(data) ? data : data?.tickets ?? data?.data ?? []);
      } catch (err) {
        if (!active) return;
        setError(err?.message || 'Failed to load tickets.');
      } finally {
        if (active) setLoading(false);
      }
    }

    loadTickets();
    return () => {
      active = false;
    };
  }, [statusFilter]);

  return (
    <main>
      <header>
        <h1>Tickets</h1>
        <nav aria-label="Primary">
          {user?.role === 'customer' && <Link to="/tickets/new">New Ticket</Link>}
          <Link to="/notifications">Notifications</Link>
          {user?.role === 'admin' && <Link to="/admin">Admin Console</Link>}
          <button type="button" onClick={logout}>
            Sign out
          </button>
        </nav>
      </header>

      <section aria-label="Filters">
        <label>
          Status
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All</option>
            <option value="open">Open</option>
            <option value="in_progress">In Progress</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>
        </label>
      </section>

      {loading && <p>Loading tickets...</p>}
      {error && <p role="alert">{error}</p>}

      {!loading && !error && tickets.length === 0 && (
        <p>No tickets found.</p>
      )}

      {!loading && !error && tickets.length > 0 && (
        <ul>
          {tickets.map((ticket) => (
            <li key={ticket.id}>
              <Link to={`/tickets/${ticket.id}`}>
                <strong>{ticket.ticket_number || `#${ticket.id}`}</strong> — {ticket.subject}
              </Link>
              <span> ({ticket.status})</span>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
