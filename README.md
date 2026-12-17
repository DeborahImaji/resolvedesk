# ResolveDesk

Full-stack customer support and ticket management application built with **Node.js**, **Express**, and **PostgreSQL** (hosted on Neon), featuring role-based access control (RBAC), state-machine ticket transitions, staff-only internal notes, in-app notifications, immutable activity logs, and SQL analytics[span_7](start_span)[span_7](end_span)[span_8](start_span)[span_8](end_span)[span_9](start_span)[span_9](end_span)[span_10](start_span)[span_10](end_span).

## Architecture Overview

- `server/db/` — PostgreSQL connection pool (`pool.js`), relational DDL schema & indexes (`schema.sql`), and seed data (`seed.sql`)[span_11](start_span)[span_11](end_span)[span_12](start_span)[span_12](end_span).
- `server/middleware/` — JWT/cookie session verification (`auth.js`) and role authorization guard (`authorize.js`)[span_13](start_span)[span_13](end_span)[span_14](start_span)[span_14](end_span)[span_15](start_span)[span_15](end_span).
- `server/rules/` — Ticket workflow state machine, reply lock rules, `RD-XXXXX` reference generator (`ticketRules.js`), and transactional audit/notification helpers (`auditLogger.js`)[span_16](start_span)[span_16](end_span)[span_17](start_span)[span_17](end_span)[span_18](start_span)[span_18](end_span)[span_19](start_span)[span_19](end_span).
- `server/routes/` — REST endpoints for authentication (`auth.js`), tickets (`tickets.js`), conversation messages/notes/activity (`ticketThread.js`), notifications (`notifications.js`), and admin operations/analytics (`admin.js`)[span_20](start_span)[span_20](end_span)[span_21](start_span)[span_21](end_span)[span_22](start_span)[span_22](end_span)[span_23](start_span)[span_23](end_span).
- `client/` — Browser interface (`index.html`, `styles.css`, `app.js`) wired to the API[span_24](start_span)[span_24](end_span).

## Roles & Access Control

- **Customer:** Registers with role locked to `customer`, submits tickets, views/searches/filters own tickets, posts public replies on open/active threads, and reads own notifications[span_25](start_span)[span_25](end_span). Blocked from internal notes, other customers' tickets, and admin routes[span_26](start_span)[span_26](end_span).
- **Support Agent:** Views tickets, searches/filters queue, updates ticket status/priority/assignment (inactive agents blocked), posts public replies, adds staff-only internal notes, and views activity logs[span_27](start_span)[span_27](end_span)[span_28](start_span)[span_28](end_span)[span_29](start_span)[span_29](end_span).
- **Administrator:** Full ticket access, creates/activates/deactivates users non-destructively (preserving historical tickets and audit logs), manages categories, runs bulk status updates, and views SQL analytics[span_30](start_span)[span_30](end_span)[span_31](start_span)[span_31](end_span)[span_32](start_span)[span_32](end_span).

## Setup & Running Locally

1. Install dependencies:
   ```bash
   npm install
cat << 'EOF' > README.md
# ResolveDesk

Full-stack customer support and ticket management application built with **Node.js**, **Express**, and **PostgreSQL** (hosted on Neon), featuring role-based access control (RBAC), state-machine ticket transitions, staff-only internal notes, in-app notifications, immutable activity logs, and SQL analytics.

## Architecture Overview

- `server/db/` — PostgreSQL connection pool (`pool.js`), relational DDL schema & indexes (`schema.sql`), and seed data (`seed.sql`).
- `server/middleware/` — JWT/cookie session verification (`auth.js`) and role authorization guard (`authorize.js`).
- `server/rules/` — Ticket workflow state machine, reply lock rules, `RD-XXXXX` reference generator (`ticketRules.js`), and transactional audit/notification helpers (`auditLogger.js`).
- `server/routes/` — REST endpoints for authentication (`auth.js`), tickets (`tickets.js`), conversation messages/notes/activity (`ticketThread.js`), notifications (`notifications.js`), and admin operations/analytics (`admin.js`).
- `client/` — Browser interface (`index.html`, `styles.css`, `app.js`) wired to the API.

## Roles & Access Control

- **Customer:** Registers with role locked to `customer`, submits tickets, views/searches/filters own tickets, posts public replies on open/active threads, and reads own notifications. Blocked from internal notes, other customers' tickets, and admin routes.
- **Support Agent:** Views tickets, searches/filters queue, updates ticket status/priority/assignment (inactive agents blocked), posts public replies, adds staff-only internal notes, and views activity logs.
- **Administrator:** Full ticket access, creates/activates/deactivates users non-destructively (preserving historical tickets and audit logs), manages categories, runs bulk status updates, and views SQL analytics.

## Setup & Running Locally

1. Install dependencies:

       npm install

2. Configure `.env` with `DATABASE_URL` and `JWT_SECRET`.
3. Apply `server/db/schema.sql` and `server/db/seed.sql` to your PostgreSQL database.
4. Run unit tests:

       npm test

5. Start the server during active testing (stop with `Ctrl + C` when finished):

       npm start

## Demo Accounts

- **Customer:** `customer@resolvedesk.local` / `Password123`
- **Agent:** `agent@resolvedesk.local` / `Password123`
- **Admin:** `admin@resolvedesk.local` / `Password123`
