-- ResolveDesk Seed Data (Categories & Demo Accounts)

INSERT INTO categories (name, description, is_active)
VALUES
  ('Technical issues', 'Bugs, errors, outages, and product malfunctions', TRUE),
  ('Billing and payments', 'Invoices, charges, refunds, and payment questions', TRUE),
  ('Account problems', 'Login, password, profile, and account access issues', TRUE),
  ('Product enquiries', 'Questions about features, plans, and capabilities', TRUE),
  ('General enquiries', 'General questions and non-specific support requests', TRUE),
  ('Other', 'Miscellaneous requests outside standard categories', TRUE)
ON CONFLICT (name) DO NOTHING;

-- Placeholder password hashes for local seed verification; replace or hash via auth endpoint in Step 2
INSERT INTO users (full_name, email, password_hash, role, is_active)
VALUES
  ('Demo Customer', 'customer@resolvedesk.local', 'seed_placeholder_customer_hash', 'customer', TRUE),
  ('Demo Agent', 'agent@resolvedesk.local', 'seed_placeholder_agent_hash', 'agent', TRUE),
  ('Demo Admin', 'admin@resolvedesk.local', 'seed_placeholder_admin_hash', 'admin', TRUE)
ON CONFLICT (email) DO NOTHING;
