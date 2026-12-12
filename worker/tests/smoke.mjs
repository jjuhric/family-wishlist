// Smoke test: starts the worker locally with `wrangler dev` (miniflare, no
// network to Cloudflare, nothing deployed), asks a few routes that need no
// login and no AI, and prints what came back so two runs can be compared.
// Run: npm test   (exits 1 if an answer is not what the app gives today)
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const ORIGIN = "http://localhost:8080";

const checks = [
  { name: "CORS preflight", method: "OPTIONS", path: "/api/items", status: 204 },
  { name: "not logged in", method: "GET", path: "/api/me", status: 401, body: { error: "Please log in again.", login: true } },
  { name: "missing image", method: "GET", path: "/api/images/abcdefgh12", status: 404, text: "Not found" },
  // Guests: a name, no PIN. They can see the lists and mark gifts, nothing else.
  { name: "guest: no name", method: "POST", path: "/api/guest", json: { name: " " }, status: 400, body: { error: "Type your name (2 to 30 letters)." } },
  { name: "guest: family name", method: "POST", path: "/api/guest", json: { name: "faith" }, status: 400, body: { error: "faith has their own button. Go back and tap it." } },
  { name: "guest: odd characters", method: "POST", path: "/api/guest", json: { name: "<b>Bob</b>" }, status: 400 },
  { name: "guest: sign in", method: "POST", path: "/api/guest", json: { name: "  Grandma   Sue " }, status: 200, saveToken: true },
  { name: "guest: who am I", method: "GET", path: "/api/me", guest: true, status: 200, body: { name: "Grandma Sue (guest)", admin: false, guest: true } },
  { name: "guest: see lists", method: "GET", path: "/api/items", guest: true, status: 200 },
  { name: "guest: mark missing gift", method: "POST", path: "/api/items/nosuchitem1/claim", guest: true, status: 404 },
  { name: "guest: can't add", method: "POST", path: "/api/items", guest: true, json: { title: "x", store: "Amazon" }, status: 403 },
  { name: "guest: can't edit", method: "PATCH", path: "/api/items/nosuchitem1", guest: true, json: { title: "x" }, status: 403 },
  { name: "guest: can't upload", method: "POST", path: "/api/images", guest: true, status: 403 },
  { name: "guest: can't chat", method: "POST", path: "/api/chat", guest: true, json: { messages: [] }, status: 403 },
  { name: "guest: can't reset PINs", method: "POST", path: "/api/admin/reset-pin", guest: true, json: { name: "Faith" }, status: 403 },
  { name: "guest: forged token", method: "GET", path: "/api/me", forged: true, status: 401 },
];

// Run wrangler's own CLI with this node (no shell, no npx), so stopping it
// reaches wrangler and the workerd processes it starts.
const cli = fileURLToPath(new URL("../node_modules/wrangler/wrangler-dist/cli.js", import.meta.url));
const dev = spawn(process.execPath, [cli, "dev", "--local", "--port", String(PORT), "--ip", "127.0.0.1"], {
  stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
});
let log = "";
dev.stdout.on("data", (d) => (log += d));
dev.stderr.on("data", (d) => (log += d));

// Stop wrangler and wait until it is gone (exiting first crashes node on Windows).
function stop() {
  const closed = new Promise((r) => dev.once("close", r));
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(dev.pid), "/T", "/F"], { windowsHide: true });
  else dev.kill("SIGTERM");
  return Promise.race([closed, new Promise((r) => setTimeout(r, 10000))]);
}

async function waitUp() {
  for (let i = 0; i < 120; i++) {
    try { await fetch(BASE + "/api/me"); return; } catch { await new Promise((r) => setTimeout(r, 500)); }
  }
  throw new Error("wrangler dev did not start:\n" + log);
}

// Local tables for the routes that read the lists (safe to run again: IF NOT EXISTS / OR IGNORE).
const schema = spawn(process.execPath, [cli, "d1", "execute", "family-wishlist", "--local", "--file=schema.sql"], {
  stdio: "ignore", windowsHide: true, cwd: fileURLToPath(new URL("..", import.meta.url)),
});
await new Promise((r) => schema.once("close", r));
// Clear the LOCAL test PINs so the gift test below can sign in as Faith and Jeff with 1234.
const reset = spawn(process.execPath, [cli, "d1", "execute", "family-wishlist", "--local", "--command",
  "UPDATE users SET pin_hash = NULL, pin_salt = NULL, fails = 0, locked_until = 0 WHERE name IN ('Faith', 'Jeff')"], {
  stdio: "ignore", windowsHide: true, cwd: fileURLToPath(new URL("..", import.meta.url)),
});
await new Promise((r) => reset.once("close", r));

let failed = 0;
let guestToken = "";
try {
  await waitUp();
  for (const c of checks) {
    const headers = { Origin: ORIGIN };
    if (c.json) headers["Content-Type"] = "application/json";
    if (c.guest) headers.Authorization = "Bearer " + guestToken;
    if (c.forged) {
      const [body] = guestToken.split(".");
      const claims = JSON.parse(Buffer.from(body, "base64url").toString());
      claims.u = "Faith";
      delete claims.g;
      headers.Authorization = `Bearer ${Buffer.from(JSON.stringify(claims)).toString("base64url")}.${guestToken.split(".")[1]}`;
    }
    const res = await fetch(BASE + c.path, { method: c.method, headers, body: c.json ? JSON.stringify(c.json) : undefined });
    const text = await res.text();
    if (c.saveToken) guestToken = JSON.parse(text).token || "";
    const cors = res.headers.get("access-control-allow-origin");
    let ok = res.status === c.status && cors === ORIGIN;
    if (c.body) ok = ok && JSON.stringify(JSON.parse(text)) === JSON.stringify(c.body);
    if (c.text) ok = ok && text === c.text;
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${c.name}: ${res.status} cors=${cors} body=${text.slice(0, 80)}`);
  }

  // The rule that matters: a guest's gift shows to everyone except the person getting it.
  // Local database only (wrangler dev --local); these test PINs never touch the live site.
  const call = async (path, token, method = "GET", json) => {
    const headers = { Origin: ORIGIN, Authorization: "Bearer " + token };
    if (json) headers["Content-Type"] = "application/json";
    const res = await fetch(BASE + path, { method, headers, body: json ? JSON.stringify(json) : undefined });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const login = async (name) => {
    const r = await call("/api/login", "", "POST", { name, pin: "1234" });
    if (!r.data.token) throw new Error(`local login for ${name} failed: ${r.data.error}`);
    return r.data.token;
  };
  const faith = await login("Faith");
  const jeff = await login("Jeff");
  // Clear gifts an earlier, interrupted run left behind, then add a fresh one.
  for (const old of (await call("/api/items", jeff)).data.filter((i) => i.owner === "Faith" && i.title === "Smoke test gift")) {
    if (old.claimed_by) await call(`/api/items/${old.id}/claim`, guestToken, "DELETE");
    await call(`/api/items/${old.id}`, faith, "DELETE");
  }
  const item = (await call("/api/items", faith, "POST", { title: "Smoke test gift", store: "Amazon" })).data;
  const see = async (token) => (await call("/api/items", token)).data.find((i) => i.id === item.id);
  const flow = [
    ["guest marks Faith's gift", (await call(`/api/items/${item.id}/claim`, guestToken, "POST")).status === 200],
    ["guest sees it as theirs", (await see(guestToken))?.claimed_by === "Grandma Sue (guest)"],
    ["Jeff sees the guest got it", (await see(jeff))?.claimed_by === "Grandma Sue (guest)"],
    ["Faith does not see it", (await see(faith)) && !("claimed_by" in (await see(faith)))],
    ["Jeff can't take it from the guest", (await call(`/api/items/${item.id}/claim`, jeff, "POST")).status === 409],
    ["Jeff can't undo the guest's mark", (await call(`/api/items/${item.id}/claim`, jeff, "DELETE")).status === 403],
    ["guest undoes it", (await call(`/api/items/${item.id}/claim`, guestToken, "DELETE")).status === 200],
    ["guest can't remove Faith's item", (await call(`/api/items/${item.id}`, guestToken, "DELETE")).status === 403],
  ];
  await call(`/api/items/${item.id}`, faith, "DELETE");
  for (const [name, ok] of flow) {
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  }
} catch (e) {
  failed++;
  console.error(e.message);
} finally {
  await stop();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exitCode = failed ? 1 : 0;
