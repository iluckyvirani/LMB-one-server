import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { pool } from "../db/pool.js";
import { mapCustomer } from "../lib/mappers.js";
import { verifyFirebaseIdToken } from "../lib/firebaseAuth.js";

// ---- Admin (email + password) ----

export async function adminLogin(req, res) {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required" });
  }
  const { rows } = await pool.query(
    "SELECT * FROM admin_users WHERE email = $1",
    [String(email).trim().toLowerCase()],
  );
  const user = rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: "Invalid credentials" });
  }
  const token = jwt.sign(
    { sub: user.id, email: user.email, name: user.name },
    process.env.ADMIN_JWT_SECRET,
    { expiresIn: "7d" },
  );
  res.json({ token, admin: { id: user.id, email: user.email, name: user.name } });
}

export async function adminChangePassword(req, res) {
  const { currentPassword, newPassword } = req.body;
  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({ error: "New password must be at least 6 characters" });
  }
  const { rows } = await pool.query("SELECT * FROM admin_users WHERE id = $1", [
    req.admin.sub,
  ]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) {
    return res.status(400).json({ error: "Current password is incorrect" });
  }
  const passwordHash = await bcrypt.hash(newPassword, 10);
  await pool.query("UPDATE admin_users SET password_hash = $1 WHERE id = $2", [
    passwordHash,
    user.id,
  ]);
  res.json({ ok: true });
}

// ---- Customer (phone + Firebase Phone Auth OTP) ----

function normalizePhone(firebasePhoneNumber) {
  // Firebase returns E.164, e.g. "+919876543210" — store the bare 10-digit number.
  const digits = firebasePhoneNumber.replace(/\D/g, "");
  return digits.slice(-10);
}

export async function firebaseLogin(req, res) {
  const { idToken } = req.body;
  if (!idToken) return res.status(400).json({ error: "idToken is required" });

  let decoded;
  try {
    decoded = await verifyFirebaseIdToken(idToken);
  } catch (err) {
    console.error("[firebase-login] token verification failed:", err.message);
    return res.status(401).json({ error: "Could not verify your phone number. Please try again." });
  }

  const firebasePhone = decoded.phone_number;
  if (!firebasePhone) {
    return res.status(400).json({ error: "No verified phone number on this sign-in" });
  }
  const phone = normalizePhone(firebasePhone);

  const existing = await pool.query("SELECT * FROM customers WHERE phone = $1", [phone]);
  let customer = existing.rows[0];
  if (!customer) {
    const inserted = await pool.query(
      `INSERT INTO customers (phone, first_name, last_name) VALUES ($1, 'LMB', 'Customer')
       RETURNING *`,
      [phone],
    );
    customer = inserted.rows[0];
  }

  const token = jwt.sign({ sub: customer.id, phone: customer.phone }, process.env.JWT_SECRET, {
    expiresIn: "30d",
  });
  res.json({ token, customer: mapCustomer(customer) });
}

export async function me(req, res) {
  const { rows } = await pool.query("SELECT * FROM customers WHERE id = $1", [
    req.customer.sub,
  ]);
  if (!rows[0]) return res.status(404).json({ error: "Customer not found" });
  res.json(mapCustomer(rows[0]));
}
