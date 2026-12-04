import { pool } from "../db/pool.js";

// POST /api/newsletter — public newsletter signup
export async function subscribeNewsletter(req, res) {
  const email = String(req.body.email ?? "").trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Please enter a valid email address" });
  }

  try {
    await pool.query(
      `INSERT INTO newsletter_subscribers (email) VALUES ($1)
       ON CONFLICT (email) DO NOTHING`,
      [email],
    );
    res.status(201).json({ ok: true, message: "Thank you for subscribing to LMB Shoes!" });
  } catch (err) {
    console.error("Newsletter error:", err);
    res.status(500).json({ error: "Could not subscribe right now. Please try again." });
  }
}

// GET /api/admin/newsletter — list all subscribers
export async function listNewsletterSubscribers(_req, res) {
  const { rows } = await pool.query(
    "SELECT * FROM newsletter_subscribers ORDER BY created_at DESC",
  );
  res.json(rows);
}

