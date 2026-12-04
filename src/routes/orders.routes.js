import { Router } from "express";
import { requireAdmin, requireCustomer, optionalCustomer } from "../middleware/auth.js";
import {
  createOrder,
  listOrders,
  getOrderAdmin,
  updateOrderStatus,
  listMyOrders,
  getMyOrder,
  trackOrderPublic,
  cancelMyOrder,
  applyCoupon,
} from "../controllers/orders.controller.js";

const router = Router();

// Public/customer — website checkout & coupon validation
router.post("/orders", optionalCustomer, createOrder);
router.get("/orders/track", trackOrderPublic);
router.post("/coupons/apply", applyCoupon);

// Customer — website order history, tracking & cancellation
router.get("/customer/orders", requireCustomer, listMyOrders);
router.get("/customer/orders/:id", requireCustomer, getMyOrder);
router.post("/customer/orders/:id/cancel", requireCustomer, cancelMyOrder);

// Admin — OrdersPage / OrderDetailPage / OrderBoardPage
router.get("/admin/orders", requireAdmin, listOrders);
router.get("/admin/orders/:id", requireAdmin, getOrderAdmin);
router.patch("/admin/orders/:id/status", requireAdmin, updateOrderStatus);

export default router;
