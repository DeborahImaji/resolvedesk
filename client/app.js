const TOKEN_KEY = 'resolvedesk_token';
let currentUser = null;
let allTickets = [];
let activeFilter = 'ALL';
let activeTicketId = null;
let activeTicket = null;
let notificationsList = [];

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

function isStaffRole(role) {
  return role === 'agent' || role === 'admin';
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
  const byStatus = (status) => allTickets.filter((t) => t.status === status).length;
  document.getElementById('count-all').textContent = String(allTickets.length);
  document.getElementById('count-new').textContent = String(byStatus('New'));
  document.getElementById('count-open').textContent = String(byStatus('Open'));
  document.getElementById('count-progress').textContent = String(byStatus('In Progress'));
  document.getElementById('count-awaiting').textContent = String(byStatus('Awaiting Customer'));
  document.getElementById('count-resolved').textContent = String(byStatus('Resolved'));
  document.getElementById('count-closed').textContent = String(byStatus('Closed'));
}

function renderTickets() {
  updateCounts();
  const grid = document.getElementById('tickets-grid');
  const filtered =
    activeFilter === 'ALL'
      ? allTickets
      : allTickets.filter((t) => t.status === activeFilter);

  if (filtered.length === 0) {
    grid.innerHTML = '<p class="app-subtitle">No tickets match this filter yet.</p>';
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
  const search = document.getElementById('ticket-search')?.value.trim() || '';
  const query = search ? `?search=${encodeURIComponent(search)}` : '';
  try {
    const data = await apiRequest(`/api/tickets${query}`);
    allTickets = data.tickets || [];
    renderTickets();
  } catch (err) {
    errEl.textContent = err.message;
  }
}

async function loadNotifications() {
  const errEl = document.getElementById('notifications-error');
  errEl.textContent = '';
  try {
    const data = await apiRequest('/api/notifications');
    notificationsList = data.notifications || [];
    document.getElementById('notif-unread-count').textContent = String(data.unread_count ?? 0);

    const listEl = document.getElementById('notifications-list');
    if (!notificationsList.length) {
      listEl.innerHTML = '<p class="app-subtitle">No notifications yet.</p>';
      return;
    }

    listEl.innerHTML = notificationsList
      .map(
        (n) => `
        <div class="message-item">
          <div class="message-meta">
            <strong>${n.is_read ? 'Read' : 'Unread'}</strong>
            ${n.ticket_number ? `· ${escapeHtml(n.ticket_number)}` : ''}
          </div>
          <div class="message-body">${escapeHtml(n.content)}</div>
          ${
            n.is_read
              ? ''
              : `<button type="button" class="btn btn-pill-secondary btn-sm mark-read-btn" data-id="${n.id}" style="margin-top: 6px;">Mark read</button>`
          }
        </div>
      `
      )
      .join('');

    listEl.querySelectorAll('.mark-read-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiRequest(`/api/notifications/${btn.dataset.id}/read`, { method: 'PATCH' });
        await loadNotifications();
      });
    });
  } catch (err) {
    errEl.textContent = err.message;
  }
}

async function openTicket(ticketId) {
  activeTicketId = ticketId;
  const errEl = document.getElementById('thread-error');
  errEl.textContent = '';

  try {
    const staff = isStaffRole(currentUser?.role);
    const requests = [
      apiRequest(`/api/tickets/${ticketId}`),
      apiRequest(`/api/tickets/${ticketId}/messages`),
      apiRequest(`/api/tickets/${ticketId}/activity`),
    ];
    if (staff) {
      requests.push(apiRequest(`/api/tickets/${ticketId}/notes`));
    }

    const results = await Promise.all(requests);
    const ticket = results[0].ticket || results[0];
    const messages = results[1].messages || [];
    const activity = results[2].activity || [];
    const notes = staff ? results[3].notes || [] : [];

    activeTicket = ticket;
    document.getElementById('thread-panel').classList.remove('hidden');
    document.getElementById('thread-title').textContent =
      `${ticket.ticket_number || `#${ticket.id}`} · ${ticket.subject}`;
    document.getElementById('thread-description').textContent = ticket.description || '';
    document.getElementById('thread-meta').textContent =
      `Status: ${ticket.status} · Priority: ${ticket.priority} · Customer: ${ticket.customer_name || ''}`;

    const staffControls = document.getElementById('staff-controls');
    const notesSection = document.getElementById('internal-notes-section');

    if (staff) {
      staffControls.classList.remove('hidden');
      notesSection.classList.remove('hidden');
      document.getElementById('thread-status-select').value = ticket.status;
      document.getElementById('thread-priority-select').value = ticket.priority;

      const notesEl = document.getElementById('notes-list');
      notesEl.innerHTML = notes.length
        ? notes
            .map(
              (note) => `
              <div class="message-item">
                <div class="message-meta">
                  <strong>${escapeHtml(note.author_name || 'Staff')}</strong>
                  ${note.author_role ? `(${escapeHtml(note.author_role)})` : ''}
                </div>
                <div class="message-body">${escapeHtml(note.content)}</div>
              </div>
            `
            )
            .join('')
        : '<p class="app-subtitle">No internal notes yet.</p>';
    } else {
      staffControls.classList.add('hidden');
      notesSection.classList.add('hidden');
      document.getElementById('notes-list').innerHTML = '';
    }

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

    const activityEl = document.getElementById('activity-list');
    activityEl.innerHTML = activity.length
      ? activity
          .map(
            (item) => `
          <div class="message-item">
            <div class="message-meta">
              <strong>${escapeHtml(item.action)}</strong> by ${escapeHtml(item.actor_name || 'System')}
            </div>
            <div class="message-body">${escapeHtml(item.details ? JSON.stringify(item.details) : '')}</div>
          </div>
        `
          )
          .join('')
      : '<p class="app-subtitle">No activity recorded yet.</p>';

    renderTickets();
  } catch (err) {
    errEl.textContent = err.message;
  }
}

async function loadAdminData() {
  if (currentUser?.role !== 'admin') return;
  const errEl = document.getElementById('admin-error');
  errEl.textContent = '';

  try {
    const [usersRes, catsRes, analyticsRes] = await Promise.all([
      apiRequest('/api/admin/users'),
      apiRequest('/api/admin/categories'),
      apiRequest('/api/admin/analytics'),
    ]);

    const users = usersRes.users || [];
    const categories = catsRes.categories || [];
    const analytics = analyticsRes || {};

    document.getElementById('admin-analytics-box').innerHTML = `
      <div class="message-item">
        <div class="message-meta"><strong>Live SQL Analytics</strong></div>
        <div class="message-body">
          Avg Resolution Hours: <strong>${escapeHtml(String(analytics.resolution_metrics?.avg_resolution_hours ?? 'N/A'))}</strong>
          · Resolved Total: <strong>${escapeHtml(String(analytics.resolution_metrics?.resolved_total ?? 0))}</strong>
          · Categories: <strong>${analytics.by_category?.length ?? 0}</strong>
          · Tracked Agents: <strong>${analytics.per_agent?.length ?? 0}</strong>
        </div>
      </div>
    `;

    const usersEl = document.getElementById('admin-users-list');
    usersEl.innerHTML = users
      .map(
        (u) => `
        <div class="message-item">
          <div class="message-meta">
            <strong>${escapeHtml(u.full_name)}</strong> (${escapeHtml(u.email)}) · ${escapeHtml(u.role)}
            · ${u.is_active ? 'Active' : 'Inactive'}
          </div>
          ${
            u.id === currentUser.id
              ? ''
              : `<button type="button" class="btn btn-pill-secondary btn-sm toggle-user-btn" data-id="${u.id}" data-active="${!u.is_active}" style="margin-top: 6px;">
                   ${u.is_active ? 'Deactivate' : 'Activate'}
                 </button>`
          }
        </div>
      `
      )
      .join('');

    usersEl.querySelectorAll('.toggle-user-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiRequest(`/api/admin/users/${btn.dataset.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ is_active: btn.dataset.active === 'true' }),
        });
        await loadAdminData();
      });
    });

    const catsEl = document.getElementById('admin-categories-list');
    catsEl.innerHTML = categories
      .map(
        (c) => `
        <div class="message-item">
          <div class="message-meta">
            <strong>${escapeHtml(c.name)}</strong> · ${c.is_active ? 'Active' : 'Inactive'}
          </div>
          <div class="message-body">${escapeHtml(c.description || '')}</div>
        </div>
      `
      )
      .join('');
  } catch (err) {
    errEl.textContent = err.message;
  }
}

function showWorkspace(user) {
  currentUser = user;
  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');
  document.getElementById('session-controls').classList.remove('hidden');
  document.getElementById('user-pill').textContent = `${user.full_name} · ${user.role}`;

  const adminPanel = document.getElementById('admin-panel');
  if (user.role === 'admin') {
    adminPanel.classList.remove('hidden');
    loadAdminData();
  } else {
    adminPanel.classList.add('hidden');
  }

  loadTickets();
  loadNotifications();
}

function showLogin() {
  currentUser = null;
  activeTicketId = null;
  activeTicket = null;
  allTickets = [];
  notificationsList = [];
  setToken('');
  document.getElementById('app-view').classList.add('hidden');
  document.getElementById('thread-panel').classList.add('hidden');
  document.getElementById('notifications-panel').classList.add('hidden');
  document.getElementById('admin-panel').classList.add('hidden');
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

document.getElementById('ticket-search').addEventListener('input', () => {
  loadTickets();
});

document.getElementById('notif-toggle-btn').addEventListener('click', () => {
  const panel = document.getElementById('notifications-panel');
  panel.classList.toggle('hidden');
  if (!panel.classList.contains('hidden')) {
    loadNotifications();
  }
});

document.getElementById('mark-all-read-btn').addEventListener('click', async () => {
  await apiRequest('/api/notifications/read-all', { method: 'PATCH' });
  await loadNotifications();
});

document.getElementById('save-ticket-meta-btn').addEventListener('click', async () => {
  if (!activeTicketId || !activeTicket) return;
  const errEl = document.getElementById('thread-error');
  errEl.textContent = '';

  try {
    const status = document.getElementById('thread-status-select').value;
    const priority = document.getElementById('thread-priority-select').value;
    const payload = {};
    if (status !== activeTicket.status) payload.status = status;
    if (priority !== activeTicket.priority) payload.priority = priority;
    if (!Object.keys(payload).length) return;

    await apiRequest(`/api/tickets/${activeTicketId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    await Promise.all([openTicket(activeTicketId), loadTickets(), loadNotifications()]);
  } catch (err) {
    errEl.textContent = err.message;
  }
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
    await Promise.all([openTicket(activeTicketId), loadNotifications()]);
  } catch (err) {
    errEl.textContent = err.message;
  }
});

document.getElementById('note-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activeTicketId) return;
  const errEl = document.getElementById('thread-error');
  errEl.textContent = '';

  try {
    const input = document.getElementById('note-content');
    const content = input.value.trim();
    if (!content) return;
    await apiRequest(`/api/tickets/${activeTicketId}/notes`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
    input.value = '';
    await openTicket(activeTicketId);
  } catch (err) {
    errEl.textContent = err.message;
  }
});

document.getElementById('create-user-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('admin-error');
  errEl.textContent = '';
  try {
    await apiRequest('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        full_name: document.getElementById('admin-user-name').value.trim(),
        email: document.getElementById('admin-user-email').value.trim(),
        password: document.getElementById('admin-user-password').value,
        role: document.getElementById('admin-user-role').value,
      }),
    });
    e.target.reset();
    document.getElementById('admin-user-password').value = 'Password123';
    await loadAdminData();
  } catch (err) {
    errEl.textContent = err.message;
  }
});

document.getElementById('create-category-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('admin-error');
  errEl.textContent = '';
  try {
    await apiRequest('/api/admin/categories', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('admin-cat-name').value.trim(),
        description: document.getElementById('admin-cat-desc').value.trim(),
      }),
    });
    e.target.reset();
    await loadAdminData();
  } catch (err) {
    errEl.textContent = err.message;
  }
});

document.getElementById('refresh-admin-btn').addEventListener('click', loadAdminData);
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
