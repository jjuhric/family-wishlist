import Anthropic from "@anthropic-ai/sdk";
import { guestName, guestVersion, hashPin, makeToken, randomId, readToken } from "./auth.js";
import { ADMIN, FAMILY, NUDGES, NUDGE_DAYS } from "./family.js";
import { addItem, claim, listAll, removeItem, reorder, updateItem, UserError } from "./items.js";
import { chat } from "./chat.js";
import { preview } from "./preview.js";

const MAX_IMAGE = 2 * 1024 * 1024;
const MAX_PDF = 10 * 1024 * 1024;
const MAX_FAILS = 5;
const LOCK_MINUTES = 15;

function cors(env, request) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim());
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0] || "",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new UserError("Bad request.");
  }
}

function imageType(bytes) {
  const b = new Uint8Array(bytes.slice(0, 12));
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  if (String.fromCharCode(...b.slice(0, 5)) === "%PDF-") return "application/pdf";
  return null;
}

async function login(env, body) {
  const name = String(body?.name || "");
  const pin = String(body?.pin || "");
  if (!FAMILY[name]) throw new UserError("Pick your name.");
  if (!/^\d{4}$/.test(pin)) throw new UserError("Your PIN is 4 numbers.");
  const user = await env.DB.prepare("SELECT * FROM users WHERE name = ?").bind(name).first();
  if (!user) throw new UserError("Pick your name.");
  const now = Date.now();
  if (user.locked_until > now) {
    const mins = Math.ceil((user.locked_until - now) / 60000);
    throw new UserError(`Too many wrong tries. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`, 429);
  }
  if (!user.pin_hash) {
    // First visit: this PIN becomes theirs.
    const salt = randomId(16);
    await env.DB.prepare("UPDATE users SET pin_hash = ?, pin_salt = ?, fails = 0, locked_until = 0 WHERE name = ?")
      .bind(await hashPin(pin, salt), salt, name)
      .run();
    return { token: await makeToken(env, name, user.token_version), name, created: true };
  }
  if ((await hashPin(pin, user.pin_salt)) !== user.pin_hash) {
    const fails = user.fails + 1;
    const lock = fails >= MAX_FAILS ? now + LOCK_MINUTES * 60000 : 0;
    await env.DB.prepare("UPDATE users SET fails = ?, locked_until = ? WHERE name = ?").bind(lock ? 0 : fails, lock, name).run();
    throw new UserError(lock ? `Too many wrong tries. Try again in ${LOCK_MINUTES} minutes.` : "That PIN isn't right.", 401);
  }
  await env.DB.prepare("UPDATE users SET fails = 0 WHERE name = ?").bind(name).run();
  return { token: await makeToken(env, name, user.token_version), name };
}

// Guests type a name (no PIN). They can only look at the lists and mark gifts.
async function guestLogin(env, body) {
  const name = guestName(body?.name, Object.keys(FAMILY));
  if (!name) {
    const typed = String(body?.name ?? "").trim();
    if (Object.keys(FAMILY).some((f) => f.toLowerCase() === typed.toLowerCase())) {
      throw new UserError(`${typed} has their own button. Go back and tap it.`);
    }
    throw new UserError("Type your name (2 to 30 letters).");
  }
  return { token: await makeToken(env, name, guestVersion(env), true), name: `${name} (guest)`, guest: true };
}

// What a guest may do: see who they are, see the lists, mark or unmark a gift.
function guestAllowed(path, method) {
  if (path === "/api/me" && method === "GET") return true;
  if (path === "/api/items" && method === "GET") return true;
  return /^\/api\/items\/[A-Za-z0-9_-]+\/claim$/.test(path) && (method === "POST" || method === "DELETE");
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // Public routes
  if (path === "/api/family" && method === "GET") {
    const { results } = await env.DB.prepare("SELECT name, pin_hash IS NOT NULL AS has_pin FROM users").all();
    const order = Object.keys(FAMILY);
    results.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
    return json(results.map((r) => ({ name: r.name, has_pin: !!r.has_pin })));
  }
  if (path === "/api/login" && method === "POST") return json(await login(env, await readJson(request)));
  if (path === "/api/guest" && method === "POST") return json(await guestLogin(env, await readJson(request)));
  const img = path.match(/^\/api\/images\/([A-Za-z0-9_-]{8,40})$/);
  if (img && method === "GET") {
    const { value, metadata } = await env.IMAGES.getWithMetadata(img[1], { type: "arrayBuffer" });
    if (!value) return new Response("Not found", { status: 404 });
    return new Response(value, {
      headers: {
        "Content-Type": metadata?.mime || "image/jpeg",
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      },
    });
  }

  // Everything else needs a login
  const session = await readToken(env, request);
  if (!session) return json({ error: "Please log in again.", login: true }, 401);
  const user = session.name;
  if (session.guest && !guestAllowed(path, method)) throw new UserError("Guests can look at the lists and mark gifts, but can't do that.", 403);

  if (path === "/api/me" && method === "GET") return json({ name: user, admin: !session.guest && user === ADMIN, guest: session.guest });
  if (path === "/api/nudge" && method === "GET") {
    // At most one nudge question per person per week; asking marks it as shown.
    const row = await env.DB.prepare("SELECT last_nudge, nudge_n FROM users WHERE name = ?").bind(user).first();
    if (Date.now() - row.last_nudge < NUDGE_DAYS * 864e5) return json({ nudge: null });
    const n = row.nudge_n % NUDGES.length;
    await env.DB.prepare("UPDATE users SET last_nudge = ?, nudge_n = ? WHERE name = ?").bind(Date.now(), row.nudge_n + 1, user).run();
    return json({ nudge: { id: n, question: NUDGES[n] } });
  }
  if (path === "/api/items" && method === "GET") return json(await listAll(env, user));
  if (path === "/api/items" && method === "POST") return json(await addItem(env, user, await readJson(request)), 201);
  if (path === "/api/items/reorder" && method === "POST") {
    await reorder(env, user, (await readJson(request)).ids);
    return json({ ok: true });
  }
  const item = path.match(/^\/api\/items\/([A-Za-z0-9_-]+)(\/claim)?$/);
  if (item) {
    const [, id, isClaim] = item;
    if (isClaim && (method === "POST" || method === "DELETE")) {
      await claim(env, user, id, method === "POST");
      return json({ ok: true });
    }
    if (!isClaim && method === "PATCH") return json(await updateItem(env, user, id, await readJson(request)));
    if (!isClaim && method === "DELETE") {
      await removeItem(env, user, id);
      return json({ ok: true });
    }
  }
  if ((path === "/api/images" || path === "/api/files") && method === "POST") {
    // /api/images: pictures for list items. /api/files: chat attachments (pictures or PDFs).
    const forChat = path === "/api/files";
    const bytes = await request.arrayBuffer();
    const mime = imageType(bytes);
    if (!mime || (mime === "application/pdf" && !forChat)) {
      throw new UserError(forChat ? "I can read pictures, PDFs, Word and text files." : "That file isn't a picture.", 415);
    }
    if (bytes.byteLength > (mime === "application/pdf" ? MAX_PDF : MAX_IMAGE)) {
      throw new UserError(mime === "application/pdf" ? "That PDF is too big (10 MB max)." : "That picture is too big.", 413);
    }
    const id = randomId();
    await env.IMAGES.put(id, bytes, { metadata: { mime, owner: user } });
    return json({ id, url: `/api/images/${id}`, mime }, 201);
  }
  if (path === "/api/preview" && method === "GET") return json(await preview(url.searchParams.get("url")));
  if (path === "/api/chat" && method === "POST") return json(await chat(env, user, await readJson(request), url.origin));
  if (path === "/api/admin/reset-pin" && method === "POST") {
    if (user !== ADMIN) throw new UserError("Only Jeff can do that.", 403);
    const name = String((await readJson(request)).name || "");
    if (!FAMILY[name]) throw new UserError("Unknown name.");
    await env.DB.prepare("UPDATE users SET pin_hash = NULL, pin_salt = NULL, fails = 0, locked_until = 0, token_version = token_version + 1 WHERE name = ?")
      .bind(name)
      .run();
    return json({ ok: true });
  }
  return json({ error: "Not found" }, 404);
}

export default {
  async fetch(request, env) {
    const headers = cors(env, request);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    let response;
    try {
      response = await route(request, env);
    } catch (err) {
      if (err instanceof UserError) response = json({ error: err.message }, err.status);
      else if (err instanceof Anthropic.RateLimitError) response = json({ error: "The helper is busy right now. Try again in a minute." }, 503);
      else if (err instanceof Anthropic.AuthenticationError) {
        console.error("Anthropic key rejected");
        response = json({ error: "The helper isn't working right now. Tell Jeff." }, 503);
      } else if (err instanceof Anthropic.APIError) {
        console.error("Anthropic error", err.status, err.message);
        response = json({ error: "The helper had a hiccup. Try again." }, 502);
      } else {
        console.error(err?.stack || err);
        response = json({ error: "Something went wrong. Try again." }, 500);
      }
    }
    const out = new Response(response.body, response);
    for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
    return out;
  },
};
