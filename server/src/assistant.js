// Built-in replies for greetings and navigation. These never call Gemini.
import { cleanText } from "./util.js";

export const NO_ANSWER = "I don't have that information, I can connect you with an agent.";

const PAGES = new Set([
  "/",
  "/login",
  "/signup",
  "/forgot",
  "/verify",
  "/dashboard",
  "/consult",
  "/help",
  "/privacy",
  "/terms",
  "/admin",
]);

export function isAllowedHref(href) {
  if (PAGES.has(href)) return true;
  return /^\/category\/[a-z0-9-]+$/.test(String(href || ""));
}

/** Keep only links to real pages. Everything else becomes plain text. */
export function sanitizeAssistantText(value) {
  let text = String(value ?? "");
  text = text.replace(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href, label) => {
    const cleanLabel = cleanText(label, 80);
    return isAllowedHref(href) ? `[${cleanLabel}](${href})` : cleanLabel;
  });
  text = text.replace(/\[([^\]\n]{1,80})\]\(([^)\s]+)\)/g, (_m, label, href) => {
    const cleanLabel = cleanText(label, 80);
    return isAllowedHref(href) ? `[${cleanLabel}](${href})` : cleanLabel;
  });
  text = text.replace(/\[\[NO_ANSWER\]\]/g, "");
  return text.replace(/[ \t]+\n/g, "\n").trim();
}

const NAV = [
  { keys: ["dashboard", "saved products", "saved items"], label: "your dashboard", url: "/dashboard" },
  { keys: ["marketplace", "browse the market", "home page", "homepage"], label: "the marketplace", url: "/" },
  { keys: ["sign up", "signup", "create account", "register"], label: "the sign-up page", url: "/signup" },
  { keys: ["sign in", "login", "log in"], label: "the sign-in page", url: "/login" },
  { keys: ["find a product", "consultation"], label: "Find a product", url: "/consult" },
  { keys: ["help", "support guide", "the guide"], label: "the help page", url: "/help" },
  { keys: ["privacy"], label: "the privacy policy", url: "/privacy" },
  { keys: ["terms"], label: "the terms", url: "/terms" },
];

export function quickReply(question) {
  const normalized = cleanText(question, 500).toLowerCase();
  if (!normalized) return null;
  if (/^(hi|hello|hey|good morning|good afternoon|good evening|howdy|thanks|thank you|what's up|whats up)[!.\s]*$/.test(normalized)) {
    return "Hello! Welcome to 3vela. How can I help you today? You can ask about finding products, your dashboard, or the marketplace.";
  }
  if (/\be-?books?\b/.test(normalized)) {
    return "Ebooks are a category on 3vela, with topics like business, learning, health, and stories. Open [Ebooks](/category/ebooks).";
  }
  if (normalized.includes("find a product") || normalized.includes("where should we look")) {
    return "On Find a product, tell us where to look: Jumia, Temu, Amazon, Selar, or another website. Then add the product name and the features you want. Open [Find a product](/consult).";
  }
  const match = NAV.find((item) => item.keys.some((key) => normalized.includes(key)));
  if (match) {
    return `You can find ${match.label}. Open [${match.label}](${match.url}).`;
  }
  return null;
}
