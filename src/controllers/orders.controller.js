import { pool } from "../db/pool.js";
import { mapOrder, mapShipment } from "../lib/mappers.js";

function newOrderId() {
  const n = Math.floor(1_000_000 + Math.random() * 8_999_999);
  return `LMB-${n}`;
}

async function loadOrderWithItems(id) {
  const orderRes = await pool.query("SELECT * FROM orders WHERE id = $1", [id]);
  if (!orderRes.rows[0]) return null;
  const itemsRes = await pool.query("SELECT * FROM order_items WHERE order_id = $1", [id]);
  const shipmentRes = await pool.query("SELECT * FROM shipments WHERE order_id = $1", [id]);
  const mapped = mapOrder(orderRes.rows[0], itemsRes.rows);
  mapped.shipment = shipmentRes.rows[0] ? mapShipment(shipmentRes.rows[0]) : null;
  return mapped;
}

// POST /api/orders — checkout, used by website. Body: { items:[{productId,size,qty}], address, paymentMethod }
export async function createOrder(req, res) {
  const { items, address, paymentMethod, couponCode } = req.body;
  if (!Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: "items are required" });
  }
  if (!address?.fullName || !address?.phone || !address?.addressLine1) {
    return res.status(400).json({ error: "A valid address is required" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const resolvedItems = [];
    let subtotal = 0;
    for (const item of items) {
      const { rows } = await client.query("SELECT * FROM products WHERE id = $1 FOR UPDATE", [
        item.productId,
      ]);
      const product = rows[0];
      if (!product) throw new HttpError(400, `Product ${item.productId} not found`);
      if (product.stock < item.qty) {
        throw new HttpError(400, `${product.title} is out of stock`);
      }
      subtotal += Number(product.price) * item.qty;
      resolvedItems.push({ product, qty: item.qty, size: item.size });
    }

    let discount = 0;
    let appliedCoupon = null;
    if (couponCode) {
      const cRes = await client.query(
        "SELECT * FROM coupons WHERE code = $1 AND active = true",
        [String(couponCode).trim().toUpperCase()],
      );
      const coupon = cRes.rows[0];
      if (coupon) {
        const notExpired = !coupon.expiry || new Date(coupon.expiry) > new Date();
        const minSpendMet = subtotal >= Number(coupon.min_spend);
        if (notExpired && minSpendMet) {
          if (coupon.discount_type === "percent") {
            discount = (subtotal * Number(coupon.discount_val)) / 100;
            if (coupon.max_discount && discount > Number(coupon.max_discount)) {
              discount = Number(coupon.max_discount);
            }
          } else {
            discount = Number(coupon.discount_val);
          }
          discount = Math.min(discount, subtotal);
          appliedCoupon = coupon.code;
        }
      }
    }

    const settingsRes = await client.query("SELECT * FROM store_settings WHERE id = 1");
    const settings = settingsRes.rows[0];
    const freeShippingThreshold = settings ? Number(settings.free_shipping_threshold) : 0;
    const shippingFee = settings ? Number(settings.shipping_fee) : 0;
    const shipping =
      freeShippingThreshold > 0 && subtotal < freeShippingThreshold ? shippingFee : 0;
    const total = Math.max(0, subtotal - discount + shipping);

    const method = paymentMethod ?? "cod";
    if (method === "cod" && settings) {
      if (!settings.cod_enabled) {
        throw new HttpError(400, "Cash on Delivery is currently unavailable");
      }
      if (total > Number(settings.cod_max_amount)) {
        throw new HttpError(
          400,
          `Cash on Delivery is not available for orders above ₹${settings.cod_max_amount}`,
        );
      }
    }

    const customerId = req.customer?.sub ?? null;
    const id = newOrderId();
    const orderRes = await client.query(
      `INSERT INTO orders (
        id, customer_id, customer_name, customer_phone, address_line1, city, state, pincode,
        payment_method, subtotal, shipping, discount_amount, coupon_code, total
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [
        id,
        customerId,
        address.fullName,
        address.phone,
        address.addressLine1,
        address.city,
        address.state,
        address.pincode,
        method,
        subtotal,
        shipping,
        discount,
        appliedCoupon,
        total,
      ],
    );

    for (const { product, qty, size } of resolvedItems) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, title, slug, price, qty, size, swatch_from, swatch_to, image)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          id,
          product.id,
          product.title,
          product.slug,
          product.price,
          qty,
          size,
          product.swatch_from,
          product.swatch_to,
          product.image,
        ],
      );
      await client.query("UPDATE products SET stock = stock - $1 WHERE id = $2", [
        qty,
        product.id,
      ]);
    }

    await client.query(
      `INSERT INTO shipments (order_id, status) VALUES ($1, 'not_shipped')
       ON CONFLICT (order_id) DO NOTHING`,
      [id],
    );

    await client.query("COMMIT");
    const itemsRes = await pool.query("SELECT * FROM order_items WHERE order_id = $1", [id]);
    res.status(201).json(mapOrder(orderRes.rows[0], itemsRes.rows));
  } catch (err) {
    await client.query("ROLLBACK");
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    throw err;
  } finally {
    client.release();
  }
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// GET /api/admin/orders?status=&q= — admin list, powers OrdersPage/OrderBoardPage
export async function listOrders(req, res) {
  const { status, q } = req.query;
  const clauses = [];
  const params = [];
  if (status) {
    params.push(status);
    clauses.push(`status = $${params.length}`);
  }
  if (q) {
    params.push(`%${q}%`);
    clauses.push(`(id ILIKE $${params.length} OR customer_name ILIKE $${params.length} OR customer_phone ILIKE $${params.length})`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const { rows } = await pool.query(
    `SELECT * FROM orders ${where} ORDER BY created_at DESC`,
    params,
  );

  const ids = rows.map((r) => r.id);
  const itemsByOrder = new Map();
  if (ids.length) {
    const itemsRes = await pool.query(
      "SELECT * FROM order_items WHERE order_id = ANY($1)",
      [ids],
    );
    for (const item of itemsRes.rows) {
      const list = itemsByOrder.get(item.order_id) ?? [];
      list.push(item);
      itemsByOrder.set(item.order_id, list);
    }
  }
  res.json(rows.map((r) => mapOrder(r, itemsByOrder.get(r.id) ?? [])));
}

// GET /api/admin/orders/:id
export async function getOrderAdmin(req, res) {
  const order = await loadOrderWithItems(req.params.id);
  if (!order) return res.status(404).json({ error: "Order not found" });
  res.json(order);
}

// PATCH /api/admin/orders/:id/status — OrderDetailPage / OrderBoardPage
export async function updateOrderStatus(req, res) {
  const { status } = req.body;
  const { rows } = await pool.query(
    "UPDATE orders SET status = $1 WHERE id = $2 RETURNING *",
    [status, req.params.id],
  );
  if (!rows[0]) return res.status(404).json({ error: "Order not found" });
  const order = await loadOrderWithItems(req.params.id);
  res.json(order);
}

// GET /api/customer/orders — website order history
export async function listMyOrders(req, res) {
  const { rows } = await pool.query(
    "SELECT * FROM orders WHERE customer_id = $1 ORDER BY created_at DESC",
    [req.customer.sub],
  );
  const ids = rows.map((r) => r.id);
  const itemsByOrder = new Map();
  if (ids.length) {
    const itemsRes = await pool.query(
      "SELECT * FROM order_items WHERE order_id = ANY($1)",
      [ids],
    );
    for (const item of itemsRes.rows) {
      const list = itemsByOrder.get(item.order_id) ?? [];
      list.push(item);
      itemsByOrder.set(item.order_id, list);
    }
  }
  res.json(rows.map((r) => mapOrder(r, itemsByOrder.get(r.id) ?? [])));
}

// GET /api/customer/orders/:id — website order detail/tracking, scoped to the logged-in customer
export async function getMyOrder(req, res) {
  const { rows } = await pool.query(
    "SELECT * FROM orders WHERE id = $1 AND customer_id = $2",
    [req.params.id, req.customer.sub],
  );
  if (!rows[0]) return res.status(404).json({ error: "Order not found" });
  const order = await loadOrderWithItems(req.params.id);
  res.json(order);
}

// GET /api/orders/track — public guest or customer tracking: ?id=LMB-1234567&phone=9876543210
export async function trackOrderPublic(req, res) {
  const { id, phone } = req.query;
  if (!id) return res.status(400).json({ error: "Order ID is required" });
  const cleanId = String(id).trim().toUpperCase();
  const cleanPhone = phone ? String(phone).replace(/\D/g, "").slice(-10) : null;

  let queryText = "SELECT * FROM orders WHERE UPPER(id) = $1";
  const params = [cleanId];
  if (cleanPhone) {
    params.push(`%${cleanPhone}`);
    queryText += " AND customer_phone LIKE $2";
  }

  const { rows } = await pool.query(queryText, params);
  if (!rows[0]) {
    return res.status(404).json({ error: "Order not found. Please verify your Order ID and phone number." });
  }

  const order = await loadOrderWithItems(rows[0].id);
  res.json(order);
}

// POST /api/customer/orders/:id/cancel — customer cancels order before shipping
export async function cancelMyOrder(req, res) {
  const { id } = req.params;
  const { rows } = await pool.query(
    "SELECT * FROM orders WHERE id = $1 AND customer_id = $2",
    [id, req.customer.sub],
  );
  const order = rows[0];
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (order.status !== "ordered") {
    return res.status(400).json({
      error: `Order cannot be cancelled because it is already ${order.status}.`,
    });
  }

  await pool.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [id]);
  // Restock inventory
  const items = await pool.query("SELECT * FROM order_items WHERE order_id = $1", [id]);
  for (const item of items.rows) {
    if (item.product_id) {
      await pool.query("UPDATE products SET stock = stock + $1 WHERE id = $2", [
        item.qty,
        item.product_id,
      ]);
    }
  }

  const updated = await loadOrderWithItems(id);
  res.json(updated);
}

// POST /api/coupons/apply — public/customer: validate a coupon
export async function applyCoupon(req, res) {
  const { code, subtotal } = req.body;
  if (!code) return res.status(400).json({ error: "Coupon code is required" });
  const sub = Number(subtotal) || 0;

  const { rows } = await pool.query(
    "SELECT * FROM coupons WHERE UPPER(code) = UPPER($1) AND active = true",
    [String(code).trim()],
  );
  const coupon = rows[0];
  if (!coupon) {
    return res.status(404).json({ error: "Invalid coupon code" });
  }

  if (coupon.expiry && new Date(coupon.expiry) < new Date()) {
    return res.status(400).json({ error: "This coupon has expired" });
  }

  if (sub < Number(coupon.min_spend)) {
    return res.status(400).json({
      error: `Minimum cart value of ₹${coupon.min_spend} required for this coupon`,
    });
  }

  let discount = 0;
  if (coupon.discount_type === "percent") {
    discount = (sub * Number(coupon.discount_val)) / 100;
    if (coupon.max_discount && discount > Number(coupon.max_discount)) {
      discount = Number(coupon.max_discount);
    }
  } else {
    discount = Number(coupon.discount_val);
  }
  discount = Math.min(discount, sub);

  res.json({
    code: coupon.code,
    discountType: coupon.discount_type,
    discountVal: Number(coupon.discount_val),
    discount,
  });
}
