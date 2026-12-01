import {
  fetchCloudflareWorker,
  isWorkerUnavailableError,
  readJsonSafe,
} from "@/services/shared/cloudflareWorkerClient";
import { databases } from "@/lib/appwrite";
import { Query } from "appwrite";

const WORKER_URL = import.meta.env.VITE_NOTICES_WORKER_URL;
const DATABASE_ID = import.meta.env.VITE_APPWRITE_DATABASE_ID;
const NOTICES_COLLECTION_ID = "university_notices";
const CACHE_PREFIX = "university_notices:";

function parseJson(value) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function defaultPayload(extra = {}) {
  return {
    notices: [],
    lastFetched: null,
    fromCache: false,
    stale: false,
    ...extra,
  };
}

function normalizeNotices(rawNotices) {
  const list = parseJson(rawNotices);
  if (!Array.isArray(list)) return [];
  return list.map(parseJson)
    .filter((notice) => typeof notice?.title === "string" && notice.title.trim())
    .map(({ title, date, url, category }) => ({
      title,
      date: typeof date === "string" ? date : "",
      url: typeof url === "string" && /^https?:\/\//i.test(url) ? url : null,
      category: typeof category === "string" ? category : "General",
    }));
}

function normalizePayload(data, extra = {}) {
  const lastFetched = data?.lastFetched;
  return {
    notices: normalizeNotices(data?.notices),
    lastFetched: typeof lastFetched === "string" && Number.isFinite(Date.parse(lastFetched)) ? lastFetched : null,
    fromCache: data?.fromCache ?? false,
    stale: data?.stale ?? false,
    ...extra,
  };
}

function readCachedNotices(universityId) {
  if (!universityId || typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}${universityId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.notices ? normalizePayload(parsed) : null;
  } catch {
    return null;
  }
}

function writeCachedNotices(universityId, payload) {
  if (!universityId || typeof window === "undefined") return;
  try {
    localStorage.setItem(
      `${CACHE_PREFIX}${universityId}`,
      JSON.stringify(payload),
    );
  } catch {
    // Ignore storage quota/private mode errors.
  }
}

/**
 * Secondary fallback: fetch cached notices directly from Appwrite collection
 * if the Cloudflare Worker is offline or times out.
 */
async function fetchAppwriteCachedNotices(universityId, signal) {
  if (!universityId || !DATABASE_ID || !databases) return null;
  try {
    const res = await Promise.race([
      databases.listDocuments(DATABASE_ID, NOTICES_COLLECTION_ID, [
        Query.equal("universityId", universityId),
        Query.orderDesc("$updatedAt"),
        Query.limit(1),
      ]),
      new Promise((resolve) => signal.addEventListener("abort", () => resolve(null), { once: true })),
    ]);
    const doc = res?.documents?.[0];
    if (!doc) return null;

    return normalizePayload({
      notices: doc.notices,
      lastFetched: doc.lastFetched ?? doc.$updatedAt ?? null,
      fromCache: true,
      stale: true,
    });
  } catch {
    return null;
  }
}

function newestCache(...candidates) {
  return candidates.reduce((best, candidate) => {
    if (!candidate?.notices.length) return best;
    const timestamp = Date.parse(candidate.lastFetched) || 0;
    return !best || timestamp > (Date.parse(best.lastFetched) || 0) ? candidate : best;
  }, null);
}

function fallbackPayload(universityId, cache, fallbackReason) {
  const payload = { ...defaultPayload(), ...cache, stale: true, fromCache: true, fallbackReason };
  if (cache) writeCachedNotices(universityId, payload);
  return payload;
}

async function resolveFallbackNotices(universityId, fallbackReason) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  try {
    const appwriteCached = await fetchAppwriteCachedNotices(universityId, controller.signal);
    const cache = newestCache(appwriteCached, readCachedNotices(universityId));
    return fallbackPayload(universityId, cache, fallbackReason);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch notices for a university via the Cloudflare Worker.
 * Worker checks Appwrite cache first - only scrapes if stale (> 6hr).
 * Falls back to direct Appwrite read then localStorage on failure.
 *
 * @param {{ universityId: string, noticesUrl: string }} params
 * @returns {Promise<{ notices: Notice[], lastFetched: string, fromCache: boolean, stale?: boolean, fallbackReason?: string }>}
 */
export async function fetchUniversityNotices({ universityId, noticesUrl }) {
  if (!universityId || !noticesUrl) return defaultPayload();

  if (!WORKER_URL) {
    return resolveFallbackNotices(universityId, "worker_not_configured");
  }

  try {
    const res = await fetchCloudflareWorker(WORKER_URL, {
      timeoutMs: 18_000,
      workerName: "Notices worker",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ universityId, noticesUrl }),
    });

    if (!res.ok) {
      const err = await readJsonSafe(res);
      throw new Error(err.error || `Worker error ${res.status}`);
    }

    const data = await res.json();
    const payload = normalizePayload(data);
    if (!payload.notices.length) throw new Error("Worker returned no notices");

    const localCache = readCachedNotices(universityId);
    const cache = payload.fromCache ? newestCache(payload, localCache) : payload;
    if (payload.stale) {
      return fallbackPayload(universityId, cache, "worker_stale");
    }
    const result = cache === payload ? payload : { ...cache, fromCache: true, stale: false };
    writeCachedNotices(universityId, result);
    return result;
  } catch (err) {
    const reason = isWorkerUnavailableError(err)
      ? "worker_unavailable"
      : "worker_error";
    return resolveFallbackNotices(universityId, reason);
  }
}

/**
 * @typedef {Object} Notice
 * @property {string}      title
 * @property {string}      date
 * @property {string|null} url
 * @property {"Examination"|"Event"|"Admission"|"Recruitment"|"Tender"|"General"} category
 */
