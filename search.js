/* bSearchX live search (client only). Asks /api/search, which vercel.json rewrites server-side to bChatX's public
   suggest API (GET https://www.bchatx.com/api/bitsign/search/suggest?q=…). Signed out, that API answers with
   public rooms, tokens and Spaces; it never returns the people directory, so this page doesn't show people.
   Every string from the API goes in with textContent. Links only ever point at bchatx.com over https. */
(() => {
  const BCHATX = 'https://www.bchatx.com';
  const API = '/api/search';
  const DEBOUNCE_MS = 250;
  const MIN_CHARS = 2;

  const form = document.getElementById('search');
  const input = document.getElementById('q');
  const out = document.getElementById('results');
  const status = document.getElementById('search-status');
  const tryLine = document.getElementById('try');
  if (!form || !input || !out || !status) return;

  let timer = 0;
  let ctrl = null;
  let lastAsked = '';

  // Same rule the API uses: trimmed, leading $ @ # dropped. Only used to decide whether to ask.
  const norm = (t) => String(t || '').trim().replace(/^[$@#]+/, '');

  // A result link: resolve against bChatX, then allow https on bchatx.com only.
  const linkTo = (href) => {
    try {
      const u = new URL(String(href || ''), BCHATX);
      if (u.protocol !== 'https:') return null;
      if (u.hostname !== 'bchatx.com' && !u.hostname.endsWith('.bchatx.com')) return null;
      return u.href;
    } catch { return null; }
  };
  // An avatar: https only, any host (CSP allows https images). Anything else gets the gold letter tile.
  const imageUrl = (src) => {
    if (typeof src !== 'string' || !src) return null;
    try {
      const u = new URL(src, BCHATX);
      return u.protocol === 'https:' ? u.href : null;
    } catch { return null; }
  };
  const text = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
  const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

  const el = (tag, cls, txt) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  };

  const avatar = (src, label) => {
    const box = el('span', 'av');
    box.setAttribute('aria-hidden', 'true');
    const letter = el('span', 'av-l', (norm(label).charAt(0) || 'b').toUpperCase());
    box.appendChild(letter);
    const url = imageUrl(src);
    if (url) {
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('load', () => box.classList.add('has-img'));
      img.addEventListener('error', () => img.remove());
      img.src = url;
      box.appendChild(img);
    }
    return box;
  };

  const liveDot = (label) => {
    const s = el('span', 'live');
    s.appendChild(el('i'));
    s.appendChild(document.createTextNode(label));
    return s;
  };

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  const when = (w) => {
    if (w === 'live') return null;
    const d = new Date(text(w));
    if (Number.isNaN(d.getTime())) return '';
    try {
      return d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    } catch { return ''; }
  };

  // One row: avatar, title, a line under it, and an optional right-hand badge.
  const row = ({ href, title, sub, badge, img }) => {
    const url = linkTo(href);
    if (!url || !title) return null;
    const li = el('li');
    const a = el('a', 'hit');
    a.href = url;
    a.rel = 'noopener';
    a.appendChild(avatar(img, title));
    const body = el('span', 'hit-b');
    body.appendChild(el('span', 'hit-t', title));
    if (sub && sub.length) {
      const line = el('span', 'hit-s');
      sub.forEach((part, i) => {
        if (i) line.appendChild(document.createTextNode(' · '));
        line.appendChild(typeof part === 'string' ? document.createTextNode(part) : part);
      });
      body.appendChild(line);
    }
    a.appendChild(body);
    if (badge) a.appendChild(badge);
    li.appendChild(a);
    return li;
  };

  const roomRow = (r) => {
    const name = text(r.name) || text(r.ticker);
    const members = Number(r.members);
    const sub = [];
    if (Number.isFinite(members) && members >= 0) sub.push(plural(Math.floor(members), 'member', 'members'));
    if (r.live === true) sub.push(liveDot('Live'));
    return row({ href: r.href, title: name, sub, img: r.avatar });
  };

  const tokenRow = (t) => {
    const sym = text(t.symbol);
    if (!sym) return null;
    const title = sym.startsWith('$') ? sym : `$${sym}`;
    const room = text(t.name);
    return row({ href: t.href, title, sub: [room ? `Room: ${room}` : 'Opens in bChatX'] });
  };

  const spaceRow = (s) => {
    const title = text(s.title) || text(s.room);
    const sub = [];
    const host = text(s.host);
    if (host) sub.push(`Hosted by ${host}`);
    if (s.when === 'live') sub.push(liveDot('Live now'));
    else { const w = when(s.when); if (w) sub.push(w); }
    return row({ href: s.href, title, sub });
  };

  const group = (label, rows) => {
    const items = rows.filter(Boolean);
    if (!items.length) return null;
    const sec = el('section', 'grp');
    const id = `grp-${label.toLowerCase()}`;
    const h = el('h3', null, label);
    h.id = id;
    sec.setAttribute('aria-labelledby', id);
    sec.appendChild(h);
    const ul = el('ul');
    items.forEach((li) => ul.appendChild(li));
    sec.appendChild(ul);
    return sec;
  };

  const moreLink = (q) => {
    const p = el('p', 'more');
    const a = el('a', null, 'See everything on bChatX');
    a.href = `${BCHATX}/discover?q=${encodeURIComponent(q)}`;
    a.rel = 'noopener';
    p.appendChild(a);
    return p;
  };

  const setStatus = (msg, kind) => {
    status.textContent = msg || '';
    status.dataset.kind = kind || '';
  };

  const clear = () => {
    out.replaceChildren();
    out.hidden = true;
    out.classList.remove('stale');
  };

  const render = (q, data) => {
    const groups = [
      group('Rooms', list(data.rooms).map(roomRow)),
      group('Tokens', list(data.tokens).map(tokenRow)),
      group('Spaces', list(data.spaces).map(spaceRow)),
    ].filter(Boolean);
    out.classList.remove('stale');
    if (!groups.length) {
      out.replaceChildren();
      out.hidden = true;
      setStatus(`No rooms, tokens or Spaces match “${q}”. Try a shorter word.`, 'empty');
      return;
    }
    out.replaceChildren(...groups, moreLink(q));
    out.hidden = false;
    setStatus('');
  };

  const syncUrl = (q) => {
    try {
      const u = new URL(location.href);
      if (q) u.searchParams.set('q', q); else u.searchParams.delete('q');
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    } catch {}
  };

  async function run(raw) {
    const q = raw.trim();
    if (ctrl) { ctrl.abort(); ctrl = null; }
    if (tryLine) tryLine.hidden = !!q;
    syncUrl(q);
    if (!q) { lastAsked = ''; clear(); setStatus(''); return; }
    if (norm(q).length < MIN_CHARS) { lastAsked = ''; clear(); setStatus('Type at least 2 letters.', 'hint'); return; }
    if (q === lastAsked && !out.hidden) return;
    lastAsked = q;

    const mine = new AbortController();
    ctrl = mine;
    if (!out.hidden) out.classList.add('stale');
    setStatus('Searching…', 'loading');
    try {
      const res = await fetch(`${API}?q=${encodeURIComponent(q)}`, { signal: mine.signal, headers: { Accept: 'application/json' }, credentials: 'omit' });
      if (ctrl !== mine) return;
      if (res.status === 429) throw Object.assign(new Error('busy'), { kind: 'busy' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (ctrl !== mine) return;
      if (!data || typeof data !== 'object') throw new Error('bad answer');
      render(q, data);
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      if (ctrl !== mine) return;
      lastAsked = '';
      out.classList.remove('stale');
      setStatus(e && e.kind === 'busy'
        ? 'Search is busy, try again in a moment.'
        : "Search isn't answering right now. Try again in a moment.", 'error');
    } finally {
      if (ctrl === mine) ctrl = null;
    }
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    const v = input.value;
    timer = setTimeout(() => run(v), DEBOUNCE_MS);
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(timer);
    lastAsked = '';
    run(input.value);
  });
  if (tryLine) {
    tryLine.addEventListener('click', (e) => {
      const a = e.target instanceof Element ? e.target.closest('a') : null;
      if (!a) return;
      e.preventDefault();
      input.value = a.textContent || '';
      input.focus();
      clearTimeout(timer);
      run(input.value);
    });
  }

  // A shared link like bsearchx.com/?q=scam runs straight away.
  try {
    const start = new URL(location.href).searchParams.get('q');
    if (start) { input.value = start.slice(0, 64); run(input.value); }
  } catch {}
})();
