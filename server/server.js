// 3vela HTTP server. The API can serve the static UI, or the UI can be hosted on its own.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { Server } from "socket.io";
import webpush from "web-push";
import { config, DATA_DIR, devExposeOtp, isProduction, PUBLIC_DIR, publicSiteUrl } from "./src/config.js";
import { startJobs } from "./src/jobs.js";
import { configurePush, pushEnabled } from "./src/notify.js";
import { setIo } from "./src/realtime.js";
import adminRoutes from "./src/routes/admin.js";
import authRoutes from "./src/routes/auth.js";
import marketRoutes, { goRedirect } from "./src/routes/market.js";
import meRoutes from "./src/routes/me.js";
import pushRoutes from "./src/routes/push.js";
import supportRoutes from "./src/routes/support.js";
import { seedIfNeeded } from "./src/seed.js";
import { bearerToken, attachUser } from "./src/session.js";
import { initStore, getStore } from "./src/store/index.js";
import { DOCS_PATH } from "./src/config.js";
import { escapeHtml, readSession } from "./src/util.js";
import { fileURLToPath } from "node:url";

function ensureVapid() {
  if (config.vapidPublic && config.vapidPrivate) return;
  if (isProduction()) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, "vapid.json");
  const keys = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : webpush.generateVAPIDKeys();
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(keys, null, 2));
  config.vapidPublic = keys.publicKey;
  config.vapidPrivate = keys.privateKey;
}

function readCookies(header) {
  const jar = {};
  String(header || "").split(";").forEach((part) => {
    const index = part.indexOf("=");
    if (index > 0) jar[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  });
  return jar;
}

function guideHtml() {
  const html = fs.existsSync(DOCS_PATH) ? fs.readFileSync(DOCS_PATH, "utf8") : "<article><h1>3vela guide</h1></article>";
  return html.replace(/<script[\s\S]*?<\/script>/gi, "");
}

function sendPage(res, file, { title, description, canonical }) {
  const site = publicSiteUrl();
  const full = path.join(PUBLIC_DIR, file);
  if (!fs.existsSync(full)) {
    res.status(500).type("html").send("<!doctype html><title>3vela</title><p>That page is missing.</p>");
    return;
  }
  let html = fs.readFileSync(full, "utf8");
  if (title) html = html.replace(/<title>[^<]*<\/title>/i, `<title>${escapeHtml(title)}</title>`);
  if (description) {
    html = html.replace(
      /<meta\s+name="description"\s+content="[^"]*">/i,
      `<meta name="description" content="${escapeHtml(description)}">`,
    );
  }
  if (canonical) {
    html = html.replace(/<link\s+rel="canonical"\s+href="[^"]*">/i, `<link rel="canonical" href="${escapeHtml(canonical)}">`);
  }
  res.set("Cache-Control", "no-cache");
  res.type("html").send(html);
}

export const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(
  helmet({
    crossOriginEmbedderPolicy: false,
    // The live preview is embedded. Production responses stay locked to this origin.
    frameguard: isProduction() ? { action: "sameorigin" } : false,
    contentSecurityPolicy: isProduction()
      ? {
          directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
            fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
            imgSrc: ["'self'", "data:", "blob:", "https:"],
            connectSrc: ["'self'", "https://threevela-backend.onrender.com", "ws:", "wss:"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            frameAncestors: ["'self'"],
          },
        }
      : false,
  }),
);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (origin === publicSiteUrl()) return callback(null, true);
      if (config.frontendOrigins.includes(origin)) return callback(null, true);
      if (!isProduction()) return callback(null, true);
      return callback(null, false);
    },
    credentials: false,
    exposedHeaders: ["X-Access-Token", "X-Refresh-Token", "X-Admin-Token", "X-Conv"],
  }),
);
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "3vela" });
});

app.use(attachUser);

app.get("/api/meta", (_req, res) => {
  res.json({
    name: "3vela",
    db: getStore().mode,
    ai: Boolean(config.geminiKey),
    aiProvider: "gemini",
    aiModel: config.geminiModel,
    push: pushEnabled(),
    devOtp: devExposeOtp(),
  });
});

app.get("/api/guide", (_req, res) => {
  res.json({ html: guideHtml() });
});

if (process.env.TEST_HOOKS === "1" && !isProduction()) {
  app.get("/api/__slow", async (req, res) => {
    const ms = Math.min(70000, Math.max(0, Number(req.query.ms) || 1000));
    await new Promise((resolve) => setTimeout(resolve, ms));
    if (req.query.fail === "1") return res.status(500).json({ error: "Simulated failure." });
    res.json({ ok: true });
  });
}
app.use("/api/auth", authRoutes);
app.use("/api", marketRoutes);
app.use("/api/me", meRoutes);
app.use("/api/support", supportRoutes);
app.use("/api/push", pushRoutes);
app.use("/api/admin", adminRoutes);

app.get("/go/:postId", goRedirect);

app.get("/", (req, res) => {
  sendPage(res, "index.html", { title: "3vela", canonical: `${publicSiteUrl()}/` });
});

app.get("/category/:slug", async (req, res, next) => {
  try {
    const category = await getStore().categoryBySlug(req.params.slug);
    const name = category?.name || "Category";
    sendPage(res, "index.html", {
      title: `${name} · 3vela`,
      description: `Affiliate deals in ${name}. We may earn a commission from purchases.`,
      canonical: `${publicSiteUrl()}/category/${req.params.slug}`,
    });
  } catch (err) {
    next(err);
  }
});

app.get("/p/:id", async (req, res, next) => {
  try {
    const post = await getStore().getPost(req.params.id, null);
    if (!post) return sendPage(res, "index.html", { title: "3vela" });
    const image = post.image_url?.startsWith("http") ? post.image_url : `${publicSiteUrl()}${post.image_url || ""}`;
    sendPage(res, "index.html", {
      title: `${post.title} · 3vela`,
      description: post.description || post.title,
      canonical: `${publicSiteUrl()}/p/${post.id}`,
      image,
    });
  } catch (err) {
    next(err);
  }
});

const pages = {
  "/login": ["login.html", "Sign in · 3vela"],
  "/signup": ["signup.html", "Create account · 3vela"],
  "/verify": ["verify.html", "Enter code · 3vela"],
  "/forgot": ["forgot.html", "Reset password · 3vela"],
  "/reset": ["forgot.html", "Reset password · 3vela"],
  "/dashboard": ["dashboard.html", "Your dashboard · 3vela"],
  "/consult": ["consult.html", "Find a product · 3vela"],
  "/admin": ["admin.html", "Admin · 3vela"],
  "/help": ["help.html", "Help · 3vela"],
  "/privacy": ["privacy.html", "Privacy · 3vela"],
  "/terms": ["terms.html", "Terms · 3vela"],
  "/change-password": ["change-password.html", "Change password · 3vela"],
};
for (const [route, [file, title]] of Object.entries(pages)) {
  app.get(route, (_req, res) => {
    sendPage(res, file, { title, canonical: `${publicSiteUrl()}${route}` });
  });
}

app.use((req, res, next) => {
  if (req.path === "/sw.js" || req.path === "/manifest.json") res.set("Cache-Control", "no-cache");
  next();
});
app.use(express.static(PUBLIC_DIR, { index: false, maxAge: isProduction() ? "1h" : 0 }));

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Not found." });
});
app.use((req, res) => {
  if (req.accepts("html")) return sendPage(res, "index.html", { title: "3vela" });
  res.status(404).json({ error: "Not found." });
});

app.use((err, req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  const message = status >= 500 ? "Something went wrong. Please try again." : err.message || "Request failed.";
  if (req.path.startsWith("/api") || req.path.startsWith("/go")) {
    return res.status(status).json({ error: message });
  }
  res.status(status).type("html").send(`<!doctype html><title>3vela</title><p>${escapeHtml(message)}</p>`);
});

export async function start(port = config.port) {
  if (!app.locals.booted) {
    await initStore();
    ensureVapid();
    configurePush();
    await seedIfNeeded();
    startJobs();
    app.locals.booted = true;
  }
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: true, credentials: false, exposedHeaders: ["X-Access-Token", "X-Refresh-Token", "X-Admin-Token", "X-Conv"] },
  });
  setIo(io);

  io.use(async (socket, next) => {
    try {
      const store = getStore();
      const token = socket.handshake.auth?.token || bearerToken({ get: () => "", headers: socket.handshake.headers });
      const headerToken = socket.handshake.auth?.token || "";
      const access = headerToken || readCookies(socket.handshake.headers.authorization || "")["authorization"];
      const sessionToken = headerToken;
      if (store.mode === "local" && sessionToken) {
        const session = readSession(sessionToken);
        if (session?.typ === "access") {
          const ver = await store.sessionVersion(session.uid);
          if (ver === session.ver) socket.user = await store.findUserById(session.uid);
        }
      } else if (sessionToken && store.userFromAccessToken) {
        socket.user = await store.userFromAccessToken(sessionToken);
      }
      if (socket.handshake.auth?.conv) socket.convId = socket.handshake.auth.conv;
      void token;
      void access;
    } catch (err) {
      console.error("[socket]", err?.message || err);
    }
    next();
  });

  io.on("connection", (socket) => {
    socket.join("feed");
    if (socket.user) {
      socket.join(`user:${socket.user.id}`);
      if (config.adminEmails.includes(String(socket.user.email || "").toLowerCase()) || socket.user.role === "admin") {
        socket.join("admin");
      }
    }
    if (socket.convId) socket.join(`conv:${socket.convId}`);
  });

  await new Promise((resolve) => server.listen(port, "0.0.0.0", resolve));
  const address = server.address();
  console.log(`3vela listening on 0.0.0.0:${address.port} (${getStore().mode})`);
  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  start().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
