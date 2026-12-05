# Guest Book + Visitor tracking update

## Deploy
1. Upload / push the whole folder as usual (Cloudflare Pages). No manual SQL migration is needed:
   functions/api/_schema.js adds the new columns and tables by itself on the first API call
   (visitor_logs: visitor_id, session_id, source, device_detail; inquiries: visitor_id;
   new tables: guestbook_entries, visitor_identities).
2. Open the site once, then Admin > Guest Book / Visitors to confirm they load.

## New / changed files
- guestbook.css, guestbook.js, the-artists-loft-mark.png   (visitor book + admin tab logic)
- functions/api/guestbook.js   (public book + owner delete + admin approve/hide/delete)
- functions/api/me.js, _visitor.js   (1-year first-party visitor cookie "tal_vid")
- functions/api/_schema.js   (idempotent schema upgrade)
- functions/api/activity.js, contact.js   (store real columns, link inquiries to the visitor)
- index.html   (tracking, Visitors timeline, Guest Book admin tab, footer link)

## Behaviour
- Private notes: the server never sends the text to other visitors (only its length). The blur is just styling.
- New notes are "pending" until approved in Admin > Guest Book.
- Owners see/remove their own notes on the same device (token kept in localStorage, only its hash is stored).
- Invite card appears after 3 different artworks viewed, or after an inquiry is sent. Never on page load.
- Old log rows (before this update) still show through the legacy parser.

## Stray files (not touched)
Root-level contact.js, inquiries.js, index.html.html, index_bk_231126.html and functions/api/index.html are
old copies. They are not used by the site and can be deleted.
