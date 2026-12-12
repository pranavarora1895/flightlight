import {
  DEVICE_COOKIE,
  MAGIC_LINK_MINUTES,
  SESSION_COOKIE,
  SESSION_DAYS,
  TRUSTED_DEVICE_DAYS,
} from "./constants";
import {
  consumeMagicLink,
  createMagicLink,
  createSession,
  deleteSession,
  getUserByEmail,
  getUserById,
  getUserBySessionToken,
  upsertUser,
} from "./db";
import { sendMagicLinkEmail } from "./email";
import type { Env, User } from "./types";

async function hmacSign(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(value),
  );
  return btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function verifySignature(
  secret: string,
  value: string,
  signature: string,
): Promise<boolean> {
  const expected = await hmacSign(secret, value);
  return timingSafeEqual(expected, signature);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

export function parseCookies(header: string | null): Record<string, string> {
  if (!header) return {};
  return Object.fromEntries(
    header.split(";").map((part) => {
      const [key, ...rest] = part.trim().split("=");
      return [key, rest.join("=")];
    }),
  );
}

export function buildSessionCookie(token: string, secure: boolean): string {
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookie(secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export async function getSessionUser(
  env: Env,
  request: Request,
): Promise<User | null> {
  if (!env.SESSION_SECRET) return null;

  const cookies = parseCookies(request.headers.get("Cookie"));
  const raw = cookies[SESSION_COOKIE];
  if (!raw) return null;

  const [token, signature] = raw.split(".");
  if (!token || !signature) return null;

  try {
    const valid = await verifySignature(env.SESSION_SECRET, token, signature);
    if (!valid) return null;
    return getUserBySessionToken(env.DB, token);
  } catch {
    return null;
  }
}

export async function createSignedSession(
  env: Env,
  userId: string,
  secure: boolean,
): Promise<string> {
  const token = await createSession(env.DB, userId, SESSION_DAYS);
  const signature = await hmacSign(env.SESSION_SECRET, token);
  return buildSessionCookie(`${token}.${signature}`, secure);
}

export async function loginWithInvite(
  env: Env,
  email: string,
  inviteCode: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!email.trim() || !email.includes("@")) {
    return { ok: false, error: "Enter a valid email address." };
  }

  const existing = await getUserByEmail(env.DB, email);
  let user: User;

  if (existing) {
    if (!existing.active) {
      return { ok: false, error: "This account has been disabled. Ask the family admin to turn it back on." };
    }
    user = existing;
  } else {
    if (inviteCode.trim() !== env.INVITE_CODE) {
      return {
        ok: false,
        error: "Invalid invite code. New users need the family invite code.",
      };
    }
    user = await upsertUser(env.DB, email);
  }

  const token = await createMagicLink(env.DB, user.email, MAGIC_LINK_MINUTES);
  const verifyUrl = `${env.APP_URL}/auth/verify?token=${encodeURIComponent(token)}`;

  await sendMagicLinkEmail(env, user.email, verifyUrl);
  return { ok: true };
}

export async function verifyMagicLink(
  env: Env,
  token: string,
  secure: boolean,
): Promise<{ cookie: string; user: User } | null> {
  const email = await consumeMagicLink(env.DB, token);
  if (!email) return null;

  const user = await upsertUser(env.DB, email);
  const cookie = await createSignedSession(env, user.id, secure);
  return { cookie, user };
}

export async function logout(env: Env, request: Request): Promise<void> {
  const cookies = parseCookies(request.headers.get("Cookie"));
  const raw = cookies[SESSION_COOKIE];
  if (!raw) return;

  const [token] = raw.split(".");
  if (token) {
    await deleteSession(env.DB, token);
  }
}

// ---------- trusted devices ----------
// After an email sign-in, the browser gets a signed device cookie. While it is
// valid, "Continue as <email>" signs in with one click and no email.

const deviceKey = (token: string) => `auth:device:${token}`;

function buildCookie(name: string, value: string, maxAgeSeconds: number, secure: boolean): string {
  const parts = [`${name}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export async function createTrustedDevice(env: Env, userId: string, secure: boolean): Promise<string> {
  const token = crypto.randomUUID();
  await env.PRICE_HISTORY.put(deviceKey(token), userId, { expirationTtl: TRUSTED_DEVICE_DAYS * 86400 });
  const signature = await hmacSign(env.SESSION_SECRET, `device:${token}`);
  return buildCookie(DEVICE_COOKIE, `${token}.${signature}`, TRUSTED_DEVICE_DAYS * 86400, secure);
}

function readDeviceToken(request: Request): { token: string; signature: string } | null {
  const raw = parseCookies(request.headers.get("Cookie"))[DEVICE_COOKIE];
  if (!raw) return null;
  const [token, signature] = raw.split(".");
  return token && signature ? { token, signature } : null;
}

export async function getTrustedDeviceUser(env: Env, request: Request): Promise<User | null> {
  if (!env.SESSION_SECRET) return null;
  const cookie = readDeviceToken(request);
  if (!cookie) return null;
  try {
    if (!(await verifySignature(env.SESSION_SECRET, `device:${cookie.token}`, cookie.signature))) return null;
    const userId = await env.PRICE_HISTORY.get(deviceKey(cookie.token));
    if (!userId) return null;
    const user = await getUserById(env.DB, userId);
    return user && user.active ? user : null;
  } catch {
    return null;
  }
}

export async function forgetTrustedDevice(env: Env, request: Request, secure: boolean): Promise<string> {
  const cookie = readDeviceToken(request);
  if (cookie) await env.PRICE_HISTORY.delete(deviceKey(cookie.token));
  return buildCookie(DEVICE_COOKIE, "", 0, secure);
}
