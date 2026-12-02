// Locked by Slot page (Test features, owner Dec 1 2026; logic in assets/lockslots.js). Every player ever locked, with his
// locked points split by the lineup slot he was locked in (PG, SG, G, SF, PF, F, C, UTIL). Same lists as MyGM's Rosters
// (Team, Waiver wire, League, NBA team, Watchlist, Trade Block) plus "Everyone" (every player ever locked); season chips +
// Career; stage All / Regular season / Playoffs; views Points / Per lock / Locks / Share. app.js passes its helpers in:
// h = { DATA, esc, gmLoad, gmSave, COMMISH, teamName, playerPhoto }.

import { get } from './commish.js';
import { betaCard } from './test-features.js';
import { NBA_TEAM_CODES, leagueTradeBlock, nbaTeamName } from './breakdown.js';
import { SLOTS, loadSlotLineups, slotTotals } from './lockslots.js';

const LISTS = [['all', 'Everyone'], ['team', 'Team'], ['fa', 'Waiver wire'], ['league', 'League'], ['nba', 'NBA team'], ['watch', 'Watchlist'], ['block', 'Trade Block']];
const VIEWS = [['p', 'Points'], ['avg', 'Per lock'], ['n', 'Locks'], ['share', 'Share']];
const STAGES = [['all', 'All games'], ['R', 'Regular season'], ['P', 'Playoffs']];
const POS = ['all', 'PG', 'SG', 'SF', 'PF', 'C'];
const PAGE = 50;
const DEF = { list: 'all', view: 'p', stage: 'all', pos: 'all', sort: 'p', dir: -1, past: false, nba: 'ATL' };

const f1 = x => (Math.round(x * 10) / 10).toLocaleString('en-US', { maximumFractionDigits: 1 });
const seasonLabel = s => `${s}-${String(Number(s) + 1).slice(2)}`;
const pcCls = s => ` pc pc-${s.toLowerCase()}`;
const norm = t => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Value of one cell in a view (c = { p, n } for a slot, r = the player's row).
function cellVal(view, c, r) {
  if (!c?.n) return null;
  if (view === 'p') return c.p;
  if (view === 'n') return c.n;
  if (view === 'avg') return c.p / c.n;
  return r.p ? (c.p / r.p) * 100 : 0;
}
const fmt = (view, v) => (v == null ? '—' : view === 'n' ? String(v) : view === 'share' ? `${Math.round(v)}%` : f1(v));

export async function renderLockSlots(host, params, h) {
  const { DATA, esc, gmLoad, gmSave, COMMISH, teamName, playerPhoto } = h;
  // Own wrapper, so the listeners below never stay on the office's shared tab body.
  host.innerHTML = '<div class="ls-page"></div>';
  const body = host.firstChild;
  body.innerHTML = betaCard('Locked by Slot', '<p class="cm-rule">Reading every lineup since 2023…</p>');
  const cur = DATA.seasons.at(-1);
  const [ld, all, rosters, block] = await Promise.all([
    loadSlotLineups(DATA),
    get('/v1/players/nba', {}),
    get(`/v1/league/${cur.leagueId}/rosters`, []),
    leagueTradeBlock(DATA).catch(() => null),
  ]);
  if (!body.isConnected) return;

  const o = { ...DEF, ...gmLoad('gm-ls-opts', {}) };
  const ownerNow = {};
  for (const r of rosters) for (const pid of r.players ?? []) ownerNow[pid] = r.owner_id;
  const teams = cur.teams.map(t => t.owner);
  const team = teams.includes(params.get('team')) ? params.get('team') : teams.includes(o.team) ? o.team : COMMISH;
  const seasons = DATA.seasons.filter(s => ld.rows.some(x => String(x.s) === String(s.season))).map(s => String(s.season));
  const raw = params.get('season') ?? String(o.season ?? 'career');
  const per = raw !== 'career' && seasons.includes(raw) ? raw : 'career';
  const list = LISTS.some(([id]) => id === params.get('list')) ? params.get('list') : o.list;
  const nba = NBA_TEAM_CODES.includes(params.get('nba')) ? params.get('nba') : o.nba;
  const save = patch => { Object.assign(o, patch); gmSave('gm-ls-opts', o); };
  save({ list, team, nba, season: per });
  let shown = PAGE;
  let query = '';

  const hash = (patch = {}) => {
    const v = { list, team, nba, season: String(per), ...patch };
    const q = new URLSearchParams({ tab: 'lockslots', list: v.list, ...(v.list === 'team' ? { team: v.team } : {}), ...(v.list === 'nba' ? { nba: v.nba } : {}), season: v.season });
    return `#/commish?${q}`;
  };

  // Rows for the chosen list.
  const tot = slotTotals(ld.lineups, ld.rows, { season: per, owner: list === 'team' ? team : null, stage: o.stage });
  const blank = pid => ({ pid, slots: {}, p: 0, n: 0, other: 0, teams: {}, last: 0, live: 0 });
  let pids;
  if (list === 'all') pids = Object.keys(tot);
  else if (list === 'team') {
    const ro = rosters.find(r => r.owner_id === team);
    pids = [...new Set([...(ro?.players ?? []), ...(o.past ? Object.keys(tot) : [])])];
  } else if (list === 'fa') pids = Object.keys(tot).filter(pid => !ownerNow[pid]);
  else if (list === 'league') pids = Object.keys(tot).filter(pid => ownerNow[pid]);
  else if (list === 'nba') pids = Object.keys(tot).filter(pid => all[pid]?.team === nba);
  else if (list === 'watch') pids = gmLoad('gm-bk-watch', []).filter(Boolean);
  else pids = Object.keys(block ?? {});
  const rows = pids.map(pid => tot[pid] ?? blank(pid));
  const keepZero = ['team', 'watch', 'block'].includes(list);

  // Name: Sleeper's player list, else the name saved in league.json (DATA.players keeps every locked player, also after Sleeper drops him).
  const pname = pid => all[pid]?.full_name ?? (all[pid] ? `${all[pid].first_name} ${all[pid].last_name}` : DATA.players?.[pid]?.n ?? `Player ${pid}`);
  const mainPos = pid => all[pid]?.position ?? DATA.players?.[pid]?.pos ?? '';
  const holder = r => (list === 'team' && !o.past ? null : ownerNow[r.pid]);
  const val = (r, key) => {
    if (key === 'name') return norm(pname(r.pid));
    if (key === 'own') return ownerNow[r.pid] ? teamName(ownerNow[r.pid], cur.season) : '~';
    if (key === 'p') return o.view === 'avg' ? (r.n ? r.p / r.n : -1) : o.view === 'n' ? r.n : r.p;
    if (key === 'n') return r.n;
    if (key === 'avg') return r.n ? r.p / r.n : -1;
    return cellVal(o.view, r.slots[key], r) ?? -1;
  };

  const filtered = () => rows
    .filter(r => keepZero || r.n)
    .filter(r => o.pos === 'all' || mainPos(r.pid) === o.pos)
    .filter(r => !query || norm(pname(r.pid)).includes(query))
    .sort((a, b) => {
      const x = val(a, o.sort);
      const y = val(b, o.sort);
      const d = typeof x === 'string' ? x.localeCompare(y) : x - y;
      return o.dir * d || b.p - a.p; // dir 1 = A-Z / low first, -1 = high first
    });

  const showOwn = list !== 'team' || o.past;
  const totalLabel = { p: 'Total', avg: 'Avg', n: 'Locks', share: 'Points' }[o.view];

  const table = () => {
    const fr = filtered();
    const th = (key, label, cls = '') => `<th class="${cls}"><button type="button" class="ls-sort${o.sort === key ? ' on' : ''}" data-sort="${key}">${label}${o.sort === key ? (o.dir < 0 ? ' ▾' : ' ▴') : ''}</button></th>`;
    const head = `<tr>${th('name', '# Name', 'ls-nm')}${showOwn ? th('own', 'Fantasy team', 'ls-own') : ''}${SLOTS.map(s => th(s, `<span class="pc-txt${pcCls(s)}">${s}</span>`, 'ls-c')).join('')}${th('p', totalLabel, 'ls-c ls-tot')}${o.view === 'n' ? '' : th('n', 'Locks', 'ls-c')}${o.view === 'avg' ? '' : th('avg', 'Per lock', 'ls-c')}</tr>`;
    const back = encodeURIComponent(hash());
    const card = r => {
      const fa = !ownerNow[r.pid];
      return `#/mygmplus?tab=rosters&list=league${fa ? '&fa=1' : ''}&p=${r.pid}&season=${per}&back=${back}&backl=${encodeURIComponent('Locked by Slot')}`;
    };
    const body = fr.slice(0, shown).map((r, i) => {
      const best = Math.max(0, ...SLOTS.map(s => r.slots[s]?.p ?? 0));
      const p = all[r.pid];
      const sub = [(p?.fantasy_positions ?? [p?.position ?? DATA.players?.[r.pid]?.pos].filter(Boolean)).join('/'), p?.team ?? (p?.status === 'RET' ? 'Retired' : 'No NBA team')].filter(Boolean).join(' · ');
      const ph = playerPhoto(DATA, r.pid);
      const cells = SLOTS.map(s => {
        const c = r.slots[s];
        const v = cellVal(o.view, c, r);
        const share = c && r.p ? c.p / r.p : 0;
        const tip = c ? `${pname(r.pid)} at ${s}: ${f1(c.p)} locked points in ${c.n} lock${c.n === 1 ? '' : 's'} (${f1(c.p / c.n)} per lock, ${Math.round(share * 100)}% of his locked points)` : `Never locked at ${s}`;
        return `<td class="ls-c${c && c.p === best && best > 0 ? ' top' : ''}${c ? '' : ' none'}" style="--sh:${share.toFixed(3)}" title="${esc(tip)}">${fmt(o.view, v)}</td>`;
      }).join('');
      const totV = o.view === 'avg' ? (r.n ? r.p / r.n : null) : o.view === 'n' ? r.n : r.p;
      const owner = holder(r);
      return `<tr>
        <td class="ls-nm"><span class="ls-rk">${i + 1}</span>${ph ? `<img src="${ph}" alt="" loading="lazy" width="28" height="28">` : '<i class="ls-noph"></i>'}<span class="ls-who"><a href="${card(r)}">${esc(pname(r.pid))}</a><small>${esc(sub)}${r.live ? ` · <b class="ls-live">${r.live} live</b>` : ''}</small>${showOwn ? `<small class="ls-ownm">${owner ? esc(teamName(owner, cur.season)) : list === 'team' ? 'Gone' : 'Free agent'}</small>` : ''}</span></td>
        ${showOwn ? `<td class="ls-own">${owner ? esc(teamName(owner, cur.season)) : list === 'team' ? '<em>Gone</em>' : 'Free agent'}</td>` : ''}
        ${cells}
        <td class="ls-c ls-tot">${r.n ? fmt(o.view === 'share' ? 'p' : o.view, totV) : '—'}</td>
        ${o.view === 'n' ? '' : `<td class="ls-c">${r.n || '—'}</td>`}
        ${o.view === 'avg' ? '' : `<td class="ls-c">${r.n ? f1(r.p / r.n) : '—'}</td>`}
      </tr>`;
    }).join('');
    // Footer: every filtered row added up.
    const sum = { slots: {}, p: 0, n: 0 };
    for (const r of fr) {
      sum.p += r.p; sum.n += r.n;
      for (const s of SLOTS) if (r.slots[s]) { const c = (sum.slots[s] ??= { p: 0, n: 0 }); c.p += r.slots[s].p; c.n += r.slots[s].n; }
    }
    const foot = fr.length ? `<tr class="ls-sum"><td class="ls-nm"><span class="ls-who"><b>All ${fr.length} shown</b></span></td>${showOwn ? '<td class="ls-own"></td>' : ''}${SLOTS.map(s => `<td class="ls-c">${fmt(o.view, cellVal(o.view, sum.slots[s], sum))}</td>`).join('')}<td class="ls-c ls-tot">${fmt(o.view === 'share' ? 'p' : o.view, o.view === 'avg' ? (sum.n ? sum.p / sum.n : null) : o.view === 'n' ? sum.n : sum.p)}</td>${o.view === 'n' ? '' : `<td class="ls-c">${sum.n}</td>`}${o.view === 'avg' ? '' : `<td class="ls-c">${sum.n ? f1(sum.p / sum.n) : '—'}</td>`}</tr>` : '';
    const more = fr.length > shown ? `<button type="button" class="btn ls-more" data-more>Show ${Math.min(PAGE, fr.length - shown)} more (${fr.length - shown} left)</button>` : '';
    return fr.length
      ? `<div class="ls-wrap"><table class="ls-table"><thead>${head}</thead><tbody>${body}</tbody><tfoot>${foot}</tfoot></table></div>${more}`
      : `<p class="cm-rule">${list === 'watch' ? 'Your Watchlist is empty: add players with "+ Watchlist" on their Rosters card.' : list === 'block' && !block ? 'Sleeper’s trade blocks couldn’t be read right now.' : 'No locked players here for this filter.'}</p>`;
  };

  const draw = () => {
    const seg = (key, items, cur2) => `<div class="dvp-seg" role="group">${items.map(([v, label]) => `<button type="button" class="ct-chip${String(cur2) === String(v) ? ' on' : ''}" data-${key}="${v}">${label}</button>`).join('')}</div>`;
    const picker = list === 'team'
      ? `<div class="ls-pick"><select data-team aria-label="Fantasy team">${teams.map(t => `<option value="${t}"${t === team ? ' selected' : ''}>${esc(teamName(t, cur.season))}</option>`).join('')}</select>
         <label class="ls-past"><input type="checkbox" data-past${o.past ? ' checked' : ''}> Include players no longer on the team</label></div>`
      : list === 'nba'
        ? `<div class="ls-pick"><select data-nba aria-label="NBA team">${[...NBA_TEAM_CODES].sort((a, b) => nbaTeamName(a).localeCompare(nbaTeamName(b))).map(c => `<option value="${c}"${c === nba ? ' selected' : ''}>${esc(nbaTeamName(c))}</option>`).join('')}</select></div>`
        : '';
    const scope = list === 'team' ? `Locked points scored for ${esc(teamName(team, cur.season))} only.` : 'Locked points for any team.';
    const missing = ld.rows.filter(x => !ld.lineups.seasons?.[x.s]?.weeks?.[x.w]?.[x.o]?.includes(String(x.pid))).length;
    body.innerHTML = betaCard('Locked by Slot', `
      <p class="cm-rule">Every locked score since the 2023 startup, split by the lineup slot the player was locked in. ${scope}
        ${ld.live ? `Includes week ${ld.live}’s locks so far (live from Sleeper).` : ''}</p>
      <div class="dvp-ctl">
        ${seg('list', LISTS, list)}
        ${picker}
        ${seg('season', [['career', 'Career'], ...seasons.slice().reverse().map(s => [s, seasonLabel(s)])], per)}
        ${seg('stage', STAGES, o.stage)}
        ${seg('view', VIEWS, o.view)}
        <div class="ls-row">${seg('pos', POS.map(p => [p, p === 'all' ? 'All positions' : p]), o.pos)}
          <input type="search" class="ls-search" placeholder="Search players" aria-label="Search players" value="${esc(query)}"></div>
      </div>
      <div id="ls-table">${table()}</div>
      <p class="fp-note">Slot = where he sat in the lineup when his score locked (Sleeper’s lineup order: PG, SG, G, SF, PF, F, C, UTIL, UTIL;
        both UTIL spots count as UTIL). Points = locked points (each season’s own scoring; 2023-24 was half a point per point). Per lock =
        points ÷ locks. Share = that slot’s part of his locked points. Gold = his biggest slot. Tap a column to sort, a name for his Rosters card.
        ${missing ? ` ${missing} locked score${missing === 1 ? '' : 's'} couldn’t be placed in a slot.` : ''}</p>`, { cls: 'ls-card' });
  };
  const redrawTable = () => { const t = body.querySelector('#ls-table'); if (t) t.innerHTML = table(); };
  draw();

  body.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.list) { location.hash = hash({ list: d.list }); return; }
    if (d.season) { location.hash = hash({ season: d.season }); return; }
    if (d.stage) save({ stage: d.stage });
    // The Locks / Per lock columns hide in their own view (the Total column shows them): sort by that column instead.
    else if (d.view) save({ view: d.view, sort: o.sort === d.view ? 'p' : o.sort });
    else if (d.pos) save({ pos: d.pos });
    else if (d.sort) {
      const text = d.sort === 'name' || d.sort === 'own';
      save({ dir: o.sort === d.sort ? -o.dir : text ? 1 : -1, sort: d.sort });
      redrawTable();
      return;
    }
    else if ('more' in d) { shown += PAGE; redrawTable(); return; }
    else return;
    shown = PAGE;
    // Stage changes the numbers: rebuild from the top.
    if (d.stage) { renderLockSlots(host, params, h); return; }
    draw();
  };
  body.onchange = e => {
    const t = e.target;
    if (t.matches('[data-team]')) location.hash = hash({ team: t.value });
    else if (t.matches('[data-nba]')) location.hash = hash({ nba: t.value });
    else if (t.matches('[data-past]')) { save({ past: t.checked }); renderLockSlots(host, params, h); }
  };
  body.oninput = e => {
    if (!e.target.matches('.ls-search')) return;
    query = norm(e.target.value.trim());
    shown = PAGE;
    redrawTable();
  };
}
