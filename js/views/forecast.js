/* js/views/forecast.js — Prognóstico dinâmico de campeões em 31/12.
   Monte Carlo no cliente (5.000 temporadas/divisão), sem servidor:
   ranking oficial (S.urk), disputas marcadas (S.up), cadência histórica
   de cinturão (S.fg) e probabilidades calibradas probs()+pbest().
   A semente é derivada da base/ano/divisão: a mesma base gera o mesmo
   prognóstico em recarregamentos, prints e exportações; quando o pipeline
   atualiza os dados, o resultado muda junto. */
import { $, M, S, T, av, esc, fmt, mid, photoOf } from '../state.js';
import { getE, isTitle, pbest, probs } from '../models.js';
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

const RANK_W = [0.42, 0.24, 0.15, 0.09, 0.06, 0.04];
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

function scheduledTitles(divKey, now, targetYear) {
  const today = now.toISOString().slice(0, 10);
  const end = `${targetYear}-12-31`;
  const out = [];
  for (const ev of S.up || []) {
    if (!ev?.date || ev.date < today || ev.date > end) continue;
    for (const f of ev.fights || []) {
      if (f.div !== divKey || !f.title || !f.a?.id || !f.b?.id) continue;
      out.push({
        date: ev.date,
        evName: ev.name || '',
        a: mid(f.a.id), b: mid(f.b.id),
        aName: f.a.name || '', bName: f.b.name || '',
      });
    }
  }
  return out.sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : 0);
}

/* Última luta e sequência atual só dos candidatos do pool. */
function activityOf(poolIds) {
  const wanted = new Set(poolIds);
  const info = new Map(poolIds.map(id => [id, { last: null, streak: 0 }]));
  const fights = [...(S.fg || [])].sort((x, y) =>
    x.date < y.date ? -1 : x.date > y.date ? 1 : (y.ord || 0) - (x.ord || 0));
  for (const f of fights) {
    if (!f.a?.id || !f.b?.id) continue;
    const ia = mid(f.a.id), ib = mid(f.b.id);
    for (const [id, side] of [[ia, 'a'], [ib, 'b']]) {
      if (!wanted.has(id)) continue;
      const x = info.get(id);
      x.last = f.date;
      if (f.res === side) x.streak++;
      else x.streak = 0; // derrota, empate ou NC quebra a sequência
    }
  }
  return info;
}

export function simulateDivision(spec, targetYear, now = new Date()) {
  const D = S.urk?.divisions?.[spec.key];
  if (!D) return null;

  const champ = D.champ?.id
    ? { id: mid(D.champ.id), name: D.champ.name || S.F.get(mid(D.champ.id))?.name || '', rank: 0 }
    : null;
  const ranks = (D.ranks || [])
    .filter(r => r?.id)
    .slice(0, 6)
    .map((r, i) => ({ id: mid(r.id), name: r.name || S.F.get(mid(r.id))?.name || '', rank: r.rank || i + 1 }));
  const scheduled = scheduledTitles(spec.key, now, targetYear);

  const byId = new Map();
  const addCandidate = c => {
    if (!c?.id) return;
    const old = byId.get(c.id);
    if (!old) byId.set(c.id, { ...c });
    else {
      if (!old.name && c.name) old.name = c.name;
      if (old.rank == null && c.rank != null) old.rank = c.rank;
    }
  };
  addCandidate(champ);
  ranks.forEach(addCandidate);
  scheduled.forEach(f => {
    addCandidate({ id: f.a, name: f.aName, rank: null });
    addCandidate({ id: f.b, name: f.bName, rank: null });
  });
  const pool = [...byId.values()];
  if (!pool.length) return null;
  for (const c of pool) c.name = S.F.get(c.id)?.name || c.name || c.id;

  const activity = activityOf(pool.map(c => c.id));
  const cadence = titleCadence(spec.key, now);
  const end = new Date(targetYear, 11, 31, 23, 59, 59);
  const horizonYears = Math.max(0, (end - now) / (365.25 * DAY));

  /* Primeira defesa não marcada só depois de uma recuperação mínima:
     4 meses da última disputa marcada relevante, da última luta do
     campeão ou da última disputa de cinturão da divisão (o que vier depois). */
  const champLast = champ ? activity.get(champ.id)?.last : null;
  const recoveryBase = [
    scheduled.at(-1)?.date,
    champLast,
    cadence.last,
  ].filter(Boolean).map(parseDay).filter(Boolean).sort((a, b) => b - a)[0];
  const earliestExtra = recoveryBase ? addMonths(recoveryBase, 4) : now;
  const extraStart = earliestExtra > now ? earliestExtra : now;
  const extraYears = Math.max(0, (end - extraStart) / (365.25 * DAY));
  const effLambda = extraYears * cadence.rate;

  const champInactiveMonths = champLast
    ? monthsBetween(parseDay(champLast), now)
    : 0;
  const vacancyProb = champ
    ? Math.min(0.35, (champInactiveMonths > 14 ? 0.12 : 0.04) * horizonYears)
    : 0;

  /* Matriz de probabilidades do pool: no máximo 9 candidatos (campeão +
     Top 6 + 2 de uma disputa marcada fora do Top 6), 36 pares. */
  const P = new Map();
  const modelBest = new Map();
  const winProb = (a, b) => {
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
    P.set(k, p);
    P.set(`${b}|${a}`, 1 - p);
    return p;
  };
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) winProb(pool[i].id, pool[j].id);
  }
  const strength = new Map(pool.map(c => {
    const others = pool.filter(x => x.id !== c.id);
    return [c.id, others.length
      ? others.reduce((s, x) => s + winProb(c.id, x.id), 0) / others.length
      : 0.5];
  }));

  const scheduledProb = new Map();
  for (const f of scheduled) {
    scheduledProb.set(f.a, Math.max(scheduledProb.get(f.a) || 0, winProb(f.a, f.b)));
    scheduledProb.set(f.b, Math.max(scheduledProb.get(f.b) || 0, winProb(f.b, f.a)));
  }

  const pickChallenger = (rng, cur, lastLoser, mandatory) => {
    const cands = pool.filter(c => c.id !== cur);
    if (!cands.length) return cur;
    const weights = cands.map(c => {
      let w = c.rank >= 1 && c.rank <= 6 ? RANK_W[c.rank - 1] : 0.035;
      const act = activity.get(c.id);
      const inactive = act?.last ? monthsBetween(parseDay(act.last), now) : 24;
      if (inactive <= 9) w *= 1.15;
      else if (inactive > 18) w *= 0.55;
      w *= 1 + Math.min(0.30, 0.06 * (act?.streak || 0));
      if (c.id === mandatory) w *= 3;
      if (c.id === lastLoser) w *= 0.2;
      return w;
    });
    const total = weights.reduce((s, x) => s + x, 0);
    let r = rng() * total;
    for (let i = 0; i < cands.length; i++) {
      r -= weights[i];
      if (r <= 0) return cands[i].id;
    }
    return cands.at(-1).id;
  };

  const stamp = `${S.meta?.updated || ''}|${S.urk?.released || ''}|${S.fg?.length || 0}|${JSON.stringify(S.P)}`;
  const rng = rngFrom(hashSeed(`${stamp}|${targetYear}|${spec.key}`));
  const counts = new Map();
  let vacantEnd = 0;

  for (let i = 0; i < N_SIM; i++) {
    let cur = champ?.id || null;
    let lastLoser = null;
    let mandatory = null;

    /* Todas as disputas já marcadas, em ordem. Se uma disputa marcada não
       envolve o campeão linear (ex.: interino/eliminatória), o vencedor
       vira desafiante obrigatório provável, mas não é coroado à força. */
    for (const f of scheduled) {
      const winner = rng() < winProb(f.a, f.b) ? f.a : f.b;
      const loser = winner === f.a ? f.b : f.a;
      if (!cur || cur === f.a || cur === f.b) {
        cur = winner;
        lastLoser = loser;
        mandatory = null;
      } else {
        mandatory = winner;
      }
    }

    if (!cur && ranks.length >= 2) {
      const [a, b] = [ranks[0].id, ranks[1].id];
      cur = rng() < winProb(a, b) ? a : b;
      lastLoser = cur === a ? b : a;
    }

    if (cur && champ && cur === champ.id && rng() < vacancyProb) {
      const cands = ranks.filter(r => r.id !== cur).slice(0, 2);
      if (cands.length === 2) {
        cur = rng() < winProb(cands[0].id, cands[1].id) ? cands[0].id : cands[1].id;
        lastLoser = null;
        mandatory = null;
      }
    }

    const defenses = samplePoisson(effLambda, rng);
    for (let d = 0; d < defenses && cur; d++) {
      const challenger = pickChallenger(rng, cur, lastLoser, mandatory);
      mandatory = null;
      if (rng() < winProb(challenger, cur)) {
        lastLoser = cur;
        cur = challenger;
      } else {
        lastLoser = challenger;
      }
    }

    if (!cur) vacantEnd++;
    else counts.set(cur, (counts.get(cur) || 0) + 1);
  }

  const reasonFor = c => {
    const bits = [];
    const act = activity.get(c.id);
    const inactive = act?.last ? monthsBetween(parseDay(act.last), now) : null;
    if (c.id === champ?.id) {
      bits.push(T('current champion', 'campeão atual'));
      if (inactive != null && inactive >= 12) {
        bits.push(T(`inactive ${Math.round(inactive)} mo`, `inativo há ${Math.round(inactive)} meses`));
      } else if (scheduled.some(f => f.a === c.id || f.b === c.id)) {
        bits.push(T('title defense booked', 'defesa marcada'));
      } else {
        bits.push(T(`${numText(cadence.rate)} title bouts/yr`, `cadência de ${numText(cadence.rate)}/ano`));
      }
    } else {
      if (c.rank) bits.push(T(`official #${c.rank}`, `#${c.rank} oficial`));
      const sp = scheduledProb.get(c.id);
      if (sp != null) {
        bits.push(T(`${pctText(sp * 100)} in booked title bout`, `${pctText(sp * 100)} na disputa marcada`));
      } else if ((act?.streak || 0) >= 3) {
        bits.push(T(`${act.streak}-win streak`, `sequência de ${act.streak} vitórias`));
      } else {
        bits.push(T(`${pctText(strength.get(c.id) * 100)} avg vs pool`, `${pctText(strength.get(c.id) * 100)} de força média no pool`));
      }
      if (inactive != null && inactive >= 14 && bits.length < 3) {
        bits.push(T(`inactive ${Math.round(inactive)} mo`, `inativo há ${Math.round(inactive)} meses`));
      }
    }
    return bits.slice(0, 3).join(' · ');
  };

  const ranked = pool
    .map(c => ({
      ...c,
      pct: ((counts.get(c.id) || 0) / N_SIM) * 100,
      strength: strength.get(c.id),
      streak: activity.get(c.id)?.streak || 0,
      last: activity.get(c.id)?.last || null,
      reason: reasonFor(c),
      photo: photoOf(c.id),
    }))
    .sort((a, b) => b.pct - a.pct || b.strength - a.strength);

  const champPct = champ ? (ranked.find(c => c.id === champ.id)?.pct || 0) : 0;
  const relevantScheduled = scheduled.filter(f => !champ || f.a === champ.id || f.b === champ.id).length;

  return {
    ...spec,
    champ,
    champPct,
    scheduled,
    cadence: cadence.rate,
    cadenceCount: cadence.count,
    expectedBouts: relevantScheduled + effLambda,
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
  `${year}|${S.meta?.updated || ''}|${S.urk?.released || ''}|${S.fg?.length || 0}|${JSON.stringify(S.P)}|${S.pt}`;

export function forecastResults(year) {
  const key = forecastCacheKey(year);
  if (!cache.has(key)) {
    const now = new Date();
    cache.set(key, FORECAST_DIVS.map(d => simulateDivision(d, year, now)).filter(Boolean));
  }
  return cache.get(key);
}

export function forecastExportSpec(year, results) {
  const updated = S.urk?.released || S.meta?.updated?.slice(0, 10) || new Date().toISOString().slice(0, 10);
  return {
    kind: 'forecast',
    file: `prognostico-campeoes-${year}`,
    title: T(`Year-End Champions — Dec 31, ${year}`, `Prognóstico de Campeões — 31/12/${year}`),
    sub: T(
      `Official rankings ${updated} · 5,000 simulations per division · photo + statistical reason for each candidate`,
      `Ranking oficial de ${updated} · 5.000 simulações por divisão · foto e motivo estatístico de cada candidato`),
    cols: [
      T('Division', 'Divisão'), T('Favorite', 'Favorito'), '%',
      T('Statistical reason', 'Motivo estatístico'),
      T('2nd candidate', '2º candidato'), '%', T('Reason', 'Motivo'),
      T('3rd candidate', '3º candidato'), '%', T('Reason', 'Motivo'),
      T('Champion retains', 'Campeão mantém'), T('Expected title bouts', 'Disputas esperadas'),
    ],
    rows: results.map(r => [
      `${r.kg} kg · ${T(r.key, r.pt)}`,
      r.top[0]?.name || '—', r.top[0] ? pctText(r.top[0].pct) : '—', r.top[0]?.reason || '—',
      r.top[1]?.name || '—', r.top[1] ? pctText(r.top[1].pct) : '—', r.top[1]?.reason || '—',
      r.top[2]?.name || '—', r.top[2] ? pctText(r.top[2].pct) : '—', r.top[2]?.reason || '—',
      r.champ ? pctText(r.champPct) : T('vacant', 'vago'),
      numText(r.expectedBouts),
    ]),
    forecast: results.map(r => ({
      group: r.group,
      kg: r.kg,
      division: T(r.key, r.pt),
      champName: r.champ?.name || T('Vacant', 'Vago'),
      champPct: r.champPct,
      expectedBouts: r.expectedBouts,
      cadence: r.cadence,
      scheduled: r.scheduled.map(f => ({
        date: f.date, aName: f.aName, bName: f.bName,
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

    const expectedChanges = results.reduce((s, r) => s + (r.champ ? 1 - r.champPct / 100 : 1), 0);
    const safest = [...results].filter(r => r.champ).sort((a, b) => b.champPct - a.champPct)[0];
    const riskiest = [...results].filter(r => r.champ).sort((a, b) => a.champPct - b.champPct)[0];
    const booked = results.reduce((s, r) => s + r.scheduled.length, 0);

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
      const status = r.scheduled.length
        ? r.scheduled.map(f => `${T('Booked', 'Marcada')}: ${esc(f.aName)} × ${esc(f.bName)} · ${fmt(f.date)}`).join('<br>')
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
            'Who is most likely to hold each belt on December 31 — with the statistical reason beside every photo.',
            'Quem tem mais chance de estar com cada cinturão em 31 de dezembro — com o motivo estatístico ao lado de cada foto.')}</p>
        </div>
        <div class="fcst-export card" aria-label="${esc(T('Export forecast', 'Exportar prognóstico'))}">
          <b>${T('Share this forecast', 'Compartilhar o prognóstico')}</b>
          <span>${T('One tap generates a complete PNG with photos and reasons.', 'Um toque gera um PNG completo, com fotos e motivos.')}</span>
          <span class="xbar" data-xk="forecast"></span>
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
        <div class="card"><b>${booked}</b><span>${T('booked title bouts in horizon', 'disputas marcadas no horizonte')}</span></div>
      </section>

      <details class="gloss fcst-method">
        <summary>${T('How this forecast works', 'Como este prognóstico é calculado')}</summary>
        <p>${T(
          'Each division is simulated 5,000 times. Booked title bouts happen first; extra defenses follow a Poisson process using that division’s title-bout cadence over the last five years, after a four-month recovery window. Challengers are drawn mainly from the official Top 6, weighted by rank, recent activity and win streak. Fight probabilities come from the calibrated model selected by probs()/pbest() (WHR, Elo, Stats or Blend, including physical decay). A small vacancy risk rises when the champion has been inactive for over 14 months.',
          'Cada divisão é simulada 5.000 vezes. As disputas já marcadas acontecem primeiro; as defesas extras seguem um processo de Poisson com a cadência de disputas da própria divisão nos últimos cinco anos, após uma janela mínima de recuperação de quatro meses. Os desafiantes saem principalmente do Top 6 oficial, com peso por ranking, atividade recente e sequência de vitórias. As probabilidades de luta vêm do modelo calibrado escolhido por probs()/pbest() (WHR, Elo, Stats ou Blend, incluindo desgaste físico). Um risco pequeno de vacância aumenta quando o campeão está inativo há mais de 14 meses.')}</p>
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
