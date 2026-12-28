import { Router } from "express";
import { chatRateLimit, createChatReply } from "./chat.controller.js";

const router = Router();

router.post("/", chatRateLimit, createChatReply);

export default router;
