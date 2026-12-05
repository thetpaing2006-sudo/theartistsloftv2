import { resolveVisitorId, newVisitorId, vidCookie } from "./_visitor.js";

// GET /api/me?vid=<id from localStorage>  ->  { visitor_id }  and (re)sets the 1-year cookie.
export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const id = resolveVisitorId(request, url.searchParams.get("vid")) || newVisitorId();
  return new Response(JSON.stringify({ ok: true, visitor_id: id }), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Set-Cookie": vidCookie(id)
    }
  });
}
