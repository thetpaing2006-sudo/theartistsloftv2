/**
 * /api/guestbook
 *  GET            public  -> approved notes (+ the caller's own notes, via x-gb-owner header)
 *                            private notes come back WITHOUT text for everyone except their owner and the admin
 *  GET ?admin=1   admin   -> everything, with email / real name / visitor id
 *  POST           public  -> sign the book (always saved as "pending")
 *  POST action=delete       owner deletes own note (id + owner_token)
 *  POST action=admin_set    admin sets status approved | hidden | pending
 *  POST action=admin_delete admin deletes a note
 */
import { isAuthorized, jsonResponse } from "./_auth.js";
import { ensureSchema, getDb } from "./_schema.js";
import { resolveVisitorId } from "./_visitor.js";

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
const newToken = () => { const a = new Uint8Array(24); crypto.getRandomValues(a); return hex(a); };
const clean = (v, n) => String(v || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, n);
const iso = (s) => (s ? String(s).replace(" ", "T") + "Z" : null);
const COLS = "id,name,real_name,message,country,email,consent,artwork,is_private,status,visitor_id,owner_hash,created_at";

function shape(r, { admin, mine }) {
  const hide = !!r.is_private && !mine && !admin;
  const o = {
    id: r.id,
    name: r.name,
    msg: hide ? null : r.message,
    country: r.country || "",
    date: iso(r.created_at),
    art: r.artwork || "",
    priv: !!r.is_private,
    status: r.status,
    mine: !!mine
  };
  if (hide) o.len = String(r.message || "").length; // only the length leaves the server
  if (admin) {
    o.real = r.real_name && r.real_name !== r.name ? r.real_name : "";
    o.email = r.email || "";
    o.consent = !!r.consent;
    o.visitor_id = r.visitor_id || "";
  }
  return o;
}

export async function onRequestGet({ request, env }) {
  try {
    await ensureSchema(env).catch(() => {}); // reading must not fail just because a schema upgrade raced
    const db = getDb(env);
    const url = new URL(request.url);
    const admin = url.searchParams.get("admin") === "1";
    if (admin && !isAuthorized(request, env)) return jsonResponse({ ok: false, error: "Unauthorized" }, 401);

    const tokens = (request.headers.get("x-gb-owner") || "")
      .split(",").map((t) => t.trim()).filter((t) => /^[a-f0-9]{48}$/.test(t)).slice(0, 20);
    const hashes = await Promise.all(tokens.map(sha256));
    const mineSet = new Set(hashes);

    let rows;
    if (admin) {
      rows = (await db.prepare(`SELECT ${COLS} FROM guestbook_entries ORDER BY created_at DESC, id DESC LIMIT 500`).all()).results || [];
    } else if (hashes.length) {
      const ph = hashes.map((_, i) => `?${i + 1}`).join(",");
      rows = (await db.prepare(
        `SELECT ${COLS} FROM guestbook_entries
         WHERE status = 'approved' OR (owner_hash IN (${ph}) AND status != 'hidden')
         ORDER BY created_at DESC, id DESC LIMIT 300`
      ).bind(...hashes).all()).results || [];
    } else {
      rows = (await db.prepare(
        `SELECT ${COLS} FROM guestbook_entries WHERE status = 'approved' ORDER BY created_at DESC, id DESC LIMIT 300`
      ).all()).results || [];
    }
    return jsonResponse({ ok: true, entries: rows.map((r) => shape(r, { admin, mine: !admin && mineSet.has(r.owner_hash) })) });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || "Failed to load guest book" }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json().catch(() => ({}));
    const action = String(body.action || "sign");
    await ensureSchema(env);
    const db = getDb(env);

    if (action === "delete") {
      const tok = String(body.owner_token || "");
      if (!/^[a-f0-9]{48}$/.test(tok) || !body.id) return jsonResponse({ ok: false, error: "Bad request" }, 400);
      const r = await db.prepare("DELETE FROM guestbook_entries WHERE id = ?1 AND owner_hash = ?2").bind(String(body.id), await sha256(tok)).run();
      return jsonResponse({ ok: true, deleted: (r.meta && r.meta.changes) || 0 });
    }

    if (action === "admin_set" || action === "admin_delete") {
      if (!isAuthorized(request, env)) return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
      if (!body.id) return jsonResponse({ ok: false, error: "Missing id" }, 400);
      if (action === "admin_delete") {
        await db.prepare("DELETE FROM guestbook_entries WHERE id = ?1").bind(String(body.id)).run();
      } else {
        if (!["approved", "hidden", "pending"].includes(body.status)) return jsonResponse({ ok: false, error: "Bad status" }, 400);
        await db.prepare("UPDATE guestbook_entries SET status = ?1 WHERE id = ?2").bind(body.status, String(body.id)).run();
      }
      return jsonResponse({ ok: true });
    }

    // ---- sign the book ----
    const origin = request.headers.get("Origin") || "";
    const host = request.headers.get("Host") || "";
    if (origin && host && !origin.includes(host)) return jsonResponse({ ok: false, error: "Unauthorized origin" }, 403);

    const token = newToken();
    if (body.hp) return jsonResponse({ ok: true, id: "gb-ok", owner_token: token, status: "pending" }); // honeypot: pretend success

    const name = clean(body.name, 60);
    const msg = clean(body.msg, 280);
    if (!name || !msg) return jsonResponse({ ok: false, error: "Please add your name and a short note." }, 400);
    const email = clean(body.email, 120);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResponse({ ok: false, error: "That email address does not look right." }, 400);

    const show = ["full", "short", "anon"].includes(body.show) ? body.show : "full";
    const parts = name.split(/\s+/);
    const shown = show === "anon" ? "Anonymous visitor"
      : show === "short" && parts.length > 1 ? `${parts[0]} ${[...parts[parts.length - 1]][0]}.` : name;

    const vid = resolveVisitorId(request, body.visitor_id);
    if (vid) {
      const c = await db.prepare("SELECT COUNT(*) AS c FROM guestbook_entries WHERE visitor_id = ?1 AND created_at >= datetime('now','-1 hour')").bind(vid).first();
      if (Number(c && c.c) >= 3) return jsonResponse({ ok: false, error: "You have signed a few times already. Please try again later." }, 429);
    }
    const g = await db.prepare("SELECT COUNT(*) AS c FROM guestbook_entries WHERE created_at >= datetime('now','-1 hour')").first();
    if (Number(g && g.c) >= 40) return jsonResponse({ ok: false, error: "The book is very busy right now. Please try again later." }, 429);

    const id = `gb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    await db.prepare(
      `INSERT INTO guestbook_entries
       (id, name, real_name, show_mode, message, country, email, consent, artwork, is_private, status, visitor_id, owner_hash)
       VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,'pending',?11,?12)`
    ).bind(id, shown, name, show, msg, clean(body.country, 40), email || null, body.consent ? 1 : 0,
      clean(body.art, 60), body.priv ? 1 : 0, vid, await sha256(token)).run();

    if (vid) {
      await db.prepare(
        `INSERT INTO visitor_identities (visitor_id, name, email, source, updated_at)
         VALUES (?1, ?2, ?3, 'guestbook', datetime('now'))
         ON CONFLICT(visitor_id) DO UPDATE SET name = excluded.name,
           email = COALESCE(excluded.email, visitor_identities.email), updated_at = datetime('now')`
      ).bind(vid, name, email || null).run().catch(() => {});
    }
    return jsonResponse({ ok: true, id, owner_token: token, status: "pending" });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || "Could not save your note" }, 500);
  }
}
