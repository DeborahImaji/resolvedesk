import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../services/api';

export default function NotificationsPage() {
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    let active = true;

    async function loadNotifications() {
      setLoading(true);
      setError('');

      try {
        const data = await apiRequest('/notifications');
        if (!active) return;
        const list = Array.isArray(data)
          ? data
          : data?.notifications ?? data?.data ?? [];
        setNotifications(list);
      } catch (err) {
        if (!active) return;
        setError(err?.message || 'Failed to load notifications.');
      } finally {
        if (active) setLoading(false);
      }
    }

    loadNotifications();
    return () => {
      active = false;
    };
  }, []);

  async function handleMarkRead(id) {
    setBusyId(id);
    setError('');

    try {
      await apiRequest(`/notifications/${encodeURIComponent(id)}/read`, {
        method: 'PATCH',
      });
      setNotifications((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, is_read: true, read_at: item.read_at || new Date().toISOString() } : item
        )
      );
    } catch (err) {
      setError(err?.message || 'Unable to mark notification as read.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main>
      <header>
        <h1>Notifications</h1>
        <nav aria-label="Primary">
          <Link to="/tickets">Back to Tickets</Link>
        </nav>
      </header>

      {loading && <p>Loading notifications...</p>}
      {error && <p role="alert">{error}</p>}

      {!loading && !error && notifications.length === 0 && (
        <p>No notifications yet.</p>
      )}

      {!loading && !error && notifications.length > 0 && (
        <ul>
          {notifications.map((item) => {
            const isRead = Boolean(item.is_read || item.read_at);
            return (
              <li key={item.id}>
                <p>{item.message ?? item.body ?? item.title}</p>
                {item.ticket_id && (
                  <Link to={`/tickets/${item.ticket_id}`}>Open Ticket</Link>
                )}
                {!isRead && (
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => handleMarkRead(item.id)}
                  >
                    {busyId === item.id ? 'Marking...' : 'Mark as read'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
