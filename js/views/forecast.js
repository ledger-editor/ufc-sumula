/* js/views/forecast.js — Prognóstico dinâmico de campeões em 31/12 (v2).
   Monte Carlo no cliente (5.000 temporadas/divisão), sem servidor.
   Elegibilidade dura por roster/divisão, pool largo (campeão + Top 10
   oficial elegível + WHR ativo fora do Top 10), lutas marcadas relevantes,
   cadência histórica, momentum/atividade/lesão e probabilidades
   calibradas probs()+pbest() com incerteza de temporada.
   A semente é derivada da base/ano/divisão: a mesma base gera o mesmo
   prognóstico em recarregamentos, prints e exportações; quando o pipeline
   atualiza os dados, o resultado muda junto. */
import { $, M, S, T, av, esc, fmt, mid, photoOf } from '../state.js';
import { getE, isTitle, pbest, physDecay, probs } from '../models.js';
import { XEXP } from '../export.js';

export const FORECAST_DIVS = [
  { group: 'M', kg: 120, key: 'Heavyweight', pt: 'Peso-Pesado' },
  { group: 'M', kg: 93, key: 'Light Heavyweight', pt: 'Meio-Pesado' },
  { group: 'M', kg: 84, key: 'Middleweight', pt: 'Peso-Médio' },
  { group: 'M', kg: 77, key: 'Welterweight', pt: 'Meio-Médio' },
  { group: 'M', kg: 70, key: 'Lightweight', pt: 'Peso-Leve' },
  { group: 'M', kg: 66, key: 'Featherweight', pt: 'Peso-Pena' },
  { group: 'M', kg: 61, key: 'Bantamweight', pt: 'Peso-Galo' },
  { group: 'M', kg: 57, key: 'Flyweight', pt: 'Peso-Mosca' },
  { group: 'F', kg: 61, key: "Women's Bantamweight", pt: 'Peso-Galo Fem.' },
  { group: 'F', kg: 57, key: "Women's Flyweight", pt: 'Peso-Mosca Fem.' },
  { group: 'F', kg: 52, key: "Women's Strawweight", pt: 'Peso-Palha Fem.' },
];

/* Pesos de title shot achatados: ranking é sinal, não fila.
   #1 ainda é favorito a desafiar, mas #7-#10 e WHR fora do Top 10 têm
   massa real quando força/momentum/atividade empurram. */
const RANK_W = [14, 12.5, 11, 9.5, 8.5, 7.5, 6.5, 5.5, 4.5, 3.5];
const INJURY_RE = /surgery|injury|torn|broken|orbital|\bacl\b|back|shoulder|eye|undisclosed|fracture|hernia|knee|hand|foot|rib/i;
const N_SIM = 5000;
const DAY = 864e5;
const cache = new Map();

const clamp01 = x => Math.min(0.999, Math.max(0.001, Number.isFinite(x) ? x : 0.5));
const parseDay = d => {
  const t = Date.parse(`${d}T12:00:00`);
  return Number.isFinite(t) ? new Date(t) : null;
};
const addMonths = (date, months) => {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
};
const monthsBetween = (a, b) => Math.max(0, (b - a) / (30.4375 * DAY));
const pctText = x => `${x.toFixed(1).replace('.', S.pt ? ',' : '.')}%`;
const numText = (x, digits = 1) => x.toFixed(digits).replace('.', S.pt ? ',' : '.');

function hashSeed(text) {
  let h = 2166136261;
  for (const c of String(text)) {
    h ^= c.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6D2B79F5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* Poisson de verdade (não só 0/1/2): com horizonte de ~1 ano e cadência
   alta, truncar em 2 subestimaria o risco do campeão. Teto de segurança 5. */
export function samplePoisson(lambda, rng = Math.random) {
  if (!(lambda > 0)) return 0;
  const limit = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k++; p *= rng(); } while (p > limit && k < 5);
  return Math.min(5, k - 1);
}

export function defaultForecastYear(now = new Date()) {
  return now.getMonth() === 11 && now.getDate() >= 20
    ? now.getFullYear() + 1
    : now.getFullYear();
}

/* Cadência de disputas do cinturão linear/undisputed nos últimos 5 anos.
   Interino não troca o campeão linear, então não entra na cadência;
   BMF já é excluído por isTitle(). */
function titleCadence(divKey, now) {
  const cut = new Date(now.getTime() - 5 * 365.25 * DAY).toISOString().slice(0, 10);
  const fights = (S.fg || []).filter(f =>
    f.div === divKey && f.date >= cut && isTitle(f) && !/interim/i.test(f.tt || ''));
  const last = fights.map(f => f.date).sort().at(-1) || null;
  return {
    rate: Math.max(0.8, Math.min(2.4, fights.length / 5 || 1.4)),
    count: fights.length,
    last,
  };
}

/* Roster é a fonte dura de elegibilidade. Suspenso vence plantel ativo;
   saída/aposentadoria só vence se o lutador não voltou ao plantel. Sem
   roster_div exata da divisão, não entra — ranking oficial sozinho não
   ressuscita quem subiu de peso, foi dispensado ou está suspenso. */
function rosterIndex() {
  const active = new Map(), suspended = new Set(), departures = new Map();
  if (S.ros?.by_div) {
    for (const [dv, info] of Object.entries(S.ros.by_div)) {
      for (const id of info?.ids || []) active.set(mid(id), dv);
    }
    for (const d of S.ros.departures || []) if (d?.id) departures.set(mid(d.id), d.kind || 'released');
    for (const x of S.ros.suspended || []) if (x?.id) suspended.add(mid(x.id));
  } else {
    for (const [id, f] of S.F || []) {
      if (f?.roster === 'active' && f.roster_div) active.set(id, f.roster_div);
      else if (f?.roster === 'suspended') suspended.add(id);
      else if (f?.roster && f.roster !== 'active') departures.set(id, f.roster);
    }
  }
  return { active, suspended, departures };
}

function eligibility(id, divKey, ros) {
  const f = S.F.get(id);
  if (ros.suspended.has(id) || f?.roster === 'suspended') {
    return { ok: false, status: 'suspended', rosterDiv: ros.active.get(id) || f?.roster_div || null,
      reason: T('suspended', 'suspenso') };
  }
  const rosterDiv = ros.active.get(id) || null;
  if (rosterDiv === divKey) return { ok: true, status: 'active', rosterDiv, reason: '' };
  if (rosterDiv) {
    return { ok: false, status: 'active-other-division', rosterDiv,
      reason: T(`roster in ${rosterDiv}`, `roster no ${rosterDiv}`) };
  }
  if (ros.departures.has(id)) {
    const kind = ros.departures.get(id);
    return { ok: false, status: kind, rosterDiv: null,
      reason: kind === 'retired' ? T('retired', 'aposentado') : T('released/off roster', 'fora do roster') };
  }
  return { ok: false, status: f?.roster || 'former', rosterDiv: null,
    reason: T('not on active roster', 'fora do roster ativo') };
}

const cleanNext = next => String(next || '')
  .replace(/colspan="?\d+"?\s*\|/gi, '')
  .replace(/\s+/g, ' ')
  .trim();
const hasInjurySignal = next => INJURY_RE.test(cleanNext(next));

function scheduledBouts(divKey, now, targetYear) {
  const today = now.toISOString().slice(0, 10);
  const end = `${targetYear}-12-31`;
  const out = [];
  for (const ev of S.up || []) {
    if (!ev?.date || ev.date < today || ev.date > end) continue;
    for (const f of ev.fights || []) {
      if (f.div !== divKey || !f.a?.id || !f.b?.id) continue;
      out.push({
        date: ev.date,
        evName: ev.name || '',
        a: mid(f.a.id), b: mid(f.b.id),
        aName: f.a.name || S.F.get(mid(f.a.id))?.name || '',
        bName: f.b.name || S.F.get(mid(f.b.id))?.name || '',
        titleFlag: !!f.title || /championship/i.test(f.tt || ''),
        interim: /interim/i.test(f.tt || ''),
      });
    }
  }
  return out.sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : 0);
}

/* Forma recente dos candidatos: última luta, sequência, últimos 5,
   finalizações recentes e atividade em 18 meses. */
function activityOf(poolIds, now) {
  const wanted = new Set(poolIds);
  const info = new Map(poolIds.map(id => [id, {
    last: null, streak: 0, recent: [], finishes5: 0, fights18: 0, titleWins: 0,
  }]));
  const cut18 = new Date(now.getTime() - 18 * 30.4375 * DAY).toISOString().slice(0, 10);
  const fights = [...(S.fg || [])].sort((x, y) =>
    x.date < y.date ? -1 : x.date > y.date ? 1 : (y.ord || 0) - (x.ord || 0));
  for (const f of fights) {
    if (!f.a?.id || !f.b?.id) continue;
    const ia = mid(f.a.id), ib = mid(f.b.id);
    for (const [id, side] of [[ia, 'a'], [ib, 'b']]) {
      if (!wanted.has(id)) continue;
      const x = info.get(id);
      const won = f.res === side;
      const finish = won && /^(ko|tko|sub)/i.test(f.method || '');
      x.last = f.date;
      x.streak = won ? x.streak + 1 : 0;
      x.recent.push(won ? 1 : f.res === 'draw' || f.res === 'nc' ? 0.5 : 0);
      if (x.recent.length > 5) x.recent.shift();
      x.finishes5 = Math.max(0, x.finishes5 + (finish ? 1 : 0) - 0); // recalculado abaixo pelo recorte
      if (f.date >= cut18) x.fights18++;
      if (won && isTitle(f) && !/interim/i.test(f.tt || '')) x.titleWins++;
      x._fin = [...(x._fin || []), finish ? 1 : 0].slice(-5);
      x.finishes5 = x._fin.reduce((s, v) => s + v, 0);
    }
  }
  for (const x of info.values()) {
    x.wins5 = x.recent.reduce((s, v) => s + v, 0);
    x.losses5 = x.recent.length - x.wins5;
    delete x._fin;
  }
  return info;
}

const logit = p => Math.log(clamp01(p) / (1 - clamp01(p)));
const sigmoid = z => 1 / (1 + Math.exp(-z));
function normal(rng) {
  let u = 0, v = 0;
  while (!u) u = rng();
  while (!v) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function simulateDivision(spec, targetYear, now = new Date()) {
  const D = S.urk?.divisions?.[spec.key];
  if (!D) return null;
  const ros = rosterIndex();
  const elig = id => eligibility(id, spec.key, ros);

  const officialChamp = D.champ?.id
    ? { id: mid(D.champ.id), name: D.champ.name || S.F.get(mid(D.champ.id))?.name || '',
        rank: 0, next: cleanNext(D.champ.next) }
    : null;
  const allRanks = (D.ranks || []).filter(r => r?.id).map((r, i) => ({
    id: mid(r.id), name: r.name || S.F.get(mid(r.id))?.name || '',
    rank: r.rank || i + 1, next: cleanNext(r.next),
  }));
  const rankById = new Map(allRanks.map(r => [r.id, r]));
  const nextById = new Map(allRanks.map(r => [r.id, r.next]));
  if (officialChamp) nextById.set(officialChamp.id, officialChamp.next);

  const excluded = [];
  const addExcluded = (id, name, rank, e) => {
    if (!id || excluded.some(x => x.id === id)) return;
    excluded.push({ id, name: name || S.F.get(id)?.name || id, rank: rank ?? null,
      status: e.status, rosterDiv: e.rosterDiv, reason: e.reason });
  };

  /* Campeão: se está ativo mas o roster já o colocou em outra divisão,
     ele continua no prognóstico como incumbente transparente, com risco
     alto de vacância/subida. Suspenso/dispensado/aposentado não recebe
     massa: o cinturão é tratado como vago provável. */
  let champ = null, champException = null;
  if (officialChamp) {
    const e = elig(officialChamp.id);
    if (e.ok || e.status === 'active-other-division') {
      champ = { ...officialChamp, ...e, source: 'champion', exception: !e.ok };
      if (!e.ok) champException = e;
    } else {
      addExcluded(officialChamp.id, officialChamp.name, 0, e);
    }
  }

  const byId = new Map();
  const addCandidate = c => {
    if (!c?.id) return null;
    const old = byId.get(c.id);
    if (old) {
      if (!old.name && c.name) old.name = c.name;
      if (old.rank == null && c.rank != null) old.rank = c.rank;
      if (!old.next && c.next) old.next = c.next;
      return old;
    }
    const e = c.exception ? c : elig(c.id);
    if (!e.ok && !c.exception) return null;
    const cand = { ...c, status: e.status, rosterDiv: e.rosterDiv, eligible: true };
    byId.set(c.id, cand);
    return cand;
  };

  if (champ) addCandidate(champ);
  for (const r of allRanks.filter(r => r.rank <= 10)) {
    const e = elig(r.id);
    if (e.ok) addCandidate({ ...r, source: 'official-top10' });
    else addExcluded(r.id, r.name, r.rank, e);
  }

  /* WHR ativo da divisão fora do Top 10 oficial: é aqui que entra a
     zebra com força de modelo que a fila protocolar escondia. */
  const whrOf = id => {
    const an = S.an?.fighters?.[id];
    if (Number.isFinite(an?.whr_eff)) return an.whr_eff;
    try {
      const rm = getE('ALL').RM.get(id);
      return rm ? rm.cur - physDecay(id).pen : null;
    } catch { return null; }
  };
  const whrExtras = [];
  const anFighters = S.an?.fighters ? Object.entries(S.an.fighters) : [];
  for (const [rawId, an] of anFighters) {
    const id = mid(rawId);
    if (byId.has(id) || !Number.isFinite(an?.whr_eff) || (an.n || 0) < 3) continue;
    if (an.last && monthsBetween(parseDay(an.last), now) > 30) continue;
    const e = elig(id);
    if (!e.ok) continue;
    whrExtras.push({ id, whr: an.whr_eff, rank: rankById.get(id)?.rank ?? null,
      name: S.F.get(id)?.name || rankById.get(id)?.name || id,
      next: nextById.get(id) || '' });
  }
  whrExtras.sort((a, b) => b.whr - a.whr);
  for (const x of whrExtras.slice(0, 6)) addCandidate({ ...x, source: 'whr' });

  /* Lutas marcadas: título, eliminatória e caminho de contender.
     Participante inelegível nunca é coroado; se a luta era relevante,
     ele aparece na nota de excluídos e o elegível só ganha caminho. */
  const rawScheduled = scheduledBouts(spec.key, now, targetYear);
  const scheduled = [];
  for (const f of rawScheduled) {
    const ea = elig(f.a), eb = elig(f.b);
    const ra = rankById.get(f.a)?.rank ?? null;
    const rb = rankById.get(f.b)?.rank ?? null;
    const champInvolved = !!champ && (f.a === champ.id || f.b === champ.id);
    const officialChampInvolved = !!officialChamp && (f.a === officialChamp.id || f.b === officialChamp.id);
    const contenderish =
      (ra != null && rb != null && Math.min(ra, rb) <= 6 && Math.max(ra, rb) <= 12) ||
      (ra != null && ra <= 3) || (rb != null && rb <= 3);
    const relevant = f.titleFlag || champInvolved || officialChampInvolved || contenderish ||
      (byId.has(f.a) && byId.has(f.b));
    if (!relevant) continue;

    for (const [id, name, rank, e] of [[f.a, f.aName, ra, ea], [f.b, f.bName, rb, eb]]) {
      if (e.ok && (f.titleFlag || champInvolved || contenderish)) {
        addCandidate({ id, name, rank, next: nextById.get(id) || '', source: 'scheduled' });
      } else if (!e.ok && !(champ?.exception && id === champ.id)) {
        addExcluded(id, name, rank, e);
      }
    }
    const aIn = byId.has(f.a), bIn = byId.has(f.b);
    if (!aIn && !bIn) continue;
    const kind = (f.titleFlag || champInvolved) && aIn && bIn
      ? 'title'
      : aIn && bIn && contenderish ? 'eliminator' : 'contender';
    scheduled.push({ ...f, kind, aEligible: ea.ok || f.a === champ?.id,
      bEligible: eb.ok || f.b === champ?.id, aInPool: aIn, bInPool: bIn });
  }

  const pool = [...byId.values()];
  if (!pool.length) return null;
  for (const c of pool) {
    c.name = S.F.get(c.id)?.name || c.name || c.id;
    c.next = cleanNext(c.next || nextById.get(c.id) || '');
    c.injury = hasInjurySignal(c.next);
    c.whr = Number.isFinite(c.whr) ? c.whr : whrOf(c.id);
    const an = S.an?.fighters?.[c.id];
    let pd = null;
    try { pd = physDecay(c.id); } catch { pd = null; }
    c.age = Number.isFinite(an?.age) ? an.age : pd?.age ?? null;
    c.physPen = Number.isFinite(an?.phys_pen) ? an.phys_pen : pd?.pen ?? 0;
    c.whrSd = Number.isFinite(an?.whr_sd) ? an.whr_sd : null;
    c.scheduledSoon = scheduled.some(f => f.a === c.id || f.b === c.id);
  }
  const whrValues = pool.map(c => c.whr).filter(Number.isFinite).sort((a, b) => a - b);
  const whrMedian = whrValues.length ? whrValues[Math.floor(whrValues.length / 2)] : 1900;
  for (const c of pool) {
    c.strength = Number.isFinite(c.whr) ? sigmoid((c.whr - whrMedian) / 180) : 0.5;
  }

  if (champ) champ = byId.get(champ.id) || champ;
  const activity = activityOf(pool.map(c => c.id), now);
  const cadence = titleCadence(spec.key, now);
  const end = new Date(targetYear, 11, 31, 23, 59, 59);
  const horizonYears = Math.max(0, (end - now) / (365.25 * DAY));
  const champLast = champ ? activity.get(champ.id)?.last : null;
  const recoveryBase = [champLast, cadence.last].filter(Boolean)
    .map(parseDay).filter(Boolean).sort((a, b) => b - a)[0];
  const earliestExtra = recoveryBase ? addMonths(recoveryBase, 3.5) : now;
  const extraStart = earliestExtra > now ? earliestExtra : now;
  const extraYears = Math.max(0, (end - extraStart) / (365.25 * DAY));
  const effLambda = extraYears * cadence.rate;

  const champInactiveMonths = champLast ? monthsBetween(parseDay(champLast), now) : 0;
  let vacancyProb = 0;
  if (champ) {
    let annual = 0.07;
    if (champInactiveMonths > 18) annual = 0.28;
    else if (champInactiveMonths > 12) annual = 0.16;
    else if (champInactiveMonths > 9) annual = 0.10;
    if (champ.injury) annual += 0.12;
    if ((champ.age || 0) >= 38) annual += 0.06;
    if (champException) annual = Math.max(annual, 0.35);
    vacancyProb = Math.min(0.45, annual * horizonYears);
  }

  /* Probabilidades de luta preguiçosas: pool largo sem pagar a matriz
     inteira. Encolhe extremos e soma forma latente da temporada. */
  const P = new Map();
  const modelBest = new Map();
  const baseWinProb = (a, b) => {
    if (a === b) return 0.5;
    const k = `${a}|${b}`;
    if (P.has(k)) return P.get(k);
    let p = 0.5;
    try {
      const o = probs(a, b, spec.key);
      if (o) {
        p = clamp01(pbest(o));
        if (o.best) modelBest.set(o.best, (modelBest.get(o.best) || 0) + 1);
      }
    } catch { p = 0.5; }
    p = 0.5 + (p - 0.5) * 0.72; // zebra tem mais caminho que no papel
    P.set(k, p);
    P.set(`${b}|${a}`, 1 - p);
    return p;
  };
  const seasonWinProb = (a, b, form) => sigmoid(
    logit(baseWinProb(a, b)) + 0.45 * ((form.get(a) || 0) - (form.get(b) || 0)));

  const scheduledProb = new Map();
  for (const f of scheduled.filter(x => x.aInPool && x.bInPool)) {
    scheduledProb.set(f.a, Math.max(scheduledProb.get(f.a) || 0, baseWinProb(f.a, f.b)));
    scheduledProb.set(f.b, Math.max(scheduledProb.get(f.b) || 0, baseWinProb(f.b, f.a)));
  }

  const baseWeight = (c, state) => {
    let w = c.rank >= 1 && c.rank <= 10 ? RANK_W[c.rank - 1]
      : c.source === 'whr' ? 5.0 : 3.4;
    if (Number.isFinite(c.whr)) {
      w *= Math.exp(Math.max(-0.75, Math.min(0.90, (c.whr - whrMedian) / 130)));
    }
    const act = activity.get(c.id);
    const inactive = act?.last ? monthsBetween(parseDay(act.last), now) : 24;
    if (inactive <= 6) w *= 1.28;
    else if (inactive <= 12) w *= 1.10;
    else if (inactive > 24) w *= 0.28;
    else if (inactive > 18) w *= 0.48;
    w *= 1 + Math.min(0.55, 0.13 * (act?.streak || 0));
    w *= 1 + 0.07 * ((act?.wins5 || 0) - (act?.losses5 || 0));
    w *= 1 + 0.08 * Math.min(3, act?.finishes5 || 0);
    if ((act?.fights18 || 0) >= 3) w *= 1.12;
    if (c.scheduledSoon) w *= 1.30;
    if (c.injury) w *= 0.38;
    if ((c.age || 99) < 30 && (act?.streak || 0) >= 2) w *= 1.12;
    if ((c.age || 0) >= 38) w *= 0.82;
    if ((c.physPen || 0) > 100) w *= 0.75;
    w *= state.boost.get(c.id) || 1;
    w *= Math.exp(0.35 * (state.appeal.get(c.id) || 0));
    if (c.id === state.mandatory) w *= 2.6;
    if (c.id === state.lastLoser) w *= 0.55; // revanche não é proibida
    return Math.max(0.01, w);
  };
  const pickWeighted = (rng, cands, state) => {
    if (!cands.length) return null;
    const weights = cands.map(c => baseWeight(c, state));
    let r = rng() * weights.reduce((s, x) => s + x, 0);
    for (let i = 0; i < cands.length; i++) {
      r -= weights[i];
      if (r <= 0) return cands[i].id;
    }
    return cands.at(-1).id;
  };
  const pickChallenger = (rng, cur, state) =>
    pickWeighted(rng, pool.filter(c => c.id !== cur), state);
  const vacantBout = (rng, state, excludeId = null) => {
    const cands = pool.filter(c => c.id !== excludeId);
    const a = pickWeighted(rng, cands, state);
    const b = pickWeighted(rng, cands.filter(c => c.id !== a), state);
    if (!a || !b) return a;
    const winner = rng() < seasonWinProb(a, b, state.form) ? a : b;
    state.lastLoser = winner === a ? b : a;
    state.boost.set(state.lastLoser, (state.boost.get(state.lastLoser) || 1) * 0.55);
    return winner;
  };

  const stamp = `${S.meta?.updated || ''}|${S.urk?.released || ''}|${S.ros?.updated || ''}|${S.an?.generated || ''}|${S.fg?.length || 0}|${pool.map(c => c.id).join(',')}`;
  const rng = rngFrom(hashSeed(`${stamp}|v2|${targetYear}|${spec.key}`));
  const counts = new Map();
  let vacantEnd = 0;

  for (let i = 0; i < N_SIM; i++) {
    const form = new Map(), appeal = new Map();
    for (const c of pool) {
      const sd = Math.max(0.7, Math.min(1.4, (c.whrSd || 220) / 250));
      form.set(c.id, normal(rng) * sd - (c.injury ? 0.45 : 0));
      appeal.set(c.id, normal(rng));
    }
    const state = { form, appeal, boost: new Map(), mandatory: null, lastLoser: null };
    let cur = champ?.id || null;

    /* Linha do tempo da temporada: lutas marcadas relevantes, defesas
       extras como processo de Poisson e um possível evento de vacância. */
    const events = scheduled.map(f => ({ date: parseDay(f.date), type: 'scheduled', fight: f }));
    const defenseCount = samplePoisson(effLambda, rng);
    for (let d = 0; d < defenseCount; d++) {
      const t = extraStart.getTime() + rng() * Math.max(1, end - extraStart);
      events.push({ date: new Date(t), type: 'defense' });
    }
    if (champ && rng() < vacancyProb) {
      events.push({ date: new Date(now.getTime() + rng() * Math.max(1, end - now)), type: 'vacancy' });
    }
    events.sort((a, b) => a.date - b.date);

    if (!cur && !scheduled.some(f => f.kind === 'title' && f.aInPool && f.bInPool)) {
      cur = vacantBout(rng, state);
    }

    let lastTitleDate = recoveryBase || null;
    for (const ev of events) {
      if (ev.type === 'vacancy') {
        if (cur && champ && cur === champ.id) {
          cur = vacantBout(rng, state, champ.id);
          state.mandatory = null;
          lastTitleDate = ev.date;
        }
        continue;
      }
      if (ev.type === 'defense') {
        if (!cur) { cur = vacantBout(rng, state); lastTitleDate = ev.date; continue; }
        if (lastTitleDate && monthsBetween(lastTitleDate, ev.date) < 3.5) {
          const shifted = addMonths(lastTitleDate, 3.5);
          if (shifted > end) continue;
          ev.date = shifted;
        }
        const challenger = pickChallenger(rng, cur, state);
        state.mandatory = null;
        if (challenger && rng() < seasonWinProb(challenger, cur, form)) {
          state.lastLoser = cur;
          state.boost.set(cur, (state.boost.get(cur) || 1) * 0.62);
          cur = challenger;
        } else if (challenger) {
          state.lastLoser = challenger;
          state.boost.set(challenger, (state.boost.get(challenger) || 1) * 0.55);
        }
        lastTitleDate = ev.date;
        continue;
      }

      const f = ev.fight;
      if (f.kind === 'title' && f.aInPool && f.bInPool) {
        const winner = rng() < seasonWinProb(f.a, f.b, form) ? f.a : f.b;
        const loser = winner === f.a ? f.b : f.a;
        if (!cur || cur === f.a || cur === f.b) {
          cur = winner;
          state.lastLoser = loser;
          state.mandatory = null;
          state.boost.set(loser, (state.boost.get(loser) || 1) * 0.50);
          lastTitleDate = ev.date;
        } else {
          state.mandatory = winner;
          state.boost.set(winner, (state.boost.get(winner) || 1) * 2.4);
          state.boost.set(loser, (state.boost.get(loser) || 1) * 0.42);
        }
      } else if (f.aInPool || f.bInPool) {
        const winner = rng() < seasonWinProb(f.a, f.b, form) ? f.a : f.b;
        const loser = winner === f.a ? f.b : f.a;
        const winBoost = f.kind === 'eliminator' ? 2.45 : 1.70;
        if (byId.has(winner) && winner !== cur) {
          state.boost.set(winner, (state.boost.get(winner) || 1) * winBoost);
          if (f.kind === 'eliminator') state.mandatory = winner;
        }
        if (byId.has(loser) && loser !== cur) {
          state.boost.set(loser, (state.boost.get(loser) || 1) * 0.38);
        }
      }
    }

    if (!cur) vacantEnd++;
    else counts.set(cur, (counts.get(cur) || 0) + 1);
  }

  const reasonFor = c => {
    const bits = [];
    const act = activity.get(c.id);
    const inactive = act?.last ? monthsBetween(parseDay(act.last), now) : null;
    const sp = scheduledProb.get(c.id);
    const booked = scheduled.find(f => f.a === c.id || f.b === c.id);
    if (c.id === champ?.id) {
      bits.push(c.exception
        ? T('champion, roster in another division', 'campeão, roster em outra divisão')
        : T('current champion', 'campeão atual'));
      if (c.injury) bits.push(T('injury signal raises vacancy risk', 'lesão eleva risco de vacância'));
      else if (inactive != null && inactive >= 12) bits.push(T(`inactive ${Math.round(inactive)} mo`, `inativo há ${Math.round(inactive)} meses`));
      else if (booked?.kind === 'title') bits.push(T('title defense booked', 'defesa marcada'));
      else bits.push(T(`${numText(cadence.rate)} title bouts/yr`, `cadência de ${numText(cadence.rate)}/ano`));
      if ((c.age || 0) >= 37) bits.push(T(`age ${Math.round(c.age)} + wear`, `${Math.round(c.age)} anos + desgaste`));
    } else {
      if (booked?.kind === 'title' && sp != null) {
        bits.push(T(`${pctText(sp * 100)} in booked title bout`, `${pctText(sp * 100)} na disputa marcada`));
      } else if (booked?.kind === 'eliminator') {
        bits.push(T('booked eliminator path', 'eliminatória marcada'));
      } else if (c.source === 'whr' && Number.isFinite(c.whr)) {
        bits.push(T(`WHR ${Math.round(c.whr)} outside official Top 10`, `WHR ${Math.round(c.whr)} fora do Top 10 oficial`));
      } else if (c.rank) {
        bits.push(T(`official #${c.rank}`, `#${c.rank} oficial`));
      }
      if ((act?.streak || 0) >= 3) {
        bits.push(T(`${act.streak}-win streak`, `sequência de ${act.streak} vitórias`));
      } else if ((act?.wins5 || 0) >= 4) {
        bits.push(T(`${numText(act.wins5, 0)} wins in last 5`, `${numText(act.wins5, 0)} vitórias nas últimas 5`));
      } else if (c.strength >= 0.62) {
        bits.push(T(`strong model path (${pctText(c.strength * 100)} WHR strength)`, `zebra forte: força WHR ${pctText(c.strength * 100)}`));
      } else if (inactive != null && inactive <= 6 && (act?.fights18 || 0) >= 2) {
        bits.push(T('active + momentum', 'atividade + momentum'));
      }
      if (c.injury) bits.push(T('injury signal cuts path', 'lesão corta o caminho'));
      else if (inactive != null && inactive >= 14) bits.push(T(`inactive ${Math.round(inactive)} mo`, `inativo há ${Math.round(inactive)} meses`));
      else if (bits.length < 2) bits.push(T('roster confirmed in division', 'roster confirmado na divisão'));
    }
    return [...new Set(bits)].slice(0, 3).join(' · ');
  };

  const ranked = pool
    .map(c => ({
      ...c,
      pct: ((counts.get(c.id) || 0) / N_SIM) * 100,
      streak: activity.get(c.id)?.streak || 0,
      wins5: activity.get(c.id)?.wins5 || 0,
      last: activity.get(c.id)?.last || null,
      reason: reasonFor(c),
      photo: photoOf(c.id),
    }))
    .sort((a, b) => b.pct - a.pct || b.strength - a.strength);

  const champPct = champ ? (ranked.find(c => c.id === champ.id)?.pct || 0) : 0;
  const scheduledTitles = scheduled.filter(f => f.kind === 'title');
  const surprise = ranked.find(c => c.id !== champ?.id && (c.source === 'whr' || (c.rank || 99) > 6)) || null;

  return {
    ...spec,
    champ,
    officialChamp,
    champException,
    champPct,
    scheduled,
    scheduledTitles,
    excluded,
    pool: ranked,
    poolSize: ranked.length,
    surprise,
    cadence: cadence.rate,
    cadenceCount: cadence.count,
    expectedBouts: scheduledTitles.length + effLambda,
    effLambda,
    vacancyProb: vacancyProb * 100,
    champInactiveMonths,
    top: ranked.slice(0, 3),
    othersPct: ranked.slice(3).reduce((s, c) => s + c.pct, 0),
    vacantPct: (vacantEnd / N_SIM) * 100,
    model: [...modelBest.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'Blend',
  };
}

const forecastCacheKey = year =>
  `v2|${year}|${S.meta?.updated || ''}|${S.urk?.released || ''}|${S.ros?.updated || ''}|${S.an?.generated || ''}|${S.fg?.length || 0}|${JSON.stringify(S.P)}|${S.pt}`;

export function forecastResults(year) {
  const key = forecastCacheKey(year);
  if (!cache.has(key)) {
    const now = new Date();
    cache.set(key, FORECAST_DIVS.map(d => simulateDivision(d, year, now)).filter(Boolean));
  }
  return cache.get(key);
}

export function forecastExportSpec(year, results, group = null) {
  const updated = S.urk?.released || S.meta?.updated?.slice(0, 10) || new Date().toISOString().slice(0, 10);
  const filtered = group ? results.filter(r => r.group === group) : results;
  const groupLabel = group === 'M' ? T("Men's", 'Masculino')
    : group === 'F' ? T("Women's", 'Feminino') : '';
  const excludedText = r => (r.excluded || []).length
    ? r.excluded.map(x => `${x.name} (${x.reason})`).join('; ')
    : '—';
  return {
    kind: 'forecast',
    file: `prognostico-campeoes-${year}${group ? '-' + (group === 'M' ? 'masculino' : 'feminino') : ''}`,
    title: T(
      `Year-End Champions${groupLabel ? ' — ' + groupLabel : ''} — Dec 31, ${year}`,
      `Prognóstico de Campeões${groupLabel ? ' — ' + groupLabel : ''} — 31/12/${year}`),
    sub: T(
      `Roster-filtered pool · official rankings ${updated} · 5,000 simulations per division · photo + statistical reason`,
      `Pool filtrado pelo roster · ranking oficial de ${updated} · 5.000 simulações por divisão · foto e motivo estatístico`),
    cols: [
      T('Division', 'Divisão'), T('Favorite', 'Favorito'), '%',
      T('Statistical reason', 'Motivo estatístico'),
      T('2nd candidate', '2º candidato'), '%', T('Reason', 'Motivo'),
      T('3rd candidate', '3º candidato'), '%', T('Reason', 'Motivo'),
      T('Champion retains', 'Campeão mantém'), T('Expected title bouts', 'Disputas esperadas'),
      T('Excluded by roster/division', 'Excluídos por roster/divisão'),
    ],
    rows: filtered.map(r => [
      `${r.kg} kg · ${T(r.key, r.pt)}`,
      r.top[0]?.name || '—', r.top[0] ? pctText(r.top[0].pct) : '—', r.top[0]?.reason || '—',
      r.top[1]?.name || '—', r.top[1] ? pctText(r.top[1].pct) : '—', r.top[1]?.reason || '—',
      r.top[2]?.name || '—', r.top[2] ? pctText(r.top[2].pct) : '—', r.top[2]?.reason || '—',
      r.champ ? pctText(r.champPct) : T('vacant', 'vago'),
      numText(r.expectedBouts),
      excludedText(r),
    ]),
    forecast: filtered.map(r => ({
      group: r.group,
      kg: r.kg,
      division: T(r.key, r.pt),
      champName: r.champ?.name || r.officialChamp?.name || T('Vacant', 'Vago'),
      champPct: r.champPct,
      expectedBouts: r.expectedBouts,
      cadence: r.cadence,
      excludedText: excludedText(r),
      scheduled: r.scheduled.map(f => ({
        date: f.date, aName: f.aName, bName: f.bName, kind: f.kind,
      })),
      candidates: r.top.map(c => ({
        name: c.name,
        pct: c.pct,
        rank: c.rank,
        reason: c.reason,
        photo: c.photo,
        isChamp: c.id === r.champ?.id,
      })),
      othersPct: r.othersPct,
    })),
  };
}

export function vForecast() {
  const now = new Date();
  const currentYear = now.getFullYear();

  const render = (year, restoreFocus = false, ready = false) => {
    if (!S.urk?.divisions) {
      M(`<h1>${T('Year-End Champions', 'Prognóstico de Campeões')}</h1>
         <p class="empty">${T('Official rankings are not loaded yet.', 'O ranking oficial ainda não foi carregado.')}</p>`);
      return;
    }

    /* Primeira abertura aquece WHR/Lab/probs: mostra a tela e só então
       roda as 55 mil temporadas, sem parecer que o app travou. */
    if (!ready && !cache.has(forecastCacheKey(year))) {
      M(`<h1>${T(`Year-End Champions (${year})`, `Prognóstico de Campeões — 31/12/${year}`)}</h1>
         <div class="card fcst-loading" role="status" aria-live="polite" aria-busy="true">
           <b>${T('Running 55,000 simulated seasons…', 'Rodando 55.000 temporadas simuladas…')}</b>
           <span>${T('Official rankings, booked title bouts, historical cadence and calibrated fight probabilities.', 'Ranking oficial, disputas marcadas, cadência histórica e probabilidades calibradas de luta.')}</span>
         </div>`);
      setTimeout(() => {
        if (location.hash.replace(/^#\/?/, '') === 'central/campeoes') render(year, restoreFocus, true);
      }, 30);
      return;
    }

    const results = forecastResults(year);
    XEXP.reg('forecast', () => forecastExportSpec(year, results));
    XEXP.reg('forecast-m', () => forecastExportSpec(year, results, 'M'));
    XEXP.reg('forecast-f', () => forecastExportSpec(year, results, 'F'));

    const expectedChanges = results.reduce((s, r) => s + (r.champ ? 1 - r.champPct / 100 : 1), 0);
    const safest = [...results].filter(r => r.champ).sort((a, b) => b.champPct - a.champPct)[0];
    const riskiest = [...results].filter(r => r.champ).sort((a, b) => a.champPct - b.champPct)[0];
    const booked = results.reduce((s, r) => s + r.scheduled.length, 0);
    const excludedCount = results.reduce((s, r) => s + (r.excluded?.length || 0), 0);
    const surprise = results.map(r => r.surprise ? { ...r.surprise, division: r } : null)
      .filter(Boolean).sort((a, b) => b.pct - a.pct)[0];

    const candidateRow = (r, c, idx) => {
      const label = `${c.name}: ${pctText(c.pct)}. ${c.reason}`;
      return `<li class="fcst-cand${idx === 0 ? ' fav' : ''}">
        <a class="fcst-person" href="#/fighter/${encodeURIComponent(c.id)}" aria-label="${esc(label)}">
          ${av(c.id, c.name, 'sm')}
          <span class="fcst-person-txt">
            <span class="fcst-name">${idx === 0 ? '<span aria-hidden="true">★</span> ' : ''}${esc(c.name)}${c.id === r.champ?.id ? ` <span class="tag fcst-tag">${T('champion', 'campeão')}</span>` : ''}</span>
            <span class="fcst-reason">${esc(c.reason)}</span>
          </span>
          <strong class="fcst-pct">${pctText(c.pct)}</strong>
        </a>
        <span class="fcst-meter" role="meter" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${c.pct.toFixed(1)}">
          <i aria-hidden="true" style="width:${Math.max(1.5, Math.min(100, c.pct))}%"></i>
        </span>
      </li>`;
    };

    const divisionCard = r => {
      const fav = r.top[0];
      const kindLabel = f => f.kind === 'title' ? T('Title', 'Cinturão')
        : f.kind === 'eliminator' ? T('Eliminator', 'Eliminatória') : T('Contender path', 'Caminho de contender');
      const status = r.scheduled.length
        ? r.scheduled.map(f => `${kindLabel(f)}: ${esc(f.aName)} × ${esc(f.bName)} · ${fmt(f.date)}`).join('<br>')
        : T(
            `No booked title bout · ~${numText(r.expectedBouts)} expected by Dec 31`,
            `Sem disputa marcada · ~${numText(r.expectedBouts)} esperadas até 31/12`);
      const headingId = `fcst-${r.key.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      return `<article class="card fcst-card" aria-labelledby="${headingId}">
        <header class="fcst-head">
          ${fav ? av(fav.id, fav.name, 'big') : '<span class="ring big"><span>—</span></span>'}
          <div class="fcst-head-txt">
            <p class="fcst-div" id="${headingId}">${r.kg} kg · ${esc(T(r.key, r.pt))}</p>
            <h3>${esc(fav?.name || T('Vacant', 'Vago'))}</h3>
            <p class="fcst-fav-reason">${esc(fav?.reason || '')}</p>
            <p class="fcst-status">${status}</p>
          </div>
          <div class="fcst-bigpct" aria-label="${esc(T('Favorite probability', 'Probabilidade do favorito'))}: ${fav ? pctText(fav.pct) : '—'}">
            ${fav ? pctText(fav.pct) : '—'}<small>${T('favorite', 'favorito')}</small>
          </div>
        </header>
        <ol class="fcst-list">${r.top.map((c, i) => candidateRow(r, c, i)).join('')}</ol>
        <footer class="fcst-foot">
          <span>${r.champ
            ? `${T('Champion retains', 'Campeão mantém')}: <b>${pctText(r.champPct)}</b>`
            : T('Belt currently vacant', 'Cinturão atualmente vago')}</span>
          <span>${T('Cadence', 'Cadência')}: <b>${numText(r.cadence)}/${T('yr', 'ano')}</b></span>
          ${r.othersPct >= 0.5 ? `<span>${T('Others', 'Outros')}: <b>${pctText(r.othersPct)}</b></span>` : ''}
          <span>${T('Pool', 'Pool')}: <b>${r.poolSize}</b> ${T('roster-eligible', 'elegíveis no roster')}</span>
          ${r.excluded?.length ? `<span class="fcst-excluded">${T('Excluded by roster/division', 'Excluídos por roster/divisão')}: ${r.excluded.map(x => `${esc(x.name)} (${esc(x.reason)})`).join('; ')}</span>` : ''}
        </footer>
      </article>`;
    };

    const group = (code, title) => `
      <section aria-label="${esc(title)}">
        <h2>${esc(title)}</h2>
        <div class="fcst-grid">${results.filter(r => r.group === code).map(divisionCard).join('')}</div>
      </section>`;

    M(`<div class="fcst-hero">
        <div>
          <h1>${T(`Year-End Champions (${year})`, `Prognóstico de Campeões — 31/12/${year}`)}</h1>
          <p class="fcst-lede">${T(
            'A bolder season simulation: roster-filtered pool, booked eliminators, momentum, injuries and upset paths — with the statistical reason beside every photo.',
            'Simulação de temporada mais ousada: pool filtrado pelo roster, eliminatórias marcadas, momentum, lesões e caminho de zebra — com o motivo estatístico ao lado de cada foto.')}</p>
        </div>
        <div class="fcst-export card" aria-label="${esc(T('Export forecast', 'Exportar prognóstico'))}">
          <b>${T('Share this forecast', 'Compartilhar o prognóstico')}</b>
          <span>${T('Complete PNG, or Twitter-ready men/women PNGs with photos and reasons.', 'PNG completo ou PNGs de Twitter masculino/feminino, com fotos e motivos.')}</span>
          <span class="fcst-export-row"><span>${T('Complete', 'Completo')}</span><span class="xbar" data-xk="forecast"></span></span>
          <span class="fcst-export-row"><span>Twitter · ${T("Men's", 'Masculino')}</span><span class="xbar" data-xk="forecast-m" data-xonly="png" data-xlabel="PNG Twitter M"></span></span>
          <span class="fcst-export-row"><span>Twitter · ${T("Women's", 'Feminino')}</span><span class="xbar" data-xk="forecast-f" data-xonly="png" data-xlabel="PNG Twitter F"></span></span>
        </div>
      </div>

      <div class="fcst-controls card">
        <label for="forecast-year">${T('Target date', 'Data de referência')}
          <select id="forecast-year" aria-describedby="forecast-note">
            <option value="${currentYear}"${year === currentYear ? ' selected' : ''}>31/12/${currentYear}</option>
            <option value="${currentYear + 1}"${year === currentYear + 1 ? ' selected' : ''}>31/12/${currentYear + 1}</option>
          </select>
        </label>
        <p id="forecast-note" class="mu sm">${T(
          '5,000 simulations per division. Same data, same result: the seed is fixed to the current database.',
          '5.000 simulações por divisão. Mesma base, mesmo resultado: a semente é fixa para a base atual.')}</p>
      </div>

      <section class="fcst-summary" aria-label="${esc(T('Forecast summary', 'Resumo do prognóstico'))}">
        <div class="card"><b>${numText(expectedChanges)}</b><span>${T('expected title changes', 'trocas de cinturão esperadas')}</span></div>
        <div class="card"><b>${safest ? pctText(safest.champPct) : '—'}</b><span>${T('safest champion', 'campeão mais seguro')}${safest ? `: ${esc(safest.champ.name)}` : ''}</span></div>
        <div class="card"><b>${riskiest ? pctText(riskiest.champPct) : '—'}</b><span>${T('champion most at risk', 'campeão mais ameaçado')}${riskiest ? `: ${esc(riskiest.champ.name)}` : ''}</span></div>
        <div class="card"><b>${booked}</b><span>${T('booked relevant bouts in horizon', 'lutas relevantes marcadas no horizonte')}</span></div>
        <div class="card"><b>${excludedCount}</b><span>${T('names cut by roster/division', 'nomes cortados por roster/divisão')}</span></div>
        <div class="card"><b>${surprise ? pctText(surprise.pct) : '—'}</b><span>${T('biggest surprise path', 'maior caminho de zebra')}${surprise ? `: ${esc(surprise.name)} (${esc(T(surprise.division.key, surprise.division.pt))})` : ''}</span></div>
      </section>

      <details class="gloss fcst-method">
        <summary>${T('How this forecast works', 'Como este prognóstico é calculado')}</summary>
        <p>${T(
          'Eligibility is hard: only active-roster fighters whose roster division matches the forecast division enter the pool. Suspended, released, retired, former-UFC and wrong-division names are cut, even if the official ranking still lists them. The pool is champion + eligible official Top 10 + up to six active WHR names outside the Top 10.',
          'A elegibilidade é dura: só entra quem está ativo no roster e com roster_div igual à divisão do prognóstico. Suspenso, dispensado, aposentado, ex-UFC e quem mudou de divisão sai, mesmo se o ranking oficial ainda listar. O pool é campeão + Top 10 oficial elegível + até seis nomes ativos de WHR fora do Top 10.')}</p>
        <p>${T(
          'Each division is simulated 5,000 times as a season timeline. Booked title bouts, eliminators and contender paths happen on their dates; extra defenses follow a Poisson process using that division’s title-bout cadence over the last five years, after a 3.5-month recovery window. Title-shot weights are flattened — rank is a signal, not a queue — and move with WHR strength, win streak, last-five form, activity, booked fights, age/wear and injury signals in the official next field.',
          'Cada divisão é simulada 5.000 vezes como linha do tempo de temporada. Disputas marcadas, eliminatórias e caminhos de contender acontecem nas datas; defesas extras seguem Poisson com a cadência de cinturão da divisão nos últimos cinco anos, após recuperação mínima de 3,5 meses. Os pesos de title shot são achatados — ranking é sinal, não fila — e mexem com força WHR, sequência, forma nas últimas cinco, atividade, luta marcada, idade/desgaste e sinal de lesão no campo next oficial.')}</p>
        <p>${T(
          'Fight probabilities come from probs()/pbest(), shrunk toward 50% and combined with latent season form, so upsets have a real path. Vacancy/weight-move risk starts at 7%/year and rises with champion inactivity, injury signal, age 38+ or roster-division mismatch. Rematches are penalized lightly, not banned.',
          'As probabilidades de luta vêm de probs()/pbest(), encolhidas rumo a 50% e combinadas com forma latente da temporada, para a zebra ter caminho real. O risco de vacância/subida começa em 7%/ano e sobe com inatividade do campeão, sinal de lesão, idade 38+ ou divergência de roster/divisão. Revanche é penalizada leve, não proibida.')}</p>
        <p>${T(
          'Monte Carlo sampling error is at most about ±1.4 percentage points. This is a statistical forecast, not a guarantee: injuries, matchmaking and weight moves can change everything.',
          'O erro amostral do Monte Carlo é de no máximo cerca de ±1,4 ponto percentual. É um prognóstico estatístico, não uma garantia: lesões, matchmaking e subida de peso podem mudar tudo.')}</p>
      </details>

      ${group('M', T("Men's divisions (8)", 'Masculino (8 divisões)'))}
      ${group('F', T("Women's divisions (3)", 'Feminino (3 divisões)'))}
      <p class="mu sm fcst-source">${T('Official rankings', 'Ranking oficial')}: ${esc(S.urk?.released || '—')} · ${T('database', 'base')}: ${esc(S.meta?.updated?.slice(0, 10) || '—')}</p>`);

    const select = $('#forecast-year');
    if (select) {
      select.onchange = e => render(Number(e.target.value), true);
      if (restoreFocus) select.focus({ preventScroll: true });
    }
  };

  render(defaultForecastYear(now));
}
