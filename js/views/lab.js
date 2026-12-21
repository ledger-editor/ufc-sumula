/* js/views/lab.js — Fase 2 (ES Modules). Tela Lab. */
import { $, M, NRM, S, T, YR, esc, fmt, mid, num } from '../state.js';
import { featOf, fetchJson, hasStats, sigLanded } from '../data.js';
import { ALT_RE, BLEND_WEIGHTS, BONUS_USD, CANONICAL_PARAMS, FN, NONSTD, STD, TECHK, bonusRows, cls, ctryName, evCountry, evLocs, fightHome, fmapAll, getE, lab, linealData, mins, pc, pre, scoreHtml, sg, slopeCal, techData, techName, topOf } from '../models.js';
import { jchip } from '../ui.js';
import { XEXP } from '../export.js';

/* ---------- Painéis do Lab: juízes, árbitros, academias e curva de idade ---------- */
export const TEAM_ALIAS = {att: 'american top team', 'american top team att': 'american top team', aka: 'american kickboxing academy', 'american kickboxing academy aka': 'american kickboxing academy', tam: 'team alpha male', 'alpha male': 'team alpha male', btt: 'brazilian top team', 'jackson wink': 'jackson wink mma', 'chute boxe': 'chute boxe academy'};

export const normTeam = t => { const x = String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); return TEAM_ALIAS[x] || x; };

export const zbn = (o, n, r) => n && r > 0 && r < 1 ? (o - n * r) / Math.sqrt(n * r * (1 - r)) : 0;

export const zt = z => `<span class="${Math.abs(z) > 3.3 ? 'dn' : 'mu'}">${z > 0 ? '+' : ''}${z.toFixed(1)}</span>`;

/* Shrinkage dos juízes: mesma fórmula do extras.py (K=40 cartões fantasmas
   na taxa da liga), mas recalculada aqui porque a orientação dos placares
   em detail não é consistente com a/b (a taxa de "dissidência" do
   judges.json, ~60%, é incompatível com a definição: só há dissidência em
   decisão dividida). A dissidência é identificada pela direção minoritária
   dos cartões na luta, sem presumir ordem a/b. Árbitros e academias usam
   diretamente os agregados do extras.py (judges.json/camps.json) quando
   carregados; sem eles, caem no cálculo local antigo. */
export const JUDGE_SHRINK_K = 40;
export const shrunkRate = (dis, n, league, K = JUDGE_SHRINK_K) => (dis + K * league) / (n + K);

export async function ensureLabExtras() {
  if (S.judgesX === undefined || S.campsX === undefined) {
    const [j, c] = await Promise.all([
      S.judgesX === undefined ? fetchJson('judges') : S.judgesX,
      S.campsX === undefined ? fetchJson('camps') : S.campsX
    ]);
    S.judgesX = j || null; S.campsX = c || null;
  }
  return {judges: S.judgesX, camps: S.campsX};
}

export function judgesPanel() {
  const D = S.dd, RE = /([^\d,.;:]+?)\s*(\d{2})\s*-\s*(\d{2})/g, J = new Map();
  let totCards = 0, totDis = 0, lsp = 0, lspd = 0;
  for (const f of S.fg) {
    if (!/decision/i.test(f.method || '') || (f.res !== 'a' && f.res !== 'b') || !f.detail) continue;
    const split = /split/i.test(f.method), d = D && D.fights ? D.fights[f.id] : null, cards = []; RE.lastIndex = 0; let m;
    while ((m = RE.exec(f.detail))) { const n = m[1].replace(/^[\s.,;:]+|[\s.,;:]+$/g, ''), x = +m[2], y = +m[3]; if (n && x >= 20 && x <= 50 && y >= 20 && y <= 50 && Math.abs(x - y) <= 5) cards.push([n, x, y]); }
    if (cards.length < 2) continue;
    /* Direção majoritária dos cartões = lado do vencedor oficial. Cartão na
       direção oposta é dissidência (só existe em dividida); cartão empatado
       (majoritária) não é dissidência nem apoio. */
    const dir = Math.sign(cards.reduce((s2, [, x, y]) => s2 + Math.sign(y - x), 0));
    for (const [n, x, y] of cards) {
      const sd = Math.sign(y - x), dissent = dir !== 0 && sd === -dir, sided = dir !== 0 && sd === dir;
      let j = J.get(n); if (!j) J.set(n, j = {n: 0, dis: 0, sp: 0, spd: 0, r3: 0, r3f: 0, mc: 0, ma: 0});
      j.n++; totCards++; if (dissent) { j.dis++; totDis++; }
      if (split) { j.sp++; lsp++; if (dissent) { j.spd++; lspd++; } }
      if (d) {
        if (sd !== 0) { j.mc++; if (sided === (d[0] >= .5)) j.ma++; }
        if (d[1] === 3) { j.r3++; if (sided) j.r3f++; }
      }
    }
  }
  const league = totCards ? totDis / totCards : 0, r0 = lsp ? lspd / lsp : 1 / 3;
  const all = [...J].filter(([, j]) => j.n >= 25)
    .map(([n, j]) => [n, {...j, rs: shrunkRate(j.dis, j.n, league)}])
    .sort((a, b) => b[1].rs - a[1].rs), rows = all.slice(0, 25);
  XEXP.reg('lab:judges', () => ({kind: 'table', title: T('Judge audit: robbery & dissent index', 'Auditoria de juízes: índice de roubo e dissidência'), file: 'auditoria-juizes', sub: T(`Dissent = minority card in a split decision, shrunk toward the league rate ${pc(league)} with K=${JUDGE_SHRINK_K}`, `Dissidência = cartão minoritário em decisão dividida, encolhida para a taxa da liga ${pc(league)} com K=${JUDGE_SHRINK_K}`),
    cols: [T('Judge', 'Juiz'), T('Decision cards', 'Cartões de decisão'), T('Dissents', 'Dissidências'), T('Dissent (shrunk)', 'Dissidência (ajustada)'), T('Split decisions', 'Decisões divididas'), T('Dissents in splits', 'Dissidências em divididas'), 'z', T('Possible robberies judged', 'Possíveis roubos julgados'), T('Sided with official winner', 'A favor do vencedor oficial'), T('Agrees with model', 'Concorda com o modelo')],
    rows: all.map(([n, j]) => [n, j.n, j.dis, pc(j.rs), j.sp, j.spd, j.sp >= 10 ? zbn(j.spd, j.sp, r0).toFixed(1) : '—', j.r3, j.r3f, j.mc ? pc(j.ma / j.mc) : '—'])}));
  return `<h2>${T('Judge audit: robbery & dissent index', 'Auditoria de juízes: índice de roubo e dissidência')}<span class="xbar" data-xk="lab:judges"></span></h2><div class="card" style="padding:.6rem 1.1rem;overflow-x:auto">
  ${rows.length ? `<div class="tb hd" style="min-width:36rem;grid-template-columns:1.5fr .6fr 1.2fr 1.2fr 1.2fr 1fr"><span>${T('Judge', 'Juiz')}</span><span>${T('Cards', 'Cartões')}</span><span>${T('Dissent (shrunk)', 'Dissidência (ajustada)')}</span><span>${T('Dissent in split decisions', 'Dissidência em divididas')}</span><span>${T('Sided with official winner in possible robberies', 'A favor do vencedor oficial em possíveis roubos')}</span><span>${T('Agrees with model', 'Concorda com o modelo')}</span></div>
  ${rows.map(([n, j]) => `<div class="tb" style="min-width:36rem;grid-template-columns:1.5fr .6fr 1.2fr 1.2fr 1.2fr 1fr"><span>${esc(n)}</span><span>${j.n}</span><span>${pc(j.rs)} <span class="mu sm">(${j.dis}/${j.n})</span></span><span>${j.sp ? `${j.spd}/${j.sp} (${pc(j.spd / j.sp)}) ${j.sp >= 10 ? zt(zbn(j.spd, j.sp, r0)) : ''}` : '—'}</span><span>${j.r3 ? `${j.r3f}/${j.r3}` : '—'}</span><span>${j.mc ? pc(j.ma / j.mc) : '—'}</span></div>`).join('')}` : `<p class="mu">${T('No judge with 25+ decision cards parsed yet.', 'Nenhum juiz com 25+ cartões de decisão lidos ainda.')}</p>`}
  <p class="mu sm">${T(`Dissent only exists in a split decision (the minority card); the league rate over all decision cards is ${pc(league)}, and each judge is shrunk toward it with K=${JUDGE_SHRINK_K} phantom cards (same shrinkage as extras.py), so small samples do not top the list. In splits the league rate is ${pc(r0)} by construction; z compares each judge with it. “Possible robbery” = the stats model gave the official winner under 15%. Patterns are hypotheses, not accusations.`, `Dissidência só existe em decisão dividida (o cartão minoritário); a taxa da liga sobre todos os cartões de decisão é ${pc(league)}, e cada juiz é encolhido para ela com K=${JUDGE_SHRINK_K} cartões fantasmas (mesmo encolhimento do extras.py), para amostra pequena não liderar a lista. Nas divididas a taxa da liga é ${pc(r0)} por construção; o z compara cada juiz com ela. “Possível roubo” = o modelo de estatísticas deu ao vencedor oficial menos de 15%. Os padrões são hipóteses, não acusações.`)}${S.dd ? '' : ' ' + T('(decisions.json missing: the last two columns stay empty)', '(decisions.json ausente: as duas últimas colunas ficam vazias)')}</p></div>`;
}

export function refsPanel() {
  const X = S.judgesX;
  if (X && X.refs && Object.keys(X.refs).length) {
    const L = X.league || {};
    const all = Object.entries(X.refs).filter(([, r]) => r.n >= 30)
      .sort((a, b) => Math.abs(b[1].finz ?? 0) - Math.abs(a[1].finz ?? 0)), rows = all.slice(0, 25);
    const zc = z => z == null ? '<span class="mu">—</span>' : `<span class="${Math.abs(z) > 3.3 ? 'dn' : 'mu'}">${z > 0 ? '+' : ''}${z.toFixed(1)}</span>`;
    XEXP.reg('lab:refs', () => ({kind: 'table', title: T('Central referee profile', 'Perfil dos árbitros centrais'), file: 'perfil-arbitros', sub: T('Finish rate vs model expectation (extras.py): fighters, rating gap, title and era accounted for', 'Taxa de finalização vs esperado do modelo (extras.py): lutadores, diferença de nota, cinturão e era descontados'),
      cols: [T('Referee', 'Árbitro'), T('Fights', 'Lutas'), T('Finish (real)', 'Finaliz. (real)'), T('Finish (expected)', 'Finaliz. (esperado)'), 'z fin', 'z KO', 'z SUB', T('Stoppage timing z', 'z hora da parada'), T('TKO stoppages', 'Paradas TKO')],
      rows: all.map(([n, r]) => [n, r.n, pc(r.fin), pc(r.fine), r.finz?.toFixed(1) ?? '—', r.koz?.toFixed(1) ?? '—', r.subz?.toFixed(1) ?? '—', r.sz?.toFixed(1) ?? '—', r.sn])}));
    if (S.refSel) setTimeout(() => { const el = document.querySelector('.ref-sel'); if (el && el.scrollIntoView) el.scrollIntoView({block: 'center'}); }, 120);
    return `<h2>${T('Central referee profile', 'Perfil dos árbitros centrais')}<span class="xbar" data-xk="lab:refs"></span></h2><div class="card" style="padding:.6rem 1.1rem;overflow-x:auto">
    <div class="tb hd" style="min-width:38rem;grid-template-columns:1.5fr .6fr 1.4fr .7fr .7fr 1.3fr"><span>${T('Referee', 'Árbitro')}</span><span>${T('Fights', 'Lutas')}</span><span>${T('Finish: real / expected', 'Finaliz.: real / esperado')}</span><span>z KO</span><span>z SUB</span><span>${T('Stoppage timing', 'Hora da parada')}</span></div>
    ${rows.map(([n, r]) => `<div class="tb${S.refSel === n ? ' ref-sel' : ''}" style="min-width:38rem;grid-template-columns:1.5fr .6fr 1.4fr .7fr .7fr 1.3fr${S.refSel === n ? ';outline:1px solid var(--gd)' : ''}"><span>${esc(n)}</span><span>${r.n}</span><span>${pc(r.fin)} / ${pc(r.fine)} ${zc(r.finz)}</span><span>${zc(r.koz)}</span><span>${zc(r.subz)}</span><span>${r.sz == null ? '<span class="mu">—</span>' : `${r.sz < -3.3 ? T('early', 'precoce') : r.sz > 3.3 ? T('late', 'tardia') : ''} ${zc(r.sz)} <span class="mu sm">(${r.sn})</span>`}</span></div>`).join('')}
    <p class="mu sm">${T(`Expected values come from the extras.py model (each fight’s finishing tendency, rating gap, title, era), so a referee is not blamed for refereeing finishers; league finish rate ${L.fin != null ? pc(L.fin) : '—'}. Only |z| above 3.3 is flagged: with dozens of referees, values near 2 appear by chance. Stoppage timing compares strikes absorbed before a TKO stoppage with other stoppages in the same round — a proxy, since fighter style also matters.`, `Os valores esperados vêm do modelo do extras.py (tendência a finalizar de cada luta, diferença de nota, cinturão, era), então um árbitro não é culpado por apitar finalizadores; taxa de finalização da liga ${L.fin != null ? pc(L.fin) : '—'}. Só |z| acima de 3,3 é sinalizado: com dezenas de árbitros, valores perto de 2 aparecem por acaso. A hora da parada compara golpes absorvidos antes de uma parada por TKO com outras paradas no mesmo round — uma aproximação, pois o estilo dos lutadores também pesa.`)}</p></div>`;
  }
  const R = new Map(); let ab = 0, abn = 0;
  for (const f of S.fg) {
    if (!f.ref || f.res === 'nc') continue;
    const k = cls(f.method); let r = R.get(f.ref); if (!r) R.set(f.ref, r = {n: 0, KO: 0, SUB: 0, DEC: 0, OTH: 0, ab: 0, abn: 0});
    r.n++; r[k]++;
    if (k === 'KO' && (f.res === 'a' || f.res === 'b') && hasStats(f)) { const v = sigLanded(f, f.res); r.ab += v; r.abn++; ab += v; abn++; }
  }
  const lg = abn ? ab / abn : 0, all = [...R].filter(([, r]) => r.n >= 40).sort((a, b) => b[1].n - a[1].n), rows = all.slice(0, 25);
  XEXP.reg('lab:refs', () => ({kind: 'table', title: T('Central referee profile', 'Perfil dos árbitros centrais'), file: 'perfil-arbitros', sub: T(`League average: ${lg.toFixed(0)} significant strikes before a KO/TKO stoppage (local fallback: judges.json not loaded)`, `Média da liga: ${lg.toFixed(0)} golpes significativos antes da parada por KO/TKO (fallback local: judges.json não carregado)`),
    cols: [T('Referee', 'Árbitro'), T('Fights', 'Lutas'), 'KO/TKO', 'SUB', 'DEC', T('Strikes absorbed (mean)', 'Golpes absorvidos (média)'), T('KO/TKO fights with stats', 'KO/TKO com estatística')],
    rows: all.map(([n, r]) => [n, r.n, pc(r.KO / r.n), pc(r.SUB / r.n), pc(r.DEC / r.n), r.abn ? (r.ab / r.abn).toFixed(1) : '—', r.abn])}));
  if (S.refSel) setTimeout(() => { const el = document.querySelector('.ref-sel'); if (el && el.scrollIntoView) el.scrollIntoView({block: 'center'}); }, 120);
  return `<h2>${T('Central referee profile', 'Perfil dos árbitros centrais')}<span class="xbar" data-xk="lab:refs"></span></h2><div class="card" style="padding:.6rem 1.1rem;overflow-x:auto">
  ${rows.length ? `<div class="tb hd" style="min-width:36rem;grid-template-columns:1.5fr .6fr .7fr .7fr .7fr 1.5fr"><span>${T('Referee', 'Árbitro')}</span><span>${T('Fights', 'Lutas')}</span><span>KO/TKO</span><span>SUB</span><span>DEC</span><span>${T('Strikes absorbed before a KO/TKO stoppage', 'Golpes absorvidos antes da parada por KO/TKO')}</span></div>
  ${rows.map(([n, r]) => `<div class="tb${S.refSel === n ? ' ref-sel' : ''}" style="min-width:36rem;grid-template-columns:1.5fr .6fr .7fr .7fr .7fr 1.5fr${S.refSel === n ? ';outline:1px solid var(--gd)' : ''}"><span>${esc(n)}</span><span>${r.n}</span><span>${pc(r.KO / r.n)}</span><span>${pc(r.SUB / r.n)}</span><span>${pc(r.DEC / r.n)}</span><span>${r.abn >= 5 ? `${(r.ab / r.abn).toFixed(0)} <span class="mu sm">(${r.ab / r.abn - lg >= 0 ? '+' : ''}${(r.ab / r.abn - lg).toFixed(0)} ${T('vs league', 'vs liga')}, n=${r.abn})</span>` : '—'}</span></div>`).join('')}` : `<p class="mu">${T('No referee with 40+ fights on record yet.', 'Nenhum árbitro com 40+ lutas registradas ainda.')}</p>`}
  <p class="mu sm">${T(`League average: ${lg.toFixed(0)} significant strikes landed by the winner before the stoppage. Low = stops early, high = lets it run. Fighter style also matters, so this is a clue, not a verdict. (Local fallback: the model-adjusted extras.py version loads with judges.json.)`, `Média da liga: ${lg.toFixed(0)} golpes significativos acertados pelo vencedor antes da parada. Baixo = para cedo, alto = deixa rolar. O estilo dos lutadores também pesa, então é uma pista, não um veredito. (Fallback local: a versão ajustada pelo modelo do extras.py carrega com o judges.json.)`)}</p></div>`;
}

export function campsPanel() {
  const C = S.campsX;
  if (C && C.teams && Object.keys(C.teams).length) {
    const all = Object.values(C.teams).filter(t => t.nf >= 4 && t.elo != null).sort((a, b) => b.elo - a.elo), rows = all.slice(0, 30);
    const nm_ = id => (S.F.get(id) || {}).name || id;
    XEXP.reg('lab:camps', () => ({kind: 'table', title: T('Gym ranking (camps)', 'Ranking de academias (camps)'), file: 'ranking-academias', sub: T('Mean Elo of active fighters · first-3-fights and career wins vs expectation (extras.py) · current gym applied to the whole career (retrospective)', 'Elo médio dos ativos · vitórias nas 3 primeiras lutas e na carreira vs esperado (extras.py) · academia atual aplicada à carreira inteira (retrospectivo)'),
      cols: [T('Gym', 'Academia'), T('Fighters', 'Lutadores'), T('Active', 'Ativos'), T('Mean Elo (active)', 'Elo médio (ativos)'), T('First 3 vs expected (pp)', '3 primeiras vs esperado (pp)'), '±', 'n', T('Career vs expected (pp)', 'Carreira vs esperado (pp)'), '±', T('Title wins', 'Vitórias de cinturão'), T('Champions', 'Campeões')],
      rows: all.map(t => [t.name, t.nf, t.act, t.elo == null ? '—' : Math.round(t.elo), t.dw ?? '—', t.ds ?? '—', t.dn, t.aw ?? '—', t.as ?? '—', t.tw, t.ch])}));
    return `<h2>${T('Gym ranking (camps)', 'Ranking de academias (camps)')}<span class="xbar" data-xk="lab:camps"></span></h2><div class="card" style="padding:.6rem 1.1rem;overflow-x:auto">
    ${rows.length ? `<div class="tb hd" style="min-width:40rem;grid-template-columns:1.8fr .7fr .9fr 1.3fr 1.3fr .8fr"><span>${T('Gym', 'Academia')}</span><span>${T('Fighters', 'Lutadores')}</span><span>${T('Mean Elo (active)', 'Elo médio (ativos)')}</span><span>${T('First 3 fights vs expected', '3 primeiras lutas vs esperado')}</span><span>${T('Career vs expected', 'Carreira vs esperado')}</span><span>${T('Title wins', 'Vit. de cinturão')}</span></div>
    ${rows.map(t => { const cell = (v, ci, n) => v == null ? '—' : `<span class="${ci != null && Math.abs(v) > ci ? (v > 0 ? 'up' : 'dn') : 'mu'}">${v > 0 ? '+' : ''}${v.toFixed(1)} pp</span> <span class="mu sm">±${ci?.toFixed(1) ?? '—'}${n ? ` (${n})` : ''}</span>`;
      return `<div class="tb" style="min-width:40rem;grid-template-columns:1.8fr .7fr .9fr 1.3fr 1.3fr .8fr"><span>${esc(t.name)}<br><span class="mu sm">${(t.top || []).map(i => esc(nm_(i))).join(', ')}</span></span><span>${t.act}/${t.nf}</span><span>${Math.round(t.elo)}</span><span>${cell(t.dw, t.ds, t.dn)}</span><span>${cell(t.aw, t.as, 0)}</span><span>${t.tw}</span></div>`; }).join('')}` : `<p class="mu">${T('No gym with 4+ rated fighters yet (the gym comes from ESPN).', 'Nenhuma academia com 4+ lutadores avaliados ainda (a academia vem da ESPN).')}</p>`}
    <p class="mu sm">${T(`Coverage: ${C.coverage?.[0] ?? '—'} of ${C.coverage?.[1] ?? '—'} fighters have a gym on record (ESPN; aggregates from extras.py). Retrospective leakage warning: the gym is the CURRENT one, applied to the whole career — a fighter who changed camps credits every past fight to today's gym, so this describes association, not a causal camp effect at the time. “First 3 vs expected” is the cleaner signal (the rating had not learned the fighter yet); in later fights the gap tends to vanish. Small gyms are noisy: read the ± and the n.`, `Cobertura: ${C.coverage?.[0] ?? '—'} de ${C.coverage?.[1] ?? '—'} lutadores têm academia registrada (ESPN; agregados do extras.py). Aviso de vazamento retrospectivo: a academia é a ATUAL, aplicada à carreira inteira — quem trocou de academia credita todas as lutas passadas à academia de hoje, então isto descreve associação, não efeito causal da academia na época. “3 primeiras vs esperado” é o sinal mais limpo (a nota ainda não tinha aprendido o lutador); nas lutas seguintes a diferença tende a sumir. Academias pequenas são ruidosas: leia o ± e o n.`)}</p></div>`;
  }
  const E = getE('ALL'), cut = new Date(Date.now() - 3 * YR).toISOString().slice(0, 10), g = new Map(), tm = id => { const p = S.F.get(id); return p && p.team ? normTeam(p.team) : null; };
  for (const p of S.F.values()) {
    const t = p.team ? normTeam(p.team) : null, r = E.RM.get(p.id); if (!t || !r) continue;
    let x = g.get(t); if (!x) g.set(t, x = {n: 0, act: 0, sum: 0, tw: 0, names: new Map(), fn: 0, res: 0, v: 0});
    x.n++; if (r.last >= cut) { x.act++; x.sum += r.cur; } x.tw += (r.cq || 0) + (r.df || 0); x.names.set(String(p.team).trim(), (x.names.get(String(p.team).trim()) || 0) + 1);
  }
  const c = slopeCal();
  for (const r of pre().rows) {
    if (r.nx < 3 || r.ny < 3) continue;
    const p = sg(c * r.x[0]);
    for (const [id, y, pe] of [[r.ix, r.y, p], [r.iy, 1 - r.y, 1 - p]]) { const t = tm(id), x = t && g.get(t); if (x) { x.fn++; x.res += y - pe; x.v += pe * (1 - pe); } }
  }
  const all = [...g.values()].filter(x => x.n >= 4).sort((a, b) => (b.act ? b.sum / b.act : 0) - (a.act ? a.sum / a.act : 0)), rows = all.slice(0, 30), tot = [...S.F.values()].filter(p => p.team).length;
  XEXP.reg('lab:camps', () => ({kind: 'table', title: T('Gym ranking (camps)', 'Ranking de academias (camps)'), file: 'ranking-academias', sub: T('Mean current WHR of active fighters · wins vs pre-fight Elo expectation (local fallback: camps.json not loaded) · current gym applied to the whole career (retrospective)', 'Nota WHR média dos ativos · vitórias vs expectativa do Elo pré-luta (fallback local: camps.json não carregado) · academia atual aplicada à carreira inteira (retrospectivo)'),
    cols: [T('Gym', 'Academia'), T('Rated fighters', 'Lutadores avaliados'), T('Active', 'Ativos'), T('Mean WHR (active)', 'WHR médio (ativos)'), T('Wins vs expected (pp)', 'Vitórias vs esperado (pp)'), '±', T('Title wins', 'Vitórias de cinturão')],
    rows: all.map(x => [[...x.names].sort((a, b) => b[1] - a[1])[0][0], x.n, x.act, x.act ? Math.round(x.sum / x.act) : '—', x.fn ? (100 * x.res / x.fn).toFixed(1) : '—', x.fn ? (196 * Math.sqrt(x.v) / x.fn).toFixed(1) : '—', x.tw])}));
  return `<h2>${T('Gym ranking (camps)', 'Ranking de academias (camps)')}<span class="xbar" data-xk="lab:camps"></span></h2><div class="card" style="padding:.6rem 1.1rem;overflow-x:auto">
  ${rows.length ? `<div class="tb hd" style="min-width:38rem;grid-template-columns:1.8fr .7fr .9fr 1.3fr .8fr"><span>${T('Gym', 'Academia')}</span><span>${T('Fighters', 'Lutadores')}</span><span>${T('Mean WHR (active)', 'WHR médio (ativos)')}</span><span>${T('Wins vs expected', 'Vitórias vs esperado')}</span><span>${T('Title wins', 'Vit. de cinturão')}</span></div>
  ${rows.map(x => { const nm0 = [...x.names].sort((a, b) => b[1] - a[1])[0][0], d = x.fn ? 100 * x.res / x.fn : 0, ci = x.fn ? 196 * Math.sqrt(x.v) / x.fn : 0; return `<div class="tb" style="min-width:38rem;grid-template-columns:1.8fr .7fr .9fr 1.3fr .8fr"><span>${esc(nm0)}</span><span>${x.act}/${x.n}</span><span>${x.act ? Math.round(x.sum / x.act) : '—'}</span><span class="${Math.abs(d) > ci ? (d > 0 ? 'up' : 'dn') : 'mu'}">${d > 0 ? '+' : ''}${d.toFixed(1)} pp <span class="mu sm">±${ci.toFixed(1)}</span></span><span>${x.tw}</span></div>`; }).join('')}` : `<p class="mu">${T('No gym with 4+ rated fighters yet (the gym comes from ESPN).', 'Nenhuma academia com 4+ lutadores avaliados ainda (a academia vem da ESPN).')}</p>`}
  <p class="mu sm">${T(`${tot} fighters have a gym on record. Retrospective leakage warning: the gym is the CURRENT one, applied to the whole career. “Wins vs expected” uses the pre-fight Elo (past only), so a gym’s fighters are mostly already rated at their level: values near zero are normal. “Active” = fought in the last 3 years. (Local fallback: the extras.py version loads with camps.json.)`, `${tot} lutadores têm academia registrada. Aviso de vazamento retrospectivo: a academia é a ATUAL, aplicada à carreira inteira. “Vitórias vs esperado” usa o Elo pré-luta (só o passado), então os lutadores de uma academia já estão, em geral, avaliados no seu nível: valores perto de zero são normais. “Ativo” = lutou nos últimos 3 anos. (Fallback local: a versão do extras.py carrega com o camps.json.)`)}</p></div>`;
}

export const AGE_BINS = ['&lt;26', '26–29', '30–32', '33–34', '35+'], binOf = a => a < 26 ? 0 : a < 30 ? 1 : a < 33 ? 2 : a < 35 ? 3 : 4;

export const divGrp = d => /welter/i.test(d) ? 'WW' : /middle|light heavy|heavy/i.test(d) ? 'HV' : 'LT';

export function ageInner() {
  const sel = S.ageDiv || 'ALL', P = pre(), c = slopeCal(), by = new Map(S.fg.map(f => [f.id, f])), B = AGE_BINS.map(() => ({n: 0, w: 0, e: 0, v: 0, ko: 0}));
  for (const r of P.rows) {
    if (r.nx < 3 || r.ny < 3) continue;
    const f = by.get(r.fid); if (!f) continue;
    if (sel !== 'ALL') { if (sel === 'LT' || sel === 'WW' || sel === 'HV') { if (NONSTD.has(f.div) || divGrp(f.div) !== sel) continue; } else if (f.div !== sel) continue; }
    const p = sg(c * r.x[0]), koL = cls(f.method) === 'KO', ft = Date.parse(f.date);
    for (const [id, y, pe] of [[r.ix, r.y, p], [r.iy, 1 - r.y, 1 - p]]) {
      const t = Date.parse((S.F.get(id) || {}).DOB); if (!t || !ft) continue;
      const a = (ft - t) / YR; if (a < 17 || a > 50) continue;
      const b = B[binOf(a)]; b.n++; b.w += y; b.e += pe; b.v += pe * (1 - pe); if (y === 0 && koL) b.ko++;
    }
  }
  S._ageB = B;
  return `<div class="tb hd" style="grid-template-columns:.8fr .7fr 1.6fr 1.2fr"><span>${T('Age', 'Idade')}</span><span>${T('Fights', 'Lutas')}</span><span>${T('Wins vs expected', 'Vitórias vs esperado')}</span><span>${T('KO/TKO losses', 'Derrotas por KO/TKO')}</span></div>` +
    B.map((b, i) => { const d = b.n ? 100 * (b.w - b.e) / b.n : 0, ci = b.n ? 196 * Math.sqrt(b.v) / b.n : 0; return `<div class="tb" style="grid-template-columns:.8fr .7fr 1.6fr 1.2fr"><span><b>${AGE_BINS[i]}</b></span><span>${b.n}</span><span>${b.n >= 30 ? `<span class="${Math.abs(d) > ci ? (d > 0 ? 'up' : 'dn') : 'mu'}">${d > 0 ? '+' : ''}${d.toFixed(1)} pp</span> <span class="mu sm">±${ci.toFixed(1)} (${pc(b.w / b.n)} vs ${pc(b.e / b.n)})</span>` : '—'}</span><span>${b.n >= 30 ? pc(b.ko / b.n) : '—'}</span></div>`; }).join('');
}

export function ageSel(v) { S.ageDiv = v; const el = document.getElementById('agep'); if (el) el.innerHTML = ageInner(); }

export function agePanel() {
  const divs = [...new Set(S.fg.map(f => f.div))].filter(d => d && !NONSTD.has(d)).sort(), sel = S.ageDiv || 'ALL';
  return `<h2>${T('Age curve: the 35-year-old curse', 'Curva de idade: a maldição dos 35')}<span class="xbar" data-xk="lab:age"></span></h2><div class="card" style="padding:.8rem 1.1rem"><div class="ctl"><label>${T('Division', 'Divisão')}<select onchange="ageSel(this.value)"><option value="ALL"${sel === 'ALL' ? ' selected' : ''}>${T('All divisions', 'Todas as divisões')}</option><option value="LT"${sel === 'LT' ? ' selected' : ''}>${T('Lightweight and below', 'Peso Leve e abaixo')}</option><option value="WW"${sel === 'WW' ? ' selected' : ''}>${T('Welterweight', 'Peso Meio-Médio')}</option><option value="HV"${sel === 'HV' ? ' selected' : ''}>${T('Middleweight and above', 'Peso Médio e acima')}</option>${divs.map(d => `<option${sel === d ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label></div>
  <div id="agep">${ageInner()}</div><p class="mu sm">${T('Win rate minus what the pre-fight Elo expected, by age on fight night (fighters with a known birth date). Older fighters who stay in the UFC are a selected group, so a mild curve can hide a steeper decline among those who left.', 'Taxa de vitória menos o que o Elo pré-luta esperava, pela idade no dia da luta (lutadores com data de nascimento conhecida). Lutadores mais velhos que continuam no UFC são um grupo selecionado, então uma curva suave pode esconder um declínio maior entre os que saíram.')}</p></div>`;
}

/* ---------- Ranking oficial do UFC, Bônus da Noite, fator casa e altitude ---------- */
export const divKey = t => NRM(t).replace(/['’]/g, '').replace(/\bwomens\b/g, 'women').replace(/\b(ufc|interim|title|bout|championship|mens)\b/g, '').replace(/\s+/g, ' ').trim();

export function bonusPanel() {
  const all = bonusRows(), rows = all.slice(0, 25), nm_ = id => (S.F.get(id) || {}).name || id;
  XEXP.reg('lab:bonus', () => ({kind: 'table', title: T('Bonus hunters ($100k Era)', 'Caçadores de Bônus (Era $100k)'), file: 'cacadores-de-bonus', sub: T('FOTN/POTN: $50k through 2025, $100k from 2026 + $25k Finish Bonus · min. 5 UFC fights', 'FOTN/POTN: $50k até 2025, $100k desde 2026 + $25k por Finish · mín. 5 lutas no UFC'),
    cols: [T('Fighter', 'Lutador'), T('UFC fights', 'Lutas no UFC'), T('Main bonuses', 'Bônus principais'), 'FOTN', 'POTN/KO/SUB', T('Fights with a bonus', 'Lutas com bônus'), T('% fights with a bonus', '% de lutas com bônus'), T('Estimated prize ($k)', 'Prêmio estimado ($k)')],
    rows: all.map(r => [nm_(r.id), r.n, r.t, r.fotn, r.potn, r.nb, pc(r.rate), r.usd])}));
  return `<h2>${T('Bonus hunters ($100k Era)', 'Caçadores de Bônus (Era $100k)')}<span class="xbar" data-xk="lab:bonus"></span></h2><div class="card" style="padding:.6rem 1.1rem;overflow-x:auto">
  ${rows.length ? `<div class="tb hd" style="min-width:36rem;grid-template-columns:1.7fr .6fr .7fr .6fr .9fr .9fr .9fr"><span>${T('Fighter', 'Lutador')}</span><span>${T('Fights', 'Lutas')}</span><span>${T('Bonuses', 'Bônus')}</span><span>FOTN</span><span>POTN/KO/SUB</span><span>${T('% with bonus', '% com bônus')}</span><span>${T('Prize', 'Prêmio')}</span></div>
  ${rows.map(r => `<div class="tb" style="min-width:36rem;grid-template-columns:1.7fr .6fr .7fr .6fr .9fr .9fr .9fr"><span><a href="#/fighter/${r.id}">${esc(nm_(r.id))}</a></span><span>${r.n}</span><b>${r.t}</b><span>${r.fotn}</span><span>${r.potn}</span><span>${pc(r.rate)}</span><span>~$${r.usd.toLocaleString('en-US')}k</span></div>`).join('')}` : `<p class="mu">${T('No fight with bonus data yet.', 'Ainda não há lutas com dados de bônus.')}</p>`}
  <p class="mu sm">${T('Fight of the Night counts for both fighters; Performance, KO and Submission of the Night for the winner. Estimated at $50k through 2025 and $100k from 2026 onward (+ $25k Finish Bonus for non-POTN/FOTN finishes since 2026). Minimum 5 UFC fights.', 'Fight of the Night vale para os dois lutadores; Performance, KO e Submission of the Night para o vencedor. Estimado em $50k até 2025 e $100k a partir de 2026 (+ $25k de Finish Bonus por nocaute/finalização fora dos prêmios principais desde 2026). Mínimo de 5 lutas no UFC.')}</p></div>`;
}

/* UFC Apex (Fight Night / ESPN / ABC / Vegas em Las Vegas desde mai/2020, sem os PPVs numerados) x arenas com público */
export function apexStats() {
  const evs = new Map(S.ev.map(e => [e.id, e])), isApex = e => !!e && /las vegas/i.test(e.location || '') && (e.date || '') >= '2020-05-01' && /fight night|on espn|on abc|ufc vegas/i.test(e.name || '') && !/^ufc\s*\d+/i.test(e.name || '');
  const isCrowd = e => !!e && !isApex(e) && (e.date || '') >= '2018-01-01' && !((e.date || '') >= '2020-03-01' && (e.date || '') <= '2021-06-30');
  const mk = () => ({n: 0, ko: 0, dec: 0, spl: 0, pace: []}), G = {ap: mk(), cr: mk()};
  for (const f of S.fg) {
    if (f.res === 'nc') continue; const e = evs.get(f.ev), g = isApex(e) ? G.ap : isCrowd(e) ? G.cr : null; if (!g) continue;
    g.n++; if (cls(f.method) === 'KO') g.ko++; if (/decision/i.test(f.method || '')) { g.dec++; if (/split|majority/i.test(f.method || '')) g.spl++; }
    const m = mins(f); if (hasStats(f) && m > 0) g.pace.push((sigLanded(f, 'a') + sigLanded(f, 'b')) / m);
  }
  const a = G.ap, c = G.cr, tp = (x1, n1, x2, n2) => { const p1 = x1 / (n1 || 1), p2 = x2 / (n2 || 1), pp = (x1 + x2) / ((n1 + n2) || 1), se = Math.sqrt(pp * (1 - pp) * (1 / (n1 || 1) + 1 / (n2 || 1))); return se ? (p1 - p2) / se : 0; };
  const mean = v => v.reduce((x, y) => x + y, 0) / (v.length || 1), vr = v => { const m = mean(v); return v.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(v.length - 1, 1); };
  const zK = tp(a.ko, a.n, c.ko, c.n), zS = tp(a.spl, a.dec, c.spl, c.dec), pa = mean(a.pace), pc_ = mean(c.pace), zP = a.pace.length > 2 && c.pace.length > 2 ? (pa - pc_) / Math.sqrt(vr(a.pace) / a.pace.length + vr(c.pace) / c.pace.length || 1) : 0;
  const zc = z => `<span class="${Math.abs(z) > 1.96 ? (z > 0 ? 'up' : 'dn') : 'mu'}">${z >= 0 ? '+' : ''}${z.toFixed(1)}</span>`, ok = a.n >= 20 && c.n >= 20;
  const rows = ok ? [[T('UFC Apex', 'UFC Apex'), T('KO/TKO rate', 'Taxa de KO/TKO'), a.n, pc(a.ko / a.n), pc(c.ko / c.n), (100 * (a.ko / a.n - c.ko / c.n)).toFixed(1), '', zK.toFixed(1)],
    [T('UFC Apex', 'UFC Apex'), T('Strikes per minute', 'Golpes por minuto'), a.pace.length, pa.toFixed(2), pc_.toFixed(2), (pa - pc_).toFixed(2), '', zP.toFixed(1)],
    [T('UFC Apex', 'UFC Apex'), T('Split decisions (% of decisions)', 'Decisões divididas (% das decisões)'), a.dec, a.dec ? pc(a.spl / a.dec) : '—', c.dec ? pc(c.spl / c.dec) : '—', (100 * (a.spl / (a.dec || 1) - c.spl / (c.dec || 1))).toFixed(1), '', zS.toFixed(1)]] : [];
  const html = `<p class="mu sm" style="margin:.8rem 0 .2rem"><b>${T('UFC Apex vs arenas with a crowd', 'UFC Apex vs. arenas com público')}</b></p>` + (ok ? `<div class="sr" style="grid-template-columns:2fr 1fr 1fr"><span>${T('KO/TKO rate', 'Taxa de KO/TKO')}</span><b>${pc(a.ko / a.n)} <span class="mu sm">(Apex, n=${a.n})</span></b><span>${pc(c.ko / c.n)} <span class="mu sm">(${T('arenas', 'arenas')}, n=${c.n})</span> ${zc(zK)}</span></div>
    <div class="sr" style="grid-template-columns:2fr 1fr 1fr"><span>${T('Strikes per minute (both fighters)', 'Golpes por minuto (os dois lutadores)')}</span><b>${pa.toFixed(2)} <span class="mu sm">(n=${a.pace.length})</span></b><span>${pc_.toFixed(2)} <span class="mu sm">(n=${c.pace.length})</span> ${zc(zP)}</span></div>
    <div class="sr" style="grid-template-columns:2fr 1fr 1fr"><span>${T('Split decisions, % of decisions', 'Decisões divididas, % das decisões')}</span><b>${a.dec ? pc(a.spl / a.dec) : '—'} <span class="mu sm">(n=${a.dec})</span></b><span>${c.dec ? pc(c.spl / c.dec) : '—'} <span class="mu sm">(n=${c.dec})</span> ${zc(zS)}</span></div>
    <p class="mu sm">${T('Apex = Las Vegas events since May 2020 named Fight Night / UFC on ESPN / UFC on ABC / UFC Vegas (numbered PPVs excluded): a rule on the event name and place, not a record of the venue. Arenas with a crowd = every other event since 2018, leaving out March 2020 to June 2021.', 'Apex = eventos em Las Vegas desde maio de 2020 chamados Fight Night / UFC on ESPN / UFC on ABC / UFC Vegas (PPVs numerados excluídos): é uma regra sobre o nome e o local do evento, não um registro do ginásio. Arenas com público = todos os outros eventos desde 2018, sem março de 2020 a junho de 2021.')}</p>` : `<p class="mu sm">${T('Fewer than 20 fights in one of the groups.', 'Menos de 20 lutas em um dos grupos.')}</p>`);
  return {rows, html};
}

export function homePanel() {
  const c = slopeCal(), by = fmapAll(), loc = evLocs(), acc = () => ({n: 0, y: 0, e: 0, v: 0}), add = (a, y, p) => { a.n++; a.y += y; a.e += p; a.v += p * (1 - p); };
  const G = {all: acc(), dec: acc(), spl: acc(), fin: acc()}, byC = new Map();
  for (const r of pre().rows) {
    if (r.nx < 3 || r.ny < 3) continue;
    const f = by.get(r.fid); if (!f || (f.res !== 'a' && f.res !== 'b')) continue;
    const hs = fightHome(f); if (!hs) continue;
    const pX = sg(c * r.x[0]), hX = mid((hs === 'a' ? f.a : f.b).id) === r.ix, y = hX ? r.y : 1 - r.y, p = hX ? pX : 1 - pX, dec = /decision/i.test(f.method || ''), spl = /split|majority/i.test(f.method || '');
    add(G.all, y, p); if (dec) add(G.dec, y, p); else add(G.fin, y, p); if (spl) add(G.spl, y, p);
    const k = evCountry(loc.get(f.ev)); let q = byC.get(k); if (!q) byC.set(k, q = {all: acc(), dec: acc()}); add(q.all, y, p); if (dec) add(q.dec, y, p);
  }
  const st = a => ({n: a.n, w: a.n ? a.y / a.n : 0, e: a.n ? a.e / a.n : 0, d: a.n ? 100 * (a.y - a.e) / a.n : 0, ci: a.n ? 196 * Math.sqrt(a.v) / a.n : 0, z: a.v ? (a.y - a.e) / Math.sqrt(a.v) : 0});
  const zc = z => `<span class="${Math.abs(z) > 1.96 ? (z > 0 ? 'up' : 'dn') : 'mu'}">${z >= 0 ? '+' : ''}${z.toFixed(1)}</span>`, ex = o => `${o.d >= 0 ? '+' : ''}${o.d.toFixed(1)} pp <span class="mu sm">±${o.ci.toFixed(1)}</span>`;
  const grp = [[T('All fights', 'Todas as lutas'), G.all], [T('Judges’ decisions', 'Decisões dos juízes'), G.dec], [T('Split decisions', 'Decisões divididas'), G.spl], [T('Finishes', 'Finalizações'), G.fin]].map(([l, a]) => [l, st(a)]);
  const cty = [...byC].map(([k, q]) => ({k, a: st(q.all), d: st(q.dec)})).filter(x => x.a.n >= 25).sort((a, b) => (b.d.n >= 15 ? b.d.d : -99) - (a.d.n >= 15 ? a.d.d : -99));
  const hi = {n: 0, late: 0, pr: []}, lo = {n: 0, late: 0, pr: []};
  for (const f of S.fg) {
    if (f.res === 'nc') continue;
    const g = ALT_RE.test(loc.get(f.ev) || '') ? hi : lo; g.n++;
    const k = cls(f.method), r = parseInt(f.round) || 0; if ((k === 'KO' || k === 'SUB') && r >= 3) g.late++;
    const ft = featOf(f); if (ft && ft[8] != null) g.pr.push(ft[8]); else { const t = f.rounds && f.rounds.totals; if (t && t.length >= 3) { const L = i => num((t[i].a || {})['Sig. str.']) + num((t[i].b || {})['Sig. str.']); if (L(0) > 0) g.pr.push(L(2) / L(0)); } }
  }
  const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1), vr = a => { const m = mean(a); return a.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(a.length - 1, 1); };
  const pl = (hi.late / (hi.n || 1)), pb = (lo.late / (lo.n || 1)), pp = (hi.late + lo.late) / ((hi.n + lo.n) || 1), zl = hi.n && lo.n ? (pl - pb) / Math.sqrt(pp * (1 - pp) * (1 / hi.n + 1 / lo.n) || 1) : 0;
  const mh = mean(hi.pr), ml = mean(lo.pr), zp = hi.pr.length > 2 && lo.pr.length > 2 ? (mh - ml) / Math.sqrt(vr(hi.pr) / hi.pr.length + vr(lo.pr) / lo.pr.length || 1) : 0;
  const AX = apexStats();
  XEXP.reg('lab:home', () => ({kind: 'table', title: T('Home advantage and altitude in the UFC', 'Fator casa e altitude no UFC'), file: 'fator-casa-e-altitude', sub: T('Home fighter results vs pre-fight Elo expectation (past only)', 'Resultado do lutador da casa vs expectativa do Elo pré-luta (só o passado)'),
    cols: [T('Section', 'Seção'), T('Item', 'Item'), 'n', T('Observed', 'Observado'), T('Expected', 'Esperado'), T('Difference (pp)', 'Diferença (pp)'), '±', 'z'],
    rows: [...grp.map(([l, o]) => [T('Home advantage', 'Vantagem de casa'), l, o.n, pc(o.w), pc(o.e), o.d.toFixed(1), o.ci.toFixed(1), o.z.toFixed(1)]),
      ...cty.map(x => [T('By country', 'Por país'), ctryName(x.k), x.a.n, pc(x.a.w), pc(x.a.e), x.a.d.toFixed(1), x.a.ci.toFixed(1), x.a.z.toFixed(1)]),
      ...cty.filter(x => x.d.n >= 15).map(x => [T('Judges’ decisions by country', 'Decisões dos juízes por país'), ctryName(x.k), x.d.n, pc(x.d.w), pc(x.d.e), x.d.d.toFixed(1), x.d.ci.toFixed(1), x.d.z.toFixed(1)]),
      [T('Altitude', 'Altitude'), T('KO/SUB in round 3+ (% of fights): high altitude', 'KO/SUB no 3º round+ (% das lutas): alta altitude'), hi.n, pc(pl), pc(pb), (100 * (pl - pb)).toFixed(1), '', zl.toFixed(1)],
      [T('Altitude', 'Altitude'), T('Pace R3/R1: high altitude', 'Ritmo R3/R1: alta altitude'), hi.pr.length, mh.toFixed(2), ml.toFixed(2), (100 * (mh - ml)).toFixed(1), '', zp.toFixed(1)], ...AX.rows]}));
  return `<h2>${T('Home advantage and altitude in the UFC', 'Fator casa e altitude no UFC')}<span class="xbar" data-xk="lab:home"></span></h2><div class="card" style="padding:.8rem 1.1rem">
  <p class="mu sm" style="margin-top:0">${T('A fighter is “at home” when the event country is his own and the opponent is foreign. Difference = home fighter’s win rate minus what the pre-fight Elo expected, with 95% interval; z beyond ±1.96 is colored.', 'O lutador está “em casa” quando o país do evento é o dele e o rival é estrangeiro. Diferença = taxa de vitória do lutador da casa menos o que o Elo pré-luta esperava, com intervalo de 95%; z além de ±1,96 fica colorido.')}</p>
  <div class="tb hd" style="grid-template-columns:1.6fr .6fr .8fr .8fr 1.3fr .6fr"><span></span><span>n</span><span>${T('Observed', 'Observado')}</span><span>${T('Expected', 'Esperado')}</span><span>${T('Difference', 'Diferença')}</span><span>z</span></div>
  ${grp.map(([l, o]) => `<div class="tb" style="grid-template-columns:1.6fr .6fr .8fr .8fr 1.3fr .6fr"><span>${l}</span><span>${o.n}</span><span>${o.n ? pc(o.w) : '—'}</span><span>${o.n ? pc(o.e) : '—'}</span><span>${o.n ? ex(o) : '—'}</span><span>${o.n ? zc(o.z) : '—'}</span></div>`).join('')}
  ${cty.length ? `<p class="mu sm" style="margin:.8rem 0 .2rem"><b>${T('By country (25+ home fights), sorted by the judges’ home bias in decisions', 'Por país (25+ lutas em casa), ordenado pelo viés a favor da casa nas decisões dos juízes')}</b></p><div style="overflow-x:auto"><div class="tb hd" style="min-width:32rem;grid-template-columns:1.2fr .5fr 1.3fr .5fr 1.3fr"><span>${T('Country', 'País')}</span><span>n</span><span>${T('All fights', 'Todas')}</span><span>${T('Dec.', 'Dec.')}</span><span>${T('Decisions: difference', 'Decisões: diferença')}</span></div>
  ${cty.slice(0, 14).map(x => `<div class="tb" style="min-width:32rem;grid-template-columns:1.2fr .5fr 1.3fr .5fr 1.3fr"><span>${esc(ctryName(x.k))}</span><span>${x.a.n}</span><span>${ex(x.a)}</span><span>${x.d.n}</span><span>${x.d.n >= 15 ? ex(x.d) + ' ' + zc(x.d.z) : '—'}</span></div>`).join('')}</div>` : `<p class="mu sm">${T('Not enough fights with known countries yet (the fighter country comes from ESPN).', 'Ainda não há lutas suficientes com países conhecidos (o país do lutador vem da ESPN).')}</p>`}
  <p class="mu sm" style="margin:.8rem 0 .2rem"><b>${T('High altitude (Mexico City, Salt Lake City, Denver, Albuquerque, Bogotá)', 'Alta altitude (Cidade do México, Salt Lake City, Denver, Albuquerque, Bogotá)')}</b></p>
  ${hi.n >= 10 ? `<div class="sr" style="grid-template-columns:2fr 1fr 1fr"><span>${T('KO/SUB in round 3+, % of fights', 'KO/SUB no 3º round+, % das lutas')}</span><b>${pc(pl)} <span class="mu sm">(n=${hi.n})</span></b><span>${pc(pb)} <span class="mu sm">(${T('sea level', 'nível baixo')}, n=${lo.n})</span> ${zc(zl)}</span></div>
  <div class="sr" style="grid-template-columns:2fr 1fr 1fr"><span>${T('Pace drop: strikes in R3 ÷ R1', 'Queda de ritmo: golpes no R3 ÷ R1')}</span><b>${hi.pr.length > 2 ? mh.toFixed(2) : '—'} <span class="mu sm">(n=${hi.pr.length})</span></b><span>${ml.toFixed(2)} <span class="mu sm">(${T('sea level', 'nível baixo')}, n=${lo.pr.length})</span> ${hi.pr.length > 2 ? zc(zp) : ''}</span></div>` : `<p class="mu sm">${T('Fewer than 10 fights at altitude on record.', 'Menos de 10 lutas em altitude registradas.')}</p>`}
  ${AX.html}
  <p class="mu sm">${T('The decisions column mixes what judges do with how fights end; treat it as a clue. Small countries have wide intervals: read the ± and the n.', 'A coluna de decisões mistura o que os juízes fazem com como as lutas terminam; trate como uma pista. Países pequenos têm intervalos largos: leia o ± e o n.')}</p></div>`;
}

export function techPanel() {
  const D = techData(), tr = [...D.tech.values()].sort((a, b) => b.n - a.n || techName(a.k).localeCompare(techName(b.k))), tk = t => D.tech.size ? [...D.tech.values()].filter(x => TECHK[x.k].t === t).reduce((a, x) => a + x.n, 0) : 0;
  const nko = tk('KO'), nsub = tk('SUB'), nm_ = id => (S.F.get(id) || {}).name || id, spec = x => [...x.spec].sort((a, b) => b[1] - a[1] || nm_(a[0]).localeCompare(nm_(b[0])))[0];
  const dvs = STD.filter(d => D.div.has(d)), decs = [...D.dec.keys()].sort(), shr = (m, t) => { const x = topOf(m.t, t); const tot = (t === 'KO' ? m.ko : m.sub); return x ? `${techName(x[0])} (${pc(x[1] / (tot || 1))})` : '—'; };
  XEXP.reg('lab:tech', () => ({kind: 'table', title: T('Anatomy of finishes in the UFC', 'Anatomia de finalizações e nocautes no UFC'), file: 'anatomia-finalizacoes', sub: T(`${D.known} of ${D.fin} finishes with a recorded technique`, `${D.known} de ${D.fin} finalizações com técnica registrada`),
    cols: [T('Section', 'Seção'), T('Item', 'Item'), T('Type', 'Tipo'), T('Finishes', 'Finalizações'), '%', T('Top specialist', 'Maior especialista'), T('Specialist count', 'Qtd do especialista')],
    rows: [...tr.map(x => { const sp = spec(x); return [T('Technique', 'Técnica'), techName(x.k), TECHK[x.k].t, x.n, pc(x.n / (TECHK[x.k].t === 'KO' ? nko : nsub)), nm_(sp[0]), sp[1]]; }),
      ...dvs.map(d => { const m = D.div.get(d); return [T('Division', 'Divisão'), d, 'KO+SUB', m.ko + m.sub, pc(m.ko / ((m.ko + m.sub) || 1)) + ' KO', shr(m, 'KO'), shr(m, 'SUB')]; }),
      ...decs.map(d => { const m = D.dec.get(d); return [T('Decade', 'Década'), d + 's', 'KO+SUB', m.ko + m.sub, pc(m.ko / ((m.ko + m.sub) || 1)) + ' KO', shr(m, 'KO'), shr(m, 'SUB')]; })]}));
  return `<h2>${T('Anatomy of finishes in the UFC', 'Anatomia de finalizações e nocautes no UFC')}<span class="xbar" data-xk="lab:tech"></span></h2><div class="card" style="padding:.6rem 1.1rem;overflow-x:auto">
  ${D.known ? `<p class="mu sm" style="margin-top:0">${T(`${D.known} of ${D.fin} KO/TKO and submission finishes have a technique on record (${pc(D.known / (D.fin || 1))}); the rest are left out.`, `${D.known} de ${D.fin} finais por KO/TKO e finalização têm técnica registrada (${pc(D.known / (D.fin || 1))}); o resto fica de fora.`)}</p>
  <div class="tb hd" style="min-width:34rem;grid-template-columns:1.6fr .6fr .8fr .6fr 1.8fr"><span>${T('Technique', 'Técnica')}</span><span>${T('Type', 'Tipo')}</span><span>${T('Finishes', 'Finaliz.')}</span><span>%</span><span>${T('Top specialist', 'Maior especialista')}</span></div>
  ${tr.slice(0, 25).map(x => { const sp = spec(x); return `<div class="tb" style="min-width:34rem;grid-template-columns:1.6fr .6fr .8fr .6fr 1.8fr"><span><b>${esc(techName(x.k))}</b></span><span>${TECHK[x.k].t}</span><span>${x.n}</span><span>${pc(x.n / (TECHK[x.k].t === 'KO' ? nko : nsub))}</span><span><a href="#/fighter/${sp[0]}">${esc(nm_(sp[0]))}</a> <span class="mu sm">×${sp[1]}</span></span></div>`; }).join('')}
  <p class="mu sm" style="margin:.8rem 0 .2rem"><b>${T('By division', 'Por divisão')}</b></p><div class="tb hd" style="min-width:34rem;grid-template-columns:1.4fr .6fr .6fr 1.6fr 1.6fr"><span>${T('Division', 'Divisão')}</span><span>${T('Fin.', 'Final.')}</span><span>KO%</span><span>${T('Top KO', 'Top KO')}</span><span>${T('Top submission', 'Top finalização')}</span></div>
  ${dvs.map(d => { const m = D.div.get(d); return `<div class="tb" style="min-width:34rem;grid-template-columns:1.4fr .6fr .6fr 1.6fr 1.6fr"><span>${esc(d)}</span><span>${m.ko + m.sub}</span><span>${pc(m.ko / ((m.ko + m.sub) || 1))}</span><span>${esc(shr(m, 'KO'))}</span><span>${esc(shr(m, 'SUB'))}</span></div>`; }).join('')}
  <p class="mu sm" style="margin:.8rem 0 .2rem"><b>${T('Evolution by decade', 'Evolução por década')}</b></p><div class="tb hd" style="min-width:34rem;grid-template-columns:.8fr .6fr .6fr 1.7fr 1.7fr"><span>${T('Decade', 'Década')}</span><span>${T('Fin.', 'Final.')}</span><span>KO%</span><span>${T('Top KO', 'Top KO')}</span><span>${T('Top submission', 'Top finalização')}</span></div>
  ${decs.map(d => { const m = D.dec.get(d); return `<div class="tb" style="min-width:34rem;grid-template-columns:.8fr .6fr .6fr 1.7fr 1.7fr"><span>${d}s</span><span>${m.ko + m.sub}</span><span>${pc(m.ko / ((m.ko + m.sub) || 1))}</span><span>${esc(shr(m, 'KO'))}</span><span>${esc(shr(m, 'SUB'))}</span></div>`; }).join('')}` : `<p class="mu">${T('No finish with a recorded technique yet.', 'Ainda não há finalização com técnica registrada.')}</p>`}
  </div>`;
}

export function linealPanel() {
  const D = linealData(), nm_ = id => (S.F.get(id) || {}).name || id, E = getE('ALL'), now = Date.now(), yr = d => (d / 365.25).toFixed(1);
  const rows = STD.filter(dv => D[dv].reigns.length || D[dv].cur).map(dv => {
    const st = D[dv], all = [...st.reigns, ...(st.cur ? [st.cur] : [])], long = all.reduce((a, r) => !a || r.days > a.days ? r : a, null);
    const off = E.rg.filter(r => !r.end && r.div === dv && now - Date.parse(r.last) < 3 * 365.25 * 864e5).sort((a, b) => b.start < a.start ? -1 : 1)[0];
    return {dv, cur: st.cur, long, off: off ? off.id : null, n: all.length};
  });
  XEXP.reg('lab:lineal', () => ({kind: 'table', title: T('Lineal champions by division', 'Campeões lineares por divisão'), file: 'campeoes-lineares', sub: T('The man who beat the man: the belt moves only when the lineal champion loses in the division; 3+ years without fighting there ends the lineage', 'O homem que venceu o homem: o cinturão só muda quando o campeão linear perde na divisão; 3+ anos sem lutar nela encerra a linhagem'),
    cols: [T('Division', 'Divisão'), T('Lineal champion', 'Campeão linear'), T('Start', 'Início'), T('End', 'Fim'), T('Days', 'Dias'), T('Linear defenses', 'Defesas lineares'), T('How it ended', 'Como terminou'), T('Current', 'Atual')],
    rows: STD.flatMap(dv => [...D[dv].reigns, ...(D[dv].cur ? [D[dv].cur] : [])].map(r => [dv, nm_(r.id), r.start, r.end || '—', r.days, r.def, r.end ? (r.why === 'beaten' ? T('beaten', 'derrotado') : T('inactive 3+ years', 'inativo 3+ anos')) : '—', r.end ? '' : T('yes', 'sim')]))}));
  return `<h2>${T('Lineal champions by division', 'Campeões lineares por divisão')}<span class="xbar" data-xk="lab:lineal"></span></h2><div class="card" style="padding:.6rem 1.1rem;overflow-x:auto">
  <div class="tb hd" style="min-width:40rem;grid-template-columns:1.2fr 1.5fr .9fr .5fr 1.8fr 1.1fr"><span>${T('Division', 'Divisão')}</span><span>${T('Lineal champion', 'Campeão linear')}</span><span>${T('Since', 'Desde')}</span><span>${T('Def.', 'Def.')}</span><span>${T('Longest lineal reign', 'Maior reinado linear')}</span><span>${T('Official champion', 'Campeão oficial')}</span></div>
  ${rows.map(r => `<div class="tb" style="min-width:40rem;grid-template-columns:1.2fr 1.5fr .9fr .5fr 1.8fr 1.1fr"><span>${esc(r.dv)}</span><span>${r.cur ? `<a href="#/fighter/${r.cur.id}"><b>${esc(nm_(r.cur.id))}</b></a>` : `<span class="mu">${T('vacant (lineage ended)', 'vago (linhagem encerrada)')}</span>`}</span><span>${r.cur ? fmt(r.cur.start) : '—'}</span><span>${r.cur ? r.cur.def : '—'}</span><span>${r.long ? `${esc(nm_(r.long.id))} · ${yr(r.long.days)} ${T('yrs', 'anos')} · ${r.long.def} ${T('def.', 'def.')}` : '—'}</span><span>${r.off ? `${esc(nm_(r.off))} ${r.cur ? (r.cur.id === r.off ? '<span class="up">✔</span>' : '<span class="dn">≠</span>') : ''}` : '—'}</span></div>`).join('')}
  <p class="mu sm">${T('Starts at the first title-fight winner in each division. The belt changes hands only when the lineal champion loses a fight in that division (title or not). ✔ = same as the official champion, ≠ = they differ.', 'Começa no vencedor da primeira luta de título de cada divisão. O cinturão só muda de mão quando o campeão linear perde uma luta na divisão (valendo título ou não). ✔ = igual ao campeão oficial, ≠ = diferem.')}</p></div>`;
}

export function logSpec() {
  const rows = [];
  for (const [k, L] of Object.entries(S.me.log)) {
    if (!L.a) continue;
    const t = Date.parse(L.date), f = S.fg.find(f => f.res !== 'nc' && Math.abs(Date.parse(f.date) - t) <= 3 * 864e5 && ((mid(f.a.id) === L.a && mid(f.b.id) === L.b) || (mid(f.a.id) === L.b && mid(f.b.id) === L.a)));
    const A = S.F.get(L.a)?.name || L.a, B = S.F.get(L.b)?.name || L.b, P = v => v == null ? '' : pc(v);
    const win = !f ? '' : f.res === 'draw' ? T('Draw', 'Empate') : (mid((f.res === 'a' ? f.a : f.b).id) === L.a ? A : B);
    rows.push([L.date, A, B, P(L.pE), P(L.pW), P(L.pS), P(L.pB), L.pick ? (L.pick === 'a' ? A : B) : '', win || T('pending', 'pendente'), f && f.res !== 'draw' && L.pick ? ((mid((f.res === 'a' ? f.a : f.b).id) === L.a) === (L.pick === 'a') ? T('yes', 'sim') : T('no', 'não')) : '', (L.rds || []).map(v => v == null ? '-' : v).join(' ')]);
  }
  rows.sort((a, b) => b[0] < a[0] ? -1 : 1);
  return {kind: 'table', title: T('Prediction log and scorecard', 'Registro de previsões e placar'), file: 'registro-previsoes', sub: T('Probabilities refer to the first-named fighter · scorecard: A 10-8 = 2, A 10-9 = 1, 10-10 = 0, B = negative', 'Probabilidades do primeiro lutador citado · scorecard: A 10-8 = 2, A 10-9 = 1, 10-10 = 0, B = negativo'),
    cols: [T('Date', 'Data'), T('Fighter A', 'Lutador A'), T('Fighter B', 'Lutador B'), 'Elo (A)', 'WHR (A)', T('Stats (A)', 'Estat. (A)'), T('Blend (A)', 'Combinado (A)'), T('My pick', 'Meu palpite'), T('Winner', 'Vencedor'), T('Pick correct', 'Acertou'), T('Rounds scored', 'Rounds pontuados')], rows};
}

export function ageSpec() {
  ageInner(); const B = S._ageB || [], sel = S.ageDiv || 'ALL';
  return {kind: 'table', title: T('Age curve: the 35-year-old curse', 'Curva de idade: a maldição dos 35'), file: 'curva-de-idade', sub: `${T('Division', 'Divisão')}: ${sel}`,
    cols: [T('Age', 'Idade'), T('Fights', 'Lutas'), T('Win rate', 'Vitórias'), T('Expected', 'Esperado'), T('Difference (pp)', 'Diferença (pp)'), '±', T('KO/TKO losses', 'Derrotas por KO/TKO')],
    rows: B.map((b, i) => [AGE_BINS[i].replace('&lt;', '<'), b.n, b.n ? pc(b.w / b.n) : '—', b.n ? pc(b.e / b.n) : '—', b.n ? (100 * (b.w - b.e) / b.n).toFixed(1) : '—', b.n ? (196 * Math.sqrt(b.v) / b.n).toFixed(1) : '—', b.n ? pc(b.ko / b.n) : '—'])};
}

export function labPanels() { XEXP.reg('lab:log', logSpec); XEXP.reg('lab:age', ageSpec); try { return judgesPanel() + refsPanel() + campsPanel() + bonusPanel() + homePanel() + techPanel() + linealPanel() + agePanel(); } catch (e) { return ''; } }

export function extraLab() {
  const E = getE('ALL'), now = Date.now(), byId = new Map(S.fg.map(f => [f.id, f]));
  const rg = E.rg.map(r => {
    const end = r.end || (now - Date.parse(r.last) > 3 * YR ? r.last : null);
    return {...r, e:end, d: ((end ? Date.parse(end) : now) - Date.parse(r.start)) / 864e5};
  }).sort((a, b) => b.d - a.d).slice(0, 10);
  const up = [];
  for (const [id, a] of E.N) for (const n of a) {
    const g = n.gs[0];
    if (g.s > .5 && E.RM.get(id).n >= 3 && E.RM.get(g.o.id).n >= 3) up.push({n, g, p: 1 / (1 + Math.exp(g.o.r - n.r))});
  }
  up.sort((x, y) => x.p - y.p);
  return `<h2>${T('Longest title reigns', 'Reinados mais longos')}</h2><div class="card" style="padding:.6rem 1.1rem"><div class="tb hd"><span>${T('Champion', 'Campeão')}</span><span>${T('Period', 'Período')}</span><span>${T('Days', 'Dias')}</span><span>${T('Defenses', 'Defesas')}</span></div>
  ${rg.map(r => `<div class="tb"><span><a href="#/fighter/${r.id}">${esc(S.F.get(r.id)?.name || r.id)}</a><br><span class="mu sm">${esc(r.div)}</span></span><span>${r.start.slice(0, 4)}–${r.e ? r.e.slice(0, 4) : T('now', 'hoje')}</span><span>${Math.round(r.d)}</span><span>${r.def}</span></div>`).join('')}
  <p class="mu sm">${T('Reigns are inferred from title-fight results; a champion who vacated is closed at the last title activity.', 'Os reinados são deduzidos dos resultados das lutas de título; quem deixou o cinturão vago é encerrado na última atividade de título.')}</p></div>
  <h2>${T('Biggest upsets', 'Maiores zebras')}</h2><div class="card" style="padding:.6rem 1.1rem">${up.slice(0, 10).map(u => { const f = byId.get(u.n.f); return `<div class="h" style="grid-template-columns:1fr auto"><span><a href="#/event/${f?.ev}/${u.n.f}"><b>${esc(S.F.get(u.n.id)?.name || u.n.id)}</b></a> ${T('beat', 'venceu')} ${esc(S.F.get(u.g.o.id)?.name || u.g.o.id)}<br><span class="mu sm">${fmt(u.n.dt)}, ${esc(f?.method || '')}</span></span><b class="up">${pc(u.p)}</b></div>`; }).join('')}<p class="mu sm">${T('Pre-fight win chance of the winner according to the WHR rating (with hindsight). Only fighters with 3+ fights.', 'Chance de vitória do vencedor antes da luta segundo o WHR (com visão retrospectiva). Só lutadores com 3+ lutas.')}</p></div>
  <h2>${T('Prediction log and scorecard', 'Registro de previsões e placar')}<span class="xbar" data-xk="lab:log"></span></h2><div class="card" style="padding:.8rem 1.1rem">${scoreHtml()}</div>` + labPanels() + (window.XL ? window.XL() : '');
}

export const NM = {
  'Coin flip': ['Coin flip', 'Cara ou coroa'],
  Elo: ['Elo, as displayed (phys/mass adjusted)', 'Elo, como exibido (ajustado por físico/massa)'],
  WHR: ['WHR, as displayed (uncertainty + phys/mass)', 'WHR, como exibido (incerteza + físico/massa)'],
  Stats: ['Stats, as displayed (Elo + stats)', 'Estatísticas, como exibido (Elo + estatísticas)'],
  Blend: ['Blend 50/50 WHR + Stats', 'Combinado 50/50 WHR + Estatísticas'],
  Weighted: ['Weighted 60% Stats + 40% WHR (predefined)', 'Ponderado 60% Estatísticas + 40% WHR (pré-definido)'],
  LogitBlend: ['Logit blend 50/50 (predefined)', 'Combinado em logit 50/50 (pré-definido)'],
  Best: ['Displayed pick (pbest, preselected)', 'Escolha exibida (pbest, pré-selecionada)']
};

export function labHtml(R) {
  const best = R.best, hd = `<div class="tb hd"><span>${T('Model', 'Modelo')}</span><span>${T('Accuracy', 'Acerto')}</span><span>Log-loss</span><span>Brier</span></div>`;
  const pts = R.bins.filter(b => b.n >= 5).map(b => [b.s / b.n, b.y / b.n, b.n]);
  const cal = `<svg viewBox="0 0 220 220" class="sp" style="height:auto;max-width:320px"><rect x="10" y="10" width="200" height="200" fill="none" stroke="var(--ln)"/><line x1="10" y1="210" x2="210" y2="10" stroke="var(--mu)" stroke-dasharray="4"/><polyline fill="none" stroke="var(--gd)" stroke-width="2" points="${pts.map(p => `${10 + p[0] * 200},${210 - p[1] * 200}`).join(' ')}" />${pts.map(p => `<circle cx="${10 + p[0] * 200}" cy="${210 - p[1] * 200}" r="${3 + Math.min(5, p[2] / 20)}" fill="var(--gd)"/>`).join('')}</svg>`;
  const co = R.mF.b.map((b, j) => ({j, b, lo: Math.exp(b - 2.81 * R.mF.se[j]), hi: Math.exp(b + 2.81 * R.mF.se[j])})).sort((x, y) => Math.abs(y.b) - Math.abs(x.b));
  const loc = S.pt ? 'pt-BR' : 'en-US';
  return `<p class="mu sm">${T(`Walk-forward backtest of the exact displayed probability: models fitted with ${R.ntr.toLocaleString(loc)} fights up to ${fmt(R.cut)}, then scored on the ${R.n.toLocaleString(loc)} established-fighter fights after it (WHR refit every 6 months, physiological decay and mass as of each fight date, uncertainty included). The displayed pick (★ ${best}) was preselected in the earlier inner period (${fmt(R.cutIn)} to ${fmt(R.cut)}, n=${R.nIn.toLocaleString(loc)}), not in the period scored here.`, `Backtest walk-forward da probabilidade exatamente como exibida: modelos ajustados com ${R.ntr.toLocaleString(loc)} lutas até ${fmt(R.cut)} e avaliados nas ${R.n.toLocaleString(loc)} lutas seguintes entre lutadores estabelecidos (WHR reajustado a cada 6 meses, decaimento fisiológico e massa na data de cada luta, incerteza incluída). A escolha exibida (★ ${best}) foi pré-selecionada no período interno anterior (${fmt(R.cutIn)} a ${fmt(R.cut)}, n=${R.nIn.toLocaleString(loc)}), não no período avaliado aqui.`)}</p>
  <h2>${T('Validation', 'Validação')}</h2><div class="card" style="padding:.6rem 1.1rem">${hd}${R.M.map(m => `<div class="tb${m.n === 'Best' ? ' best' : ''}"><span>${NM[m.n][S.pt ? 1 : 0]}${m.n === best ? ' ★' : ''}</span><span>${pc(m.acc)}</span><span>${m.ll.toFixed(3)}</span><span>${m.br.toFixed(3)}</span></div>`).join('')}
  <p class="mu sm">${T(`Inner period (selection only): ${R.inner.map(m => `${m.n} ${m.ll.toFixed(3)}`).join(' · ')}. The best model in the scored period was ${R.outerBest}, but that is descriptive only — switching the displayed pick to it would select on the test itself. Weighted (${Math.round(BLEND_WEIGHTS.stats * 100)}/${Math.round(BLEND_WEIGHTS.whr * 100)}) and logit-blend weights are predefined, not tuned here.`, `Período interno (só seleção): ${R.inner.map(m => `${m.n} ${m.ll.toFixed(3)}`).join(' · ')}. O melhor modelo no período avaliado foi ${R.outerBest}, mas isso é só descritivo — trocar a escolha exibida por ele seria selecionar no próprio teste. Os pesos do ponderado (${Math.round(BLEND_WEIGHTS.stats * 100)}/${Math.round(BLEND_WEIGHTS.whr * 100)}) e do combinado em logit são pré-definidos, não ajustados aqui.`)}</p>
  <p class="mu sm">${T(`Limits, stated plainly: debutants and fighters with under 3 prior UFC fights are excluded (the displayed debut prior uses a current snapshot, which would leak the future into a historical test), so this does not validate provisional probabilities. ${R.nonstd} scored fights were outside a standard division; there mass uses the pre-fight division, while the live display uses the current division/weight. The physiological-decay curve and the assembly coefficients are provisional hypotheses, not calibrated by this backtest.`, `Limites, sem rodeio: estreantes e lutadores com menos de 3 lutas prévias no UFC ficam fora (o prior de estreia exibido usa snapshot atual, que vazaria o futuro num teste histórico), então isto não valida probabilidades provisórias. ${R.nonstd} lutas avaliadas foram fora de divisão padrão; nelas a massa usa a divisão pré-luta, enquanto a exibição ao vivo usa divisão/peso atuais. A curva de decaimento fisiológico e os coeficientes de montagem são hipóteses provisórias, não calibrados por este backtest.`)}</p></div>
  <h2>${T('Calibration', 'Calibração')} (${NM.Best[S.pt ? 1 : 0]})</h2><div class="card" style="padding:.8rem 1.1rem">${cal}<p class="mu sm">${T('Each dot: when the displayed pick said X%, how often did the fighter really win? On the dashed diagonal means well calibrated.', 'Cada ponto: quando a escolha exibida disse X%, quantas vezes o lutador realmente venceu? Na diagonal tracejada significa bem calibrado.')}</p></div>
  <h2>${T('What really matters', 'O que realmente importa')}</h2><div class="card" style="padding:.6rem 1.1rem"><div class="tb hd"><span>${T('Variable (A − B)', 'Variável (A − B)')}</span><span>${T('Odds ratio / SD', 'Razão de chances / DP')}</span><span>${T('99.5% interval', 'Intervalo de 99,5%')}</span><span>${T('Verdict', 'Veredito')}</span></div>
  ${co.map(c => `<div class="tb"><span>${FN[c.j][S.pt ? 1 : 0]}</span><span>${Math.exp(c.b).toFixed(2)}</span><span>${c.lo.toFixed(2)} – ${c.hi.toFixed(2)}</span><span class="${c.lo > 1 ? 'up' : c.hi < 1 ? 'dn' : 'mu'}">${c.lo > 1 ? T('more helps', 'mais ajuda') : c.hi < 1 ? T('more hurts', 'mais atrapalha') : T('no evidence', 'sem evidência')}</span></div>`).join('')}</div>
  <h2>${T('Auto-tune (disabled)', 'Autoajuste (desativado)')}</h2><div class="card" style="padding:.8rem 1.1rem"><p class="mu sm" style="margin:0">${T(`There is no auto-tune button anymore. The old one searched volatility/method weights on the same holdout used to report performance and applied the winner — that is selection on the test, so its log-loss was optimistic. Public probabilities use the fixed canonical configuration (volatility ${CANONICAL_PARAMS.vol}, method weight ${CANONICAL_PARAMS.fin}, title bonus ${CANONICAL_PARAMS.title}); the Rankings sliders remain exploration for that screen only. Any future tuning must select in an inner period and report in a later, untouched one, like the validation above.`, `Não há mais botão de autoajuste. O antigo procurava volatilidade/peso do método no mesmo holdout usado para reportar o desempenho e aplicava o vencedor — isso é seleção no próprio teste, então o log-loss dele era otimista. As probabilidades públicas usam a configuração canônica fixa (volatilidade ${CANONICAL_PARAMS.vol}, peso do método ${CANONICAL_PARAMS.fin}, bônus de cinturão ${CANONICAL_PARAMS.title}); os controles de Rankings continuam sendo exploração só daquela tela. Qualquer ajuste futuro precisa selecionar num período interno e reportar num posterior intocado, como a validação acima.`)}</p></div>
  ${extraLab()}`;
}

export const LABSHORT = [[/validation|valida/i, () => T('Validation', 'Validação')], [/calibra/i, () => T('Calibration', 'Calibração')], [/really matters|importa/i, () => T('Variables', 'Variáveis')], [/auto-?tune|autoajuste/i, () => 'Auto-tune'],
  [/reign|reinado/i, () => T('Reigns', 'Reinados')], [/upset|zebra/i, () => T('Upsets', 'Zebras')], [/prediction|palpite|placar|scoreboard/i, () => T('My picks', 'Meus palpites')], [/judge|juíz|juiz/i, () => T('Judges', 'Juízes')],
  [/referee|árbitro|arbitro/i, () => T('Referees', 'Árbitros')], [/gym|academia|camp/i, () => T('Gyms', 'Academias')], [/age curve|curva de idade/i, () => T('Age curve', 'Curva de idade')], [/robber|roubo|decision check|decisões/i, () => T('Possible robberies', 'Possíveis roubos')],
  [/bonus hunters|caçadores/i, () => T('Bonus hunters', 'Caçadores de bônus')], [/anatomy of|anatomia/i, () => T('Techniques', 'Técnicas')], [/lineal|lineares/i, () => T('Lineal champions', 'Campeões lineares')], [/home advantage|fator casa/i, () => T('Home & altitude', 'Casa e altitude')]];

export function labChips() {
  const root = $('#lb'); if (!root) return;
  let obs = null;
  const build = () => {
    if (!root.isConnected) { if (obs) obs.disconnect(); return; }
    const hs = [...root.querySelectorAll('h2')]; if (hs.length < 2) return;
    hs.forEach((h, i) => { h.id = h.id || 'lb-' + i; });
    let bar = document.getElementById('lbj'); if (!bar) { bar = document.createElement('div'); bar.id = 'lbj'; bar.className = 'seg jmp'; root.parentNode.insertBefore(bar, root); }
    const txt = h => { const c = h.cloneNode(true); c.querySelectorAll('.xbar').forEach(x => x.remove()); return c.textContent.replace(/\s+/g, ' ').trim(); };
    bar.innerHTML = hs.map(h => { const t = txt(h), m = LABSHORT.find(([re]) => re.test(t)); return jchip(h.id, esc(m ? m[1]() : (t.length > 24 ? t.slice(0, 22) + '…' : t))); }).join('');
  };
  build();
  if (typeof MutationObserver !== 'undefined') { let tm; obs = new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(build, 120); }); obs.observe(root, {childList: true, subtree: true}); }
}

/* Fase 3 — Pilar Laboratório: Auditoria de Juízes/Árbitros. Reúne os painéis
   de juízes e árbitros do Lab com a lista de possíveis roubos (decisions). */
export async function vAudit() {
  M(`<h1>${T('Judge & referee audit', 'Auditoria de juízes e árbitros')}</h1><p class="mu">${T('Loading…', 'Carregando…')}</p>`);
  await ensureLabExtras();
  if (!location.hash.includes('juizes')) return;
  M(`<h1>${T('Judge & referee audit', 'Auditoria de juízes e árbitros')}</h1>${judgesPanel()}${refsPanel()}${window.XL ? window.XL() : ''}`);
}

/* Fase 3 — Pilar Laboratório: Sobre / Metodologia. Todos os números são
   lidos dos dados carregados (validation.json, market.json, lab() ao vivo,
   contagens da base) — nada de número fixo envelhecendo no texto. Se um
   arquivo não carregar, a tabela some em vez de mostrar valor velho. */
export async function vSobre() {
  M(`<h1>${T('About / Methodology', 'Sobre / Metodologia')}</h1><p class="mu">${T('Loading…', 'Carregando…')}</p>`);
  const [val, mkt] = await Promise.all([
    S.validationX === undefined ? fetchJson('validation') : S.validationX,
    S.marketX === undefined ? fetchJson('market') : S.marketX
  ]);
  S.validationX = val || null; S.marketX = mkt || null;
  if (!location.hash.includes('sobre')) return;
  const R = lab();
  const loc = S.pt ? 'pt-BR' : 'en-US';
  const nfmt = n => Number(n).toLocaleString(loc);
  const pct = v => v == null ? '—' : (100 * v).toLocaleString(loc, {minimumFractionDigits: 2, maximumFractionDigits: 2}) + '%';
  const num4 = v => v == null ? '—' : Number(v).toLocaleString(loc, {minimumFractionDigits: 4, maximumFractionDigits: 4});
  const base = `${nfmt(S.ev.length)} ${T('events', 'eventos')} · ${nfmt(S.fg.length)} ${T('fights', 'lutas')} · ${nfmt(S.F.size)} ${T('fighters', 'lutadores')}${S.meta?.updated ? ` · ${T('base updated', 'base atualizada em')} ${esc(String(S.meta.updated).slice(0, 10))}` : ''}`;
  const row = (a, b, c, d) => `<div class="tb"><span>${a}</span><span>${b}</span><span>${c}</span><span>${d}</span></div>`;
  const hd = `<div class="tb hd"><span>${T('Model', 'Modelo')}</span><span>${T('Accuracy', 'Acerto')}</span><span>Brier</span><span>Log-loss</span></div>`;
  const ee = S.validationX?.elo_eval, me = S.marketX?.eval;
  const labRows = R && !R.none ? R.M.map(m => row(`${NM[m.n][S.pt ? 1 : 0]}${m.n === R.best ? ' ★' : ''}`, pct(m.acc), num4(m.br), num4(m.ll))).join('') : '';
  M(`<h1>${T('About / Methodology', 'Sobre / Metodologia')}</h1>
  <p class="mu">${T('How the Súmula UFC models work, what they were validated on, and where they can go wrong.', 'Como funcionam os modelos do Súmula UFC, em que base foram validados e onde podem errar.')} · ${base}</p>
  <h2>${T('Canonical configuration', 'Configuração canônica')}</h2><div class="card" style="padding:.8rem 1.1rem"><p>${T(`Public probabilities, Lab, Simulator and Forecast always use one fixed configuration (WHR volatility ${CANONICAL_PARAMS.vol}, method weight ${CANONICAL_PARAMS.fin}, title bonus ${CANONICAL_PARAMS.title}), independent of this device. The Rankings sliders are exploration for that screen only and are saved locally; they never change a public probability.`, `Probabilidades públicas, Lab, Simulador e Forecast usam sempre uma configuração fixa (volatilidade WHR ${CANONICAL_PARAMS.vol}, peso do método ${CANONICAL_PARAMS.fin}, bônus de cinturão ${CANONICAL_PARAMS.title}), independente deste aparelho. Os controles de Rankings são exploração só daquela tela e ficam salvos localmente; eles nunca mudam uma probabilidade pública.`)}</p></div>
  <h2>WHR — Whole-History Rating</h2><div class="card" style="padding:.8rem 1.1rem"><p>${T('WHR (Coulom, 2008) solves the rating of a fighter’s whole career at once, with time decay between fights, instead of updating fight by fight like Elo. The displayed WHR is refit in your browser from the loaded fight base (canonical configuration); it is not a frozen snapshot. The 6-month refit cadence applies only inside the Lab backtest, where each snapshot uses only fights before it. A separate pipeline snapshot (analytics.json, e.g. effective WHR in lists) is generated when the base updates and can lag the client refit by the fights since then. WHR feeds the P4P ranking, the Home Top 5, the Ideal Fighter (Aura zone) and the Time Machine.', 'O WHR (Coulom, 2008) resolve a nota da carreira inteira de uma vez, com decaimento temporal entre as lutas, em vez de atualizar luta a luta como o Elo. O WHR exibido é reajustado no seu navegador a partir da base de lutas carregada (configuração canônica); não é um snapshot congelado. A cadência de reajuste a cada 6 meses vale só dentro do backtest do Lab, onde cada snapshot usa apenas lutas anteriores a ele. Um snapshot separado do pipeline (analytics.json, ex.: WHR efetivo nas listas) é gerado quando a base atualiza e pode ficar atrás do reajuste no cliente pelas lutas desde então. O WHR alimenta o ranking P4P, o Top 5 da home, o Lutador Ideal (zona de Aura) e a Máquina do Tempo.')}</p></div>
  <h2>Elo</h2><div class="card" style="padding:.8rem 1.1rem"><p>${T('Every fighter starts at 1,500. K-factors by experience (38 for newcomers, 30 for intermediates, 22 for veterans) avoid inflating short runs. Method and round multipliers: 1st-round KO/TKO is worth 1.40, 2nd 1.32, 3rd 1.25; submission 1.35 / 1.28 / 1.20; unanimous decision 1.00, majority 0.90, split 0.80; disqualification 0.90. Title fights weigh 1.18.', 'Todo lutador começa com 1.500. Fatores K por experiência (38 para estreantes, 30 para intermediários e 22 para veteranos) evitam inflar sequências curtas. Multiplicadores por método e round: KO/TKO no 1º round vale 1,40, no 2º 1,32 e no 3º 1,25; finalização 1,35 / 1,28 / 1,20; decisão unânime 1,00, majoritária 0,90, dividida 0,80; desqualificação 0,90. Lutas de cinturão pesam 1,18.')}</p></div>
  <h2>OPA™ — Opponent-Adjusted</h2><div class="card" style="padding:.8rem 1.1rem"><p>${T('Striking efficiency, defense, wrestling and takedown defense adjusted for the level of the opponents faced. A fighter who lands a lot against elite opposition scores higher than one who does the same against weak opposition.', 'Eficiência de trocação, defesa, wrestling e defesa de quedas ajustada pelo nível dos rivais enfrentados. Quem acerta muito contra a elite pontua mais do que quem faz o mesmo contra rivais fracos.')}</p></div>
  <h2>DLI — Damage / Knockdown Lethality Index</h2><div class="card" style="padding:.8rem 1.1rem"><p>${T('DLI is knockdown lethality per significant strike, indexed to the league average (= 100): DLI 150 means knockdowns at 1.5× the league rate per significant strike landed, after Bayesian shrinkage with 1,500 “pseudo-strikes” at the league rate so small samples are not overestimated. The same 1,500 pseudo-strikes shrink kas (knockdowns suffered per 100 significant strikes absorbed), which feeds the chin index. The pseudo-strikes belong to DLI/kas, not to Elo. DLI also feeds the Ideal Fighter (Fists zone) and the analytic rankings of power punchers.', 'O DLI é a letalidade de knockdown por golpe significativo, indexada à média da liga (= 100): DLI 150 significa knockdowns a 1,5× a taxa da liga por golpe significativo acertado, após encolhimento bayesiano com 1.500 “pseudo-golpes” na taxa da liga para amostras pequenas não serem superestimadas. Os mesmos 1.500 pseudo-golpes encolhem o kas (knockdowns sofridos por 100 golpes significativos absorvidos), que alimenta o índice de queixo. Os pseudo-golpes são do DLI/kas, não do Elo. O DLI também alimenta o Lutador Ideal (zona dos Punhos) e os rankings analíticos de pegadores.')}</p>
  <p class="mu sm">${T('Chin (0–100) is knockdown resistance; cardio is pace retention in rounds 3–5. Physiological decay is a PROVISIONAL curve penalizing age (from 35, or 37 for light heavyweights and heavyweights) and inactivity (over 14/24 months): a working hypothesis, not yet calibrated out of sample, so treat its exact points with caution.', 'Queixo (0–100) é resistência a nocaute/knockdown; cardio é retenção de ritmo nos rounds 3–5. O decaimento fisiológico é uma curva PROVISÓRIA que penaliza idade (a partir dos 35, ou 37 para meio-pesados e pesados) e inatividade (acima de 14/24 meses): uma hipótese de trabalho, ainda sem calibração fora da amostra, então trate os pontos exatos com cautela.')}</p>
  <p class="mu sm">${T('Retrospective labels: gym (current camp applied to the whole career) and style/archetype (career-to-date attributes) describe the present snapshot, not what was known before each past fight. They are context, and are flagged wherever shown.', 'Rótulos retrospectivos: academia (camp atual aplicado à carreira inteira) e estilo/arquétipo (atributos da carreira até hoje) descrevem o retrato atual, não o que se sabia antes de cada luta passada. São contexto, e são sinalizados onde aparecem.')}</p></div>
  ${ee ? `<h2>${T(`Validation — pre-fight Elo (${nfmt(ee.n_fights)} fights)`, `Validação — Elo pré-luta (${nfmt(ee.n_fights)} lutas)`)}</h2><div class="card" style="padding:.6rem 1.1rem">${hd}${row('Elo', pct(ee.accuracy), num4(ee.brier_score), num4(ee.log_loss))}<p class="mu sm">${T('Sequential pre-fight Elo: each fight is scored with ratings from before it (no future leakage), excluding fights between two absolute debutants.', 'Elo pré-luta sequencial: cada luta é avaliada com as notas de antes dela (sem vazamento do futuro), excluindo lutas entre dois estreantes absolutos.')}</p></div>` : ''}
  ${me ? `<h2>${T(`Validation — market comparison (${nfmt(me.n)} fights with odds)`, `Validação — comparação com o mercado (${nfmt(me.n)} lutas com odds)`)}</h2><div class="card" style="padding:.6rem 1.1rem">${hd}${row(T('Market', 'Mercado'), pct(me.mkt?.acc), num4(me.mkt?.brier), num4(me.mkt?.ll))}${row('Elo', pct(me.elo?.acc), num4(me.elo?.brier), num4(me.elo?.ll))}${row(T('Market blend (0.65 market + 0.35 Elo)', 'Combinado de mercado (0,65 mercado + 0,35 Elo)'), pct(me.blend?.acc), num4(me.blend?.brier), num4(me.blend?.ll))}<p class="mu sm">${T('The market blend is 0.65 × market probability + 0.35 × pre-fight Elo. It is not the app Blend (50/50 WHR + Stats) shown elsewhere, and it needs odds, so it is a benchmark, not a displayed probability.', 'O combinado de mercado é 0,65 × probabilidade do mercado + 0,35 × Elo pré-luta. Não é o Combinado do app (50/50 WHR + Estatísticas) exibido nas outras telas, e ele precisa de odds, então é uma referência, não uma probabilidade exibida.')}</p></div>` : ''}
  ${R && !R.none ? `<h2>${T(`Walk-forward backtest — Lab (n = ${nfmt(R.n)}, fitted on ${nfmt(R.ntr)} fights)`, `Backtest walk-forward — Lab (n = ${nfmt(R.n)}, ajustado em ${nfmt(R.ntr)} lutas)`)}</h2><div class="card" style="padding:.6rem 1.1rem">${hd}${labRows}<p class="mu sm">${T(`Exact displayed assembly (physiological decay, mass, WHR uncertainty and preselection included), established fighters only; the displayed pick ★ ${R.best} was preselected in the inner period before ${fmt(R.cut)}. Full design and limits are in the Stats Lab tab.`, `Montagem exatamente como exibida (decaimento fisiológico, massa, incerteza do WHR e pré-seleção incluídos), só lutadores estabelecidos; a escolha exibida ★ ${R.best} foi pré-selecionada no período interno anterior a ${fmt(R.cut)}. O desenho completo e os limites estão na aba Lab Estatístico.`)}</p></div>` : ''}
  <p class="mu sm">${T('Models are validated on past data: a pattern is a hypothesis, not proof, and no model predicts a single fight with certainty. Details and calibration charts are in the Stats Lab tab.', 'Os modelos são validados em dados passados: um padrão é uma hipótese, não uma prova, e nenhum modelo prevê uma luta isolada com certeza. Detalhes e gráficos de calibração estão na aba Lab Estatístico.')}</p>`);
}

export async function vLab() {
  M(`<h1>Lab</h1><div id="lb"><p class="mu">${T('Computing…', 'Calculando…')}</p></div>`);
  await ensureLabExtras();
  setTimeout(() => {
    const el = $('#lb'); if (!el) return;
    const R = lab();
    el.innerHTML = R && !R.none ? labHtml(R) : `<p class="empty">${T('Not enough fights with stats yet.', 'Ainda não há lutas suficientes com estatísticas.')}</p>`;
    labChips();
  }, 30);
}
