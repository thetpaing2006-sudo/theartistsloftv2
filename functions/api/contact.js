/**
 * Cloudflare Pages Function: /api/contact
 * 1) Saves every inquiry into D1 (so it shows in the admin "Inquiries" inbox)
 * 2) Also emails via Web3Forms (key stays hidden on the server)
 */
import { ensureSchema } from "./_schema.js";
import { resolveVisitorId } from "./_visitor.js";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

// Find the D1 binding automatically (DB, D1, or whatever name you used)
function getDb(env) {
  if (env.DB && typeof env.DB.prepare === "function") return env.DB;
  for (const k of Object.keys(env)) {
    if (env[k] && typeof env[k].prepare === "function") return env[k];
  }
  return null;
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
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const origin = request.headers.get("Origin") || "";
  const host = request.headers.get("Host") || "";
  if (origin && host && !origin.includes(host)) {
    return json({ success: false, message: "Unauthorized origin." }, 403);
  }

  try {
    const body = await request.json();

    if (body.botcheck) return json({ success: true });

    const name = String(body.name || "").trim().slice(0, 120);
    const email = String(body.email || "").trim().slice(0, 160);
    const message = String(body.message || "").trim().slice(0, 3000);

    if (!name || !email || !message) {
      return json({ success: false, message: "All fields are required." }, 400);
    }

    // ---- 1) Save to D1 first, so nothing is ever lost ----
    let savedId = null;
    const db = getDb(env);
    if (db) {
      try {
        await ensureTable(db);
        const visitorId = resolveVisitorId(request, body.visitor_id);
        let r;
        try {
          await ensureSchema(env);
          r = await db
            .prepare("INSERT INTO inquiries (name, email, message, visitor_id) VALUES (?, ?, ?, ?)")
            .bind(name, email, message, visitorId)
            .run();
        } catch (e) {
          // Never lose an inquiry: fall back to the original insert.
          r = await db
            .prepare("INSERT INTO inquiries (name, email, message) VALUES (?, ?, ?)")
            .bind(name, email, message)
            .run();
        }
        if (visitorId) {
          // Remember who this device belongs to, so the Visitors tab can show a name.
          await db.prepare(
            `INSERT INTO visitor_identities (visitor_id, name, email, source, updated_at)
             VALUES (?1, ?2, ?3, 'inquiry', datetime('now'))
             ON CONFLICT(visitor_id) DO UPDATE SET name = excluded.name, email = excluded.email,
               source = 'inquiry', updated_at = datetime('now')`
          ).bind(visitorId, name, email).run().catch(() => {});
        }
        savedId = r.meta && r.meta.last_row_id;
      } catch (e) {
        console.error("Inquiry D1 save failed:", e && e.message);
      }
    }

    // ---- 2) Email via Web3Forms ----
    let mailOk = false;
    let mailMsg = "Delivery failed.";
    const accessKey = env.WEB3FORMS_ACCESS_KEY;
    if (!accessKey) {
      mailMsg = "Server mail key not configured.";
    } else {
      try {
        const web3Res = await fetch("https://api.web3forms.com/submit", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            access_key: accessKey,
            subject: `New Inquiry — The Artist's Loft (${name})`,
            from_name: "The Artist's Loft Gallery",
            name,
            email,
            message
          })
        });
        const data = await web3Res.json();
        mailOk = Boolean(data.success);
        if (!mailOk) mailMsg = data.message || mailMsg;
      } catch (e) {
        mailMsg = "Mail service unreachable.";
      }
    }

    if (savedId !== null && db) {
      try {
        await db
          .prepare("UPDATE inquiries SET mail_status = ? WHERE id = ?")
          .bind(mailOk ? "sent" : "failed: " + mailMsg.slice(0, 120), savedId)
          .run();
      } catch (e) {}
    }

    // Success if EITHER the inbox save or the email worked
    if (savedId !== null || mailOk) {
      return json({ success: true, message: "Message sent." });
    }
    return json({ success: false, message: mailMsg }, 400);
  } catch (err) {
    return json({ success: false, message: "Invalid request." }, 400);
  }
}
