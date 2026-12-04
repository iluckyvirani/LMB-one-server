import { pool } from "./pool.js";

async function patch() {
  console.log("Applying schema patches...");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS newsletter_subscribers (
      id SERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS coupons (
      code TEXT PRIMARY KEY,
      discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'flat')),
      discount_val NUMERIC(10,2) NOT NULL,
      min_spend NUMERIC(10,2) NOT NULL DEFAULT 0,
      max_discount NUMERIC(10,2),
      active BOOLEAN NOT NULL DEFAULT true,
      expiry TIMESTAMPTZ
    );

    INSERT INTO coupons (code, discount_type, discount_val, min_spend, max_discount) VALUES
      ('WELCOME10', 'percent', 10, 999, 1000),
      ('LMB500', 'flat', 500, 2999, 500),
      ('FESTIVE20', 'percent', 20, 1999, 1500)
    ON CONFLICT (code) DO NOTHING;

    ALTER TABLE orders ADD COLUMN IF NOT EXISTS coupon_code TEXT;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0;
  `);

  console.log("Schema patches applied successfully!");
  await pool.end();
}

patch().catch((err) => {
  console.error("Patch failed:", err);
  process.exit(1);
});

