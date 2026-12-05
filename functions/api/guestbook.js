/* The Artist's Loft: Guest Book (visitor book + admin tab). Needs /api/guestbook and guestbook.css. */
(function () {
  'use strict';
  var API = '/api/guestbook', LS_OWN = 'gb_owner_v1', LS_INV = 'gb_invite_until';
  var mq = window.matchMedia('(max-width:720px)');
  var mob = function () { return mq.matches; };
  var still = function () { return window.matchMedia('(prefers-reduced-motion:reduce)').matches; };
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var track = function (t, i) { try { if (typeof window.trackVisitorEvent === 'function') window.trackVisitorEvent(t, i || ''); } catch (e) {} };
  var vid = function () { try { return typeof getOrCreateUniqueDeviceId === 'function' ? getOrCreateUniqueDeviceId() : ''; } catch (e) { return ''; } };

  // ---- owner tokens: let a visitor see (and remove) their own notes on this device ----
  var memOwn = {};
  function own() { try { return JSON.parse(localStorage.getItem(LS_OWN) || '{}') || {}; } catch (e) { return memOwn; } }
  function saveOwn(o) { memOwn = o; try { localStorage.setItem(LS_OWN, JSON.stringify(o)); } catch (e) {} }

  var entries = [], pages = [], view = 0, busy = false, loadErr = false, loaded = false, opener = null;
  var ov, book, pL, pR, leaf, shL, shR, toastEl, inv;

  function fmtDate(iso) {
    if (!iso) return '';
    try { return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Yangon' }).format(new Date(iso)); }
    catch (e) { return String(iso).slice(0, 10); }
  }
  function mask(n) { var s = '', i = 0; while (s.length < n) { s += new Array(3 + (i * 7 + n) % 6 + 1).join('▒') + ' '; i++; } return s.trim(); }
  function artTitles() {
    try { return (typeof artworks !== 'undefined' && Array.isArray(artworks)) ? artworks.map(function (a) { return a && a.title; }).filter(Boolean).slice(0, 200) : []; }
    catch (e) { return []; }
  }

  function entryHTML(e) {
    var hidden = e.msg == null, txt = hidden ? mask(e.len || 60) : e.msg;
    var my = /[\u1000-\u109F]/.test(txt) ? ' my' : '', t = '';
    if (e.priv) t += '<span class="gb-tag">' + (e.mine ? 'Private: only you and the gallery can read this' : 'Private note') + '</span>';
    if (e.mine && e.status === 'pending') t += '<span class="gb-tag warn">Awaiting approval</span>';
    if (e.art) t += '<span class="gb-tag">Moved by ' + esc(e.art) + '</span>';
    return '<article class="gb-entry' + (e.mine ? ' mine' : '') + '"><div class="gb-eh"><span class="gb-nm">' + esc(e.name) +
      '</span><span class="gb-mt"><span>' + esc(e.country) + '</span><span>' + esc(fmtDate(e.date)) + '</span></span></div>' +
      '<p class="gb-msg' + my + (hidden ? ' blur' : '') + '">' + esc(txt) + '</p>' + t +
      (e.mine ? ' <button class="gb-rm" type="button" data-gb="del" data-id="' + esc(e.id) + '">Remove my note</button>' : '') + '</article>';
  }
  function formHTML() {
    var opts = artTitles().map(function (a) { return '<option value="' + esc(a) + '">'; }).join('');
    return '<form id="gb-form" autocomplete="off"><h2 class="gb-ttl" style="margin-top:0">Sign the book</h2>' +
      '<div class="gb-fgrid"><label class="gb-fld">Your name<input name="name" required maxlength="60"></label>' +
      '<label class="gb-fld">Show my name as<select name="show"><option value="full">Full name</option><option value="short">First name and initial</option><option value="anon">Anonymous visitor</option></select></label>' +
      '<label class="gb-fld">Country or city (optional)<input name="country" maxlength="40"></label>' +
      '<label class="gb-fld">Email (optional, never shown)<input name="email" type="email" maxlength="120"></label></div>' +
      '<label class="gb-fld">Your note <span id="gb-cnt" class="gb-small">0 / 280</span><textarea name="msg" rows="3" maxlength="280" required></textarea></label>' +
      '<label class="gb-fld">Which artwork moved you? (optional)<input name="art" list="gb-art-list" maxlength="60"></label><datalist id="gb-art-list">' + opts + '</datalist>' +
      '<input class="gb-hp" name="hp" tabindex="-1" autocomplete="off" aria-hidden="true">' +
      '<label class="gb-chk"><input type="checkbox" name="priv"> Keep my note private. Only the gallery and I can read it.</label>' +
      '<label class="gb-chk"><input type="checkbox" name="consent"> The gallery may email me about new exhibitions.</label>' +
      '<button class="gb-pen" type="submit">Sign the book</button></form>';
  }
  function pg(i) {
    var p = pages[i]; if (!p) return '';
    var b = '';
    if (p.t === 'welcome') {
      b = '<div class="gb-welcome"><div class="gb-brand" role="img" aria-label="The Artist’s Loft. Unique art works."></div><div class="gb-orn" aria-hidden="true"><i></i></div>' +
        '<h2 class="gb-ttl">Guest Book</h2><p>Thank you for visiting The Artist’s Loft. Leave a few words about a piece, a moment or a memory.</p>' +
        '<p class="gb-small">Notes appear after the gallery approves them. A private note shows only your name and the date to other visitors.</p>' +
        (loaded && !entries.length ? '<p class="gb-small">The book is still empty. Be the first to leave a note.</p>' : '') +
        (loadErr ? '<p class="gb-small">The notes could not be loaded just now. You can still sign the book.</p>' : '') +
        '<p class="gb-hand">With thanks</p><p><button class="gb-pen" type="button" data-gb="sign">Sign the book</button></p></div>';
    } else if (p.t === 'e') b = p.items.map(entryHTML).join('');
    else if (p.t === 'sign') b = formHTML();
    return (p.t === 'welcome' || p.t === 'blank' ? '' : '<div class="gb-wmk"></div>') + '<div class="gb-in">' + b + '</div><span class="gb-pn">' + (i + 1) + '</span>';
  }
  function build() {
    var per = mob() ? 3 : 4;
    pages = [{ t: 'welcome' }];
    for (var i = 0; i < entries.length; i += per) pages.push({ t: 'e', items: entries.slice(i, i + per) });
    pages.push({ t: 'sign' });
    if (!mob() && pages.length % 2) pages.splice(pages.length - 1, 0, { t: 'blank' });
  }
  var step = function () { return mob() ? 1 : 2; };
  var last = function () { return mob() ? pages.length - 1 : pages.length - 2; };
  function render(dir) {
    if (mob()) { pR.innerHTML = pg(view); pR.className = 'gb-pg R' + (dir && !still() ? (dir > 0 ? ' fn' : ' fp') : ''); }
    else { pL.innerHTML = pg(view); pR.innerHTML = pg(view + 1); pR.className = 'gb-pg R'; }
    $('gb-lbl').textContent = (mob() ? 'Page ' + (view + 1) : 'Pages ' + (view + 1) + '–' + Math.min(view + 2, pages.length)) + ' of ' + pages.length;
    $('gb-prev').disabled = view <= 0; $('gb-next').disabled = view >= last();
  }
  // ---------- page turn ----------
  var ease = function (t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  var clamp = function (v, lo, hi) { return Math.max(lo, Math.min(hi, v)); };
  var leafHTML = function (i) { return pg(i).replace(/ id="/g, ' data-i="'); };

  function buildLeaf(o) {
    var sw = o.W / o.N, html = '', i;
    for (i = o.N - 1; i >= 0; i--) {
      var pos = i === 0 ? (o.hinge === 'left' ? 'left:0' : 'left:' + (o.W - sw) + 'px') : (o.hinge === 'left' ? 'left:100%' : 'left:-100%');
      html = '<div class="gb-seg" style="width:' + sw + 'px;' + pos + ';transform-origin:' + o.hinge + ' center">' +
        '<div class="gb-sf"><div class="gb-sc ' + o.fcls + '" style="width:' + o.W + 'px;left:' + o.foff(i, sw) + 'px">' + o.front + '</div><i class="gb-shd"></i></div>' +
        '<div class="gb-sb"><div class="gb-sc ' + o.bcls + '" style="width:' + o.W + 'px;left:' + o.boff(i, sw) + 'px">' + o.back + '</div><i class="gb-shd"></i></div>' + html + '</div>';
    }
    return html;
  }
  function castShadow(el, side, x, a) {
    if (x == null) { el.style.background = 'none'; return; }
    el.style.background = 'linear-gradient(' + (side === 'R' ? 'to right' : 'to left') + ',rgba(30,18,6,' + (a * .75).toFixed(3) + ') 0%,rgba(30,18,6,' + a.toFixed(3) + ') ' + x.toFixed(1) + '%,rgba(30,18,6,0) ' + Math.min(100, x + 30).toFixed(1) + '%)';
  }

  function flip(dir, nv) {
    busy = true;
    var m = mob(), W = pR.clientWidth, N = m ? 1 : 10, spec, own, other;
    if (m) {
      pR.className = 'gb-pg R'; pR.innerHTML = pg(dir > 0 ? view + 1 : view);
      spec = { hinge: 'left', front: leafHTML(dir > 0 ? view : view - 1), back: '<div class="gb-wmk"></div>', fcls: 'gb-pg R', bcls: 'gb-pg L',
        foff: function (i, sw) { return -i * sw; }, boff: function () { return 0; } };
      leaf.style.left = '0px'; own = shR; other = shL;
    } else if (dir > 0) {
      pL.innerHTML = pg(view); pR.innerHTML = pg(view + 3);
      spec = { hinge: 'left', front: leafHTML(view + 1), back: leafHTML(view + 2), fcls: 'gb-pg R', bcls: 'gb-pg L',
        foff: function (i, sw) { return -i * sw; }, boff: function (i, sw) { return -(W - (i + 1) * sw); } };
      leaf.style.left = pR.offsetLeft + 'px'; own = shR; other = shL;
    } else {
      pL.innerHTML = pg(view - 2); pR.innerHTML = pg(view + 1);
      spec = { hinge: 'right', front: leafHTML(view), back: leafHTML(view - 1), fcls: 'gb-pg L', bcls: 'gb-pg R',
        foff: function (i, sw) { return -(W - (i + 1) * sw); }, boff: function (i, sw) { return -i * sw; } };
      leaf.style.left = '0px'; own = shL; other = shR;
    }
    spec.W = W; spec.N = N;
    leaf.style.width = W + 'px'; leaf.innerHTML = buildLeaf(spec); leaf.hidden = false;

    var segs = [].slice.call(leaf.querySelectorAll('.gb-seg'));
    var fsh = segs.map(function (g) { return g.querySelector(':scope > .gb-sf > .gb-shd'); });
    var bsh = segs.map(function (g) { return g.querySelector(':scope > .gb-sb > .gb-shd'); });
    var maxA = m ? 112 : 180, B = m ? 0 : 42, dur = m ? 720 : 1050, sgn = spec.hinge === 'left' ? -1 : 1, t0 = performance.now(), L = Math.max(1, N - 1);

    function frame(now) {
      var t = clamp((now - t0) / dur, 0, 1), q = (m && dir < 0) ? 1 - t : t;
      var TH = maxA * ease(q), bend = B * Math.sin(Math.PI * q), prevA = 0, th = 0;
      for (var i = 0; i < N; i++) {
        th = clamp(TH + bend * (i / L - 0.35), 0, maxA);            // far edge leads, the spine side lags: the page bows
        segs[i].style.transform = 'rotateY(' + (sgn * (th - prevA)).toFixed(3) + 'deg)';
        prevA = th;
        var d = Math.abs(Math.sin(th * Math.PI / 180)), frontUp = th < 90;
        fsh[i].style.opacity = frontUp ? (.30 * d).toFixed(3) : 0;
        bsh[i].style.opacity = frontUp ? 0 : (.26 * d).toFixed(3);
      }
      var c = Math.cos(th * Math.PI / 180), s = Math.sin(th * Math.PI / 180), a = .5 * Math.pow(s, .8);
      if (th < 90) { castShadow(own, own === shR ? 'R' : 'L', c * 100, a); castShadow(other, other === shR ? 'R' : 'L', null); }
      else { castShadow(other, other === shR ? 'R' : 'L', -c * 100, a * .9); castShadow(own, own === shR ? 'R' : 'L', null); }
      if (m) leaf.style.opacity = (1 - clamp((q - .62) / .38, 0, 1)).toFixed(3);
      if (t < 1) requestAnimationFrame(frame);
      else {
        view = nv; leaf.hidden = true; leaf.innerHTML = ''; leaf.style.opacity = '';
        castShadow(shL, 'L', null); castShadow(shR, 'R', null); busy = false; render();
      }
    }
    requestAnimationFrame(frame);
  }
  function go(dir) {
    if (busy) return;
    var nv = view + dir * step();
    if (nv < 0 || nv > last()) return;
    if (still()) { view = nv; render(dir); return; }
    flip(dir, nv);
  }
  function refresh() {
    if (!ov.classList.contains('open')) return;
    build(); view = Math.min(view, last()); if (!mob()) view -= view % 2; render();
  }
  function toast(m) { toastEl.textContent = m; toastEl.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(function () { toastEl.hidden = true; }, 4200); }

  function load() {
    var toks = Object.keys(own()).map(function (k) { return own()[k]; }).join(',');
    return fetch(API, { headers: toks ? { 'x-gb-owner': toks } : {}, cache: 'no-store' })
      .then(function (r) { return r.json().then(function (d) { if (!r.ok || !d.ok) throw new Error(); return d; }); })
      .then(function (d) { entries = d.entries || []; loadErr = false; })
      .catch(function () { loadErr = true; })
      .then(function () { loaded = true; });
  }
  function openBook(toSign) {
    opener = document.activeElement; inv.hidden = true;
    ov.classList.add('open'); document.documentElement.style.overflow = 'hidden';
    build(); view = toSign ? last() : 0; render(); $('gb-close').focus();
    track('guestbook_open', toSign ? 'sign' : 'read');
    load().then(function () {
      build(); view = toSign ? last() : Math.min(view, last()); if (!mob()) view -= view % 2; render();
      if (loadErr) toast('The notes could not be loaded just now.');
    });
  }
  function closeBook() {
    ov.classList.remove('open'); document.documentElement.style.overflow = '';
    if (opener && opener.focus) try { opener.focus(); } catch (e) {}
  }

  function submit(form) {
    var f = {}; new FormData(form).forEach(function (v, k) { f[k] = v; });
    var btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Signing…';
    fetch(API, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: f.name, show: f.show, msg: f.msg, country: f.country, email: f.email, art: f.art, hp: f.hp || '', priv: !!f.priv, consent: !!f.consent, visitor_id: vid() })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok || !d.ok) throw new Error(d.error || 'Something went wrong. Please try again.'); return d; }); })
      .then(function (d) {
        var o = own(); o[d.id] = d.owner_token; saveOwn(o);
        track('guestbook_signed', f.priv ? 'private' : 'public');
        try { localStorage.setItem(LS_INV, String(Date.now() + 365 * 864e5)); } catch (e) {}
        return load().then(function () {
          build(); view = mob() ? 1 : 0; render(1);
          toast('Thank you. Your note is saved on this device and will appear for others once the gallery approves it.');
        });
      })
      .catch(function (err) { toast(err.message || 'Something went wrong. Please try again.'); btn.disabled = false; btn.textContent = 'Sign the book'; });
  }
  function removeMine(id) {
    var tok = own()[id]; if (!tok) return;
    fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', id: id, owner_token: tok }) })
      .then(function (r) { if (!r.ok) throw new Error(); var o = own(); delete o[id]; saveOwn(o); return load(); })
      .then(function () { refresh(); toast('Your note was removed.'); })
      .catch(function () { toast('Could not remove your note. Please try again.'); });
  }

  // ---- soft invitation (never on page load) ----
  var inviteShown = false;
  function inviteAllowed() {
    if (inviteShown || ov.classList.contains('open')) return false;
    try { if (Object.keys(own()).length) return false; return Date.now() > (+localStorage.getItem(LS_INV) || 0); } catch (e) { return true; }
  }
  function showInvite(text) { if (!inviteAllowed()) return; inviteShown = true; $('gb-invite-text').textContent = text; inv.hidden = false; }
  function dismissInvite() {
    inv.hidden = true; track('guestbook_dismissed', '');
    try { localStorage.setItem(LS_INV, String(Date.now() + 30 * 864e5)); } catch (e) {}
  }

  function init() {
    document.body.insertAdjacentHTML('beforeend',
      '<button class="gb-fab" id="gb-fab" type="button" aria-label="Open the guest book"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6c-2-1.5-5-2-8-1.6v13c3-.4 6 .1 8 1.6 2-1.5 5-2 8-1.6v-13C17 4 14 4.5 12 6z"/><path d="M12 6v13"/></svg><span>Guest Book</span></button>' +
      '<aside class="gb-invite" id="gb-invite" hidden><p id="gb-invite-text"></p><div class="gb-row"><button class="gb-btn" type="button" data-gb="sign">Sign the book</button><button class="gb-btn ghost" type="button" id="gb-later">Maybe later</button></div></aside>' +
      '<div class="gb-overlay" id="gb-ov" role="dialog" aria-modal="true" aria-label="Guest Book"><button class="gb-close" id="gb-close" type="button" aria-label="Close the guest book">✕</button>' +
      '<div class="gb-book" id="gb-book"><div class="gb-pg L" id="gb-pL"></div><div class="gb-pg R" id="gb-pR"></div><div class="gb-sh L" id="gb-shL"></div><div class="gb-sh R" id="gb-shR"></div><div class="gb-leaf" id="gb-leaf" hidden></div></div>' +
      '<div class="gb-nav"><button id="gb-prev" type="button" aria-label="Previous pages">‹</button><span id="gb-lbl"></span><button id="gb-next" type="button" aria-label="Next pages">›</button></div></div>' +
      '<div class="gb-toast" id="gb-toast" role="status" hidden></div>');
    ov = $('gb-ov'); book = $('gb-book'); pL = $('gb-pL'); pR = $('gb-pR'); leaf = $('gb-leaf'); shL = $('gb-shL'); shR = $('gb-shR'); toastEl = $('gb-toast'); inv = $('gb-invite');

    $('gb-fab').onclick = function () { openBook(false); };
    $('gb-close').onclick = closeBook; $('gb-prev').onclick = function () { go(-1); }; $('gb-next').onclick = function () { go(1); };
    $('gb-later').onclick = dismissInvite;
    document.addEventListener('click', function (e) {
      var a = e.target.closest ? e.target.closest('[data-gb]') : null; if (!a) return;
      if (a.dataset.gb === 'sign') { if (ov.classList.contains('open')) { build(); view = last(); render(); } else openBook(true); }
      if (a.dataset.gb === 'del') removeMine(a.dataset.id);
    });
    document.addEventListener('input', function (e) { if (e.target && e.target.name === 'msg' && $('gb-cnt')) $('gb-cnt').textContent = e.target.value.length + ' / 280'; });
    document.addEventListener('submit', function (e) { if (e.target && e.target.id === 'gb-form') { e.preventDefault(); submit(e.target); } });
    document.addEventListener('keydown', function (e) {
      if (!ov.classList.contains('open')) return;
      if (e.key === 'Escape') { closeBook(); return; }
      if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1);
    });
    if (mq.addEventListener) mq.addEventListener('change', refresh);

    // Invite after 3 different artworks viewed, or after an inquiry was sent.
    var orig = window.trackVisitorEvent;
    if (typeof orig === 'function') {
      var seen = {}, n = 0;
      window.trackVisitorEvent = function (type, item) {
        var r = orig.apply(this, arguments);
        try {
          if (typeof isSelfAnalyticsExcluded === 'function' && isSelfAnalyticsExcluded()) return r;
          if (type === 'view_artwork' && item && !seen[item]) { seen[item] = 1; if (++n === 3) setTimeout(function () { showInvite('Enjoyed your visit? Leave a few words in our guest book.'); }, 2500); }
          if (type === 'contact_submit') setTimeout(function () { showInvite('Thank you for writing to us. Would you also leave a note in the guest book?'); }, 3500);
        } catch (e) {}
        return r;
      };
    }
    window.GuestBook = { open: function () { openBook(false); }, openSign: function () { openBook(true); } };
  }

  // ================= Admin tab =================
  function adminCard(e) {
    var st = { pending: 'bg-amber-500/20 text-amber-800 dark:text-amber-200', approved: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300', hidden: 'bg-gray-500/20 text-gray-700 dark:text-gray-300' }[e.status] || '';
    var pill = function (c, t) { return '<span class="px-2 py-0.5 rounded-full text-[10px] ' + c + '">' + esc(t) + '</span>'; };
    var btn = function (act, label, cls) { return '<button type="button" data-gb-admin="' + act + '" data-id="' + esc(e.id) + '" class="px-3 py-1 rounded-lg text-[11px] ' + cls + '">' + label + '</button>'; };
    var when = typeof formatMyanmarTime === 'function' ? formatMyanmarTime(e.date) : fmtDate(e.date);
    return '<div class="p-3 rounded-xl bg-[#FAF9F6] dark:bg-[#12110F] border border-[#A69076]/20 text-xs space-y-1.5">' +
      '<div class="flex flex-wrap items-center gap-1.5"><strong class="text-sm">' + esc(e.name) + '</strong>' +
      (e.real ? pill('bg-sky-500/15 text-sky-800 dark:text-sky-200', 'Real name: ' + e.real) : '') +
      pill(st, e.status) + (e.priv ? pill('bg-[#2C2C2C]/10 dark:bg-[#EDE7DA]/10', 'Private') : '') +
      '<span class="opacity-65">' + esc(e.country) + '</span><span class="opacity-65 ml-auto">' + esc(when) + '</span></div>' +
      '<p class="whitespace-pre-wrap break-words">' + esc(e.msg) + '</p>' +
      '<div class="flex flex-wrap gap-x-4 gap-y-1 opacity-70">' + (e.art ? '<span>Moved by: ' + esc(e.art) + '</span>' : '') +
      (e.email ? '<span>' + esc(e.email) + (e.consent ? ' (OK to email)' : ' (do not email)') + '</span>' : '') +
      (e.visitor_id ? '<span class="font-mono">' + esc(e.visitor_id) + '</span>' : '') + '</div>' +
      '<div class="flex flex-wrap gap-2 pt-1">' +
      (e.status !== 'approved' ? btn('approved', 'Approve', 'bg-emerald-600 text-white') : btn('hidden', 'Hide', 'border border-[#A69076]/50')) +
      btn('delete', 'Delete', 'border border-red-400/60 text-red-700 dark:text-red-300') + '</div></div>';
  }
  window.loadGuestbookAdmin = function () {
    var list = $('admin-gb-list'); if (!list) return;
    var fe = $('admin-gb-filter'), f = fe ? fe.value : 'all';
    list.innerHTML = '<p class="text-xs opacity-60 py-4 text-center">Loading…</p>';
    return fetch(API + '?admin=1', { headers: getAdminAuthHeaders(), cache: 'no-store' })
      .then(function (r) { return r.json().then(function (d) { if (!r.ok || !d.ok) throw new Error(d.error || 'HTTP ' + r.status); return d; }); })
      .then(function (d) {
        var all = d.entries || [], pend = all.filter(function (e) { return e.status === 'pending'; }).length, b = $('admin-gb-pending');
        if (b) { b.textContent = pend; b.classList.toggle('hidden', !pend); }
        var rows = all.filter(function (e) { return f === 'all' || e.status === f; });
        list.innerHTML = rows.length ? rows.map(adminCard).join('') : '<p class="text-xs opacity-60 py-4 text-center">No notes here yet.</p>';
      })
      .catch(function (err) { list.innerHTML = '<p class="text-xs text-red-600 py-3 text-center">' + esc(err.message || 'Unable to load the guest book') + '</p>'; });
  };
  function adminAction(act, id) {
    var body = act === 'delete' ? { action: 'admin_delete', id: id } : { action: 'admin_set', id: id, status: act };
    return fetch(API, { method: 'POST', headers: getAdminAuthHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(body) })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return window.loadGuestbookAdmin(); })
      .catch(function (err) { if (typeof showAdminFeedback === 'function') showAdminFeedback('Guest Book: ' + err.message, true); });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-gb-admin]') : null; if (!b) return;
    if (b.dataset.gbAdmin === 'delete' && !window.confirm('Delete this note permanently?')) return;
    adminAction(b.dataset.gbAdmin, b.dataset.id);
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
