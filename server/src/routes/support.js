// Support widget API. AI answers stay on the server.
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { rateLimitOff } from "../config.js";
import { chooseAgent, handleUserMessage, requestAgent, streamUserMessage, supportHistory } from "../support.js";
import { asyncHandler } from "../util.js";

const router = Router();

const limiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => rateLimitOff(),
  message: { error: "Too many messages. Please wait a few minutes." },
});

router.use(limiter);

router.get(
  "/history",
  asyncHandler(async (req, res) => {
    res.json(await supportHistory(req, res));
  }),
);

router.post(
  "/message",
  asyncHandler(async (req, res) => {
    res.json(await handleUserMessage(req, res));
  }),
);

router.post("/message/stream", async (req, res, next) => {
  try {
    await streamUserMessage(req, res);
  } catch (err) {
    if (res.headersSent) {
      if (!res.writableEnded) {
        res.write(`event: error\ndata: ${JSON.stringify({ error: "Something went wrong. Please try again.", fallback: true })}\n\n`);
        res.end();
      }
      return;
    }
    next(err);
  }
});

router.post(
  "/agent",
  asyncHandler(async (req, res) => {
    res.json(await requestAgent(req, res, null, req.body?.text || "Agent request"));
  }),
);

router.post(
  "/agent-choice",
  asyncHandler(async (req, res) => {
    res.json(await chooseAgent(req, res));
  }),
);

export default router;
