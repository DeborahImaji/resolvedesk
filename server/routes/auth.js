import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import pool from '../db/pool.js';
import requireAuth from '../middleware/auth.js';

dotenv.config();

const router = express.Router();
const COOKIE_NAME = process.env.COOKIE_NAME || 'resolvedesk_token';
const TOKEN_EXPIRES_IN = '7d';

function signToken(userId) {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is not configured.');
  }
  return jwt.sign({ sub: userId }, process.env.JWT_SECRET, {
    expiresIn: TOKEN_EXPIRES_IN,
  });
}

function setAuthCookie(res, token) {
  const isProduction = process.env.NODE_ENV === 'production';
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: isProduction ? 'none' : 'lax',
    secure: isProduction,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

function isValidEmail(email = '') {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim());
}

// POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    const fullName = String(req.body.full_name ?? req.body.fullName ?? '').trim();
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const password = String(req.body.password ?? '');
    const confirmPassword = String(
      req.body.confirm_password ?? req.body.confirmPassword ?? ''
    );

    if (!fullName || fullName.length < 2) {
      return res.status(400).json({ error: 'Full name must be at least 2 characters.' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'A valid email address is required.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({ error: 'Password confirmation does not match.' });
    }

    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    // Role is strictly locked to 'customer' on public registration
    const insertResult = await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, 'customer', TRUE)
       RETURNING id, full_name, email, role, is_active, created_at`,
      [fullName, email, passwordHash]
    );

    const user = insertResult.rows[0];
    const token = signToken(user.id);
    setAuthCookie(res, token);

    return res.status(201).json({ user, token });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    return res.status(500).json({ error: 'Failed to register account.' });
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const password = String(req.body.password ?? '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const result = await pool.query(
      'SELECT id, full_name, email, password_hash, role, is_active, created_at FROM users WHERE email = $1',
      [email]
    );

    const user = result.rows[0];
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (!user.is_active) {
      return res.status(403).json({ error: 'This account has been deactivated.' });
    }

    const matches = await bcrypt.compare(password, user.password_hash);
    if (!matches) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const token = signToken(user.id);
    setAuthCookie(res, token);

    const { password_hash: _omitted, ...safeUser } = user;
    return res.status(200).json({ user: safeUser, token });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to sign in.' });
  }
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  const isProduction = process.env.NODE_ENV === 'production';
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: isProduction ? 'none' : 'lax',
    secure: isProduction,
    path: '/',
  });
  return res.status(200).json({ message: 'Logged out successfully.' });
});

// GET /api/auth/me
router.get('/me', requireAuth, (req, res) => {
  return res.status(200).json({ user: req.user });
});

// PATCH /api/auth/me
router.patch('/me', requireAuth, async (req, res) => {
  try {
    const updates = [];
    const values = [];
    let idx = 1;

    if (req.body.full_name !== undefined || req.body.fullName !== undefined) {
      const fullName = String(req.body.full_name ?? req.body.fullName).trim();
      if (fullName.length < 2) {
        return res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      }
      updates.push(`full_name = $${idx++}`);
      values.push(fullName);
    }

    if (req.body.email !== undefined) {
      const email = String(req.body.email).trim().toLowerCase();
      if (!isValidEmail(email)) {
        return res.status(400).json({ error: 'A valid email address is required.' });
      }
      const conflict = await pool.query(
        'SELECT id FROM users WHERE email = $1 AND id <> $2',
        [email, req.user.id]
      );
      if (conflict.rows.length > 0) {
        return res.status(409).json({ error: 'That email address is already in use.' });
      }
      updates.push(`email = $${idx++}`);
      values.push(email);
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No valid profile fields provided.' });
    }

    values.push(req.user.id);
    const result = await pool.query(
      `UPDATE users
       SET ${updates.join(', ')}
       WHERE id = $${idx}
       RETURNING id, full_name, email, role, is_active, created_at`,
      values
    );

    return res.status(200).json({ user: result.rows[0] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update profile.' });
  }
});

// PATCH /api/auth/me/password
router.patch('/me/password', requireAuth, async (req, res) => {
  try {
    const currentPassword = String(
      req.body.current_password ?? req.body.currentPassword ?? ''
    );
    const newPassword = String(req.body.new_password ?? req.body.newPassword ?? '');

    if (!currentPassword || !newPassword) {
      return res
        .status(400)
        .json({ error: 'Current password and new password are required.' });
    }
    if (newPassword.length < 8) {
      return res
        .status(400)
        .json({ error: 'New password must be at least 8 characters.' });
    }

    const result = await pool.query(
      'SELECT password_hash FROM users WHERE id = $1',
      [req.user.id]
    );
    const user = result.rows[0];
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const matches = await bcrypt.compare(currentPassword, user.password_hash);
    if (!matches) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
      newHash,
      req.user.id,
    ]);

    return res.status(200).json({ message: 'Password updated successfully.' });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update password.' });
  }
});

export default router;
