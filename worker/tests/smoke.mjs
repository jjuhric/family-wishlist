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

let failed = 0;
try {
  await waitUp();
  for (const c of checks) {
    const res = await fetch(BASE + c.path, { method: c.method, headers: { Origin: ORIGIN } });
    const text = await res.text();
    const cors = res.headers.get("access-control-allow-origin");
    let ok = res.status === c.status && cors === ORIGIN;
    if (c.body) ok = ok && JSON.stringify(JSON.parse(text)) === JSON.stringify(c.body);
    if (c.text) ok = ok && text === c.text;
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${c.name}: ${res.status} cors=${cors} body=${text.slice(0, 80)}`);
  }
} catch (e) {
  failed++;
  console.error(e.message);
} finally {
  await stop();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exitCode = failed ? 1 : 0;
