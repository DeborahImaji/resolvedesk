import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiRequest } from '../services/api';

export default function NewTicketPage() {
  const navigate = useNavigate();

  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('general');
  const [priority, setPriority] = useState('normal');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const data = await apiRequest('/tickets', {
        method: 'POST',
        body: {
          subject: subject.trim(),
          category,
          priority,
          description: description.trim(),
        },
      });
      const createdId = data?.ticket?.id ?? data?.id;
      if (createdId) {
        navigate(`/tickets/${createdId}`, { replace: true });
      } else {
        navigate('/tickets', { replace: true });
      }
    } catch (err) {
      setError(err?.message || 'Unable to create ticket.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main>
      <header>
        <h1>New Ticket</h1>
        <nav aria-label="Primary">
          <Link to="/tickets">Back to Tickets</Link>
        </nav>
      </header>

      {error && <p role="alert">{error}</p>}

      <form onSubmit={handleSubmit}>
        <label>
          Subject
          <input
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            required
          />
        </label>
        <label>
          Category
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="general">General</option>
            <option value="billing">Billing</option>
            <option value="technical">Technical</option>
            <option value="account">Account</option>
          </select>
        </label>
        <label>
          Priority
          <select value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>
        </label>
        <label>
          Description
          <textarea
            rows={6}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
          />
        </label>
        <button type="submit" disabled={submitting}>
          {submitting ? 'Submitting...' : 'Create Ticket'}
        </button>
      </form>
    </main>
  );
}
