// PIN login + signed session tokens.
const enc = new TextEncoder();

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export function randomId(bytes = 12) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function hashPin(pin, salt) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: 5000 },
    key,
    256,
  );
  return b64url(bits);
}

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

const SESSION_DAYS = 60;

// A guest token carries the guest's own name (g: 1) and has no row in the users table.
export async function makeToken(env, name, version, guest = false) {
  const claims = { u: name, v: version, exp: Date.now() + SESSION_DAYS * 864e5 };
  if (guest) claims.g = 1;
  const body = b64url(enc.encode(JSON.stringify(claims)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(env.SESSION_SECRET), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

// Returns { name, guest }, or null when the token is missing, forged, expired or revoked.
// A guest's name is "Grandma (guest)", so it can never match a family member.
export async function readToken(env, request) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify("HMAC", await hmacKey(env.SESSION_SECRET), fromB64url(sig), enc.encode(body));
  } catch {
    return null;
  }
  if (!ok) return null;
  let claims;
  try {
    claims = JSON.parse(new TextDecoder().decode(fromB64url(body)));
  } catch {
    return null;
  }
  if (!claims.u || claims.exp < Date.now()) return null;
  if (claims.g) {
    if (claims.v !== guestVersion(env)) return null;
    const name = guestName(claims.u);
    return name ? { name: `${name} (guest)`, guest: true } : null;
  }
  const row = await env.DB.prepare("SELECT token_version FROM users WHERE name = ?").bind(claims.u).first();
  if (!row || row.token_version !== claims.v) return null;
  return { name: claims.u, guest: false };
}

// Raise GUEST_VERSION in wrangler.toml and deploy to sign every guest out at once.
export const guestVersion = (env) => Number(env.GUEST_VERSION || 1);

// A guest's typed name, tidied, or null if it can't be used.
export function guestName(raw, family = []) {
  const name = String(raw ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 30) return null;
  if (!/^[\p{L}\p{M}' .-]+$/u.test(name)) return null;
  if (family.some((f) => f.toLowerCase() === name.toLowerCase())) return null;
  return name;
}
