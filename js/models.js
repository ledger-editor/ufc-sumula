/* js/models.js — Fase 2 (ES Modules). Modelos e computação pura: WHR, Elo, OPA, DLI, Monte Carlo, agregações e helpers compartilhados. */
import { CANONICAL_PARAMS, NRM, S, T, U, YR, esc, fmt, mid, num } from './state.js';
import { featOf, fetchJson, hasStats } from './data.js';

export { CANONICAL_PARAMS };

/* Parâmetros efetivos de um cálculo: sem argumento = canônico público.
   Só Rankings passa explicitamente a cópia exploratória S.P. A chave é
   estável (ordem fixa) e separa os namespaces de cache canônico/exploratório,
   para slider nenhum contaminar — nem despejar — o cache público. */
export const paramsKey = (P = CANONICAL_PARAMS) => [P.vol, P.fin, P.title, P.tw].join('/');
export const isCanonicalParams = (P = CANONICAL_PARAMS) => paramsKey(P) === paramsKey(CANONICAL_PARAMS);
const cacheNs = P => isCanonicalParams(P) ? 'canon' : 'expl';
const dataStamp = () => `${S.fg.length}|${S.fg.at(-1)?.date || ''}`;
function pruneCache() {
  if (S.cache.size <= 24) return;
  for (const k of [...S.cache.keys()]) {
    if (S.cache.size <= 24) break;
    if (!k.startsWith('canon|')) S.cache.delete(k);   /* canônico nunca é despejado pela exploração */
  }
}

/* ---------- Rating engine: Whole-History Rating (Coulom, 2008) ----------
   JS e Python (analytics.py: run_whr_py) devem ser o MESMO modelo:
   - dominância: KO/TKO/SUB = 1; decisão dividida = 0,7; majoritária = 0,8;
     qualquer outro desfecho pontuado (unânime, DQ, Other) = 0,9.
     O slider exploratório fin escala o desconto (fin=1 = canônico/Python);
     antes o JS tratava DQ como dividida (0,7), divergindo do Python.
   - tempo: fração de ano y + (mês-1)/12 + dia/365,25, idêntica ao Python
     (antes o JS usava epoch/365,25, com intervalos ligeiramente outros).
   - volatilidade 80, título ×1,25, tau²=6,25, passo Newton limitado a ±2,
     parada quando o maior passo < 0,002, teto de 40 iterações.
   Diferenças restantes, intencionais: o JS também monta reinados/tags e o
   histórico ponderado (hs/dhs, com tw) a partir do mesmo ajuste; o Python
   exporta só nota atual/pico/SD para o analytics.json. */
export const WHR_TOL = 0.002, WHR_MAX_ITER = 40;

export function whrTime(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
  if (!m) return 2020.0;   /* mesmo fallback do analytics.py */
  return +m[1] + (+m[2] - 1) / 12 + +m[3] / 365.25;
}

export function dom(f, P = CANONICAL_PARAMS) {
  const m = f.method || '';
  if (/^(ko|tko|sub)/i.test(m) || /ko\/tko/i.test(m)) return 1;
  return 1 - (/split/i.test(m) ? .3 : /major/i.test(m) ? .2 : .1) * P.fin;
}

export const scope = (d = S.div) => S.fg.filter(f => f.res !== 'nc' && (d === 'ALL' || f.div === d)).sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : (y.ord || 0) - (x.ord || 0));

export const TG = (t, won) => !t ? '' : ({
  conq: won ? T('won the belt', 'conquistou o cinturão') : T('lost the belt', 'perdeu o cinturão'),
  vago: won ? T('won the vacant belt', 'conquistou o cinturão vago') : T('fought for the vacant belt', 'disputou o cinturão vago'),
  def: won ? T('defended the belt', 'defendeu o cinturão') : T('fought for the belt', 'disputou o cinturão'),
  int: won ? T('won the interim belt', 'conquistou o interino') : T('fought for the interim belt', 'disputou o interino')
})[t];

export const TOURN_RE = /ultimate fighter|\btuf\b|road to ufc|tournament|ultimate ultimate|ultimate japan/i;

export const isTitle = f => (!!f.title || /championship/i.test(f.tt || '')) && !TOURN_RE.test(f.tt || '') && !/\bbmf\b/i.test(f.tt || ''); /* BMF segue a categoria, mas não é cinturão divisional */

export function whr(L, P = CANONICAL_PARAMS) {
  const w2 = (P.vol / U) ** 2, tau2 = 6.25;
  const N = new Map(), tag = new Map(), ch = new Map(), cnt = new Map(), rg = [], op = new Map();
  const divsInL = new Set(L.map(f => f.div));
  const proms = (S.ov.title_promotions || []).filter(p => divsInL.has(p.div)).slice().sort((a, b) => a.date < b.date ? -1 : 1);
  let pi = 0;
  const applyProm = dt => {
    while (pi < proms.length && (!dt || proms[pi].date <= dt)) {
      const p = proms[pi++], pid = mid(p.id);
      if (ch.get(p.div) === pid) continue;
      const o = op.get(p.div);
      if (o && !o.end) o.end = o.last;
      const c = cnt.get(pid) || {cq:0, df:0, iv:0};
      c.cq++; cnt.set(pid, c); ch.set(p.div, pid);
      const n = {id:pid, div:p.div, start:p.date, last:p.date, end:null, def:0};
      op.set(p.div, n); rg.push(n);
    }
  };
  for (const f of L) {
    if (!isTitle(f) || (f.res !== 'a' && f.res !== 'b')) continue;
    applyProm(f.date);
    const W = mid(f[f.res].id), Lo = mid(f[f.res === 'a' ? 'b' : 'a'].id);
    const c = cnt.get(W) || {cq:0, df:0, iv:0};
    cnt.set(W, c);
    if (/interim/i.test(f.tt || '')) { tag.set(f.id, 'int'); c.iv++; continue; }
    const cur = ch.get(f.div), o = op.get(f.div);
    if (cur === W) {
      tag.set(f.id, 'def'); c.df++;
      if (o) { o.def++; o.last = f.date; }
    } else {
      tag.set(f.id, cur === Lo ? 'conq' : 'vago'); c.cq++; ch.set(f.div, W);
      if (o) o.end = cur === Lo ? f.date : o.last;
      const n = {id:W, div:f.div, start:f.date, last:f.date, end:null, def:0};
      op.set(f.div, n); rg.push(n);
    }
  }
  applyProm(null);
  // Aplica cada vacância APENAS ao reinado mais recente daquela divisão imediatamente anterior à data da vacância (nunca sobrescreve reinados antigos de décadas anteriores)
  const vacs = (S.ov.title_vacancies || []).slice().sort((a, b) => a.after < b.after ? -1 : 1);
  for (const v of vacs) {
    let best = null;
    for (const r of rg) {
      if (r.div === v.div && r.last <= v.after && (!r.end || r.end === r.last)) {
        if (!best || r.last > best.last) best = r;
      }
    }
    if (best && (Date.parse(v.end) - Date.parse(best.last)) <= 920 * 864e5) best.end = v.end;
  }
  for (const f of L) {
    const ia = mid(f.a.id), ib = mid(f.b.id);
    if (ia === ib) continue;
    const t = whrTime(f.date), w = f.res === 'draw' ? .5 : dom(f, P);
    const sa = f.res === 'a' ? w : f.res === 'b' ? 1 - w : .5;
    const ti = isTitle(f), m = ti ? 1 + P.title : 1, ip = /interim/i.test(f.tt || '');
    const na = {t, r:0, gs:[], f:f.id, id:ia, dt:f.date, ti, ip, dv:f.div};
    const nb = {t, r:0, gs:[], f:f.id, id:ib, dt:f.date, ti, ip, dv:f.div};
    na.gs.push({o:nb, s:sa, m}); nb.gs.push({o:na, s:1 - sa, m});
    for (const [id, n] of [[ia, na], [ib, nb]]) {
      if (!N.has(id)) N.set(id, []);
      N.get(id).push(n);
    }
  }
  const solve = a => {
    const n = a.length, d = new Array(n), e = new Array(n), g = new Array(n);
    let mx = 0;
    for (let i = 0; i < n; i++) {
      const x = a[i]; let gi = 0, di = 0;
      for (const k of x.gs) {
        const p = 1 / (1 + Math.exp(k.o.r - x.r));
        gi += k.m * (k.s - p); di += k.m * p * (1 - p);
      }
      if (i === 0) { gi -= x.r / tau2; di += 1 / tau2; }
      else { const v = w2 * Math.max(x.t - a[i - 1].t, .05); gi -= (x.r - a[i - 1].r) / v; di += 1 / v; e[i - 1] = -1 / v; }
      if (i < n - 1) { const v = w2 * Math.max(a[i + 1].t - x.t, .05); gi += (a[i + 1].r - x.r) / v; di += 1 / v; }
      d[i] = di; g[i] = gi;
    }
    for (let i = 1; i < n; i++) { const f = e[i - 1] / d[i - 1]; d[i] -= f * e[i - 1]; g[i] -= f * g[i - 1]; }
    for (let i = 0; i < n; i++) a[i].vr = 1 / d[i];
    g[n - 1] /= d[n - 1];
    for (let i = n - 2; i >= 0; i--) g[i] = (g[i] - e[i] * g[i + 1]) / d[i];
    for (let i = 0; i < n; i++) { const st = Math.max(-2, Math.min(2, g[i])); a[i].r += st; mx = Math.max(mx, Math.abs(st)); }
    return mx;
  };
  const A = [...N.values()];
  let iters = 0, maxStep = Infinity;
  for (let it = 0; it < WHR_MAX_ITER; it++) {
    let mx = 0;
    for (const a of A) mx = Math.max(mx, solve(a));
    iters = it + 1; maxStep = mx;
    if (mx < WHR_TOL) break;
  }
  const rs = [];
  for (const a of A) for (const x of a) rs.push(x.r);
  rs.sort((u, v) => u - v);
  const ref = rs.length ? rs[Math.floor(.85 * (rs.length - 1))] : 0;
  const rows = [...N].map(([id, a]) => {
    let w = 0, l = 0, d = 0, pk = a[0], v = 0;
    const dhs = new Map();
    for (const x of a) {
      const g = x.gs[0], s = g.s, pf = 1 / (1 + Math.exp(g.o.r - ref));
      s > .5 ? w++ : s < .5 ? l++ : d++;
      if (x.r > pk.r) pk = x;
      const dvPt = (s > .5 ? s * (1 - pf) : s < .5 ? -pf : .5 - pf) * (x.ti ? (x.ip ? 1 + P.tw / 2 : 1 + P.tw) : 1);
      v += dvPt;
      if (x.dv) dhs.set(x.dv, (dhs.get(x.dv) || 0) + 10 * dvPt);
    }
    return {id, n:a.length, w, l, d, last:a.at(-1).dt, cur:1500 + U * a.at(-1).r, pk:1500 + U * pk.r, pkd:pk.dt, hs:10 * v, dhs, pn:pk, ln:a.at(-1), ...(cnt.get(id) || {cq:0, df:0, iv:0})};
  });
  return {rows, N, tag, rg, RM: new Map(rows.map(x => [x.id, x])), iters, maxStep, params: P};
}

/* getE público = canônico. Rankings exploratório chama getE(d, S.P) e cai
   em outro namespace de cache; probs/lab/sim/forecast chamam sem o 2º
   argumento e herdam o canônico, imunes a slider/localStorage. */
export function getE(d = 'ALL', P = CANONICAL_PARAMS) {
  const k = `${cacheNs(P)}|${d}|${paramsKey(P)}|${dataStamp()}`;
  if (!S.cache.has(k)) {
    S.cache.set(k, whr(scope(d), P));
    pruneCache();
  }
  return S.cache.get(k);
}

/* Divisões de cada lutador: cartel, última luta, minutos e cinturões POR categoria. */
export const NONSTD = new Set(['Catch Weight', 'Open Weight', 'Outros']);

export function dm() {
  if (S.dmc && S.dmc.n === S.fg.length) return S.dmc.m;
  const m = new Map();
  for (const f of S.fg) {
    if (f.res === 'nc') continue;
    const mn = mins(f) || 0;
    for (const s of ['a', 'b']) {
      const id = mid(f[s].id);
      if (!m.has(id)) m.set(id, new Map());
      const g = m.get(id), x = g.get(f.div) || {n:0, w:0, l:0, d:0, last:'', tw:0, min:0};
      g.set(f.div, x); x.n++; x.min += mn;
      if (f.date > x.last) x.last = f.date;
      if (f.res === s) { x.w++; if (isTitle(f) && !/interim/i.test(f.tt || '')) x.tw++; } else if (f.res === 'draw') x.d++; else x.l++;
    }
  }
  S.dmc = {n: S.fg.length, m};
  return m;
}

/* divisão atual = roster oficial do UFC (pega quem subiu/desceu de categoria
   antes de estrear nela, ex.: Diego Lopes no peso-leve); sem roster, a da
   luta mais recente em categoria oficial. Principal = a com mais lutas. */
export function divOf(id, main) {
  if (!main) {
    const rd = S.F.get(id)?.roster_div;
    if (rd && !NONSTD.has(rd)) return rd;
  }
  const g = dm().get(id); if (!g) return '';
  let best = '', key = '';
  for (const [d, x] of g) {
    if (NONSTD.has(d)) continue;
    const k = main ? String(x.n).padStart(4, '0') + x.last : x.last;
    if (k > key) { key = k; best = d; }
  }
  return best || [...g.keys()][0];
}

/* Regra estrita de elegibilidade por divisão (fim do Division Leakage):
   - Histórico (hist=true): mínimo de 4 lutas na divisão D (ou >=30 min E >=50% da carreira em D).
   - Atual (hist=false): a divisão do roster oficial manda. Quem mudou de
     categoria entra na nova mesmo sem ter lutado nela ainda (a última luta
     pode ter sido catchweight, que cai em "Outros" e não conta como
     luta na divisão) e sai da antiga, mesmo que o ranking oficial ainda o
     liste lá — a visão "Oficial" mostra o Top 15 como o UFC publica.
     Sem roster_div, vale: ranqueado oficialmente em D, ou lutou em D nos
     últimos 18 meses sem estar ranqueado em outra divisão. */
export function isDivElig(id, dv, hist, totN) {
  if (!dv || dv === 'ALL') return true;
  const g = dm().get(id)?.get(dv);
  if (hist) {
    if (!g) return false;
    const nTot = totN || S.an?.fighters?.[id]?.n || [...(dm().get(id)?.values() || [])].reduce((s, y) => s + y.n, 0) || 1;
    return g.n >= 4 || (g.min >= 30 && g.n / nTot >= 0.5);
  }
  const rd = S.F.get(id)?.roster_div;
  if (rd && !NONSTD.has(rd)) return rd === dv;
  const cut18 = new Date(Date.now() - 1.5 * YR).toISOString().slice(0, 10);
  const rkF = S.urk?.fighters?.[id];
  const offInDiv = rkF && rkF.cur_div === dv && rkF.cur_rank != null;
  if (offInDiv) return true;
  if (!g || g.last < cut18) return false;
  if (rkF && rkF.cur_div && rkF.cur_div !== dv && rkF.cur_rank != null) return false;
  return divOf(id, false) === dv || g.last >= cut18;
}

/* Pontuação histórica ponderada especificamente pela campanha dentro da divisão D */
export function divHs(x, dv) {
  if (!dv || dv === 'ALL') return x.hs;
  const g = dm().get(x.id)?.get(dv);
  if (!g) return -999;
  const sh = g.n / Math.max(x.n, 1);
  const rawD = x.dhs && x.dhs.has(dv) ? x.dhs.get(dv) : x.hs * sh;
  return rawD * (0.55 + 0.45 * sh);
}

/* Curva fisiológica PROVISÓRIA de envelhecimento (após 35/37 anos) e
   inatividade (>14/24 meses). Os coeficientes são uma hipótese de trabalho,
   ainda sem calibração própria fora da amostra — não recalibrar aqui sem
   evidência (a calibração é frente separada). physPen é a fórmula pura,
   compartilhada pela exibição atual e pelo backtest as-of (sem vazamento:
   idade e tempo parado medidos na data da luta, não hoje). */
export function physPen(age, inactM, dv) {
  const age0 = (dv === 'Light Heavyweight' || dv === 'Heavyweight') ? 37 : 35;
  let agePen = 0;
  if (age != null && age > age0) {
    const da = age - age0;
    agePen = 8.5 * da + 1.85 * da * da;
  }
  let layPen = 0;
  if (inactM > 14) layPen = inactM <= 24 ? 2.5 * (inactM - 14) : Math.min(220, 25 + 4.2 * (inactM - 24));
  return +Math.min(550, agePen + layPen).toFixed(1);
}

export function physDecayAt(id, dateStr, {lastMs = 0, div = ''} = {}) {
  const p = S.F.get(id), t = Date.parse(dateStr);
  const dobT = p?.DOB ? Date.parse(p.DOB) : NaN;
  const age = !isNaN(dobT) && !isNaN(t) ? (t - dobT) / YR : null;
  const inactM = lastMs && !isNaN(t) ? Math.max(0, (t - lastMs) / (YR / 12)) : 0;
  return {age: age != null ? +age.toFixed(1) : null, inactM: +inactM.toFixed(1), pen: physPen(age, inactM, div)};
}

export function physDecay(id) {
  const an = S.an?.fighters?.[id];
  /* Snapshot do analytics.py (idade/inatividade na data da base), quando
     existe; sem ele, a mesma fórmula provisória calculada para hoje. */
  if (an && an.phys_pen != null) return {age: an.age, inactM: an.inact_m, pen: an.phys_pen};
  const dv = divOf(id, true);
  const last = an?.last || S.fg.filter(f => f.res !== 'nc' && (mid(f.a.id) === id || mid(f.b.id) === id)).map(f => f.date).sort().at(-1) || '';
  return physDecayAt(id, new Date().toISOString().slice(0, 10), {lastMs: last ? Date.parse(last) : 0, div: dv});
}

/* Peso oficial de competição (lbs) e Prior Físico de Massa Corporal entre categorias */
export const DIV_LBS = {
  "Women's Strawweight": 115, "Strawweight": 115,
  "Women's Flyweight": 125, "Flyweight": 125,
  "Women's Bantamweight": 135, "Bantamweight": 135,
  "Women's Featherweight": 145, "Featherweight": 145,
  "Lightweight": 155, "Welterweight": 170,
  "Middleweight": 185, "Light Heavyweight": 205, "Heavyweight": 255
};

export function lbsOf(id) {
  const d = divOf(id, false) || divOf(id, true), p = S.F.get(id);
  const wBio = p?.Weight ? parseFloat(p.Weight) : NaN;
  if (d === 'Heavyweight' && !isNaN(wBio) && wBio >= 206 && wBio <= 300) return wBio;
  if (DIV_LBS[d]) return DIV_LBS[d];
  if (!isNaN(wBio) && wBio >= 105 && wBio <= 300) return wBio;
  return 170;
}

export function massFromLbs(wA, wB) {
  const diffLbs = wA - wB;
  if (Math.abs(diffLbs) < 3) return {wA, wB, diffLbs: 0, diffKg: 0, pts: 0, mu: 0};
  const pts = 520 * Math.log(wA / wB) + 2.4 * diffLbs;
  return {wA, wB, diffLbs: Math.round(diffLbs), diffKg: +(diffLbs * 0.453592).toFixed(1), pts: Math.round(pts), mu: pts / U};
}

export function massDelta(ia, ib) {
  return massFromLbs(lbsOf(ia), lbsOf(ib));
}

export function holdoutAll(P = CANONICAL_PARAMS) {
  const k = `${cacheNs(P)}|ho|${paramsKey(P)}|${dataStamp()}`;
  if (!S.cache.has(k)) { S.cache.set(k, holdout(scope('ALL'), P)); pruneCache(); }
  return S.cache.get(k);
}

export function holdout(L, P = CANONICAL_PARAMS) {
  if (!L.length) return null;
  const cut = new Date(Date.parse(L.at(-1).date) - 2 * YR).toISOString().slice(0, 10);
  const cur = new Map(whr(L.filter(f => f.date < cut), P).rows.map(x => [x.id, x]));
  let n = 0, ok = 0, ll = 0;
  for (const f of L) {
    if (f.date < cut || f.res === 'draw') continue;
    const A = cur.get(mid(f.a.id)), B = cur.get(mid(f.b.id));
    if (!A || !B || A.n < 3 || B.n < 3) continue;
    const p = 1 / (1 + Math.exp(-(A.cur - B.cur) / U)), pw = f.res === 'a' ? p : 1 - p;
    n++; ok += pw > .5; ll -= Math.log(Math.max(pw, 1e-6));
  }
  return {n, ok, ll, cut};
}

export const att = v => { const m = String(v ?? '').match(/of (\d+)/); return m ? +m[1] : 0; };

export const secs = v => { const m = String(v ?? '').match(/^(\d+):(\d+)$/); return m ? +m[1] * 60 + +m[2] : 0; };

export const mins = f => {
  const r = parseInt(f.round) || 0, m = String(f.time || '').match(/^(\d+):(\d+)$/);
  if (!r || !m) return 0;
  const fm = String(f.fmt || '').match(/\((\d+(?:-\d+)+)\)/);
  let prev = (r - 1) * 5;
  if (fm) { const ls = fm[1].split('-').map(Number); if (r - 1 <= ls.length) prev = ls.slice(0, r - 1).reduce((a, b) => a + b, 0); }
  return prev + +m[1] + +m[2] / 60;
};

export const cls = m => /^(ko|tko)/i.test(m) ? 'KO' : /^sub/i.test(m) ? 'SUB' : /decision/i.test(m) ? 'DEC' : 'OTH';

export const KS = ['KO', 'SUB', 'DEC', 'OTH'];

export const SIGK = ['Head', 'Body', 'Leg', 'Distance', 'Clinch', 'Ground'];

export const blank = () => ({sg:{Head:0,Body:0,Leg:0,Distance:0,Clinch:0,Ground:0}, sgo:{Head:0,Body:0,Leg:0,Distance:0,Clinch:0,Ground:0}, sga:{Head:0,Body:0,Leg:0,Distance:0,Clinch:0,Ground:0}, sgoa:{Head:0,Body:0,Leg:0,Distance:0,Clinch:0,Ground:0}, n:0, min:0, sl:0, sa:0, al:0, aa:0, tdl:0, tda:0, tdo:0, tdoa:0, sub:0, kd:0, kdo:0, ct:0, cto:0, w:0, l:0, W:{KO:0,SUB:0,DEC:0,OTH:0}, Ls:{KO:0,SUB:0,DEC:0,OTH:0}});

export function agg(id, mode) {
  let fs = S.fg.filter(f => f.res !== 'nc' && (mid(f.a.id) === id || mid(f.b.id) === id)).sort((x, y) => x.date < y.date ? -1 : 1);
  if (mode === 'cur') fs = fs.slice(-6);
  const o = blank(); o.n = fs.length;
  for (const f of fs) {
    const me = mid(f.a.id) === id ? 'a' : 'b', op = me === 'a' ? 'b' : 'a', m = mins(f);
    if (f.totals && m) {
      const A = f.totals[me], B = f.totals[op];
      o.min += m;
      o.sl += num(A['Sig. str.']); o.sa += att(A['Sig. str.']);
      o.al += num(B['Sig. str.']); o.aa += att(B['Sig. str.']);
      o.tdl += num(A.Td); o.tda += att(A.Td);
      o.tdo += num(B.Td); o.tdoa += att(B.Td);
      o.sub += num(A['Sub. att']);
      o.kd += num(A.KD); o.kdo += num(B.KD);
      o.ct += secs(A.Ctrl); o.cto += secs(B.Ctrl);
    }
    if (f.sig && f.sig[me] && f.sig[op]) for (const k of SIGK) { o.sg[k] += num(f.sig[me][k]); o.sgo[k] += num(f.sig[op][k]); o.sga[k] += attm(f.sig[me][k]); o.sgoa[k] += attm(f.sig[op][k]); }
    if (f.res !== 'draw') {
      const won = f.res === me;
      (won ? o.W : o.Ls)[cls(f.method)]++;
      won ? o.w++ : o.l++;
    }
  }
  return o;
}

export function league() {
  if (S.lg) return S.lg;
  // Pré-agregado no build_web_data.py (fights_index.json -> S.league).
  // Evita varrer todas as lutas — e baixar chunks — no simulador/Lab.
  if (S.league) return S.lg = S.league;
  const o = {min:0, sl:0, sa:0, tdl:0, tda:0, sub:0, kd:0, ct:0, W:{KO:0,SUB:0,DEC:0,OTH:0}, w:0};
  for (const f of S.fg) {
    if (f.res === 'draw' || f.res === 'nc') continue;
    const m = mins(f);
    if (f.totals && m) {
      o.min += 2 * m;
      for (const s of 'ab') {
        const A = f.totals[s];
        o.sl += num(A['Sig. str.']); o.sa += att(A['Sig. str.']);
        o.tdl += num(A.Td); o.tda += att(A.Td);
        o.sub += num(A['Sub. att']); o.kd += num(A.KD); o.ct += secs(A.Ctrl);
      }
    }
    o.W[cls(f.method)]++; o.w++;
  }
  return S.lg = o;
}

export function rates(o, G) {
  if (!G.min || !G.sa) return null;
  const k = 20, m = o.min, pm = (x, g) => (x + g * k) / (m + k);
  const gs = G.sl / G.min, gt = G.tdl / G.min, pa = G.sl / G.sa, ta = G.tdl / Math.max(G.tda, 1), gc = G.ct / 60 / G.min, gf = (G.W.KO + G.W.SUB) / Math.max(G.w, 1);
  return {
    sl: pm(o.sl, gs), ab: pm(o.al, gs),
    acc: (o.sl + pa * 40) / (o.sa + 40), def: 1 - (o.al + pa * 40) / (o.aa + 40),
    td: 15 * pm(o.tdl, gt), tdab: 15 * pm(o.tdo, gt),
    tdacc: (o.tdl + ta * 5) / (o.tda + 5), tddef: 1 - (o.tdo + ta * 5) / (o.tdoa + 5),
    sub: 15 * pm(o.sub, G.sub / G.min), kd: 15 * pm(o.kd, G.kd / G.min), kda: 15 * pm(o.kdo, G.kd / G.min),
    ctl: pm(o.ct / 60, gc), cta: pm(o.cto / 60, gc),
    fin: (o.W.KO + o.W.SUB + gf * 3) / (o.w + 3), gs, gt15: 15 * gt, gc
  };
}

export function meth(att, def, G) {
  const tot = KS.reduce((s, k) => s + G.W[k], 0) || 1;
  const sh = Object.fromEntries(KS.map(k => [k, (G.W[k] + 1) / (tot + 4)]));
  const v = Object.fromEntries(KS.map(k => [k, ((att.W[k] + 5 * sh[k]) / (att.w + 5)) * ((def.Ls[k] + 5 * sh[k]) / (def.l + 5)) / sh[k]]));
  const z = KS.reduce((s, k) => s + v[k], 0);
  return Object.fromEntries(KS.map(k => [k, v[k] / z]));
}

/* ---------- Pre-fight stats model ---------- */
export const FN = [
  ['Elo rating', 'Nota Elo'],
  ['Experience (log fights)', 'Experiência (log de lutas)'],
  ['Age', 'Idade'],
  ['Reach', 'Envergadura'],
  ['Height', 'Altura'],
  ['Southpaw', 'Canhoto'],
  ['Layoff (years)', 'Tempo parado (anos)'],
  ['Recent form (last 3)', 'Forma recente (últimas 3)'],
  ['Strike differential / min', 'Diferencial de golpes / min'],
  ['Takedowns / 15 min', 'Quedas / 15 min']
];

export const inch = s => {
  const m = String(s || '').match(/(\d+)'\s*(\d+)/);
  if (m) return +m[1] * 12 + +m[2];
  const r = String(s || '').match(/(\d+)/);
  return r ? +r[1] : null;
};

export const hash = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return h & 1; };

export function feat(X, id, date) {
  const p = S.F.get(id) || {}, t = Date.parse(date), b = Date.parse(p.DOB), rc = inch(p.Reach), ht = inch(p.Height), k = 20;
  let ageVal = null;
  if (!isNaN(b)) {
    const rawAge = (t - b) / YR, dv = X.div || '';
    const prime = /light heavy|heavy/i.test(dv) ? 33.0 : /lightweight|welter|middle/i.test(dv) ? 30.5 : 29.5;
    ageVal = (rawAge - prime + 30.0) / 10;
  }
  return [
    (X.elo - 1500) / 400, Math.log(1 + X.n), ageVal,
    rc == null ? null : rc / 10, ht == null ? null : ht / 10, /south/i.test(p.STANCE || '') ? 1 : 0,
    X.last ? Math.min(2, (t - X.last) / YR) : null,
    X.rec.length ? X.rec.slice(-3).reduce((s, v) => s + v, 0) / Math.min(3, X.rec.length) : .5,
    (X.sl - X.al) / (X.min + k), 15 * X.td / (X.min + k)
  ];
}

export function pre() {
  if (S.pf && S.pf.stamp === dataStamp()) return S.pf;
  const st = new Map(), rows = [];
  const g = id => st.get(id) || (st.set(id, {elo:1500, n:0, last:0, rec:[], min:0, sl:0, al:0, td:0}), st.get(id));
  const L = S.fg.filter(f => f.res !== 'nc').slice().sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : (y.ord || 0) - (x.ord || 0));
  for (const f of L) {
    const ia = mid(f.a.id), ib = mid(f.b.id);
    if (ia === ib) continue;
    const A = g(ia), B = g(ib), fa = feat(A, ia, f.date), fb = feat(B, ib, f.date);
    if (f.res !== 'draw') {
      const fl = hash(f.id), X = fl ? B : A, Y = fl ? A : B, u = fl ? fb : fa, v = fl ? fa : fb;
      /* div/lx/ly/dvx/dvy são o contexto PRÉ-luta (antes de atualizar o
         estado): permitem montar no backtest a mesma probabilidade exibida
         (physDecay as-of + massa) sem usar divisão/roster do futuro. */
      rows.push({x: u.map((a, i) => a == null || v[i] == null ? 0 : a - v[i]), y: (f.res === 'a') !== (fl === 1) ? 1 : 0, date:f.date, nx:X.n, ny:Y.n, ix: fl ? ib : ia, iy: fl ? ia : ib, fid:f.id, div:f.div, lx:X.last || 0, ly:Y.last || 0, dvx:X.div || '', dvy:Y.div || ''});
    }
    const s = f.res === 'draw' ? .5 : f.res === 'a' ? 1 : 0, e = 1 / (1 + 10 ** ((B.elo - A.elo) / 400)), m = mins(f), t = Date.parse(f.date);
    A.elo += 28 * (s - e); B.elo -= 28 * (s - e);
    for (const [X, sd, od, r] of [[A, 'a', 'b', s], [B, 'b', 'a', 1 - s]]) {
      X.n++; X.last = t; X.rec.push(r); X.div = f.div;
      const ft = featOf(f);
      if (ft && hasStats(f) && m) {
        // ft = [sl_a, al_a, td_a, sl_b, al_b, td_b, ...] (model_features.json)
        X.min += m; X.sl += ft[sd === 'a' ? 0 : 3]; X.al += ft[sd === 'a' ? 1 : 4]; X.td += ft[sd === 'a' ? 2 : 5];
      } else if (f.totals && m) {
        X.min += m; X.sl += num(f.totals[sd]['Sig. str.']); X.al += num(f.totals[od]['Sig. str.']); X.td += num(f.totals[sd].Td);
      }
    }
  }
  return S.pf = {rows, st, stamp: dataStamp()};
}

export function inv(M) {
  const n = M.length, A = M.map((r, i) => [...r, ...Array.from({length:n}, (_, j) => +(i === j))]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]];
    const d = A[i][i] || 1e-12;
    for (let j = 0; j < 2 * n; j++) A[i][j] /= d;
    for (let r = 0; r < n; r++) if (r !== i) {
      const f = A[r][i];
      if (f) for (let j = 0; j < 2 * n; j++) A[r][j] -= f * A[i][j];
    }
  }
  return A.map(r => r.slice(n));
}

export function fitLR(rows, cols, lam = 1) {
  const k = cols.length, sd = cols.map(c => Math.sqrt(rows.reduce((s, r) => s + r.x[c] ** 2, 0) / rows.length) || 1), b = new Array(k).fill(0);
  let H;
  for (let it = 0; it < 30; it++) {
    const g = new Array(k).fill(0);
    H = Array.from({length:k}, () => new Array(k).fill(0));
    for (const r of rows) {
      const x = cols.map((c, j) => r.x[c] / sd[j]);
      let z = 0;
      for (let j = 0; j < k; j++) z += b[j] * x[j];
      const p = sg(z), w = p * (1 - p);
      for (let j = 0; j < k; j++) {
        g[j] += (r.y - p) * x[j];
        for (let l = 0; l < k; l++) H[j][l] += w * x[j] * x[l];
      }
    }
    for (let j = 0; j < k; j++) { g[j] -= lam * b[j]; H[j][j] += lam; }
    const Hi = inv(H);
    let mx = 0;
    for (let j = 0; j < k; j++) {
      let d = 0;
      for (let l = 0; l < k; l++) d += Hi[j][l] * g[l];
      b[j] += d; mx = Math.max(mx, Math.abs(d));
    }
    if (mx < 1e-6) break;
  }
  const Hi = inv(H);
  return {b, sd, cols, se: b.map((_, j) => Math.sqrt(Math.max(Hi[j][j], 0)))};
}

export const predLR = (m, r) => sg(m.cols.reduce((z, c, j) => z + m.b[j] * r.x[c] / m.sd[j], 0));

export const evl = (ps, ys) => {
  let ok = 0, ll = 0, br = 0;
  ps.forEach((p, i) => {
    const y = ys[i];
    ok += (p > .5) === (y === 1);
    ll -= Math.log(Math.max(y ? p : 1 - p, 1e-6));
    br += (p - y) ** 2;
  });
  return {acc: ok / ps.length, ll: ll / ps.length, br: br / ps.length};
};

/* Montagem EXATA da probabilidade exibida (probs/pbest), num lugar só:
   o backtest do Lab chama esta mesma função, então ele avalia o que a tela
   mostra — physDecay, massa, incerteza WHR e encolhimento de provisório
   incluídos — e não uma versão simplificada dos modelos crus.
   a/b: {mu, v} na escala logística do WHR já com a penalidade física
   descontada de mu (ver rt()); pdA/pdB: physDecay de cada um; md: massa. */
export function combineProbs({a, b, pdA, pdB, md, x, mE, mF, prov = false}) {
  const s2 = a.v + b.v;
  // Elo puro (mE) não tem feature de idade/inatividade: recebe pd completo + md em escala /400.
  const xE = [...x];
  xE[0] += ((pdB.pen - pdA.pen) * 0.85 + md.pts) / 400;
  // Stats (mF) JÁ inclui idade (x[2]) e tempo parado (x[6]), que cobrem ~110 pts iniciais;
  // aplicamos só o excesso não-linear (veteranos 42+ / aposentadoria >24m) sem duplicar idade nem md.
  const xS = [...x];
  xS[0] += (Math.max(0, pdB.pen - 110) - Math.max(0, pdA.pen - 110)) * 0.65 / 400;
  const ps0 = Math.min(1 - 1e-6, Math.max(1e-6, predLR(mF, {x: xS})));
  const pW = sg((a.mu - b.mu + md.mu) / Math.sqrt(1 + Math.PI * s2 / 8));
  const pS = sg((Math.log(ps0 / (1 - ps0)) + md.mu) / (prov ? 1.18 : 1));
  const pE = predLR(mE, {x: xE});
  return {pE, pW, pS, pB: (pW + pS) / 2};
}

/* Pesos PRÉ-DEFINIDOS das combinações comparadas no Lab. Não são otimizados
   no período avaliado: mudar qualquer um exige revalidar num período novo,
   senão a comparação vira seleção no próprio teste. */
export const BLEND_WEIGHTS = Object.freeze({stats: 0.6, whr: 0.4});

/* Backtest walk-forward da probabilidade montada num período [startMs, endMs):
   - Elo/Stats (mE/mF) treinados só com lutas anteriores ao período;
   - WHR reajustado em snapshots semestrais a partir do início do período,
     usando só lutas anteriores a cada snapshot (como no Lab original);
   - physDecay as-of na data da luta (idade/tempo parado de então) e massa
     pela divisão pré-luta — nunca roster/idade/inatividade de hoje;
   - população: lutadores estabelecidos (3+ lutas prévias cada e presentes
     no snapshot WHR). Estreantes/provisórios ficam fora porque o prior de
     estreia exibido usa snapshot atual (cards/record), que vazaria o futuro
     numa avaliação histórica; a limitação é declarada na UI.
   Devolve as probabilidades montadas por luta, na orientação de pre(). */
export function mountedBacktest(rows, sc, startMs, endMs, mE, mF) {
  const est = r => r.nx >= 3 && r.ny >= 3;
  const Wk = [], out = [];
  let nonstd = 0;
  for (const r of rows) {
    const t = Date.parse(r.date);
    if (t < startMs || t >= endMs || !est(r)) continue;
    const k = Math.min(3, Math.floor((t - startMs) / (.5 * YR)));
    if (!Wk[k]) {
      const snap = new Date(startMs + k * .5 * YR).toISOString().slice(0, 10);
      Wk[k] = whr(sc.filter(f => f.date < snap), CANONICAL_PARAMS).RM;
    }
    const A = Wk[k].get(r.ix), B = Wk[k].get(r.iy);
    if (!A || !B || A.n < 3 || B.n < 3) continue;
    const pdA = physDecayAt(r.ix, r.date, {lastMs: r.lx, div: r.dvx});
    const pdB = physDecayAt(r.iy, r.date, {lastMs: r.ly, div: r.dvy});
    const sameDiv = r.div && !NONSTD.has(r.div);
    if (!sameDiv) nonstd++;
    const md = sameDiv
      ? {wA: DIV_LBS[r.div] || 170, wB: DIV_LBS[r.div] || 170, diffLbs: 0, diffKg: 0, pts: 0, mu: 0}
      : massFromLbs(DIV_LBS[r.dvx] || 170, DIV_LBS[r.dvy] || 170);
    const rtAt = (row, pd) => ({
      mu: row.ln.r - pd.pen / U,
      v: row.ln.vr + (CANONICAL_PARAMS.vol / U) ** 2 * Math.max(0, (t - Date.parse(row.ln.dt)) / YR)
    });
    out.push({y: r.y, date: r.date, ...combineProbs({a: rtAt(A, pdA), b: rtAt(B, pdB), pdA, pdB, md, x: r.x, mE, mF, prov: false})});
  }
  return {rows: out, nonstd};
}

const logit = p => Math.log(Math.min(1 - 1e-6, Math.max(1e-6, p)) / (1 - Math.min(1 - 1e-6, Math.max(1e-6, p))));

export function mountedMetrics(bt, selected) {
  const ys = bt.rows.map(r => r.y);
  const pick = {Elo: r => r.pE, WHR: r => r.pW, Stats: r => r.pS, Blend: r => r.pB};
  const defs = [
    ['Coin flip', () => .5],
    ['Elo', pick.Elo], ['WHR', pick.WHR], ['Stats', pick.Stats], ['Blend', pick.Blend],
    ['Weighted', r => BLEND_WEIGHTS.stats * r.pS + BLEND_WEIGHTS.whr * r.pW],
    ['LogitBlend', r => sg((logit(r.pS) + logit(r.pW)) / 2)],
    ...(selected && pick[selected] ? [['Best', pick[selected]]] : [])
  ];
  return defs.map(([n, fn]) => { const p = bt.rows.map(fn); return {n, p, ...evl(p, ys)}; });
}

/* Lab canônico (imune a S.P/localStorage).
   Desenho temporal em dois níveis, sem seleção no próprio teste:
   - período interno [corte-4a, corte-2a): modelos treinados antes dele;
     é SÓ aqui que se escolhe o modelo "best" exibido (★/pbest);
   - período externo [corte-2a, hoje): modelos retreinados com tudo antes
     dele (como os exibidos) e avaliados uma única vez, inclusive o pbest
     já selecionado no interno e as combinações de peso pré-definido.
   O vencedor do período externo é apenas descritivo: trocar a seleção por
   ele contaminaria a avaliação. Coeficientes manuais da montagem
   (physDecay provisório, 0,85/0,65/110, massa) NÃO foram calibrados neste
   desenho — são hipótese anterior, declarada na UI. */
export function lab() {
  const key = `canon|lab|${paramsKey()}|${dataStamp()}`;
  if (S.lab && S.lab.key === key) return S.lab;
  const {rows} = pre();
  if (!rows.length) return S.lab = {key, none:true};
  const lastMs = Date.parse(rows.at(-1).date);
  const c0 = lastMs - 2 * YR, cut = new Date(c0).toISOString().slice(0, 10);
  const cIn = c0 - 2 * YR, cutIn = new Date(cIn).toISOString().slice(0, 10);
  const est = r => r.nx >= 3 && r.ny >= 3;
  const tr = rows.filter(r => r.date < cut && est(r));
  const trIn = rows.filter(r => r.date < cutIn && est(r));
  if (tr.length < 200 || trIn.length < 200) return S.lab = {key, none:true};
  const sc = scope('ALL');
  const mE = fitLR(tr, [0]), mF = fitLR(tr, FN.map((_, i) => i));
  const mEIn = fitLR(trIn, [0]), mFIn = fitLR(trIn, FN.map((_, i) => i));
  const btIn = mountedBacktest(rows, sc, cIn, c0, mEIn, mFIn);
  const bt = mountedBacktest(rows, sc, c0, lastMs + 864e5, mE, mF);
  if (bt.rows.length < 30 || btIn.rows.length < 30) return S.lab = {key, none:true};
  const inner = mountedMetrics(btIn, null).filter(m => ['Elo', 'WHR', 'Stats', 'Blend'].includes(m.n));
  const best = inner.slice().sort((a, b) => a.ll - b.ll)[0].n;
  const MS = mountedMetrics(bt, best);
  const outerBest = MS.filter(m => ['Elo', 'WHR', 'Stats', 'Blend'].includes(m.n)).slice().sort((a, b) => a.ll - b.ll)[0].n;
  const bestRow = MS.find(m => m.n === 'Best');
  const bins = Array.from({length:10}, () => ({s:0, y:0, n:0}));
  bestRow.p.forEach((p, i) => { const b = Math.min(9, Math.floor(p * 10)); bins[b].s += p; bins[b].y += bt.rows[i].y; bins[b].n++; });
  return S.lab = {key, cut, cutIn, M:MS, inner, best, outerBest, bins, mF, mE,
    n: bt.rows.length, ntr: tr.length, nIn: btIn.rows.length, ntrIn: trIn.length, nonstd: bt.nonstd};
}

/* ---------- Extras ---------- */
export const STD = ['Strawweight', 'Flyweight', 'Bantamweight', 'Featherweight', 'Lightweight', 'Welterweight', 'Middleweight', 'Light Heavyweight', 'Heavyweight', "Women's Strawweight", "Women's Flyweight", "Women's Bantamweight", "Women's Featherweight"];

export const lastName = n => String(n || '').trim().split(/\s+/).pop();

export function debutPrior(id, boutDiv) {
  const est = S.cdj?.est?.[id];
  let elo0 = est && typeof est[4] === 'number' ? est[4] : null;
  if (elo0 == null) {
    const rec = String(S.F.get(id)?.record || '').match(/(\d+)-(\d+)/);
    const w = rec ? +rec[1] : 0, l = rec ? +rec[2] : 0;
    const wr = (w + 3) / (w + l + 5);
    elo0 = Math.max(1425, Math.min(1525, 1455 + 65 * (wr - 0.5) + Math.min(20, Math.log(1 + w + l) * 7)));
  }
  const pd = physDecay(id);
  return {
    rt: {mu: (elo0 - 1500) / U - pd.pen / U, v: 0.85, pd, prov: true},
    st: {elo: elo0, n: 0, last: 0, rec: [], min: 0, sl: 0, al: 0, td: 0, div: boutDiv || divOf(id, false) || ''}
  };
}

export function probs(ia, ib, boutDiv) {
  const R = lab();
  if (!R || R.none) return null;
  if (!S.F.has(ia) && !S.F.has(ib)) return null;
  const E = getE('ALL'), st = pre().st;
  let a = rt(ia, E, 'cur'), b = rt(ib, E, 'cur'), A = st.get(ia), B = st.get(ib);
  const prov = !a || !b || !A || !B;
  if (!a || !A) { const dA = debutPrior(ia, boutDiv); a = a || dA.rt; A = A || dA.st; }
  if (!b || !B) { const dB = debutPrior(ib, boutDiv); b = b || dB.rt; B = B || dB.st; }
  const sameDiv = boutDiv && !NONSTD.has(boutDiv);
  const md = sameDiv ? {wA: DIV_LBS[boutDiv] || lbsOf(ia), wB: DIV_LBS[boutDiv] || lbsOf(ib), diffLbs: 0, diffKg: 0, pts: 0, mu: 0} : massDelta(ia, ib);
  const pdA = physDecay(ia), pdB = physDecay(ib);
  const t = new Date().toISOString().slice(0, 10), fa = feat(A, ia, t), fb = feat(B, ib, t);
  const x = fa.map((v, i) => v == null || fb[i] == null ? 0 : v - fb[i]);
  /* Mesma montagem avaliada no backtest do Lab (combineProbs); a seleção
     R.best vem do período interno, não do período avaliado. Provisório
     (estreante/sem nota) usa Blend por regra fixa, fora da população do
     backtest — limitação declarada no Lab. */
  return {...combineProbs({a, b, pdA, pdB, md, x, mE: R.mE, mF: R.mF, prov}), best: prov ? 'Blend' : R.best, prov};
}

export const pbest = o => ({Elo:o.pE, WHR:o.pW, Stats:o.pS, Blend:o.pB})[o.best];

/* ---------- Eventos futuros: scorecard ao vivo, Raio-X inline e cabeçalho do acordeão ---------- */
export const RD_OPTS = [[2, 'A 10-8'], [1, 'A 10-9'], [0, '10-10'], [-1, 'B 10-9'], [-2, 'B 10-8']];

export const rdTot = v => { let a = 0, b = 0, n = 0; for (const x of v || []) { if (x == null) continue; n++; a += 10 - (x < 0 ? -x : 0); b += 10 - (x > 0 ? x : 0); } return {a, b, n}; };

export async function ensureCards() { if (S.cdj === undefined) S.cdj = await fetchJson('cards'); return S.cdj; }

export function scoreBase() {
  const rs = []; let pend = 0;
  for (const L of Object.values(S.me.log)) {
    if (!L.a) continue;
    const t = Date.parse(L.date);
    const f = S.fg.find(f => f.res !== 'nc' && f.res !== 'draw' && Math.abs(Date.parse(f.date) - t) <= 3 * 864e5 && ((mid(f.a.id) === L.a && mid(f.b.id) === L.b) || (mid(f.a.id) === L.b && mid(f.b.id) === L.a)));
    if (!f) { pend++; continue; }
    rs.push({L, y: (mid(f.a.id) === L.a) === (f.res === 'a') ? 1 : 0});
  }
  let h = `<p class="mu sm">${T('Predictions are frozen the first time you open an upcoming card, before the event, and scored when the result arrives. Your picks are scored too.', 'As previsões são congeladas na primeira vez que você abre um card futuro, antes do evento, e pontuadas quando o resultado chega. Seus palpites também são pontuados.')}</p>`;
  if (!rs.length) return h + `<p class="mu sm">${T('No resolved predictions yet', 'Nenhuma previsão resolvida ainda')}. ${pend} ${T('pending', 'pendentes')}.</p>`;
  const row = (n, ps, ys) => { const e = evl(ps, ys); return `<div class="tb"><span>${n}</span><span>${ys.length}</span><span>${pc(e.acc)}</span><span>${e.ll.toFixed(3)}</span></div>`; };
  const wp = rs.filter(r => r.L.pE != null);
  h += `<div class="tb hd"><span>${T('Who', 'Quem')}</span><span>n</span><span>${T('Accuracy', 'Acerto')}</span><span>Log-loss</span></div>`;
  if (wp.length) for (const [n, k] of [['Elo', 'pE'], ['WHR', 'pW'], [T('Stats', 'Estatísticas'), 'pS'], [T('Blend', 'Combinado'), 'pB']]) h += row(n, wp.map(r => r.L[k]), wp.map(r => r.y));
  const mine = rs.filter(r => r.L.pick);
  if (mine.length) {
    const ok = mine.filter(r => (r.L.pick === 'a') === (r.y === 1)).length, bw = mine.filter(r => r.L.pE != null);
    h += `<div class="tb best"><span>${T('You', 'Você')}</span><span>${mine.length}</span><span>${pc(ok / mine.length)}</span><span>—</span></div>`;
    if (bw.length) {
      const ok2 = bw.filter(r => ((pbest({...r.L})) > .5) === (r.y === 1)).length;
      h += `<div class="tb"><span>${T('Best model, same fights', 'Melhor modelo, mesmas lutas')}</span><span>${bw.length}</span><span>${pc(ok2 / bw.length)}</span><span></span></div>`;
    }
  }
  return h + `<p class="mu sm">${pend} ${T('still pending', 'ainda pendentes')}.</p>`;
}

export function scoreHtml() { return scoreBase() + rdsScoreHtml(); }

export function rdsScoreHtml() {
  const rows = [];
  for (const L of Object.values(S.me.log)) {
    if (!L.rds || !L.rds.some(v => v != null) || !L.a) continue;
    const t = Date.parse(L.date);
    const f = S.fg.find(f => f.res !== 'nc' && f.res !== 'draw' && /decision/i.test(f.method || '') && Math.abs(Date.parse(f.date) - t) <= 3 * 864e5 && ((mid(f.a.id) === L.a && mid(f.b.id) === L.b) || (mid(f.a.id) === L.b && mid(f.b.id) === L.a)));
    if (f) rows.push({L, f});
  }
  if (!rows.length) return '';
  const D = S.dd, order = (D && D.model && D.model.judge_order) || 'listed', RE = /([^\d,.;:]+?)\s*(\d{2})\s*-\s*(\d{2})/g;
  let agree = 0, tot = 0;
  const lines = rows.map(({L, f}) => {
    const win = mid((f.res === 'a' ? f.a : f.b).id), ws = win === L.a, t = rdTot(L.rds), pw = ws ? t.a : t.b, pl = ws ? t.b : t.a, nmw = esc(S.F.get(win)?.name || win);
    const cards = []; RE.lastIndex = 0; let m;
    while ((m = RE.exec(f.detail || ''))) { const x = +m[2], y = +m[3]; if (x >= 20 && x <= 50 && y >= 20 && y <= 50 && Math.abs(x - y) <= 5) cards.push(order === 'winner_first' ? [x, y] : f.res === 'a' ? [x, y] : [y, x]); }
    const rs = D && D.fights && D.fights[f.id] ? D.fights[f.id][4] : null, vw = L.rds.map(v => v == null ? null : ws ? v : -v);
    let ag = 0, nn = 0;
    if (rs) vw.forEach((v, i) => { if (v == null || rs[i] == null) return; nn++; ag += Math.sign(v) === (rs[i] > .15 ? 1 : rs[i] < -.15 ? -1 : 0) ? 1 : 0; });
    agree += ag; tot += nn;
    return `<div class="h" style="grid-template-columns:1fr"><span><b>${nmw}</b> ${T('won by decision', 'venceu por decisão')} (${esc(f.method)}). ${T('You', 'Você')}: <b>${pw}-${pl}</b> ${pw > pl ? T('for the winner', 'para o vencedor') : pw < pl ? T('for the loser', 'para o perdedor') : T('even', 'empatado')}.
      ${cards.length ? `${T('Judges', 'Juízes')}: ${cards.map(([x, y]) => x + '-' + y).join(', ')}.` : ''} ${rs ? `${T('Model agrees with you in', 'O modelo concorda com você em')} ${ag}/${nn} ${T('rounds', 'rounds')}.` : ''}</span></div>`;
  }).join('');
  return `<h3 style="margin:.9rem 0 .3rem">${T('Your round-by-round scorecards', 'Seus scorecards round a round')}</h3>${lines}${tot ? `<p class="mu sm">${T('Overall agreement with the stats model', 'Concordância geral com o modelo de estatísticas')}: ${agree}/${tot} ${T('rounds', 'rounds')} (${pc(agree / tot)}).</p>` : ''}`;
}

export function p4p(hist, P = CANONICAL_PARAMS) {
  const cut = P.act ? new Date(Date.now() - P.act * YR).toISOString().slice(0, 10) : '', pools = new Map(), out = [];
  for (const x of getE('ALL', P).rows) {
    if (x.n < P.min || (!hist && cut && x.last < cut)) continue;
    const d = divOf(x.id, hist);              /* atual: onde luta hoje; histórico: onde fez a carreira */
    if (!STD.includes(d) || !isDivElig(x.id, d, hist, x.n)) continue;
    if (!pools.has(d)) pools.set(d, []);
    pools.get(d).push(x);
  }
  for (const [d, rs] of pools) {
    if (rs.length < 8) continue;
    const v = x => hist ? x.hs : (x.cur - physDecay(x.id).pen), mu = rs.reduce((a, x) => a + v(x), 0) / rs.length;
    const sd = Math.sqrt(rs.reduce((a, x) => a + (v(x) - mu) ** 2, 0) / rs.length) || 1;
    for (const x of rs) out.push({...x, v: (v(x) - mu) / sd, div: d});
  }
  return out.sort((a, b) => b.v - a.v);
}

export function h2hBase(q) {
  const ia = q.a, ib = q.b, has = (f, id) => mid(f.a.id) === id || mid(f.b.id) === id;
  const res = (f, id) => f.res === 'draw' ? 'D' : f.res === 'nc' ? 'NC' : ((mid(f.a.id) === id) === (f.res === 'a') ? 'W' : 'L');
  const direct = S.fg.filter(f => has(f, ia) && has(f, ib)).sort((x, y) => x.date < y.date ? -1 : 1);
  const opp = id => {
    const m = new Map();
    for (const f of S.fg) if (has(f, id) && f.res !== 'nc') {
      const o = mid(f.a.id) === id ? mid(f.b.id) : mid(f.a.id);
      if (o !== ia && o !== ib) { if (!m.has(o)) m.set(o, []); m.get(o).push(res(f, id)); }
    }
    return m;
  };
  const oa = opp(ia), ob = opp(ib), com = [...oa.keys()].filter(k => ob.has(k)).slice(0, 8);
  if (!direct.length && !com.length) return '';
  return `<h2>${T('Head-to-head and common opponents', 'Confronto direto e adversários em comum')}</h2><div class="card" style="padding:.8rem 1.1rem">
  ${direct.map(f => `<p style="margin:.3rem 0"><a style="color:var(--gd)" href="#/event/${f.ev}/${f.id}">${fmt(f.date)}</a> ${esc(S.F.get(ia)?.name)} ${res(f, ia) === 'W' ? T('won', 'venceu') : res(f, ia) === 'L' ? T('lost', 'perdeu') : T('drew', 'empatou')}, ${esc(f.method)} ${f.round ? 'R' + esc(f.round) : ''}</p>`).join('')}
  ${com.map(k => `<div class="sr"><span style="color:var(--gd)">${oa.get(k).join(' ')}</span><span class="lb">${esc(S.F.get(k)?.name || k)}</span><span style="color:var(--cb)">${ob.get(k).join(' ')}</span></div>`).join('')}
  <p class="mu sm">${T('Weak evidence: styles, eras and weight classes differ ("MMA math"). It is shown for context and is not used in any probability.', 'Evidência fraca: estilos, épocas e categorias diferem ("matemática do MMA"). Serve de contexto e não entra em nenhuma probabilidade.')}</p></div>`;
}

/* ---------- MMA Math: menor cadeia de vitórias entre dois lutadores (busca em largura) ---------- */
export const MM = {fin: false, a: '', b: '', G: {}};

export const mmShort = m => /^(ko|tko)/i.test(m || '') ? 'KO' : /^sub/i.test(m || '') ? 'SUB' : /decision/i.test(m || '') ? 'DEC' : esc(m || '?');

export function mmGraph(onlyFin) {
  const key = onlyFin ? 'f' : 'a', c = MM.G[key];
  if (c && c.n === S.fg.length) return c.g;
  const g = new Map();
  for (const f of S.fg) {
    if (f.res !== 'a' && f.res !== 'b') continue;
    if (onlyFin && !/^(ko|tko|sub)/i.test(f.method || '')) continue;
    const w = mid((f.res === 'a' ? f.a : f.b).id), l = mid((f.res === 'a' ? f.b : f.a).id);
    if (w === l) continue;
    if (!g.has(w)) g.set(w, new Map());
    const m = g.get(w), old = m.get(l);
    if (!old || f.date > old.date) m.set(l, f);        /* várias lutas do mesmo par: vale a mais recente */
  }
  MM.G[key] = {n: S.fg.length, g};
  return g;
}

export function mmaMath(ia, ib, onlyFin) {
  const g = mmGraph(onlyFin), path = (a, b) => {
    const par = new Map([[a, null]]); let fr = [a];
    for (let d = 0; d < 6 && fr.length && !par.has(b); d++) {
      const nx = [];
      for (const u of fr) for (const [v, f] of g.get(u) || []) if (!par.has(v)) { par.set(v, [u, f]); nx.push(v); }
      fr = nx;
    }
    if (!par.has(b)) return null;
    const out = []; for (let v = b; par.get(v); v = par.get(v)[0]) out.unshift([par.get(v)[0], v, par.get(v)[1]]);
    return out;
  };
  return {a2b: path(ia, ib), b2a: path(ib, ia)};
}

export function mmLine(p) {
  if (!p) return null;
  return `${esc(S.F.get(p[0][0])?.name || p[0][0])} ` + p.map(([u, v, f]) => `&gt; ${esc(S.F.get(v)?.name || v)} <span class="mu sm">(${mmShort(f.method)}${f.round ? ' R' + esc(f.round) : ''}, ${esc((f.date || '').slice(0, 4))})</span>`).join(' ');
}

export function mmInner() {
  const r = mmaMath(MM.a, MM.b, MM.fin), n = id => esc(S.F.get(id)?.name || id);
  const row = (x, y, p) => `<p style="margin:.4rem 0"><b>${n(x)} → ${n(y)}</b> <span class="mu sm">${p ? '(' + p.length + ' ' + (p.length === 1 ? T('step', 'elo') : T('steps', 'elos')) + ')' : ''}</span><br>${p ? mmLine(p) : `<span class="mu">${T('no chain of wins within 6 steps', 'nenhuma cadeia de vitórias em até 6 elos')}${MM.fin ? ' ' + T('(try “All wins”)', '(tente “Todas as vitórias”)') : ''}</span>`}</p>`;
  return row(MM.a, MM.b, r.a2b) + row(MM.b, MM.a, r.b2a);
}

export function mmTog(fin) {
  MM.fin = !!fin;
  const b = document.getElementById('mmb'); if (b) b.innerHTML = mmInner();
  const x = document.getElementById('mmall'), y = document.getElementById('mmfin'); if (x) x.className = 'pk' + (MM.fin ? '' : ' on'); if (y) y.className = 'pk' + (MM.fin ? ' on' : '');
}

export function mmaMathHtml(ia, ib) {
  if (!ia || !ib || ia === ib) return '';
  if (S.fg.some(f => (mid(f.a.id) === ia && mid(f.b.id) === ib) || (mid(f.a.id) === ib && mid(f.b.id) === ia))) return '';   /* já lutaram: o confronto direto já aparece acima */
  MM.a = ia; MM.b = ib;
  return `<h2>MMA Math</h2><div class="card" style="padding:.8rem 1.1rem"><p class="mu sm" style="margin-top:0">${T('Shortest chain of wins between them (up to 6 links).', 'Menor cadeia de vitórias entre eles (até 6 elos).')}</p>
  <div class="acts"><button id="mmall" class="pk${MM.fin ? '' : ' on'}" onclick="mmTog(false)">${T('All wins', 'Todas as vitórias')}</button><button id="mmfin" class="pk${MM.fin ? ' on' : ''}" onclick="mmTog(true)">${T('KO/SUB only', 'Só KO/SUB')}</button></div>
  <div id="mmb">${mmInner()}</div><p class="mu sm">${T('A chain of wins is not a prediction: styles, weight classes and years pass between the links.', 'Uma cadeia de vitórias não é previsão: estilos, categorias e anos passam entre os elos.')}</p></div>`;
}

export function h2hHtml(q) { return h2hBase(q) + mmaMathHtml(q.a, q.b); }

export function slopeCal() {
  const P = pre(); if (S._sl && S._sl.n === P.rows.length) return S._sl.c;
  let c = Math.LN10; const R = P.rows.filter(r => r.nx >= 3 && r.ny >= 3);
  for (let i = 0; i < 14 && R.length > 100; i++) { let g = 0, h = 0; for (const r of R) { const p = sg(c * r.x[0]); g += (r.y - p) * r.x[0]; h += p * (1 - p) * r.x[0] ** 2; } if (!h) break; const d = g / h; c += d; if (Math.abs(d) < 1e-6) break; }
  S._sl = {n: P.rows.length, c}; return c;
}

export const ORIG = {TUF: 'The Ultimate Fighter', RTU: 'Road to UFC', DWCS: "Dana White's Contender Series", WEC: 'WEC', PRIDE: 'PRIDE', Strikeforce: 'Strikeforce'};

export const originLabel = p => p && p.origin ? (ORIG[p.origin] || p.origin) : '-';   // só existe quando o evento de estreia prova

export const artsOf = p => (p && Array.isArray(p.base_arts) ? p.base_arts : []).join(', ');

export function tapeExtra(A, B) {
  const r = [];
  if (A.leg_reach || B.leg_reach) r.push(sr(T('Leg reach', 'Alcance de perna'), esc(A.leg_reach || '-'), esc(B.leg_reach || '-')));
  if (A.style || B.style) r.push(sr(T('Fighting style', 'Estilo base'), esc(A.style || '-'), esc(B.style || '-')));
  if (A.hometown || B.hometown) r.push(sr(T('Hometown', 'Cidade natal'), esc(A.hometown || '-'), esc(B.hometown || '-')));
  if (artsOf(A) || artsOf(B)) r.push(sr(T('Base arts', 'Artes de base'), esc(artsOf(A) || '-'), esc(artsOf(B) || '-')));
  if (A.origin || B.origin) r.push(sr(T('UFC origin', 'Origem no UFC'), esc(originLabel(A)), esc(originLabel(B))));
  return r.join('');
}

export const fmapAll = () => (S._fm && S._fm.n === S.fg.length) ? S._fm.m : (S._fm = {n: S.fg.length, m: new Map(S.fg.map(f => [f.id, f]))}).m;

/* Bônus da Noite: até 2025 = $50k; desde 2026 (era Paramount+) = $100k em FOTN/POTN + $25k por KO/TKO/SUB fora dos prêmios principais */
export const BONUS_USD = 100;   // padrão atual UFC ($100k desde 2026)

export function bonusMap() {
  if (S._bm && S._bm.n === S.fg.length) return S._bm.m;
  const m = new Map();
  const ensure = id => { let x = m.get(id); if (!x) m.set(id, x = {fotn: 0, perf: 0, ko: 0, sub: 0, fin25: 0, usd: 0, fights: new Map()}); return x; };
  const give = (id, t, fid, amt) => { const x = ensure(id); if (t === 'fight') x.fotn++; else x[t]++; x.usd += amt; const a = x.fights.get(fid) || []; a.push(t); x.fights.set(fid, a); };
  for (const f of S.fg) {
    const is2026 = (f.date || '') >= '2026-01-01', mainAmt = is2026 ? 100 : 50;
    const b = f.bonus || [];
    const cnt = {}; for (const t of b) cnt[t] = (cnt[t] || 0) + 1;
    const ia = mid(f.a.id), ib = mid(f.b.id), win = f.res === 'a' ? ia : f.res === 'b' ? ib : null, lose = f.res === 'a' ? ib : f.res === 'b' ? ia : null;
    let winGotMain = false;
    if (cnt.fight) { give(ia, 'fight', f.id, mainAmt); give(ib, 'fight', f.id, mainAmt); winGotMain = true; }
    for (const t of ['perf', 'ko', 'sub']) { const n = cnt[t] || 0; if (!n || !win) continue; give(win, t, f.id, mainAmt); winGotMain = true; if (n >= 2) give(lose, t, f.id, mainAmt); }
    if (is2026 && win && !winGotMain && /^(ko|tko|sub)/i.test(f.method || '')) {
      const x = ensure(win); x.fin25++; x.usd += 25;
    }
  }
  S._bm = {n: S.fg.length, m}; return m;
}

export const bonusTot = x => x.fotn + x.perf + x.ko + x.sub;

export function bonusLine(id) {
  const x = bonusMap().get(id); if (!x || (!bonusTot(x) && !x.fin25)) return '';
  const t = bonusTot(x), pot = x.perf + x.ko + x.sub;
  const finTxt = x.fin25 ? ` + ${x.fin25}× $25k Finish` : '';
  return `<div class="card" style="padding:.8rem 1.1rem;margin-top:.6rem">💰 <b>${t} ${T('Night bonuses', 'Bônus da Noite')}</b> (${x.fotn} FOTN, ${pot} Performance/KO/Sub${finTxt}) · <span class="mu">~$${x.usd.toLocaleString('en-US')}k ${T('estimated', 'estimados')}</span></div>`;
}

export function bonusRows() {
  const nf = new Map(); for (const f of S.fg) for (const q of 'ab') { const id = mid(f[q].id); nf.set(id, (nf.get(id) || 0) + 1); }
  const rows = [];
  for (const [id, x] of bonusMap()) { const n = nf.get(id) || 0, t = bonusTot(x); if (n < 5 || !t) continue; rows.push({id, n, t, fotn: x.fotn, potn: x.perf + x.ko + x.sub, fin25: x.fin25, usd: x.usd, ko: x.ko, sub: x.sub, perf: x.perf, nb: x.fights.size, rate: x.fights.size / n}); }
  return rows.sort((a, b) => b.usd - a.usd || b.t - a.t || b.rate - a.rate);
}

/* País do evento x país do lutador e altitude */
export const CTRY = {'united states': 'usa', 'usa': 'usa', 'us': 'usa', 'united kingdom': 'uk', 'uk': 'uk', 'england': 'uk', 'scotland': 'uk', 'wales': 'uk', 'northern ireland': 'uk', 'great britain': 'uk', 'united arab emirates': 'uae', 'uae': 'uae', 'russian federation': 'russia', 'republic of korea': 'south korea', 'korea republic of': 'south korea', 'czech republic': 'czechia', 'brasil': 'brazil', 'peoples republic of china': 'china'};

export const ctryKey = t => { const k = NRM(t).replace(/['’.]/g, '').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim(); return CTRY[k] || k; };

export const ctryName = k => ({usa: 'USA', uk: 'United Kingdom', uae: 'UAE'}[k] || k.replace(/\b\w/g, c => c.toUpperCase()));

export const evCountry = loc => { const p = String(loc || '').split(',').map(x => x.trim()).filter(Boolean); return p.length ? ctryKey(p[p.length - 1]) : ''; };

export const ALT_RE = /mexico city|ciudad de mexico|salt lake city|denver|albuquerque|bogot[aá]/i;

export const evLocs = () => (S._el && S._el.n === S.ev.length) ? S._el.m : (S._el = {n: S.ev.length, m: new Map(S.ev.map(e => [e.id, e.location || '']))}).m;

export function fightHome(f) {
  const c = evCountry(evLocs().get(f.ev)); if (!c) return null;
  const A = S.F.get(mid(f.a.id)) || {}, B = S.F.get(mid(f.b.id)) || {};
  const ha = A.country && ctryKey(A.country) === c, hb = B.country && ctryKey(B.country) === c;
  return ha && !hb && B.country ? 'a' : hb && !ha && A.country ? 'b' : null;
}

/* ---------- Precisão e defesa por alvo/posição, ritmo por round, desgaste, técnicas e cinturão linear ---------- */
export const attm = v => { const m = /of\s*(\d+)/.exec(String(v == null ? '' : v)); return m ? +m[1] : 0; };

export const SIGL = () => ({Head: T('Head', 'Cabeça'), Body: T('Body', 'Corpo'), Leg: T('Leg', 'Perna'), Distance: T('Distance', 'Distância'), Clinch: 'Clinch', Ground: T('Ground', 'Solo')});

export const accOf = (o, k) => o.sga[k] >= 30 ? o.sg[k] / o.sga[k] : null;               // precisão = acertados ÷ tentados

export const defOf = (o, k) => o.sgoa[k] >= 30 ? 1 - o.sgo[k] / o.sgoa[k] : null;        // defesa = golpes evitados ÷ tentados contra

export const pcn = v => v == null ? '-' : pc(v), sgn = v => (v > 0 ? '+' : '') + Math.round(v);

export function precDefRows(oa, ob) {
  const L = SIGL(), line = (t, fn) => `<p class="mu sm" style="margin:.6rem 0 .1rem">${t}</p>` + SIGK.map(k => sr(L[k], pcn(fn(oa, k)), pcn(fn(ob, k)), fn(oa, k) || 0, fn(ob, k) || 0)).join('');
  return line(T('Accuracy (landed ÷ attempted)', 'Precisão (acertados ÷ tentados)'), accOf) + line(T('Defense (strikes avoided)', 'Defesa (golpes evitados)'), defOf);
}

export function precDefHtml(id) {
  const o = agg(id, 'all'); if (!SIGK.some(k => o.sga[k] >= 30 || o.sgoa[k] >= 30)) return '';
  const L = SIGL();
  return `<div class="card" id="sc-pd" style="padding:.8rem 1.1rem;margin-top:.6rem"><b>${T('Accuracy and defense by target and position', 'Precisão e defesa por alvo e posição')}</b>
  <div class="tb hd" style="grid-template-columns:1.2fr 1fr 1fr"><span></span><span>${T('Accuracy', 'Precisão')}</span><span>${T('Defense', 'Defesa')}</span></div>
  ${SIGK.map(k => `<div class="tb" style="grid-template-columns:1.2fr 1fr 1fr"><span>${L[k]}</span><span>${pcn(accOf(o, k))} <span class="mu sm">(${o.sga[k]})</span></span><span>${pcn(defOf(o, k))} <span class="mu sm">(${o.sgoa[k]})</span></span></div>`).join('')}
  <p class="mu sm">${T('Accuracy = landed ÷ attempted; defense = share of the opponent’s attempts that did not land. Shown with 30+ attempts; the number in parentheses is the sample.', 'Precisão = acertados ÷ tentados; defesa = fração das tentativas do rival que não acertaram. Aparece com 30+ tentativas; o número entre parênteses é a amostra.')}</p></div>`;
}

/* ritmo por round e rounds de campeonato (R4/R5), a partir de f.rounds.totals */
export function roundsProfile(id) {
  const R = [0, 1, 2, 3, 4].map(() => ({c: 0, l: 0, a: 0, kf: 0, ka: 0, fought: 0, fl: 0, fa: 0, td: 0})); let w4 = 0, any = false;
  for (const f of S.fg) {
    if (mid(f.a.id) !== id && mid(f.b.id) !== id) continue;
    const me = mid(f.a.id) === id ? 'a' : 'b', op = me === 'a' ? 'b' : 'a', rt = f.rounds && f.rounds.totals, last = parseInt(f.round) || 0, dec = /decision/i.test(f.method || '');
    if (f.res === me && ((rt && rt.length >= 4) || last >= 4)) w4++;
    if (!rt) continue;
    rt.forEach((r, i) => {
      if (i > 4 || !r[me] || !r[op]) return;
      const x = R[i], l = num(r[me]['Sig. str.']), a = num(r[op]['Sig. str.']); any = true;
      x.fought++; x.fl += l; x.fa += a; x.td += num(r[me].Td) - num(r[op].Td);
      if (dec || i + 1 < last) { x.c++; x.l += l; x.a += a; x.kf += num(r[me].KD); x.ka += num(r[op].KD); }   // só round COMPLETO entra no perfil de ritmo
    });
  }
  const sh = i => R[i].c ? R[i].l / ((R[i].l + R[i].a) || 1) : null, ok = R[0].c >= 4 && R[2].c >= 4, d = ok ? sh(0) - sh(2) : 0;
  return {R, any, label: !ok ? null : d >= .06 ? 'fast' : d <= -.06 ? 'slow' : 'even', ch: {n4: R[3].fought, n5: R[4].fought, net: R[3].fl - R[3].fa + R[4].fl - R[4].fa, td: R[3].td + R[4].td, wins: w4}};
}

export const rLab = r => r.label === 'fast' ? T('Fast starter', 'Começa forte (Fast Starter)') : r.label === 'slow' ? T('Slow starter (diesel)', 'Cresce no combate (Diesel)') : r.label === 'even' ? T('Balanced', 'Equilibrado') : '—';

export function roundsSimHtml(ia, ib) {
  const A = roundsProfile(ia), B = roundsProfile(ib); if (!A.any && !B.any) return '';
  const sh = (r, i) => r.R[i].c >= 3 ? pc(r.R[i].l / ((r.R[i].l + r.R[i].a) || 1)) : '—';
  return `<h2>${T('Pace by round', 'Ritmo por round')}</h2><div class="card" style="padding:.8rem 1.1rem">${sr(T('Profile', 'Perfil'), rLab(A), rLab(B))}${[0, 1, 2].map(i => sr(`R${i + 1} ${T('strike share', 'fatia de golpes')}`, sh(A, i), sh(B, i))).join('')}
  ${sr(T('Rounds 4 / 5 fought', 'Rounds 4 / 5 disputados'), `${A.ch.n4} / ${A.ch.n5}`, `${B.ch.n4} / ${B.ch.n5}`)}${sr(T('Net strikes R4+R5', 'Saldo de golpes R4+R5'), sgn(A.ch.net), sgn(B.ch.net))}${sr(T('Wins from R4 on', 'Vitórias a partir do R4'), A.ch.wins, B.ch.wins)}</div>`;
}

/* milhagem de octógono e desgaste */
export const hm = m => `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m`;

export function wearStats(id) {
  let min = 0, head = 0, wars = 0, n = 0;
  for (const f of S.fg) {
    if (f.res === 'nc' || (mid(f.a.id) !== id && mid(f.b.id) !== id)) continue;
    const op = mid(f.a.id) === id ? 'b' : 'a'; n++; min += mins(f);
    if (f.sig && f.sig[op]) head += num(f.sig[op].Head);
    if (f.totals && f.totals[op] && num(f.totals[op]['Sig. str.']) >= 70) wars++;
  }
  return {min, head, wars, n};
}

export function wearSimHtml(ia, ib) {
  const A = wearStats(ia), B = wearStats(ib); if (!A.n && !B.n) return '';
  return `<h2>${T('Career wear & tear', 'Desgaste de carreira')}</h2><div class="card" style="padding:.8rem 1.1rem">${sr(T('Octagon time', 'Tempo de octógono'), hm(A.min), hm(B.min), A.min, B.min)}${sr(T('Head strikes absorbed', 'Golpes na cabeça absorvidos'), A.head, B.head, A.head, B.head)}${sr(T('Wars (70+ absorbed)', 'Guerras (70+ absorvidos)'), A.wars, B.wars, A.wars, B.wars)}</div>`;
}

export function wearIdx() {
  if (S._wr && S._wr.n === S.fg.length) return S._wr.m;
  // Pré-computado no build_web_data.py: head_before_a/b por luta
  // (model_features.json, ft[6]/ft[7]). Nada do futuro entra, e nenhum
  // chunk é baixado: o acumulado já vem pronto por luta.
  if (S.modelFeatures && S.modelFeatures.features) {
    const m = new Map(), F = S.modelFeatures.features;
    for (const f of S.fg) {
      const ft = F[f.id];
      m.set(f.id + '|' + mid(f.a.id), ft ? ft[6] : 0);
      m.set(f.id + '|' + mid(f.b.id), ft ? ft[7] : 0);
    }
    S._wr = {n: S.fg.length, m}; return m;
  }
  const fs = [...S.fg].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (b.ord || 0) - (a.ord || 0)), cum = new Map(), m = new Map();
  for (const f of fs) {
    const ia = mid(f.a.id), ib = mid(f.b.id);
    m.set(f.id + '|' + ia, cum.get(ia) || 0); m.set(f.id + '|' + ib, cum.get(ib) || 0);        // acumulado ANTES da luta: nada do futuro entra
    cum.set(ia, (cum.get(ia) || 0) + (f.sig ? num(f.sig.b && f.sig.b.Head) : 0)); cum.set(ib, (cum.get(ib) || 0) + (f.sig ? num(f.sig.a && f.sig.a.Head) : 0));
  }
  S._wr = {n: S.fg.length, m}; return m;
}

/* anatomia das técnicas de KO/TKO e finalização (texto de f.detail do ufcstats) */
export const TECH = [
  {k: 'atri', t: 'SUB', re: /arm[- ]?triangle/, en: 'Arm Triangle', pt: 'Triângulo de braço'}, {k: 'tri', t: 'SUB', re: /triangle/, en: 'Triangle Choke', pt: 'Triângulo'},
  {k: 'rnc', t: 'SUB', re: /rear[- ]?naked|\brnc\b/, en: 'Rear Naked Choke', pt: 'Mata-leão'}, {k: 'guil', t: 'SUB', re: /guillotine/, en: 'Guillotine Choke', pt: 'Guilhotina'},
  {k: 'darce', t: 'SUB', re: /d['’]?arce/, en: "D'Arce Choke", pt: "D'Arce"}, {k: 'ana', t: 'SUB', re: /anaconda/, en: 'Anaconda Choke', pt: 'Anaconda'},
  {k: 'kim', t: 'SUB', re: /kimura/, en: 'Kimura', pt: 'Kimura'}, {k: 'kneebar', t: 'SUB', re: /knee ?bar/, en: 'Kneebar', pt: 'Chave de joelho'},
  {k: 'heel', t: 'SUB', re: /heel hook/, en: 'Heel Hook', pt: 'Chave de calcanhar'}, {k: 'neck', t: 'SUB', re: /neck crank/, en: 'Neck Crank', pt: 'Torção de pescoço'},
  {k: 'ankle', t: 'SUB', re: /ankle/, en: 'Ankle Lock', pt: 'Chave de tornozelo'}, {k: 'ns', t: 'SUB', re: /north[- ]?south/, en: 'North-South Choke', pt: 'Estrangulamento north-south'},
  {k: 'ezk', t: 'SUB', re: /ezekiel/, en: 'Ezekiel Choke', pt: 'Ezekiel'}, {k: 'omo', t: 'SUB', re: /omoplata/, en: 'Omoplata', pt: 'Omoplata'},
  {k: 'amer', t: 'SUB', re: /americana/, en: 'Americana', pt: 'Americana'}, {k: 'bull', t: 'SUB', re: /bulldog/, en: 'Bulldog Choke', pt: 'Bulldog'},
  {k: 'peru', t: 'SUB', re: /peruvian/, en: 'Peruvian Necktie', pt: 'Peruvian necktie'}, {k: 'vonf', t: 'SUB', re: /von ?flue/, en: 'Von Flue Choke', pt: 'Von Flue'},
  {k: 'toe', t: 'SUB', re: /toe ?hold/, en: 'Toe Hold', pt: 'Toe hold'}, {k: 'gogo', t: 'SUB', re: /gogoplata/, en: 'Gogoplata', pt: 'Gogoplata'},
  {k: 'arm', t: 'SUB', re: /arm[- ]?bar/, en: 'Armbar', pt: 'Chave de braço'}, {k: 'subo', t: 'SUB', re: /./, en: 'Other submission', pt: 'Outra finalização'},
  {k: 'doc', t: 'KO', re: /doctor/, en: 'Doctor Stoppage', pt: 'Paralisação médica'}, {k: 'hk', t: 'KO', re: /head kick|kick to (the )?head|high kick/, en: 'Head Kick', pt: 'Chute na cabeça'},
  {k: 'fk', t: 'KO', re: /flying knee/, en: 'Flying Knee', pt: 'Joelhada voadora'}, {k: 'sbk', t: 'KO', re: /spinning (back |heel |wheel )?kick/, en: 'Spinning Back Kick', pt: 'Chute giratório'},
  {k: 'sbe', t: 'KO', re: /spinning (back )?elbow/, en: 'Spinning Back Elbow', pt: 'Cotovelada giratória'}, {k: 'sbf', t: 'KO', re: /spinning back ?fist/, en: 'Spinning Back Fist', pt: 'Backfist giratório'},
  {k: 'slam', t: 'KO', re: /slam/, en: 'Slam', pt: 'Slam'}, {k: 'lk', t: 'KO', re: /leg kick|calf kick/, en: 'Leg Kick', pt: 'Chute na perna'},
  {k: 'bk', t: 'KO', re: /body kick|kick to (the )?body|liver/, en: 'Body Kick', pt: 'Chute no corpo'}, {k: 'bp', t: 'KO', re: /body punch|punch(es)? to (the )?body/, en: 'Body Punch', pt: 'Soco no corpo'},
  {k: 'el', t: 'KO', re: /elbow/, en: 'Elbows', pt: 'Cotoveladas'}, {k: 'gnp', t: 'KO', re: /from (mount|side|back|guard|half|north|crucifix)|ground and pound/, en: 'Punches from Mount/Ground', pt: 'Socos no chão (montada)'},
  {k: 'kn', t: 'KO', re: /knee/, en: 'Knee', pt: 'Joelhada'}, {k: 'pu', t: 'KO', re: /punch|hook|cross|jab|uppercut|hammer/, en: 'Punch', pt: 'Soco'},
  {k: 'kick', t: 'KO', re: /kick/, en: 'Kick (other)', pt: 'Chute (outro)'}, {k: 'koo', t: 'KO', re: /./, en: 'Other KO/TKO', pt: 'Outro nocaute/TKO'}];

export const TECHK = Object.fromEntries(TECH.map(e => [e.k, e]));

export const techName = k => (TECHK[k] || {})[S.pt ? 'pt' : 'en'] || k;

export function techOf(f) {
  const m = cls(f.method); if (m !== 'KO' && m !== 'SUB') return null;
  const txt = String(f.detail || '').toLowerCase();
  if (m === 'KO' && /doctor/i.test(f.method || '')) return 'doc';
  if (!txt.trim()) return '';
  const e = TECH.find(x => x.t === m && x.re.test(txt)); return e ? e.k : '';
}

export function techData() {
  if (S._td && S._td.n === S.fg.length) return S._td.d;
  const tech = new Map(), per = new Map(), div = new Map(), dec = new Map(); let fin = 0, known = 0;
  const bump = (m, key, k) => { let x = m.get(key); if (!x) m.set(key, x = {ko: 0, sub: 0, t: new Map()}); x[TECHK[k].t === 'KO' ? 'ko' : 'sub']++; x.t.set(k, (x.t.get(k) || 0) + 1); };
  for (const f of S.fg) {
    if ((f.res !== 'a' && f.res !== 'b')) continue; const k = techOf(f); if (k === null) continue; fin++; if (!k) continue; known++;
    const W = mid((f.res === 'a' ? f.a : f.b).id), L = mid((f.res === 'a' ? f.b : f.a).id);
    let t = tech.get(k); if (!t) tech.set(k, t = {k, n: 0, spec: new Map()}); t.n++; t.spec.set(W, (t.spec.get(W) || 0) + 1);
    for (const [id, side] of [[W, 'w'], [L, 'l']]) { let p = per.get(id); if (!p) per.set(id, p = {w: new Map(), l: new Map()}); p[side].set(k, (p[side].get(k) || 0) + 1); }
    bump(div, f.div, k); bump(dec, Math.floor(+f.date.slice(0, 4) / 10) * 10, k);
  }
  const d = {tech, per, div, dec, fin, known}; S._td = {n: S.fg.length, d}; return d;
}

export const topOf = (m, type) => [...m].filter(([k]) => TECHK[k].t === type).sort((a, b) => b[1] - a[1] || techName(a[0]).localeCompare(techName(b[0])))[0];

/* cinturão linear: "o homem que venceu o homem" */
export function linealData() {
  if (S._ln && S._ln.n === S.fg.length) return S._ln.d;
  const fs = [...S.fg].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (b.ord || 0) - (a.ord || 0)), DAY = 864e5, Y3 = 3 * 365.25 * DAY, out = {};
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
  for (const dv of STD) out[dv] = {reigns: [], cur: null};
  const end = (st, date, why) => { st.cur.end = date; st.cur.why = why; st.cur.days = days(st.cur.start, date); st.reigns.push(st.cur); st.cur = null; };
  for (const f of fs) {
    const st = out[f.div]; if (!st || (f.res !== 'a' && f.res !== 'b' && f.res !== 'draw')) continue;
    const ia = mid(f.a.id), ib = mid(f.b.id);
    if (st.cur && Date.parse(f.date) - Date.parse(st.cur.last) > Y3) end(st, st.cur.last, 'inactive');           // sem lutar na divisão por 3+ anos: a linhagem se encerra
    if (st.cur) {
      if (st.cur.id !== ia && st.cur.id !== ib) continue;
      st.cur.last = f.date;
      if (f.res === 'draw') continue;
      const w = f.res === 'a' ? ia : ib;
      if (w === st.cur.id) st.cur.def++; else { end(st, f.date, 'beaten'); st.cur = {div: f.div, id: w, start: f.date, last: f.date, def: 0, end: null, why: '', days: 0, fid: f.id}; }
    } else if (isTitle(f) && !/interim/i.test(f.tt || '') && f.res !== 'draw') { const w = f.res === 'a' ? ia : ib; st.cur = {div: f.div, id: w, start: f.date, last: f.date, def: 0, end: null, why: '', days: 0, fid: f.id}; }
  }
  const now = new Date().toISOString().slice(0, 10);
  for (const dv of STD) { const st = out[dv]; if (st.cur && Date.parse(now) - Date.parse(st.cur.last) > Y3) end(st, st.cur.last, 'inactive'); if (st.cur) st.cur.days = days(st.cur.start, now); }
  S._ln = {n: S.fg.length, d: out}; return out;
}

/* ---------- Fight simulator ---------- */
export function rt(id, E, mode, P = CANONICAL_PARAMS) {
  const x = E.RM.get(id); if (!x) return null;
  if (mode === 'peak') return {mu: x.pn.r, v: x.pn.vr, x, pd: {age: null, inactM: 0, pen: 0}};
  const pd = physDecay(id);
  /* Incerteza cresce com o tempo desde a última luta (volatilidade do
     passeio aleatório). ln.t é fração de ano no padrão do analytics.py,
     então o decorrido é medido pelas datas, não por epoch. */
  const elapsedY = x.ln.dt ? Math.max(0, (Date.now() - Date.parse(x.ln.dt)) / YR) : 0;
  return {mu: x.ln.r - pd.pen / U, v: x.ln.vr + (P.vol / U) ** 2 * elapsedY, x, pd};
}

export const sg = z => 1 / (1 + Math.exp(-z)), pc = x => (x * 100).toFixed(1) + '%', f1 = x => x.toFixed(2);

export const sr = (l, a, b, x, y) => `<div class="sr"><span style="color:var(--gd)">${a}</span><span class="lb">${l}</span><span style="color:var(--cb)">${b}</span>${x != null ? `<div class="bar"><i style="--w:${x / ((x + y) || 1) * 100}%;--c:var(--gd)"></i><i style="--w:${y / ((x + y) || 1) * 100}%;--c:var(--cb)"></i></div>` : ''}</div>`;

export function sigShares(o) {
  const t1 = o.sg.Head + o.sg.Body + o.sg.Leg, t2 = o.sg.Distance + o.sg.Clinch + o.sg.Ground;
  return {t1, t2, tg: ['Head', 'Body', 'Leg'].map(k => t1 ? o.sg[k] / t1 : 0), ps: ['Distance', 'Clinch', 'Ground'].map(k => t2 ? o.sg[k] / t2 : 0)};
}

export function sigRows(oa, ob, src) {
  const a = sigShares(src ? {sg: oa[src]} : oa), b = sigShares(src ? {sg: ob[src]} : ob), L = [T('Head', 'Cabeça'), T('Body', 'Corpo'), T('Leg', 'Perna'), T('Distance', 'Distância'), 'Clinch', T('Ground', 'Solo')];
  const va = [...a.tg, ...a.ps], vb = [...b.tg, ...b.ps];
  return L.map((l, i) => sr(l, pc(va[i]), pc(vb[i]), va[i], vb[i])).join('');
}
