// ---------- Inbox (MyGM+ test, owner Dec 9 2026: "redesign the MyDesk page in MyGM to an Inbox", modeled on Football
// Manager's inbox) ----------
// Three contacts write to the signed-in team: the Team Doctor, the League Office and the Assistant Coach. app.js
// (inboxMessages) builds every message from the site's own data each visit (nothing is sent anywhere); this module
// only draws them and keeps the reader's state:
//   gm-inbox-{owner}      = { first (ms, first visit), s: { msgId: { r (read), a (archived), f (favorite), t (first seen) } } }
//   gm-inbox-subs-{owner} = { type: false | true } (only changes from each type's default; doc-upd is off by default, the rest on)
// Both via gmSave, synced per Google account through the 'gm-inbox-' prefix in sync.js.
// Messages older than BACKLOG_DAYS before the first visit start out read, so a new inbox isn't a wall of bold.
// Emails older than ARCHIVE_DAYS archive themselves (owner, Dec 9 2026) unless 'Move to inbox' was used (a: 0).
// Search (IB.q) looks through the open folder: subject, preview, email text, contact name; accents ignored.
// A message: { id, from ('doc' | 'office' | 'coach'), type (INBOX_TYPES), at (ms), subject, preview, body (html), pids,
// live (true = built from data that has no time of its own: shown at the moment this browser first saw it) }.

export const CONTACTS = {
  doc: { name: 'Team Doctor', role: 'Medical staff', mono: '+', cls: 'ib-c-doc' },
  office: { name: 'League Office', role: 'Seis Dynasty Basketball', mono: '', cls: 'ib-c-office' },
  coach: { name: 'Assistant Coach', role: 'Coaching staff', mono: '', cls: 'ib-c-coach' },
};
// Email types: [type, contact, name, what it is]. Order = the Subscriptions page.
export const INBOX_TYPES = [
  ['doc-new', 'doc', 'New injuries', 'A player on your team is added to the injury report (DTD, Out, IR …).'],
  // 5th value false = OFF until the manager turns it on (owner, Jan 1 2027: All injury updates off, Return updates on by default).
  // Return updates = only the injury updates where a player moves back toward playing (IR -> Out / DTD, or Out / DTD / IR -> healthy).
  ['doc-ret', 'doc', 'Return updates', 'Only when one of your players moves back toward playing: IR to Out or day-to-day, or Out / day-to-day to healthy.'],
  ['doc-upd', 'doc', 'All injury updates', 'Every change for one of your players: status, return date, injury, Sleeper’s note or a new ESPN report, or he comes off the report. Many emails; Return updates are included.', false],
  ['doc-brief', 'doc', 'Weekly injury brief', 'Who’s out on your team and your opponent’s, at the start of each week.'],
  ['office-prec', 'office', 'Your personal records', 'Your team beats one of its own bests.'],
  ['office-rec', 'office', 'League records', 'Any record in the Record Book is broken, tied or gets a new leader, whoever did it.'],
  ['office-props', 'office', 'Weekly Props reminder', 'The week’s props are up and when picks lock.'],
  ['office-award', 'office', 'Award winners', 'The commissioner announces a season award.'],
  ['office-wager', 'office', 'Wager Weeks', 'Who’s on the hook each wager week, who paid and how the parlay went.'],
  ['coach-lock', 'coach', 'Lock decisions', 'The coach’s lock calls each morning, and a heads-up when a starter has a big game worth locking.'],
  ['coach-taxi', 'coach', 'Taxi squad report', 'Weekly: your best taxi score, last-5 production and minutes trends.'],
  ['coach-form', 'coach', 'Players in form', 'Weekly: your players running hot or getting more minutes over their last 3 games.'],
];
export const BACKLOG_DAYS = 2;
export const ARCHIVE_DAYS = 21;
const TYPE = Object.fromEntries(INBOX_TYPES.map(t => [t[0], t]));
const FOLDERS = [['inbox', 'Inbox'], ['fav', 'Favorites'], ['archive', 'Archive']];

// UI memory for the visit (folder, contact filter, open message, phone reader open).
const IB = { folder: 'inbox', from: 'all', sel: null, reading: false, page: 'mail', q: '', cnt: false }; // cnt = email count shown (owner, Dec 31 2026: tucked behind a toggle)
const fold = x => String(x ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// A player row for message bodies: { photo, name, meta, right, lines: [html], href }. Lines are already escaped html.
export function pRow(h, x) {
  const tag = x.href ? 'a' : 'div';
  return `<${tag} class="ib-p"${x.href ? ` href="${h.esc(x.href)}"` : ''}>
    ${x.photo ? `<img class="ib-ph" src="${h.esc(x.photo)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : '<span class="ib-ph ib-ph-none"></span>'}
    <span class="ib-pm"><b>${h.esc(x.name)}</b>${x.meta ? `<small>${h.esc(x.meta)}</small>` : ''}${(x.lines ?? []).filter(Boolean).map(l => `<span class="ib-pl">${l}</span>`).join('')}</span>
    ${x.right ? `<span class="ib-pr">${x.right}</span>` : ''}</${tag}>`;
}

const crest = (h, from, big) => {
  const c = CONTACTS[from];
  const inner = from === 'doc' ? '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 3h4v5h5v4h-5v5H8v-5H3V8h5z"/></svg>'
    : from === 'office' ? '<img src="assets/logo.svg" alt="">'
      : '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.5 10.5a4.5 4.5 0 1 0 9 0V9h6v3h-3M7 10.5h.01M11.5 9V6.5h-4"/></svg>';
  return `<span class="ib-crest ${c.cls}${big ? ' big' : ''}" aria-hidden="true">${inner}</span>`;
};

const dayKey = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
function dayLabel(ms) {
  const k = dayKey(ms), today = dayKey(Date.now()), yest = dayKey(Date.now() - 864e5);
  if (k === today) return 'Today';
  if (k === yest) return 'Yesterday';
  return new Date(ms).toLocaleDateString('en-US', { timeZone: 'America/Chicago', weekday: 'long', month: 'short', day: 'numeric' });
}
const timeOf = ms => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' });
const stamp = ms => new Date(ms).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// host = the tab's box; msgs from app.js; h = { esc, gmLoad, gmSave, owner, team (team name), sub (sub-tab html, drawn
// above), notes (what couldn't be read), photo(pid), redraw() }.
export function renderInbox(host, msgs, h) {
  const SK = `gm-inbox-${h.owner}`, SUBK = `gm-inbox-subs-${h.owner}`;
  const load = () => {
    const v = h.gmLoad(SK, null);
    return v && typeof v === 'object' && v.s ? v : { first: Date.now(), s: {} };
  };
  let st = load();
  let fresh = false;
  if (!h.gmLoad(SK, null)) fresh = true;
  const now = Date.now();
  // Live messages carry the time this browser first saw them.
  for (const m of msgs) {
    const x = st.s[m.id];
    if (m.live) { if (x?.t) m.at = x.t; else { st.s[m.id] = { ...(x ?? {}), t: m.at }; fresh = true; } }
  }
  // Forget state of messages gone for 120+ days (keeps the saved object small).
  const ids = new Set(msgs.map(m => m.id));
  for (const [id, x] of Object.entries(st.s)) if (!ids.has(id) && (x.t ?? 0) < now - 120 * 864e5) { delete st.s[id]; fresh = true; }
  const save = () => h.gmSave(SK, st);
  if (fresh) save();
  const subs = () => h.gmLoad(SUBK, {}) ?? {};
  // A type is on unless saved false; a default-off type (5th value false) is on only when saved true.
  const isOn = (sb, t) => sb[t] ?? (TYPE[t]?.[4] !== false);
  const isRead = m => st.s[m.id]?.r ?? (m.at < st.first - BACKLOG_DAYS * 864e5);
  const oldAt = now - ARCHIVE_DAYS * 864e5;
  const isArch = m => { const a = st.s[m.id]?.a; return a === 1 || (a !== 0 && m.at < oldAt); };
  const isFav = m => !!st.s[m.id]?.f;
  const set = (m, patch) => { st.s[m.id] = { ...(st.s[m.id] ?? {}), ...patch }; save(); };

  msgs.sort((a, b) => b.at - a.at);
  const on = () => { const sb = subs(); return msgs.filter(m => isOn(sb, m.type) || (m.ret && isOn(sb, 'doc-ret'))); };
  const inFolder = (m, f) => (f === 'fav' ? isFav(m) : f === 'archive' ? isArch(m) : !isArch(m));
  const text = m => (m._q ??= fold(`${m.subject} ${m.preview ?? ''} ${CONTACTS[m.from]?.name ?? ''} ${String(m.body ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'")}`));
  const matches = m => { const q = fold(IB.q).trim(); return !q || q.split(/\s+/).every(w => text(m).includes(w)); };
  const listed = () => on().filter(m => inFolder(m, IB.folder) && (IB.from === 'all' || m.from === IB.from) && matches(m));

  const draw = () => {
    const live = on();
    const unread = f => live.filter(m => inFolder(m, f) && !isRead(m)).length;
    const total = f => live.filter(m => inFolder(m, f)).length;
    const list = listed();
    if (IB.sel && !list.some(m => m.id === IB.sel)) IB.sel = null;
    const wide = matchMedia('(min-width: 761px)').matches;
    if (!IB.sel && wide && list.length) IB.sel = list[0].id;
    const sel = list.find(m => m.id === IB.sel) ?? null;
    if (sel && !isRead(sel) && IB.reading) set(sel, { r: 1 });

    const rail = `<nav class="ib-rail" aria-label="Mail folders">
      <div class="ib-me"><b>${h.esc(h.team)}</b><small>Inbox</small></div>
      ${FOLDERS.map(([id, l]) => `<button type="button" class="ib-f${IB.page === 'mail' && IB.folder === id ? ' on' : ''}" data-folder="${id}"><span>${l}</span>${id === 'inbox' ? (unread(id) ? `<b title="Unread">${unread(id)}</b>` : '') : id === 'fav' ? `<i title="Favorited emails">${total(id)}</i>` : ''}</button>`).join('')}
      <div class="ib-rail-h">Contacts</div>
      ${Object.entries(CONTACTS).map(([id, c]) => {
        const n = live.filter(m => m.from === id && inFolder(m, IB.folder) && !isRead(m)).length;
        return `<button type="button" class="ib-f ib-who${IB.page === 'mail' && IB.from === id ? ' on' : ''}" data-from="${id}">${crest(h, id)}<span>${c.name}</span>${n ? `<b>${n}</b>` : ''}</button>`;
      }).join('')}
      <button type="button" class="ib-f ib-subsbtn${IB.page === 'subs' ? ' on' : ''}" data-page="subs"><span>Email subscriptions</span><i>${INBOX_TYPES.filter(t => isOn(subs(), t[0])).length}/${INBOX_TYPES.length}</i></button>
    </nav>`;

    if (IB.page === 'subs') {
      const sb = subs();
      host.innerHTML = `${h.sub}<div class="ib ib-subspage">${rail}
        <section class="ib-subs">
          <header class="ib-subs-head"><h2>Email subscriptions</h2><p>Pick what lands in your inbox. Turning one off hides those emails everywhere (they come back when you turn it on again). Saved to your account.</p></header>
          ${Object.entries(CONTACTS).map(([cid, c]) => `<div class="ib-subs-group">
            <div class="ib-subs-who">${crest(h, cid)}<span><b>${c.name}</b><small>${c.role}</small></span></div>
            ${INBOX_TYPES.filter(t => t[1] === cid).map(([t, , l, d]) => {
              const n = msgs.filter(m => (t === 'doc-ret' ? m.ret : m.type === t)).length;
              return `<label class="ib-sub"><span><b>${l}</b><small>${d}</small><small class="ib-sub-n">${n ? `${n} email${n === 1 ? '' : 's'} right now` : 'None right now'}</small></span>
                <input type="checkbox" class="ib-switch" data-sub="${t}"${isOn(sb, t) ? ' checked' : ''} aria-label="${h.esc(l)}"></label>`;
            }).join('')}</div>`).join('')}
        </section></div>`;
      return;
    }

    const groups = [];
    for (const m of list) {
      const k = dayKey(m.at);
      if (groups.at(-1)?.k !== k) groups.push({ k, label: dayLabel(m.at), items: [] });
      groups.at(-1).items.push(m);
    }
    const fname = FOLDERS.find(f => f[0] === IB.folder)[1];
    const listHtml = `<section class="ib-list" aria-label="${fname}">
      <header class="ib-lh"><h2>${IB.from === 'all' ? fname : CONTACTS[IB.from].name}</h2>
        ${IB.q.trim() ? `<span class="ib-lh-n">${list.length} match${list.length === 1 ? '' : 'es'}</span>` : `<button type="button" class="ib-cnt${IB.cnt ? ' on' : ''}" data-cnt aria-expanded="${IB.cnt}" aria-label="${IB.cnt ? 'Hide' : 'Show'} the email count" title="${IB.cnt ? 'Hide' : 'Show'} the email count"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>${IB.cnt ? `<span class="ib-lh-n">${IB.folder === 'archive' ? `${list.length} archived · emails archive themselves after ${ARCHIVE_DAYS / 7} weeks` : `${list.length} email${list.length === 1 ? '' : 's'}`}${list.some(m => !isRead(m)) ? ` · ${list.filter(m => !isRead(m)).length} unread` : ''}</span>` : ''}</button>`}
        ${list.some(m => !isRead(m)) ? '<button type="button" class="ib-allread" data-allread>Mark all read</button>' : ''}
        <form class="ib-search" role="search" onsubmit="return false"><input type="search" id="ib-q" value="${h.esc(IB.q)}" placeholder="Search ${fname.toLowerCase()}" aria-label="Search ${fname.toLowerCase()}" autocomplete="off" enterkeyhint="search">${IB.q ? '<button type="button" class="ib-qx" data-qclear aria-label="Clear search">×</button>' : ''}</form></header>
      <div class="ib-chips">${['all', ...Object.keys(CONTACTS)].map(id => `<button type="button" class="ib-chip${IB.from === id ? ' on' : ''}" data-from="${id}">${id === 'all' ? 'Everyone' : CONTACTS[id].name}</button>`).join('')}</div>
      ${list.length ? groups.map(g => `<div class="ib-day">${g.label}</div>${g.items.map(m => `
        <button type="button" class="ib-row${m.id === IB.sel ? ' on' : ''}${isRead(m) ? '' : ' new'}" data-open="${h.esc(m.id)}">
          ${m.pids?.length && h.photo(m.pids[0]) ? `<span class="ib-rav"><img src="${h.esc(h.photo(m.pids[0]))}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">${crest(h, m.from)}</span>` : `<span class="ib-rav solo">${crest(h, m.from)}</span>`}
          <span class="ib-rm"><span class="ib-rtop"><b class="ib-from">${CONTACTS[m.from].name}</b><time>${timeOf(m.at)}</time></span>
            <span class="ib-subj">${isFav(m) ? '<i class="ib-star" aria-label="Favorite">★</i>' : ''}${h.esc(m.subject)}</span>
            <span class="ib-prev">${h.esc(m.preview ?? '')}</span></span>
        </button>`).join('')}`).join('')
      : `<p class="ib-empty">${IB.q.trim() ? `No emails in ${fname} match “${h.esc(IB.q.trim())}”. Try another word or another folder.` : IB.folder === 'archive' ? `Nothing archived. Emails older than ${ARCHIVE_DAYS / 7} weeks land here on their own, and you can archive any email yourself.` : IB.folder === 'fav' ? 'No favorites yet. Star an email to keep it here.' : 'Nothing here yet. Your contacts write when there’s news about your team.'}</p>`}
    </section>`;

    const reader = sel ? `<article class="ib-read ${CONTACTS[sel.from].cls}" aria-label="Email">
        <div class="ib-band">
          <button type="button" class="ib-back" data-back>‹ ${fname}</button>
          ${crest(h, sel.from, true)}
          <div class="ib-hdr"><b>${CONTACTS[sel.from].name}</b><small>${CONTACTS[sel.from].role} · to ${h.esc(h.team)}</small><time>${stamp(sel.at)}</time></div>
        </div>
        <div class="ib-acts">
          <button type="button" data-fav class="${isFav(sel) ? 'on' : ''}" aria-pressed="${isFav(sel)}">${isFav(sel) ? '★ Favorite' : '☆ Favorite'}</button>
          <button type="button" data-arch>${isArch(sel) ? 'Move to inbox' : 'Archive'}</button>
          <button type="button" data-unread>Mark unread</button>
          <span class="ib-type">${h.esc(TYPE[sel.type]?.[2] ?? '')}</span>
        </div>
        <h3 class="ib-subject">${h.esc(sel.subject)}</h3>
        <div class="ib-body">${sel.body}</div>
      </article>`
      : `<article class="ib-read ib-read-empty"><p>${list.length ? 'Pick an email to read it.' : ''}</p></article>`;

    host.innerHTML = `${h.sub}<div class="ib${IB.reading && sel ? ' reading' : ''}">${rail}${listHtml}${reader}</div>
      ${h.notes?.length ? `<p class="ib-fine">Couldn’t read: ${h.notes.map(h.esc).join('; ')}. Those emails show up once it answers.</p>` : ''}`;
  };

  host.onclick = e => {
    const t = e.target.closest('button, a');
    if (!t || !host.contains(t)) return;
    const d = t.dataset;
    const sel = msgs.find(m => m.id === IB.sel);
    if (d.folder) { IB.page = 'mail'; IB.folder = d.folder; IB.from = 'all'; IB.sel = null; IB.reading = false; }
    else if (d.from) { IB.page = 'mail'; IB.from = d.from; IB.sel = null; IB.reading = false; }
    else if (d.page) { IB.page = d.page; IB.reading = false; }
    else if (d.open) {
      IB.sel = d.open; IB.reading = true;
      const m = msgs.find(x => x.id === d.open);
      if (m) set(m, { r: 1 });
      if (!matchMedia('(min-width: 761px)').matches) scrollTo({ top: host.getBoundingClientRect().top + scrollY - 60 });
    }
    else if ('back' in d) { IB.reading = false; IB.sel = matchMedia('(min-width: 761px)').matches ? IB.sel : null; }
    else if ('fav' in d && sel) set(sel, { f: isFav(sel) ? 0 : 1 });
    else if ('arch' in d && sel) {
      const list = listed(), i = list.findIndex(m => m.id === sel.id);
      set(sel, { a: isArch(sel) ? 0 : 1 });
      IB.sel = list[i + 1]?.id ?? list[i - 1]?.id ?? null;
      IB.reading = false;
    }
    else if ('unread' in d && sel) { set(sel, { r: 0 }); IB.reading = false; }
    else if ('cnt' in d) IB.cnt = !IB.cnt;
    else if ('qclear' in d) { IB.q = ''; IB.sel = null; draw(); host.querySelector('#ib-q')?.focus(); return; }
    else if ('allread' in d) { for (const m of listed()) st.s[m.id] = { ...(st.s[m.id] ?? {}), r: 1 }; save(); }
    else return;
    draw();
  };
  // Search redraws as you type; the box keeps focus and the caret.
  host.oninput = e => {
    if (e.target.id !== 'ib-q') return;
    IB.q = e.target.value; IB.sel = null; IB.reading = false;
    const pos = e.target.selectionStart;
    draw();
    const box = host.querySelector('#ib-q');
    if (box) { box.focus(); try { box.setSelectionRange(pos, pos); } catch { /* some browsers refuse on type=search */ } }
  };
  host.onchange = e => {
    const box = e.target.closest('[data-sub]');
    if (!box) return;
    const sb = { ...subs() };
    const t = box.dataset.sub, dflt = TYPE[t]?.[4] !== false;
    if (box.checked === dflt) delete sb[t]; else sb[t] = box.checked;
    h.gmSave(SUBK, sb);
    draw();
  };
  draw();
}
