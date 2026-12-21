/* js/router.js — Fase 3 (ES Modules). Navegação em 4 pilares + LEGACY_ROUTES.
   Rotas canônicas (#/central/..., #/lutadores/..., #/lab/..., #/jogos/...).
   Rotas antigas continuam funcionando: resolveLegacy() reescreve o hash para
   o canônico com history.replaceState (sem entrada extra no histórico) antes
   de renderizar. Detalhes (#/event/<id>, #/fighter/<id>) e #/lab já são
   canônicos e não precisam de redirecionamento. */
import { $, S, T } from './state.js';
import { closeAll, icoOf } from './ui.js';
import { stopLivePolling } from './live.js';
import { vAoVivo, vEvent, vEvents, vPrevisoes } from './views/events.js';
import { vFighter, vFighters } from './views/fighters.js';
import { vHome } from './views/home.js';
import { vIdeal } from './views/ideal.js';
import { vAudit, vLab, vSobre } from './views/lab.js';
import { vRank } from './views/rankings.js';
import { vBridge } from './views/bridge.js';
import { vForecast } from './views/forecast.js';
import { vSim } from './views/sim.js';
import { setStudioTab } from './views/studio.js';
import { vMatchmaker } from './views/games.js';

/* Pilares: [chave, ícone, rótulo, itens [rota, rótulo]] */
export const PILLARS = [
  { key: 'central', icon: 'home', label: () => T('Central', 'Central'), items: [
    ['central', () => T('Home', 'Início')],
    ['central/eventos', () => T('Events', 'Eventos')],
    ['central/previsoes', () => T('Predictions', 'Previsões')],
    ['central/campeoes', () => T('Year-End Champs', 'Campeões 31/12')],
    ['central/ao-vivo', () => T('Live odds', 'Probabilidade ao vivo')],
    ['central/sherdog', () => T('Share', 'Compartilhar')],
  ]},
  { key: 'lutadores', icon: 'fighters', label: () => T('Fighters', 'Lutadores'), items: [
    ['lutadores', () => T('Profiles', 'Fichas')],
    ['lutadores/rankings', () => 'Rankings'],
    ['lutadores/ponte', () => T('Bridge of Glory', 'Ponte da Glória')],
    ['lutadores/roster', () => T('UFC Roster', 'Roster UFC')],
    ['lutadores/radar', () => T('Radar & Prospects', 'Radar & Prospectos')],
    ['lutadores/academias', () => T('Gyms', 'Academias')],
  ]},
  { key: 'lab', icon: 'lab', label: () => 'Lab', items: [
    ['lab/sim', () => T('Simulator', 'Simulador')],
    ['lab/ideal', () => T('Ideal Fighter', 'Lutador Ideal')],
    ['lab/cards', () => T('Science cards', 'Cards Científicos')],
    ['lab/cruzador', () => T('Cross-tabs', 'Cruzador')],
    ['lab/tempo', () => T('Time Machine', 'Máquina do Tempo')],
    ['lab/juizes', () => T('Judges & refs', 'Juízes e árbitros')],
    ['lab', () => T('Stats Lab', 'Lab Estatístico')],
    ['lab/sobre', () => T('About / Method', 'Sobre / Metodologia')],
  ]},
  { key: 'jogos', icon: 'extras', label: () => T('Games', 'Jogos'), items: [
    ['jogos/dna', () => T('Secret DNA', 'DNA Secreto')],
    ['jogos/juiz', () => T('Be the judge', 'Seja o juiz')],
    ['jogos/matchmaker', () => 'Matchmaker'],
    ['jogos/sonhos', () => T('Dream card', 'Card dos sonhos')],
  ]},
];

/* Primeiro segmento → pilar (detalhes herdam o pilar da seção). */
export const PILLAR_OF = { central: 'central', event: 'central', lutadores: 'lutadores', fighter: 'lutadores', lab: 'lab', jogos: 'jogos' };

/* Rota antiga → rota canônica (primeiro segmento). O resto dos segmentos é
   preservado. #/xray é caso especial: vira aba do Simulador (ver abaixo). */
export const LEGACY_ROUTES = {
  home: 'central',
  events: 'central/eventos',
  ranking: 'lutadores/rankings',
  fighters: 'lutadores',
  ideal: 'lab/ideal',
  sim: 'lab/sim',
  studio: 'lab/cards',
  extras: 'jogos',
  sherdog: 'central/sherdog',
};

export function resolveLegacy(segs) {
  const [k, ...rest] = segs;
  if (k === 'xray') {
    // #/xray/<a>/<b> → Simulador com a aba Raio-X ativa; #/xray → aba Raio-X vazia.
    if (rest.length >= 2) return ['lab', 'sim', rest[0], rest[1], 'xray'];
    if (rest.length === 1) return ['lab', 'sim', rest[0], 'xray'];
    return ['lab', 'sim', 'xray'];
  }
  const base = LEGACY_ROUTES[k];
  if (!base) return null;
  return [...base.split('/'), ...rest];
}

/* Abas dos legados: o roteador escolhe a aba ANTES de abrir a tela. */
function extrasTab(tab) {
  if (window.XTAB) window.XTAB(tab);
  return window.XV.extras();
}

function studioTab(tab, ...args) {
  if (setStudioTab) setStudioTab(tab);
  return window.XV.studio(...args);
}

const VIEWS = {
  'central': () => vHome(),
  'central/eventos': () => vEvents(),
  'central/previsoes': () => vPrevisoes(),
  'central/campeoes': () => vForecast(),
  'central/ao-vivo': () => vAoVivo(),
  'central/sherdog': (...a) => window.XV.sherdog(...a),
  'lutadores': () => vFighters(),
  'lutadores/rankings': () => vRank(),
  'lutadores/ponte': (...a) => vBridge(...a.map(decodeURIComponent)),
  'lutadores/roster': () => extrasTab('ros'),
  'lutadores/radar': () => extrasTab('radar'),
  'lutadores/academias': () => extrasTab('cp'),
  'lab': () => vLab(),
  'lab/sim': (...a) => vSim(...a),
  'lab/ideal': () => vIdeal(),
  'lab/cards': (...a) => studioTab('cards', ...a),
  'lab/cruzador': () => studioTab('cross'),
  'lab/tempo': () => studioTab('tm'),
  'lab/juizes': () => vAudit(),
  'lab/sobre': () => vSobre(),
  'jogos': () => extrasTab('dna'),
  'jogos/dna': () => extrasTab('dna'),
  'jogos/juiz': () => extrasTab('jg'),
  'jogos/matchmaker': () => vMatchmaker(),
  'jogos/sonhos': () => extrasTab('cd'),
  'event': (...a) => vEvent(...a),
  'fighter': (...a) => vFighter(...a),
};

/* Detalhe → item da sub-navegação que o representa. */
const SUB_ACTIVE = { event: 'central/eventos', fighter: 'lutadores' };

export function route() {
  // Ao Vivo (ESPN): o polling só roda com a tela #/central/ao-vivo aberta.
  // Ao trocar de rota ele para aqui; a própria vAoVivo() religa ao renderizar.
  stopLivePolling();
  let segs = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (!segs.length) { history.replaceState(null, '', '#/central'); segs = ['central']; }
  const canon = resolveLegacy(segs);
  if (canon && canon.join('/') !== segs.join('/')) {
    history.replaceState(null, '', '#/' + canon.join('/'));
    segs = canon;
  }
  document.documentElement.lang = S.pt ? 'pt-BR' : 'en';
  $('#lg').textContent = S.pt ? 'EN' : 'PT';
  const pillarKey = PILLAR_OF[segs[0]] || 'central';
  const pillar = PILLARS.find(p => p.key === pillarKey) || PILLARS[0];
  // Topo: os 4 pilares (no celular, barra inferior fixa — ver css/style.css).
  $('#nv').innerHTML = PILLARS.map(p => `<a href="#/${p.key}" data-p="${p.key}"${p.key === pillarKey ? ' class="on"' : ''}>${icoOf(p.icon)}<span>${p.label()}</span></a>`).join('');
  // Sub-navegação do pilar, com o item atual destacado (prefixo mais longo).
  const sub = document.querySelector('#sub');
  if (sub) {
    const joined = segs.join('/'), activePath = SUB_ACTIVE[segs[0]] || joined;
    let best = '';
    for (const [path] of pillar.items) if ((activePath === path || activePath.startsWith(path + '/')) && path.length > best.length) best = path;
    sub.innerHTML = pillar.items.map(([path, label]) => `<a href="#/${path}"${path === best ? ' class="on"' : ''}>${label()}</a>`).join('');
  }
  closeAll();
  $('#ft').textContent = (S.meta.updated ? T('Data updated ', 'Base atualizada em ') + new Date(S.meta.updated).toLocaleString(S.pt ? 'pt-BR' : 'en-US') + '. ' : '') + T('Source: ufcstats.com', 'Fonte: ufcstats.com');
  const run = () => {
    $('#m').onclick = null; $('#m').oninput = null; scrollTo(0, 0);
    let key = null, args = [];
    for (let n = segs.length; n >= 1; n--) {
      const k = segs.slice(0, n).join('/');
      if (VIEWS[k]) { key = k; args = segs.slice(n); break; }
    }
    ((key && VIEWS[key]) || vHome)(...args);
  };
  // View Transitions: o Chrome cancela a transição (e rejeita ready/finished
  // com AbortError "Transition was aborted because of invalid state.
  // Viewport size changed") quando o viewport muda de tamanho no meio dela
  // — no celular isso acontece sempre que a barra de endereço some/aparece,
  // o teclado abre ou o aparelho gira. Isso NÃO é erro do app, então as
  // rejeições de ready/finished são engolidas aqui. Um erro real de
  // renderização continua chegando via updateCallbackDone (não capturado
  // de propósito) e cai no handler global de "Erro de Promise:".
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
    const vt = document.startViewTransition(run);
    vt.ready.catch(() => {});
    vt.finished.catch(() => {});
  } else {
    run();
  }
}
