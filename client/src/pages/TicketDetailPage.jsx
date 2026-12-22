import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../services/api';

const STATUS_OPTIONS = ['open', 'in_progress', 'resolved', 'closed'];

export default function TicketDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();

  const [ticket, setTicket] = useState(null);
  const [messages, setMessages] = useState([]);
  const [statusDraft, setStatusDraft] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);

  async function loadDetail(cancelledRef) {
    setLoading(true);
    setError('');

    try {
      const data = await apiRequest(`/tickets/${encodeURIComponent(id)}`);
      if (cancelledRef.current) return;

      const resolvedTicket = data?.ticket ?? data;
      const resolvedMessages =
        data?.messages ?? resolvedTicket?.messages ?? data?.replies ?? [];

      setTicket(resolvedTicket);
      setMessages(Array.isArray(resolvedMessages) ? resolvedMessages : []);
      setStatusDraft(resolvedTicket?.status || 'open');
    } catch (err) {
      if (cancelledRef.current) return;
      setError(err?.message || 'Unable to load ticket.');
    } finally {
      if (!cancelledRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    const cancelledRef = { current: false };
    loadDetail(cancelledRef);
    return () => {
      cancelledRef.current = true;
    };
  }, [id]);

  async function handleStatusUpdate(e) {
    e.preventDefault();
    setActionError('');
    setSavingStatus(true);

    try {
      const data = await apiRequest(`/tickets/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        body: { status: statusDraft },
      });
      const updated = data?.ticket ?? data;
      setTicket((prev) => ({ ...prev, ...updated, status: updated?.status ?? statusDraft }));
    } catch (err) {
      setActionError(err?.message || 'Unable to update ticket status.');
    } finally {
      setSavingStatus(false);
    }
  }

  async function handleReplySubmit(e) {
    e.preventDefault();
    const trimmed = replyBody.trim();
    if (!trimmed) return;

    setActionError('');
    setSendingReply(true);

    try {
      const data = await apiRequest(`/tickets/${encodeURIComponent(id)}/messages`, {
        method: 'POST',
        body: { body: trimmed },
      });
      const createdMessage = data?.message ?? data?.reply ?? data;
      if (createdMessage && typeof createdMessage === 'object') {
        setMessages((prev) => [...prev, createdMessage]);
      }
      setReplyBody('');
    } catch (err) {
      setActionError(err?.message || 'Unable to post reply.');
    } finally {
      setSendingReply(false);
    }
  }

  const isClosed = ticket?.status === 'closed';
  const canReply = !isClosed || user?.role === 'admin';

  return (
    <main>
      <header>
        <h1>
          {ticket?.ticket_number || (id ? `Ticket #${id}` : 'Ticket Detail')}
        </h1>
        <nav aria-label="Primary">
          <Link to="/tickets">Back to Tickets</Link>
          <Link to="/notifications">Notifications</Link>
        </nav>
      </header>

      {loading && <p>Loading ticket...</p>}
      {error && <p role="alert">{error}</p>}
      {actionError && <p role="alert">{actionError}</p>}

      {!loading && !error && ticket && (
        <>
          <section aria-label="Ticket Summary">
            <h2>{ticket.subject}</h2>
            <p>
              Status: <strong>{ticket.status}</strong>
              {ticket.priority && <> | Priority: {ticket.priority}</>}
              {ticket.category && <> | Category: {ticket.category}</>}
            </p>
            {ticket.description && <p>{ticket.description}</p>}
          </section>

          {user?.role === 'admin' && (
            <section aria-label="Workflow Controls">
              <form onSubmit={handleStatusUpdate}>
                <label>
                  Update status
                  <select
                    value={statusDraft}
                    onChange={(e) => setStatusDraft(e.target.value)}
                  >
                    {STATUS_OPTIONS.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" disabled={savingStatus}>
                  {savingStatus ? 'Saving...' : 'Update Status'}
                </button>
              </form>
            </section>
          )}

          <section aria-label="Conversation">
            <h2>Messages</h2>
            {messages.length === 0 ? (
              <p>No replies yet.</p>
            ) : (
              <ul>
                {messages.map((msg, index) => (
                  <li key={msg.id ?? index}>
                    <strong>{msg.author_name || msg.sender_name || msg.author_role || 'User'}</strong>
                    {msg.created_at && <span> — {msg.created_at}</span>}
                    <p>{msg.body ?? msg.message ?? msg.content}</p>
                  </li>
                ))}
              </ul>
            )}

            {canReply ? (
              <form onSubmit={handleReplySubmit}>
                <label>
                  Add a reply
                  <textarea
                    rows={4}
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    required
                  />
                </label>
                <button type="submit" disabled={sendingReply}>
                  {sendingReply ? 'Sending...' : 'Send Reply'}
                </button>
              </form>
            ) : (
              <p>This ticket is closed. Only an admin can post replies or reopen it.</p>
            )}
          </section>
        </>
      )}
    </main>
  );
}
