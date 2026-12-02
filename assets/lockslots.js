// Locked by Slot (Test features, owner Dec 1 2026): every locked score in league history, split by the LINEUP SLOT the player
// was locked in (PG, SG, G, SF, PF, F, C, UTIL). No DOM / Node APIs: runs in the nightly job and in the browser.
//
// DATA.playerWeeks has each starter's locked points per week but not his slot. Sleeper's weekly matchups feed
// (/v1/league/{id}/matchups/{week}) keeps every team's `starters` in roster_positions order (PG, SG, G, SF, PF, F, C, UTIL,
// UTIL in every season so far), and that order is intact even for old weeks (only their POINTS are broken). Checked Dec 1
// 2026: all 4,861 playerWeeks rows 2023-2026 found in their own team's starters that week.
//
// data/slot-lineups.json = { version, at, seasons: { s: { pos: [slot names], weeks: { w: { owner: [starter pids] } } } } },
// written by scripts/update.mjs (updateSlotLineups). A week is read once and kept; it is read again only if some locked
// row of that week isn't in its team's saved starters. Pages (loadSlotLineups) take the saved file and read any week it
// doesn't have yet (the live week's Sleeper locks, or no file yet) straight from Sleeper.

import { get } from './commish.js';
import { liveLocks } from './breakdown.js';

export const SLOTS_VERSION = 1;
export const SLOTS = ['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C', 'UTIL'];
const BENCH = new Set(['BN', 'IR', 'TAXI']);

const covered = (week, rows) => rows.every(x => (week?.[x.o] ?? []).includes(x.pid));

// Weeks with locked rows, per season: { s: { w: [rows] } }.
function rowsByWeek(rows) {
  const out = {};
  for (const x of rows) ((out[x.s] ??= {})[x.w] ??= []).push(x);
  return out;
}

async function readWeek(leagueId, w, ownerOf) {
  const ms = await get(`/v1/league/${leagueId}/matchups/${w}`, null);
  if (!Array.isArray(ms) || !ms.length) return null;
  const out = {};
  for (const m of ms) if (ownerOf[m.roster_id]) out[ownerOf[m.roster_id]] = (m.starters ?? []).map(String);
  return out;
}

async function seasonInfo(s) {
  const [lg, rosters] = await Promise.all([get(`/v1/league/${s.leagueId}`, null), get(`/v1/league/${s.leagueId}/rosters`, null)]);
  if (!lg || !Array.isArray(rosters)) return null;
  return {
    pos: (lg.roster_positions ?? []).filter(p => !BENCH.has(p)),
    ownerOf: Object.fromEntries(rosters.map(r => [r.roster_id, r.owner_id])),
  };
}

// Fills `file` with every week that has locked rows (rows = DATA.playerWeeks, plus live rows in the browser).
// keepLive = false: a week is saved only when every row of it is found (finished weeks don't change after that).
async function fill(DATA, file, rows, { log = () => {} } = {}) {
  const need = rowsByWeek(rows);
  let read = 0;
  for (const s of DATA.seasons) {
    const weeks = need[s.season];
    if (!weeks) continue;
    const saved = (file.seasons[s.season] ??= { pos: null, weeks: {} });
    const todo = Object.keys(weeks).filter(w => !covered(saved.weeks[w], weeks[w]));
    if (!todo.length && saved.pos) continue;
    const info = await seasonInfo(s);
    if (!info) { log(`Locked by slot: ${s.season} league not readable`); continue; }
    saved.pos = info.pos;
    const got = await Promise.all(todo.map(w => readWeek(s.leagueId, w, info.ownerOf)));
    todo.forEach((w, i) => { if (got[i]) { saved.weeks[w] = got[i]; read++; } });
  }
  return read;
}

export async function updateSlotLineups(DATA, prev, { log = () => {} } = {}) {
  const file = prev?.version === SLOTS_VERSION ? prev : { version: SLOTS_VERSION, seasons: {} };
  const read = await fill(DATA, file, DATA.playerWeeks ?? [], { log });
  const missing = (DATA.playerWeeks ?? []).filter(x => slotOf(file, x) == null).length;
  log(`Locked by slot: ${read} week(s) read, ${missing} locked row(s) without a slot`);
  file.at = new Date().toISOString();
  return file;
}

let SAVED; // undefined = not tried yet
let HIT = null;
// The saved file + any week it lacks, read live. Adds Sleeper's locks for the week being played (liveLocks rows).
// Returns { lineups, rows (finished + live), live (week number or null) }. Cached 2 minutes.
export async function loadSlotLineups(DATA) {
  if (HIT && Date.now() - HIT.at < 120_000) return HIT.v;
  if (SAVED === undefined) {
    try {
      const res = await fetch(`data/slot-lineups.json?t=${Date.now()}`, { cache: 'no-store' });
      SAVED = res.ok ? await res.json() : null;
    } catch { SAVED = null; }
    if (SAVED?.version !== SLOTS_VERSION) SAVED = null;
  }
  const file = structuredClone(SAVED ?? { version: SLOTS_VERSION, seasons: {} });
  const live = await liveLocks(DATA).catch(() => null);
  const rows = [...(DATA.playerWeeks ?? []), ...(live?.rows ?? [])];
  await fill(DATA, file, rows);
  const v = { lineups: file, rows, live: live?.rows?.length ? live.rows[0].w : null };
  HIT = { v, at: Date.now() };
  return v;
}

// The slot a locked row was in (null = not found in its team's starters that week).
export function slotOf(file, x) {
  const s = file.seasons?.[x.s];
  const st = s?.weeks?.[x.w]?.[x.o];
  const i = st ? st.indexOf(String(x.pid)) : -1;
  return i >= 0 ? s.pos?.[i] ?? null : null;
}

// Per player: { pid, slots: { PG: { p, n } ... }, p (total), n (locks), other (slot not found), teams: { owner: p }, last }.
// season = number | 'career'; owner = only that team's locks (null = any team); stage = 'all' | 'R' | 'P'.
export function slotTotals(file, rows, { season = 'career', owner = null, stage = 'all' } = {}) {
  const out = {};
  for (const x of rows) {
    if (season !== 'career' && String(x.s) !== String(season)) continue;
    if (owner && x.o !== owner) continue;
    if (stage !== 'all' && x.t !== stage) continue;
    const r = (out[x.pid] ??= { pid: x.pid, slots: {}, p: 0, n: 0, other: 0, teams: {}, last: 0, live: 0 });
    const slot = slotOf(file, x);
    const key = SLOTS.includes(slot) ? slot : null;
    if (key) { const c = (r.slots[key] ??= { p: 0, n: 0 }); c.p += x.p; c.n++; } else r.other++;
    r.p += x.p;
    r.n++;
    r.teams[x.o] = (r.teams[x.o] ?? 0) + x.p;
    r.last = Math.max(r.last, x.s * 100 + x.w);
    if (x.live) r.live++;
  }
  return out;
}
