// Advanced Stats page (Test features, owner Nov 4 2026; logic in assets/advstats.js). Kept out of app.js; app.js passes
// its helpers in (h = { DATA, esc, gmLoad, gmSave, COMMISH, teamName }). Hand-written SVG charts, sized to the card
// (redrawn on resize), tap any mark = its numbers in the card's tip line (phones have no hover).
// Owner's choices: game-by-game trends, percentile profile, scatter plots, consistency + FP mix, role shift, rest /
// home / starter / opponent splits, team usage tree; players = the 2K Compare tray (gm-bk-cmp, up to 5); teams = NBA
// teams and fantasy teams; pool switch position / whole NBA / rostered; windows season + last 5 / 10 / 20 games.

import { get } from './commish.js';
import { betaCard, mygmBase } from './test-features.js';
import { playerPhoto } from './records.js';
import { NBA_TEAM_CODES, fantasy, gameLog, lineFromTable, nbaTeamName, rangeTable, seasonTable, teamLogo } from './breakdown.js';
import { boxWeek } from './weekcache.js';
import {
  GROUP, MIX, consistency, defenseDiffs, enrichGames, fpMix, loadAdv, mean, pctRank, poss, ptObj, roleWeeks, splits, tgObj, treemap, windowLine,
} from './advstats.js';

const MAX = 5; // owner, Dec 4 2026: 4 -> 5 (= Rosters BK_CMP_MAX)
const COLORS = ['#173266', '#d9a53f', '#2f8fd8', '#c8553d', '#3a9d6a'];
const MIX_COLORS = { pts: '#173266', reb: '#2f8fd8', ast: '#d9a53f', stl: '#3a9d6a', blk: '#7a5cc4', tpm: '#8ec5ff', shoot: '#9aa3b5', bonus: '#f4c24f', to: '#c8553d', tf: '#e08a7a' };
const WINS = [['season', 'Season'], [5, 'Last 5'], [10, 'Last 10'], [20, 'Last 20']];
// Date windows on the Players tab (owner, Dec 31 2026: "add the same windows to the players tab too"): the last N FINISHED days
// (yesterday back, Chicago dates), same as the Leaders tab's Window filter. Current season + Career only.
const DWIN = { d7: ['Last week', 7], d14: ['Last 2 weeks', 14], d30: ['Last month', 30] };
const PWINS = [...WINS, ...Object.entries(DWIN).map(([k, [l]]) => [k, l])];
const POOLS = [['pos', 'His position'], ['nba', 'Whole NBA'], ['rost', 'Rostered here']];
const NBA_POS = new Set(['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C']);
const POOL_MIN = 10; // pool: 10+ minutes a game and 40% of the most games anyone played
const f1 = x => (x == null || !Number.isFinite(x) ? '–' : (Math.round(x * 10) / 10).toFixed(1));
const pc = x => (x == null || !Number.isFinite(x) ? '–' : `${Math.round(x * 100)}%`);
const ord = n => { const t = n % 100, u = n % 10; return `${n}${t >= 11 && t <= 13 ? "th" : u === 1 ? "st" : u === 2 ? "nd" : u === 3 ? "rd" : "th"}`; };
const short = d => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const sLabel = s => `${s}-${String(Number(s) + 1).slice(2)}`;
const plain = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Percentile stats (lo = lower is better). v(line) on a totals line.
const STATS = [
  ['fpg', 'FP/G', l => l.fp / l.gp], ['fp36', 'FP/36', l => (l.min ? (l.fp / l.min) * 36 : null)], ['min', 'Minutes', l => l.min / l.gp],
  ['pts', 'Points', l => l.pts / l.gp], ['reb', 'Rebounds', l => l.reb / l.gp], ['ast', 'Assists', l => l.ast / l.gp],
  ['stk', 'Stocks', l => (l.stl + l.blk) / l.gp], ['tpm', '3PM', l => l.tpm / l.gp], ['ts', 'TS%', l => l.ts], ['usg', 'Usage', l => l.usg],
  ['to', 'Turnovers', l => l.to / l.gp, true],
];
const RADAR = ['fpg', 'pts', 'reb', 'ast', 'stk', 'tpm', 'ts', 'usg'];
const fmtStat = (k, v) => (v == null ? '–' : k === 'ts' ? pc(v) : k === 'usg' ? `${f1(v)}%` : f1(v));
const SCATTERS = [
  ['usg', 'ts', 'Usage vs TS%'], ['min', 'fpg', 'Minutes vs FP/G'], ['usg', 'fpg', 'Usage vs FP/G'], ['min', 'fp36', 'Minutes vs FP/36'],
];
const TRENDS = [['fp', 'Fantasy pts', g => g.line.fp], ['min', 'Minutes', g => g.line.min], ['usg', 'Usage %', g => g.usg], ['fp36', 'FP/36', g => (g.line.min ? (g.line.fp / g.line.min) * 36 : null)], ['pts', 'Points', g => g.line.pts]];

// ---------- SVG helpers ----------
function scale(d0, d1, r0, r1) { const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0); return x => r0 + (x - d0) * k; }
function nice(lo, hi, n = 4) {
  if (!(hi > lo)) { hi = lo + 1; }
  const step0 = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(step0)), step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0);
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
  const ticks = []; for (let t = a; t <= b + step / 2; t += step) ticks.push(Math.round(t * 1000) / 1000);
  return { lo: a, hi: b, ticks };
}
const tipAttr = (esc, t) => ` data-tip="${esc(t)}" tabindex="0"`;

export async function renderAdvanced(body, params, h) {
  const { DATA, esc, gmLoad, gmSave, COMMISH, teamName } = h;
  const ME = h.me ?? COMMISH;
  // dark mode (theme.js): the navy series color would vanish on a dark card, so it turns light blue
  const navy = document.documentElement.classList.contains('dark') ? '#8eb4ec' : '#173266';
  COLORS[0] = navy; MIX_COLORS.pts = navy;
  const cur = DATA.seasons.at(-1);
  const seasonsAll = DATA.seasons.map(s => s.season);
  const season = params.get('season') === 'career' ? 'career' : seasonsAll.includes(params.get('season')) ? params.get('season') : cur.season;
  const O = { view: 'players', win: 'season', pool: 'pos', trend: 'fp', scatter: 0, tree: 'fp', teams: ['ATL'], role: null, kind: 'nba', ftree: 'pts', lpool: 'nba', lpos: 'all', ...gmLoad('gm-adv-opts', {}) };
  // LEADERS (owner, Nov 15 2026: "Advanced stats just looks so empty ... maybe some leaderboards?"): the page opens on Leaders
  // unless the link asks for a view or brings players (?p= / ?ps= from the 2K card or Compare); a tab picked here works as before.
  const VIEWS = ['leaders', 'players', 'report', 'teams'];
  if (!['nba', 'league', 'fa'].includes(O.lpool)) O.lpool = O.lpool === 'rost' ? 'league' : 'nba'; // "Rostered here" became League teams
  O.view = VIEWS.includes(params.get('view')) ? params.get('view') : params.get('p') || params.get('ps') ? 'players' : 'leaders';
  if (params.get('kind')) O.kind = params.get('kind') === 'fantasy' ? 'fantasy' : 'nba';
  if (params.get('nba') && NBA_TEAM_CODES.includes(params.get('nba'))) O.teams = [params.get('nba'), ...O.teams.filter(t => t !== params.get('nba'))].slice(0, MAX);
  const fteam = params.get('team') || COMMISH;
  const saveO = () => gmSave('gm-adv-opts', { ...O });
  // ?p=pid (2K card link): put him in the tray if there's room.
  const tray = () => gmLoad('gm-bk-cmp', []).filter(Boolean).slice(0, MAX);
  let note = '';
  const addP = params.get('p');
  if (addP && !tray().includes(addP)) { if (tray().length < MAX) gmSave('gm-bk-cmp', [...tray(), addP]); else note = `The compare list holds ${MAX} players: remove one to add another.`; }
  for (const pid of (params.get('ps') ?? '').split(',').filter(Boolean)) if (!tray().includes(pid) && tray().length < MAX) gmSave('gm-bk-cmp', [...tray(), pid]);
  // Used once: drop ?p= from the address so a later redraw doesn't add him back after he's removed.
  if (addP || params.get('ps')) {
    const q = new URLSearchParams(params); q.delete('p'); q.delete('ps');
    try { history.replaceState(null, '', `${mygmBase()}?${q}`); } catch { /* fine */ }
  }

  body.innerHTML = betaCard('Advanced Stats', '<p class="cm-rule">Adding up box scores…</p>');
  const poolSeason = season === 'career' ? cur.season : season;
  const seasons = season === 'career' ? seasonsAll : [season];
  const [all, rosters, table, leagues] = await Promise.all([
    get('/v1/players/nba', {}), get(`/v1/league/${cur.leagueId}/rosters`, []), seasonTable(poolSeason),
    Promise.all(DATA.seasons.map(s => get(`/v1/league/${s.leagueId}`, {}))),
  ]);
  const scoringOf = Object.fromEntries(DATA.seasons.map((s, i) => [s.season, leagues[i]?.scoring_settings ?? {}]));
  const advs = Object.fromEntries(await Promise.all(seasons.map(async s => [s, await loadAdv(DATA, s).catch(() => null)])));
  if (!body.isConnected) return;
  const rostered = new Set((rosters ?? []).flatMap(r => r.players ?? []));
  const ownerOf = {}; for (const r of rosters ?? []) for (const pid of r.players ?? []) ownerOf[pid] = r.owner_id;
  const nameOf = pid => all?.[pid]?.full_name ?? DATA.players?.[pid]?.n ?? `Player ${pid}`;
  const shortName = pid => { const p = all?.[pid]; return p?.first_name ? `${p.first_name[0]}. ${p.last_name}` : nameOf(pid); };
  const groupOf = pid => GROUP[all?.[pid]?.position ?? DATA.players?.[pid]?.pos] ?? null;

  // Pool: season lines of everyone with enough games and minutes.
  const sc = scoringOf[poolSeason];
  const lines = Object.entries(table.players).map(([pid, row]) => ({ pid, l: lineFromTable(row, table.keys, sc) }));
  const most = Math.max(0, ...lines.map(x => x.l.gp));
  const poolAll = lines.filter(x => x.l.gp >= Math.max(1, Math.round(most * 0.4)) && x.l.min / x.l.gp >= POOL_MIN);
  const poolFor = (group, which = O.pool) => poolAll.filter(x => (which === 'nba' ? true : which === 'rost' ? rostered.has(x.pid) : groupOf(x.pid) === group));
  const sortedCache = {};
  const sortedVals = (key, group, which = O.pool) => {
    const ck = `${key}|${group}|${which}`;
    if (sortedCache[ck]) return sortedCache[ck];
    const f = STATS.find(s => s[0] === key)[2];
    return (sortedCache[ck] = poolFor(group, which).map(x => f(x.l)).filter(v => v != null && Number.isFinite(v)).sort((a, b) => a - b));
  };
  const pctOf = (key, v, group) => { const p = pctRank(sortedVals(key, group), v); return p == null ? null : STATS.find(s => s[0] === key)[3] ? 1 - p : p; };

  // Date windows need the current season's games (Career includes them); a past season falls back to Season.
  if (DWIN[O.win] && season !== 'career' && season !== cur.season) O.win = 'season';
  const dateWins = season === 'career' || season === cur.season;
  const dayAgo = n => new Date(Date.now() - n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  const cutWin = games => {
    if (O.win === 'season') return games;
    if (DWIN[O.win]) { const from = dayAgo(DWIN[O.win][1]), to = dayAgo(1); return games.filter(g => g.date >= from && g.date <= to); }
    return games.slice(-Number(O.win));
  };
  // "season" / "career" / "last week (7 days)" / "last 10 games"; short form for small labels.
  const winWords = () => (O.win === 'season' ? (season === 'career' ? 'career' : 'season') : DWIN[O.win] ? `${DWIN[O.win][0].toLowerCase()} (last ${DWIN[O.win][1]} days)` : `last ${O.win} games`);
  const winShort = () => (O.win === 'season' ? (season === 'career' ? 'career' : 'season') : DWIN[O.win] ? DWIN[O.win][0].toLowerCase() : `last ${O.win}`);
  // NBA teams tab (owner, Dec 31 2026: date windows there too): a date window works when Players can use one, else Season.
  const teamWin = () => (DWIN[O.win] && !dateWins ? 'season' : O.win);
  const teamWords = () => { const w = teamWin(); return w === 'season' ? 'this season' : DWIN[w] ? `each team's games ${DWIN[w][0].toLowerCase()} (last ${DWIN[w][1]} finished days)` : `each team's last ${w} games`; };
  const teamShort = () => { const w = teamWin(); return w === 'season' ? 'season' : DWIN[w] ? DWIN[w][0].toLowerCase() : `last ${w}`; };
  // Picked players: game logs of the seasons shown, enriched with team totals; then the window.
  const loadPlayers = async () => Promise.all(tray().map(async (pid, i) => {
    const per = await Promise.all(seasons.map(async s => enrichGames((await gameLog(DATA, pid, s).catch(() => [])).map(g => ({ ...g, season: s })), advs[s])));
    const games = per.flat().filter(g => !g.dnp);
    const win = cutWin(games);
    return { pid, i, color: COLORS[i], name: nameOf(pid), short: shortName(pid), group: groupOf(pid), games, win, line: windowLine(win) };
  }));
  let P = await loadPlayers();
  if (!body.isConnected) return;

  const link = (q = {}) => `${mygmBase()}?${new URLSearchParams(Object.entries({ tab: 'advanced', season: season === cur.season ? '' : season, ...q, back: params.get('back') ?? '', backl: params.get('backl') ?? '' }).filter(([, v]) => v !== '' && v != null))}`;
  const seg = (key, list, val) => `<div class="dvp-seg as-seg" role="group">${list.map(([v, label]) => `<button type="button" class="ct-chip${String(val) === String(v) ? ' on' : ''}" data-o="${key}" data-v="${v}">${esc(label)}</button>`).join('')}</div>`;
  const tipLine = '<p class="as-tip" aria-live="polite">Tap a dot, bar or box for its numbers.</p>';
  const legend = () => `<div class="as-legend">${P.map(p => `<span><i style="background:${p.color}"></i>${esc(p.short)}</span>`).join('')}</div>`;
  const widthOf = () => Math.max(280, Math.min(900, (body.clientWidth || 360) - 34));

  // ---------- Player cards ----------
  const pickerCard = () => {
    const chips = P.map(p => `<span class="as-pchip" style="--c:${p.color}"><img src="${playerPhoto(DATA, p.pid)}" alt="" loading="lazy"><b>${esc(p.name)}</b><small>${esc([all?.[p.pid]?.team, all?.[p.pid]?.position].filter(Boolean).join(' · '))}</small><a href="${mygmBase()}?tab=rosters&list=league&p=${p.pid}${ownerOf[p.pid] ? '' : '&fa=1'}&back=${encodeURIComponent(link())}&backl=${encodeURIComponent('Advanced Stats')}" title="Rosters card">Rosters</a><button type="button" data-rm="${p.pid}" aria-label="Remove ${esc(p.name)}">×</button></span>`).join('');
    return betaCard('Players', `
      <div class="as-pchips">${chips || '<p class="empty">No players picked yet. Search below, or use + Compare on Rosters.</p>'}</div>
      ${P.length < MAX ? '<div class="as-search"><input type="search" placeholder="Add a player (name)" aria-label="Add a player" autocomplete="off"><div class="as-results"></div></div>' : ''}
      ${note ? `<p class="as-note">${esc(note)}</p>` : ''}
      <p class="cm-rule">Same list as Rosters' Compare (up to ${MAX}; changes show on both pages). ${season === 'career' ? 'Career = every league season (2023-24 on), each season under its own league scoring.' : ''}</p>`, { sub: `${P.length}/${MAX}` });
  };

  // Game by game: dots per game + rolling average line per player.
  const trendCard = () => {
    const [tk, tl, tf] = TRENDS.find(t => t[0] === O.trend) ?? TRENDS[0];
    if (!P.length) return '';
    const W = widthOf(), H = 230, M = { l: 34, r: 10, t: 12, b: 26 };
    const career = season === 'career';
    const rollN = O.win !== 'season' && (DWIN[O.win] ? DWIN[O.win][1] <= 14 : Number(O.win) <= 10) ? 3 : 5;
    const series = P.map(p => ({ p, pts: p.win.map((g, j) => ({ g, j, v: tf(g) })).filter(x => x.v != null && Number.isFinite(x.v)) }));
    const vals = series.flatMap(s => s.pts.map(x => x.v));
    if (!vals.length) return betaCard('Game by game', `${seg('trend', TRENDS.map(t => [t[0], t[1]]), O.trend)}<p class="empty">No games in this window.</p>`);
    const yv = nice(Math.min(0, ...vals), Math.max(...vals));
    const Y = scale(yv.lo, yv.hi, H - M.b, M.t);
    const day = d => Date.parse(`${d}T12:00:00Z`) / 864e5;
    // Season: x = date (shared); career / last N: x = game number in the window.
    const byDate = !career && (O.win === 'season' || Boolean(DWIN[O.win]));
    const dates = series.flatMap(s => s.pts.map(x => day(x.g.date)));
    const maxN = Math.max(...series.map(s => s.pts.length));
    const X = byDate ? scale(Math.min(...dates), Math.max(...dates) + 0.01, M.l + 6, W - M.r - 6) : scale(0, Math.max(1, maxN - 1), M.l + 6, W - M.r - 6);
    const xOf = (s, x, k) => (byDate ? X(day(x.g.date)) : X(maxN - s.pts.length + k));
    const grid = yv.ticks.map(t => `<line class="as-grid" x1="${M.l}" x2="${W - M.r}" y1="${Y(t)}" y2="${Y(t)}"/><text class="as-ax" x="${M.l - 4}" y="${Y(t) + 3}" text-anchor="end">${t}</text>`).join('');
    const xl = byDate
      ? (() => { const a = Math.min(...dates), b = Math.max(...dates); return [a, (a + b) / 2, b].map(d => `<text class="as-ax" x="${X(d)}" y="${H - 8}" text-anchor="middle">${short(new Date(d * 864e5).toISOString().slice(0, 10))}</text>`).join(''); })()
      : `<text class="as-ax" x="${M.l + 6}" y="${H - 8}">${career ? 'oldest game' : `${maxN} games ago`}</text><text class="as-ax" x="${W - M.r}" y="${H - 8}" text-anchor="end">newest</text>`;
    const marks = series.map(s => {
      const roll = s.pts.map((x, k) => { const w = s.pts.slice(Math.max(0, k - rollN + 1), k + 1); return { x: xOf(s, x, k), y: Y(mean(w.map(z => z.v))) }; });
      const path = roll.length > 1 ? `<path class="as-roll" stroke="${s.p.color}" d="${roll.map((q, k) => `${k ? 'L' : 'M'}${q.x.toFixed(1)},${q.y.toFixed(1)}`).join('')}"/>` : '';
      const dots = s.pts.map((x, k) => { const g = x.g; return `<circle class="as-dot" cx="${xOf(s, x, k).toFixed(1)}" cy="${Y(x.v).toFixed(1)}" r="3.2" fill="${s.p.color}"${tipAttr(esc, `${s.p.name} · ${short(g.date)}${career ? ` ${g.season}` : ''} ${g.away ? '@' : 'vs'} ${g.opp}: ${f1(g.line.fp)} FP, ${f1(g.line.min)} min${g.usg != null ? `, ${f1(g.usg)}% usage` : ''}, ${g.line.pts} pts ${g.line.reb} reb ${g.line.ast} ast`)}><title>${esc(`${short(g.date)}: ${tl} ${f1(x.v)}`)}</title></circle>`; }).join('');
      return `<g>${dots}${path}</g>`;
    }).join('');
    const avgs = series.map(s => `<span style="color:${s.p.color}"><b>${esc(s.p.short)}</b> ${f1(mean(s.pts.map(x => x.v)))} avg · last ${rollN} ${f1(mean(s.pts.slice(-rollN).map(x => x.v)))}</span>`).join('');
    return betaCard('Game by game', `${seg('trend', TRENDS.map(t => [t[0], t[1]]), O.trend)}
      <svg class="as-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(tl)} by game">${grid}${xl}${marks}</svg>
      ${legend()}<p class="as-avgs">${avgs}</p>${tipLine}
      <p class="cm-rule">Dots = each game; line = ${rollN}-game rolling average. ${byDate ? 'Across = date.' : 'Across = game number (newest on the right).'} Usage uses his team's totals in that game (same formula as Rosters).</p>`, { sub: tl });
  };

  // Percentile profile: radar of 8 stats + every stat as a percentile bar.
  const profileCard = () => {
    if (!P.length) return '';
    const W = Math.min(widthOf(), 420), H = Math.min(W, 340), cx = W / 2, cy = H / 2 + 4, R = Math.min(W, H) / 2 - 42;
    const rows = P.map(p => ({ p, pc: Object.fromEntries(STATS.map(([k, , f]) => [k, pctOf(k, p.line.gp ? f(p.line) : null, p.group)])), v: Object.fromEntries(STATS.map(([k, , f]) => [k, p.line.gp ? f(p.line) : null])) }));
    const ang = i => -Math.PI / 2 + (i * 2 * Math.PI) / RADAR.length;
    const pt = (i, r) => [cx + Math.cos(ang(i)) * r, cy + Math.sin(ang(i)) * r];
    const rings = [0.25, 0.5, 0.75, 1].map(f => `<polygon class="as-ring" points="${RADAR.map((_, i) => pt(i, R * f).join(',')).join(' ')}"/>`).join('');
    const spokes = RADAR.map((k, i) => { const [x, y] = pt(i, R), [lx, ly] = pt(i, R + 18); return `<line class="as-grid" x1="${cx}" y1="${cy}" x2="${x}" y2="${y}"/><text class="as-ax as-rlab" x="${lx}" y="${ly + 3}" text-anchor="middle">${STATS.find(s => s[0] === k)[1]}</text>`; }).join('');
    const polys = rows.map(r => {
      const pts = RADAR.map((k, i) => pt(i, R * (r.pc[k] ?? 0)));
      return `<polygon class="as-rpoly" points="${pts.map(q => q.join(',')).join(' ')}" fill="${r.p.color}" stroke="${r.p.color}"/>${pts.map((q, i) => `<circle class="as-dot" cx="${q[0]}" cy="${q[1]}" r="3.5" fill="${r.p.color}"${tipAttr(esc, `${r.p.name}: ${STATS.find(s => s[0] === RADAR[i])[1]} ${fmtStat(RADAR[i], r.v[RADAR[i]])} = ${r.pc[RADAR[i]] == null ? 'no rank' : `${ord(Math.round(r.pc[RADAR[i]] * 100))} percentile`}`)}/>`).join('')}`;
    }).join('');
    const bars = STATS.map(([k, label, , lo]) => `<tr><th>${label}${lo ? ' <small>(fewer = better)</small>' : ''}</th>${rows.map(r => `<td><div class="as-pbar"${tipAttr(esc, `${r.p.name}: ${label} ${fmtStat(k, r.v[k])}, ${r.pc[k] == null ? 'no rank' : `${ord(Math.round(r.pc[k] * 100))} percentile`}`)}><i style="width:${Math.round((r.pc[k] ?? 0) * 100)}%;background:${r.p.color}"></i><span>${fmtStat(k, r.v[k])}</span><b>${r.pc[k] == null ? '–' : Math.round(r.pc[k] * 100)}</b></div></td>`).join('')}</tr>`).join('');
    const poolText = O.pool === 'nba' ? 'every NBA player' : O.pool === 'rost' ? 'players on a fantasy roster here' : 'players at his position (G / F / C)';
    return betaCard('Percentile profile', `${seg('pool', POOLS, O.pool)}
      <svg class="as-svg as-radar" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Percentile radar">${rings}${spokes}${polys}</svg>
      ${legend()}${tipLine}
      <div class="as-scroll"><table class="as-ptable"><thead><tr><th></th>${rows.map(r => `<th style="color:${r.p.color}">${esc(r.p.short)}</th>`).join('')}</tr></thead><tbody>${bars}</tbody></table></div>
      <p class="cm-rule">Number = his ${winWords()} average; bar + bold = percentile among ${poolText} in ${sLabel(poolSeason)} (season averages, ${POOL_MIN}+ minutes a game and 40% of the most games played; ${poolAll.length} players). 100 = best; turnovers are flipped so fewer = higher.</p>`, { sub: 'vs the pool' });
  };

  // Scatter: the pool as grey dots, picked players big and labeled.
  const scatterCard = () => {
    const [xk, yk, title] = SCATTERS[O.scatter] ?? SCATTERS[0];
    const fx = STATS.find(s => s[0] === xk)[2], fy = STATS.find(s => s[0] === yk)[2];
    const groups = new Set(P.map(p => p.group));
    const pool = (O.pool === 'pos' && groups.size ? poolAll.filter(x => groups.has(groupOf(x.pid))) : poolFor(null)).map(x => ({ pid: x.pid, x: fx(x.l), y: fy(x.l) })).filter(d => d.x != null && d.y != null);
    const picked = P.filter(p => p.line.gp).map(p => ({ p, x: fx(p.line), y: fy(p.line) })).filter(d => d.x != null && d.y != null);
    const xs = [...pool, ...picked].map(d => d.x), ys = [...pool, ...picked].map(d => d.y);
    if (!xs.length) return '';
    const W = widthOf(), H = 280, M = { l: 40, r: 12, t: 12, b: 32 };
    const xv = nice(Math.min(...xs), Math.max(...xs)), yv = nice(Math.min(...ys), Math.max(...ys));
    const X = scale(xv.lo, xv.hi, M.l, W - M.r), Y = scale(yv.lo, yv.hi, H - M.b, M.t);
    const fx2 = (k, v) => (k === 'ts' ? `${Math.round(v * 100)}%` : v);
    const grid = yv.ticks.map(t => `<line class="as-grid" x1="${M.l}" x2="${W - M.r}" y1="${Y(t)}" y2="${Y(t)}"/><text class="as-ax" x="${M.l - 4}" y="${Y(t) + 3}" text-anchor="end">${fx2(yk, t)}</text>`).join('')
      + xv.ticks.map(t => `<text class="as-ax" x="${X(t)}" y="${H - 16}" text-anchor="middle">${fx2(xk, t)}</text>`).join('');
    const lab = k => STATS.find(s => s[0] === k)[1];
    const ax = `<text class="as-ax as-axt" x="${W - M.r}" y="${H - 3}" text-anchor="end">${lab(xk)} →</text><text class="as-ax as-axt" transform="translate(10 ${M.t}) rotate(90)">${lab(yk)} →</text>`;
    const mx = mean(pool.map(d => d.x)), my = mean(pool.map(d => d.y));
    const avg = `<line class="as-avg" x1="${X(mx)}" x2="${X(mx)}" y1="${M.t}" y2="${H - M.b}"/><line class="as-avg" x1="${M.l}" x2="${W - M.r}" y1="${Y(my)}" y2="${Y(my)}"/>`;
    const dots = pool.map(d => `<circle class="as-pool${rostered.has(d.pid) ? ' rost' : ''}" cx="${X(d.x).toFixed(1)}" cy="${Y(d.y).toFixed(1)}" r="3"${tipAttr(esc, `${nameOf(d.pid)} (${all?.[d.pid]?.team ?? ''}): ${lab(xk)} ${fmtStat(xk, d.x)}, ${lab(yk)} ${fmtStat(yk, d.y)}${rostered.has(d.pid) ? '' : ' · free agent'}`)}/>`).join('');
    const big = picked.map(d => `<g><circle class="as-dot as-big" cx="${X(d.x)}" cy="${Y(d.y)}" r="6" fill="${d.p.color}"${tipAttr(esc, `${d.p.name}: ${lab(xk)} ${fmtStat(xk, d.x)}, ${lab(yk)} ${fmtStat(yk, d.y)}${O.win === 'season' ? '' : ` (${winWords()})`}`)}/><text class="as-lbl" x="${X(d.x) + (X(d.x) > W - 90 ? -9 : 9)}" y="${Y(d.y) - 7}" text-anchor="${X(d.x) > W - 90 ? 'end' : 'start'}">${esc(d.p.short)}</text></g>`).join('');
    return betaCard('Scatter', `${seg('scatter', SCATTERS.map((s, i) => [i, s[2]]), O.scatter)}${seg('pool', POOLS, O.pool)}
      <svg class="as-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(title)}">${grid}${avg}${dots}${big}${ax}</svg>
      ${tipLine}<p class="cm-rule">Grey = the pool (${pool.length} players, ${sLabel(poolSeason)} season averages; darker = on a fantasy roster here, light = free agent); dashed = pool average. Picked players = ${O.win === 'season' ? 'this window' : winWords()}.</p>`, { sub: title });
  };

  // Consistency: every game as a dot on one FP axis, 10th-90th percentile band, median, average.
  const consistencyCard = () => {
    if (!P.length) return '';
    const W = widthOf(), rowH = 46, M = { l: 10, r: 10, t: 6, b: 22 };
    const cs = P.map(p => ({ p, c: consistency(p.win.map(g => g.line.fp)) })).filter(x => x.c.n);
    if (!cs.length) return '';
    const xv = nice(Math.min(0, ...cs.map(x => x.c.min)), Math.max(...cs.map(x => x.c.max)), 5);
    const X = scale(xv.lo, xv.hi, M.l, W - M.r);
    const H = M.t + cs.length * rowH + M.b;
    const rowsSvg = cs.map(({ p, c }, i) => {
      const y = M.t + i * rowH + rowH / 2;
      const dots = p.win.map((g, j) => `<circle class="as-cdot" cx="${X(g.line.fp).toFixed(1)}" cy="${(y + ((j * 7) % 15) - 7).toFixed(1)}" r="2.6" fill="${p.color}"${tipAttr(esc, `${p.name} · ${short(g.date)} ${g.away ? '@' : 'vs'} ${g.opp}: ${f1(g.line.fp)} FP${g.line.fp >= c.avg * 1.25 ? ' (boom)' : g.line.fp <= c.avg * 0.75 ? ' (bust)' : ''}`)}/>`).join('');
      return `<rect class="as-band" x="${X(c.floor)}" y="${y - 12}" width="${Math.max(2, X(c.ceil) - X(c.floor))}" height="24" fill="${p.color}"${tipAttr(esc, `${p.name}: floor (10th pct) ${f1(c.floor)}, ceiling (90th pct) ${f1(c.ceil)}, median ${f1(c.med)}`)}/>
        <line class="as-med" x1="${X(c.med)}" x2="${X(c.med)}" y1="${y - 14}" y2="${y + 14}"/>${dots}`;
    }).join('');
    const axis = xv.ticks.map(t => `<text class="as-ax" x="${X(t)}" y="${H - 6}" text-anchor="middle">${t}</text><line class="as-grid" x1="${X(t)}" x2="${X(t)}" y1="${M.t}" y2="${H - M.b}"/>`).join('');
    const table = `<div class="as-scroll"><table class="as-ptable as-ctable"><thead><tr><th></th><th>Games</th><th>Avg</th><th>Floor</th><th>Median</th><th>Ceiling</th><th>SD</th><th>Boom</th><th>Bust</th></tr></thead><tbody>${cs.map(({ p, c }) => `<tr><th style="color:${p.color}">${esc(p.short)}</th><td>${c.n}</td><td>${f1(c.avg)}</td><td>${f1(c.floor)}</td><td>${f1(c.med)}</td><td>${f1(c.ceil)}</td><td>${f1(c.sd)}</td><td>${pc(c.boom)}</td><td>${pc(c.bust)}</td></tr>`).join('')}</tbody></table></div>`;
    return betaCard('Consistency', `<svg class="as-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Fantasy points per game spread">${axis}${rowsSvg}</svg>
      ${legend()}${tipLine}${table}
      <p class="cm-rule">Each dot = one game's FP; shaded band = his floor to ceiling (10th to 90th percentile of his games), black line = median. <b>Boom</b> = a game 25%+ above his own average in this window, <b>bust</b> = 25%+ below. SD = standard deviation (lower = steadier).</p>`, { sub: 'FP per game spread' });
  };

  // FP mix: where each player's fantasy points come from (per game, each game under its season's scoring).
  const mixCard = () => {
    if (!P.some(p => p.win.length)) return '';
    const mixes = P.filter(p => p.win.length).map(p => {
      const sum = Object.fromEntries(MIX.map(([k]) => [k, 0]));
      for (const g of p.win) { const m = fpMix(g.line, scoringOf[g.season]); for (const [k] of MIX) sum[k] += m[k]; }
      const n = p.win.length || 1;
      return { p, per: Object.fromEntries(MIX.map(([k]) => [k, sum[k] / n])) };
    });
    const bar = ({ p, per }) => {
      const pos = MIX.filter(([k]) => per[k] > 0.05), neg = MIX.filter(([k]) => per[k] < -0.05);
      const gross = pos.reduce((s, [k]) => s + per[k], 0) || 1;
      const net = Object.values(per).reduce((s, x) => s + x, 0);
      return `<div class="as-mixrow"><div class="as-mixname" style="color:${p.color}"><b>${esc(p.short)}</b><small>${f1(net)} FP/G</small></div>
        <div class="as-mixbar">${pos.map(([k, l]) => `<i style="width:${(per[k] / gross) * 100}%;background:${MIX_COLORS[k]}"${tipAttr(esc, `${p.name}: ${l} ${f1(per[k])} FP/G (${pc(per[k] / gross)} of his positive points)`)}>${per[k] / gross >= 0.12 ? Math.round((per[k] / gross) * 100) : ''}</i>`).join('')}</div>
        <div class="as-mixneg">${neg.map(([k, l]) => `<span${tipAttr(esc, `${p.name}: ${l} ${f1(per[k])} FP/G`)}>${l} ${f1(per[k])}</span>`).join(' · ') || 'No negatives'}</div></div>`;
    };
    const used = MIX.filter(([k]) => mixes.some(m => Math.abs(m.per[k]) > 0.05));
    return betaCard('Where the points come from', `${mixes.map(bar).join('')}
      <div class="as-legend">${used.map(([k, l]) => `<span><i style="background:${MIX_COLORS[k]}"></i>${l}</span>`).join('')}</div>${tipLine}
      <p class="cm-rule">Fantasy points per game split by category under the league's scoring (each game under its own season's). Bar = his positive points (number = % of them); turnovers and techs take points away and are listed under it. <b>Bonuses</b> = double-doubles, triple-doubles and the 40-point / 15-assist / 20-rebound bonuses.</p>`, { sub: winShort() });
  };

  // Role shift: one player's role by fantasy week (small multiples), big minutes jumps marked.
  const roleCard = () => {
    if (!P.length) return '';
    const p = P.find(x => x.pid === O.role && x.games.length) ?? P.find(x => x.games.length);
    if (!p) return '';
    const weeks = roleWeeks(p.games);
    if (!weeks.length) return '';
    const W = widthOf(), H = 74, M = { l: 6, r: 6, t: 16, b: 14 };
    const bw = (W - M.l - M.r) / weeks.length;
    const label = w => (season === 'career' ? `'${String(w.season).slice(2)} W${w.week}` : `W${w.week}`);
    const metric = (key, title, fmt) => {
      const vals = weeks.map(w => w[key]);
      if (vals.every(v => v == null)) return '';
      const hi = Math.max(...vals.filter(v => v != null)) || 1;
      const bars = weeks.map((w, i) => {
        const v = w[key]; if (v == null) return '';
        const bh = ((H - M.t - M.b) * v) / hi, x = M.l + i * bw;
        return `<rect class="as-wbar${w.jump ? ` j-${w.jump}` : ''}" x="${(x + 1).toFixed(1)}" y="${(H - M.b - bh).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${bh.toFixed(1)}" fill="${p.color}"${tipAttr(esc, `${p.name} · ${label(w)} (${w.n} games): ${title} ${fmt(v)}${w.jump === 'up' ? ' · minutes jumped' : w.jump === 'down' ? ' · minutes dropped' : ''}`)}/>`;
      }).join('');
      const first = vals.find(v => v != null), last = [...vals].reverse().find(v => v != null);
      const marks = key === 'min' ? weeks.map((w, i) => (w.jump ? `<text class="as-jump ${w.jump}" x="${M.l + i * bw + bw / 2}" y="${M.t - 3}" text-anchor="middle">${w.jump === 'up' ? '▲' : '▼'}</text>` : '')).join('') : '';
      const ticks = weeks.length <= 12 ? weeks.map((w, i) => `<text class="as-ax" x="${M.l + i * bw + bw / 2}" y="${H - 2}" text-anchor="middle">${label(w)}</text>`).join('') : `<text class="as-ax" x="${M.l}" y="${H - 2}">${label(weeks[0])}</text><text class="as-ax" x="${W - M.r}" y="${H - 2}" text-anchor="end">${label(weeks.at(-1))}</text>`;
      return `<div class="as-mult"><div class="as-multh"><b>${title}</b><span>${fmt(first)} → <b>${fmt(last)}</b></span></div><svg class="as-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${bars}${marks}${ticks}</svg></div>`;
    };
    const withG = P.filter(x => x.games.length);
    const pick = withG.length > 1 ? `<div class="dvp-seg as-seg">${withG.map(x => `<button type="button" class="ct-chip${x.pid === p.pid ? ' on' : ''}" data-o="role" data-v="${x.pid}">${esc(x.short)}</button>`).join('')}</div>` : '';
    return betaCard('Role shift', `${pick}
      ${metric('min', 'Minutes', f1)}${metric('usg', 'Usage', v => `${f1(v)}%`)}${metric('fgaShare', 'Share of team shots', pc)}${metric('fpShare', 'Share of team FP', pc)}${metric('gs', 'Started', pc)}${metric('fp', 'FP per game', f1)}
      ${tipLine}<p class="cm-rule">One bar per fantasy week (${season === 'career' ? 'every league season' : 'this season'}, all his games, not the window). ▲ / ▼ = minutes up / down 25%+ and 5+ a game vs his 3 weeks before (a trade, a teammate's injury, a new role). Shares = his part of his NBA team's totals in the games he played. Started = ESPN's games started${season === 'career' || season !== cur.season ? ' (past seasons: from Rosters\' GS file)' : ''}.</p>`, { sub: esc(p.name) });
  };

  // Splits: rest, home/away, starter/bench, opponent defense.
  const splitCard = () => {
    if (!P.some(p => p.win.length)) return '';
    // Opponent strength by season (FP allowed to his position group, that season's team rows).
    const bySeason = {};
    for (const s of seasons) bySeason[s] = advs[s] ? defenseDiffs(advs[s]) : null;
    const hasDef = Object.values(bySeason).some(Boolean);
    const hasGs = P.some(p => p.win.some(g => g.gs != null));
    const per = P.filter(p => p.win.length).map(p => {
      const games = p.win.map(g => ({ ...g, defd: bySeason[g.season]?.[g.opp]?.[p.group ?? 'all']?.diff }));
      return { p, rows: splits(games, { opp: hasDef, gs: hasGs }) };
    });
    const labels = per[0].rows.map(r => [r.label, r.group]);
    const hi = Math.max(1, ...per.flatMap(x => x.rows.map(r => r.fp ?? 0)));
    let lastGroup = '';
    const body2 = labels.map(([label, group], i) => {
      const head = group !== lastGroup ? `<tr class="as-sgroup"><th colspan="${per.length + 1}">${group}</th></tr>` : '';
      lastGroup = group;
      return `${head}<tr><th>${label}</th>${per.map(({ p, rows }) => { const r = rows[i]; return `<td><div class="as-sbar"${tipAttr(esc, `${p.name} · ${label}: ${r.n ? `${f1(r.fp)} FP/G, ${f1(r.min)} min in ${r.n} games` : 'no games'}`)}><i style="width:${r.n ? ((r.fp / hi) * 100).toFixed(1) : 0}%;background:${p.color}"></i><span>${r.n ? f1(r.fp) : '–'} <small>${r.n}g</small></span></div></td>`; }).join('')}</tr>`;
    }).join('');
    return betaCard('Splits', `<div class="as-scroll"><table class="as-ptable as-stable"><thead><tr><th></th>${per.map(({ p }) => `<th style="color:${p.color}">${esc(p.short)}</th>`).join('')}</tr></thead><tbody>${body2}</tbody></table></div>${tipLine}
      <p class="cm-rule">FP per game in each situation (small number = games). <b>Rest</b> = days since his NBA team's last game (back-to-back = played the day before). <b>Opponent</b> = how many FP that defense allowed per game to his position group (G / F / C) over the whole season vs the league average: soft = 5%+ more, tough = 5%+ less (hindsight: the full season's numbers, like Defense vs Position). Small samples swing a lot.</p>`, { sub: winShort() });
  };

  // ---------- Team cards ----------
  const advNow = advs[season === 'career' ? cur.season : season];
  const teamGames = () => {
    const by = {};
    for (const [k, row] of Object.entries(advNow?.tg ?? {})) { const [d, t] = k.split('|'); (by[t] ??= []).push({ d, ...tgObj(row) }); }
    for (const l of Object.values(by)) l.sort((a, b) => (a.d < b.d ? -1 : 1));
    return by;
  };
  const teamStats = () => {
    const by = teamGames();
    const allowed = {}; // games each team allowed, keyed by date
    for (const [t, l] of Object.entries(by)) for (const g of l) (allowed[g.opp] ??= {})[g.d] = g;
    const out = {};
    for (const [t, l] of Object.entries(by)) {
      const tw = teamWin();
      const use = tw === 'season' ? l : DWIN[tw] ? l.filter(g => g.d >= dayAgo(DWIN[tw][1]) && g.d <= dayAgo(1)) : l.slice(-Number(tw));
      if (!use.length) continue; // no game in this window
      const opp = use.map(g => allowed[t]?.[g.d]).filter(Boolean);
      const sum = (list, f) => list.reduce((s, g) => s + f(g), 0);
      const n = use.length;
      const ps = sum(use, poss), pa = sum(opp, poss);
      out[t] = {
        n, fp: sum(use, g => g.fp) / n, fpa: opp.length ? sum(opp, g => g.fp) / opp.length : null, pace: (ps + pa) / 2 / n,
        fp100: ps ? (sum(use, g => g.fp) / ps) * 100 : null, fpa100: pa ? (sum(opp, g => g.fp) / pa) * 100 : null,
        pos: Object.fromEntries(['PG', 'SG', 'SF', 'PF', 'C'].map(k => [k, sum(use, g => g[k]) / n])),
        mix: (() => { const m = Object.fromEntries(MIX.map(([k]) => [k, 0])); for (const g of use) { const x = fpMix(g, scoringOf[season === 'career' ? cur.season : season]); for (const [k] of MIX) m[k] += x[k]; } for (const k in m) m[k] /= n; return m; })(),
      };
    }
    return out;
  };
  const teamPicker = () => `<div class="as-tchips">${O.teams.map((t, i) => `<span class="as-pchip" style="--c:${COLORS[i]}">${teamLogo(t) ? `<img src="${teamLogo(t)}" alt="">` : ''}<b>${esc(nbaTeamName(t))}</b><button type="button" data-trm="${t}" aria-label="Remove ${esc(t)}">×</button></span>`).join('')}
    ${O.teams.length < MAX ? `<select class="as-tadd" aria-label="Add an NBA team"><option value="">+ Add a team</option>${NBA_TEAM_CODES.filter(t => !O.teams.includes(t)).sort((a, b) => nbaTeamName(a).localeCompare(nbaTeamName(b))).map(t => `<option value="${t}">${esc(nbaTeamName(t))}</option>`).join('')}</select>` : ''}</div>`;
  const teamMapCard = T => {
    const codes = Object.keys(T).filter(t => T[t].n && T[t].fpa != null);
    if (!codes.length) return '';
    const W = widthOf(), H = 300, M = { l: 40, r: 12, t: 12, b: 32 };
    const xv = nice(Math.min(...codes.map(t => T[t].fp)), Math.max(...codes.map(t => T[t].fp))), yv = nice(Math.min(...codes.map(t => T[t].fpa)), Math.max(...codes.map(t => T[t].fpa)));
    const X = scale(xv.lo, xv.hi, M.l, W - M.r), Y = scale(yv.lo, yv.hi, M.t, H - M.b); // allowed: fewer = higher up
    const mx = mean(codes.map(t => T[t].fp)), my = mean(codes.map(t => T[t].fpa));
    const grid = yv.ticks.map(t => `<line class="as-grid" x1="${M.l}" x2="${W - M.r}" y1="${Y(t)}" y2="${Y(t)}"/><text class="as-ax" x="${M.l - 4}" y="${Y(t) + 3}" text-anchor="end">${t}</text>`).join('') + xv.ticks.map(t => `<text class="as-ax" x="${X(t)}" y="${H - 16}" text-anchor="middle">${t}</text>`).join('');
    const dots = codes.map(t => { const i = O.teams.indexOf(t); return `<g${tipAttr(esc, `${nbaTeamName(t)} (${T[t].n} games): scores ${f1(T[t].fp)} FP/G, allows ${f1(T[t].fpa)}, pace ${f1(T[t].pace)} possessions`)}><circle class="${i >= 0 ? 'as-dot as-big' : 'as-pool rost'}" cx="${X(T[t].fp)}" cy="${Y(T[t].fpa)}" r="${i >= 0 ? 7 : 4}"${i >= 0 ? ` fill="${COLORS[i]}"` : ''}/><text class="as-tlbl${i >= 0 ? ' on' : ''}" x="${X(T[t].fp) + 7}" y="${Y(T[t].fpa) + 3}">${t}</text></g>`; }).join('');
    return betaCard('Team map', `<svg class="as-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Fantasy points scored versus allowed">${grid}
      <line class="as-avg" x1="${X(mx)}" x2="${X(mx)}" y1="${M.t}" y2="${H - M.b}"/><line class="as-avg" x1="${M.l}" x2="${W - M.r}" y1="${Y(my)}" y2="${Y(my)}"/>
      <text class="as-q" x="${W - M.r - 4}" y="${M.t + 12}" text-anchor="end">Productive + stingy</text><text class="as-q" x="${W - M.r - 4}" y="${H - M.b - 6}" text-anchor="end">Shootouts</text><text class="as-q" x="${M.l + 4}" y="${H - M.b - 6}">Leaky, little scoring</text><text class="as-q" x="${M.l + 4}" y="${M.t + 12}">Grind-it-out</text>
      ${dots}<text class="as-ax as-axt" x="${W - M.r}" y="${H - 3}" text-anchor="end">FP scored per game →</text><text class="as-ax as-axt" transform="translate(10 ${M.t}) rotate(90)">FP allowed (fewer = higher) →</text></svg>${tipLine}
      <p class="cm-rule">Every NBA team's players' fantasy points per game (across) vs what its opponents' players scored against it (up = allows fewer), ${teamWords()}, league scoring. Dashed = league average.</p>`, { sub: '30 teams' });
  };
  const teamProfileCard = T => {
    const picked = O.teams.filter(t => T[t]);
    if (!picked.length) return betaCard('Team profile', '<p class="empty">No games for these teams yet.</p>');
    const codes = Object.keys(T).filter(t => T[t].n);
    const rank = (k, t, lo) => { const order = codes.filter(c => T[c][k] != null).sort((a, b) => (lo ? T[a][k] - T[b][k] : T[b][k] - T[a][k])); return order.indexOf(t) + 1; };
    const rows = [['fp', 'FP scored / game'], ['fpa', 'FP allowed / game', true], ['pace', 'Pace (possessions)'], ['fp100', 'FP per 100 possessions'], ['fpa100', 'FP allowed per 100', true]];
    const tbl = `<div class="as-scroll"><table class="as-ptable"><thead><tr><th></th>${picked.map(t => `<th style="color:${COLORS[O.teams.indexOf(t)]}">${t}</th>`).join('')}</tr></thead><tbody>${rows.map(([k, l, lo]) => {
      const hi = Math.max(...codes.map(c => T[c][k] ?? 0));
      return `<tr><th>${l}</th>${picked.map(t => `<td><div class="as-sbar"${tipAttr(esc, `${nbaTeamName(t)}: ${l} ${f1(T[t][k])} (${ord(rank(k, t, lo))} of ${codes.length}${lo ? ', 1st = fewest' : ''})`)}><i style="width:${(((T[t][k] ?? 0) / hi) * 100).toFixed(1)}%;background:${COLORS[O.teams.indexOf(t)]}"></i><span>${f1(T[t][k])} <small>${ord(rank(k, t, lo))}</small></span></div></td>`).join('')}</tr>`;
    }).join('')}</tbody></table></div>`;
    const stack = (t, parts, colors, title) => {
      const pos = parts.filter(([, v]) => v > 0.05), tot = pos.reduce((s, [, v]) => s + v, 0) || 1;
      return `<div class="as-mixrow"><div class="as-mixname" style="color:${COLORS[O.teams.indexOf(t)]}"><b>${t}</b></div><div class="as-mixbar">${pos.map(([k, v, l]) => `<i style="width:${(v / tot) * 100}%;background:${colors[k]}"${tipAttr(esc, `${nbaTeamName(t)} · ${title}: ${l} ${f1(v)} FP/G (${pc(v / tot)})`)}>${v / tot >= 0.12 ? Math.round((v / tot) * 100) : ''}</i>`).join('')}</div></div>`;
    };
    const POSC = { PG: COLORS[0], SG: '#2f8fd8', SF: '#d9a53f', PF: '#3a9d6a', C: '#c8553d' };
    return betaCard('Team profile', `${tbl}
      <h3 class="as-h3">FP by position (who produces)</h3>${picked.map(t => stack(t, Object.entries(T[t].pos).map(([k, v]) => [k, v, k]), POSC, 'by position')).join('')}
      <div class="as-legend">${Object.entries(POSC).map(([k, c]) => `<span><i style="background:${c}"></i>${k}</span>`).join('')}</div>
      <h3 class="as-h3">FP by category</h3>${picked.map(t => stack(t, MIX.map(([k, l]) => [k, T[t].mix[k], l]), MIX_COLORS, 'by category')).join('')}
      <div class="as-legend">${MIX.filter(([k]) => picked.some(t => T[t].mix[k] > 0.05)).map(([k, l]) => `<span><i style="background:${MIX_COLORS[k]}"></i>${l}</span>`).join('')}</div>${tipLine}
      <p class="cm-rule">Small number = league rank. Pace = possessions per game (FGA + 0.44 FTA + TO − OREB, both teams averaged). Positions = Sleeper's main position of each player.</p>`, { sub: teamShort() });
  };
  const TREE_M = [['fp', 'FP', 'fantasy points'], ['min', 'Minutes', 'minutes'], ['fga', 'Shots (FGA)', 'shots'], ['plays', 'Plays used', 'plays used']];
  const treeSvg = (items, W, H, color) => treemap(items, W, H).map(r => {
    const big = r.w > 58 && r.h > 30;
    return `<g${tipAttr(esc, r.tip)}><rect class="as-trect" x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${Math.max(0, r.w - 2).toFixed(1)}" height="${Math.max(0, r.h - 2).toFixed(1)}" fill="${color(r)}"/>${big ? `<text class="as-tname" x="${r.x + 5}" y="${r.y + 15}">${esc(r.label)}</text><text class="as-tval" x="${r.x + 5}" y="${r.y + 28}">${pc(r.share)}</text>` : ''}</g>`;
  }).join('');
  const usageTreeCard = () => {
    const t = O.teams.includes(O.treeTeam) ? O.treeTeam : O.teams[0];
    if (!t || !advNow) return '';
    const rows = Object.entries(advNow.pt).filter(([k]) => k.endsWith(`|${t}`)).map(([k, row]) => ({ pid: k.split('|')[0], ...ptObj(row) }));
    const val = r => (O.tree === 'plays' ? r.fga + 0.44 * r.fta + r.to : r[O.tree]);
    const total = rows.reduce((s, r) => s + val(r), 0) || 1;
    const items = rows.map(r => ({ v: val(r), share: val(r) / total, label: shortName(r.pid), pid: r.pid, gone: all?.[r.pid]?.team !== t,
      tip: `${nameOf(r.pid)}${all?.[r.pid]?.team !== t ? ` (now ${all?.[r.pid]?.team || 'no team'})` : ''}: ${pc(val(r) / total)} of the ${TREE_M.find(m => m[0] === O.tree)[2]} · ${r.gp} games, ${f1(r.min / r.gp)} min, ${f1(r.fp / r.gp)} FP/G${r.gs ? `, ${r.gs} starts` : ''}${ownerOf[r.pid] ? ` · ${teamName(ownerOf[r.pid], cur.season)}` : ' · free agent'}` }));
    const W = widthOf(), H = Math.round(Math.min(420, W * 0.75));
    const ranked = [...items].sort((a, b) => b.v - a.v);
    const color = r => { const i = ranked.indexOf(r); return r.gone ? '#b9bfcc' : ['#0b1d3d', '#10264f', '#173266', '#22427e', '#2f5596', '#4a6ea8', '#6f8dbd', '#94acd0'][Math.min(i, 7)]; };
    const top3 = ranked.slice(0, 3).reduce((s, r) => s + r.share, 0);
    return betaCard(`Usage tree: ${esc(nbaTeamName(t))}`, `${O.teams.length > 1 ? `<div class="dvp-seg as-seg">${O.teams.map(x => `<button type="button" class="ct-chip${x === t ? ' on' : ''}" data-o="treeTeam" data-v="${x}">${x}</button>`).join('')}</div>` : ''}${seg('tree', TREE_M, O.tree)}
      <svg class="as-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Team share by player">${treeSvg(items, W, H, color)}</svg>${tipLine}
      <p class="as-avgs">Top 3 players = <b>${pc(top3)}</b> of the team's ${TREE_M.find(m => m[0] === O.tree)[2]}; ${items.length} players used.</p>
      <p class="cm-rule">Box size = each player's share of the team's season total (${sLabel(season === "career" ? cur.season : season)}; the window doesn't apply). Grey = no longer on the team. <b>Plays used</b> = FGA + 0.44 FTA + turnovers (the plays usage rate counts). Tap a box for his numbers.</p>`, { sub: 'who gets the minutes, shots, FP' });
  };

  // Fantasy teams: locked points by player (who carried the team), and how top-heavy each team is.
  // LEAGUE TEAMS WINDOWS (owner, Dec 31 2026: "add the same windows to the league teams tab"): locked points are saved per
  // fantasy WEEK (no game dates), so here Last week / Last 2 weeks / Last month = the last 1 / 2 / 4 FINISHED fantasy weeks of
  // this season (DATA.playerWeeks). The Team leaders card under it uses the date windows (box scores), like the other tabs.
  const FWEEKS = { d7: 1, d14: 2, d30: 4 };
  const leagueWin = () => (DWIN[O.win] && dateWins ? O.win : 'season');
  const leagueWeeks = () => {
    const w = leagueWin();
    if (w === 'season') return null;
    const last = Math.max(0, ...(DATA.playerWeeks ?? []).filter(x => String(x.s) === String(cur.season)).map(x => x.w));
    return last ? [Math.max(1, last - FWEEKS[w] + 1), last] : null;
  };
  const leagueWords = () => { const r = leagueWeeks(); return r ? `${DWIN[leagueWin()][0].toLowerCase()}: ${r[0] === r[1] ? `week ${r[0]}` : `weeks ${r[0]}–${r[1]}`} (the last ${FWEEKS[leagueWin()] === 1 ? 'finished fantasy week' : `${FWEEKS[leagueWin()]} finished fantasy weeks`}; locks are saved per week)` : season === 'career' ? 'every season' : 'this season'; };
  const fantasyCards = () => {
    const lw8 = leagueWeeks();
    const pw = (DATA.playerWeeks ?? []).filter(x => (lw8 ? String(x.s) === String(cur.season) && x.w >= lw8[0] && x.w <= lw8[1] : season === 'career' || x.s === season));
    const teams = {};
    for (const x of pw) { const t = (teams[x.o] ??= { pts: 0, starts: 0, by: {} }); t.pts += x.p; t.starts++; const b = (t.by[x.pid] ??= { pts: 0, starts: 0 }); b.pts += x.p; b.starts++; }
    const me = teams[fteam] ? fteam : Object.keys(teams)[0];
    if (!me) return betaCard('Fantasy teams', '<p class="empty">No locked points yet this season.</p>');
    const owners = (DATA.seasons.at(-1).teams ?? []).map(t => t.owner ?? t.o ?? t).filter(o => typeof o === 'string');
    const ownerList = [...new Set([...owners, ...Object.keys(teams)])].filter(o => teams[o]);
    const pick = `<select class="as-fsel" aria-label="Fantasy team">${ownerList.map(o => `<option value="${o}"${o === me ? ' selected' : ''}>${esc(teamName(o, season === 'career' ? cur.season : season))}</option>`).join('')}</select>`;
    const t = teams[me];
    const key = O.ftree === 'starts' ? 'starts' : 'pts';
    const items = Object.entries(t.by).map(([pid, b]) => ({ v: b[key], share: b[key] / (key === 'pts' ? t.pts : t.starts), label: shortName(pid), pid, still: ownerOf[pid] === me,
      tip: `${nameOf(pid)}: ${f1(b.pts)} locked points in ${b.starts} starts (${f1(b.pts / b.starts)} per start) = ${pc(b.pts / t.pts)} of the team's locked points${ownerOf[pid] === me ? '' : ' · no longer on the roster'}` }));
    const ranked = [...items].sort((a, b) => b.v - a.v);
    const W = widthOf(), H = Math.round(Math.min(400, W * 0.7));
    const color = r => { const i = ranked.indexOf(r); return !r.still ? '#b9bfcc' : ['#7a560a', '#9a6d10', '#b88520', '#d9a53f', '#e4b964', '#ecc983', '#f2d8a3', '#f6e4bf'][Math.min(i, 7)]; };
    const rows = ownerList.map(o => { const x = teams[o]; const tops = Object.values(x.by).map(b => b.pts).sort((a, b) => b - a); return { o, pts: x.pts, starts: x.starts, n: Object.keys(x.by).length, top1: tops[0] / x.pts, top3: tops.slice(0, 3).reduce((s, v) => s + v, 0) / x.pts, per: x.pts / x.starts }; }).sort((a, b) => b.pts - a.pts);
    const tbl = `<div class="as-scroll"><table class="as-ptable as-ftable"><thead><tr><th>Team</th><th>Locked</th><th>Per start</th><th>Players</th><th>Top 3 share</th></tr></thead><tbody>${rows.map(r => `<tr class="${r.o === me ? 'cm-me' : ''}"><th>${esc(teamName(r.o, season === 'career' ? cur.season : season))}</th><td>${Math.round(r.pts).toLocaleString()}</td><td>${f1(r.per)}</td><td>${r.n}</td><td><div class="as-sbar"${tipAttr(esc, `Top player ${pc(r.top1)}, top 3 ${pc(r.top3)} of the locked points`)}><i style="width:${(r.top3 * 100).toFixed(1)}%;background:#d9a53f"></i><span>${pc(r.top3)}</span></div></td></tr>`).join('')}</tbody></table></div>`;
    return `${betaCard('Who carried the team', `<div class="as-row">${pick}${seg('ftree', [['pts', 'Locked points'], ['starts', 'Starts']], O.ftree)}</div>
      <svg class="as-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Locked points by player">${treeSvg(items, W, H, color)}</svg>${tipLine}
      <p class="cm-rule">Box = each player's share of the team's locked points (or starts), ${leagueWords()}, every game type. Grey = not on the roster today.</p>`, { sub: esc(teamName(me, season === 'career' ? cur.season : season)) })}
      ${betaCard('Star power vs depth', `${tbl}<p class="cm-rule"><b>Top 3 share</b> = how much of the team's locked points came from its 3 best players (high = star-driven, low = deep). Per start = locked points per starter-week. Covers ${leagueWords()}.</p>`, { sub: leagueWeeks() ? `all 8 teams · ${DWIN[leagueWin()][0].toLowerCase()}` : 'all 8 teams' })}`;
  };

  // ---------- Leaders (default view, owner Nov 15 2026) ----------
  // Season leaderboards from the same season table as the percentiles (the qualified pool: POOL_MIN+ minutes a game and 40% of
  // the most games), under that season's league scoring. Filters (owner, same day): Whole NBA / League teams (+ a picker: all 8
  // or one team) / Free agents, position group, top 10 or 25. A name opens him in the Players charts (added to the compare list);
  // your team's players are highlighted. HOT STREAKS = his last HOT_N games (current season only; box scores of this week and the
  // 2 before, weekcache.js boxWeek, loaded after the page draws) vs his season FP/G.
  const HOT_N = 5, HOT_MIN = 20; // last-5 FP/G of 20+ keeps deep bench out
  const RATE_MIN = 20; // minutes a game for the usage and true-shooting boards
  let HOT = null; // { pid: [FP of his recent games, oldest first] } once loaded; false = could not load
  const loadHot = async () => {
    if (season !== cur.season) return (HOT = false);
    try {
      const st = await get('/v1/state/nba', {});
      const wk = String(st?.season) === String(cur.season) && st.season_type === 'regular' ? Number(st.week) || 1 : null;
      if (!wk) return (HOT = false);
      const weeks = [wk - 2, wk - 1, wk].filter(w => w >= 1);
      const rows = (await Promise.all(weeks.map(w => boxWeek(cur.season, w).catch(() => [])))).flat();
      const by = {};
      for (const g of rows) {
        if (!/^\d+$/.test(g.player_id) || !g.stats || !(g.stats.gp || g.stats.sp)) continue;
        (by[g.player_id] ??= []).push([g.date, fantasy(g.stats, sc)]);
      }
      HOT = Object.fromEntries(Object.entries(by).map(([pid, l]) => [pid, l.sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(x => x[1])]));
    } catch { HOT = false; }
    return HOT;
  };
  const LB = [
    ['hot', `Hot streaks · last ${HOT_N} games`, null, f1, `ranked by how far above his season FP/G · ${HOT_MIN}+ FP/G`],
    ['fpg', 'Fantasy points per game', l => l.fp / l.gp, f1],
    ['fp', 'Total fantasy points', l => l.fp, v => Math.round(v).toLocaleString()],
    ['fp36', 'Fantasy points per 36 min', l => (l.min / l.gp >= 15 ? (l.fp / l.min) * 36 : null), f1, '15+ min a game'],
    // Minutes floor on the rate boards (owner, Nov 15 2026): a low-minute player could top usage / shooting.
    ['usg', 'Usage rate', l => (l.min / l.gp >= RATE_MIN ? l.usg : null), v => `${f1(v)}%`, `${RATE_MIN}+ min a game`],
    ['ts', 'True shooting', l => (l.min / l.gp >= RATE_MIN && l.fga / l.gp >= 8 ? l.ts : null), v => `${(v * 100).toFixed(1)}%`, `${RATE_MIN}+ min, 8+ shots a game`],
    ['min', 'Minutes per game', l => l.min / l.gp, f1],
    ['pts', 'Points per game', l => l.pts / l.gp, f1],
    ['reb', 'Rebounds per game', l => l.reb / l.gp, f1],
    ['ast', 'Assists per game', l => l.ast / l.gp, f1],
    ['stk', 'Steals + blocks per game', l => (l.stl + l.blk) / l.gp, f1],
    ['tpm', '3-pointers made per game', l => l.tpm / l.gp, f1],
    ['dd', 'Double-doubles', l => l.dd || null, v => String(Math.round(v))],
  ];
  const leagueOwners = (cur.teams ?? []).map(t => t.owner).filter(Boolean);
  // DATE WINDOWS (owner, Dec 31 2026: "views like over last week, over last 2 weeks, over last month"): Leaders tab only,
  // current season only. O.lwin = 'season' | '7' | '14' | '30' = the last N FINISHED days (yesterday back; today's games
  // may still be going). Built from box scores (breakdown.js rangeTable, same summing as the season table, usage included);
  // the same qualifying rule inside the window (POOL_MIN+ min a game, 40% of the most games anyone played in it).
  const LWIN = { 7: ['Last week', 7], 14: ['Last 2 weeks', 14], 30: ['Last month', 30] };
  if (!LWIN[O.lwin]) O.lwin = 'season';
  const WIN = {}; // key -> { lines, most, poolAll, from, to } | null (loading) | false (failed)
  const chiDate = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  // Leaders tab: its Window filter. NBA teams tab: a date window in its chips (Team leaders card follows it too).
  const winOn = () => {
    if (season !== cur.season) return null;
    if (O.view === 'leaders') return LWIN[O.lwin] ? O.lwin : null;
    if (O.view === 'teams' && DWIN[O.win]) return String(DWIN[O.win][1]); // NBA + League teams tabs
    return null;
  };
  const loadWin = async k => {
    if (WIN[k] !== undefined) return WIN[k];
    WIN[k] = null;
    try {
      const now = Date.now();
      const to = chiDate(now - 864e5), from = chiDate(now - LWIN[k][1] * 864e5);
      const t = await rangeTable(cur.season, from, to);
      const ls = Object.entries(t.players).map(([pid, row]) => ({ pid, l: lineFromTable(row, t.keys, sc) }));
      const m = Math.max(0, ...ls.map(x => x.l.gp));
      WIN[k] = { lines: ls, most: m, poolAll: ls.filter(x => x.l.gp >= Math.max(1, Math.round(m * 0.4)) && x.l.min / x.l.gp >= POOL_MIN), from, to };
    } catch { WIN[k] = false; }
    return WIN[k];
  };
  // The lines / pool the leader boards use right now: the window's once loaded, else the season's.
  const lw = () => { const k = winOn(); return (k && WIN[k]) || { lines, most, poolAll }; };
  const winText = () => { const k = winOn(); const w = k && WIN[k]; return w ? `${LWIN[k][0]} (${shortDay(w.from)} – ${shortDay(w.to)})` : null; };
  const shortDay = d => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const leadersPool = () => {
    const isFa = pid => !rostered.has(pid) && all?.[pid]?.team;
    const inLeague = pid => (O.lteam && O.lteam !== 'all' ? ownerOf[pid] === O.lteam : rostered.has(pid));
    return lw().poolAll.filter(x => (O.lpool === 'league' ? inLeague(x.pid) : O.lpool === 'fa' ? isFa(x.pid) : true) && (O.lpos === 'all' || groupOf(x.pid) === O.lpos));
  };
  // rows already in board order; rank = place (ties share when byValue).
  const lbRows = (rows, n, fmt, { extra = () => '', byValue = true, lgRank = null } = {}) => {
    const top = Math.max(...rows.slice(0, n).map(r => r.v)) || 1;
    const inTray = new Set(tray());
    let rk = 0;
    return `<ol>${rows.slice(0, n).map((r, i) => {
      if (!byValue || !i || r.v !== rows[i - 1].v) rk = i + 1;
      const o = ownerOf[r.pid];
      return `<li class="${o === ME ? 'mine' : ''}">
        <span class="as-lrk">${rk}</span>
        <img src="${playerPhoto(DATA, r.pid)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
        <span class="as-lwho"><button type="button" data-chart="${r.pid}" title="Chart him in Players">${esc(nameOf(r.pid))}${inTray.has(r.pid) ? ' <i class="as-lin">charted</i>' : ''}</button>
          <small>${esc([all?.[r.pid]?.team, all?.[r.pid]?.position].filter(Boolean).join(' · '))} · ${o ? esc(teamName(o, cur.season)) : '<b class="as-lfa">Free agent</b>'}</small>${extra(r)}</span>
        <span class="as-lv"><b>${esc(fmt(r.v))}</b><i style="width:${Math.max(4, (r.v / top) * 100).toFixed(1)}%"></i>${lgRank ? (k => (k ? `<small class="as-lgrk${k <= 10 ? ' top' : ''}" title="Where he ranks among all ${lw().poolAll.length} qualified NBA players">${ord(k)} in NBA</small>` : ''))(lgRank(r)) : ''}</span>
      </li>`;
    }).join('')}</ol>`;
  };
  // Hot streaks board body: ranked by how far his last 5 beat his season FP/G; the number shown = his last-5 FP/G.
  const hotRow = x => {
    const g = HOT?.[x.pid] ?? [];
    if (g.length < HOT_N) return null;
    const last = mean(g.slice(-HOT_N)), avg = x.l.fp / x.l.gp;
    return last >= HOT_MIN ? { pid: x.pid, v: last, gain: last - avg, avg } : null;
  };
  // withRank = team leaders: each row also says where his gain ranks among the qualified NBA pool.
  const hotBody = (pool, n, withRank = false) => {
    if (HOT === null) return '<p class="cm-rule">Reading the last few weeks of box scores…</p>';
    if (HOT === false) return `<p class="cm-rule">${season === cur.season ? 'Couldn’t read the recent box scores.' : 'Current season only.'}</p>`;
    const rows = pool.map(hotRow).filter(Boolean).sort((a, b) => b.gain - a.gain);
    if (!rows.length) return `<p class="cm-rule">Nobody with these filters has ${HOT_N} recent games at ${HOT_MIN}+ FP/G.</p>`;
    const seen = new Set();
    const lg = withRank ? [...poolAll, ...pool].filter(x => !seen.has(x.pid) && seen.add(x.pid)).map(hotRow).filter(Boolean).map(r => r.gain) : null;
    return lbRows(rows, n, f1, {
      byValue: false,
      extra: r => `<small class="as-lhotl">${r.gain >= 0 ? `<b class="as-lhot">+${f1(r.gain)}</b> over` : `<b class="as-lcold">${f1(-r.gain)}</b> under`} his ${f1(r.avg)} season FP/G</small>`,
      lgRank: lg ? r => 1 + lg.filter(g => g > r.gain).length : null,
    });
  };
  // League rank of a value on a board: 1 + qualified NBA players (poolAll) with a better value (a looser team pool player
  // who isn't in poolAll still gets his place among them).
  // The team's own players count too, so two teammates never share a place because one is under the league minimum.
  const lgRankOf = (f, teamPool) => {
    const seen = new Set();
    const vals = [...lw().poolAll, ...teamPool].filter(x => !seen.has(x.pid) && seen.add(x.pid)).map(x => f(x.l)).filter(v => v != null && Number.isFinite(v) && v > 0);
    return r => 1 + vals.filter(v => v > r.v).length;
  };
  // TEAM LEADERS (owner, Nov 15 2026: "show leaders for each team on the league teams and NBA teams"): the same boards, top 3 each,
  // for one team: its players with TEAM_GP_SHARE of the most games (looser than the league pool, so a team's regulars all count).
  // NBA team = players Sleeper lists on it now; league team = its current roster (taxi included). Hot streaks too (current season).
  const TEAM_GP_SHARE = 0.25;
  const TEAM_TOP = 5; // owner, Nov 15 2026: top 5 on every team board, each with his league rank ("12th in NBA")
  const teamLeadersCard = (title, sub, inTeam, top = '') => {
    const { lines: wl, most: wm, poolAll: wp } = lw();
    const pool = wl.filter(x => inTeam(x.pid) && x.l.gp >= Math.max(1, Math.round(wm * TEAM_GP_SHARE)) && x.l.min > 0);
    if (!pool.length) return betaCard(title, `${top}<p class="empty">No games for this team yet.</p>`, { sub, cls: 'as-leaders as-tleaders' });
    const boards = LB.map(([k, t, f, fmt, req]) => {
      const head = `<h3>${esc(t.replace(/ · last \d+ games/, ''))}${k === 'hot' ? ` <small>last ${HOT_N} games</small>` : req && k !== 'hot' ? ` <small>${esc(req)}</small>` : ''}</h3>`;
      if (k === 'hot') return season === cur.season && !winOn() ? `<section class="as-lb as-lhotb" data-team>${head}${hotBody(pool, TEAM_TOP, true)}</section>` : '';
      const rows = pool.map(x => ({ pid: x.pid, v: f(x.l) })).filter(r => r.v != null && Number.isFinite(r.v) && r.v > 0).sort((a, b) => b.v - a.v);
      return rows.length ? `<section class="as-lb">${head}${lbRows(rows, TEAM_TOP, fmt, { lgRank: lgRankOf(f, pool) })}</section>` : '';
    }).filter(Boolean);
    return betaCard(title, `${top}<div class="as-lgrid as-tgrid">${boards.join('')}</div>
      <p class="cm-rule">${winText() ?? `${sLabel(poolSeason)} season`}, league scoring · ${pool.length} players with ${Math.round(TEAM_GP_SHARE * 100)}%+ of the most games played. “Nth in NBA” = his place among all ${wp.length} qualified NBA players (${POOL_MIN}+ min a game, 40% of the most games). Tap a name to chart him.</p>`, { sub, cls: 'as-leaders as-tleaders' });
  };
  const nbaLeadersTeam = () => (O.teams.includes(O.treeTeam) ? O.treeTeam : O.teams[0]);
  const nbaTeamLeaders = () => {
    const t = nbaLeadersTeam();
    const sw = O.teams.length > 1 ? `<div class="dvp-seg as-seg">${O.teams.map(x => `<button type="button" class="ct-chip${x === t ? ' on' : ''}" data-o="treeTeam" data-v="${x}">${x}</button>`).join('')}</div>` : '';
    return teamLeadersCard(`Team leaders: ${esc(nbaTeamName(t))}`, 'top 5 on each board + league rank · players on the roster now', pid => all?.[pid]?.team === t, sw);
  };
  const leagueTeamLeaders = () => {
    const o = leagueOwners.includes(fteam) ? fteam : ME;
    return teamLeadersCard(`Team leaders: ${esc(teamName(o, cur.season))}`, 'top 5 on each board + league rank · current roster (pick the team above)', pid => ownerOf[pid] === o);
  };
  // Team leaders on the Leaders tab (owner, Nov 15 2026): one picker for any league team or NBA team (O.ltl = 'L:<owner>' |
  // 'N:<code>', default your team).
  const leadersTabTeam = () => {
    const [kind, id] = String(O.ltl ?? '').split(':');
    const k = kind === 'N' && NBA_TEAM_CODES.includes(id) ? 'N' : kind === 'L' && leagueOwners.includes(id) ? 'L' : 'L';
    const team = k === 'N' ? id : leagueOwners.includes(id) ? id : ME;
    const val = `${k}:${team}`;
    const sel = `<label class="as-lteam"><span>Team</span><select data-ltl aria-label="Team for team leaders">
      <optgroup label="League teams">${leagueOwners.map(o => `<option value="L:${esc(o)}"${val === `L:${o}` ? ' selected' : ''}>${esc(teamName(o, cur.season))}</option>`).join('')}</optgroup>
      <optgroup label="NBA teams">${[...NBA_TEAM_CODES].sort((a, b) => nbaTeamName(a).localeCompare(nbaTeamName(b))).map(c => `<option value="N:${c}"${val === `N:${c}` ? ' selected' : ''}>${esc(nbaTeamName(c))}</option>`).join('')}</optgroup></select></label>`;
    return k === 'N'
      ? teamLeadersCard(`Team leaders: ${esc(nbaTeamName(team))}`, 'top 5 on each board + league rank · players on the roster now', pid => all?.[pid]?.team === team, `<div class="as-row">${sel}</div>`)
      : teamLeadersCard(`Team leaders: ${esc(teamName(team, cur.season))}`, 'top 5 on each board + league rank · current roster', pid => ownerOf[pid] === team, `<div class="as-row">${sel}</div>`);
  };
  // LEADERS WALL (owner, Dec 4 2026, "A"): every board is a tile = No. 1 big (photo + value), 2-5 small; "Top 25" opens that
  // board full width (O.lopen, one at a time). Filters live in one dropdown bar (.asx-fbar).
  const ranksOf = (rows, byValue = true) => { let rk = 0; return rows.map((r, i) => (rk = !byValue || !i || r.v !== rows[i - 1].v ? i + 1 : rk)); };
  const metaOf = pid => { const o = ownerOf[pid]; return `${esc([all?.[pid]?.team, all?.[pid]?.position].filter(Boolean).join(' · '))} · ${o ? esc(teamName(o, cur.season)) : '<b class="as-lfa">Free agent</b>'}`; };
  const tile = (k, title, req, rows, fmt, opt = {}) => {
    if (!rows.length) return '';
    const head = `<header class="asx-th"><h3>${esc(title)}</h3>${req ? `<small>${esc(req)}</small>` : ''}</header>`;
    if (O.lopen === k) return `<section class="asx-tile open">${head}<div class="as-lb">${lbRows(rows, 25, fmt, opt)}</div><button type="button" class="asx-more" data-lopen="">Show the top 5 again</button></section>`;
    const rk = ranksOf(rows, opt.byValue !== false);
    const r1 = rows[0];
    const lg = opt.lgRank ? opt.lgRank(r1) : null;
    const lead = `<button type="button" class="asx-lead${ownerOf[r1.pid] === ME ? ' mine' : ''}" data-chart="${r1.pid}" title="Chart him in Players">
      <span class="asx-lph"><img src="${playerPhoto(DATA, r1.pid)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><i>${rk[0]}</i></span>
      <span class="asx-lwho"><b>${esc(nameOf(r1.pid))}</b><small>${metaOf(r1.pid)}</small>${opt.extra ? opt.extra(r1) : ''}${lg ? `<small class="as-lgrk${lg <= 10 ? ' top' : ''}">${ord(lg)} in NBA</small>` : ''}</span>
      <span class="asx-lval">${esc(fmt(r1.v))}</span></button>`;
    const rest = rows.slice(1, 5).map((r, i) => `<li class="${ownerOf[r.pid] === ME ? 'mine' : ''}"><span class="asx-rk">${rk[i + 1]}</span><button type="button" data-chart="${r.pid}">${esc(shortName(r.pid))}</button><small>${opt.restNote ? opt.restNote(r) : esc(all?.[r.pid]?.team ?? '')}</small><b>${esc(fmt(r.v))}</b></li>`).join('');
    return `<section class="asx-tile">${head}${lead}${rest ? `<ol class="asx-rest">${rest}</ol>` : ''}${rows.length > 5 ? `<button type="button" class="asx-more" data-lopen="${k}">Top ${Math.min(25, rows.length)}</button>` : ''}</section>`;
  };
  const fdd = (label, val, inner) => `<details class="asx-fdd"><summary><span>${esc(label)}</span><b>${esc(val)}</b><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg></summary><div class="asx-fpanel">${inner}</div></details>`;
  const leadersWall = () => {
    const pool = leadersPool();
    const filtered = O.lpool !== 'nba' || O.lpos !== 'all';
    const wk = winOn();
    const wState = wk ? WIN[wk] : undefined;
    const tiles = wk && !wState ? [] : LB.map(([k, title, f, fmt, req]) => {
      if (k === 'hot') {
        if (season !== cur.season || wk) return ''; // hot streaks = last 5 games vs the season: not a window board
        if (HOT === null || HOT === false) return `<section class="asx-tile as-lhotb"><header class="asx-th"><h3>${esc(title)}</h3></header><p class="cm-rule">${HOT === null ? 'Reading the last few weeks of box scores…' : 'Couldn’t read the recent box scores.'}</p></section>`;
        const rows = pool.map(hotRow).filter(Boolean).sort((a, b) => b.gain - a.gain);
        const seen = new Set();
        const lg = filtered ? [...poolAll, ...pool].filter(x => !seen.has(x.pid) && seen.add(x.pid)).map(hotRow).filter(Boolean).map(r => r.gain) : null;
        return `<div class="as-lhotb asx-hotw">${tile(k, title, req, rows, f1, {
          byValue: false,
          extra: r => `<small class="as-lhotl">${r.gain >= 0 ? `<b class="as-lhot">+${f1(r.gain)}</b> over` : `<b class="as-lcold">${f1(-r.gain)}</b> under`} his ${f1(r.avg)} season FP/G</small>`,
          restNote: r => `<span class="${r.gain >= 0 ? 'as-lhot' : 'as-lcold'}" title="vs his ${f1(r.avg)} season FP/G">${r.gain >= 0 ? '+' : '−'}${f1(Math.abs(r.gain))}</span>`,
          lgRank: lg ? r => 1 + lg.filter(g => g > r.gain).length : null,
        })}</div>`;
      }
      const rows = pool.map(x => ({ pid: x.pid, v: f(x.l) })).filter(r => r.v != null && Number.isFinite(r.v)).sort((a, b) => b.v - a.v);
      return tile(k, title, req, rows, fmt, filtered ? { lgRank: lgRankOf(f, pool) } : {});
    }).filter(Boolean);
    const poolL = { nba: 'Whole NBA', league: 'League teams', fa: 'Free agents' }[O.lpool];
    const posL = { all: 'All', G: 'Guards', F: 'Forwards', C: 'Centers' }[O.lpos];
    const teamSel = O.lpool === 'league' ? `<label class="as-lteam"><span>League team</span><select data-lteam aria-label="League team"><option value="all"${!O.lteam || O.lteam === 'all' ? ' selected' : ''}>All league teams</option>${leagueOwners.map(o => `<option value="${esc(o)}"${O.lteam === o ? ' selected' : ''}>${esc(teamName(o, cur.season))}</option>`).join('')}</select></label>` : '';
    const scope = O.lpool === 'league' ? (O.lteam && O.lteam !== 'all' ? ` on ${esc(teamName(O.lteam, cur.season))}` : ' on league rosters') : O.lpool === 'fa' ? ' on no league roster' : '';
    const bar = `<div class="asx-fbar">
      ${fdd('Players', O.lpool === 'league' && O.lteam && O.lteam !== 'all' ? teamName(O.lteam, cur.season) : poolL, `${seg('lpool', [['nba', 'Whole NBA'], ['league', 'League teams'], ['fa', 'Free agents']], O.lpool)}${teamSel}`)}
      ${fdd('Position', posL, seg('lpos', [['all', 'All'], ['G', 'Guards'], ['F', 'Forwards'], ['C', 'Centers']], O.lpos))}
      ${season === cur.season ? fdd('Window', wk ? LWIN[wk][0] : 'Season', seg('lwin', [['season', 'Season'], ...Object.entries(LWIN).map(([v, [label]]) => [v, label])], O.lwin)) : ''}
      <p class="asx-fnote">${wk && !wState ? '' : `<b>${pool.length}</b> qualified${scope} · `}<span class="as-lkey">gold</span> = ${esc(teamName(ME, cur.season))}</p></div>`;
    const wallHtml = wk && !wState
      ? `<p class="cm-rule">${wState === false ? 'Couldn’t read the box scores for that window. Try again in a minute.' : `Adding up the box scores for ${esc(LWIN[wk][0].toLowerCase())}…`}</p>`
      : tiles.length ? `<div class="asx-wall">${tiles.join('')}</div>` : '<p class="empty">Nobody qualifies with these filters yet.</p>';
    const what = wk && wState ? `${winText()}: averages over the last ${LWIN[wk][1]} finished days (today's games not included yet)` : `${sLabel(poolSeason)} season averages${season === 'career' ? ' (Career shows this season’s leaders)' : ''}`;
    return `${bar}${wallHtml}
      <p class="cm-rule asx-fine">${what}, league scoring · qualified = ${POOL_MIN}+ min a game and 40% of the most games played${wk ? ' in that window' : ''}. Tap a name to chart him in Players; “Top 25” opens the whole board.</p>`;
  };
  const leadersCard = () => {
    const pool = leadersPool();
    const n = O.ltop === 25 ? 25 : 10;
    // League teams / Free agents / one position (owner, Nov 15 2026): each row also says where he ranks league-wide ("Nth in NBA").
    const filtered = O.lpool !== 'nba' || O.lpos !== 'all';
    const board = ([k, title, f, fmt, req]) => {
      const head = `<h3>${esc(title)}${req ? ` <small>${esc(req)}</small>` : ''}</h3>`;
      if (k === 'hot') return season === cur.season ? `<section class="as-lb as-lhotb">${head}${hotBody(pool, n, filtered)}</section>` : '';
      const rows = pool.map(x => ({ pid: x.pid, v: f(x.l) })).filter(r => r.v != null && Number.isFinite(r.v)).sort((a, b) => b.v - a.v);
      return rows.length ? `<section class="as-lb">${head}${lbRows(rows, n, fmt, filtered ? { lgRank: lgRankOf(f, pool) } : {})}</section>` : '';
    };
    const boards = LB.map(board).filter(Boolean);
    const teamSel = O.lpool === 'league' ? `<label class="as-lteam"><span>League team</span><select data-lteam aria-label="League team"><option value="all"${!O.lteam || O.lteam === 'all' ? ' selected' : ''}>All league teams</option>${leagueOwners.map(o => `<option value="${esc(o)}"${O.lteam === o ? ' selected' : ''}>${esc(teamName(o, cur.season))}</option>`).join('')}</select></label>` : '';
    const scope = O.lpool === 'league' ? (O.lteam && O.lteam !== 'all' ? ` on ${esc(teamName(O.lteam, cur.season))}` : ' on league rosters') : O.lpool === 'fa' ? ' on no league roster' : '';
    return betaCard('Leaders', `
      <div class="as-row">${seg('lpool', [['nba', 'Whole NBA'], ['league', 'League teams'], ['fa', 'Free agents']], O.lpool)}${teamSel}</div>
      <div class="as-row">${seg('lpos', [['all', 'All'], ['G', 'Guards'], ['F', 'Forwards'], ['C', 'Centers']], O.lpos)}${seg('ltop', [[10, 'Top 10'], [25, 'Top 25']], n)}</div>
      <p class="cm-rule">${sLabel(poolSeason)} season averages${season === 'career' ? ' (Career shows this season’s leaders)' : ''}, league scoring · ${pool.length} qualified players (${POOL_MIN}+ min a game and 40% of the most games played)${scope}. <span class="as-lkey">Gold rows</span> = ${esc(teamName(ME, cur.season))}. Tap a name to chart him.</p>
      ${boards.length ? `<div class="as-lgrid">${boards.join('')}</div>` : '<p class="empty">Nobody qualifies with these filters yet.</p>'}`, { sub: 'season leaderboards', cls: 'as-leaders' });
  };

  // ---------- Player workspace (owner, Dec 4 2026, "B") ----------
  // Picked players as colored cards (FP/G, usage, TS%, minutes for the window) + an add card; then ONE chart at a time from a
  // switcher (O.chart), window chips above it.
  const CHARTS = [['trend', 'Trend', trendCard], ['profile', 'Profile', profileCard], ['scatter', 'Scatter', scatterCard], ['cons', 'Consistency', consistencyCard], ['mix', 'Mix', mixCard], ['role', 'Role', roleCard], ['splits', 'Splits', splitCard]];
  const rankIn = (key, v) => { if (v == null || !Number.isFinite(v)) return null; const f = STATS.find(s => s[0] === key)[2]; return 1 + poolAll.filter(x => { const w = f(x.l); return w != null && Number.isFinite(w) && w > v; }).length; };
  const addCard = (cls = '') => (P.length < MAX ? `<div class="asx-pcard asx-add ${cls}"><b>+ Add player</b><div class="as-search"><input type="search" placeholder="Search a name" aria-label="Add a player" autocomplete="off"><div class="as-results"></div></div></div>` : '');
  const playerCards = () => {
    const winL = winShort();
    const cards = P.map(p => {
      const l = p.line, g = l.gp;
      const num = (v, lab) => `<span><b>${v}</b><small>${lab}</small></span>`;
      return `<div class="asx-pcard" style="--c:${p.color}">
        <div class="asx-pc-top"><img src="${playerPhoto(DATA, p.pid)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
          <div class="asx-pc-who"><b>${esc(p.name)}</b><small>${metaOf(p.pid)}</small></div>
          <button type="button" class="asx-pc-x" data-rm="${p.pid}" aria-label="Remove ${esc(p.name)}">×</button></div>
        <div class="asx-pc-nums">${num(g ? f1(l.fp / g) : '–', 'FP/G')}${num(l.usg != null && g ? `${f1(l.usg)}%` : '–', 'Usage')}${num(g && l.ts != null ? pc(l.ts) : '–', 'TS%')}${num(g ? f1(l.min / g) : '–', 'Min')}</div>
        <div class="asx-pc-foot"><small>${g} games · ${winL}</small><a href="${mygmBase()}?tab=rosters&list=league&p=${p.pid}${ownerOf[p.pid] ? '' : '&fa=1'}&back=${encodeURIComponent(link({ view: 'players' }))}&backl=${encodeURIComponent('Advanced Stats')}">Rosters card</a><button type="button" class="asx-pc-rep" data-report="${p.pid}">Scouting report</button></div>
      </div>`;
    }).join('');
    return `<div class="asx-pcards">${cards}${addCard()}</div>${note ? `<p class="as-note">${esc(note)}</p>` : ''}`;
  };
  const workspace = () => {
    if (!P.length) return `<div class="asx-pcards">${addCard('solo')}</div><p class="empty asx-empty">Pick up to ${MAX} players to chart: search above, tap a name on Leaders, or use + Compare on Rosters (same list).</p>`;
    const ch = CHARTS.find(c => c[0] === O.chart) ?? CHARTS[0];
    return `${playerCards()}
      <div class="asx-tools"><div class="asx-ctabs" role="tablist">${CHARTS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${k === ch[0]}" class="${k === ch[0] ? 'on' : ''}" data-o="chart" data-v="${k}">${l}</button>`).join('')}</div>
      ${ch[0] === 'role' ? '<span class="asx-wnote">Role always uses the whole season</span>' : seg('win', dateWins ? PWINS : WINS, O.win)}</div>
      <div class="asx-chart">${ch[2]() || '<p class="empty">Nothing to chart for these players in this window.</p>'}</div>
      <details class="asx-how"><summary>How Advanced Stats works</summary><p class="cm-rule">Everything comes from Sleeper's per-game box scores (the same games as Rosters; All-Star Game left out), scored with each season's league scoring. Team totals per game (for usage, shares, rest days, pace and opponent strength) are saved nightly in data/adv-stats.json; this week's games are added live. Windows: Season = every game of the season picked; Last N = his last N games played; Last week / 2 weeks / month = his games in the last 7 / 14 / 30 finished days (today's games not yet; current season and Career). Percentiles and the scatter pool always use season averages (${POOL_MIN}+ minutes a game). The player list is the same as Rosters' Compare (up to ${MAX}).</p></details>`;
  };

  // ---------- Scouting report (owner, Dec 4 2026, "C") ----------
  // One player, top to bottom: hero with 6 numbers + league ranks, then short sections, each a one-line takeaway written from his
  // numbers over his chart. Always his whole season (career: every league season). Player = O.rp if picked, else the first.
  const takeaway = (t, txt) => `<p class="asx-take"><b>${esc(t)}</b><span>${txt}</span></p>`;
  const report = () => {
    const withG = P.filter(x => x.games.length);
    if (!P.length) return `<div class="asx-pcards">${addCard('solo')}</div><p class="empty asx-empty">Pick a player for his scouting report: search above, or tap a name on Leaders.</p>`;
    const base = withG.find(x => x.pid === O.rp) ?? withG[0];
    if (!base) return `<p class="empty">No games yet for ${esc(P.map(p => p.name).join(', '))}.</p>`;
    const games = base.games;
    const p = { ...base, color: COLORS[0], win: games, line: windowLine(games) };
    const l = p.line, g = l.gp || 1;
    const fpg = l.fp / g, last = games.slice(-5), l5 = last.length ? mean(last.map(x => x.line.fp)) : null;
    const grp = p.group;
    const posPct = grp ? pctRank(sortedVals('fpg', grp, 'pos'), fpg) : null;
    const rk = (k, v) => { const r = rankIn(k, v); return r ? `${ord(r)} in NBA` : 'not ranked'; };
    const stat = (v, lab, sub, cls = '') => `<div class="asx-rstat ${cls}"><b>${v}</b><span>${lab}</span><small>${sub}</small></div>`;
    const diff = l5 != null ? l5 - fpg : null;
    const GW = { G: 'guards', F: 'forwards', C: 'centers' };
    const hero = `<div class="asx-rhero">
      <div class="asx-rid"><img src="${playerPhoto(DATA, p.pid)}" alt="" onerror="this.style.visibility='hidden'"><div><p class="asx-rk2">Scouting report · ${season === 'career' ? 'career' : sLabel(season)}</p><h2>${esc(p.name)}</h2><p class="asx-rmeta">${metaOf(p.pid)} · ${l.gp} games</p></div></div>
      <div class="asx-rstats">
        ${stat(f1(fpg), 'FP/G', rk('fpg', fpg))}
        ${stat(l.usg != null ? `${f1(l.usg)}%` : '–', 'Usage', l.usg != null ? rk('usg', l.usg) : 'no team totals')}
        ${stat(l.ts != null ? pc(l.ts) : '–', 'True shooting', rk('ts', l.ts))}
        ${stat(f1(l.min / g), 'Minutes', rk('min', l.min / g))}
        ${stat(l5 != null ? f1(l5) : '–', 'Last 5 FP/G', diff == null ? '' : `${diff >= 0 ? '+' : '−'}${f1(Math.abs(diff))} vs season`, diff == null ? '' : diff >= 2 ? 'up' : diff <= -2 ? 'down' : '')}
        ${stat(posPct != null ? ord(Math.min(99, Math.round(posPct * 100))) : '–', 'Percentile', grp ? `FP/G among ${GW[grp]}` : 'no position')}
      </div>
      ${withG.length > 1 ? `<div class="asx-rpick">${withG.map(x => `<button type="button" class="${x.pid === p.pid ? 'on' : ''}" data-o="rp" data-v="${x.pid}"><img src="${playerPhoto(DATA, x.pid)}" alt="" loading="lazy">${esc(x.short)}</button>`).join('')}</div>` : ''}
    </div>`;
    // Takeaways, written from his numbers.
    const form = diff == null ? 'Not enough games yet.' : Math.abs(diff) < 2 ? `Steady: ${f1(l5)} FP/G over his last 5, right at his ${f1(fpg)} average.` : diff > 0 ? `Heating up: ${f1(l5)} FP/G over his last 5, <b>${f1(diff)} above</b> his ${f1(fpg)} average.` : `Cooling off: ${f1(l5)} FP/G over his last 5, <b>${f1(-diff)} below</b> his ${f1(fpg)} average.`;
    const pcs = STATS.map(([k, lab, f]) => [lab, pctOf(k, f(l), grp)]).filter(x => x[1] != null).sort((a, b) => b[1] - a[1]);
    const poolW = O.pool === 'nba' ? 'the whole NBA' : O.pool === 'rost' ? 'rostered players' : grp ? GW[grp] : 'the pool';
    const prof = pcs.length ? `Best vs ${poolW}: ${pcs.slice(0, 2).map(([lab, v]) => `<b>${lab}</b> (${ord(Math.max(1, Math.min(99, Math.round(v * 100))))})`).join(', ')}. Weakest: ${pcs.slice(-1).map(([lab, v]) => `<b>${lab}</b> (${ord(Math.max(1, Math.min(99, Math.round(v * 100))))})`).join('')}.` : 'No percentiles yet.';
    const wk = roleWeeks(games);
    const roleT = (() => {
      if (wk.length < 4) return `${wk.length} week${wk.length === 1 ? '' : 's'} of games so far: too early to call a role change.`;
      const a = wk.slice(-3), b = wk.slice(0, -3);
      const du = mean(a.map(w => w.usg).filter(x => x != null)) - mean(b.map(w => w.usg).filter(x => x != null));
      const dm = mean(a.map(w => w.min)) - mean(b.map(w => w.min));
      const parts = [];
      if (Number.isFinite(du) && Math.abs(du) >= 2) parts.push(`usage <b>${du > 0 ? 'up' : 'down'} ${f1(Math.abs(du))} points</b>`);
      if (Number.isFinite(dm) && Math.abs(dm) >= 3) parts.push(`minutes <b>${dm > 0 ? 'up' : 'down'} ${f1(Math.abs(dm))}</b> a game`);
      if (!parts.length) return 'Same role as earlier: usage and minutes within a small band over the last 3 weeks.';
      const up = [du, dm].filter(Number.isFinite).every(x => x >= 0), down = [du, dm].filter(Number.isFinite).every(x => x <= 0);
      return `${up ? 'Bigger role' : down ? 'Smaller role' : 'Role shifting'}: ${parts.join(' and ')} in the last 3 weeks vs the weeks before.`;
    })();
    const c = consistency(games.map(x => x.line.fp));
    const consT = c.n < 3 ? 'Too few games yet.' : `${c.cv != null && c.cv < 0.25 ? 'Steady' : c.cv != null && c.cv > 0.4 ? 'Boom or bust' : 'Normal swings'}: floor ${f1(c.floor)}, ceiling ${f1(c.ceil)}; a boom in ${pc(c.boom)} of games, a bust in ${pc(c.bust)}.`;
    const bySeason = {}; for (const s of seasons) bySeason[s] = advs[s] ? defenseDiffs(advs[s]) : null;
    const sp = splits(games.map(x => ({ ...x, defd: bySeason[x.season]?.[x.opp]?.[grp ?? 'all']?.diff })), { opp: Object.values(bySeason).some(Boolean) });
    const spT = (() => {
      let best = null;
      for (const grpN of [...new Set(sp.map(r => r.group))]) {
        const rows = sp.filter(r => r.group === grpN && r.n >= 3);
        if (rows.length < 2) continue;
        const hi = rows.reduce((a, b) => (b.fp > a.fp ? b : a)), lo = rows.reduce((a, b) => (b.fp < a.fp ? b : a));
        if (!best || hi.fp - lo.fp > best.d) best = { d: hi.fp - lo.fp, hi, lo, grpN };
      }
      if (!best || best.d < 2) return 'No split stands out: about the same in every situation (3+ games each).';
      const PH = { 'Back-to-back': 'on back-to-backs', '1 day off': 'with 1 day off', '2+ days off': 'with 2+ days off', Home: 'at home', Away: 'on the road', Started: 'as a starter', 'Off the bench': 'off the bench', 'Soft defense (+5%)': 'vs soft defenses', 'Average (±5%)': 'vs average defenses', 'Tough defense (−5%)': 'vs tough defenses' };
      const ph = r => PH[r.label] ?? r.label.toLowerCase();
      return `Better ${ph(best.hi)}: <b>${f1(best.hi.fp)}</b> FP/G (${best.hi.n} games) vs ${f1(best.lo.fp)} ${ph(best.lo)} (${best.lo.n}).`;
    })();
    const sum = Object.fromEntries(MIX.map(([k]) => [k, 0]));
    for (const x of games) { const m = fpMix(x.line, scoringOf[x.season]); for (const [k] of MIX) sum[k] += m[k]; }
    const posTot = MIX.reduce((s, [k]) => s + Math.max(0, sum[k]), 0) || 1;
    const top2 = MIX.filter(([k]) => sum[k] > 0).sort((a, b) => sum[b[0]] - sum[a[0]]).slice(0, 2);
    const mixT = top2.length ? `<b>${pc(sum[top2[0][0]] / posTot)}</b> of his positive points come from ${top2[0][1].toLowerCase()}${top2[1] ? `, ${pc(sum[top2[1][0]] / posTot)} from ${top2[1][1].toLowerCase()}` : ''}.` : '';
    // Charts drawn for this one player (the chart functions read P).
    const keep = P, keepRole = O.role;
    P = [p]; O.role = p.pid;
    const sec = (t, txt, html) => (html ? `<section class="asx-rsec">${takeaway(t, txt)}${html}</section>` : '');
    const out = `${hero}
      ${sec('Form', form, trendCard())}
      ${sec('Profile', prof, profileCard())}
      ${sec('Role', roleT, roleCard())}
      ${sec('Consistency', consT, consistencyCard())}
      ${sec('Splits', spT, splitCard())}
      ${sec('Points mix', mixT, mixCard())}`;
    P = keep; O.role = keepRole;
    return `${out}${P.length < MAX ? `<div class="asx-pcards asx-radd">${addCard('solo')}</div>` : ''}`;
  };

  // Navy page header (owner, Dec 4 2026, like Rosters / Standings): title per tab, numbers, season chips, tabs along the bottom.
  const header = () => {
    const tab = O.view === 'teams' ? (O.kind === 'fantasy' ? 'league' : 'nba') : O.view;
    const TABS = [['leaders', 'Leaders'], ['players', 'Players'], ['report', 'Scouting report'], ['nba', 'NBA teams'], ['league', 'League teams']];
    const TITLE = { leaders: 'League leaders', players: 'Player workspace', report: 'Scouting report', nba: 'NBA teams', league: 'League teams' };
    const nums = tab === 'leaders' ? [[lw().poolAll.length, 'qualified'], [lw().most, 'most games']] : tab === 'players' || tab === 'report' ? [[`${P.length}/${MAX}`, 'players']] : tab === 'nba' ? [[`${O.teams.length}/${MAX}`, 'teams']] : [[leagueOwners.length, 'teams']];
    return `<header class="asx-head">
      ${params.get('back') ? `<a class="asx-back" href="${esc(params.get('back'))}">← Back to ${esc(params.get('backl') || 'the last page')}</a>` : ''}
      <div class="asx-top"><div><p class="asx-k">Advanced Stats · ${season === 'career' ? 'Career' : sLabel(season)}</p><h1 class="asx-title">${TITLE[tab]}</h1></div>
        <div class="asx-nums">${nums.map(([v, k]) => `<span><b>${v}</b><small>${k}</small></span>`).join('')}</div></div>
      <div class="asx-seasons">${[...seasonsAll.map(s => [s, sLabel(s)]), ['career', 'Career']].map(([s, l]) => `<a class="${season === s ? 'on' : ''}" href="${link({ season: s === cur.season ? '' : s, view: O.view, kind: O.view === 'teams' ? O.kind : '' })}">${l}</a>`).join('')}</div>
      <nav class="asx-tabs" aria-label="Advanced Stats views">${TABS.map(([v, l]) => `<button type="button" class="${tab === v ? 'on' : ''}" data-o="tab" data-v="${v}"${tab === v ? ' aria-current="page"' : ''}>${l}</button>`).join('')}</nav>
    </header>
    ${advNow ? '' : `<p class="as-note">Team totals for ${season === 'career' ? cur.season : season} arrive with the next nightly update (usage, shares, rest days and team views use them).</p>`}`;
  };

  // ---------- Page ----------
  const draw = () => {
    const head = header();
    let cards;
    if (O.view === 'leaders') cards = `${leadersWall()}${leadersTabTeam()}`;
    else if (O.view === 'teams') {
      const win = `<div class="asx-tools">${seg('win', dateWins ? PWINS : WINS, teamWin())}</div>`;
      if (O.kind === 'fantasy') cards = `${dateWins ? `<div class="asx-tools">${seg('win', [['season', 'Season'], ...Object.entries(DWIN).map(([k, [l]]) => [k, l])], leagueWin())}</div>` : ''}${fantasyCards()}${leagueTeamLeaders()}`;
      else { const T = teamStats(); cards = `${win}${betaCard('NBA teams', teamPicker(), { sub: `${O.teams.length}/${MAX}` })}${nbaTeamLeaders()}${teamProfileCard(T)}${usageTreeCard()}${teamMapCard(T)}`; }
    } else if (O.view === 'report') cards = report();
    else cards = workspace();
    body.innerHTML = `<div class="as-page asx">${head}${cards}</div>`;
    bind();
    // Hot streaks: read the recent box scores once, then fill just that board (filters redraw from the loaded data).
    // Every hot board on the page (Leaders + Team leaders) is redrawn from the loaded data (scroll position kept).
    if (body.querySelector('.as-lhotb') && HOT === null && season === cur.season && !hotLoading) {
      hotLoading = true;
      loadHot().then(() => { if (body.querySelector('.as-lhotb')) redraw(); });
    }
    // Date window picked and not read yet: read it, then redraw if it's still the one shown.
    const wk = winOn();
    if (wk && WIN[wk] === undefined) loadWin(wk).then(() => { if (body.isConnected && winOn() === wk) redraw(); });
  };
  let hotLoading = false;
  let fddOut = null;
  // keep the tab in the address, so a reload / pull to refresh stays on it
  const syncUrl = () => { try { history.replaceState(null, '', link({ view: O.view, kind: O.view === 'teams' ? O.kind : '', team: params.get('team') ?? '' })); } catch { /* fine */ } };
  const redraw = async reload => { if (reload) { P = await loadPlayers(); if (!body.isConnected) return; } const y = window.scrollY; draw(); window.scrollTo(0, y); };

  function bind() {
    const page = body.querySelector('.as-page');
    page.addEventListener('click', e => {
      const o = e.target.closest('[data-o]');
      if (o) {
        const k = o.dataset.o, v = o.dataset.v;
        // Top tabs (owner, Nov 15 2026): Leaders / Players / NBA Teams / League Teams (the old Teams view's two kinds).
        if (k === 'tab') {
          if (v === 'nba' || v === 'league') { O.view = 'teams'; O.kind = v === 'league' ? 'fantasy' : 'nba'; } else O.view = v;
          saveO();
          syncUrl();
          redraw(O.view === 'players' || O.view === 'report').then(() => window.scrollTo(0, 0));
          return;
        }
        O[k] = k === 'scatter' || k === 'ltop' ? Number(v) : k === 'win' && v !== 'season' && !DWIN[v] ? Number(v) : v;
        saveO();
        redraw(k === 'win');
        return;
      }
      const lo = e.target.closest('[data-lopen]');
      if (lo) {
        O.lopen = lo.dataset.lopen || null; saveO(); redraw();
        if (O.lopen) body.querySelector('.asx-tile.open')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        return;
      }
      const rep = e.target.closest('[data-report]');
      if (rep) { O.rp = rep.dataset.report; O.view = 'report'; saveO(); syncUrl(); redraw().then(() => window.scrollTo(0, 0)); return; }
      const ch = e.target.closest('[data-chart]');
      if (ch) { // Leaders: chart this player (Players view, added to the compare list when there's room)
        const pid = ch.dataset.chart;
        if (!tray().includes(pid)) { if (tray().length < MAX) gmSave('gm-bk-cmp', [...tray(), pid]); else note = `The compare list holds ${MAX} players: remove one to add ${nameOf(pid)}.`; }
        O.view = 'players'; saveO(); syncUrl(); redraw(true).then(() => window.scrollTo(0, 0));
        return;
      }
      const rm = e.target.closest('[data-rm]');
      if (rm) { gmSave('gm-bk-cmp', tray().filter(x => x !== rm.dataset.rm)); redraw(true); return; }
      const trm = e.target.closest('[data-trm]');
      if (trm) { O.teams = O.teams.filter(x => x !== trm.dataset.trm); if (!O.teams.length) O.teams = ['ATL']; saveO(); redraw(); return; }
      const add = e.target.closest('[data-add]');
      if (add) { if (tray().length < MAX && !tray().includes(add.dataset.add)) gmSave('gm-bk-cmp', [...tray(), add.dataset.add]); if (O.view === 'report') { O.rp = add.dataset.add; saveO(); } redraw(true); return; }
      const tip = e.target.closest('[data-tip]');
      if (tip) {
        const card = tip.closest('.card');
        card?.querySelectorAll('.as-sel').forEach(x => x.classList.remove('as-sel'));
        tip.classList.add('as-sel');
        const line = card?.querySelector('.as-tip');
        if (line) line.textContent = tip.dataset.tip;
      }
    });
    // Filter dropdowns: one open at a time; a tap outside closes them.
    const dds = [...page.querySelectorAll('.asx-fdd')];
    dds.forEach(d => d.addEventListener('toggle', () => { if (d.open) dds.forEach(x => { if (x !== d) x.open = false; }); }));
    if (dds.length && !fddOut) {
      fddOut = e => { if (!body.isConnected) { document.removeEventListener('click', fddOut); return; } if (!e.target.closest('.asx-fdd')) body.querySelectorAll('.asx-fdd[open]').forEach(x => { x.open = false; }); };
      document.addEventListener('click', fddOut);
    }
    page.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('[data-tip]')) { e.preventDefault(); e.target.click(); } });
    page.querySelector('[data-lteam]')?.addEventListener('change', e => { O.lteam = e.target.value; saveO(); redraw(); });
    page.querySelector('[data-ltl]')?.addEventListener('change', e => { O.ltl = e.target.value; saveO(); redraw(); });
    page.querySelector('.as-tadd')?.addEventListener('change', e => { if (e.target.value) { O.teams = [...O.teams, e.target.value].slice(0, MAX); O.treeTeam = e.target.value; saveO(); redraw(); } });
    page.querySelector('.as-fsel')?.addEventListener('change', e => { location.hash = link({ view: 'teams', kind: 'fantasy', team: e.target.value === COMMISH ? '' : e.target.value }); });
    const input = page.querySelector('.as-search input');
    if (input) {
      const fpOf = Object.fromEntries(lines.map(x => [x.pid, x.l.fp]));
      const res = page.querySelector('.as-results');
      input.addEventListener('input', () => {
        const q = plain(input.value.trim());
        if (q.length < 2) { res.innerHTML = ''; return; }
        const hits = Object.entries(all ?? {}).filter(([pid, p]) => /^\d+$/.test(pid) && p?.active !== false && p?.team && NBA_POS.has(p.position) && !tray().includes(pid) && plain(p.full_name ?? '').includes(q))
          .sort((a, b) => (fpOf[b[0]] ?? 0) - (fpOf[a[0]] ?? 0)).slice(0, 8);
        res.innerHTML = hits.map(([pid, p]) => `<button type="button" data-add="${pid}"><b>${esc(p.full_name)}</b> <small>${esc([p.team, p.position, ownerOf[pid] ? teamName(ownerOf[pid], cur.season) : 'free agent'].join(' · '))}</small></button>`).join('') || '<p class="empty">No match.</p>';
      });
    }
  }
  draw();
  // Charts are drawn to the card's width: redraw after a real width change (rotation, window resize).
  let lastW = body.clientWidth, rt;
  const onResize = () => { clearTimeout(rt); rt = setTimeout(() => { if (!body.isConnected) { window.removeEventListener('resize', onResize); return; } if (Math.abs(body.clientWidth - lastW) > 30) { lastW = body.clientWidth; redraw(); } }, 250); };
  window.addEventListener('resize', onResize);
}
