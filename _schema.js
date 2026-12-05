// Idempotent schema upgrade. Safe to run on every cold start; it only adds what is missing.
export function getDb(env) {
  if (env.DB && typeof env.DB.prepare === "function") return env.DB;
  for (const k of Object.keys(env)) {
    if (env[k] && typeof env[k].prepare === "function") return env[k];
  }
  return null;
}

async function addColumn(db, table, col, def) {
  const info = await db.prepare(`PRAGMA table_info(${table})`).all();
  if (!(info.results || []).some((r) => r.name === col)) {
    try {
      await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`).run();
    } catch (e) {
      // Two cold-started requests can race to add the same column; the loser can safely ignore it.
      if (!/duplicate column/i.test(String(e && e.message))) throw e;
    }
  }
}

async function build(db) {
  if (!db) throw new Error("No D1 binding found");

  // Visitor tracking: real columns instead of one packed (and truncated) text field.
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS visitor_logs (
      id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, event_type TEXT,
      item_name TEXT, country TEXT, device TEXT
    )`
  ).run();
  for (const [c, d] of [["visitor_id", "TEXT"], ["session_id", "TEXT"], ["source", "TEXT"], ["device_detail", "TEXT"]]) {
    await addColumn(db, "visitor_logs", c, d);
  }
  await db.prepare("CREATE INDEX IF NOT EXISTS visitor_logs_vid_idx ON visitor_logs(visitor_id, timestamp)").run();

  // Inquiries: remember which device sent it.
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS inquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL,
      message TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0, mail_status TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`
  ).run();
  await addColumn(db, "inquiries", "visitor_id", "TEXT");

  // Who a visitor id belongs to (filled by inquiries and guest book signatures).
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS visitor_identities (
      visitor_id TEXT PRIMARY KEY, name TEXT, email TEXT, source TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS guestbook_entries (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      name TEXT NOT NULL,
      real_name TEXT,
      show_mode TEXT NOT NULL DEFAULT 'full',
      message TEXT NOT NULL,
      country TEXT,
      email TEXT,
      consent INTEGER NOT NULL DEFAULT 0,
      artwork TEXT,
      is_private INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      visitor_id TEXT,
      owner_hash TEXT NOT NULL
    )`
  ).run();
  await db.prepare("CREATE INDEX IF NOT EXISTS guestbook_status_idx ON guestbook_entries(status, created_at DESC)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS guestbook_owner_idx ON guestbook_entries(owner_hash)").run();
}

let ready = null;
export function ensureSchema(env) {
  if (!ready) {
    ready = build(getDb(env)).catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}
