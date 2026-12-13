import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type express from 'express';
import type {
  AllergenId,
  DietaryProfile,
  DietType,
  LatLngPoint,
  SelectedBranch,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const CLIENT_HEADER_NAME = 'x-dietguard-client';
export const CLIENT_HEADER_VALUE = 'web-v1';

const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const VALID_DIETS: ReadonlySet<DietType> = new Set([
  'lacto-ovo-vegetarian',
  'lacto-vegetarian',
  'swaminarayan',
  'jain',
]);

const VALID_ALLERGENS: ReadonlySet<AllergenId> = new Set([
  'peanuts',
  'tree-nuts',
  'soy',
  'wheat-gluten',
  'sesame',
]);

function loadFirebaseProjectId(): string {
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const raw = fs.readFileSync(cfgPath, 'utf-8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    return (parsed.projectId || '').trim();
  } catch {
    return '';
  }
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();

// --- Public Key Cache for Firebase ID Token Verification (RS256 via node:crypto) ---

interface CertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certCache: CertCache | null = null;
let inflightCertFetch: Promise<Record<string, string>> | null = null;

async function fetchFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && now < certCache.expiresAtMs) {
    return certCache.certs;
  }

  if (inflightCertFetch) {
    return inflightCertFetch;
  }

  inflightCertFetch = (async () => {
    const res = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      throw new Error(`Unable to fetch Firebase verification keys (${res.status}).`);
    }
    const certs = (await res.json()) as Record<string, string>;
    const cacheControl = res.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.max(300, Math.min(86400, Number(maxAgeMatch[1]))) : 3600;
    certCache = {
      certs,
      expiresAtMs: Date.now() + maxAgeSec * 1000,
    };
    return certs;
  })().finally(() => {
    inflightCertFetch = null;
  });

  return inflightCertFetch;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const jsonStr = Buffer.from(segment, 'base64url').toString('utf-8');
    return JSON.parse(jsonStr) as T;
  } catch {
    return null;
  }
}

export interface VerifiedSession {
  uid: string;
  isAnonymous: boolean;
}

export async function verifyFirebaseIdToken(token: string): Promise<VerifiedSession | null> {
  if (!FIREBASE_PROJECT_ID) {
    return null;
  }
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > 4096) {
    return null;
  }

  const parts = trimmed.split('.');
  if (parts.length !== 3) {
    return null;
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    firebase?: { sign_in_provider?: string };
  }>(payloadB64);

  if (!header || !payload || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;

  if (
    payload.aud !== FIREBASE_PROJECT_ID ||
    payload.iss !== expectedIssuer ||
    typeof payload.sub !== 'string' ||
    !payload.sub ||
    payload.sub.length > 128 ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300
  ) {
    return null;
  }

  let certs = await fetchFirebasePublicCerts(false);
  let pem = certs[header.kid];
  if (!pem) {
    // Handle Google key rotation gracefully with one forced refresh
    certs = await fetchFirebasePublicCerts(true);
    pem = certs[header.kid];
  }
  if (!pem) {
    return null;
  }

  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signatureBytes = Buffer.from(signatureB64, 'base64url');
    const isValid = verifier.verify(pem, signatureBytes);
    if (!isValid) {
      return null;
    }
    return {
      uid: payload.sub,
      isAnonymous: payload.firebase?.sign_in_provider === 'anonymous',
    };
  } catch {
    return null;
  }
}

// --- Client IP & Origin Verification ---

export function getRateLimitClientIp(req: express.Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const candidate = (raw?.split(',')[0] || req.ip || req.socket.remoteAddress || 'unknown')
    .trim()
    .replace(/^::ffff:/, '');
  return candidate || 'unknown';
}

function normalizeHostname(rawHostHeader: string | undefined): string {
  if (!rawHostHeader) return '';
  const first = rawHostHeader.split(',')[0].trim().toLowerCase();
  // Strip optional port while preserving IPv6 literals if present
  if (first.startsWith('[')) {
    const end = first.indexOf(']');
    return end !== -1 ? first.slice(1, end) : first;
  }
  return first.split(':')[0] || '';
}

function getConfiguredAppHostname(): string {
  const raw = (process.env.APP_URL || '').trim();
  if (!raw || raw === 'MY_APP_URL') return '';
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return '';
  }
}

const STATIC_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'dietguard.ai.studio',
  'localhost',
  '127.0.0.1',
]);

export function isAllowedOrigin(req: express.Request): boolean {
  const originHeader = req.headers.origin;
  if (!originHeader) {
    // Same-origin or non-CORS requests may omit Origin; custom header + signed Firebase token still enforce protection
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }

  const originHost = parsed.hostname.toLowerCase();
  if (STATIC_ALLOWED_HOSTS.has(originHost)) {
    return true;
  }

  const reqForwardedHost = normalizeHostname(
    Array.isArray(req.headers['x-forwarded-host'])
      ? req.headers['x-forwarded-host'][0]
      : req.headers['x-forwarded-host'],
  );
  const reqHost = normalizeHostname(req.headers.host);
  const appHost = getConfiguredAppHostname();

  if (
    (reqForwardedHost && originHost === reqForwardedHost) ||
    (reqHost && originHost === reqHost) ||
    (appHost && originHost === appHost)
  ) {
    return true;
  }

  // Allow AI Studio Cloud Run preview/shared hosts
  if (originHost.endsWith('.run.app')) {
    return true;
  }

  return false;
}

// --- Sliding-Window Rate Limiter & Daily Live-AI Circuit Breaker ---

class SlidingWindowLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxKeys: number;
  private lastPruneMs = Date.now();

  constructor(
    windowMs: number,
    maxRequests: number,
    maxKeys = 5000,
  ) {
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
    this.maxKeys = maxKeys;
  }

  check(key: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - this.windowMs;

    if (now - this.lastPruneMs > 60_000 || this.buckets.size > this.maxKeys) {
      this.prune(cutoff);
      this.lastPruneMs = now;
    }

    const existing = this.buckets.get(key);
    const active = existing ? existing.filter((ts) => ts > cutoff) : [];

    if (active.length >= this.maxRequests) {
      this.buckets.set(key, active);
      const oldestMs = active[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldestMs + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    active.push(now);
    this.buckets.set(key, active);
    return { allowed: true, retryAfterSec: 0 };
  }

  private prune(cutoff: number): void {
    for (const [k, timestamps] of this.buckets.entries()) {
      const kept = timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        this.buckets.delete(k);
      } else {
        this.buckets.set(k, kept);
      }
    }
    if (this.buckets.size > this.maxKeys) {
      const excess = this.buckets.size - Math.floor(this.maxKeys * 0.8);
      let removed = 0;
      for (const k of this.buckets.keys()) {
        this.buckets.delete(k);
        removed += 1;
        if (removed >= excess) break;
      }
    }
  }
}

// Per-visitor (Firebase UID) search caps: invisible to normal diners, blocks rapid-fire scripts
const uidMinuteLimiter = new SlidingWindowLimiter(60_000, 6);
const uidHourLimiter = new SlidingWindowLimiter(60 * 60_000, 35);

// Per-IP secondary caps: prevents bypassing UID caps by minting fresh anonymous sessions
const ipMinuteLimiter = new SlidingWindowLimiter(60_000, 12);
const ipHourLimiter = new SlidingWindowLimiter(60 * 60_000, 60);

// Lightweight IP cap on location helper routes
const locationMinuteLimiter = new SlidingWindowLimiter(60_000, 30);

// Global daily live-AI circuit breaker (only incremented on live Gemini calls, never on cache hits)
const parsedDailyLimit = Number(process.env.DAILY_LIVE_SEARCH_LIMIT);
const DAILY_LIVE_SEARCH_LIMIT =
  Number.isFinite(parsedDailyLimit) && parsedDailyLimit >= 20
    ? Math.floor(parsedDailyLimit)
    : 400;

const dailyLiveTimestamps: number[] = [];
const DAY_MS = 24 * 60 * 60 * 1000;

export function consumeDailyLiveSearchBudget(): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - DAY_MS;

  while (dailyLiveTimestamps.length > 0 && dailyLiveTimestamps[0] <= cutoff) {
    dailyLiveTimestamps.shift();
  }

  if (dailyLiveTimestamps.length >= DAILY_LIVE_SEARCH_LIMIT) {
    const oldest = dailyLiveTimestamps[0] ?? now;
    const retryAfterSec = Math.max(60, Math.ceil((oldest + DAY_MS - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  dailyLiveTimestamps.push(now);
  return { allowed: true, retryAfterSec: 0 };
}

// --- Express Security Middleware ---

export function securityHeadersMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Keep geolocation and same-origin camera permitted for GPS & multi-shot menu scanning
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), payment=()');

  const isHttps =
    req.secure ||
    String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase() === 'https';

  if (isHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  next();
}

export function locationRateLimitMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  const ip = getRateLimitClientIp(req);
  const check = locationMinuteLimiter.check(ip);
  if (!check.allowed) {
    res.setHeader('Retry-After', String(check.retryAfterSec));
    res.status(429).json({
      error: 'Too many location lookups. Please wait a moment and try again.',
    });
    return;
  }
  next();
}

export async function requireSecureSearchRequest(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): Promise<void> {
  // 1. Verify request originates from the DietGuard web client (blocks cross-site abuse)
  const clientHeader = String(req.headers[CLIENT_HEADER_NAME] || '').trim();
  if (clientHeader !== CLIENT_HEADER_VALUE || !isAllowedOrigin(req)) {
    res.status(403).json({
      error: 'This search endpoint only accepts requests from the DietGuard app.',
    });
    return;
  }

  // 2. Verify signed Firebase session token (works silently for both Guests and Google users)
  const authHeader = String(req.headers.authorization || '').trim();
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({
      error: 'Your session needs a quick refresh. Please reload the page and try again.',
    });
    return;
  }

  let session: VerifiedSession | null = null;
  try {
    session = await verifyFirebaseIdToken(token);
  } catch (err) {
    console.error('Firebase token verification error:', err);
    res.status(503).json({
      error: 'Unable to verify your session right now. Please try again in a few seconds.',
    });
    return;
  }

  if (!session) {
    res.status(401).json({
      error: 'Your session expired. Please try searching again.',
    });
    return;
  }

  // 3. Enforce per-visitor and per-IP sliding-window rate limits
  const ip = getRateLimitClientIp(req);
  const checks = [
    uidMinuteLimiter.check(session.uid),
    uidHourLimiter.check(session.uid),
    ipMinuteLimiter.check(ip),
    ipHourLimiter.check(ip),
  ];

  const blocked = checks.find((c) => !c.allowed);
  if (blocked) {
    res.setHeader('Retry-After', String(blocked.retryAfterSec));
    res.status(429).json({
      error: `You've made several searches quickly. Please wait ${
        blocked.retryAfterSec >= 60
          ? `${Math.ceil(blocked.retryAfterSec / 60)} minute(s)`
          : `${blocked.retryAfterSec} seconds`
      } and try again.`,
    });
    return;
  }

  res.locals.authUid = session.uid;
  next();
}

// --- Input Sanitization & Safe URL Helpers ---

export function sanitizeSingleLine(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeLatLng(raw: unknown): LatLngPoint | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as { latitude?: unknown; longitude?: unknown };
  const lat = Number(candidate.latitude);
  const lng = Number(candidate.longitude);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return undefined;
  }
  return { latitude: lat, longitude: lng };
}

export function sanitizeSelectedBranch(raw: unknown): SelectedBranch | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const b = raw as Record<string, unknown>;
  const placeId = sanitizeSingleLine(b.placeId, 200);
  const name = sanitizeSingleLine(b.name, 140);
  const formattedAddress = sanitizeSingleLine(b.formattedAddress, 240);
  if (!name && !placeId) return undefined;
  return {
    placeId,
    name,
    formattedAddress,
    latLng: sanitizeLatLng(b.latLng),
  };
}

export function sanitizeDietaryProfile(
  raw: unknown,
): (DietaryProfile & { diet: DietType }) | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (typeof p.diet !== 'string' || !VALID_DIETS.has(p.diet as DietType)) {
    return null;
  }

  const allergens: AllergenId[] = [];
  if (Array.isArray(p.allergens)) {
    for (const item of p.allergens) {
      if (
        typeof item === 'string' &&
        VALID_ALLERGENS.has(item as AllergenId) &&
        !allergens.includes(item as AllergenId)
      ) {
        allergens.push(item as AllergenId);
      }
      if (allergens.length >= 5) break;
    }
  }

  const customAllergens: string[] = [];
  if (Array.isArray(p.customAllergens)) {
    for (const item of p.customAllergens) {
      const clean = sanitizeSingleLine(item, 40);
      if (clean && !customAllergens.includes(clean)) {
        customAllergens.push(clean);
      }
      if (customAllergens.length >= 10) break;
    }
  }

  return {
    diet: p.diet as DietType,
    allergens,
    dairyFree: Boolean(p.dairyFree),
    customAllergens,
  };
}

export function sanitizeExternalUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

// --- Menu Photo Scan Specific Guardrails ---

const scanUidHourLimiter = new SlidingWindowLimiter(60 * 60_000, 12);
const scanIpHourLimiter = new SlidingWindowLimiter(60 * 60_000, 24);

export function menuScanRateLimitMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  const uid = String(res.locals.authUid || 'anon');
  const ip = getRateLimitClientIp(req);
  const blocked = [scanUidHourLimiter.check(uid), scanIpHourLimiter.check(ip)].find(
    (c) => !c.allowed,
  );
  if (blocked) {
    res.setHeader('Retry-After', String(blocked.retryAfterSec));
    res.status(429).json({
      error: `You've scanned several menus recently. Please wait ${
        blocked.retryAfterSec >= 60
          ? `${Math.ceil(blocked.retryAfterSec / 60)} minute(s)`
          : `${blocked.retryAfterSec} seconds`
      } before scanning another menu.`,
    });
    return;
  }
  next();
}

const ALLOWED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export interface SanitizedScanImage {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: string;
}

export function sanitizeMenuScanImages(raw: unknown): SanitizedScanImage[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 4) {
    return null;
  }

  const sanitized: SanitizedScanImage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const obj = item as Record<string, unknown>;
    const mimeType = typeof obj.mimeType === 'string' ? obj.mimeType.trim().toLowerCase() : '';
    const rawData = typeof obj.data === 'string' ? obj.data.trim() : '';

    if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
      return null;
    }

    // Strip optional data URL prefix if client sent one, then strictly validate base64 payload size (~1.2MB raw cap per photo)
    const base64 = rawData.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
    if (base64.length < 100 || base64.length > 1_750_000) {
      return null;
    }
    if (!/^[A-Za-z0-9+/=\r\n]+$/.test(base64)) {
      return null;
    }

    sanitized.push({
      mimeType: mimeType as 'image/jpeg' | 'image/png' | 'image/webp',
      data: base64.replace(/[\r\n]+/g, ''),
    });
  }

  return sanitized;
}

