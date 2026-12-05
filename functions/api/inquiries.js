/**
 * Cloudflare Pages Function: /api/inquiries  (admin only)
 *   GET     -> list inquiries (newest first) + unread count
 *   PATCH   -> { id, is_read }  or  { action: "mark_all_read" }
 *   DELETE  -> ?id=123
 *   POST    -> { action: "reply", id, text }  (sends email via Google Apps Script)
 */
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });

function getDb(env) {
  if (env.DB && typeof env.DB.prepare === "function") return env.DB;
  for (const k of Object.keys(env)) {
    if (env[k] && typeof env[k].prepare === "function") return env[k];
  }
  return null;
}

function isAdmin(request, env) {
  const expected = env.ADMIN_API_TOKEN;
  if (!expected) return false;
  const bearer = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const token = request.headers.get("x-admin-token") || bearer;
  return token === expected;
}

async function ensureTable(db) {
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS inquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      mail_status TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`
  ).run();
  // Reply tracking columns (ignored if they already exist)
  for (const col of ["replied_at TEXT", "reply_text TEXT"]) {
    try { await db.prepare("ALTER TABLE inquiries ADD COLUMN " + col).run(); } catch (e) {}
  }
}

async function handle(context) {
  const { request, env } = context;
  if (!isAdmin(request, env)) return json({ ok: false, message: "Unauthorized." }, 401);

  const db = getDb(env);
  if (!db) return json({ ok: false, message: "D1 binding not found." }, 500);
  await ensureTable(db);

  if (request.method === "GET") {
    const { results } = await db
      .prepare("SELECT id, name, email, message, is_read, mail_status, created_at, replied_at, reply_text FROM inquiries ORDER BY id DESC LIMIT 300")
      .all();
    const unread = (results || []).filter((r) => !r.is_read).length;
    return json({ ok: true, inquiries: results || [], unread });
  }

  if (request.method === "PATCH") {
    const body = await request.json().catch(() => ({}));
    if (body.action === "mark_all_read") {
      await db.prepare("UPDATE inquiries SET is_read = 1 WHERE is_read = 0").run();
      return json({ ok: true });
    }
    const id = Number(body.id);
    if (!id) return json({ ok: false, message: "Missing id." }, 400);
    await db.prepare("UPDATE inquiries SET is_read = ? WHERE id = ?").bind(body.is_read ? 1 : 0, id).run();
    return json({ ok: true });
  }

  if (request.method === "DELETE") {
    const id = Number(new URL(request.url).searchParams.get("id"));
    if (!id) return json({ ok: false, message: "Missing id." }, 400);
    await db.prepare("DELETE FROM inquiries WHERE id = ?").bind(id).run();
    return json({ ok: true });
  }

  if (request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    if (body.action !== "reply") return json({ ok: false, message: "Unknown action." }, 400);

    const id = Number(body.id);
    const text = String(body.text || "").trim().slice(0, 5000);
    if (!id || !text) return json({ ok: false, message: "Reply text is required." }, 400);

    if (!env.APPS_SCRIPT_URL || !env.APPS_SCRIPT_SECRET) {
      return json({ ok: false, message: "Reply mail service is not configured (APPS_SCRIPT_URL / APPS_SCRIPT_SECRET)." }, 500);
    }

    const row = await db.prepare("SELECT id, name, email, message FROM inquiries WHERE id = ?").bind(id).first();
    if (!row) return json({ ok: false, message: "Inquiry not found." }, 404);

  let rawText = "";
    let result;
    try {
      const r = await fetch(env.APPS_SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        redirect: "follow",
        body: JSON.stringify({
          secret: env.APPS_SCRIPT_SECRET,
          to: row.email,
          guestName: row.name,
          subject: "Re: Your inquiry \u2014 The Artist's Loft",
          body: text,
          original: row.message
        })
      });
      rawText = await r.text();
      result = JSON.parse(rawText);
    } catch (e) {
      return json({
        ok: false,
        message: "Could not reach the mail service.",
        detail: rawText ? rawText.slice(0, 300) : String(e && e.message ? e.message : e)
      }, 502);
    }

    if (!result || !result.ok) {
      return json({ ok: false, message: (result && result.message) || "Mail service rejected the request." }, 502);
    }

    await db
      .prepare("UPDATE inquiries SET replied_at = datetime('now'), reply_text = ?, is_read = 1 WHERE id = ?")
      .bind(text, id)
      .run();
    return json({ ok: true });
  }

  return json({ ok: false, message: "Method not allowed." }, 405);
}

export const onRequest = async (context) => {
  try {
    return await handle(context);
  } catch (e) {
    return json({ ok: false, message: "Server error." }, 500);
  }
};
