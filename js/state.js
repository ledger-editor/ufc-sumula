/* js/state.js — Fase 2 (ES Modules). Estado global, utilidades e preferências (localStorage). Base da cadeia de dependências. */
export const $ = s => document.querySelector(s);

export const M = h => { $('#m').innerHTML = h; if (window.XEXP) window.XEXP.attach(); };

export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

/* Configuração canônica pública: é a ÚNICA usada por probabilidades, Lab,
   Simulador, Forecast e demais telas públicas. Congelada de propósito —
   nenhum slider, localStorage ou tela pode alterá-la em runtime.
   vol/fin/title alimentam o WHR; tw/min/act são os padrões públicos de
   exibição (histórico/atividade). S.P abaixo é só a cópia exploratória
   dos sliders da tela Rankings e nunca contamina o cálculo público. */
export const CANONICAL_PARAMS = Object.freeze({vol:80, fin:1, title:.25, tw:1, min:1, act:2});

export const S = {
  ev: [], fg: [], F: new Map(),
  ov: {merges:{}, div:{}, exclude:[]},
  meta: {},
  P: {...CANONICAL_PARAMS},
  mode: 'cur', div: 'ALL', pt: true,
  sim: {a:'', b:'', m:'cur', d:'ALL'},
  ps: {}, cache: new Map(), lg: null,
  me: {ph:{}, fav:{}, note:{}, log:{}},
  up: [], simLast: null
};

/* sumulaP4 guarda SOMENTE a exploração dos sliders de Rankings (S.P).
   Ela não é lida por probs()/lab()/getE() públicos, que usam
   CANONICAL_PARAMS. O mínimo de lutas padrão caiu de 3 para 1;
   preferências antigas (P3) são aproveitadas, menos esse campo. */
try { const o = JSON.parse(localStorage.sumulaP4 || 'null'); if (o) Object.assign(S.P, o); else { const { min, ...r } = JSON.parse(localStorage.sumulaP3 || '{}'); Object.assign(S.P, r); } } catch {}

try { Object.assign(S.me, JSON.parse(localStorage.sumulaMe || '{}')); } catch {}

try { if (localStorage.sumulaLang) S.pt = localStorage.sumulaLang === 'pt'; } catch {}

export const T = (en, pt) => S.pt ? pt : en;

export const saveMe = () => {
  try { localStorage.sumulaMe = JSON.stringify(S.me); }
  catch { alert(T('Storage is full. Remove some photos.', 'Armazenamento cheio. Remova algumas fotos.')); }
};

export const mid = id => S.ov.merges[id] || id;

export const fmt = d => new Date(d + 'T00:00').toLocaleDateString(S.pt ? 'pt-BR' : 'en-US', {day:'2-digit', month:'short', year:'numeric'});

export const name = x => S.F.get(mid(x.id))?.name || x.name;

export const ini = n => String(n || '').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();

// Foto do lutador: 1) a que você colocou; 2) a VERIFICADA (data/photos.json); 3) a do scraper, enquanto ainda não foi auditada
export const photoOf = id => { const k = mid(id); return S.me.ph[id] || S.me.ph[k] || S.pu?.[k] || (S.rej?.has(k) ? null : S.F.get(k)?.img) || null; };

// As iniciais ficam SEMPRE por baixo; se a foto não carregar, ela some e as iniciais aparecem (nunca mais octógono vazio)
export const av = (id, n, c = '') => {
  const im = photoOf(id);
  return `<span class="ring ${c}"><span>${esc(ini(n))}${im ? `<img src="${esc(im)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center top">` : ''}</span></span>`;
};

export const empty = () => `<p class="empty">${
  S.ev.length
    ? T('Nothing found.', 'Nada encontrado.')
    : location.protocol === 'file:'
      ? T('Opened via file:// — Run "python -m http.server 8000" or open via GitHub Pages.', 'Aberto via file:// — Rode "python -m http.server 8000" ou abra pelo GitHub Pages.')
      : T('No data yet. On GitHub, open Actions and run "Atualizar base UFC".', 'Ainda não há dados. No GitHub, abra Actions e rode "Atualizar base UFC".')
}</p>`;

export const LB = {
  KD: ['Knockdowns', 'Knockdowns'],
  'Sig. str.': ['Significant strikes', 'Golpes significativos'],
  'Total str.': ['Total strikes', 'Golpes totais'],
  Td: ['Takedowns', 'Quedas'],
  'Sub. att': ['Submission attempts', 'Finalizações tentadas'],
  'Rev.': ['Reversals', 'Viradas'],
  Ctrl: ['Control time', 'Controle'],
  Head: ['Head', 'Cabeça'],
  Body: ['Body', 'Corpo'],
  Leg: ['Leg', 'Perna'],
  Distance: ['Distance', 'Distância'],
  Clinch: ['Clinch', 'Clinch'],
  Ground: ['Ground', 'Solo']
};

export const lb = k => LB[k][S.pt ? 1 : 0];

export const YR = 31557600000, U = 400 / Math.LN10;

/* ---------- Fight statistics ---------- */
export const num = v => parseFloat(String(v ?? '').split(' of ')[0]) || 0;

export const STY_MAP = {
  wrestler: ['Chain Wrestler', 'Chain Wrestler'],
  sub: ['Submission Hunter', 'Finalizador'],
  power: ['KO Power Puncher', 'Nocauteador'],
  pressure: ['Pressure Striker', 'Pressão em Pé'],
  sniper: ['Out-Fighter / Sniper', 'Sniper / Distância'],
  hybrid: ['Complete / Hybrid', 'Híbrido / Completo']
};

export const styLabel = k => (k && STY_MAP[k]) ? STY_MAP[k][S.pt ? 1 : 0] : '';

/* ---------- Ícones SVG Heráldicos (traço fino KCD), gavetas e Quick-Peek ---------- */
export const NRM = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
