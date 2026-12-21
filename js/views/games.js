/* js/views/games.js — War Room do Matchmaker (UFC Event Promoter & Booking Simulator) + ponte legada.
 *
 * Inspirado em WMMA5 (World of Mixed Martial Arts 5), Journey of Wrestling e Leather:
 * - 8 arenas reais pelo mundo com física própria (cage 25ft Apex, altitude 2.240m CDMX,
 *   cultura técnica de Saitama, exigência do MSG, Site Fee de Abu Dhabi e fator casa real).
 * - Arquitetura real de evento (Prelims -> Opener do Main Card -> Co-Main -> Main Event),
 *   nos modos Carreira Promoter (com Caixa, Prestígio e Teto Salarial) ou Sandbox Livre.
 * - Química e narrativas reais extraídas da base histórica (Revanche/Trilogia, Cinturão,
 *   Choque de Invictos, Striker vs Grappler, Herói da Casa, Superluta entre divisões).
 * - Semana da Luta & Pesagem Oficial com decisões interativas (multa de 30% em Catchweight
 *   ou substituto de última hora).
 * - Motor de simulação round a round acoplado ao motor estatístico real (probs, OPA™,
 *   DLI, Chin Index, Cardio Livre de Estado, 3 juízes 10-Point Must e técnicas reais).
 * - Pós-evento com Curva de Calor da Arena (SVG), Estrutura Oficial de Bônus UFC 2026
 *   ($100k FOTN/POTN + $25k por Finish extra, ou Gala $300k), Balanço P&L e Pôster PNG KCD.
 *   Coletiva Pós-Luta e Pôster Oficial PNG (1080x1440) no tema Códice KCD.
 */
import { $, M, S, T, av, esc, mid, saveMe, styLabel } from '../state.js';
import { fetchJson } from '../data.js';
import { DIV_LBS, STD, ctryKey, divOf, ensureCards, pc, physDecay, probs } from '../models.js';
import { loadLegacy as initGames } from '../legacy-bridge.js';

export { initGames };

const lastName = n => {
  const p = String(n || '').trim().split(/\s+/);
  if (p.length >= 2 && /^(jr\.?|sr\.?|ii|iii|iv)$/i.test(p.at(-1))) return p.slice(-2).join(' ');
  return p.at(-1) || '';
};

/* ================= 1) ARENAS MUNDIAIS (FÍSICA + ECONOMIA + TORCIDA) ================= */
export const VENUES = [
  {
    id: 'tmobile', name: 'T-Mobile Arena', city: 'Las Vegas, USA', flag: '🇺🇸',
    cap: 20000, rent: 1150, salaryCap: 7200, ticket: 410, siteFee: 0,
    cage: '30ft', alt: false, ppvMult: 1.25, crowdStrict: 1.0, techBonus: false,
    home: ['usa'],
    tagPt: 'PPV Capital · Teto $7.200k · +25% PPV Cinturão', tagEn: 'PPV Capital · $7,200k Cap · +25% Title PPV',
    descPt: 'Palco da International Fight Week (13 lutas). Octógono de 30 pés, ingressos premium e bônus comercial para disputas de cinturão.',
    descEn: 'Home of International Fight Week (13 bouts). 30ft cage, premium gate, and PPV multiplier for title bouts.'
  },
  {
    id: 'msg', name: 'Madison Square Garden', city: 'New York, USA', flag: '🗽',
    cap: 20789, rent: 1550, salaryCap: 8200, ticket: 535, siteFee: 0,
    cage: '30ft', alt: false, ppvMult: 1.32, crowdStrict: 1.65, techBonus: false,
    home: ['usa'],
    tagPt: 'Maior Teto ($8.200k) · Torcida Implacável', tagEn: 'Highest Cap ($8,200k) · Ruthless Crowd',
    descPt: 'A Meca dos esportes de combate: maior bilheteria e orçamento do planeta para supercards de 13 lutas, mas lutas mornas esfriam a arena rápido.',
    descEn: 'The World’s Most Famous Arena: massive gate and $8.2M payroll cap for 13-bout supercards, but slow fights cool NY fast.'
  },
  {
    id: 'rio', name: 'Farmasi Arena', city: 'Rio de Janeiro, Brasil', flag: '🇧🇷',
    cap: 15430, rent: 560, salaryCap: 5800, ticket: 185, siteFee: 0,
    cage: '30ft', alt: false, ppvMult: 1.08, crowdStrict: 0.9, techBonus: false,
    home: ['brazil'],
    tagPt: 'Caldeirão · Teto $5.800k · +30% Hype Brasil', tagEn: 'Hostile Cauldron · $5,800k Cap · +30% Brazil Hype',
    descPt: 'Torcida ensurdecedora nas 13 lutas: brasileiros ganham +30% de apelo local, gás extra no round final e vantagem empírica em decisões divididas.',
    descEn: 'Electric Brazilian crowd boosts local stars (+30% hype), late-round grit, and split-decision home edge.'
  },
  {
    id: 'abudhabi', name: 'Etihad Arena', city: 'Yas Island, Abu Dhabi', flag: '🇦🇪',
    cap: 18000, rent: 720, salaryCap: 7600, ticket: 350, siteFee: 1400,
    cage: '30ft', alt: false, ppvMult: 1.18, crowdStrict: 0.95, techBonus: false,
    home: ['russia', 'uae', 'kazakhstan', 'uzbekistan', 'tajikistan', 'morocco', 'georgia', 'azerbaijan', 'egypt'],
    tagPt: 'Fight Island · Teto $7.600k · +$1.400k Site Fee', tagEn: 'Fight Island · $7,600k Cap · +$1,400k Site Fee',
    descPt: 'Subsídio oficial de +$1.400k na receita do evento e orçamento pesado para cards de 13 lutas com estrelas do Cáucaso e Oriente Médio.',
    descEn: 'Includes a guaranteed +$1,400k host site fee and $7.6M budget for 13-fight cards featuring Caucasus & Middle East stars.'
  },
  {
    id: 'apex', name: 'UFC Apex', city: 'Las Vegas, USA', flag: '🎥',
    cap: 1000, rent: 180, salaryCap: 3600, ticket: 260, siteFee: 950,
    cage: '25ft', alt: false, ppvMult: 0.75, crowdStrict: 0.75, techBonus: false,
    home: [],
    tagPt: 'Cage 25 Pés · Teto $3.600k · +12% Finishes/TD', tagEn: '25ft Cage · $3,600k Cap · +12% Finishes/TD',
    descPt: 'Estúdio oficial de 13 lutas com cota de transmissão Paramount+ (+$950k) e aluguel mínimo. O cage menor de 25 pés força trocas francas, quedas e finalizações.',
    descEn: '13-bout broadcast studio with +$950k Paramount+ broadcast credit and low rent. Smaller 25ft cage spikes finishes and takedowns.'
  },
  {
    id: 'o2', name: 'The O2 Arena', city: 'London, United Kingdom', flag: '🇬🇧',
    cap: 20000, rent: 860, salaryCap: 6200, ticket: 295, siteFee: 0,
    cage: '30ft', alt: false, ppvMult: 1.12, crowdStrict: 0.95, techBonus: false,
    home: ['uk', 'ireland', 'france', 'poland', 'spain'],
    tagPt: 'Europa Lotada · Teto $6.200k · +28% Europeus', tagEn: 'Euro Sellout · $6,200k Cap · +28% Euro Stars',
    descPt: 'Arena vibrante para cards europeus de 13 lutas: estrelas britânicas e europeias lotam os 20 mil lugares com atmosfera de estádio.',
    descEn: 'Packed UK atmosphere: British and European fighters drive massive attendance across a full 13-bout card.'
  },
  {
    id: 'cdmx', name: 'Arena CDMX', city: 'Cidade do México (2.240m)', flag: '🇲🇽',
    cap: 22300, rent: 620, salaryCap: 5600, ticket: 170, siteFee: 0,
    cage: '30ft', alt: true, ppvMult: 1.06, crowdStrict: 0.9, techBonus: false,
    home: ['mexico', 'ecuador', 'peru', 'colombia', 'argentina'],
    tagPt: 'Altitude 2.240m · Teto $5.600k · Drena Cardio', tagEn: '7,350ft Altitude · $5,600k Cap · Taxes Cardio',
    descPt: 'Ar rarefeito a 2.240m nas 13 lutas: atletas com cardio abaixo da média sofrem queda brusca de volume e defesa a partir do 2º round.',
    descEn: 'Thin air at 7,350ft punishes low-stamina fighters from Round 2 onward while rewarding cardio monsters.'
  },
  {
    id: 'saitama', name: 'Saitama Super Arena', city: 'Tokyo, Japan', flag: '🇯🇵',
    cap: 22500, rent: 820, salaryCap: 6400, ticket: 245, siteFee: 0,
    cage: '30ft', alt: false, ppvMult: 1.14, crowdStrict: 0.85, techBonus: true,
    home: ['japan', 'south korea', 'china'],
    tagPt: 'Herança PRIDE · Teto $6.400k · Bônus Técnico', tagEn: 'PRIDE Heritage · $6,400k Cap · Tech Boost',
    descPt: 'Público reverente e técnico para 13 lutas: valoriza finalizações, transições no solo e duelos de alto nível nas divisões mais leves.',
    descEn: 'Reverent technical crowd: +20% critical rating boost for submissions and elite flyweight/bantamweight bouts.'
  }
];

function build13Slots(isPpv) {
  return [
    // Card Principal (5 lutas — 68% do peso comercial/crítico)
    { key: 'main', sec: 'main', tierPt: isPpv ? '👑 Luta Principal · PPV Main Event' : '👑 Luta Principal · Fight Night Main', tierEn: '👑 Main Event (#1)', rds: 5, w: 0.22, cls: 'main', heatMult: 1.40 },
    { key: 'comain', sec: 'main', tierPt: '🥈 Co-Luta Principal · Co-Main Event', tierEn: '🥈 Co-Main Event (#2)', rds: 3, w: 0.16, cls: 'comain', heatMult: 1.20 },
    { key: 'mc3', sec: 'main', tierPt: '🔥 Card Principal · Destaque #3', tierEn: '🔥 Main Card Feature (#3)', rds: 3, w: 0.11, cls: '', heatMult: 1.05 },
    { key: 'mc4', sec: 'main', tierPt: '⚔️ Card Principal · Luta #4', tierEn: '⚔️ Main Card Bout (#4)', rds: 3, w: 0.09, cls: '', heatMult: 1.00 },
    { key: 'opener', sec: 'main', tierPt: isPpv ? '⚡ Abertura do PPV (Acende a Arena)' : '⚡ Abertura do Card Principal', tierEn: '⚡ Main Card Opener (#5)', rds: 3, w: 0.10, cls: '', heatMult: 1.35 },
    // Card Preliminar Televisionado (4 lutas — 22% do peso)
    { key: 'fprelim', sec: 'prelim', tierPt: '📺 Luta Principal do Preliminar (Featured Prelim)', tierEn: '📺 Featured Prelim (#6)', rds: 3, w: 0.08, cls: 'prelim', heatMult: 1.15 },
    { key: 'pr2', sec: 'prelim', tierPt: '🥊 Card Preliminar · Luta #7', tierEn: '🥊 Prelim Bout (#7)', rds: 3, w: 0.05, cls: 'prelim', heatMult: 0.92 },
    { key: 'pr3', sec: 'prelim', tierPt: '🥊 Card Preliminar · Luta #8', tierEn: '🥊 Prelim Bout (#8)', rds: 3, w: 0.05, cls: 'prelim', heatMult: 0.90 },
    { key: 'pr4', sec: 'prelim', tierPt: '🥊 Abertura do Preliminar · Luta #9', tierEn: '🥊 Prelim Opener (#9)', rds: 3, w: 0.04, cls: 'prelim', heatMult: 0.95 },
    // Early Prelims / Fight Pass (4 lutas — 10% do peso)
    { key: 'ep1', sec: 'early', tierPt: '🌅 Destaque do Early Prelim · Luta #10', tierEn: '🌅 Featured Early Prelim (#10)', rds: 3, w: 0.035, cls: 'prelim', heatMult: 0.90 },
    { key: 'ep2', sec: 'early', tierPt: '🌅 Early Prelim · Luta #11', tierEn: '🌅 Early Prelim (#11)', rds: 3, w: 0.025, cls: 'prelim', heatMult: 0.85 },
    { key: 'ep3', sec: 'early', tierPt: '🌅 Early Prelim · Luta #12', tierEn: '🌅 Early Prelim (#12)', rds: 3, w: 0.02, cls: 'prelim', heatMult: 0.85 },
    { key: 'ep4', sec: 'early', tierPt: '🌅 Primeira Luta da Noite · Luta #13', tierEn: '🌅 Curtain Jerker (#13)', rds: 3, w: 0.02, cls: 'prelim', heatMult: 0.92 }
  ];
}

export const SLOT_DEFS = {
  ppv: build13Slots(true),
  fn: build13Slots(false)
};

const DIV_ORDER = [
  "Women's Strawweight", "Women's Flyweight", "Women's Bantamweight", "Women's Featherweight",
  'Flyweight', 'Bantamweight', 'Featherweight', 'Lightweight', 'Welterweight', 'Middleweight', 'Light Heavyweight', 'Heavyweight'
];

const isWomensDiv = d => /^Women/i.test(d || '');

/* ================= 2) ESTADO PERSISTENTE DO PROMOTER ================= */
function loadCareer() {
  const def = { bank: 6500, prestige: 65, shows: 0, bestScore: 0, bestGate: 0, history: [] };
  try {
    const raw = JSON.parse(localStorage.sumulaPromoter || 'null');
    if (!raw) return def;
    if (!raw.shows && raw.bank === 3500) raw.bank = 6500;
    return { ...def, ...raw, history: Array.isArray(raw.history) ? raw.history.slice(0, 12) : [] };
  } catch { return def; }
}

function saveCareer(c) {
  try { localStorage.sumulaPromoter = JSON.stringify(c); } catch {}
}

export const MM_STATE = {
  ready: false,
  exc: null,
  career: loadCareer(),
  mode: 'career',        // 'career' | 'sandbox'
  format: 'ppv',         // 'ppv' (6) | 'fn' (5)
  venueId: 'tmobile',
  evName: '',
  evNum: 336,
  dramaOn: true,
  allowCross: false,
  eraScope: 'active',    // 'active' | 'all'
  phase: 'build',        // 'build' | 'week' | 'live' | 'post'
  slots: [],
  activePick: { idx: 0, side: 'a' },
  filterDiv: 'ALL',
  scoutTab: 'stars',     // 'stars' | 'bangers' | 'value' | 'local'
  searchQ: '',
  weekEvents: [],
  liveIdx: 0,            // quantas lutas já foram simuladas na noite (de baixo p/ cima)
  crowdHeat: 58,
  heatLog: [],
  bonusTier: 100,        // Padrão UFC 2026: $100k (ou Gala $300k) + $25k por Finish extra
  customPotn: null,
  fin: null,
  careerSavedForShow: false
};

function makeEmptySlots(fmt) {
  return SLOT_DEFS[fmt].map(d => ({ a: '', b: '', div: '', rds: d.rds, title: false, catchLbs: 0, purseMultA: 1, purseMultB: 1, res: null, weighMiss: null }));
}

function ensureSlots() {
  const defs = SLOT_DEFS[MM_STATE.format];
  if (MM_STATE.slots.length !== defs.length) {
    const prev = MM_STATE.slots;
    MM_STATE.slots = defs.map((d, i) => prev[i] ? { ...prev[i], rds: i === 0 ? 5 : prev[i].rds || d.rds } : { a: '', b: '', div: '', rds: d.rds, title: false, catchLbs: 0, purseMultA: 1, purseMultB: 1, res: null, weighMiss: null });
  }
}

export const getVenue = (id = MM_STATE.venueId) => VENUES.find(v => v.id === id) || VENUES[0];

/* ================= 3) PRECIFICAÇÃO REALISTA, DRAW POWER & SINERGIA ================= */
export function fighterDiv(id) {
  const f = S.F.get(id), an = S.an?.fighters?.[id], rk = S.urk?.fighters?.[id];
  return rk?.cur_div || f?.roster_div || an?.div || divOf(id, false) || divOf(id, true) || 'Lightweight';
}

export function isLocalHero(id, venue) {
  if (!venue?.home?.length) return false;
  const c = ctryKey(S.F.get(id)?.country || '');
  return !!c && venue.home.includes(c);
}

let _h2hCache = null, _mktCache = { vid: '', map: new Map() }, _synCache = { vid: '', map: new Map() };
function h2hCount(ia, ib) {
  if (!_h2hCache || _h2hCache.n !== S.fg.length) {
    const m = new Map();
    for (const f of S.fg) {
      if (f.res === 'nc') continue;
      const a = mid(f.a.id), b = mid(f.b.id);
      const k = a < b ? a + '|' + b : b + '|' + a;
      m.set(k, (m.get(k) || 0) + 1);
    }
    _h2hCache = { n: S.fg.length, m };
  }
  const k = ia < ib ? ia + '|' + ib : ib + '|' + ia;
  return _h2hCache.m.get(k) || 0;
}

export function fighterMarket(id, venue = getVenue()) {
  if (_mktCache.vid !== venue.id) _mktCache = { vid: venue.id, map: new Map() };
  const hit = _mktCache.map.get(id);
  if (hit) return hit;
  const an = S.an?.fighters?.[id] || {}, rk = S.urk?.fighters?.[id];
  const cd = S.cdj?.cards?.[id] || S.cdj?.est?.[id];
  const ovr = cd ? cd[0] : Math.max(64, Math.min(96, Math.round(70 + ((an.whr_eff || 1500) - 1500) / 22)));
  const rank = (rk && rk.cur_rank != null) ? rk.cur_rank : null;
  const isChamp = rank === 0;
  const nUfc = an.n || 0, tw = an.tw || 0, strk = Math.max(0, an.strk || 0), fin = an.fin ?? 0.48;
  const pace = an.raw_s || 3.4, dli = an.dli || 95;
  const local = isLocalHero(id, venue);

  // Poder de Venda (Draw Power 22..99): ancorado em status real (Campeão / Top 15 / veterania UFC / cinturões / WHR)
  let draw = 18 + Math.max(0, ovr - 66) * 1.25 + Math.min(13, nUfc * 0.85) + Math.min(18, tw * 4.2) + Math.min(9, strk * 1.8) + fin * 7;
  if (isChamp) draw += 28;
  else if (rank != null && rank <= 3) draw += 21;
  else if (rank != null && rank <= 5) draw += 16;
  else if (rank != null && rank <= 10) draw += 11;
  else if (rank != null && rank <= 15) draw += 6;
  if (local) draw += (venue.id === 'msg' || venue.id === 'tmobile' ? 4 : 11);
  // Estreantes/novatos sem ranking ainda não vendem PPV sozinhos como estrelas principais
  if (rank == null && tw === 0 && nUfc < 5) draw = Math.min(draw, 54 + nUfc * 2);
  draw = Math.max(22, Math.min(99, Math.round(draw)));

  // Banger Potential individual (25..99)
  const banger = Math.max(28, Math.min(99, Math.round(24 + pace * 6.6 + (dli - 75) * 0.22 + fin * 24)));

  // Bolsa ($k): prospectos $40k-$90k, veteranos/Top 15 $130k-$340k, Campeões/Estrelas $520k-$1.150k
  let cost = 40 + Math.pow(Math.max(0, ovr - 66), 1.68) * 2.6 + Math.min(70, nUfc * 3.2) + tw * 38;
  if (isChamp) cost += 260;
  else if (rank != null && rank <= 3) cost += 135;
  else if (rank != null && rank <= 8) cost += 70;
  else if (rank != null && rank <= 15) cost += 30;
  if (rank == null && tw === 0 && nUfc < 4) cost = Math.min(cost, 80);
  cost = Math.max(40, Math.round(cost / 10) * 10);

  // Value Score (Custo-benefício p/ prelims e abertura)
  const value = Math.round(((draw * 0.5 + banger * 0.5) / Math.pow(cost, 0.44)) * 12);
  const res = { id, div: fighterDiv(id), ovr, rank, isChamp, draw, banger, cost, value, local, strk, fin, nUfc, whr: an.whr_eff || an.e || 1500 };
  _mktCache.map.set(id, res);
  return res;
}

export function canFightersMatch(ia, ib, allowCross = MM_STATE.allowCross) {
  if (!ia || !ib || ia === ib) return false;
  const da = fighterDiv(ia), db = fighterDiv(ib);
  if (isWomensDiv(da) !== isWomensDiv(db)) return false;
  if (da === db) return true;
  if (!allowCross) return false;
  if (MM_STATE.mode === 'sandbox') return true;
  const i1 = DIV_ORDER.indexOf(da), i2 = DIV_ORDER.indexOf(db);
  return i1 >= 0 && i2 >= 0 && Math.abs(i1 - i2) <= 1;
}

export function resolveBoutDiv(ia, ib) {
  const da = fighterDiv(ia), db = fighterDiv(ib);
  if (!ia) return db || 'Lightweight';
  if (!ib || da === db) return da;
  const i1 = DIV_ORDER.indexOf(da), i2 = DIV_ORDER.indexOf(db);
  return (i1 >= 0 && i2 >= 0) ? DIV_ORDER[Math.max(i1, i2)] : 'Catch Weight';
}

export function boutSynergy(ia, ib, slotIdx = 0, venue = getVenue(), isTitle = false, fast = false) {
  if (!ia || !ib) return null;
  if (_synCache.vid !== venue.id) _synCache = { vid: venue.id, map: new Map() };
  const cKey = `${ia}|${ib}|${slotIdx <= 1 ? slotIdx : 2}|${isTitle ? 1 : 0}|${fast ? 1 : 0}`;
  const cached = _synCache.map.get(cKey);
  if (cached) return cached;

  const mA = fighterMarket(ia, venue), mB = fighterMarket(ib, venue);
  const anA = S.an?.fighters?.[ia] || {}, anB = S.an?.fighters?.[ib] || {};
  const boutDiv = mA.div === mB.div ? mA.div : 'Catch Weight';
  let pr, pA;
  if (fast) {
    pA = 1 / (1 + Math.pow(10, ((mB.whr || 1500) - (mA.whr || 1500)) / 400));
    pr = { pE: pA, pW: pA, pS: pA, pB: pA, best: 'Blend' };
  } else {
    pr = probs(ia, ib, boutDiv === 'Catch Weight' ? undefined : boutDiv) || { pE: 0.5, pW: 0.5, pS: 0.5, pB: 0.5, best: 'Blend' };
    pA = pr.pB ?? 0.5;
  }
  const balance = 1 - Math.abs(2 * pA - 1); // 0..1 (1 = 50/50)

  // Histórico direto no UFC em O(1) (Revanche / Trilogia!)
  const pastN = h2hCount(ia, ib);
  const tags = [];
  let hypeBonus = 0, bangerBonus = 0;

  const autoTitle = isTitle || (slotIdx <= 1 && mA.div === mB.div && ((mA.isChamp && (mB.rank != null && mB.rank <= 5)) || (mB.isChamp && (mA.rank != null && mA.rank <= 5)) || (mA.rank === 1 && mB.rank === 2)));
  if (autoTitle) {
    tags.push({ pt: '🏆 Disputa de Cinturão', en: '🏆 Championship Bout', gd: true });
    hypeBonus += 16;
  }
  if (mA.div !== mB.div) {
    const champSuper = (mA.isChamp && mB.isChamp);
    tags.push({ pt: champSuper ? '👑👑 Superluta Campeão x Campeão' : '⚖️ Superluta Entre Divisões', en: champSuper ? '👑👑 Champ vs Champ Superfight' : '⚖️ Cross-Division Bout', gd: champSuper });
    hypeBonus += champSuper ? 20 : 8;
  }
  if (pastN === 1) {
    tags.push({ pt: '🔁 Revanche Oficial UFC', en: '🔁 Official UFC Rematch', gd: true });
    hypeBonus += 12;
  } else if (pastN >= 2) {
    tags.push({ pt: `🔥 Trilogia Histórica (${pastN + 1}ª Luta)`, en: `🔥 Historic Trilogy (#${pastN + 1})`, gd: true });
    hypeBonus += 18;
  }
  if (mA.strk >= 3 && mB.strk >= 3) {
    tags.push({ pt: `🚀 Choque de Sequências (+${mA.strk}V vs +${mB.strk}V)`, en: `🚀 Streak Clash (+${mA.strk}W vs +${mB.strk}W)` });
    hypeBonus += 11;
  }
  if (mA.local || mB.local) {
    const who = mA.local && mB.local ? T('Classic Local Derby', 'Clássico Local') : lastName(S.F.get(mA.local ? ia : ib)?.name);
    tags.push({ pt: `🏠 Torcida a Favor (${who})`, en: `🏠 Home Crowd (${who})` });
    hypeBonus += 12;
  }
  const st1 = anA.sty || '', st2 = anB.sty || '';
  if ((st1 === 'power' && st2 === 'power') || (mA.banger >= 78 && mB.banger >= 78)) {
    tags.push({ pt: '💣 Guerra de Trocação', en: '💣 Stand-up War' });
    bangerBonus += 11; hypeBonus += 6;
  } else if (((st1 === 'wrestler' || st1 === 'sub') && (st2 === 'power' || st2 === 'sniper' || st2 === 'pressure')) || ((st2 === 'wrestler' || st2 === 'sub') && (st1 === 'power' || st1 === 'sniper' || st1 === 'pressure'))) {
    tags.push({ pt: '🧬 Clássico Striker vs. Grappler', en: '🧬 Striker vs. Grappler' });
    hypeBonus += 6;
  }
  if (venue.cage === '25ft') bangerBonus += 6;

  const banger = Math.max(25, Math.min(99, Math.round((mA.banger + mB.banger) / 2 * 0.78 + balance * 16 + bangerBonus)));
  const starAvg = (Math.max(mA.draw, mB.draw) * 0.62 + Math.min(mA.draw, mB.draw) * 0.38);
  // Descasamento severo (>82% p/ um lado sem apelo local) reduz hype competitivo
  const mismatchPen = balance < 0.34 && !mA.local && !mB.local ? Math.round((0.34 - balance) * 35) : 0;
  const hype = Math.max(22, Math.min(99, Math.round(starAvg * 0.76 + balance * 15 + hypeBonus - mismatchPen)));

  const out = {
    mA, mB, pr, pA, balance, banger, hype, tags, autoTitle,
    cost: mA.cost + mB.cost,
    boutDiv: resolveBoutDiv(ia, ib)
  };
  if (_synCache.map.size < 4000) _synCache.map.set(cKey, out);
  return out;
}

export function cardSummary(slots = MM_STATE.slots, venue = getVenue(), fmt = MM_STATE.format) {
  const defs = SLOT_DEFS[fmt];
  let salary = 0, wHype = 0, wBanger = 0, wSum = 0, filled = 0, localStars = 0;
  const syn = slots.map((s, i) => {
    if (!s.a || !s.b) return null;
    filled++;
    const sy = boutSynergy(s.a, s.b, i, venue, s.title);
    const cA = Math.round(sy.mA.cost * (s.purseMultA || 1)), cB = Math.round(sy.mB.cost * (s.purseMultB || 1));
    salary += cA + cB;
    if (sy.mA.local || sy.mB.local) localStars++;
    const w = defs[i]?.w || 0.12;
    wHype += sy.hype * w;
    wBanger += sy.banger * w;
    wSum += w;
    return { ...sy, cost: cA + cB, cA, cB };
  });
  const paperHype = wSum ? Math.round(wHype / wSum) : 0;
  const paperBanger = wSum ? Math.round(wBanger / wSum) : 0;
  // Projeção comercial pré-evento (ingressos e PPV/TV calibrados para card completo de 13 lutas / 26 atletas)
  const sellPct = filled ? Math.min(1, Math.max(0.30, (paperHype / 88) * (0.82 + 0.04 * Math.min(5, localStars)) * (MM_STATE.career.prestige / 70) ** 0.25)) : 0;
  const projAtt = Math.round(venue.cap * sellPct);
  const projGate = Math.round((projAtt * venue.ticket) / 1000); // em $k
  const mainSyn = syn[0];
  const titleMult = mainSyn?.autoTitle ? venue.ppvMult : 1.0;
  const projPpvBuys = fmt === 'ppv' && filled
    ? Math.round(Math.max(110, (95 + Math.pow(Math.max(0, paperHype - 28), 1.84) * 0.65) * titleMult * (0.86 + (MM_STATE.career.prestige - 50) * 0.005)))
    : 0;
  // Cota de TV das Preliminares ($1.650k) + repasse líquido de PPV, ou Cota ESPN/TV completa no Fight Night ($2.100k–$4.800k)
  const projMedia = fmt === 'ppv'
    ? (filled ? Math.round(1650 + projPpvBuys * 5.8) : 0)
    : (filled ? Math.round(2050 + paperHype * 31) : 0);

  return { filled, total: defs.length, salary, cap: venue.salaryCap, syn, paperHype, paperBanger, sellPct, projAtt, projGate, projPpvBuys, projMedia, localStars };
}

/* ================= 4) AUTO-ESCALADOR INTELIGENTE DE CARD ================= */
export function autoBookCard() {
  const venue = getVenue(), defs = SLOT_DEFS[MM_STATE.format];
  ensureSlots();
  const used = new Set();
  MM_STATE.slots.forEach(s => { if (s.a) used.add(s.a); if (s.b) used.add(s.b); });

  const pool = getCandidatePool('ALL', true).filter(m => !used.has(m.id));
  const byDiv = new Map();
  for (const m of pool) {
    if (!STD.includes(m.div)) continue;
    if (!byDiv.has(m.div)) byDiv.set(m.div, []);
    byDiv.get(m.div).push(m);
  }
  for (const arr of byDiv.values()) arr.sort((a, b) => b.draw - a.draw || b.ovr - a.ovr);

  let spent = MM_STATE.slots.reduce((s, sl) => s + (sl.a ? fighterMarket(sl.a, venue).cost : 0) + (sl.b ? fighterMarket(sl.b, venue).cost : 0), 0);
  const cap = MM_STATE.mode === 'sandbox' ? 999999 : venue.salaryCap;

  for (let i = 0; i < defs.length; i++) {
    const sl = MM_STATE.slots[i];
    if (sl.a && sl.b) continue;
    const slotsLeft = defs.slice(i).filter((_, k) => !MM_STATE.slots[i + k].a || !MM_STATE.slots[i + k].b).length;
    const minPerSlot = 110; // 2x $50k-$60k nos early prelims
    const hardRem = cap - spent - Math.max(0, (slotsLeft - 1) * minPerSlot);
    // Escala realista de orçamento por faixa do card de 13 lutas:
    // Main Event ~23%, Co-Main ~16%, Main Card (#3-5) ~9.5%, Featured Prelim (#6) ~8%, Prelims (#7-9) ~5.5%, Early Prelims (#10-13) ~4%
    const shareCap = i === 0 ? cap * 0.24
      : i === 1 ? cap * 0.17
      : i <= 4 ? cap * 0.105
      : i === 5 ? cap * 0.085
      : i <= 8 ? cap * 0.06
      : cap * 0.045;
    const maxPairBudget = Math.min(hardRem, Math.max(140, shareCap));
    if (hardRem < 80) continue;

    let bestPair = null, bestScore = -1e9;
    for (const [dv, arr] of byDiv) {
      const avail = arr.filter(x => !used.has(x.id) && x.cost <= maxPairBudget - 40);
      if (avail.length < 2) continue;
      // Seleciona candidatos ideais para a posição (Estrelas no topo, Bangers no Opener #5 e Featured Prelim #6, Custo-benefício/Prospectos nas preliminares)
      const prim = i <= 1 ? avail.slice(0, 10)
        : (i === 4 || i === 5) ? [...avail].sort((a, b) => b.banger - a.banger).slice(0, 10)
        : i <= 3 ? avail.slice(0, 12)
        : [...avail].filter(x => x.rank == null || x.rank > 10).sort((a, b) => b.value - a.value).slice(0, 10);
      const cheap = [...avail].sort((a, b) => a.cost - b.cost).slice(0, 8);
      const topSlice = [...new Map([...prim, ...cheap].map(x => [x.id, x])).values()];
      for (let u = 0; u < topSlice.length; u++) {
        for (let v = u + 1; v < topSlice.length; v++) {
          const A = topSlice[u], B = topSlice[v];
          if (sl.a && A.id !== sl.a && B.id !== sl.a) continue;
          const cost = A.cost + B.cost;
          if (cost > maxPairBudget || spent + cost > cap) continue;
          const sy = boutSynergy(A.id, B.id, i, venue, i === 0, true);
          const champHead = (A.isChamp || B.isChamp) ? 18 : 0;
          let sc = i === 0 ? (sy.hype * 2.5 + (sy.autoTitle ? 34 : 0) + champHead + (A.local || B.local ? 18 : 0))
            : i === 1 ? (sy.hype * 1.9 + (sy.autoTitle ? 20 : 0) + sy.banger * 0.5 + (A.local || B.local ? 14 : 0))
            : (i === 4 || i === 5) ? (sy.banger * 2.2 + sy.balance * 24 + (A.local || B.local ? 12 : 0))
            : i <= 3 ? (sy.hype * 1.3 + sy.banger * 1.1 + (A.local || B.local ? 12 : 0))
            : ((A.value + B.value) * 1.15 + sy.banger * 0.9 + (A.local || B.local ? 14 : 0));
          sc += (Math.random() - 0.5) * 8;
          if (sc > bestScore) { bestScore = sc; bestPair = [A, B, dv, sy.autoTitle]; }
        }
      }
    }
    if (bestPair) {
      const [A, B, dv, isT] = bestPair;
      sl.a = A.id; sl.b = B.id; sl.div = dv;
      sl.rds = (i === 0 || isT) ? 5 : 3;
      sl.title = !!isT && i <= 1;
      sl.res = null; sl.weighMiss = null; sl.purseMultA = 1; sl.purseMultB = 1;
      used.add(A.id); used.add(B.id);
      spent += A.cost + B.cost;
    }
  }
  syncAutoEventName();
}

function syncAutoEventName() {
  const s0 = MM_STATE.slots[0], v = getVenue();
  if (!s0?.a || !s0?.b) return;
  const la = lastName(S.F.get(s0.a)?.name), lb = lastName(S.F.get(s0.b)?.name);
  const prefix = MM_STATE.format === 'ppv' ? `UFC ${MM_STATE.evNum}` : (v.id === 'rio' ? 'UFC Rio' : v.id === 'o2' ? 'UFC London' : v.id === 'abudhabi' ? 'UFC Abu Dhabi' : v.id === 'cdmx' ? 'UFC Mexico City' : v.id === 'saitama' ? 'UFC Tokyo' : 'UFC Fight Night');
  if (!MM_STATE.evName || /^UFC (\d+|Rio|London|Abu Dhabi|Mexico City|Tokyo|Fight Night):/i.test(MM_STATE.evName)) {
    MM_STATE.evName = `${prefix}: ${la} vs. ${lb}`;
  }
}

/* ================= 5) SEMANA DA LUTA & PESAGEM OFICIAL ================= */
export function generateFightWeek() {
  const venue = getVenue(), events = [];
  MM_STATE.slots.forEach((sl, idx) => {
    sl.weighMiss = null; sl.purseMultA = 1; sl.purseMultB = 1; sl.hypeDelta = 0;
    if (!sl.a || !sl.b) return;
    const fA = S.F.get(sl.a) || {}, fB = S.F.get(sl.b) || {};
    const anA = S.an?.fighters?.[sl.a] || {}, anB = S.an?.fighters?.[sl.b] || {};
    const lim = DIV_LBS[sl.div] || 170;
    const champBout = sl.title;
    sl.wA = champBout ? lim : lim + (Math.random() < 0.65 ? 0.5 : 0);
    sl.wB = champBout ? lim : lim + (Math.random() < 0.65 ? 0.5 : 0);

    // Coletiva de Imprensa: encarada quente nas duas lutas principais
    const sy = boutSynergy(sl.a, sl.b, idx, venue, sl.title);
    if (idx <= 1 && (idx === 0 || sy.hype >= 80)) {
      if (Math.random() < 0.45) {
        sl.hypeDelta = 6;
        events.push({
          kind: 'presser', idx,
          pt: `🎙️ Coletiva explosiva! Encarada tensa entre ${fA.name} e ${fB.name} viraliza nas redes (+6 Hype).`,
          en: `🎙️ Fiery press conference! Intense face-off between ${fA.name} and ${fB.name} goes viral (+6 Hype).`
        });
      }
    }

    // Risco calibrado para card de 13 lutas (~2.2% por atleta => ~45% dos cards 100% limpos, ou 1-2 falhas na sexta)
    if (sl.div !== 'Heavyweight' && sl.div !== 'Catch Weight' && events.filter(x => x.kind === 'miss').length < 2) {
      const riskA = 0.02 + ((anA.inact_m || 0) > 14 ? 0.015 : 0), riskB = 0.02 + ((anB.inact_m || 0) > 14 ? 0.015 : 0);
      const r = Math.random();
      if (r < riskA || (r >= riskA && r < riskA + riskB)) {
        const side = r < riskA ? 'a' : 'b', missLbs = +(1.5 + Math.random() * 2.5).toFixed(1);
        const offender = side === 'a' ? fA : fB, rival = side === 'a' ? fB : fA;
        if (side === 'a') sl.wA = +(lim + missLbs).toFixed(1); else sl.wB = +(lim + missLbs).toFixed(1);
        sl.weighMiss = { side, lbs: missLbs, resolved: false, choice: '' };
        events.push({
          kind: 'miss', idx, side, lbs: missLbs,
          pt: `⚖️ ALERTA NA BALANÇA: ${offender.name} pesou ${ lim + missLbs } lbs (+${missLbs} lbs acima do limite de ${sl.div}) contra ${rival.name}!`,
          en: `⚖️ WEIGH-IN MISS: ${offender.name} weighed in at ${ lim + missLbs } lbs (+${missLbs} lbs over the ${sl.div} limit) vs ${rival.name}!`
        });
      }
    }
  });
  if (!events.length) {
    events.push({
      kind: 'clean', idx: 0,
      pt: '✅ Pesagem Oficial impecável! Todos os atletas bateram o peso no limite regulamentar e as encaradas incendiaram o público.',
      en: '✅ Flawless Official Weigh-Ins! Every fighter made championship/official weight and face-offs went smoothly.'
    });
  }
  MM_STATE.weekEvents = events;
}

/* ================= 6) MOTOR REALISTA DE SIMULAÇÃO ROUND A ROUND ================= */
const KO_TECHS = {
  power: [['Left Hook KO', 'Cruzado de esquerda brutal'], ['Overhand Right KO', 'Overhand de direita limpo'], ['Uppercut KO', 'Uppercut devastador no queixo']],
  sniper: [['Head Kick KO', 'Chute alto na cabeça'], ['Counter Cross TKO', 'Direto de encontro cirúrgico'], ['Spinning Back Kick TKO', 'Chute giratório na linha de cintura'], ['Calf Kick & Punches TKO', 'Chutes na panturrilha + sequência de socos']],
  pressure: [['Body Shots & Flurry TKO', 'Ganchos no fígado + blitz na grade'], ['Elbows in the Clinch TKO', 'Cotoveladas curtas no clinch'], ['Flying Knee TKO', 'Joelhada voadora na saída']],
  wrestler: [['Ground & Pound TKO', 'Ground & Pound pesado da montada'], ['Elbows from Half Guard TKO', 'Cotoveladas no Ground & Pound']],
  sub: [['Punches from Back Mount TKO', 'Socos das costas esticando o rival']],
  hybrid: [['Head Kick & Punches TKO', 'Chute alto seguido de blitz'], ['Check Hook TKO', 'Gancho de encontro + Ground & Pound']]
};

const SUB_TECHS = {
  sub: [['Rear-Naked Choke', 'Mata-leão'], ['Triangle Choke', 'Triângulo da guarda'], ['Armbar', 'Chave de braço'], ['Guillotine Choke', 'Guilhotina justa'], ["D'Arce Choke", "Estrangulamento D'Arce"]],
  wrestler: [['Arm-Triangle Choke', 'Katagatame (Triângulo de braço)'], ['Rear-Naked Choke', 'Mata-leão após transição nas costas'], ['Kimura', 'Kimura da meia-guarda']],
  default: [['Rear-Naked Choke', 'Mata-leão'], ['Guillotine Choke', 'Guilhotina na entrada de queda'], ['Arm-Triangle Choke', 'Katagatame']]
};

function pickTech(kind, sty) {
  if (kind === 'KO') {
    const arr = KO_TECHS[sty] || KO_TECHS.hybrid;
    const t = arr[Math.floor(Math.random() * arr.length)];
    return T(t[0], t[1]);
  }
  const arr = SUB_TECHS[sty] || SUB_TECHS.default;
  const t = arr[Math.floor(Math.random() * arr.length)];
  return T(t[0], t[1]);
}

function fmtClock(sec) {
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function simulateBoutRealistic(slot, slotIdx = 0, venue = getVenue()) {
  const ia = slot.a, ib = slot.b;
  const fA = S.F.get(ia) || { name: ia }, fB = S.F.get(ib) || { name: ib };
  const anA = S.an?.fighters?.[ia] || {}, anB = S.an?.fighters?.[ib] || {};
  const cdA = S.cdj?.cards?.[ia] || S.cdj?.est?.[ia] || [72, 60, 60, 60, 60, 60, 65];
  const cdB = S.cdj?.cards?.[ib] || S.cdj?.est?.[ib] || [72, 60, 60, 60, 60, 60, 65];
  const sy = boutSynergy(ia, ib, slotIdx, venue, slot.title);
  const maxRds = slot.rds || 3;

  // Probabilidade-base calibrada do modelo real + ajustes físicos de Arena
  let pA = sy.pA;
  const logit0 = Math.log(Math.min(0.985, Math.max(0.015, pA)) / (1 - Math.min(0.985, Math.max(0.015, pA))));
  let envLogit = 0;

  // 1) Cage 25ft Apex: favorece quem tem maior pressão de quedas/grappling (opa_g) e poder de definição
  const cageMult = venue.cage === '25ft' ? 1.13 : 1.0;
  if (venue.cage === '25ft') {
    envLogit += Math.max(-0.22, Math.min(0.22, ((anA.opa_g || 0) - (anB.opa_g || 0)) * 0.08));
  }
  // 2) Altitude 2.240m (Arena CDMX): favorece diferencial de cardio (stam)
  const stA = anA.stam || (0.82 + (cdA[6] || 65) / 260), stB = anB.stam || (0.82 + (cdB[6] || 65) / 260);
  if (venue.alt) {
    envLogit += Math.max(-0.26, Math.min(0.26, (stA - stB) * 0.85));
  }
  // 3) Vantagem leve de hidratação se estourou o peso e lutou em Catchweight (+0.07 logit)
  if (slot.weighMiss && slot.weighMiss.choice === 'fine') {
    envLogit += slot.weighMiss.side === 'a' ? 0.07 : -0.07;
  }
  // 4) Torcida local (gás moral +0.05 logit)
  const homeA = isLocalHero(ia, venue), homeB = isLocalHero(ib, venue);
  if (homeA !== homeB) envLogit += homeA ? 0.055 : -0.055;

  const pEff = 1 / (1 + Math.exp(-(logit0 + envLogit)));

  // Taxas base por round (5 min) calibradas com OPA™, ritmo real, DLI e Queixo
  const slpmA = Math.max(1.6, (anA.raw_s || 3.5) + (anA.opa_s || 0) * 0.35 - (anB.opa_d || 0) * 0.25);
  const slpmB = Math.max(1.6, (anB.raw_s || 3.5) + (anB.opa_s || 0) * 0.35 - (anA.opa_d || 0) * 0.25);
  const tdRateA = Math.max(0.08, (0.35 + (anA.opa_g || 0) * 0.22 + ((cdA[3] || 55) - (cdB[2] || 55)) * 0.006) * cageMult);
  const tdRateB = Math.max(0.08, (0.35 + (anB.opa_g || 0) * 0.22 + ((cdB[3] || 55) - (cdA[2] || 55)) * 0.006) * cageMult);
  const pwrA = ((anA.dli || 95) / 100) * (105 / Math.max(42, anB.chin || 72));
  const pwrB = ((anB.dli || 95) / 100) * (105 / Math.max(42, anA.chin || 72));
  const subThreatA = Math.max(0.05, ((cdA[4] || 50) / 100) * (anA.sty === 'sub' ? 1.45 : 0.85));
  const subThreatB = Math.max(0.05, ((cdB[4] || 50) / 100) * (anB.sty === 'sub' ? 1.45 : 0.85));

  // Sorteia fator de performance da noite centrado na vantagem real pEff
  const nightEdge = (pEff - 0.5) * 1.45 + (Math.random() + Math.random() - 1) * 0.42;

  const rounds = [];
  const judges = [[0, 0], [0, 0], [0, 0]];
  let totSigA = 0, totSigB = 0, totTdA = 0, totTdB = 0, totKdA = 0, totKdB = 0, totCtrlA = 0, totCtrlB = 0;
  let winner = null, method = '', tech = '', endRd = maxRds, endTime = '5:00', dramaNotes = [];
  let cumDmgOnA = 0, cumDmgOnB = 0;

  for (let r = 1; r <= maxRds; r++) {
    // Decaimento de cardio round a round (agravado em 2.240m na Arena CDMX)
    const altTaxA = venue.alt && r >= 2 ? Math.max(0.68, 1 - Math.max(0, 1.03 - stA) * 0.45 * (r - 1)) : 1;
    const altTaxB = venue.alt && r >= 2 ? Math.max(0.68, 1 - Math.max(0, 1.03 - stB) * 0.45 * (r - 1)) : 1;
    const gasA = Math.max(0.64, (1 - Math.max(0, 1.02 - stA) * 0.14 * (r - 1)) * altTaxA * (1 - cumDmgOnA * 0.06));
    const gasB = Math.max(0.64, (1 - Math.max(0, 1.02 - stB) * 0.14 * (r - 1)) * altTaxB * (1 - cumDmgOnB * 0.06));

    const rdSwing = nightEdge + (gasA - gasB) * 0.8 + (Math.random() - 0.5) * 0.72;
    const multA = Math.max(0.45, 1 + rdSwing * 0.34) * gasA;
    const multB = Math.max(0.45, 1 - rdSwing * 0.34) * gasB;

    // Quedas e tempo de controle no round
    const tdA = Math.random() < tdRateA * multA * 0.65 ? (Math.random() < 0.28 ? 2 : 1) : 0;
    const tdB = Math.random() < tdRateB * multB * 0.65 ? (Math.random() < 0.28 ? 2 : 1) : 0;
    let ctrlA = tdA ? Math.min(230, Math.round((55 + Math.random() * 95) * tdA)) : (Math.random() < 0.2 ? Math.round(15 + Math.random() * 35) : 0);
    let ctrlB = tdB ? Math.min(230 - Math.min(150, ctrlA), Math.round((55 + Math.random() * 95) * tdB)) : 0;
    if (ctrlA + ctrlB > 265) { const sc = 265 / (ctrlA + ctrlB); ctrlA = Math.round(ctrlA * sc); ctrlB = Math.round(ctrlB * sc); }

    const standShare = Math.max(0.28, 1 - (ctrlA + ctrlB) / 360);
    const sigA = Math.max(2, Math.round(slpmA * 5 * standShare * multA * (0.76 + Math.random() * 0.48) + ctrlA * 0.06));
    const sigB = Math.max(2, Math.round(slpmB * 5 * standShare * multB * (0.76 + Math.random() * 0.48) + ctrlB * 0.06));

    const kdProbA = Math.min(0.42, 0.055 * pwrA * multA * (sigA / 18));
    const kdProbB = Math.min(0.42, 0.055 * pwrB * multB * (sigB / 18));
    const kdA = Math.random() < kdProbA ? (Math.random() < 0.16 ? 2 : 1) : 0;
    const kdB = (!kdA || Math.random() < 0.35) && Math.random() < kdProbB ? 1 : 0;

    const subA = (tdA || ctrlA >= 45 || anA.sty === 'sub') && Math.random() < subThreatA * multA * 0.55 ? 1 : 0;
    const subB = (tdB || ctrlB >= 45 || anB.sty === 'sub') && Math.random() < subThreatB * multB * 0.55 ? 1 : 0;

    cumDmgOnB += (sigA / 38) + kdA * 0.85;
    cumDmgOnA += (sigB / 38) + kdB * 0.85;

    // Checagem de Interrupção (KO/TKO ou Finalização) no round r
    const finBaseA = (anA.fin ?? 0.48), finBaseB = (anB.fin ?? 0.48);
    const koHzA = (kdA ? 0.44 + 0.16 * kdA : 0.035 * pwrA) * (0.75 + finBaseA * 0.55) * cageMult * (cumDmgOnB > 1.5 ? 1.25 : 1);
    const koHzB = (kdB ? 0.44 + 0.16 * kdB : 0.035 * pwrB) * (0.75 + finBaseB * 0.55) * cageMult * (cumDmgOnA > 1.5 ? 1.25 : 1);
    const subHzA = (subA ? 0.34 : 0.025) * subThreatA * cageMult * (1.15 - gasB * 0.25);
    const subHzB = (subB ? 0.34 : 0.025) * subThreatB * cageMult * (1.15 - gasA * 0.25);

    const roll = Math.random();
    let stopped = false, finSide = '', finKind = '';
    if (rdSwing >= 0) {
      if (roll < koHzA) { stopped = true; finSide = 'a'; finKind = 'KO'; }
      else if (roll < koHzA + subHzA) { stopped = true; finSide = 'a'; finKind = 'SUB'; }
      else if (roll < koHzA + subHzA + koHzB * 0.55) { stopped = true; finSide = 'b'; finKind = 'KO'; }
      else if (roll < koHzA + subHzA + koHzB * 0.55 + subHzB * 0.55) { stopped = true; finSide = 'b'; finKind = 'SUB'; }
    } else {
      if (roll < koHzB) { stopped = true; finSide = 'b'; finKind = 'KO'; }
      else if (roll < koHzB + subHzB) { stopped = true; finSide = 'b'; finKind = 'SUB'; }
      else if (roll < koHzB + subHzB + koHzA * 0.55) { stopped = true; finSide = 'a'; finKind = 'KO'; }
      else if (roll < koHzB + subHzB + koHzA * 0.55 + subHzA * 0.55) { stopped = true; finSide = 'a'; finKind = 'SUB'; }
    }

    if (stopped) {
      const sec = Math.round(42 + Math.random() * 245);
      const frac = sec / 300;
      const sA = Math.max(finSide === 'a' && finKind === 'KO' ? 4 : 1, Math.round(sigA * frac));
      const sB = Math.max(finSide === 'b' && finKind === 'KO' ? 4 : 1, Math.round(sigB * frac));
      const cA = Math.round(ctrlA * frac), cB = Math.round(ctrlB * frac);
      const kA = finSide === 'a' && finKind === 'KO' ? Math.max(1, kdA) : kdA;
      const kB = finSide === 'b' && finKind === 'KO' ? Math.max(1, kdB) : kdB;
      totSigA += sA; totSigB += sB; totTdA += tdA; totTdB += tdB; totKdA += kA; totKdB += kB; totCtrlA += cA; totCtrlB += cB;
      winner = finSide;
      endRd = r;
      endTime = fmtClock(sec);
      const wSty = (finSide === 'a' ? anA.sty : anB.sty) || 'hybrid';
      tech = pickTech(finKind, wSty);
      method = finKind === 'KO' ? 'KO/TKO' : T('Submission', 'Finalização');
      const wName = finSide === 'a' ? fA.name : fB.name, lName = finSide === 'a' ? fB.name : fA.name;
      const note = finKind === 'KO'
        ? T(`💥 R${r} (${endTime}): ${wName} hurts ${lName} and finishes via ${tech}!`, `💥 R${r} (${endTime}): ${wName} balança ${lName} e encerra a luta por ${tech}!`)
        : T(`🥋 R${r} (${endTime}): ${wName} traps ${lName} and forces the tap via ${tech}!`, `🥋 R${r} (${endTime}): ${wName} encaixa ${tech} e força os três tapinhas de ${lName}!`);
      rounds.push({ r, sigA: sA, sigB: sB, tdA, tdB, kdA: kA, kdB: kB, ctrlA: cA, ctrlB: cB, subA, subB, note, finish: true });
      break;
    }

    // Round completo: acumula stats e pontua nos 3 juízes (10-Point Must + ruído realista + viés de casa em round parelho)
    totSigA += sigA; totSigB += sigB; totTdA += tdA; totTdB += tdB; totKdA += kdA; totKdB += kdB; totCtrlA += ctrlA; totCtrlB += ctrlB;
    const netScore = (sigA - sigB) / 8.5 + (kdA - kdB) * 1.9 + (tdA - tdB) * 0.65 + (ctrlA - ctrlB) / 95 + (subA - subB) * 0.45;
    const homeNudge = homeA !== homeB ? (homeA ? 0.22 : -0.22) : 0;

    for (let j = 0; j < 3; j++) {
      const jView = netScore + homeNudge * (j === 0 ? 1.2 : 0.6) + (Math.random() - 0.5) * 0.95;
      if (jView >= 2.75 && (kdA >= 2 || (kdA >= 1 && sigA - sigB >= 14) || ctrlA >= 195)) { judges[j][0] += 10; judges[j][1] += 8; }
      else if (jView <= -2.75 && (kdB >= 2 || (kdB >= 1 && sigB - sigA >= 14) || ctrlB >= 195)) { judges[j][0] += 8; judges[j][1] += 10; }
      else if (jView >= 0) { judges[j][0] += 10; judges[j][1] += 9; }
      else { judges[j][0] += 9; judges[j][1] += 10; }
    }

    let note = '';
    if (kdA && kdB) note = T(`🔥 R${r}: WILD ROUND! Both fighters score knockdowns in a firefight!`, `🔥 R${r}: INSANO! Knockdown para os dois lados em trocação franca!`);
    else if (kdA) note = T(`⚡ R${r}: ${lastName(fA.name)} drops ${lastName(fB.name)} (${sigA}–${sigB} sig. str.)!`, `⚡ R${r}: ${lastName(fA.name)} aplica knockdown em ${lastName(fB.name)} (${sigA}–${sigB} golpes sig.)!`);
    else if (kdB) note = T(`⚡ R${r}: ${lastName(fB.name)} drops ${lastName(fA.name)} (${sigB}–${sigA} sig. str.)!`, `⚡ R${r}: ${lastName(fB.name)} aplica knockdown em ${lastName(fA.name)} (${sigB}–${sigA} golpes sig.)!`);
    else if (venue.alt && r >= 3 && (altTaxA < 0.82 || altTaxB < 0.82)) note = T(`🫁 R${r}: The 7,350ft Mexico City altitude visibly taxes the fighters' lungs!`, `🫁 R${r}: A altitude de 2.240m cobra o preço no gás dos lutadores!`);
    else if (ctrlA >= 135 || ctrlB >= 135) {
      const domName = ctrlA > ctrlB ? lastName(fA.name) : lastName(fB.name);
      note = T(`🤼 R${r}: ${domName} imposes heavy top control (${fmtClock(Math.max(ctrlA, ctrlB))} ctrl).`, `🤼 R${r}: ${domName} domina no grappling (${fmtClock(Math.max(ctrlA, ctrlB))} de controle).`);
    } else if (Math.abs(sigA - sigB) <= 4 && sigA + sigB >= 38) {
      note = T(`🥊 R${r}: Razor-close high-pace round (${sigA}–${sigB} sig. str.).`, `🥊 R${r}: Round eletrizante e parelho no centro do cage (${sigA}–${sigB} golpes).`);
    } else {
      const ld = netScore >= 0 ? lastName(fA.name) : lastName(fB.name);
      note = T(`R${r}: ${ld} edges the exchanges (${sigA}–${sigB} sig. str.${tdA + tdB ? `, ${tdA}–${tdB} TD` : ''}).`, `R${r}: ${ld} leva vantagem nas ações (${sigA}–${sigB} golpes sig.${tdA + tdB ? `, ${tdA}–${tdB} quedas` : ''}).`);
    }
    rounds.push({ r, sigA, sigB, tdA, tdB, kdA, kdB, ctrlA, ctrlB, subA, subB, note, finish: false });
  }

  let cardsStr = '', controversy = false;
  if (!winner) {
    let vA = 0, vB = 0;
    for (const [sa, sb] of judges) { if (sa > sb) vA++; else if (sb > sa) vB++; }
    if (vA > vB) {
      winner = 'a';
      method = vA === 3 ? T('Unanimous Decision', 'Decisão Unânime') : vB === 1 ? T('Split Decision', 'Decisão Dividida') : T('Majority Decision', 'Decisão Majoritária');
    } else if (vB > vA) {
      winner = 'b';
      method = vB === 3 ? T('Unanimous Decision', 'Decisão Unânime') : vA === 1 ? T('Split Decision', 'Decisão Dividida') : T('Majority Decision', 'Decisão Majoritária');
    } else {
      // Desempate raríssimo -> Majority Draw ou Split p/ quem causou mais dano
      winner = (totSigA + totKdA * 12) >= (totSigB + totKdB * 12) ? 'a' : 'b';
      judges[2][winner === 'a' ? 0 : 1] += 1;
      method = T('Split Decision', 'Decisão Dividida');
    }
    cardsStr = judges.map(([sa, sb]) => winner === 'a' ? `${sa}-${sb}` : `${sb}-${sa}`).join(', ');
    // Checa possível decisão polêmica ("garfo") quando o perdedor teve bem mais golpes + KD
    const statEdgeA = (totSigA - totSigB) + (totKdA - totKdB) * 15 + (totTdA - totTdB) * 5;
    if ((winner === 'a' && statEdgeA < -16) || (winner === 'b' && statEdgeA > 16)) {
      controversy = true;
      dramaNotes.push(T('👀 Boos echo in the arena! Fans and media call it a controversial scorecard!', '👀 Vaias na arena! Decisão muito contestada pelos números da luta!'));
    }
  }

  // Nota Crítica da Luta (0..100) + Impacto no Crowd Heat (-18 a +24)
  const totalMin = winner && rounds.at(-1)?.finish ? (endRd - 1) * 5 + 2.5 : maxRds * 5;
  const actionPerMin = (totSigA + totSigB) / Math.max(2.5, totalMin);
  const isFinish = rounds.at(-1)?.finish;
  const backAndForth = 1 - Math.abs(totSigA - totSigB) / Math.max(15, totSigA + totSigB);

  let rating = 42 + Math.min(28, actionPerMin * 2.35) + Math.min(16, (totKdA + totKdB) * 7.5) + backAndForth * 12;
  if (isFinish) rating += (endRd === 1 ? 14 : endRd >= 4 ? 17 : 12);
  if (!isFinish && (totCtrlA + totCtrlB) / (maxRds * 300) > 0.52 && actionPerMin < 6.5) rating -= 16; // luta amarrada
  if (venue.techBonus && (tech && !/KO|TKO|Cruzado|Overhand/i.test(tech) || ['Flyweight', 'Bantamweight', "Women's Strawweight"].includes(slot.div))) rating += 8;
  rating = Math.max(24, Math.min(99, Math.round(rating)));

  const def = SLOT_DEFS[MM_STATE.format][slotIdx] || { heatMult: 1 };
  let heatDelta = Math.round(((rating - 60) * 0.25 + (isFinish && (winner === 'a' ? homeA : homeB) ? 5 : 0)) * def.heatMult);
  if (heatDelta < 0) heatDelta = Math.round(heatDelta * venue.crowdStrict);
  const isUpset = (winner === 'a' && pA <= 0.36) || (winner === 'b' && pA >= 0.64);
  if (isUpset && isFinish) heatDelta += 5;

  return {
    winner, wId: winner === 'a' ? ia : ib, lId: winner === 'a' ? ib : ia,
    method, tech, endRd, endTime, cardsStr, isFinish: !!isFinish, isUpset, controversy,
    rounds, totSigA, totSigB, totTdA, totTdB, totKdA, totKdB, totCtrlA, totCtrlB,
    rating, heatDelta, pA, dramaNotes
  };
}

/* ================= 7) PREMIAÇÃO DE BÔNUS & BALANÇO FINANCEIRO P&L ================= */
export function evaluateEventFinances() {
  const venue = getVenue(), defs = SLOT_DEFS[MM_STATE.format], sum = cardSummary();
  const done = MM_STATE.slots.map((s, i) => ({ s, i, def: defs[i], r: s.res, sy: sum.syn[i] })).filter(x => x.r);
  if (!done.length) return null;

  // 1) FOTN (Luta da Noite): maior nota crítica, preferindo guerra competitiva
  const eligFotn = done.filter(x => !(x.s.weighMiss && x.s.weighMiss.choice === 'fine'));
  const fotnPick = (eligFotn.length ? eligFotn : done).reduce((best, cur) =>
    (cur.r.rating + cur.sy.balance * 8) > (best.r.rating + best.sy.balance * 8) ? cur : best
  );

  // 2) 2x POTN (Performance da Noite — $100k padrão 2026): melhores interrupções (KO/SUB) fora da FOTN
  const potnCands = done
    .filter(x => x.i !== fotnPick.i && !(x.s.weighMiss && x.s.weighMiss.choice === 'fine' && x.s.weighMiss.side === x.r.winner))
    .sort((a, b) => ((b.r.isFinish ? 30 : 0) + b.r.rating + (b.r.isUpset ? 8 : 0)) - ((a.r.isFinish ? 30 : 0) + a.r.rating + (a.r.isUpset ? 8 : 0)));
  const potnIds = potnCands.slice(0, 2).map(x => ({ idx: x.i, id: x.r.wId, method: x.r.tech || x.r.method, rd: x.r.endRd }));

  // 3) Novo Bônus Oficial UFC 2026 ($25k Finish Bonus): todo vencedor por KO/TKO ou SUB fora dos prêmios de $100k (e que bateu o peso)
  const mainAwardFighters = new Set([fotnPick.s.a, fotnPick.s.b, ...potnIds.map(p => p.id)]);
  const finBonuses = done
    .filter(x => x.r.isFinish && !mainAwardFighters.has(x.r.wId) && !(x.s.weighMiss && x.s.weighMiss.choice === 'fine' && x.s.weighMiss.side === x.r.winner))
    .map(x => ({ idx: x.i, id: x.r.wId, method: x.r.tech || x.r.method, rd: x.r.endRd }));

  const FINISH_BONUS = 25; // $25k por interrupção extra (regra oficial 2026)
  const bonusEach = MM_STATE.bonusTier || 100; // $100k padrão 2026 ou $300k Noite de Gala
  const bonusCount = 2 + potnIds.length; // 2 lutadores da FOTN + até 2 POTN
  const bonusTotal = bonusEach * bonusCount + finBonuses.length * FINISH_BONUS;

  // Nota Crítica Ponderada (ancorada pelo Main Event + Co-Main + Calor Final da Arena + Gala $300k)
  let wCrit = 0, wTot = 0;
  for (const x of done) { wCrit += x.r.rating * x.def.w; wTot += x.def.w; }
  const critAvg = wTot ? wCrit / wTot : 60;
  const mainR = MM_STATE.slots[0]?.res;
  const mainAnchor = mainR ? (mainR.rating - 65) * 0.18 : 0; // Main Event quente salva o show; ruim pesa!
  const heatBonus = (MM_STATE.crowdHeat - 60) * 0.14 + (bonusEach === 300 ? 5 : 0);
  const finalScore = Math.max(25, Math.min(100, Math.round(critAvg * 0.58 + sum.paperHype * 0.34 + mainAnchor + heatBonus)));
  const grade = finalScore >= 92 ? 'S+' : finalScore >= 85 ? 'S' : finalScore >= 77 ? 'A' : finalScore >= 68 ? 'B' : finalScore >= 58 ? 'C' : 'D';

  // Receita Real: Bilheteria + PPV/TV (impulsionado por boca-a-boca se o card pegou fogo!) + Site Fee
  const buzzMult = 0.92 + Math.max(0, finalScore - 65) * 0.006 + (MM_STATE.weekEvents.some(e => e.kind === 'presser') ? 0.06 : 0);
  const attendance = sum.projAtt;
  const gateRev = sum.projGate;
  const ppvBuys = MM_STATE.format === 'ppv' ? Math.round(sum.projPpvBuys * buzzMult) : 0;
  const mediaRev = Math.round(sum.projMedia * buzzMult);
  const siteFee = venue.siteFee || 0;
  const totalRev = gateRev + mediaRev + siteFee;

  // Despesas: Folha Salarial + Aluguel/Produção da Arena + Bônus da Noite
  const salaryCost = sum.salary;
  const venueCost = venue.rent;
  const totalCost = salaryCost + venueCost + bonusTotal;
  const netProfit = totalRev - totalCost;
  const prestigeDelta = Math.round((finalScore - 68) * 0.18 + (netProfit > 0 ? 2 : -2));

  // Resenha Pós-Card estilo Coletiva do Promoter / Valter Analista
  const quotes = [];
  if (mainR) {
    const mw = S.F.get(mainR.wId)?.name || mainR.wId, ml = S.F.get(mainR.lId)?.name || mainR.lId;
    quotes.push(mainR.isFinish
      ? T(`Main Event delivered fireworks: ${mw} put an exclamation mark over ${ml} (${mainR.tech}, R${mainR.endRd})!`, `O Main Event entregou tudo: ${mw} cravou um ponto de exclamação sobre ${ml} (${mainR.tech}, R${mainR.endRd})!`)
      : mainR.rating >= 75
        ? T(`Five-round chess war at the top: ${mw} outlasted ${ml} (${mainR.cardsStr}) with the crowd on its feet.`, `Guerra tática até o gongo final no topo: ${mw} superou ${ml} (${mainR.cardsStr}) com a arena de pé.`)
        : T(`${mw} got the job done over ${ml}, though the headliner lacked late-round fireworks (${mainR.rating}/100).`, `${mw} fez o dever de casa contra ${ml}, mas faltou explosão na luta principal (${mainR.rating}/100).`));
  }
  const biggestUpset = done.filter(x => x.r.isUpset).sort((a, b) => Math.abs(0.5 - b.r.pA) - Math.abs(0.5 - a.r.pA))[0];
  if (biggestUpset) {
    quotes.push(T(`Shockwave of the night: ${S.F.get(biggestUpset.r.wId)?.name} blew up the odds against ${S.F.get(biggestUpset.r.lId)?.name}!`, `A zebraça da noite: ${S.F.get(biggestUpset.r.wId)?.name} quebrou a banca contra ${S.F.get(biggestUpset.r.lId)?.name}!`));
  }
  quotes.push(netProfit >= 1500
    ? T(`Blockbuster business at ${venue.name}: +$${netProfit.toLocaleString('en-US')}k net profit in the war chest.`, `Negócio da China na ${venue.name}: +$${netProfit.toLocaleString('en-US')}k de lucro líquido direto pro caixa.`)
    : netProfit >= 0
      ? T(`Solid balance sheet: event closed in the green (+$${netProfit.toLocaleString('en-US')}k net).`, `Conta fechada no azul: evento lucrativo (+$${netProfit.toLocaleString('en-US')}k líquidos).`)
      : T(`Heavy payroll hurt the margins ($${netProfit.toLocaleString('en-US')}k net) — watch venue sizing and superstar purses next card.`, `A folha salarial pesou e fechamos no vermelho ($${netProfit.toLocaleString('en-US')}k) — olho no teto e no porte da arena no próximo card.`));

  return {
    finalScore, grade, critAvg: Math.round(critAvg), paperHype: sum.paperHype,
    fotnIdx: fotnPick.i, potnIds, finBonuses, finishBonusEach: FINISH_BONUS, bonusEach, bonusTotal,
    attendance, sellPct: sum.sellPct, gateRev, ppvBuys, mediaRev, siteFee, totalRev,
    salaryCost, venueCost, totalCost, netProfit, prestigeDelta, quotes
  };
}

/* ================= 8) POOL DE SCOUTING & FILTROS ================= */
function getCandidatePool(divFilter = 'ALL', ignoreSearch = false) {
  const venue = getVenue();
  const activeOnly = MM_STATE.mode === 'career' || MM_STATE.eraScope === 'active';
  const cut = new Date(Date.now() - 2.3 * 31557600000).toISOString().slice(0, 10);
  const q = ignoreSearch ? '' : MM_STATE.searchQ.toLowerCase().trim();
  const out = [];
  for (const [id, f] of S.F) {
    const an = S.an?.fighters?.[id];
    if (!an || an.n < 1) continue;
    if (activeOnly && f.roster && f.roster !== 'active') continue;
    if (activeOnly && !f.roster && (an.last || '') < cut) continue;
    const m = fighterMarket(id, venue);
    if (divFilter !== 'ALL' && m.div !== divFilter) continue;
    if (q && !(f.name + ' ' + (f.nick || '') + ' ' + (f.country || '')).toLowerCase().includes(q)) continue;
    out.push(m);
  }
  return out;
}

/* ================= 9) CURVA SVG DE CALOR DA ARENA & PÔSTER PNG ================= */
function heatChartSvg(log) {
  if (!log || log.length < 2) return '';
  const W = 560, H = 128, padL = 36, padR = 18, padT = 18, padB = 26;
  const iw = W - padL - padR, ih = H - padT - padB;
  const xOf = i => padL + (i / (log.length - 1)) * iw;
  const yOf = v => padT + (1 - Math.max(0, Math.min(100, v)) / 100) * ih;
  const pts = log.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.heat).toFixed(1)}`).join(' ');
  const area = `${padL},${padT + ih} ${pts} ${xOf(log.length - 1).toFixed(1)},${padT + ih}`;
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;margin-top:.35rem">
    <defs><linearGradient id="mmHg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--gd)" stop-opacity=".38"/><stop offset="100%" stop-color="var(--gd)" stop-opacity=".02"/></linearGradient></defs>
    <line x1="${padL}" y1="${yOf(50)}" x2="${W - padR}" y2="${yOf(50)}" stroke="var(--ln)" stroke-dasharray="3 3"/>
    <line x1="${padL}" y1="${yOf(80)}" x2="${W - padR}" y2="${yOf(80)}" stroke="var(--ln2)" stroke-dasharray="2 4"/>
    <text x="4" y="${yOf(80) + 3}" fill="var(--mu)" font-size="9.5">80°</text>
    <text x="4" y="${yOf(50) + 3}" fill="var(--mu)" font-size="9.5">50°</text>
    <polygon points="${area}" fill="url(#mmHg)"/>
    <polyline points="${pts}" fill="none" stroke="var(--gd)" stroke-width="2.4"/>
    ${log.map((p, i) => `<circle cx="${xOf(i).toFixed(1)}" cy="${yOf(p.heat).toFixed(1)}" r="4" fill="var(--gd2)" stroke="var(--bg)" stroke-width="1.5"/><text x="${xOf(i).toFixed(1)}" y="${H - 7}" text-anchor="middle" fill="var(--mu)" font-size="9.5">${esc(p.lbl)}</text>`).join('')}
  </svg>`;
}

function shareEventPoster() {
  const fin = MM_STATE.fin, venue = getVenue(), defs = SLOT_DEFS[MM_STATE.format];
  if (!fin) return;
  const nSlots = MM_STATE.slots.filter(s => s.res).length;
  const rowStep = 94, H = Math.max(1440, 470 + nSlots * rowStep + 95);
  const c = document.createElement('canvas');
  c.width = 1080; c.height = H;
  const x = c.getContext('2d');
  const FD = '"Cinzel",Georgia,serif', FB = '"Plus Jakarta Sans",Arial,sans-serif';

  // Fundo Códice Obsidiana & Bronze
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#17120d'); g.addColorStop(0.5, '#100d0a'); g.addColorStop(1, '#1a120d');
  x.fillStyle = g; x.fillRect(0, 0, 1080, H);
  x.strokeStyle = '#5a4731'; x.lineWidth = 3; x.strokeRect(28, 28, 1024, H - 56);
  x.strokeStyle = '#d4a64a'; x.lineWidth = 1.5; x.strokeRect(40, 40, 1000, H - 80);

  x.textAlign = 'center';
  x.fillStyle = '#d4a64a'; x.font = `700 28px ${FD}`;
  x.fillText('SÚMULA UFC · WAR ROOM DO MATCHMAKER', 540, 96);

  const title = (MM_STATE.evName || 'UFC EVENT').toUpperCase();
  let tSize = 62; x.font = `900 ${tSize}px ${FD}`;
  while (x.measureText(title).width > 920 && tSize > 34) { tSize -= 3; x.font = `900 ${tSize}px ${FD}`; }
  x.fillStyle = '#ede5d4'; x.fillText(title, 540, 168);

  x.fillStyle = '#9e8e77'; x.font = `600 26px ${FB}`;
  x.fillText(`${venue.name} · ${venue.city} · ${fin.attendance.toLocaleString('en-US')} fãs (${Math.round(fin.sellPct * 100)}%)`, 540, 214);

  // Medalhão de Nota + KPIs Financeiros
  x.fillStyle = '#241d15'; x.fillRect(75, 248, 930, 150);
  x.strokeStyle = '#d4a64a'; x.strokeRect(75, 248, 930, 150);
  x.textAlign = 'left';
  x.fillStyle = '#d4a64a'; x.font = `900 84px ${FD}`; x.fillText(fin.grade, 110, 350);
  x.fillStyle = '#ede5d4'; x.font = `700 32px ${FD}`; x.fillText(`${fin.finalScore}/100`, 255, 315);
  x.fillStyle = '#9e8e77'; x.font = `500 22px ${FB}`; x.fillText(T('PROMOTER RATING', 'NOTA DO EVENTO'), 255, 352);

  x.textAlign = 'right';
  x.fillStyle = fin.netProfit >= 0 ? '#4a9e6d' : '#c23b3b';
  x.font = `800 38px ${FD}`;
  x.fillText(`${fin.netProfit >= 0 ? '+' : ''}$${fin.netProfit.toLocaleString('en-US')}k`, 970, 315);
  x.fillStyle = '#9e8e77'; x.font = `500 22px ${FB}`;
  x.fillText(`Gate $${fin.gateRev.toLocaleString('en-US')}k${fin.ppvBuys ? ` · PPV ${fin.ppvBuys.toLocaleString('en-US')}k` : ''}`, 970, 354);

  // Lista de Lutas e Resultados (13 lutas)
  let y = 450;
  MM_STATE.slots.forEach((sl, i) => {
    const r = sl.res; if (!r) return;
    const wN = S.F.get(r.wId)?.name || r.wId, lN = S.F.get(r.lId)?.name || r.lId;
    x.fillStyle = i === 0 ? '#261d12' : i < 5 ? '#1d1711' : '#16120e';
    x.fillRect(75, y - 30, 930, 82);
    x.strokeStyle = i === 0 ? '#d4a64a' : i < 5 ? '#5a4731' : '#3a2f22';
    x.strokeRect(75, y - 30, 930, 82);

    x.textAlign = 'left';
    x.fillStyle = '#d4a64a'; x.font = `700 16px ${FD}`;
    x.fillText(`#${i + 1} ${(S.pt ? defs[i].tierPt : defs[i].tierEn).replace(/^[^\wÀ-ÿ]+/, '')} · ${sl.div}${sl.title ? ' · CINTURÃO' : ''}`, 96, y - 8);
    x.fillStyle = '#ede5d4'; x.font = `700 23px ${FB}`;
    x.fillText(`${wN}  venceu  ${lN}`, 96, y + 19);
    x.fillStyle = '#9e8e77'; x.font = `500 17px ${FB}`;
    x.fillText(`${r.tech || r.method} · R${r.endRd} (${r.endTime})${r.cardsStr ? ` [${r.cardsStr}]` : ''}${i === fin.fotnIdx ? '  🔥 FOTN' : ''}`, 96, y + 42);

    x.textAlign = 'right';
    x.fillStyle = '#f0cf85'; x.font = `800 28px ${FD}`;
    x.fillText(`${r.rating}`, 982, y + 20);
    x.fillStyle = '#9e8e77'; x.font = `500 15px ${FB}`;
    x.fillText('/100', 982, y + 40);
    y += rowStep;
  });

  x.textAlign = 'center';
  x.fillStyle = '#9e8e77'; x.font = `600 21px ${FB}`;
  x.fillText('ledger-editor.github.io/ufc-sumula · #/jogos/matchmaker', 540, H - 56);

  c.toBlob(b => {
    if (!b) return;
    const f = new File([b], 'poster-evento-ufc.png', { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [f] })) navigator.share({ files: [f], title: MM_STATE.evName }).catch(() => {});
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = f.name; a.click(); }
  });
}

/* ================= 10) RENDERIZAÇÃO DA TELA WAR ROOM DO MATCHMAKER ================= */
function renderHud(sum) {
  const c = MM_STATE.career, v = getVenue(), isSand = MM_STATE.mode === 'sandbox';
  const rem = v.salaryCap - sum.salary;
  return `<div class="mm-hud">
    <div class="mm-kpi hi"><small>${T('Promoter Bankroll', 'Caixa da Franquia')}</small><b class="gd">$${c.bank.toLocaleString('en-US')}k</b></div>
    <div class="mm-kpi"><small>${T('Company Prestige', 'Prestígio UFC')}</small><b>${c.prestige}/100 <span class="mu sm">(${c.shows} shows)</span></b></div>
    <div class="mm-kpi"><small>${T('Payroll / Cap', 'Folha / Teto da Arena')}</small><b class="${!isSand && rem < 0 ? 'dn' : 'gd'}">$${sum.salary.toLocaleString('en-US')}k <span class="mu sm">/ ${isSand ? '∞' : '$' + v.salaryCap.toLocaleString('en-US') + 'k'}</span></b></div>
    <div class="mm-kpi"><small>${T('Card Hype & Action', 'Hype & Ação no Papel')}</small><b>${sum.paperHype} <span class="mu sm">Hype</span> · ${sum.paperBanger} <span class="mu sm">Banger</span></b></div>
    <div class="mm-kpi"><small>${T('Proj. Gate + Media', 'Proj. Gate + PPV/TV')}</small><b class="up">$${(sum.projGate + sum.projMedia + (v.siteFee || 0)).toLocaleString('en-US')}k</b></div>
  </div>`;
}

function renderBuildPhase(sum) {
  const venue = getVenue(), defs = SLOT_DEFS[MM_STATE.format], isSand = MM_STATE.mode === 'sandbox';
  const used = new Set();
  MM_STATE.slots.forEach(s => { if (s.a) used.add(s.a); if (s.b) used.add(s.b); });

  const ap = MM_STATE.activePick;
  const curSlot = MM_STATE.slots[ap.idx] || MM_STATE.slots[0];
  const otherSide = ap.side === 'a' ? 'b' : 'a';
  const lockedPartner = curSlot ? curSlot[otherSide] : '';
  const partnerMkt = lockedPartner ? fighterMarket(lockedPartner, venue) : null;

  // Filtra candidatos do Scouting Desk
  const effDiv = (partnerMkt && !MM_STATE.allowCross) ? partnerMkt.div : MM_STATE.filterDiv;
  let pool = getCandidatePool(effDiv, false).filter(m => !used.has(m.id) || m.id === curSlot?.[ap.side]);
  if (partnerMkt) pool = pool.filter(m => canFightersMatch(lockedPartner, m.id, MM_STATE.allowCross));

  if (MM_STATE.scoutTab === 'bangers') pool.sort((a, b) => b.banger - a.banger || b.draw - a.draw);
  else if (MM_STATE.scoutTab === 'value') pool.sort((a, b) => b.value - a.value || b.banger - a.banger);
  else if (MM_STATE.scoutTab === 'local') pool.sort((a, b) => (+b.local - +a.local) || b.draw - a.draw);
  else pool.sort((a, b) => b.draw - a.draw || b.ovr - a.ovr);

  const overCap = !isSand && sum.salary > venue.salaryCap;
  const allBooked = sum.filled === defs.length;

  const venuesHtml = `<h2>1. ${T('Choose Arena & Event Format', 'Escolha a Arena & Formato do Evento')}</h2>
  <div class="ctl" style="margin-bottom:.65rem">
    <label>${T('Event Title', 'Nome Oficial do Evento')}<input id="mm-evname" type="text" value="${esc(MM_STATE.evName)}" placeholder="${T('e.g. UFC 336: Oliveira vs. Makhachev 2', 'ex.: UFC 336: Oliveira vs. Makhachev 2')}"></label>
    <label>${T('Game Mode', 'Modo de Jogo')}<select data-mm-cfg="mode"><option value="career"${!isSand ? ' selected' : ''}>💼 ${T('Promoter Career (Salary Cap & P&L)', 'Carreira Promoter (Teto & Finanças)')}</option><option value="sandbox"${isSand ? ' selected' : ''}>♾️ ${T('Sandbox Dream Promoter (No Cap + All Eras)', 'Sandbox Livre (Sem Teto + Todas as Eras)')}</option></select></label>
    <label>${T('Broadcast Format', 'Formato de Transmissão')}<select data-mm-cfg="format"><option value="ppv"${MM_STATE.format === 'ppv' ? ' selected' : ''}>👑 ${T('Numbered PPV (13 Bouts: 5 Main + 4 Prelim + 4 Early)', 'PPV Numerado (13 Lutas: 5 Main + 4 Prelim + 4 Early)')}</option><option value="fn"${MM_STATE.format === 'fn' ? ' selected' : ''}>📺 ${T('Fight Night (13 Bouts: 5 Main + 4 Prelim + 4 Early)', 'Fight Night (13 Lutas: 5 Main + 4 Prelim + 4 Early)')}</option></select></label>
    ${isSand ? `<label>${T('Fighter Pool Era', 'Elenco Disponível')}<select data-mm-cfg="era"><option value="active"${MM_STATE.eraScope === 'active' ? ' selected' : ''}>🟢 ${T('Current UFC Roster', 'Roster UFC Atual')}</option><option value="all"${MM_STATE.eraScope === 'all' ? ' selected' : ''}>🏛️ ${T('All-Time UFC Legends + Active', 'Todas as Eras / Lendas + Ativos')}</option></select></label>` : ''}
  </div>
  <div class="mm-venues">${VENUES.map(v => `<button type="button" class="mm-ven${v.id === venue.id ? ' on' : ''}" data-mm-ven="${v.id}">
    <div class="mm-ven-t"><span>${v.flag} ${esc(v.name)}</span><span class="mu sm">${(v.cap / 1000).toFixed(v.cap < 2000 ? 0 : 1)}k</span></div>
    <div class="mm-ven-m">${esc(v.city)} · ${T('Rent', 'Aluguel')} $${v.rent}k · ${T('Cap', 'Teto')} $${v.salaryCap}k</div>
    <div class="mm-ven-tags"><span class="tag sty-tag">${esc(S.pt ? v.tagPt : v.tagEn)}</span></div>
  </button>`).join('')}</div>
  <div class="card" style="padding:.65rem .95rem;margin-bottom:.9rem;border-left:3px solid var(--gd);font-size:.85rem">
    <b>${venue.flag} ${esc(venue.name)} (${esc(venue.city)}):</b> ${esc(S.pt ? venue.descPt : venue.descEn)}
    <span class="mu"> · ${T('Proj. Attendance', 'Público Proj.')}: <b>${sum.projAtt.toLocaleString('en-US')} / ${venue.cap.toLocaleString('en-US')}</b> (${Math.round(sum.sellPct * 100)}%)</span>
  </div>`;

  const slotsHtml = MM_STATE.slots.map((sl, i) => {
    const def = defs[i], sy = sum.syn[i];
    const renderSide = side => {
      const fid = sl[side], fp = fid ? S.F.get(fid) : null, mk = fid ? fighterMarket(fid, venue) : null;
      const isAct = ap.idx === i && ap.side === side;
      if (!fp) {
        return `<div class="mm-fside${isAct ? ' active' : ''}${side === 'b' ? ' right' : ''}" data-mm-slot="${i}:${side}">
          <span class="ring sm"><span>+</span></span>
          <div class="mm-fnm"><b>${isAct ? T('Pick on right →', 'Escolha ao lado →') : (side === 'a' ? T('Select Fighter A', 'Escolher Lutador A') : T('Select Fighter B', 'Escolher Lutador B'))}</b><small>${T('Tap to scout', 'Toque para escalar')}</small></div>
        </div>`;
      }
      const rkTxt = mk.isChamp ? '👑 C' : mk.rank != null ? '#' + mk.rank : 'NR';
      return `<div class="mm-fside filled${isAct ? ' active' : ''}${side === 'b' ? ' right' : ''}" data-mm-slot="${i}:${side}">
        ${av(fid, fp.name, 'sm')}
        <div class="mm-fnm"><b>${esc(fp.name)}</b><small>${rkTxt} · ${esc(mk.div)} · $${mk.cost}k${mk.local ? ' 🏠' : ''}</small></div>
      </div>`;
    };

    const secHdr = i === 0
      ? `<div style="font:800 .8rem var(--d);letter-spacing:.1em;text-transform:uppercase;color:var(--gd);margin:.2rem 0 .45rem">🏆 ${T('Main Card (5 Bouts)', 'Card Principal (5 Lutas)')}</div>`
      : i === 5
        ? `<div style="font:800 .8rem var(--d);letter-spacing:.1em;text-transform:uppercase;color:var(--gd2);margin:1rem 0 .45rem;padding-top:.55rem;border-top:1px solid var(--ln)">📺 ${T('Televised Prelims (4 Bouts)', 'Card Preliminar Televisionado (4 Lutas)')}</div>`
        : i === 9
          ? `<div style="font:800 .8rem var(--d);letter-spacing:.1em;text-transform:uppercase;color:var(--mu);margin:1rem 0 .45rem;padding-top:.55rem;border-top:1px solid var(--ln)">🌅 ${T('Early Prelims / Fight Pass (4 Bouts)', 'Early Prelims / Fight Pass (4 Lutas)')}</div>`
          : '';
    return `${secHdr}<div class="mm-slot ${def.cls}${ap.idx === i ? ' pick-on' : ''}">
      <div class="mm-slot-hd">
        <span class="mm-tier">${esc(S.pt ? def.tierPt : def.tierEn)}</span>
        <div style="display:flex;gap:.28rem;align-items:center;flex-wrap:wrap">
          ${i <= 1 ? `<button type="button" class="pk${sl.title || sy?.autoTitle ? ' on' : ''}" style="padding:.18rem .45rem;font-size:.7rem" data-mm-act="title:${i}">🏆 ${T('Title', 'Cinturão')}</button>` : ''}
          <button type="button" class="pk${sl.rds === 5 ? ' on' : ''}" style="padding:.18rem .45rem;font-size:.7rem" data-mm-act="rds:${i}">${sl.rds}R</button>
          ${i > 0 ? `<button type="button" style="padding:.18rem .42rem;font-size:.72rem" title="${T('Move up', 'Subir no card')}" data-mm-act="up:${i}">↑</button>` : ''}
          ${i < defs.length - 1 ? `<button type="button" style="padding:.18rem .42rem;font-size:.72rem" title="${T('Move down', 'Descer no card')}" data-mm-act="dn:${i}">↓</button>` : ''}
          ${(sl.a || sl.b) ? `<button type="button" style="padding:.18rem .45rem;font-size:.72rem" data-mm-act="clr:${i}">×</button>` : ''}
        </div>
      </div>
      <div class="mm-vs">${renderSide('a')}<span class="mu sm" style="font:800 .78rem var(--d)">VS</span>${renderSide('b')}</div>
      ${sy ? `<div class="fav" style="margin:.55rem 0 .2rem"><i style="width:${(sy.pA * 100).toFixed(1)}%"></i></div>
        <div class="fvl"><span class="sm"><b style="color:var(--gd)">${pc(sy.pA)}</b> ${esc(lastName(S.F.get(sl.a)?.name))}</span><span class="mu sm">${esc(sy.boutDiv)} · $${sy.cost}k · Hype <b>${sy.hype}</b> · Banger <b>${sy.banger}</b></span><span class="sm">${esc(lastName(S.F.get(sl.b)?.name))} <b style="color:var(--cb)">${pc(1 - sy.pA)}</b></span></div>
        ${sy.tags.length ? `<div style="display:flex;flex-wrap:wrap;gap:.28rem;margin-top:.38rem">${sy.tags.map(t => `<span class="tag ${t.gd ? '' : 'sty-tag'}">${esc(S.pt ? t.pt : t.en)}</span>`).join('')}</div>` : ''}` : ''}
    </div>`;
  }).join('');

  const remBudget = venue.salaryCap - sum.salary + (curSlot?.[ap.side] ? fighterMarket(curSlot[ap.side], venue).cost : 0);

  const scoutHtml = `<div class="card mm-scout">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:.4rem;flex-wrap:wrap">
      <b style="font:800 .95rem var(--d);letter-spacing:.06em;text-transform:uppercase;color:var(--gd)">🎯 ${T('Scouting Desk', 'Mesa de Contratação')} — ${T('Slot', 'Luta')} #${ap.idx + 1} (${ap.side.toUpperCase()})</b>
      <label style="display:inline-flex;align-items:center;gap:.3rem;font-size:.76rem;color:var(--mu);cursor:pointer"><input type="checkbox" style="width:auto" data-mm-cfg="cross"${MM_STATE.allowCross ? ' checked' : ''}> ${T('Superfights (±1 div)', 'Superlutas (±1 div)')}</label>
    </div>
    ${partnerMkt ? `<p class="mu sm" style="margin:.3rem 0 .45rem">${T('Matching opponent for', 'Buscando adversário para')} <b>${esc(S.F.get(lockedPartner)?.name)}</b> (${esc(partnerMkt.div)} · $${partnerMkt.cost}k)</p>` : `<p class="mu sm" style="margin:.3rem 0 .45rem">${T('Tap any fighter below to sign them into the highlighted slot.', 'Toque em um atleta abaixo para escalar na posição destacada.')}</p>`}
    <div class="ctl" style="grid-template-columns:1.15fr 1fr;gap:.45rem;margin-bottom:.45rem">
      <input id="mm-q" type="search" value="${esc(MM_STATE.searchQ)}" placeholder="${T('Search fighter or country…', 'Buscar nome, apelido ou país…')}">
      <select data-mm-cfg="div" ${partnerMkt && !MM_STATE.allowCross ? 'disabled' : ''}>
        <option value="ALL">${T('All Divisions', 'Todas as Divisões')}</option>
        ${DIV_ORDER.map(d => `<option value="${esc(d)}"${effDiv === d ? ' selected' : ''}>${esc(d)}</option>`).join('')}
      </select>
    </div>
    <div class="acts" style="margin-bottom:.35rem">
      <button type="button" class="pk${MM_STATE.scoutTab === 'stars' ? ' on' : ''}" data-mm-stab="stars">⭐ ${T('Stars', 'Estrelas')}</button>
      <button type="button" class="pk${MM_STATE.scoutTab === 'bangers' ? ' on' : ''}" data-mm-stab="bangers">🔥 Bangers</button>
      <button type="button" class="pk${MM_STATE.scoutTab === 'value' ? ' on' : ''}" data-mm-stab="value">💎 ${T('Value', 'Custo-Ben.')}</button>
      <button type="button" class="pk${MM_STATE.scoutTab === 'local' ? ' on' : ''}" data-mm-stab="local">🏠 ${T('Local', 'Da Casa')}</button>
    </div>
    <div class="mm-pool">${pool.slice(0, 45).map(m => {
      const f = S.F.get(m.id) || {}, an = S.an?.fighters?.[m.id] || {};
      const tooExp = !isSand && m.cost > remBudget;
      const preview = partnerMkt ? boutSynergy(ap.side === 'a' ? m.id : lockedPartner, ap.side === 'a' ? lockedPartner : m.id, ap.idx, venue, curSlot?.title, true) : null;
      const rkBadge = m.isChamp ? '👑 C' : m.rank != null ? '#' + m.rank : 'OVR ' + m.ovr;
      return `<button type="button" class="mm-frow" data-mm-pick="${m.id}" ${tooExp ? 'disabled' : ''}>
        ${av(m.id, f.name, 'sm')}
        <div class="mm-fmeta">
          <b>${esc(f.name)} ${m.local ? '🏠' : ''}</b>
          <small>${rkBadge} · ${esc(m.div)}${an.sty ? ' · ' + styLabel(an.sty) : ''} · ${esc(f.record || '')}</small>
          ${preview ? `<small style="color:var(--gd2)">⚡ Hype <b>${preview.hype}</b> · Banger <b>${preview.banger}</b> · ${pc(preview.pA)}/${pc(1 - preview.pA)}${preview.tags[0] ? ' · ' + esc(S.pt ? preview.tags[0].pt : preview.tags[0].en) : ''}</small>` : `<small>Draw <b>${m.draw}</b> · Banger <b>${m.banger}</b>${m.strk >= 2 ? ` · +${m.strk}V` : ''}</small>`}
        </div>
        <div class="mm-fprice"><b>$${m.cost}k</b><small>${tooExp ? T('Over cap', 'Acima teto') : 'Val ' + m.value}</small></div>
      </button>`;
    }).join('') || `<p class="mu sm" style="padding:.8rem">${T('No eligible fighters for this filter.', 'Nenhum lutador elegível com este filtro.')}</p>`}</div>
  </div>`;

  return `${venuesHtml}
  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.5rem;margin-bottom:.6rem">
    <h2 style="margin:0;border:0">2. ${T('Official Bout Order', 'Card Escalado')} (${sum.filled}/${defs.length})</h2>
    <div class="acts" style="margin:0">
      <button type="button" data-mm-act="auto">⚡ ${T('Smart Auto-Fill Card', 'Auto-Escalar Card Inteligente')}</button>
      <button type="button" data-mm-act="clearall">🗑️ ${T('Clear Card', 'Limpar Card')}</button>
      <label style="display:inline-flex;align-items:center;gap:.3rem;font-size:.8rem;color:var(--mu);padding:0 .35rem"><input type="checkbox" style="width:auto" data-mm-cfg="drama"${MM_STATE.dramaOn ? ' checked' : ''}> ⚖️ ${T('Fight Week Weigh-In', 'Semana da Luta & Pesagem')}</label>
    </div>
  </div>
  <div class="mm-grid">
    <div>
      ${slotsHtml}
      <div class="card" style="padding:.85rem 1rem;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.7rem;border-left:3px solid ${allBooked && !overCap ? 'var(--win)' : 'var(--gd)'}">
        <div>
          <b>${allBooked ? (overCap ? T('Payroll exceeds arena cap!', 'Folha salarial acima do teto da arena!') : T('Card locked & sanctioned!', 'Card completo e homologado pela Comissão!')) : T(`Complete all ${defs.length} bouts to launch Fight Night.`, `Escale todas as ${defs.length} lutas para iniciar o evento.`)}</b>
          <div class="mu sm">${T('Tip: Put an explosive Banger in the Main Card Opener (#5) & Featured Prelim (#6), prospects on Early Prelims (#10–13), and Superstars in the Main Event (#1).', 'Dica tática: Coloque Bangers na Abertura do Main Card (#5) e Featured Prelim (#6), prospectos no Early Prelim (#10–13) e estrelas/cinturão no Main Event (#1).')}</div>
        </div>
        <button type="button" style="background:linear-gradient(180deg,var(--gd2),var(--gd));color:var(--ink-on-gd);font-weight:800;padding:.6rem 1.15rem" data-mm-act="launch" ${allBooked && !overCap ? '' : 'disabled'}>
          🔥 ${MM_STATE.dramaOn ? T('Start Fight Week & Weigh-Ins →', 'Iniciar Semana da Luta & Pesagem →') : T('Go Live to Fight Night →', 'Iniciar Transmissão Ao Vivo →')}
        </button>
      </div>
    </div>
    ${scoutHtml}
  </div>`;
}

function renderWeekPhase() {
  const venue = getVenue(), defs = SLOT_DEFS[MM_STATE.format];
  const unresolved = MM_STATE.slots.some(s => s.weighMiss && !s.weighMiss.resolved);
  return `<h2>⚖️ ${T('Fight Week: Press Conference & Official Weigh-Ins', 'Semana da Luta: Coletiva & Pesagem Oficial')} — ${esc(MM_STATE.evName)}</h2>
  <div class="card" style="padding:.95rem 1.1rem;border-left:3px solid var(--gd)">
    <p style="margin-top:0"><b>📍 ${venue.flag} ${esc(venue.name)} (${esc(venue.city)})</b> · ${T('Friday Morning Official Commission Scale', 'Balança Oficial de Sexta-Feira da Comissão Atlética')}</p>
    ${MM_STATE.weekEvents.map(ev => `<div class="card" style="padding:.7rem .95rem;background:var(--s2);border-left:3px solid ${ev.kind === 'miss' ? 'var(--loss)' : ev.kind === 'presser' ? 'var(--gd)' : 'var(--win)'}">
      <div><b>${esc(S.pt ? ev.pt : ev.en)}</b></div>
      ${ev.kind === 'miss' ? (() => {
        const sl = MM_STATE.slots[ev.idx], wm = sl.weighMiss;
        if (wm?.resolved) return `<div class="up sm" style="margin-top:.35rem">✓ ${esc(wm.note)}</div>`;
        return `<div class="acts" style="margin:.55rem 0 0">
          <button type="button" class="pk on" data-mm-wm="${ev.idx}:fine">💰 ${T('Keep as Catchweight (30% purse fine to rival, ineligible for bonus)', 'Manter em Catchweight (Multa de 30% da bolsa pro rival, sem bônus)')}</button>
          <button type="button" data-mm-wm="${ev.idx}:sub">🔄 ${T('Call Short-Notice Replacement on weight (+5 Crowd Heat)', 'Chamar Substituto de Última Hora no peso (+5 Calor da Torcida)')}</button>
        </div>`;
      })() : ''}
    </div>`).join('')}
  </div>
  <div class="card" style="padding:.75rem 1rem">
    <div class="tb hd" style="grid-template-columns:1.2fr 1.6fr .9fr .9fr"><span>Slot</span><span>${T('Matchup', 'Confronto')}</span><span>${T('Scale A', 'Peso A')}</span><span>${T('Scale B', 'Peso B')}</span></div>
    ${MM_STATE.slots.map((sl, i) => `<div class="tb" style="grid-template-columns:1.2fr 1.6fr .9fr .9fr">
      <span class="mu sm">${esc(S.pt ? defs[i].tierPt : defs[i].tierEn)}</span>
      <span><b>${esc(lastName(S.F.get(sl.a)?.name))} vs. ${esc(lastName(S.F.get(sl.b)?.name))}</b> <span class="mu sm">(${esc(sl.div)})</span></span>
      <span class="${sl.weighMiss?.side === 'a' && !sl.weighMiss.resolved ? 'dn' : ''}">${sl.wA || DIV_LBS[sl.div] || 170} lbs</span>
      <span class="${sl.weighMiss?.side === 'b' && !sl.weighMiss.resolved ? 'dn' : ''}">${sl.wB || DIV_LBS[sl.div] || 170} lbs</span>
    </div>`).join('')}
  </div>
  <div class="acts">
    <button type="button" data-mm-act="backbuild">← ${T('Back to Card', 'Voltar ao Card')}</button>
    <button type="button" style="background:linear-gradient(180deg,var(--gd2),var(--gd));color:var(--ink-on-gd);font-weight:800;padding:.6rem 1.2rem" data-mm-act="startnight" ${unresolved ? 'disabled' : ''}>
      🔔 ${unresolved ? T('Resolve Weigh-In Alert Above First', 'Resolva a Pendência da Balança Acima') : T('Lock Cage Doors — IT’S TIME! →', 'Fechar o Octógono — IT’S TIME! →')}
    </button>
  </div>`;
}

function renderLiveAndPostPhase() {
  const venue = getVenue(), defs = SLOT_DEFS[MM_STATE.format], N = defs.length;
  const doneCount = MM_STATE.liveIdx, allDone = doneCount >= N;
  const heatLbl = MM_STATE.crowdHeat >= 85 ? T('ROOF BLOWN OFF! 🔥🔥🔥', 'ARENA EM ÊXTASE! 🔥🔥🔥')
    : MM_STATE.crowdHeat >= 68 ? T('Electric Crowd 🔥🔥', 'Torcida Incendiada 🔥🔥')
    : MM_STATE.crowdHeat >= 48 ? T('Warming Up 🔥', 'Aquecida 🔥')
    : T('Ice Cold / Restless ❄️', 'Torcida Fria / Impaciente ❄️');

  // Ordem de transmissão: das preliminares (N-1) subindo até o Main Event (0)
  const broadcastOrder = [...MM_STATE.slots.keys()].reverse();
  const nextSlotIdx = !allDone ? (N - 1 - doneCount) : -1;

  let topBar = `<div class="card" style="padding:.9rem 1.1rem;border-left:4px solid var(--gd)">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.6rem">
      <div>
        <div class="mu sm">${venue.flag} ${esc(venue.name)} · ${esc(venue.city)}</div>
        <b style="font:900 1.45rem var(--d);text-transform:uppercase">${esc(MM_STATE.evName)}</b>
      </div>
      <div style="min-width:220px;flex:0 1 280px">
        <div style="display:flex;justify-content:space-between;font-size:.78rem"><span>${T('Arena Crowd Heat', 'Calor da Arena')}</span><b style="color:var(--gd2)">${MM_STATE.crowdHeat}° · ${heatLbl}</b></div>
        <div class="mm-heatbar"><i style="width:${MM_STATE.crowdHeat}%"></i></div>
      </div>
    </div>
    ${!allDone ? `<div class="acts" style="margin:.65rem 0 0">
      <button type="button" style="background:linear-gradient(180deg,var(--gd2),var(--gd));color:var(--ink-on-gd);font-weight:800" data-mm-act="simnext">▶ ${T('Simulate Next Bout', 'Simular Próxima Luta')}: ${esc(lastName(S.F.get(MM_STATE.slots[nextSlotIdx].a)?.name))} vs. ${esc(lastName(S.F.get(MM_STATE.slots[nextSlotIdx].b)?.name))}</button>
      ${nextSlotIdx >= 5 ? `<button type="button" data-mm-act="simprelims">⏭️ ${T('Fast-Forward Prelims (Jump to Main Card)', 'Simular Preliminares (Ir ao Card Principal)')}</button>` : ''}
      <button type="button" data-mm-act="simall">⏩ ${T('Simulate Entire Night (13 Bouts)', 'Simular Noite Inteira (13 Lutas)')}</button>
    </div>` : ''}
  </div>`;

  let postHtml = '';
  if (allDone && MM_STATE.fin) {
    const fin = MM_STATE.fin;
    const fotnSl = MM_STATE.slots[fin.fotnIdx];
    postHtml = `<h2>🏆 ${T('Post-Fight Promoter Report & Financial Ledger', 'Balanço Final do Evento & Coletiva Pós-Luta')}</h2>
    <div class="card" style="padding:1rem 1.15rem;border-left:4px solid var(--gd)">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:1rem">
        <div style="display:flex;align-items:center;gap:1rem">
          <div style="font:900 3.4rem/1 var(--d);color:var(--gd)">${fin.grade}</div>
          <div>
            <div style="font:800 1.35rem var(--d)">${fin.finalScore}/100 · ${T('Official Event Score', 'Nota Final do Evento')}</div>
            <div class="mu sm">${T('In-Cage Action', 'Ação no Octógono')}: <b>${fin.critAvg}/100</b> · ${T('Paper Hype', 'Hype Comercial')}: <b>${fin.paperHype}/100</b> · ${T('Final Crowd Heat', 'Calor Final')}: <b>${MM_STATE.crowdHeat}°</b></div>
          </div>
        </div>
        <div class="acts" style="margin:0">
          <button type="button" class="pk${fin.bonusEach === 100 ? ' on' : ''}" data-mm-bonus="100">💰 ${T('2026 Standard ($100k + $25k/Fin)', 'Padrão 2026 ($100k + $25k/Fin)')}</button>
          <button type="button" class="pk${fin.bonusEach === 300 ? ' on' : ''}" data-mm-bonus="300">💎 ${T('Mega-Gala ($300k + $25k/Fin · +5)', 'Gala $300k (+5 Nota)')}</button>
          <button type="button" style="background:var(--gd);color:var(--ink-on-gd);font-weight:700" data-mm-act="poster">🖼️ ${T('Download Official Poster PNG', 'Baixar Pôster Oficial PNG')}</button>
        </div>
      </div>

      <div style="margin-top:.75rem;border-top:1px solid var(--ln);padding-top:.6rem">
        <b class="sm" style="text-transform:uppercase;letter-spacing:.06em;color:var(--gd)">📈 ${T('Arena Crowd Heat Curve (Prelims → Main Event)', 'Curva de Calor da Torcida (Preliminares → Main Event)')}</b>
        ${heatChartSvg(MM_STATE.heatLog)}
      </div>

      <div class="mm-fin-box" style="margin-top:.8rem;border-top:1px solid var(--ln);padding-top:.75rem">
        <div class="card" style="padding:.75rem .95rem;background:var(--s2);margin:0">
          <b style="font:800 .88rem var(--d);color:var(--gd);text-transform:uppercase">💵 ${T('Promoter P&L Statement', 'Demonstrativo Financeiro (P&L)')}</b>
          <div class="mm-pl-row"><span>🎟️ Live Gate (${fin.attendance.toLocaleString('en-US')} / ${venue.cap.toLocaleString('en-US')})</span><b class="up">+$${fin.gateRev.toLocaleString('en-US')}k</b></div>
          <div class="mm-pl-row"><span>📺 ${MM_STATE.format === 'ppv' ? `PPV (${fin.ppvBuys.toLocaleString('en-US')}k buys)` : T('Broadcast TV Rights', 'Cota de TV Fight Night')}</span><b class="up">+$${fin.mediaRev.toLocaleString('en-US')}k</b></div>
          ${fin.siteFee ? `<div class="mm-pl-row"><span>🏛️ Host City Site Fee</span><b class="up">+$${fin.siteFee.toLocaleString('en-US')}k</b></div>` : ''}
          <div class="mm-pl-row"><span>🥊 ${T('Fighter Payroll', 'Folha de Bolsas dos Lutadores')}</span><b class="dn">−$${fin.salaryCost.toLocaleString('en-US')}k</b></div>
          <div class="mm-pl-row"><span>🏟️ ${T('Arena Rent & Production', 'Aluguel & Produção da Arena')}</span><b class="dn">−$${fin.venueCost.toLocaleString('en-US')}k</b></div>
          <div class="mm-pl-row"><span>🔥 ${T('Night & Finish Bonuses', 'Bônus da Noite + Finishes')} (${2 + fin.potnIds.length}× $${fin.bonusEach}k${fin.finBonuses.length ? ` + ${fin.finBonuses.length}× $25k` : ''})</span><b class="dn">−$${fin.bonusTotal.toLocaleString('en-US')}k</b></div>
          <div class="mm-pl-row"><span>${T('NET EVENT PROFIT', 'LUCRO LÍQUIDO DO EVENTO')}</span><b class="${fin.netProfit >= 0 ? 'up' : 'dn'}">${fin.netProfit >= 0 ? '+' : ''}$${fin.netProfit.toLocaleString('en-US')}k</b></div>
        </div>

        <div class="card" style="padding:.75rem .95rem;background:var(--s2);margin:0">
          <b style="font:800 .88rem var(--d);color:var(--gd);text-transform:uppercase">🏅 ${T('Night Bonuses & Post-Fight Presser', 'Bônus da Noite & Coletiva')}</b>
          <p class="sm" style="margin:.45rem 0">🔥 <b>Fight of the Night ($${fin.bonusEach}k × 2):</b> ${esc(S.F.get(fotnSl.a)?.name)} vs. ${esc(S.F.get(fotnSl.b)?.name)} (${fotnSl.res.rating}/100)</p>
          ${fin.potnIds.map(p => `<p class="sm" style="margin:.35rem 0">💥 <b>Performance ($${fin.bonusEach}k):</b> ${esc(S.F.get(p.id)?.name)} (${esc(p.method)}, R${p.rd})</p>`).join('')}
          ${fin.finBonuses.length ? `<p class="sm" style="margin:.35rem 0">🎯 <b>${T('Finish Bonuses ($25k each)', 'Bônus de Interrupção ($25k cada)')}:</b> ${fin.finBonuses.map(p => esc(lastName(S.F.get(p.id)?.name))).join(', ')}</p>` : ''}
          <div style="margin-top:.6rem;border-top:1px dashed var(--ln);padding-top:.5rem">
            ${fin.quotes.map(q => `<p class="sm mu" style="margin:.3rem 0">🎙️ “${esc(q)}”</p>`).join('')}
          </div>
        </div>
      </div>

      <div class="acts" style="margin:.85rem 0 0">
        <button type="button" style="background:linear-gradient(180deg,var(--gd2),var(--gd));color:var(--ink-on-gd);font-weight:800" data-mm-act="nextshow">📅 ${T('Book Next Event (Keep Career)', 'Promover Próximo Evento (Continuar Carreira)')}</button>
        <button type="button" data-mm-act="rematchcard">↻ ${T('Re-Simulate This Same Card', 'Re-Simular Este Mesmo Card')}</button>
        <button type="button" data-mm-act="backbuild">✏️ ${T('Edit Card', 'Editar Card')}</button>
      </div>
    </div>`;
  }

  // Lista das lutas (as já realizadas mostram resultado completo + play-by-play round a round; as próximas ficam em "A seguir")
  const boutsList = (allDone ? [...MM_STATE.slots.keys()] : broadcastOrder).map(i => {
    const sl = MM_STATE.slots[i], def = defs[i], r = sl.res;
    const fA = S.F.get(sl.a) || {}, fB = S.F.get(sl.b) || {};
    const isFotn = allDone && MM_STATE.fin?.fotnIdx === i;
    const isPotn = allDone && MM_STATE.fin?.potnIds.some(p => p.idx === i);
    const isFin25 = allDone && MM_STATE.fin?.finBonuses?.some(p => p.idx === i);
    if (!r) {
      const isUpNext = i === nextSlotIdx;
      return `<div class="card fight" style="opacity:${isUpNext ? 1 : 0.65};border-color:${isUpNext ? 'var(--gd)' : 'var(--ln)'}">
        <div class="mm-slot-hd"><span class="mm-tier">${esc(S.pt ? def.tierPt : def.tierEn)}</span>${isUpNext ? `<span class="tag">${T('UP NEXT', 'A SEGUIR NO OCTÓGONO')}</span>` : `<span class="mu sm">${sl.rds} Rounds · ${esc(sl.div)}</span>`}</div>
        <div class="fx"><span class="fa">${av(sl.a, fA.name, 'sm')} ${esc(fA.name)}</span><span class="mu">VS</span><span class="fa">${esc(fB.name)} ${av(sl.b, fB.name, 'sm')}</span></div>
      </div>`;
    }
    return `<div class="card fight" style="border-left:3px solid ${r.rating >= 82 ? 'var(--gd)' : 'var(--ln2)'}">
      <div class="mm-slot-hd">
        <span class="mm-tier">${esc(S.pt ? def.tierPt : def.tierEn)} · ${esc(sl.div)}</span>
        <div style="display:flex;gap:.3rem;flex-wrap:wrap;align-items:center">
          ${sl.title ? `<span class="tag">🏆 ${T('NEW/DEFENDED CHAMP', 'CINTURÃO')}</span>` : ''}
          ${isFotn ? `<span class="tag">🔥 FOTN $${MM_STATE.fin.bonusEach}k</span>` : ''}
          ${isPotn ? `<span class="tag" style="background:var(--win);color:#fff">💥 POTN $${MM_STATE.fin.bonusEach}k</span>` : ''}
          ${isFin25 ? `<span class="tag ros-act">🎯 Finish $25k</span>` : ''}
          ${r.isUpset ? `<span class="tag" style="background:var(--cb);color:#fff">⚡ ${T('UPSET', 'ZEBRA')}</span>` : ''}
          ${r.controversy ? `<span class="tag ros-sus">👀 ${T('Controversial', 'Polêmica')}</span>` : ''}
          <span class="tag sty-tag">${T('Match Rating', 'Nota')} ${r.rating}/100 (${r.heatDelta >= 0 ? '+' : ''}${r.heatDelta}°)</span>
        </div>
      </div>
      <div class="fx">
        <a class="fa ${r.winner === 'a' ? 'w' : 'l'}" href="#/fighter/${sl.a}">${av(sl.a, fA.name, 'sm')} <span>${esc(fA.name)}</span></a>
        <span class="ring sm"><span>R${r.endRd}</span></span>
        <a class="fa ${r.winner === 'b' ? 'w' : 'l'}" href="#/fighter/${sl.b}"><span>${esc(fB.name)}</span> ${av(sl.b, fB.name, 'sm')}</a>
      </div>
      <div class="fi">
        <span><b>${esc(r.tech || r.method)}</b> (${esc(r.method)} · R${r.endRd} ${r.endTime})</span>
        ${r.cardsStr ? `<span>${T('Judges', 'Juízes')}: <b>${esc(r.cardsStr)}</b></span>` : ''}
        <span>Sig. Str: <b>${r.totSigA}–${r.totSigB}</b> · TD: <b>${r.totTdA}–${r.totTdB}</b>${r.totKdA + r.totKdB ? ` · KD: <b>${r.totKdA}–${r.totKdB}</b>` : ''} · Ctrl: <b>${fmtClock(r.totCtrlA)}–${fmtClock(r.totCtrlB)}</b></span>
      </div>
      <div class="mm-pbp">
        ${r.rounds.map(rd => `<div class="mm-pbp-r">${esc(rd.note)}</div>`).join('')}
        ${r.dramaNotes.map(dn => `<div class="mm-pbp-r" style="color:var(--gd2)"><b>${esc(dn)}</b></div>`).join('')}
      </div>
    </div>`;
  }).join('');

  return `${topBar}${postHtml}<h2>📺 ${allDone ? T('Full Official Results (Main Event → Prelims)', 'Resultados Oficiais (Main Event → Preliminares)') : T('Live Broadcast Feed (Prelims → Main Event)', 'Transmissão Ao Vivo (Preliminares → Main Event)')}</h2>${boutsList}`;
}

function renderCareerHistory() {
  const hist = MM_STATE.career.history;
  if (!hist.length) return '';
  return `<details class="card" style="margin-top:1rem"><summary>🏛️ ${T('Promoter Hall of Events', 'Histórico da Sua Franquia')} (${hist.length} ${T('cards promoted', 'eventos realizados')} · ${T('Best Grade', 'Melhor Nota')}: ${MM_STATE.career.bestScore}/100)</summary>
    <div style="margin-top:.6rem">
      ${hist.map(h => `<div class="sr" style="grid-template-columns:1.5fr 1fr auto auto">
        <span><b>${esc(h.name)}</b> <span class="mu sm">(${esc(h.main)})</span></span>
        <span class="mu sm">${esc(h.venue)}</span>
        <b style="color:var(--gd)">${h.grade} (${h.score})</b>
        <b class="${h.profit >= 0 ? 'up' : 'dn'}">${h.profit >= 0 ? '+' : ''}$${h.profit.toLocaleString('en-US')}k</b>
      </div>`).join('')}
      <div class="acts" style="margin:.6rem 0 0"><button type="button" data-mm-act="resetcareer">↺ ${T('Reset Career Bankroll', 'Reiniciar Carreira do Zero')}</button></div>
    </div>
  </details>`;
}

/* ================= 11) CONTROLADOR DE INTERAÇÕES ================= */
function commitCareerIfDone() {
  if (MM_STATE.careerSavedForShow || !MM_STATE.fin || MM_STATE.mode !== 'career') return;
  const fin = MM_STATE.fin, c = MM_STATE.career, s0 = MM_STATE.slots[0], v = getVenue();
  c.bank = Math.max(400, c.bank + fin.netProfit);
  c.prestige = Math.max(20, Math.min(100, c.prestige + fin.prestigeDelta));
  c.shows++;
  if (fin.finalScore > c.bestScore) c.bestScore = fin.finalScore;
  if (fin.gateRev > c.bestGate) c.bestGate = fin.gateRev;
  c.history.unshift({
    name: MM_STATE.evName,
    venue: v.name,
    main: `${lastName(S.F.get(s0.a)?.name)} vs ${lastName(S.F.get(s0.b)?.name)}`,
    score: fin.finalScore,
    grade: fin.grade,
    profit: fin.netProfit
  });
  c.history = c.history.slice(0, 12);
  MM_STATE.careerSavedForShow = true;
  saveCareer(c);
}

function startLiveNight() {
  const sum = cardSummary();
  MM_STATE.slots.forEach(s => { s.res = null; });
  MM_STATE.liveIdx = 0;
  MM_STATE.crowdHeat = Math.max(42, Math.min(82, Math.round(38 + sum.paperHype * 0.42)));
  MM_STATE.heatLog = [{ lbl: T('Doors', 'Abertura'), heat: MM_STATE.crowdHeat }];
  MM_STATE.fin = null;
  MM_STATE.careerSavedForShow = false;
  MM_STATE.phase = 'live';
}

function stepSimulateOne() {
  const N = SLOT_DEFS[MM_STATE.format].length;
  if (MM_STATE.liveIdx >= N) return;
  const slotIdx = N - 1 - MM_STATE.liveIdx;
  const sl = MM_STATE.slots[slotIdx];
  const r = simulateBoutRealistic(sl, slotIdx, getVenue());
  sl.res = r;
  MM_STATE.crowdHeat = Math.max(15, Math.min(100, MM_STATE.crowdHeat + r.heatDelta));
  MM_STATE.heatLog.push({
    lbl: slotIdx === 0 ? 'Main' : slotIdx === 1 ? 'Co-Main' : `L${N - slotIdx}`,
    heat: MM_STATE.crowdHeat
  });
  MM_STATE.liveIdx++;
  if (MM_STATE.liveIdx >= N) {
    MM_STATE.phase = 'post';
    MM_STATE.fin = evaluateEventFinances();
    commitCareerIfDone();
  }
}

export function drawMatchmaker() {
  ensureSlots();
  if (!MM_STATE.slots.some(s => s.a || s.b) && !MM_STATE.bootAutoFilled) {
    MM_STATE.bootAutoFilled = true;
    autoBookCard();
  }
  const sum = cardSummary();
  const body = MM_STATE.phase === 'week'
    ? renderWeekPhase()
    : (MM_STATE.phase === 'live' || MM_STATE.phase === 'post')
      ? renderLiveAndPostPhase()
      : renderBuildPhase(sum);

  M(`<h1>🎮 ${T('Matchmaker War Room', 'War Room do Matchmaker')}</h1>
    <p class="mu sm" style="margin-top:-.7rem;margin-bottom:.85rem">${T('UFC Event Promoter Simulator: select a world arena, negotiate fighter purses, manage weigh-in drama, and simulate round-by-round action with real statistical profiles.', 'Simulador de Promoter do UFC: escolha a arena mundial, gerencie bolsas e teto salarial, contorne dramas na pesagem e simule as lutas round a round com os perfis estatísticos reais.')}</p>
    ${renderHud(sum)}
    ${body}
    ${renderCareerHistory()}`);

  wireMatchmakerEvents();
}

function wireMatchmakerEvents() {
  const m = $('#m');
  if (!m) return;

  m.onclick = e => {
    const ven = e.target.closest('[data-mm-ven]');
    if (ven) {
      MM_STATE.venueId = ven.dataset.mmVen;
      syncAutoEventName();
      return drawMatchmaker();
    }
    const slBtn = e.target.closest('[data-mm-slot]');
    if (slBtn) {
      const [i, side] = slBtn.dataset.mmSlot.split(':');
      MM_STATE.activePick = { idx: +i, side };
      return drawMatchmaker();
    }
    const stab = e.target.closest('[data-mm-stab]');
    if (stab) {
      MM_STATE.scoutTab = stab.dataset.mmStab;
      return drawMatchmaker();
    }
    const pick = e.target.closest('[data-mm-pick]');
    if (pick) {
      const fid = pick.dataset.mmPick, { idx, side } = MM_STATE.activePick;
      const sl = MM_STATE.slots[idx];
      if (!sl) return;
      sl[side] = fid;
      const other = side === 'a' ? 'b' : 'a';
      sl.div = resolveBoutDiv(sl.a, sl.b);
      sl.res = null;
      if (idx === 0) syncAutoEventName();
      // Avança automaticamente o cursor para o próximo lado vazio
      if (!sl[other]) {
        MM_STATE.activePick = { idx, side: other };
      } else {
        const nxt = MM_STATE.slots.findIndex(x => !x.a || !x.b);
        if (nxt >= 0) MM_STATE.activePick = { idx: nxt, side: !MM_STATE.slots[nxt].a ? 'a' : 'b' };
      }
      return drawMatchmaker();
    }
    const wm = e.target.closest('[data-mm-wm]');
    if (wm) {
      const [iStr, choice] = wm.dataset.mmWm.split(':'), idx = +iStr, sl = MM_STATE.slots[idx];
      if (!sl?.weighMiss) return;
      if (choice === 'fine') {
        const off = sl.weighMiss.side;
        if (off === 'a') { sl.purseMultA = 0.7; sl.purseMultB = 1.3; } else { sl.purseMultB = 0.7; sl.purseMultA = 1.3; }
        sl.title = false;
        sl.weighMiss.resolved = true;
        sl.weighMiss.choice = 'fine';
        sl.weighMiss.note = T('Catchweight sanctioned: 30% purse transferred to opponent; title/bonus stripped for offender.', 'Catchweight homologado: 30% da bolsa repassada ao rival; infrator sem cinturão/bônus.');
      } else {
        const used = new Set(MM_STATE.slots.flatMap(x => [x.a, x.b]).filter(Boolean));
        const keepId = sl.weighMiss.side === 'a' ? sl.b : sl.a;
        const dv = fighterDiv(keepId);
        const sub = getCandidatePool(dv, true).filter(x => !used.has(x.id)).sort((a, b) => b.banger - a.banger)[0];
        if (sub) {
          sl[sl.weighMiss.side] = sub.id;
          sl.div = dv;
          if (sl.weighMiss.side === 'a') sl.wA = DIV_LBS[dv] || 170; else sl.wB = DIV_LBS[dv] || 170;
          sl.weighMiss.resolved = true;
          sl.weighMiss.choice = 'sub';
          sl.weighMiss.note = T(`${S.F.get(sub.id)?.name} stepped in on 24h notice and made ${sl.wA} lbs!`, `${S.F.get(sub.id)?.name} aceitou a luta com 24h de aviso e bateu o peso!`);
        }
      }
      return drawMatchmaker();
    }
    const bTier = e.target.closest('[data-mm-bonus]');
    if (bTier) {
      const prevProfit = MM_STATE.fin?.netProfit || 0, prevPrest = MM_STATE.fin?.prestigeDelta || 0;
      MM_STATE.bonusTier = +bTier.dataset.mmBonus;
      MM_STATE.fin = evaluateEventFinances();
      if (MM_STATE.careerSavedForShow && MM_STATE.mode === 'career' && MM_STATE.fin) {
        MM_STATE.career.bank += (MM_STATE.fin.netProfit - prevProfit);
        MM_STATE.career.prestige = Math.max(20, Math.min(100, MM_STATE.career.prestige + (MM_STATE.fin.prestigeDelta - prevPrest)));
        if (MM_STATE.career.history[0]) {
          MM_STATE.career.history[0].profit = MM_STATE.fin.netProfit;
          MM_STATE.career.history[0].score = MM_STATE.fin.finalScore;
          MM_STATE.career.history[0].grade = MM_STATE.fin.grade;
        }
        saveCareer(MM_STATE.career);
      }
      return drawMatchmaker();
    }
    const actEl = e.target.closest('[data-mm-act]');
    if (!actEl) return;
    const act = actEl.dataset.mmAct;
    if (act === 'auto') { autoBookCard(); }
    else if (act === 'clearall') { MM_STATE.slots = makeEmptySlots(MM_STATE.format); MM_STATE.evName = ''; MM_STATE.activePick = { idx: 0, side: 'a' }; }
    else if (act.startsWith('clr:')) { const i = +act.slice(4); MM_STATE.slots[i] = { a: '', b: '', div: '', rds: SLOT_DEFS[MM_STATE.format][i].rds, title: false, purseMultA: 1, purseMultB: 1, res: null }; MM_STATE.activePick = { idx: i, side: 'a' }; }
    else if (act.startsWith('rds:')) { const i = +act.slice(4); MM_STATE.slots[i].rds = MM_STATE.slots[i].rds === 5 ? 3 : 5; }
    else if (act.startsWith('title:')) { const i = +act.slice(6); MM_STATE.slots[i].title = !MM_STATE.slots[i].title; if (MM_STATE.slots[i].title) MM_STATE.slots[i].rds = 5; }
    else if (act.startsWith('up:')) { const i = +act.slice(3); if (i > 0) { [MM_STATE.slots[i - 1], MM_STATE.slots[i]] = [MM_STATE.slots[i], MM_STATE.slots[i - 1]]; MM_STATE.slots[0].rds = 5; syncAutoEventName(); } }
    else if (act.startsWith('dn:')) { const i = +act.slice(3); if (i < MM_STATE.slots.length - 1) { [MM_STATE.slots[i + 1], MM_STATE.slots[i]] = [MM_STATE.slots[i], MM_STATE.slots[i + 1]]; MM_STATE.slots[0].rds = 5; syncAutoEventName(); } }
    else if (act === 'launch') {
      syncAutoEventName();
      if (MM_STATE.dramaOn) { generateFightWeek(); MM_STATE.phase = 'week'; }
      else { startLiveNight(); }
    }
    else if (act === 'backbuild') { MM_STATE.phase = 'build'; }
    else if (act === 'startnight') { startLiveNight(); }
    else if (act === 'simnext') { stepSimulateOne(); }
    else if (act === 'simprelims') { const N = SLOT_DEFS[MM_STATE.format].length; while (MM_STATE.liveIdx < N - 5) stepSimulateOne(); }
    else if (act === 'simall') { const N = SLOT_DEFS[MM_STATE.format].length; while (MM_STATE.liveIdx < N) stepSimulateOne(); }
    else if (act === 'rematchcard') { startLiveNight(); const N = SLOT_DEFS[MM_STATE.format].length; while (MM_STATE.liveIdx < N) stepSimulateOne(); }
    else if (act === 'nextshow') {
      MM_STATE.evNum++;
      MM_STATE.evName = '';
      MM_STATE.slots = makeEmptySlots(MM_STATE.format);
      MM_STATE.phase = 'build';
      MM_STATE.bonusTier = 100;
      autoBookCard();
    }
    else if (act === 'poster') { return shareEventPoster(); }
    else if (act === 'resetcareer') {
      MM_STATE.career = { bank: 6500, prestige: 65, shows: 0, bestScore: 0, bestGate: 0, history: [] };
      saveCareer(MM_STATE.career);
    }
    drawMatchmaker();
  };

  m.onchange = e => {
    const cfg = e.target.closest('[data-mm-cfg]');
    if (!cfg) return;
    const k = cfg.dataset.mmCfg;
    if (k === 'mode') { MM_STATE.mode = cfg.value; if (MM_STATE.mode === 'career') MM_STATE.eraScope = 'active'; }
    else if (k === 'format') { MM_STATE.format = cfg.value; ensureSlots(); syncAutoEventName(); }
    else if (k === 'era') { MM_STATE.eraScope = cfg.value; }
    else if (k === 'div') { MM_STATE.filterDiv = cfg.value; }
    else if (k === 'cross') { MM_STATE.allowCross = cfg.checked; }
    else if (k === 'drama') { MM_STATE.dramaOn = cfg.checked; }
    drawMatchmaker();
  };

  m.oninput = e => {
    if (e.target.id === 'mm-evname') {
      MM_STATE.evName = e.target.value;
      return;
    }
    if (e.target.id === 'mm-q') {
      MM_STATE.searchQ = e.target.value;
      const pos = e.target.selectionStart;
      drawMatchmaker();
      const inp = $('#mm-q');
      if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch {} }
    }
  };
}

export async function vMatchmaker() {
  if (!MM_STATE.ready) {
    M(`<h1>🎮 ${T('Matchmaker War Room', 'War Room do Matchmaker')}</h1><p class="mu">${T('Loading fighter valuations & scouting intelligence…', 'Carregando bolsas, atributos e inteligência de scouting…')}</p>`);
    await Promise.all([
      ensureCards().catch(() => null),
      MM_STATE.exc ? Promise.resolve(MM_STATE.exc) : fetchJson('excitement').then(r => { MM_STATE.exc = r; }).catch(() => null)
    ]);
    MM_STATE.ready = true;
  }
  drawMatchmaker();
}

if (typeof window !== 'undefined') window.vMatchmaker = vMatchmaker;
