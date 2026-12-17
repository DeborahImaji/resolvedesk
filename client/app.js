const TOKEN_KEY = 'resolvedesk_token';
let allTickets = [];
let activeFilter = 'ALL';
let activeTicketId = null;

function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

function setToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function priorityPillClass(priority = '') {
  const normalized = String(priority).toLowerCase();
  if (normalized === 'urgent' || normalized === 'high') return 'pill-rose';
  if (normalized === 'low') return 'pill-mint';
  return 'pill-purple';
}

async function apiRequest(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const token = getToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function updateCounts() {
  document.getElementById('count-all').textContent = String(allTickets.length);
  document.getElementById('count-new').textContent = String(
    allTickets.filter((t) => t.status === 'New').length
  );
  document.getElementById('count-progress').textContent = String(
    allTickets.filter((t) => t.status === 'In Progress').length
  );
  document.getElementById('count-resolved').textContent = String(
    allTickets.filter((t) => t.status === 'Resolved').length
  );
}

function renderTickets() {
  updateCounts();
  const grid = document.getElementById('tickets-grid');
  const filtered =
    activeFilter === 'ALL'
      ? allTickets
      : allTickets.filter((t) => t.status === activeFilter);

  if (filtered.length === 0) {
    grid.innerHTML =
      '<p class="app-subtitle">No tickets match this filter yet.</p>';
    return;
  }

  grid.innerHTML = filtered
    .map(
      (ticket) => `
      <article class="ticket-card ${ticket.id === activeTicketId ? 'active' : ''}" data-id="${ticket.id}">
        <div>
          <div class="ticket-top">
            <span class="ticket-num">${escapeHtml(ticket.ticket_number || `#${ticket.id}`)}</span>
            <span class="pill ${priorityPillClass(ticket.priority)}">${escapeHtml(ticket.priority)}</span>
          </div>
          <h3 class="ticket-subject" style="margin-top: 8px;">${escapeHtml(ticket.subject)}</h3>
          <p class="ticket-excerpt" style="margin-top: 4px;">${escapeHtml(ticket.description || '')}</p>
        </div>

        <div class="ticket-meta-box">
          <span>Status: <strong>${escapeHtml(ticket.status)}</strong></span>
          <span>${escapeHtml(ticket.category_name || 'General')}</span>
        </div>

        <div class="ticket-footer">
          <span class="ticket-num">${escapeHtml(ticket.customer_name || '')}</span>
          <span class="btn btn-pill-primary btn-sm">Open thread</span>
        </div>
      </article>
    `
    )
    .join('');

  grid.querySelectorAll('.ticket-card').forEach((card) => {
    card.addEventListener('click', () => {
      openTicket(Number(card.dataset.id));
    });
  });
}

async function loadTickets() {
  const errEl = document.getElementById('tickets-error');
  errEl.textContent = '';
  try {
    const data = await apiRequest('/api/tickets');
    allTickets = data.tickets || [];
    renderTickets();
  } catch (err) {
    errEl.textContent = err.message;
  }
}

async function openTicket(ticketId) {
  activeTicketId = ticketId;
  const errEl = document.getElementById('thread-error');
  errEl.textContent = '';

  try {
    const [ticketRes, messagesRes] = await Promise.all([
      apiRequest(`/api/tickets/${ticketId}`),
      apiRequest(`/api/tickets/${ticketId}/messages`),
    ]);

    const ticket = ticketRes.ticket || ticketRes;
    const messages = messagesRes.messages || [];

    document.getElementById('thread-panel').classList.remove('hidden');
    document.getElementById('thread-title').textContent =
      `${ticket.ticket_number || `#${ticket.id}`} · ${ticket.subject}`;
    document.getElementById('thread-description').textContent =
      ticket.description || '';

    const listEl = document.getElementById('messages-list');
    listEl.innerHTML = messages.length
      ? messages
          .map(
            (msg) => `
          <div class="message-item">
            <div class="message-meta">
              <strong>${escapeHtml(msg.sender_name || 'User')}</strong>
              ${msg.sender_role ? `(${escapeHtml(msg.sender_role)})` : ''}
            </div>
            <div class="message-body">${escapeHtml(msg.body)}</div>
          </div>
        `
          )
          .join('')
      : '<p class="app-subtitle">No replies yet.</p>';

    renderTickets();
  } catch (err) {
    errEl.textContent = err.message;
  }
}

function showWorkspace(user) {
  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');
  document.getElementById('session-controls').classList.remove('hidden');
  document.getElementById('user-pill').textContent = `${user.full_name} · ${user.role}`;
  loadTickets();
}

function showLogin() {
  activeTicketId = null;
  allTickets = [];
  setToken('');
  document.getElementById('app-view').classList.add('hidden');
  document.getElementById('thread-panel').classList.add('hidden');
  document.getElementById('session-controls').classList.add('hidden');
  document.getElementById('login-view').classList.remove('hidden');
}

document.querySelectorAll('.demo-fill').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('login-email').value = btn.dataset.email;
    document.getElementById('login-password').value = 'Password123';
  });
});

document.querySelectorAll('.tab-pill').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab-pill').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    activeFilter = tab.dataset.filter;
    renderTickets();
  });
});

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('login-error');
  errEl.textContent = '';

  try {
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const data = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (data.token) setToken(data.token);
    showWorkspace(data.user);
  } catch (err) {
    errEl.textContent = err.message;
  }
});

document.getElementById('logout-btn').addEventListener('click', async () => {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } catch (_) {}
  showLogin();
});

document.getElementById('create-ticket-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('create-error');
  errEl.textContent = '';

  try {
    const subject = document.getElementById('ticket-subject').value.trim();
    const priority = document.getElementById('ticket-priority').value;
    const description = document.getElementById('ticket-description').value.trim();
    const created = await apiRequest('/api/tickets', {
      method: 'POST',
      body: JSON.stringify({ subject, priority, description }),
    });
    e.target.reset();
    await loadTickets();
    const createdId = created.ticket?.id || created.id;
    if (createdId) openTicket(createdId);
  } catch (err) {
    errEl.textContent = err.message;
  }
});

document.getElementById('message-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activeTicketId) return;
  const errEl = document.getElementById('thread-error');
  errEl.textContent = '';

  try {
    const input = document.getElementById('message-body');
    const body = input.value.trim();
    if (!body) return;
    await apiRequest(`/api/tickets/${activeTicketId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
    input.value = '';
    openTicket(activeTicketId);
  } catch (err) {
    errEl.textContent = err.message;
  }
});

document.getElementById('refresh-btn').addEventListener('click', loadTickets);

fetch('/api/health')
  .then((res) => res.json())
  .then((data) => {
    const pill = document.getElementById('health-pill');
    if (data.status === 'ok') {
      pill.textContent = 'API connected';
      pill.className = 'pill pill-mint';
    } else {
      pill.textContent = 'API degraded';
      pill.className = 'pill pill-rose';
    }
  })
  .catch(() => {
    const pill = document.getElementById('health-pill');
    pill.textContent = 'API offline';
    pill.className = 'pill pill-rose';
  });

if (getToken()) {
  apiRequest('/api/auth/me')
    .then((data) => showWorkspace(data.user))
    .catch(() => showLogin());
}
