// Sign-up, sign-in, and password reset. Every email code is a server-side OTP.
import { Router } from "express";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import rateLimit from "express-rate-limit";
import { config, devExposeOtp, publicSiteUrl, rateLimitOff } from "../config.js";
import { sendNoticeEmail, sendOtpEmail } from "../mail.js";
import { ADMIN_COOKIE, clearSession, issueAdminToken, issueSession, requireUser } from "../session.js";
import { getStore } from "../store/index.js";
import {
  HttpError,
  assertName,
  assertPassword,
  asyncHandler,
  clientIp,
  cookieBase,
  decryptJson,
  encryptJson,
  generateOtp,
  hashOtp,
  hashesEqual,
  normalizeEmail,
  signSession,
} from "../util.js";

const router = Router();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => rateLimitOff(),
  message: { error: "Too many attempts. Please wait a few minutes and try again." },
});
router.use(limiter);

const buckets = new Map();
function allow(key, limit, windowMs) {
  const now = Date.now();
  const recent = (buckets.get(key) || []).filter((stamp) => now - stamp < windowMs);
  if (recent.length >= limit) return false;
  recent.push(now);
  buckets.set(key, recent);
  return true;
}

function guard(req, email) {
  if (rateLimitOff()) return;
  const ip = clientIp(req);
  if (!allow(`ip:${ip}`, 12, 15 * 60 * 1000) || !allow(`email:${email}`, 8, 15 * 60 * 1000)) {
    throw new HttpError(429, "Too many attempts. Please wait a few minutes and try again.");
  }
}

async function issueOtp({ email, userId, purpose }) {
  const store = getStore();
  const active = await store.getActiveOtp(email, purpose);
  if (active && Date.now() - new Date(active.created_at).getTime() < 60_000) {
    throw new HttpError(429, "Please wait a minute before requesting another code.");
  }
  await store.invalidateActiveOtps(email, purpose);
  const code = generateOtp();
  await store.createOtp({
    email,
    userId,
    purpose,
    codeHash: hashOtp(code, email, purpose),
    expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  });
  const sent = await sendOtpEmail({ to: email, code, purpose });
  if (!sent.ok && !devExposeOtp()) {
    throw new HttpError(503, "We could not send the email. Please try again in a moment.");
  }
  return {
    ok: true,
    next: "verify",
    message: "If this email can be used, we sent a 6-digit code. It expires in 10 minutes.",
    devCode: devExposeOtp() ? code : undefined,
  };
}

const GENERIC = "If this email can be used, we sent a 6-digit code. It expires in 10 minutes.";

router.get("/config", (_req, res) => res.json({ supabaseUrl: process.env.SUPABASE_URL || "", supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY || "" }));

router.post("/signup", asyncHandler(async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const name = assertName(req.body?.name);
  const password = assertPassword(req.body?.password);
  if (req.body?.consent_terms !== true || req.body?.consent_privacy !== true) {
    throw new HttpError(400, "Please agree to the Terms and the Privacy Policy.");
  }
  guard(req, email);
  const store = getStore();
  if (store.mode === "supabase" && store.nativeSignup) {
    await store.nativeSignup({ email, name, password, redirectTo: `${publicSiteUrl()}/auth/callback.html` });
    res.json({ ok: true, message: "Check your inbox for your 6-digit code." });
    return;
  }
  try {
    const user = await store.createUser({
      email,
      name,
      password,
      role: config.adminEmails.includes(email) ? "admin" : "user",
      confirmed: false,
    });
    const body = await issueOtp({ email, userId: user.id, purpose: "signup" });
    res.json(body);
  } catch (err) {
    if (err?.code === "exists") throw new HttpError(409, "An account with that email already exists. Try signing in.");
    throw err;
  }
}));

router.post("/login-native", asyncHandler(async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const password = String(req.body?.password || "");
  guard(req, email);
  const session = await getStore().nativeLogin({ email, password });
  res.json({ ok: true, user: session.user, access_token: session.access_token, refresh_token: session.refresh_token });
}));

router.post("/session", asyncHandler(async (req, res) => {
  const store = getStore();
  const token = String(req.body?.access_token || "");
  if (!token ||