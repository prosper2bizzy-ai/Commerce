// Header tokens. Local mode uses HMAC tokens. Supabase mode uses its access and refresh tokens.
// Cookies are not used for sign-in. A browser on another host sends Authorization and X-Refresh-Token.
import { getStore } from "./store/index.js";
import { config } from "./config.js";
import { readSession, signSession, signValue, unsignValue } from "./util.js";

export const ACCESS_COOKIE = "3vela_access";
export const REFRESH_COOKIE = "3vela_refresh";
export const CONV_COOKIE = "3vela_conv";
export const ADMIN_COOKIE = "3vela_admin";

const ACCESS_MS = 60 * 60 * 1000;
const REFRESH_MS = 30 * 24 * 60 * 60 * 1000;
const ADMIN_MS = 6 * 60 * 1000;

export function bearerToken(req) {
  const header = req.get?.("authorization") || req.headers?.authorization || "";
  const match = /^Bearer\s+(\S+)/i.exec(header);
  return match ? match[1].trim() : "";
}

export async function issueSession(res, user, { remember = true } = {}) {
  const store = getStore();
  if (store.mode === "local") {
    const ver = await store.sessionVersion(user.id);
    const refreshMs = remember ? REFRESH_MS : 12 * 60 * 60 * 1000;
    const access_token = signSession({ uid: user.id, ver, typ: "access" }, ACCESS_MS);
    const refresh_token = signSession({ uid: user.id, ver, typ: "refresh" }, refreshMs);
    return { access_token, refresh_token };
  }
  const session = await store.mintSession(user.email);
  return { access_token: session.access_token, refresh_token: session.refresh_token };
}

export function clearSession() {}

export async function attachUser(req, res, next) {
  try {
    req.user = await resolveUser(req, res);
  } catch (err) {
    console.error("[session]", err?.message || err);
    req.user = null;
  }
  next();
}

async function resolveUser(req, res) {
  const store = getStore();
  const access = bearerToken(req);
  const refresh = req.get?.("x-refresh-token") || "";
  if (!access && !refresh) return null;
  if (store.mode === "local") {
    const session = access ? readSession(access) : null;
    if (session?.typ === "access") {
      const ver = await store.sessionVersion(session.uid);
      if (ver === session.ver) return store.findUserById(session.uid);
    }
    const renewed = refresh ? readSession(refresh) : null;
    if (!renewed || renewed.typ !== "refresh") return null;
    const ver = await store.sessionVersion(renewed.uid);
    if (ver !== renewed.ver) return null;
    const user = await store.findUserById(renewed.uid);
    if (!user) return null;
    const nextAccess = signSession({ uid: user.id, ver, typ: "access" }, ACCESS_MS);
    res.set("X-Access-Token", nextAccess);
    return user;
  }
  if (access && store.userFromAccessToken) {
    const user = await store.userFromAccessToken(access);
    if (user) return user;
  }
  if (refresh && store.refreshSession) {
    const next = await store.refreshSession(refresh);
    if (!next) return null;
    res.set("X-Access-Token", next.access_token);
    res.set("X-Refresh-Token", next.refresh_token);
    return store.userFromAccessToken(next.access_token);
  }
  return null;
}

export function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Sign in to continue." });
  next();
}

export function readAdminToken(req) {
  return req.get?.("x-admin-token") || "";
}

export function requireAdmin(req, res, next) {
  const allowed = config.adminEmails;
  const ticket = readSession(readAdminToken(req));
  if (!req.user || !allowed.includes(String(req.user.email || "").toLowerCase()) || !ticket || ticket.uid !== req.user.id) {
    return res.status(403).json({ error: "Complete admin verification to continue." });
  }
  const nextToken = signSession({ uid: req.user.id }, ADMIN_MS);
  res.set("X-Admin-Token", nextToken);
  next();
}

export function issueAdminToken(userId) {
  return signSession({ uid: userId }, ADMIN_MS);
}

export function setConvToken(res, conversationId) {
  const token = signValue(conversationId);
  res.set("X-Conv", token);
  return token;
}

export function readConvToken(req) {
  return unsignValue(req.get?.("x-conv") || "");
}

// Names kept so older imports still resolve during the header-token switch.
export const setConvCookie = setConvToken;
export const readConvCookie = readConvToken;
