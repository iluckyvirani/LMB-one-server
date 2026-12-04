import { Router } from "express";
import { requireAdmin, requireCustomer } from "../middleware/auth.js";
import {
  adminLogin,
  adminChangePassword,
  firebaseLogin,
  me,
} from "../controllers/auth.controller.js";

const router = Router();

// Admin — LoginPage / SettingsPage
router.post("/admin/login", adminLogin);
router.post("/admin/change-password", requireAdmin, adminChangePassword);

// Customer — website phone login (Firebase Phone Auth OTP, verified server-side)
router.post("/customer/firebase-login", firebaseLogin);
router.get("/customer/me", requireCustomer, me);

export default router;
