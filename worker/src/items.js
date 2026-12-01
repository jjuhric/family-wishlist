// Wish-list items: storage rules shared by the HTTP API and the chat tools.
import { randomId } from "./auth.js";

const LIMITS = { title: 200, url: 1500, store: 60, notes: 1000, price: 30 };

function clean(value, max) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim().slice(0, max);
  return s === "" ? null : s;
}

export function cleanUrl(value) {
  const s = clean(value, LIMITS.url);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function cleanPriority(value) {
  const n = Number(value);
  return n === 1 || n === 2 || n === 3 ? n : 2;
}

// How one item looks to the person asking. Owners never see who claimed their items.
export function present(row, viewer) {
  const item = {
    id: row.id,
    owner: row.owner,
    title: row.title,
    url: row.url,
    store: row.store,
    notes: row.notes,
    price: row.price,
    priority: row.priority,
    position: row.position,
    image: row.image_id ? `/api/images/${row.image_id}` : row.image_url,
    created_at: row.created_at,
  };
  if (row.owner !== viewer) {
    item.claimed_by = row.claimed_by;
    item.removed = !!row.removed;
  }
  return item;
}

export async function listAll(env, viewer) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM items WHERE removed = 0 OR (claimed_by = ? AND owner != ?) ORDER BY owner, position",
  )
    .bind(viewer, viewer)
    .all();
  return results.map((r) => present(r, viewer));
}

export async function listMine(env, owner) {
  const { results } = await env.DB.prepare("SELECT * FROM items WHERE owner = ? AND removed = 0 ORDER BY position")
    .bind(owner)
    .all();
  return results.map((r) => present(r, owner));
}

export async function addItem(env, owner, input) {
  const title = clean(input.title, LIMITS.title);
  const store = clean(input.store, LIMITS.store);
  if (!title) throw new UserError("Please say what the item is.");
  if (!store) throw new UserError("Please pick a store.");
  const imageId = input.image_id && /^[A-Za-z0-9_-]{8,40}$/.test(input.image_id) ? input.image_id : null;
  const max = await env.DB.prepare("SELECT MAX(position) AS m FROM items WHERE owner = ?").bind(owner).first();
  const now = Date.now();
  const row = {
    id: randomId(),
    owner,
    title,
    url: cleanUrl(input.url),
    store,
    notes: clean(input.notes, LIMITS.notes),
    price: clean(input.price, LIMITS.price),
    priority: cleanPriority(input.priority),
    position: (max?.m ?? 0) + 1,
    image_id: imageId,
    image_url: imageId ? null : cleanUrl(input.image_url),
    created_at: now,
    updated_at: now,
  };
  await env.DB.prepare(
    `INSERT INTO items (id, owner, title, url, store, notes, price, priority, position, image_id, image_url, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(row.id, owner, row.title, row.url, row.store, row.notes, row.price, row.priority, row.position, row.image_id, row.image_url, now, now)
    .run();
  return present(row, owner);
}

async function ownRow(env, owner, id) {
  const row = await env.DB.prepare("SELECT * FROM items WHERE id = ? AND removed = 0").bind(String(id)).first();
  if (!row) throw new UserError("That item isn't on the list any more.", 404);
  if (row.owner !== owner) throw new UserError("You can only change your own list.", 403);
  return row;
}

export async function updateItem(env, owner, id, input) {
  const row = await ownRow(env, owner, id);
  const next = { ...row };
  if ("title" in input) next.title = clean(input.title, LIMITS.title) || row.title;
  if ("store" in input) next.store = clean(input.store, LIMITS.store) || row.store;
  if ("url" in input) next.url = cleanUrl(input.url);
  if ("notes" in input) next.notes = clean(input.notes, LIMITS.notes);
  if ("price" in input) next.price = clean(input.price, LIMITS.price);
  if ("priority" in input) next.priority = cleanPriority(input.priority);
  next.updated_at = Date.now();
  await env.DB.prepare("UPDATE items SET title=?, store=?, url=?, notes=?, price=?, priority=?, updated_at=? WHERE id=?")
    .bind(next.title, next.store, next.url, next.notes, next.price, next.priority, next.updated_at, row.id)
    .run();
  return present(next, owner);
}

// If someone already marked it as bought, keep it (hidden from the owner) so they find out it was removed.
export async function removeItem(env, owner, id) {
  const row = await ownRow(env, owner, id);
  if (row.claimed_by) {
    await env.DB.prepare("UPDATE items SET removed = 1, updated_at = ? WHERE id = ?").bind(Date.now(), row.id).run();
  } else {
    await env.DB.prepare("DELETE FROM items WHERE id = ?").bind(row.id).run();
    if (row.image_id) await env.IMAGES.delete(row.image_id);
  }
}

export async function reorder(env, owner, ids) {
  if (!Array.isArray(ids)) throw new UserError("Bad order.");
  const mine = await listMine(env, owner);
  const known = new Set(mine.map((i) => i.id));
  const ordered = ids.map(String).filter((id) => known.has(id));
  const rest = mine.map((i) => i.id).filter((id) => !ordered.includes(id));
  const all = [...ordered, ...rest];
  if (all.length === 0) return;
  await env.DB.batch(all.map((id, n) => env.DB.prepare("UPDATE items SET position = ? WHERE id = ?").bind(n + 1, id)));
}

export async function claim(env, viewer, id, on) {
  const row = await env.DB.prepare("SELECT * FROM items WHERE id = ?").bind(String(id)).first();
  if (!row) throw new UserError("That item isn't on the list any more.", 404);
  if (row.owner === viewer) throw new UserError("You can't mark your own wish.", 403);
  if (on) {
    if (row.removed) throw new UserError("That item was taken off the list.", 409);
    if (row.claimed_by && row.claimed_by !== viewer) throw new UserError(`${row.claimed_by} is already getting this.`, 409);
    await env.DB.prepare("UPDATE items SET claimed_by = ?, claimed_at = ? WHERE id = ?").bind(viewer, Date.now(), row.id).run();
  } else {
    if (row.claimed_by !== viewer) throw new UserError("Only the person who marked it can undo that.", 403);
    if (row.removed) {
      await env.DB.prepare("DELETE FROM items WHERE id = ?").bind(row.id).run();
      if (row.image_id) await env.IMAGES.delete(row.image_id);
    } else {
      await env.DB.prepare("UPDATE items SET claimed_by = NULL, claimed_at = NULL WHERE id = ?").bind(row.id).run();
    }
  }
}

export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
