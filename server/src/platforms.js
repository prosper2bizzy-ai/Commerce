// Allowed marketplaces for "Find a product". The server never trusts the browser.
import { HttpError } from "./util.js";

export const PLATFORM_IDS = ["jumia", "temu", "amazon", "selar", "other"];

const LABELS = {
  jumia: "Jumia",
  temu: "Temu",
  amazon: "Amazon",
  selar: "Selar",
  other: "Other",
};

const OTHER_RE = /^[\p{L}\p{N}][\p{L}\p{N} .\-]{1,59}$/u;

export function parsePlatforms(body) {
  let list = body?.platforms;
  if (typeof list === "string") {
    list = list.split(",").map((part) => part.trim()).filter(Boolean);
  }
  if (!Array.isArray(list) || list.length === 0) {
    throw new HttpError(400, "Choose at least one platform.");
  }
  const platforms = [];
  for (const raw of list) {
    const id = String(raw ?? "").trim().toLowerCase();
    if (!PLATFORM_IDS.includes(id)) throw new HttpError(400, "Choose a platform from the list.");
    if (!platforms.includes(id)) platforms.push(id);
  }
  if (!platforms.length) throw new HttpError(400, "Choose at least one platform.");
  let other = null;
  if (platforms.includes("other")) {
    other = String(body?.other_platform ?? "").trim();
    if (!other) throw new HttpError(400, "Enter the website name.");
    if (!OTHER_RE.test(other)) {
      throw new HttpError(400, "Enter a website name using letters, numbers, spaces, dots, or hyphens.");
    }
  }
  return { platforms, other_platform: other };
}

export function formatPlatforms(row) {
  const list = Array.isArray(row?.platforms) ? row.platforms : [];
  if (!list.length) return "";
  return list
    .map((id) => {
      if (id === "other" && row?.other_platform) return `Other: ${row.other_platform}`;
      return LABELS[id] || id;
    })
    .join(", ");
}
