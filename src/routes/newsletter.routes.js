import { Router } from "express";
import { requireAdmin } from "../middleware/auth.js";
import {
  subscribeNewsletter,
  listNewsletterSubscribers,
} from "../controllers/newsletter.controller.js";

const router = Router();

// Public
router.post("/newsletter", subscribeNewsletter);

// Admin
router.get("/admin/newsletter", requireAdmin, listNewsletterSubscribers);

export default router;

