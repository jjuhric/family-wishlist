// Best-effort product title / picture / price from a pasted link. Many big stores block this; that's fine.
import { cleanUrl, UserError } from "./items.js";

const MAX_BYTES = 400_000;

function meta(html, names) {
  for (const name of names) {
    const re = new RegExp(
      `<meta[^>]+(?:property|name|itemprop)=["']${name}["'][^>]*content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name|itemprop)=["']${name}["']`,
      "i",
    );
    const m = html.match(re);
    if (m) return decode(m[1] || m[2]);
  }
  return null;
}

function decode(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

export async function preview(raw) {
  const url = cleanUrl(raw);
  if (!url) throw new UserError("That doesn't look like a web link.");
  const host = new URL(url).hostname;
  if (/^[\d.]+$/.test(host) || host.includes(":") || !host.includes(".")) throw new UserError("That doesn't look like a store link.");

  const out = { url, title: null, image_url: null, price: null };
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; FamilyWishlist/1.0)",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok || !(res.headers.get("Content-Type") || "").includes("html")) return out;
    const reader = res.body.getReader();
    let html = "";
    const dec = new TextDecoder();
    while (html.length < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      html += dec.decode(value, { stream: true });
    }
    reader.cancel().catch(() => {});
    out.title = meta(html, ["og:title", "twitter:title"]) || (html.match(/<title[^>]*>([^<]{1,300})<\/title>/i)?.[1] ?? null);
    if (out.title) out.title = decode(out.title).slice(0, 200);
    out.image_url = cleanUrl(meta(html, ["og:image", "og:image:secure_url", "twitter:image"]));
    const amount = meta(html, ["product:price:amount", "og:price:amount", "price"]);
    if (amount && /^\$?\d[\d,]*(\.\d{1,2})?$/.test(amount)) out.price = amount.startsWith("$") ? amount : `$${amount}`;
  } catch {
    // Timeouts and blocked sites just mean no preview.
  }
  return out;
}
