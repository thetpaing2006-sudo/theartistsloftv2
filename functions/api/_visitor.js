// Shared helpers for the first-party visitor id (cookie "tal_vid").
export const VID_RE = /^[A-Za-z0-9-]{4,40}$/;

export function readCookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return "";
}

// The server cookie wins over whatever the browser sends, so clearing localStorage does not create a "new" visitor.
export function resolveVisitorId(request, bodyId) {
  const c = readCookie(request, "tal_vid");
  if (c && VID_RE.test(c)) return c;
  const b = String(bodyId || "").trim();
  return VID_RE.test(b) ? b : null;
}

export function newVisitorId() {
  const a = new Uint8Array(6);
  crypto.getRandomValues(a);
  return "DEV-" + [...a].map((n) => (n % 36).toString(36)).join("").toUpperCase();
}

export function vidCookie(id) {
  return `tal_vid=${id}; Max-Age=31536000; Path=/; SameSite=Lax; Secure; HttpOnly`;
}
