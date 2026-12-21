/* js/views/forecast.js — Prognóstico de campeões em 31/12 (v2.2).
   Estimando: detentor do cinturão undisputed/linear em 31/12, com estado
   Vago explícito. Monte Carlo no cliente, semente determinística por
   base/ano/divisão + hash de upcoming (S.up) e overrides (S.ov) + data
   de referência. Elegibilidade dura por roster ativo + roster_div;
   campeão oficial é exceção auditável. Probabilidade de luta sempre
   Blend, sem encolhimento fixo; matchmaking por softmax ortogonal;
   WHR do pool é o efetivo (whr_eff, nunca analytics.whr bruto);
   cadência por processo de renovação Gamma com shrinkage da divisão
   para o pooled, condicionado ao tempo desde a última disputa
   undisputed. Parâmetros ainda provisórios até o backtest
   walk-forward descrito em docs/forecast-v2.1-backtest.md (protocolo;
   ajustes v2.2 documentados na metodologia). */
import { $, M, S, T, av, esc, fmt, mid, photoOf } from '../state.js';
import { getE, isTitle, physDecay, probs } from '../models.js';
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

export const FORECAST_PARAMS = Object.freeze({
  version: '2.2',
  nSim: 10000,
  temperature: 1.08,
  gamma: 1 / 800, // forma latente eta (logit) ~ N(0, formSd^2), formSd=clamp(gamma*whr_sd, .18, .45)
  betaRank: 1.55,
  betaWhr: 0.55,
  betaMomentum: 0.85,
  betaEliminator: 1.75,
  epsilonSd: 0.25,
  softmaxScale: 1.25,
  rematchPenalty: 0.6,
  availabilityDays: 90,
  vacancyBaseAnnual: 0.045,
  vacancyCap: 0.40,
  injuryDelayMonths: 4,
  displayCutPct: 2,
  vacancyAgeCoef: 0.035,
  vacancyInjuryBonus: 0.08,
  forcedVacancyMonths: 14,
  rankOneInactivityFloor: Math.log(0.85),
  cadencePooledMeanMonths: 7.83,
  cadencePooledShape: 4.12,
  cadencePriorIntervals: 8,
  maxVacanciesPerSeason: 3,
});

const DAY = 864e5;
const MONTH_MS = 30.4375 * DAY;
const cache = new Map();
const INJURY_RE = /surgery|injury|torn|broken|orbital|\bacl\b|back|shoulder|eye|undisclosed|fracture|hernia|knee|hand|foot|rib/i;
const LONG_SURGERY_RE = /surgery|\bacl\b|torn|fracture|broken|orbital|hernia|reconstruction/i;

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : lo));
const clamp01 = x => clamp(x, 0.001, 0.999);
const parseDay = d => {
  const t = Date.parse(`${d}T12:00:00`);
  return Number.isFinite(t) ? new Date(t) : null;
};
const monthsBetween = (a, b) => Math.max(0, (b - a) / MONTH_MS);
const pctInt = x => `${Math.round(x)}%`;
const numText = (x, digits = 1) => x.toFixed(digits).replace('.', S.pt ? ',' : '.');
const logit = p => Math.log(clamp01(p) / (1 - clamp01(p)));
const sigmoid = z => 1 / (1 + Math.exp(-z));

export function ageLimitForKg(kg) {
  if (kg <= 66) return 35;
  if (kg <= 84) return 37;
  return 39;
}
export const ageExcess = (age, kg) => Math.max(0, (Number.isFinite(age) ? age : 0) - ageLimitForKg(kg));
export const rankScore = rank => (rank >= 1 && rank <= 10 ? 1 / Math.log(rank + 1.5) : 0.25);

/* v2.2: bônus de inatividade preservado da v2.1. A fórmula anual é
   min(0,40; 0,045 + 0,035*Δidade + 0,08[lesão] + bônus_inatividade).
   Não há termos extras escondidos para cirurgia/divisão/auditoria:
   lesão é o sinal binário da base e o teto é aplicado na taxa anual. */
export function vacancyInactivityBonus(months) {
  if (months > 18) return 0.13;
  if (months > 12) return 0.07;
  if (months > 9) return 0.03;
  return 0;
}
export function vacancyAnnualFor({ ageExcess: deltaAge = 0, injury = false, inactiveMonths = 0 } = {}) {
  return Math.min(FORECAST_PARAMS.vacancyCap,
    FORECAST_PARAMS.vacancyBaseAnnual +
    FORECAST_PARAMS.vacancyAgeCoef * Math.max(0, deltaAge || 0) +
    (injury ? FORECAST_PARAMS.vacancyInjuryBonus : 0) +
    vacancyInactivityBonus(inactiveMonths || 0));
}

/* Forma latente da temporada, já em escala de logit: eta_i ~ N(0,
   formSd_i^2) com formSd_i = clamp(gamma * whr_sd_i, 0,18, 0,45).
   gamma só define esse desvio; fightProbFromBlend soma etaA-etaB sem
   multiplicar por gamma de novo (definições alinhadas na v2.2). */
export function formSdFor(whrSd) {
  return clamp(FORECAST_PARAMS.gamma * (Number.isFinite(whrSd) ? whrSd : 220), 0.18, 0.45);
}

/* Shrinkage da cadência Gamma divisão -> pooled (média 7,83m, shape
   k=4,12). Peso da divisão w = n/(n+8), com n = nº de intervalos
   undisputed da divisão em 10 anos e 8 intervalos pseudo-observações
   do prior pooled. Média: w*média_div + (1-w)*7,83. Shape em escala
   log (média geométrica ponderada): exp(w*ln k_div + (1-w)*ln 4,12),
   sem o teto antigo de shape=5 que várias divisões batiam; restam só
   guardas numéricas largas (média em [4,14], shape em [1,3; 12]). */
export function shrinkCadence({ mean = null, shape = null, n = 0 } = {}) {
  const pooledMean = FORECAST_PARAMS.cadencePooledMeanMonths;
  const pooledShape = FORECAST_PARAMS.cadencePooledShape;
  const count = Math.max(0, n || 0);
  const weight = count / (count + FORECAST_PARAMS.cadencePriorIntervals);
  const meanMonths = Number.isFinite(mean)
    ? clamp(weight * mean + (1 - weight) * pooledMean, 4, 14) : pooledMean;
  const shapeOut = Number.isFinite(shape) && shape > 0
    ? clamp(Math.exp(weight * Math.log(shape) + (1 - weight) * Math.log(pooledShape)), 1.3, 12)
    : pooledShape;
  return { meanMonths, shape: shapeOut, weight, pooledMean, pooledShape,
    priorIntervals: FORECAST_PARAMS.cadencePriorIntervals };
}

/* Vacância como hazard reaplicável por posse: a taxa anual da fórmula
   v2.2 vira hazard mensal lambda=-ln(1-a)/12, com a recalculado quando
   a inatividade do detentor cruza 9/12/18 meses durante a posse (idade
   e lesão são do detentor atual; inatividade é o tempo desde a última
   luta/defesa dele). Vale para o campeão inicial e para qualquer novo
   campeão coroado na temporada: cada posse sorteia seu próprio tempo
   de vacância, sem reusar o sorteio do detentor anterior. */
export function vacancySegments({ ageExcess: deltaAge = 0, injury = false,
  inactiveMonths = 0, months = 0 } = {}) {
  const segments = [];
  let elapsed = 0, inactive = Math.max(0, inactiveMonths || 0);
  const total = Math.max(0, months || 0);
  while (elapsed < total - 1e-12) {
    const threshold = [9, 12, 18].find(t => inactive <= t);
    if (threshold != null && threshold - inactive <= 1e-9) {
      inactive = threshold + 1e-9;
      continue;
    }
    const segMonths = threshold == null
      ? total - elapsed
      : Math.min(total - elapsed, threshold - inactive);
    const annual = vacancyAnnualFor({ ageExcess: deltaAge, injury, inactiveMonths: inactive });
    segments.push({ months: segMonths, annual,
      lambdaMonthly: -Math.log(1 - clamp(annual, 0.0001, 0.85)) / 12 });
    elapsed += segMonths;
    inactive += segMonths;
  }
  return segments;
}
export function vacancyProbOverMonths(opts = {}) {
  const hazard = vacancySegments(opts)
    .reduce((sum, seg) => sum + seg.lambdaMonthly * seg.months, 0);
  return 1 - Math.exp(-hazard);
}
export function drawVacancyTime(rng, { ageExcess: deltaAge = 0, injury = false,
  inactiveMonths = 0, startTime = 0, endTime = 0 } = {}) {
  const months = (endTime - startTime) / MONTH_MS;
  if (!(months > 0)) return Infinity;
  let hazardLeft = -Math.log(1 - clamp(rng(), 0, 0.999999));
  let elapsed = 0;
  for (const seg of vacancySegments({ ageExcess: deltaAge, injury, inactiveMonths, months })) {
    const segHazard = seg.lambdaMonthly * seg.months;
    if (hazardLeft <= segHazard) {
      elapsed += hazardLeft / seg.lambdaMonthly;
      return startTime + Math.max(DAY, elapsed * MONTH_MS);
    }
    hazardLeft -= segHazard;
    elapsed += seg.months;
  }
  return Infinity;
}

/* Expiração do bônus de eliminatória (+1,75): quem disputa cinturão
   (defesa, vaga, anunciada ou marcada undisputed) ou perde qualquer
   luta na temporada perde o bônus; ele não atravessa a disputa nem a
   derrota. Ganhar eliminatória é o único caminho de (re)obter. */
export function expireEliminatorBonus(set, ...ids) {
  for (const id of ids) if (id) set.delete(id);
  return set;
}

/* WHR efetivo do pool: analytics.whr_eff é a fonte primária (já é
   whr - phys_pen na geração do analytics). Fallback: WHR JS convergido
   (getE('ALL').RM.cur) menos physDecay(id).pen; último fallback:
   analytics.whr - phys_pen reconstrói o efetivo. analytics.whr bruto,
   sem desconto físico, nunca entra: sem desconto disponível, o WHR é
   null (extra fora, zWHR=0) em vez de inflar quem está velho/parado. */
export function resolveEffectiveWhr({ whrEff = null, jsWhr = null,
  physPen = null, rawWhr = null } = {}) {
  if (Number.isFinite(whrEff)) return { value: whrEff, source: 'analytics.whr_eff' };
  if (Number.isFinite(jsWhr) && Number.isFinite(physPen)) {
    return { value: jsWhr - physPen, source: 'js-whr-physDecay' };
  }
  if (Number.isFinite(rawWhr) && Number.isFinite(physPen)) {
    return { value: rawWhr - physPen, source: 'analytics.whr-phys_pen' };
  }
  return { value: null, source: null };
}

/* Penalidade de inatividade no logit do matchmaking. Começa após 9 meses
   sem lutar na data simulada e satura em -0,75. Para o #1 oficial, o
   piso é ln(0,85): no máximo -15% multiplicativo no peso softmax,
   mesmo voltando de lesão/pausa longa. */
export function inactivityPenalty(rank, inactiveMonths) {
  const months = Number.isFinite(inactiveMonths) ? inactiveMonths : 0;
  if (months <= 9) return 0;
  const raw = Math.max(-0.75, -0.06 * (months - 9));
  return rank === 1 ? Math.max(FORECAST_PARAMS.rankOneInactivityFloor, raw) : raw;
}

export function forcedVacancyTime(lastDefenseTime, nowTime) {
  if (!lastDefenseTime) return Infinity;
  return Math.max(nowTime, lastDefenseTime + FORECAST_PARAMS.forcedVacancyMonths * MONTH_MS);
}

/* Header curto do canto superior direito dos PNGs sociais: máx. 20
   caracteres, sem truncar no meio da palavra. */
export function forecastShortHeader(scheduled = []) {
  const priority = f => f.announced || f.kind === 'title' ? 0 : f.kind === 'eliminator' ? 1 : 2;
  const f = [...(scheduled || [])].sort((a, b) =>
    priority(a) - priority(b) || String(a.date || '9999').localeCompare(String(b.date || '9999')))[0];
  if (!f) return T('No booked bout', 'Sem disputa');
  const date = f.date ? `${f.date.slice(8, 10)}/${f.date.slice(5, 7)}` : '';
  const extra = ''; // contagem fica no corpo; header prioriza tipo+data legível
  let head;
  if (f.announced) head = T('Announced bout', 'Disputa anunciada');
  else if (f.kind === 'title') head = T(`Title ${date}`, `Disputa ${date}`);
  else if (f.kind === 'eliminator') head = T(`Eliminator ${date}`, `Eliminatória ${date}`);
  else head = T(`Contender ${date}`, `Contender ${date}`);
  if ((head + extra).length <= 20) return head + extra;
  const compact = f.announced ? T('Announced', 'Anunciada')
    : f.kind === 'title' ? T(`Title ${date}`, `Disputa ${date}`)
    : f.kind === 'eliminator' ? T(`Elim. ${date}`, `Elim. ${date}`)
    : T(`Contender ${date}`, `Contender ${date}`);
  return (compact + extra).slice(0, 20);
}

/* Probabilidade de luta: Blend sempre, temperatura T e forma latente
   única da temporada. eta já está em escala de logit (sd=formSd, ver
   formSdFor), então entra direto: logit(p)=logit(pBlend)/T+etaA-etaB.
   Sem encolhimento 0,82 e sem pbest(). */
export function fightProbFromBlend(pBlend, etaA = 0, etaB = 0) {
  return sigmoid(logit(pBlend) / FORECAST_PARAMS.temperature + (etaA - etaB));
}

function hashSeed(text) {
  let h = 2166136261;
  for (const c of String(text)) {
    h ^= c.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
/* Hash estável de upcoming/overrides para a semente: stringify com
   chaves ordenadas (ordem de inserção não muda a semente; conteúdo
   muda). S.up é a representação carregada de upcoming.json (events) e
   S.ov a de overrides.json, já com merges/div/exclude aplicados no
   boot (js/main.js) — são os equivalentes em memória dos arquivos. */
export function stableStringify(value) {
  if (value == null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}
export const stableHashHex = value =>
  hashSeed(stableStringify(value)).toString(16).padStart(8, '0');
export const referenceDateKey = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
export function forecastSeedText({ baseStamp = '', targetYear, divKey, poolIds = [],
  upcoming = [], overrides = {}, referenceDate = new Date() } = {}) {
  return `${baseStamp}|v2.2|${targetYear}|${divKey}` +
    `|ref:${referenceDateKey(referenceDate)}` +
    `|up:${stableHashHex(upcoming)}|ov:${stableHashHex(overrides)}` +
    `|pool:${poolIds.join(',')}`;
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
function normal(rng) {
  if (Number.isFinite(rng._spareNormal)) {
    const spare = rng._spareNormal;
    rng._spareNormal = null;
    return spare;
  }
  let u = 0, v = 0;
  while (!u) u = rng();
  while (!v) v = rng();
  const r = Math.sqrt(-2 * Math.log(u)), theta = 2 * Math.PI * v;
  rng._spareNormal = r * Math.sin(theta);
  return r * Math.cos(theta);
}

/* Gamma: amostragem Marsaglia-Tsang e CDF incompleta regularizada para
   o resíduo condicional do processo de renovação. */
function logGamma(z) {
  const c = [0.9999999999998099, 676.5203681218851, -1259.1392167224028,
    771.3234287776531, -176.6150291621406, 12.507343278686905,
    -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI) - Math.log(Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < c.length; i++) x += c[i] / (z + i);
  const t = z + c.length - 1.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
export function gammaCdf(x, shape, scale) {
  if (x <= 0) return 0;
  const a = shape, xx = x / scale;
  if (xx < a + 1) {
    let ap = a, sum = 1 / a, del = sum;
    for (let n = 0; n < 200; n++) {
      ap += 1; del *= xx / ap; sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-12) break;
    }
    return clamp(sum * Math.exp(-xx + a * Math.log(xx) - logGamma(a)), 0, 1);
  }
  let b = xx + 1 - a, c = 1e300, d = 1 / b, h = d;
  for (let i = 1; i < 200; i++) {
    const an = -i * (i - a);
    b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d; const del = d * c; h *= del;
    if (Math.abs(del - 1) < 1e-12) break;
  }
  return clamp(1 - Math.exp(-xx + a * Math.log(xx) - logGamma(a)) * h, 0, 1);
}
function gammaQuantile(p, shape, scale) {
  let lo = 0, hi = Math.max(scale * shape, scale);
  while (gammaCdf(hi, shape, scale) < p && hi < 1e7) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const midv = (lo + hi) / 2;
    if (gammaCdf(midv, shape, scale) < p) lo = midv; else hi = midv;
  }
  return (lo + hi) / 2;
}
function sampleGamma(rng, shape, scale) {
  if (shape < 1) return sampleGamma(rng, shape + 1, scale) * Math.pow(Math.max(rng(), 1e-12), 1 / shape);
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = normal(rng), v = Math.pow(1 + c * x, 3);
    if (v <= 0) continue;
    const u = Math.max(rng(), 1e-12);
    if (u < 1 - 0.0331 * x * x * x * x ||
        Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * scale;
  }
}
function sampleGammaResidual(rng, shape, scale, elapsed) {
  if (!(elapsed > 0)) return sampleGamma(rng, shape, scale);
  const fElapsed = gammaCdf(elapsed, shape, scale);
  if (fElapsed >= 0.999999) return Math.max(0.25, scale * 0.25);
  const target = fElapsed + (1 - fElapsed) * rng();
  return Math.max(0.05, gammaQuantile(target, shape, scale) - elapsed);
}
/* Grade inversa pré-computada: o resíduo condicional inicial é o mesmo
   para as 10.000 temporadas da divisão; interpolar evita 60 CDFs por sim. */
function gammaResidualSampler(shape, scale, elapsed) {
  if (!(elapsed > 0)) return rng => sampleGamma(rng, shape, scale);
  const fElapsed = gammaCdf(elapsed, shape, scale);
  if (fElapsed >= 0.999999) return () => Math.max(0.25, scale * 0.25);
  const N = 256, grid = new Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const target = Math.min(0.999999, fElapsed + (1 - fElapsed) * i / N);
    grid[i] = Math.max(0.05, gammaQuantile(target, shape, scale) - elapsed);
  }
  return rng => {
    const x = rng() * N, i = Math.min(N - 1, Math.floor(x)), f = x - i;
    return grid[i] * (1 - f) + grid[i + 1] * f;
  };
}

export function defaultForecastYear(now = new Date()) {
  return now.getMonth() === 11 && now.getDate() >= 20
    ? now.getFullYear() + 1
    : now.getFullYear();
}

const isUndisputedTitle = f => isTitle(f) && !/interim/i.test(f.tt || '');

/* Cadência histórica: intervalos entre disputas undisputed da divisão
   nos últimos 10 anos. Gamma por método dos momentos da divisão,
   encolhido para o pooled (7,83m, k=4,12) com peso w=n/(n+8) — ver
   shrinkCadence. Divisão sem intervalos usa o pooled puro; não há
   mais fallback global que apague a identidade da divisão nem teto
   de shape em 5. */
const cadenceCache = new Map();
function titleCadence(divKey, now) {
  const cacheKey = `${divKey}|${now.toISOString().slice(0, 10)}|${S.fg?.length || 0}|${S.meta?.updated || ''}`;
  if (cadenceCache.has(cacheKey)) return cadenceCache.get(cacheKey);
  const cut = new Date(now.getTime() - 10 * 365.25 * DAY).toISOString().slice(0, 10);
  const dates = [];
  for (const f of S.fg || []) {
    if (!f.date || f.date < cut || !isUndisputedTitle(f)) continue;
    if (f.div === divKey) dates.push(f.date);
  }
  const sorted = [...dates].sort();
  const intervals = sorted.slice(1)
    .map((d, i) => monthsBetween(parseDay(sorted[i]), parseDay(d)))
    .filter(x => x > 0.25 && x < 48);
  const n = intervals.length;
  const meanRaw = n ? intervals.reduce((sum, x) => sum + x, 0) / n : null;
  const variance = n > 1
    ? intervals.reduce((sum, x) => sum + (x - meanRaw) ** 2, 0) / n : null;
  /* Shape bruto por momentos, só com guarda larga anti-explosão quando
     a variância amostral é quase zero; o shrinkage faz o resto. */
  const shapeRaw = variance != null && variance > 0
    ? clamp((meanRaw * meanRaw) / variance, 0.8, 15) : null;
  const shrunk = shrinkCadence({ mean: meanRaw, shape: shapeRaw, n });
  const { meanMonths, shape } = shrunk;
  const out = {
    meanMonths,
    shape,
    scale: meanMonths / shape,
    rate: 12 / meanMonths,
    count: dates.length,
    intervalCount: n,
    last: sorted.at(-1) || null,
    source: n ? 'division-shrunk-to-pooled' : 'pooled-prior',
    rawMeanMonths: meanRaw,
    rawShape: shapeRaw,
    shrinkWeight: shrunk.weight,
    pooledMeanMonths: shrunk.pooledMean,
    pooledShape: shrunk.pooledShape,
    priorIntervals: shrunk.priorIntervals,
  };
  cadenceCache.set(cacheKey, out);
  return out;
}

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
  .replace(/colspan="?\\d+"?\\s*\|/gi, '')
  .replace(/\s+/g, ' ')
  .trim();
const normalizeName = name => String(name || '').toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const hasInjurySignal = next => INJURY_RE.test(cleanNext(next));
const hasLongSurgerySignal = next => LONG_SURGERY_RE.test(cleanNext(next));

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
        time: parseDay(ev.date)?.getTime() || 0,
        evName: ev.name || '',
        div: f.div,
        a: mid(f.a.id), b: mid(f.b.id),
        aName: f.a.name || S.F.get(mid(f.a.id))?.name || '',
        bName: f.b.name || S.F.get(mid(f.b.id))?.name || '',
        titleFlag: !!f.title || /championship/i.test(f.tt || ''),
        interim: /interim/i.test(f.tt || ''),
        bmf: /\bbmf\b/i.test(f.tt || ''),
      });
    }
  }
  return out.sort((x, y) => x.time - y.time);
}

function champScheduledOtherDivision(champId, divKey, now, targetYear) {
  if (!champId) return false;
  const today = now.toISOString().slice(0, 10), end = `${targetYear}-12-31`;
  return (S.up || []).some(ev => ev?.date >= today && ev.date <= end &&
    (ev.fights || []).some(f => f.div !== divKey && f.a?.id && f.b?.id &&
      (mid(f.a.id) === champId || mid(f.b.id) === champId)));
}

/* Atividade/momentum inicial e última derrota em disputa undisputed.
   Momentum v2.1: 0,65*sequência(teto 5)/5 + 0,35*interrupções nas
   últimas 3 lutas. Idade não entra aqui nem em p(luta). */
let activityCache = null;
function activityOf(poolIds, now) {
  const cacheKey = `${now.toISOString().slice(0, 10)}|${S.fg?.length || 0}|${S.meta?.updated || ''}`;
  if (activityCache?.key === cacheKey) {
    return new Map(poolIds.map(id => [id, activityCache.info.get(id) || {
      last: null, streak: 0, finishes3: 0, finishRate3: 0, fights18: 0,
      lastTitleLoss: null, momentum: 0,
    }]));
  }
  const info = new Map();
  const ensure = id => {
    if (!info.has(id)) info.set(id, {
      last: null, streak: 0, recent: [], finishes3: 0, fights18: 0,
      lastTitleLoss: null,
    });
    return info.get(id);
  };
  const cut18 = new Date(now.getTime() - 18 * MONTH_MS).toISOString().slice(0, 10);
  const fights = [...(S.fg || [])].sort((x, y) =>
    x.date < y.date ? -1 : x.date > y.date ? 1 : (y.ord || 0) - (x.ord || 0));
  for (const f of fights) {
    if (!f.a?.id || !f.b?.id) continue;
    const ia = mid(f.a.id), ib = mid(f.b.id);
    for (const [id, side, opp] of [[ia, 'a', ib], [ib, 'b', ia]]) {
      const x = ensure(id);
      const won = f.res === side;
      const finish = won && /^(ko|tko|sub)/i.test(f.method || '');
      x.last = f.date;
      x.streak = won ? x.streak + 1 : 0;
      x.recent.push({ won: won ? 1 : f.res === 'draw' || f.res === 'nc' ? 0.5 : 0, finish: finish ? 1 : 0 });
      if (x.recent.length > 3) x.recent.shift();
      if (f.date >= cut18) x.fights18++;
      if (!won && isUndisputedTitle(f)) x.lastTitleLoss = { opp, date: f.date };
    }
  }
  for (const x of info.values()) {
    x.finishes3 = x.recent.reduce((s, r) => s + r.finish, 0);
    x.finishRate3 = x.recent.length ? x.finishes3 / x.recent.length : 0;
    x.momentum = 0.65 * Math.min(x.streak, 5) / 5 + 0.35 * x.finishRate3;
    delete x.recent;
  }
  activityCache = { key: cacheKey, info };
  return new Map(poolIds.map(id => [id, info.get(id) || {
    last: null, streak: 0, finishes3: 0, finishRate3: 0, fights18: 0,
    lastTitleLoss: null, momentum: 0,
  }]));
}

/* Maior resto: percentuais inteiros exibidos somam 100 com Outros/Vago. */
export function apportionDisplay(items) {
  const floors = items.map(x => Math.floor(Math.max(0, x.pct)));
  let rest = 100 - floors.reduce((s, x) => s + x, 0);
  const order = items.map((x, i) => [x.pct - floors[i], i]).sort((a, b) => b[0] - a[0]);
  for (let i = 0; rest > 0 && order.length; i = (i + 1) % order.length) {
    floors[order[i][1]]++; rest--;
  }
  return floors;
}

export function simulateDivision(spec, targetYear, now = new Date()) {
  const D = S.urk?.divisions?.[spec.key];
  if (!D) return null;
  const ros = rosterIndex();
  const elig = id => eligibility(id, spec.key, ros);
  const end = new Date(targetYear, 11, 31, 23, 59, 59);
  const endTime = end.getTime(), nowTime = now.getTime();
  const horizonYears = Math.max(0, (endTime - nowTime) / (365.25 * DAY));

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

  /* Campeão oficial sempre é o detentor inicial do estimando. Se roster/
     status divergir, entra com selo de auditoria; a penalidade extra de
     vacância só aparece com inatividade >9m ou luta em outra divisão. */
  let champ = null, champException = null;
  if (officialChamp) {
    const e = elig(officialChamp.id);
    champ = { ...officialChamp, ...e, source: 'champion', exception: !e.ok,
      auditException: !e.ok, eligible: true };
    if (!e.ok) champException = e;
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
    const e = c.source === 'champion' ? c : elig(c.id);
    if (!e.ok && c.source !== 'champion') return null;
    const cand = { ...c, status: e.status, rosterDiv: e.rosterDiv,
      eligible: true, auditException: !!c.auditException };
    byId.set(c.id, cand);
    return cand;
  };

  if (champ) addCandidate(champ);
  for (const r of allRanks.filter(r => r.rank <= 10)) {
    const e = elig(r.id);
    if (e.ok) addCandidate({ ...r, source: 'official-top10' });
    else addExcluded(r.id, r.name, r.rank, e);
  }

  /* WHR efetivo (ver resolveEffectiveWhr): whr_eff primeiro; fallback
     WHR JS convergido - physDecay; analytics.whr bruto nunca entra. */
  let jsWhrById = null;
  const whrInfoOf = id => {
    const an = S.an?.fighters?.[id];
    if (Number.isFinite(an?.whr_eff)) return resolveEffectiveWhr({ whrEff: an.whr_eff });
    if (!jsWhrById) {
      try { jsWhrById = getE('ALL').RM; } catch { jsWhrById = new Map(); }
    }
    let physPen = Number.isFinite(an?.phys_pen) ? an.phys_pen : null;
    if (physPen == null) {
      try { physPen = physDecay(id)?.pen ?? null; } catch { physPen = null; }
    }
    return resolveEffectiveWhr({
      jsWhr: jsWhrById.get(id)?.cur ?? null,
      physPen,
      rawWhr: an?.whr ?? null,
    });
  };

  /* Até 5 extras por WHR fora do Top 10 oficial: mínimo 3 lutas UFC e
     pelo menos 1 luta nos últimos 18 meses. */
  const whrExtras = [];
  for (const [rawId, an] of Object.entries(S.an?.fighters || {})) {
    const id = mid(rawId);
    if (byId.has(id) || (rankById.get(id)?.rank ?? 99) <= 10) continue;
    if ((an?.n || 0) < 3 || !an?.last) continue;
    if (monthsBetween(parseDay(an.last), now) > 18) continue;
    const whrInfo = whrInfoOf(id);
    if (!Number.isFinite(whrInfo.value) || !elig(id).ok) continue;
    whrExtras.push({ id, whr: whrInfo.value, whrSource: whrInfo.source,
      rank: rankById.get(id)?.rank ?? null,
      name: S.F.get(id)?.name || rankById.get(id)?.name || id,
      next: nextById.get(id) || '' });
  }
  whrExtras.sort((a, b) => b.whr - a.whr);
  for (const x of whrExtras.slice(0, 5)) addCandidate({ ...x, source: 'whr' });

  /* Lutas marcadas relevantes: undisputed, interim como eliminatória,
     ou caminho contra Top 10. Elegível com luta marcada contra Top 10
     entra no pool mesmo fora dos recortes acima. */
  const rawScheduled = scheduledBouts(spec.key, now, targetYear);
  const scheduled = [];
  for (const f of rawScheduled) {
    const ra = rankById.get(f.a)?.rank ?? null;
    const rb = rankById.get(f.b)?.rank ?? null;
    const champInvolved = !!champ && (f.a === champ.id || f.b === champ.id);
    const vsTop10 = (ra != null && ra <= 10) || (rb != null && rb <= 10);
    const relevant = f.titleFlag || champInvolved || vsTop10 || (byId.has(f.a) && byId.has(f.b));
    if (!relevant) continue;
    for (const [id, name, rank, oppRank] of [
      [f.a, f.aName, ra, rb], [f.b, f.bName, rb, ra],
    ]) {
      if (elig(id).ok && (f.titleFlag || champInvolved || (oppRank != null && oppRank <= 10))) {
        addCandidate({ id, name, rank, next: nextById.get(id) || '', source: 'scheduled' });
      }
    }
    const aIn = byId.has(f.a), bIn = byId.has(f.b);
    if (!aIn && !bIn) continue;
    /* upcoming.json nem sempre marca title=true. Campeão oficial contra
       ranqueado elegível da divisão é disputa linear marcada inferida. */
    const oppId = champInvolved ? (f.a === champ.id ? f.b : f.a) : null;
    const oppRank = champInvolved ? (f.a === champ.id ? rb : ra) : null;
    const inferredTitle = champInvolved && !f.titleFlag && !f.interim && !f.bmf &&
      oppRank != null && oppRank <= 10 && elig(oppId).ok;
    const undisputed = (f.titleFlag || inferredTitle) && !f.interim && !f.bmf;
    const eliminatorLike = f.interim ||
      (ra != null && rb != null && Math.min(ra, rb) <= 5 && Math.max(ra, rb) <= 10);
    const kind = undisputed && aIn && bIn ? 'title'
      : eliminatorLike && aIn && bIn ? 'eliminator' : 'contender';
    scheduled.push({ ...f, kind, undisputed, inferredTitle, announced: false,
      aRank: ra, bRank: rb, aInPool: aIn, bInPool: bIn });
  }

  /* next recíproco campeão↔desafiante sem luta em upcoming.json:
     disputa anunciada sem data. Entra como primeira defesa provável com
     data incerta sorteada pela renovação; não inventa evento/data.
     Se o par já está em S.up (ex.: Van × Kape), não duplica. */
  let announcedTitle = null;
  if (champ) {
    const challenger = allRanks.find(r => r.rank <= 10 && elig(r.id).ok &&
      normalizeName(champ.next) === normalizeName(r.name) &&
      normalizeName(r.next) === normalizeName(champ.name));
    const alreadyBooked = challenger && rawScheduled.some(f =>
      (f.a === champ.id && f.b === challenger.id) ||
      (f.a === challenger.id && f.b === champ.id));
    if (challenger && !alreadyBooked) {
      addCandidate({ ...challenger, source: 'scheduled' });
      announcedTitle = {
        date: null, time: Infinity, evName: '', div: spec.key,
        a: champ.id, b: challenger.id,
        aName: champ.name, bName: challenger.name,
        titleFlag: false, interim: false, bmf: false,
        kind: 'title', undisputed: true, inferredTitle: false, announced: true,
        aRank: 0, bRank: challenger.rank,
        aInPool: byId.has(champ.id), bInPool: byId.has(challenger.id),
      };
      scheduled.push(announcedTitle);
    }
  }
  const datedScheduled = scheduled.filter(f => !f.announced);

  const pool = [...byId.values()];
  if (!pool.length) return null;
  for (const c of pool) {
    c.name = S.F.get(c.id)?.name || c.name || c.id;
    c.next = cleanNext(c.next || nextById.get(c.id) || '');
    c.injury = hasInjurySignal(c.next);
    c.longSurgery = hasLongSurgerySignal(c.next);
    if (!Number.isFinite(c.whr)) {
      const whrInfo = whrInfoOf(c.id);
      c.whr = whrInfo.value;
      c.whrSource = whrInfo.source;
    }
    const an = S.an?.fighters?.[c.id];
    c.age = Number.isFinite(an?.age) ? an.age : null;
    c.ageExcess = ageExcess(c.age, spec.kg);
    c.whrSd = Number.isFinite(an?.whr_sd) ? an.whr_sd : 220;
    c.formSd = formSdFor(c.whrSd);
    c.rankScore = c.source === 'champion' ? rankScore(1) : rankScore(c.rank);
    c.scheduledSoon = scheduled.some(f => f.a === c.id || f.b === c.id);
  }
  if (champ) champ = byId.get(champ.id) || champ;

  const whrValues = pool.map(c => c.whr).filter(Number.isFinite);
  const whrMean = whrValues.length ? whrValues.reduce((s, x) => s + x, 0) / whrValues.length : 1900;
  const whrSdPool = whrValues.length > 1
    ? Math.sqrt(whrValues.reduce((s, x) => s + (x - whrMean) ** 2, 0) / whrValues.length) : 150;
  const maxWhr = whrValues.length ? Math.max(...whrValues) : null;
  for (const c of pool) {
    c.zWhr = Number.isFinite(c.whr) ? clamp((c.whr - whrMean) / Math.max(whrSdPool, 60), -2.5, 2.5) : 0;
    c.strength = sigmoid(c.zWhr);
  }

  const activity = activityOf(pool.map(c => c.id), now);
  for (const c of pool) {
    const act = activity.get(c.id);
    c.momentum = act?.momentum || 0;
    c.streak = act?.streak || 0;
    c.finishes3 = act?.finishes3 || 0;
    c.last = act?.last || null;
    c.inactiveMonths = c.last ? monthsBetween(parseDay(c.last), now) : null;
  }

  const cadence = titleCadence(spec.key, now);
  const champLast = champ ? activity.get(champ.id)?.last : null;
  const champInactiveMonths = champLast ? monthsBetween(parseDay(champLast), now) : 0;
  const champOtherDivBooked = champ
    ? champScheduledOtherDivision(champ.id, spec.key, now, targetYear) : false;

  /* Vacância v2.2 (compensação anti-escudo): idade/lesão não protegem o
     campeão só porque a cadência cai. Taxa anual exata:
     min(0,40; 0,045 + 0,035*Δidade + 0,08[lesão] + bônus_inatividade),
     com bônus v2.1 de +0,03/+0,07/+0,13 acima de 9/12/18 meses. */
  const vacancyAnnual = champ ? vacancyAnnualFor({
    ageExcess: champ.ageExcess || 0,
    injury: !!champ.injury,
    inactiveMonths: champInactiveMonths,
  }) : 0;
  /* Probabilidade de vacância do detentor inicial no horizonte, pelo
     hazard reaplicável (a taxa anual é que tem teto de 0,40; em
     horizonte >1 ano ou com inatividade subindo, a prob. do episódio
     pode passar de 0,40). Novos detentores sorteiam a própria posse. */
  const vacancyProb = champ ? vacancyProbOverMonths({
    ageExcess: champ.ageExcess || 0,
    injury: !!champ.injury,
    inactiveMonths: champInactiveMonths,
    months: horizonYears * 12,
  }) : 0;

  /* Blend preguiçoso em cache. probs() pode falhar para nome sem base;
     nesse caso, 50% neutro documentado, sem trocar de modelo. */
  const P = new Map();
  const blendProb = (a, b) => {
    if (a === b) return 0.5;
    const k = `${a}|${b}`;
    if (P.has(k)) return P.get(k);
    let p = 0.5;
    try {
      const o = probs(a, b, spec.key);
      if (o && Number.isFinite(o.pB)) p = clamp01(o.pB);
    } catch { p = 0.5; }
    P.set(k, p);
    P.set(`${b}|${a}`, 1 - p);
    return p;
  };
  const seasonWinProb = (a, b, eta) => fightProbFromBlend(
    blendProb(a, b), eta.get(a) || 0, eta.get(b) || 0);

  /* Semente determinística: base/ano/divisão + hash de upcoming (S.up)
     e overrides (S.ov) + data de referência (dia de `now`). Mudou luta
     marcada, override ou o dia de referência, muda a semente — o
     resultado não finge ser o mesmo com entrada diferente. */
  const baseStamp = `${S.meta?.updated || ''}|${S.urk?.released || ''}|${S.ros?.updated || ''}|${S.an?.generated || ''}|${S.fg?.length || 0}`;
  const seedText = forecastSeedText({
    baseStamp, targetYear, divKey: spec.key,
    poolIds: pool.map(c => c.id),
    upcoming: S.up || [], overrides: S.ov || {}, referenceDate: now,
  });
  const rng = rngFrom(hashSeed(seedText));
  const counts = new Map();
  let vacantEnd = 0, titleBoutsTotal = 0;
  let vacancyEventsTotal = 0, forcedVacancyEventsTotal = 0;

  const initialLastFight = new Map(pool.map(c => [
    c.id, c.last ? parseDay(c.last)?.getTime() || 0 : 0,
  ]));
  const initialRematch = (() => {
    if (!champ) return null;
    for (const c of pool) {
      const loss = activity.get(c.id)?.lastTitleLoss;
      if (loss?.opp === champ.id && monthsBetween(parseDay(loss.date), now) <= 12) {
        return { loser: c.id, champ: champ.id, time: parseDay(loss.date).getTime() };
      }
    }
    return null;
  })();

  const initialElapsed = cadence.last ? monthsBetween(parseDay(cadence.last), now) : null;
  const initialMean = cadence.meanMonths * (1 + 0.05 * (champ?.ageExcess || 0));
  const initialResidual = gammaResidualSampler(
    cadence.shape, initialMean / cadence.shape, initialElapsed);
  const defenseDate = (fromTime, holder, conditionalElapsedMonths = null, firstDefense = false) => {
    const mean = cadence.meanMonths * (1 + 0.05 * (holder?.ageExcess || 0));
    const scale = mean / cadence.shape;
    const interval = conditionalElapsedMonths == null
      ? sampleGamma(rng, cadence.shape, scale)
      : initialResidual(rng);
    let date = fromTime + interval * MONTH_MS;
    if (firstDefense && holder?.injury) date += FORECAST_PARAMS.injuryDelayMonths * MONTH_MS;
    return date;
  };

  for (let sim = 0; sim < FORECAST_PARAMS.nSim; sim++) {
    const eta = new Map(), epsilon = new Map();
    for (const c of pool) {
      eta.set(c.id, normal(rng) * c.formSd); // eta em logit, sd=formSd clampado
      epsilon.set(c.id, normal(rng) * FORECAST_PARAMS.epsilonSd);
    }
    const state = {
      cur: champ?.id || null,
      lastFight: new Map(initialLastFight),
      momentum: new Map(pool.map(c => [c.id, c.momentum])),
      eliminator: new Set(),
      rematch: initialRematch ? { ...initialRematch } : null,
      titleBouts: 0,
    };
    let schedIdx = 0;
    /* Vacância reaplicável por posse: cada detentor (inicial ou coroado
       na temporada) tem seu próprio evento sorteado com a idade, lesão
       e inatividade dele. tenureId invalida sorteio de posse anterior;
       teto de vacâncias aleatórias por temporada + guarda de eventos
       impedem loop vaga->coroa->vaga. Quem vaga entra em
       excludedFromVacantIds e não disputa cinturão vago de novo na
       mesma temporada (qualquer vacância, aleatória ou forçada); pode
       desafiar o novo campeão em defesa, que não é disputa de vaga. */
    let tenureId = 0;
    let vacanciesUsed = 0;
    let vacancyEvent = null;
    const excludedFromVacantIds = new Set();
    const scheduleVacancy = (holderId, fromTime, inactiveMonths) => {
      if (!holderId || vacanciesUsed >= FORECAST_PARAMS.maxVacanciesPerSeason) return null;
      const holder = byId.get(holderId);
      const time = drawVacancyTime(rng, {
        ageExcess: holder?.ageExcess || 0,
        injury: !!holder?.injury,
        inactiveMonths,
        startTime: fromTime,
        endTime,
      });
      return Number.isFinite(time) ? { holder: holderId, tenure: tenureId, time } : null;
    };
    if (champ) vacancyEvent = scheduleVacancy(champ.id, nowTime, champInactiveMonths);
    let vacantBoutTime = Infinity;
    let nextDefenseTime = Infinity;
    /* v2.2: relógio da última defesa undisputed do detentor atual.
       Começa na última disputa undisputed da divisão (ou última luta do
       campeão, se a cadência não tiver data) e zera a cada disputa de
       cinturão simulada. Ao cruzar 14 meses sem defender, dispara
       vacância/unificação forçada. */
    let lastDefenseTime = cadence.last
      ? parseDay(cadence.last)?.getTime() || nowTime
      : (champLast ? parseDay(champLast)?.getTime() || nowTime : nowTime);
    let announcedDone = false;
    let announcedTime = Infinity;
    const hasBookedUndisputed = scheduled.some(f => f.undisputed && f.aInPool && f.bInPool &&
      (!state.cur || f.a === state.cur || f.b === state.cur));
    if (announcedTitle && state.cur) {
      const elapsed = cadence.last ? monthsBetween(parseDay(cadence.last), now) : null;
      announcedTime = defenseDate(nowTime, champ, elapsed, true);
    }
    if (state.cur && !hasBookedUndisputed) {
      const elapsed = cadence.last ? monthsBetween(parseDay(cadence.last), now) : null;
      nextDefenseTime = defenseDate(nowTime, champ, elapsed, true);
    } else if (!state.cur && !hasBookedUndisputed) {
      vacantBoutTime = nowTime + sampleGamma(rng, 2.2, 4 / 2.2) * MONTH_MS;
    }

    const available = (c, time) => {
      const last = state.lastFight.get(c.id) || 0;
      if (last && time - last < FORECAST_PARAMS.availabilityDays * DAY) return false;
      if (c.injury && c.id !== champ?.id &&
          time < nowTime + FORECAST_PARAMS.injuryDelayMonths * MONTH_MS) return false;
      return true;
    };
    const score = (c, time) => {
      let s = FORECAST_PARAMS.betaRank * c.rankScore +
        FORECAST_PARAMS.betaWhr * c.zWhr +
        FORECAST_PARAMS.betaMomentum * (state.momentum.get(c.id) || 0) +
        (state.eliminator.has(c.id) ? FORECAST_PARAMS.betaEliminator : 0) +
        (epsilon.get(c.id) || 0);
      if (state.rematch && state.rematch.loser === c.id && state.rematch.champ === state.cur &&
          monthsBetween(new Date(state.rematch.time), new Date(time)) <= 12) {
        s -= FORECAST_PARAMS.rematchPenalty;
      }
      /* v2.2: aperta o softmax multiplicando o vetor S_i por 1,25
         (epsilon já sorteado com sd 0,25). A penalidade de inatividade
         entra depois da escala para o piso do #1 valer no peso final:
         exp(ln(0,85)) = 0,85, ou seja, no máximo -15%. */
      const last = state.lastFight.get(c.id) || 0;
      const inactiveMonths = last ? monthsBetween(new Date(last), new Date(time)) : 24;
      return FORECAST_PARAMS.softmaxScale * s + inactivityPenalty(c.rank, inactiveMonths);
    };
    const pickSoftmax = (cands, time) => {
      const avail = cands.filter(c => available(c, time));
      if (!avail.length) return null;
      const scores = avail.map(c => score(c, time));
      const max = Math.max(...scores);
      const weights = scores.map(s => Math.exp(s - max));
      let r = rng() * weights.reduce((s, x) => s + x, 0);
      for (let i = 0; i < avail.length; i++) {
        r -= weights[i];
        if (r <= 0) return avail[i].id;
      }
      return avail.at(-1).id;
    };
    const afterTitleBout = (winner, loser, time) => {
      state.cur = winner;
      lastDefenseTime = time;
      state.titleBouts++;
      state.rematch = loser ? { loser, champ: winner, time } : null;
      /* Disputar cinturão expira o bônus de eliminatória dos dois. */
      expireEliminatorBonus(state.eliminator, winner, loser);
      const holder = byId.get(winner);
      nextDefenseTime = defenseDate(time, holder, null, !!holder?.injury && winner === champ?.id);
      vacantBoutTime = Infinity;
      /* Nova posse (inclusive defesa mantida): novo sorteio de vacância
         com os atributos do detentor; inatividade zera porque ele
         acabou de lutar e volta a contar se não defender. */
      tenureId++;
      vacancyEvent = scheduleVacancy(winner, time, 0);
    };
    const updateMomentum = (winner, loser) => {
      if (byId.has(winner)) {
        state.momentum.set(winner, clamp((state.momentum.get(winner) || 0) + 0.30, -0.35, 1.15));
      }
      if (byId.has(loser)) {
        state.momentum.set(loser, clamp((state.momentum.get(loser) || 0) - 0.35, -0.35, 1.15));
        expireEliminatorBonus(state.eliminator, loser); // perder na temporada expira o bônus
      }
    };

    for (let guard = 0; guard < 40; guard++) {
      const nextSched = schedIdx < datedScheduled.length ? datedScheduled[schedIdx] : null;
      const candidates = [
        nextSched ? [nextSched.time, 'scheduled'] : null,
        vacancyEvent && state.cur === vacancyEvent.holder && tenureId === vacancyEvent.tenure
          ? [vacancyEvent.time, 'vacancy'] : null,
        nextDefenseTime !== Infinity && state.cur ? [nextDefenseTime, 'defense'] : null,
        vacantBoutTime !== Infinity && !state.cur ? [vacantBoutTime, 'vacant'] : null,
        announcedTime !== Infinity && !announcedDone ? [announcedTime, 'announced'] : null,
        state.cur && lastDefenseTime
          ? [forcedVacancyTime(lastDefenseTime, nowTime), 'forced-vacancy']
          : null,
      ].filter(Boolean).sort((a, b) => a[0] - b[0]);
      if (!candidates.length || candidates[0][0] > endTime) break;
      const [time, type] = candidates[0];

      if (type === 'vacancy' || type === 'forced-vacancy') {
        /* Vacância aleatória atinge o detentor da posse sorteada (inicial
           ou novo campeão); o gatilho de 14 meses atinge qualquer
           detentor que cruze o limite sem defender. Quem vaga, por
           qualquer caminho, fica fora de disputa de cinturão vago pelo
           resto da temporada. Se a disputa vaga cair depois de 31/12,
           a temporada termina em Vago. */
        const holder = state.cur;
        const applies = !!holder && (type === 'forced-vacancy' ||
          (vacancyEvent && vacancyEvent.holder === holder && vacancyEvent.tenure === tenureId));
        vacancyEvent = null;
        if (applies) {
          vacanciesUsed++;
          vacancyEventsTotal++;
          if (type === 'forced-vacancy') forcedVacancyEventsTotal++;
          excludedFromVacantIds.add(holder);
          expireEliminatorBonus(state.eliminator, holder);
          state.cur = null;
          state.rematch = null;
          nextDefenseTime = Infinity;
          if (announcedTitle && !announcedDone &&
              (type === 'forced-vacancy' || excludedFromVacantIds.has(announcedTitle.b))) {
            /* Forçada: desafiante anunciado vira caminho forte na
               unificação, sem segundo evento duplicado. Se o anunciado
               é quem vagou, a anunciada morre e agenda-se a vaga. */
            if (!excludedFromVacantIds.has(announcedTitle.b)) {
              state.eliminator.add(announcedTitle.b);
            }
            announcedDone = true;
            announcedTime = Infinity;
          }
          if (!announcedTitle || announcedDone) {
            const mean = clamp(cadence.meanMonths * 0.6, 3, 7);
            vacantBoutTime = time + sampleGamma(rng, 2.2, mean / 2.2) * MONTH_MS;
          }
        }
        continue;
      }

      if (type === 'announced') {
        const f = announcedTitle;
        if (!state.cur) {
          if (excludedFromVacantIds.has(f.b)) {
            /* Anunciado vagou antes: não volta à vaga; agenda disputa vaga. */
            announcedDone = true;
            announcedTime = Infinity;
            const mean = clamp(cadence.meanMonths * 0.6, 3, 7);
            vacantBoutTime = time + sampleGamma(rng, 2.2, mean / 2.2) * MONTH_MS;
            continue;
          }
          const opp = pickSoftmax(pool.filter(c => c.id !== f.b &&
            !excludedFromVacantIds.has(c.id)), time);
          if (!opp) { announcedTime = time + 30 * DAY; continue; }
          announcedDone = true;
          const winner = rng() < seasonWinProb(f.b, opp, eta) ? f.b : opp;
          const loser = winner === f.b ? opp : f.b;
          state.lastFight.set(winner, time);
          state.lastFight.set(loser, time);
          updateMomentum(winner, loser);
          afterTitleBout(winner, loser, time);
          continue;
        }
        announcedDone = true;
        const winner = rng() < seasonWinProb(f.a, f.b, eta) ? f.a : f.b;
        const loser = winner === f.a ? f.b : f.a;
        state.lastFight.set(winner, time);
        state.lastFight.set(loser, time);
        updateMomentum(winner, loser);
        /* Disputa de cinturão anunciada expira o bônus dos dois, mesmo
           se o detentor atual já for outro e ninguém for coroado. */
        expireEliminatorBonus(state.eliminator, f.a, f.b);
        if (state.cur === f.a || state.cur === f.b) {
          afterTitleBout(winner, loser, time);
        }
        continue;
      }

      if (type === 'defense') {
        const challenger = pickSoftmax(pool.filter(c => c.id !== state.cur), time);
        if (!challenger) { nextDefenseTime = time + 30 * DAY; continue; }
        const holder = state.cur;
        const winner = rng() < seasonWinProb(challenger, holder, eta) ? challenger : holder;
        const loser = winner === challenger ? holder : challenger;
        state.lastFight.set(winner, time);
        state.lastFight.set(loser, time);
        updateMomentum(winner, loser);
        afterTitleBout(winner, loser, time);
        continue;
      }

      if (type === 'vacant') {
        const vacantPool = pool.filter(c => !excludedFromVacantIds.has(c.id));
        const a = pickSoftmax(vacantPool, time);
        const b = a ? pickSoftmax(vacantPool.filter(c => c.id !== a), time) : null;
        if (!a || !b) { vacantBoutTime = time + 30 * DAY; continue; }
        const winner = rng() < seasonWinProb(a, b, eta) ? a : b;
        const loser = winner === a ? b : a;
        state.lastFight.set(winner, time);
        state.lastFight.set(loser, time);
        updateMomentum(winner, loser);
        afterTitleBout(winner, loser, time);
        continue;
      }

      const f = nextSched;
      schedIdx++;
      const winner = rng() < seasonWinProb(f.a, f.b, eta) ? f.a : f.b;
      const loser = winner === f.a ? f.b : f.a;
      if (byId.has(f.a)) state.lastFight.set(f.a, time);
      if (byId.has(f.b)) state.lastFight.set(f.b, time);
      updateMomentum(winner, loser);

      /* Marcada undisputed é disputa de cinturão: expira o bônus dos
         dois mesmo se não coroar (detentor é outro, ou cinturão vago
         com ex-campeão excluído da vaga na temporada). */
      if (f.undisputed) expireEliminatorBonus(state.eliminator, f.a, f.b);
      const canCrown = f.undisputed && f.aInPool && f.bInPool &&
        (state.cur
          ? (f.a === state.cur || f.b === state.cur)
          : !excludedFromVacantIds.has(f.a) && !excludedFromVacantIds.has(f.b));
      if (canCrown) {
        afterTitleBout(winner, loser, time);
      } else {
        const oppRank = winner === f.a ? f.bRank : f.aRank;
        const oppIsChamp = !!champ && loser === champ.id;
        if (!f.undisputed && byId.has(winner) && winner !== state.cur &&
            (f.kind === 'eliminator' || oppIsChamp || (oppRank != null && oppRank <= 5))) {
          state.eliminator.add(winner);
        }
        if (state.cur && nextDefenseTime === Infinity && !hasBookedUndisputed) {
          nextDefenseTime = defenseDate(time, byId.get(state.cur), null, false);
        }
      }
    }

    titleBoutsTotal += state.titleBouts;
    if (!state.cur) vacantEnd++;
    else counts.set(state.cur, (counts.get(state.cur) || 0) + 1);
  }

  const reasonFor = c => {
    const act = activity.get(c.id);
    const booked = scheduled.find(f => f.a === c.id || f.b === c.id);
    if (c.id === champ?.id) {
      if (c.auditException) return T('Champion · roster divergence', 'Campeão · divergência de roster');
      if (booked?.announced) return T('Announced title bout', 'Disputa anunciada');
      if (booked?.undisputed) return T('Booked defense', 'Defesa marcada');
      if (c.inactiveMonths != null && c.inactiveMonths > 12) return T('Inactive > 12 mo', 'Inativo > 12m');
      if (c.injury) return T('Injury signal', 'Sinal de lesão');
      if (c.ageExcess > 0) return T('Above age threshold', 'Acima do limiar etário');
      return T('Current champion', 'Campeão atual');
    }
    if (booked?.announced) return T('Announced title bout', 'Disputa anunciada');
    if (booked?.undisputed) return T('Booked title bout', 'Disputa marcada');
    if (booked?.kind === 'eliminator') return T('Booked eliminator', 'Eliminatória marcada');
    if (Number.isFinite(c.whr) && c.whr === maxWhr) return T('Highest WHR in pool', 'Maior WHR do pool');
    if ((act?.streak || 0) >= 3 && (act?.finishes3 || 0) >= 2) {
      return T('Streak + finishes', 'Sequência + interrupções');
    }
    if ((act?.streak || 0) >= 3) return T('Win streak', 'Sequência de vitórias');
    if (c.source === 'whr') return T('WHR outside official Top 10', 'WHR fora do Top 10 oficial');
    if (c.inactiveMonths != null && c.inactiveMonths > 12) return T('Inactive > 12 mo', 'Inativo > 12m');
    if (c.injury) return T('Injury signal', 'Sinal de lesão');
    if (c.rank) return T(`Official #${c.rank}`, `#${c.rank} oficial`);
    return T('Booked-fight path', 'Via luta marcada');
  };

  const ranked = pool
    .map(c => ({
      ...c,
      pct: ((counts.get(c.id) || 0) / FORECAST_PARAMS.nSim) * 100,
      reason: reasonFor(c),
      tag: reasonFor(c),
      photo: photoOf(c.id),
    }))
    .sort((a, b) => b.pct - a.pct || b.zWhr - a.zWhr);
  const vacantPct = (vacantEnd / FORECAST_PARAMS.nSim) * 100;
  /* v2.2: Top 3 sempre preenchido com os 3 maiores >=2%. Outros soma
     do 4º em diante; se o 3º tiver <2%, ele não é exibido e sua massa
     entra em Outros, mantendo Top exibido + Outros + Vago = 100%. */
  const displayed = ranked.slice(0, 3).filter(c => c.pct >= FORECAST_PARAMS.displayCutPct);
  const othersPct = Math.max(0, 100 - vacantPct - displayed.reduce((s, c) => s + c.pct, 0));
  const displayItems = [
    ...displayed.map(c => ({ key: c.id, pct: c.pct })),
    { key: '__others', pct: othersPct },
    { key: '__vacant', pct: vacantPct },
  ];
  const displayInts = apportionDisplay(displayItems);
  displayed.forEach((c, i) => { c.displayPct = displayInts[i]; });
  const othersDisplayPct = displayInts[displayed.length];
  const vacantDisplayPct = displayInts[displayed.length + 1];
  const champPct = champ ? (ranked.find(c => c.id === champ.id)?.pct || 0) : 0;
  const surprise = ranked.find(c => c.id !== champ?.id &&
    (c.source === 'whr' || (c.rank || 99) > 6)) || null;

  return {
    ...spec,
    champ,
    officialChamp,
    champException,
    champOtherDivBooked,
    champPct,
    champDisplayPct: Math.round(champPct),
    scheduled,
    announcedTitle,
    scheduledTitles: scheduled.filter(f => f.undisputed),
    shortHeader: forecastShortHeader(scheduled),
    excluded,
    pool: ranked,
    poolSize: ranked.length,
    whrExtraCount: ranked.filter(c => c.source === 'whr').length,
    surprise,
    cadence: cadence.rate,
    cadenceMeanMonths: cadence.meanMonths,
    cadenceShape: cadence.shape,
    cadenceCount: cadence.count,
    cadenceIntervalCount: cadence.intervalCount,
    cadenceSource: cadence.source,
    cadenceRawMeanMonths: cadence.rawMeanMonths,
    cadenceRawShape: cadence.rawShape,
    cadenceShrinkWeight: cadence.shrinkWeight,
    cadencePooledMeanMonths: cadence.pooledMeanMonths,
    cadencePooledShape: cadence.pooledShape,
    expectedBouts: titleBoutsTotal / FORECAST_PARAMS.nSim,
    vacancyProb: vacancyProb * 100,
    vacancyAnnual: vacancyAnnual * 100,
    vacancyEventsPerSim: vacancyEventsTotal / FORECAST_PARAMS.nSim,
    forcedVacancyEventsPerSim: forcedVacancyEventsTotal / FORECAST_PARAMS.nSim,
    seedHash: stableHashHex(seedText),
    champInactiveMonths,
    top: displayed,
    othersPct,
    othersDisplayPct,
    vacantPct,
    vacantDisplayPct,
    nSim: FORECAST_PARAMS.nSim,
    model: 'Blend',
  };
}

/* Cache alinhado à semente: base/ano + hash upcoming/overrides + dia
   de referência. Sem isso, trocar S.up/S.ov na sessão devolveria o
   resultado velho com semente nova prometida. */
const forecastCacheKey = (year, now = new Date()) =>
  `v2.2|${year}|${S.meta?.updated || ''}|${S.urk?.released || ''}|${S.ros?.updated || ''}|${S.an?.generated || ''}|${S.fg?.length || 0}` +
  `|ref:${referenceDateKey(now)}|up:${stableHashHex(S.up || [])}|ov:${stableHashHex(S.ov || {})}|${S.pt}`;

export function forecastResults(year) {
  const now = new Date();
  const key = forecastCacheKey(year, now);
  if (!cache.has(key)) {
    cache.set(key, FORECAST_DIVS.map(d => simulateDivision(d, year, now)).filter(Boolean));
  }
  return cache.get(key);
}

export function forecastExportSpec(year, results, group = null) {
  const baseDate = S.urk?.released || S.meta?.updated?.slice(0, 10) ||
    new Date().toISOString().slice(0, 10);
  const filtered = group ? results.filter(r => r.group === group) : results;
  const groupLabel = group === 'M' ? T("Men's", 'Masculino')
    : group === 'F' ? T("Women's", 'Feminino') : '';
  const excludedText = r => (r.excluded || []).length
    ? r.excluded.map(x => `${x.name} (${x.reason})`).join('; ')
    : '—';
  const nSimText = FORECAST_PARAMS.nSim.toLocaleString(S.pt ? 'pt-BR' : 'en-US');
  const footer = [
    T(`Base ${baseDate} · Linear/undisputed belt · ${nSimText} scenarios per division`,
      `Base ${baseDate} · Cinturão linear/undisputed · ${nSimText} cenários por divisão`),
    T('Others = 4th place onward (displayed Top 3 are the three largest at 2% or more) · Vacant = no undisputed champion on Dec 31',
      'Outros = do 4º em diante (Top 3 exibido são os três maiores com pelo menos 2%) · Vago = sem campeão undisputed em 31/12'),
    T('Roster cuts are listed per division. Provisional parameters pending walk-forward backtest.',
      'Cortes de roster listados por divisão. Parâmetros provisórios, pendentes de backtest walk-forward.'),
  ];
  const methodology = T(
    'Method: hard roster/division eligibility; champion + eligible official Top 10 + up to 5 extras by effective WHR (whr_eff, never raw WHR); Blend fight probabilities with temperature 1.08 and latent season form sd=clamp(gamma*whr_sd, 0.18, 0.45); softmax matchmaking scaled by 1.25 with epsilon sd 0.25 and eliminator bonus expiring after a title bout or a loss; Gamma renewal cadence shrunk division-to-pooled (7.83mo, k=4.12, weight n/(n+8)); vacancy hazard reapplied to every holder, former champion out of vacant-belt bouts for the season; explicit Vacant state. Integer percentages; displayed Top 3 are the three largest at 2% or more and Others starts at 4th.',
    'Método: elegibilidade dura por roster/divisão; campeão + Top 10 oficial elegível + até 5 extras por WHR efetivo (whr_eff, nunca WHR bruto); probabilidades Blend com temperatura 1,08 e forma latente da temporada sd=clamp(gama*whr_sd, 0,18, 0,45); matchmaking softmax multiplicado por 1,25 com epsilon sd 0,25 e bônus de eliminatória expirando após disputar cinturão ou perder; cadência de renovação Gamma com shrinkage divisão→pooled (7,83m, k=4,12, peso n/(n+8)); hazard de vacância reaplicado a cada detentor, ex-campeão fora de disputa de vaga na temporada; estado Vago explícito. Percentuais inteiros; Top 3 exibido são os três maiores com pelo menos 2% e Outros começa no 4º.');
  return {
    kind: 'forecast',
    layout: group ? 'social' : 'complete',
    group,
    file: `prognostico-campeoes-${year}${group ? '-' + (group === 'M' ? 'masculino' : 'feminino') : ''}`,
    title: T(
      `Year-End Champions${groupLabel ? ' — ' + groupLabel : ''} — Dec 31, ${year}`,
      `Prognóstico de Campeões${groupLabel ? ' — ' + groupLabel : ''} — 31/12/${year}`),
    sub: T(
      `Linear/undisputed belt · base ${baseDate} · ${nSimText} scenarios per division`,
      `Cinturão linear/undisputed · base ${baseDate} · ${nSimText} cenários por divisão`),
    footer,
    methodology,
    cols: [
      T('Division', 'Divisão'), T('Favorite', 'Favorito'), '%',
      T('Tag', 'Tag'),
      T('2nd candidate', '2º candidato'), '%', T('Tag', 'Tag'),
      T('3rd candidate', '3º candidato'), '%', T('Tag', 'Tag'),
      T('Others', 'Outros'), T('Vacant', 'Vago'),
      T('Champion retains', 'Campeão mantém'), T('Expected title bouts', 'Disputas esperadas'),
      T('Excluded by roster/division', 'Excluídos por roster/divisão'),
    ],
    rows: filtered.map(r => [
      `${r.kg} kg · ${T(r.key, r.pt)}`,
      r.top[0]?.name || '—', r.top[0] ? pctInt(r.top[0].displayPct) : '—', r.top[0]?.reason || '—',
      r.top[1]?.name || '—', r.top[1] ? pctInt(r.top[1].displayPct) : '—', r.top[1]?.reason || '—',
      r.top[2]?.name || '—', r.top[2] ? pctInt(r.top[2].displayPct) : '—', r.top[2]?.reason || '—',
      pctInt(r.othersDisplayPct), pctInt(r.vacantDisplayPct),
      r.champ ? pctInt(r.champDisplayPct) : T('vacant', 'vago'),
      numText(r.expectedBouts),
      excludedText(r),
    ]),
    forecast: filtered.map(r => ({
      group: r.group,
      kg: r.kg,
      division: T(r.key, r.pt),
      champName: r.champ?.name || r.officialChamp?.name || T('Vacant', 'Vago'),
      champPct: r.champDisplayPct,
      champAuditException: !!r.champ?.auditException,
      expectedBouts: r.expectedBouts,
      cadence: r.cadence,
      excludedText: excludedText(r),
      header: r.shortHeader,
      scheduled: r.scheduled.map(f => ({
        date: f.date, aName: f.aName, bName: f.bName, kind: f.kind,
        announced: !!f.announced, inferredTitle: !!f.inferredTitle,
      })),
      candidates: r.top.map(c => ({
        name: c.name,
        pct: c.displayPct,
        rank: c.rank,
        reason: c.reason,
        tag: c.tag,
        photo: c.photo,
        isChamp: c.id === r.champ?.id,
        auditException: !!c.auditException,
      })),
      othersPct: r.othersDisplayPct,
      vacantPct: r.vacantDisplayPct,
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

    if (!ready && !cache.has(forecastCacheKey(year))) {
      const total = (FORECAST_PARAMS.nSim * FORECAST_DIVS.length)
        .toLocaleString(S.pt ? 'pt-BR' : 'en-US');
      M(`<h1>${T(`Year-End Champions (${year})`, `Prognóstico de Campeões — 31/12/${year}`)}</h1>
         <div class="card fcst-loading" role="status" aria-live="polite" aria-busy="true">
           <b>${T(`Running ${total} simulated seasons…`, `Rodando ${total} temporadas simuladas…`)}</b>
           <span>${T('Linear/undisputed belt, roster eligibility, booked bouts, Gamma renewal cadence and Blend probabilities.',
             'Cinturão linear/undisputed, elegibilidade por roster, lutas marcadas, cadência de renovação Gamma e probabilidades Blend.')}</span>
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
      const label = `${c.name}: ${pctInt(c.displayPct)}. ${c.reason}`;
      return `<li class="fcst-cand${idx === 0 ? ' fav' : ''}">
        <a class="fcst-person" href="#/fighter/${encodeURIComponent(c.id)}" aria-label="${esc(label)}">
          ${av(c.id, c.name, 'sm')}
          <span class="fcst-person-txt">
            <span class="fcst-name">${idx === 0 ? '<span aria-hidden="true">★</span> ' : ''}${esc(c.name)}${c.id === r.champ?.id ? ` <span class="tag fcst-tag">${T('champion', 'campeão')}</span>` : ''}${c.auditException ? ` <span class="tag fcst-tag">${T('roster audit', 'auditoria roster')}</span>` : ''}</span>
            <span class="fcst-reason">${esc(c.reason)}</span>
          </span>
          <strong class="fcst-pct">${pctInt(c.displayPct)}</strong>
        </a>
        <span class="fcst-meter" role="meter" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${c.displayPct}">
          <i aria-hidden="true" style="width:${Math.max(1.5, Math.min(100, c.pct))}%"></i>
        </span>
      </li>`;
    };

    const divisionCard = r => {
      const fav = r.top[0];
      const status = r.scheduled.length
        ? r.scheduled.map(f => f.announced
          ? `${T('Announced title bout', 'Disputa anunciada')}: ${esc(f.aName)} × ${esc(f.bName)} · ${T('no date yet', 'sem data')}`
          : f.kind === 'title'
            ? `${T('Booked title bout', 'Disputa marcada')}: ${esc(f.aName)} × ${esc(f.bName)} · ${fmt(f.date)}`
            : f.kind === 'eliminator'
              ? `${T('Booked eliminator', 'Eliminatória marcada')}: ${esc(f.aName)} × ${esc(f.bName)} · ${fmt(f.date)}`
              : `${T('Contender path', 'Caminho de contender')}: ${esc(f.aName)} × ${esc(f.bName)} · ${fmt(f.date)}`).join('<br>')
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
          <div class="fcst-bigpct" aria-label="${esc(T('Favorite probability', 'Probabilidade do favorito'))}: ${fav ? pctInt(fav.displayPct) : '—'}">
            ${fav ? pctInt(fav.displayPct) : '—'}<small>${T('favorite', 'favorito')}</small>
          </div>
        </header>
        <ol class="fcst-list">${r.top.map((c, i) => candidateRow(r, c, i)).join('')}</ol>
        <footer class="fcst-foot">
          <span>${r.champ
            ? `${T('Champion retains', 'Campeão mantém')}: <b>${pctInt(r.champDisplayPct)}</b>`
            : T('Belt currently vacant', 'Cinturão atualmente vago')}</span>
          <span>${T('Others', 'Outros')}: <b>${pctInt(r.othersDisplayPct)}</b></span>
          <span>${T('Vacant', 'Vago')}: <b>${pctInt(r.vacantDisplayPct)}</b></span>
          <span>${T('Cadence', 'Cadência')}: <b>${numText(r.cadence)}/${T('yr', 'ano')}</b></span>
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

    const nSimText = FORECAST_PARAMS.nSim.toLocaleString(S.pt ? 'pt-BR' : 'en-US');
    M(`<div class="fcst-hero">
        <div>
          <h1>${T(`Year-End Champions (${year})`, `Prognóstico de Campeões — 31/12/${year}`)}</h1>
          <p class="fcst-lede">${T(
            'Linear/undisputed belt only, with an explicit Vacant state: roster-filtered pool, booked eliminators, softmax matchmaking and a statistical tag beside every photo.',
            'Só cinturão linear/undisputed, com estado Vago explícito: pool filtrado pelo roster, eliminatórias marcadas, matchmaking softmax e tag estatística ao lado de cada foto.')}</p>
        </div>
        <div class="fcst-export card" aria-label="${esc(T('Export forecast', 'Exportar prognóstico'))}">
          <b>${T('Share this forecast', 'Compartilhar o prognóstico')}</b>
          <span>${T('Complete PNG, or 1080×1350 social PNGs for men/women with photos and tags.',
            'PNG completo ou PNGs sociais 1080×1350 masculino/feminino, com fotos e tags.')}</span>
          <span class="fcst-export-row"><span>${T('Complete', 'Completo')}</span><span class="xbar" data-xk="forecast"></span></span>
          <span class="fcst-export-row"><span>Social · ${T("Men's", 'Masculino')}</span><span class="xbar" data-xk="forecast-m" data-xonly="png" data-xlabel="PNG Social M"></span></span>
          <span class="fcst-export-row"><span>Social · ${T("Women's", 'Feminino')}</span><span class="xbar" data-xk="forecast-f" data-xonly="png" data-xlabel="PNG Social F"></span></span>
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
          `${nSimText} simulations per division. Integer percentages; Top 3 shown at 2% or more, Others from 4th onward. Same data, same result.`,
          `${nSimText} simulações por divisão. Percentuais inteiros; Top 3 exibido com pelo menos 2%, Outros do 4º em diante. Mesma base, mesmo resultado.`)}</p>
      </div>

      <section class="fcst-summary" aria-label="${esc(T('Forecast summary', 'Resumo do prognóstico'))}">
        <div class="card"><b>${numText(expectedChanges)}</b><span>${T('expected title changes', 'trocas de cinturão esperadas')}</span></div>
        <div class="card"><b>${safest ? pctInt(safest.champDisplayPct) : '—'}</b><span>${T('safest champion', 'campeão mais seguro')}${safest ? `: ${esc(safest.champ.name)}` : ''}</span></div>
        <div class="card"><b>${riskiest ? pctInt(riskiest.champDisplayPct) : '—'}</b><span>${T('champion most at risk', 'campeão mais ameaçado')}${riskiest ? `: ${esc(riskiest.champ.name)}` : ''}</span></div>
        <div class="card"><b>${booked}</b><span>${T('booked relevant bouts in horizon', 'lutas relevantes marcadas no horizonte')}</span></div>
        <div class="card"><b>${excludedCount}</b><span>${T('names cut by roster/division', 'nomes cortados por roster/divisão')}</span></div>
        <div class="card"><b>${surprise ? pctInt(Math.round(surprise.pct)) : '—'}</b><span>${T('biggest surprise path', 'maior caminho de zebra')}${surprise ? `: ${esc(surprise.name)} (${esc(T(surprise.division.key, surprise.division.pt))})` : ''}</span></div>
      </section>

      <details class="gloss fcst-method">
        <summary>${T('How this forecast works', 'Como este prognóstico é calculado')}</summary>
        <p>${T(
          'Estimand: undisputed/linear champion on Dec 31, excluding interim and BMF belts. If vacancy happens and no new undisputed bout is completed by Dec 31, that season counts as Vacant, so displayed Top 3 + Others + Vacant sum to 100%.',
          'Estimando: campeão undisputed/linear em 31/12, excluindo cinturão interino e BMF. Se houver vacância sem nova disputa undisputed concluída até 31/12, a temporada conta como Vago; assim Top 3 exibido + Outros + Vago somam 100%.')}</p>
        <p>${T(
          'Eligibility is hard: active roster and roster_div equal to the division. The pool is champion + eligible official Top 10 + up to 5 extras by effective WHR (whr_eff; fallback converged JS WHR minus physDecay, never raw analytics WHR) outside the Top 10 (minimum 3 UFC fights and one fight in the last 18 months) + eligible fighters booked against the Top 10. The official champion remains the initial holder even under roster/status divergence, with an audit badge.',
          'A elegibilidade é dura: roster ativo e roster_div igual à divisão. O pool é campeão + Top 10 oficial elegível + até 5 extras por WHR efetivo (whr_eff; fallback WHR JS convergido menos physDecay, nunca o WHR bruto do analytics) fora do Top 10 (mínimo de 3 lutas no UFC e uma luta nos últimos 18 meses) + elegíveis com luta marcada contra o Top 10. O campeão oficial continua detentor inicial mesmo com divergência de roster/status, com selo de auditoria.')}</p>
        <p>${T(
          'Fight probability always uses Blend: logit(p) = logit(pBlend)/1.08 + etaA - etaB, where eta is latent season form in logit scale with sd formSd=clamp(gamma*whr_sd, 0.18, 0.45), gamma=1/800. No fixed 0.82 shrink and no model switching. Age adds no extra fight-probability penalty beyond the base models; it only affects vacancy and cadence, with thresholds 35 years up to 66 kg, 37 years from 70-84 kg and 39 years at 93/120 kg.',
          'A probabilidade de luta usa sempre o Blend: logit(p) = logit(pBlend)/1,08 + etaA - etaB, com eta como forma latente da temporada em escala de logit, desvio formSd=clamp(gama*whr_sd, 0,18, 0,45), gama=1/800. Sem encolhimento fixo de 0,82 e sem troca de modelo. Idade não recebe penalidade extra em p(luta) além dos modelos base; ela atua só em vacância e cadência, com limiares de 35 anos até 66 kg, 37 anos de 70-84 kg e 39 anos em 93/120 kg.')}</p>
        <p>${T(
          'Challenger matchmaking is an orthogonal softmax: rank score, standardized effective WHR, momentum (win streak capped at 5 plus finishes in the last 3), eliminator indicator (+1.75, expiring after contesting a title bout or losing any bout in the season) and one matchmaking noise per fighter-season (epsilon sd 0.25), with the whole score vector multiplied by 1.25 in v2.2. Inactivity after 9 months penalizes the logit, but the official #1 is protected: that penalty is floored at ln(0.85), at most -15% in softmax weight. Only fighters available at least 90 days after their last simulated fight can challenge. Immediate rematch against the same champion within 12 months takes a moderate score penalty.',
          'O matchmaking do desafiante é softmax ortogonal: escore de ranking, WHR efetivo padronizado, momentum (sequência com teto 5 + interrupções nas últimas 3), indicador de eliminatória (+1,75, expirando após disputar cinturão ou perder qualquer luta na temporada) e um ruído de negociação por lutador-temporada (epsilon sd 0,25), com o vetor de escores multiplicado por 1,25 na v2.2. Inatividade acima de 9 meses penaliza o logit, mas o #1 oficial é protegido: essa penalidade tem piso ln(0,85), no máximo -15% no peso softmax. Só desafia quem está disponível com pelo menos 90 dias desde a última luta simulada. Revanche imediata contra o mesmo campeão em até 12 meses recebe penalidade moderada no escore.')}</p>
        <p>${T(
          'Booked bouts happen on their dates; champion-vs-ranked bouts in upcoming data count as linear title bouts even if the title flag is missing, and reciprocal champion/challenger next fields without a booked date enter as an announced title bout at an uncertain first-defense date. Extra defenses follow a Gamma renewal process from undisputed title-bout intervals in the division over the last 10 years, shrunk toward the pooled cadence (mean 7.83 months, shape k=4.12) with division weight w=n/(n+8) for n intervals, mean linearly and shape in log scale, conditioned on time already elapsed since the last undisputed bout. Age excess stretches the expected interval by 5% per year; injury signal delays the next defense by about 4 months without automatic vacancy. Annual vacancy in v2.2 is min(40%; 4.5% + 3.5% per year of age excess + 8% if injury signal + inactivity bonus of 3/7/13 points above 9/12/18 months), applied as a hazard re-drawn for every holder crowned during the season with the age, injury signal and inactivity of that holder. If the holder crosses 14 months without defending inside the simulated season, forced vacancy/unification triggers; whoever vacates, by any path, cannot contest a vacant belt again that season. The deterministic seed hashes base/year/division plus upcoming, overrides and the reference date.',
          'Lutas marcadas acontecem nas datas; campeão contra ranqueado nos dados de próximos eventos conta como disputa linear mesmo sem flag de título, e next recíproco campeão/desafiante sem data entra como disputa anunciada em data incerta de primeira defesa provável. Defesas extras seguem processo de renovação Gamma dos intervalos entre disputas undisputed da divisão nos últimos 10 anos, com shrinkage para a cadência pooled (média 7,83 meses, shape k=4,12) e peso da divisão w=n/(n+8) para n intervalos, média linear e shape em escala log, condicionado ao tempo já decorrido desde a última disputa. Excesso de idade alonga o intervalo esperado em 5% ao ano; sinal de lesão atrasa a próxima defesa em cerca de 4 meses, sem vacância automática. A vacância anual na v2.2 é min(40%; 4,5% + 3,5% por ano de excesso de idade + 8% se houver sinal de lesão + bônus de inatividade de 3/7/13 pontos acima de 9/12/18 meses), aplicada como hazard resorteado para cada detentor coroado na temporada, com idade, sinal de lesão e inatividade dele. Se o detentor cruzar 14 meses sem defender dentro da temporada simulada, dispara vacância/unificação forçada; quem vaga, por qualquer caminho, não disputa cinturão vago de novo na temporada. A semente determinística faz hash de base/ano/divisão mais upcoming, overrides e data de referência.')}</p>
        <p>${T(
          'Percentages are integers because Monte Carlo error is around one percentage point. Parameters are provisional until the walk-forward backtest with frozen historical snapshots calibrates temperature, latent-form scale and matchmaking betas.',
          'Os percentuais são inteiros porque o erro Monte Carlo fica em torno de um ponto percentual. Os parâmetros são provisórios até o backtest walk-forward com snapshots históricos congelados calibrar temperatura, escala da forma latente e betas de matchmaking.')}</p>
      </details>

      ${group('M', T("Men's divisions (8)", 'Masculino (8 divisões)'))}
      ${group('F', T("Women's divisions (3)", 'Feminino (3 divisões)'))}
      <p class="mu sm fcst-source">${T('Official rankings', 'Ranking oficial')}: ${esc(S.urk?.released || '—')} · ${T('database', 'base')}: ${esc(S.meta?.updated?.slice(0, 10) || '—')} · ${T('linear/undisputed belt', 'cinturão linear/undisputed')} · ${nSimText} ${T('scenarios per division', 'cenários por divisão')}</p>`);

    const select = $('#forecast-year');
    if (select) {
      select.onchange = e => render(Number(e.target.value), true);
      if (restoreFocus) select.focus({ preventScroll: true });
    }
  };

  render(defaultForecastYear(now));
}
