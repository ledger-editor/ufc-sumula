/* js/views/sim.js — Fase 2 (ES Modules). Tela Simulador. */
import { $, M, S, T, U, YR, av, esc, mid, styLabel } from '../state.js';
import { ensureFighterDetail } from '../data.js';
import { DIV_LBS, NONSTD, agg, f1, feat, getE, h2hHtml, inch, lab, lastName, lbsOf, league, massDelta, meth, pc, physDecay, pre, precDefRows, predLR, rates, roundsProfile, roundsSimHtml, rt, sg, sigRows, sigShares, sr, tapeExtra, wearSimHtml } from '../models.js';
import { shareCard } from '../ui.js';
import { xrayInto } from './xray.js';

/* ---- Modelo de desfecho (funções puras, testáveis em tests/sim.test.mjs) ----
   Hazards empíricos: analytics.json -> league.hazards.{ko,sub}[r] =
   P(finalização naquele método no round r | luta chegou ao round r),
   histórico completo do UFC exportado pelo analytics.py. O hazard total
   do round é ko+sub (ex.: R1 0,1807+0,0997=0,2804; decisão em 3 rounds
   ~48%, em 5 ~37%). Se a exportação faltar/estiver malformada, usa o
   snapshot abaixo (valores de dez/2026) só como fallback documentado —
   nunca como fonte primária. */
export const FALLBACK_HAZARDS = [0.2804, 0.2234, 0.1419, 0.1297, 0.1063];

export function empiricalHazards(an) {
  const hz = an?.league?.hazards, ko = hz?.ko, sub = hz?.sub;
  const ok = a => Array.isArray(a) && a.length >= 5 && a.slice(0, 5).every(v => Number.isFinite(v) && v >= 0 && v < 0.9);
  if (!ok(ko) || !ok(sub)) return {hz: FALLBACK_HAZARDS, src: 'fallback'};
  const tot = ko.slice(0, 5).map((v, i) => v + sub[i]);
  if (!tot.every(v => v > 0.01 && v < 0.9)) return {hz: FALLBACK_HAZARDS, src: 'fallback'};
  return {hz: tot, src: 'analytics'};
}

/* Retenção de cardio derivada de roundsProfile (fatia de golpes sig. no
   R3 menos a do R1, só rounds completos; negativo = cai de ritmo).
   wearStats() NÃO tem campo de retenção (só {min, head, wars, n}) — era
   esse o bug do ajuste de altitude (wa.dr === undefined -> NaN em p).
   Sem amostra mínima, cai para o stam do analytics (st-1). */
export function cardioRetention(id, st) {
  const R = roundsProfile(id).R, sh = i => R[i].c ? R[i].l / ((R[i].l + R[i].a) || 1) : null;
  if (R[0].c >= 3 && R[2].c >= 3) return sh(2) - sh(0);
  return (st || 1) - 1;
}

/* Desfecho conjunto sem usar p duas vezes.
   Antes: hazard de finalização ∝ p (e 1-p) E vitória de round nos
   juízes com o mesmo p — o favorito era contado em dobro e o total do
   Monte Carlo não fechava com o p do topo da tela.
   Agora p entra UMA vez, como P(A vence). Dentro de cada vitória, a
   fração que termina antes dos juízes (phi) vem do perfil de método
   (meth: KO+SUB dado que venceu), reescalada pela duração: phi cresce
   na razão entre a taxa empírica de finalização em nRds e em 3 rounds
   (F_n/F_3 dos hazards), de modo que um lutador mediano (f=0,52) fica
   em ~52% de finalização nas vitórias em 3 rounds e ~63% em 5, igual
   à liga. Os hazards empíricos dão o TIMING (peso de cada round,
   inclinado pela retenção de cardio nos rounds finais) e a escala de
   duração; a decisão é o resíduo exato p*(1-phiA) / (1-p)*(1-phiB).
   Soma de todas as categorias = 1 e P(A) = p por construção. */
export function finishModel({p, fA, fB, nRds, hz, envMult = 1, stA = 1, stB = 1}) {
  const H = hz.slice(0, 5).map(v => Math.min(0.85, v * envMult));
  const finRate = n => 1 - H.slice(0, n).reduce((s, h) => s * (1 - h), 1);
  const scale = finRate(nRds) / finRate(3);
  const phi = f => Math.max(0.02, Math.min(0.95, f * scale));
  const phiA = phi(fA), phiB = phi(fB);
  // peso de timing: P(finalização da liga no round r) = sobrevivência até r * hazard_r
  const timing = st => {
    let surv = 1; const w = [];
    for (let r = 0; r < nRds; r++) {
      const tilt = r >= 2 ? Math.pow(Math.max(0.5, Math.min(1.4, st)), r - 1) : 1;
      w.push(surv * H[r] * tilt); surv *= (1 - H[r]);
    }
    const z = w.reduce((s, v) => s + v, 0) || 1;
    return w.map(v => v / z);
  };
  const wA = timing(stA), wB = timing(stB);
  const rdProbs = [], cats = [];
  let totFinA = 0, totFinB = 0, cum = 0;
  for (let r = 0; r < nRds; r++) {
    const pa = p * phiA * wA[r], pb = (1 - p) * phiB * wB[r];
    totFinA += pa; totFinB += pb; cum += pa + pb;
    rdProbs.push([r + 1, pa, pb, 1 - cum]);
    cats.push({side: 'A', kind: 'fin', round: r + 1, prob: pa}, {side: 'B', kind: 'fin', round: r + 1, prob: pb});
  }
  const decA = p * (1 - phiA), decB = (1 - p) * (1 - phiB);
  cats.push({side: 'A', kind: 'dec', prob: decA}, {side: 'B', kind: 'dec', prob: decB});
  return {rdProbs, cats, totFinA, totFinB, decA, decB, surv: decA + decB, phiA, phiB, leagueFin: finRate(nRds)};
}

/* Placar exibido CONDICIONAL a quem venceu na decisão: distribuição
   cosmética fixa (não usa p de novo nem muda o vencedor). Aproximação
   declarada: maioria 29-28/49-46, minoria varrida. */
export function decScore(nRds, rnd = Math.random) {
  const u = rnd();
  const lost = nRds === 5 ? (u < 0.30 ? 0 : u < 0.75 ? 1 : 2) : (u < 0.38 ? 0 : 1);
  return `${10 * nRds - lost}-${9 * nRds + lost}`;
}

export function pick(q, s) {
  const id = q[s], p = S.F.get(id);
  return `<div class="card" style="padding:.8rem 1rem"><div class="mu sm">${s === 'a' ? T('Fighter A', 'Lutador A') : T('Fighter B', 'Lutador B')}</div>${p ? `<div class="sel">${av(id, p.name, 'sm')}<b>${esc(p.name)}</b><span class="mu sm">${esc(p.record)}</span><button data-clr="${s}">×</button></div>` : `<input data-q="${s}" type="search" placeholder="${T('Search a fighter…', 'Buscar lutador…')}"><div class="res" id="r${s}"></div>`}</div>`;
}

export function sigAlerts(o) {
  const s = sigShares(o), out = [];
  if (s.t1 >= 60 && s.tg[2] >= .22) out.push(T('Low-kick specialist', 'Especialista em chutes baixos'));
  if (s.t1 >= 60 && s.tg[1] >= .22) out.push(T('Body-line hunter', 'Caçador de linha de cintura'));
  if (s.t2 >= 60 && s.ps[2] >= .25) out.push(T('Strong ground & pound', 'Forte Ground & Pound'));
  return out;
}

export function sigHtml(oa, ob, A, B) {
  const a = sigShares(oa), b = sigShares(ob);
  if (a.t1 < 60 && b.t1 < 60) return '';
  const al = (o, p) => { const x = sigAlerts(o); return `<p style="margin:.3rem 0"><b>${esc(p.name)}</b>: ${x.length ? x.map(t => `<span class="tag">${t}</span>`).join(' ') : `<span class="mu">${T('no standout target or position tendency', 'sem tendência de alvo ou posição que se destaque')}</span>`}</p>`; };
  return `<h2>${T('Target & position signature', 'Assinatura de alvo e posição')}</h2><div class="card" style="padding:.8rem 1.1rem">${sigRows(oa, ob)}
  ${al(oa, A)}${al(ob, B)}<p class="mu sm">${T('Share of significant strikes landed, by target (head, body, leg) and by position (distance, clinch, ground). Alerts: legs or body from 22%, ground from 25%, with 60+ strikes on record.', 'Fração dos golpes significativos acertados, por alvo (cabeça, corpo, perna) e por posição (distância, clinch, solo). Alertas: perna ou corpo a partir de 22%, solo a partir de 25%, com 60+ golpes registrados.')}</p>
  <details><summary>${T('What they absorb', 'O que eles absorvem')}</summary>${sigRows(oa, ob, 'sgo')}</details>
  <details><summary>${T('Accuracy and defense by target and position', 'Precisão e defesa por alvo e posição')}</summary>${precDefRows(oa, ob)}</details></div>`;
}

export function simOut(q) {
  const A = S.F.get(q.a), B = S.F.get(q.b);
  if (!A || !B) return `<p class="empty">${T('Pick two fighters to simulate.', 'Escolha dois lutadores para simular.')}</p>`;
  if (q.a === q.b) return `<p class="empty">${T('Pick two different fighters.', 'Escolha dois lutadores diferentes.')}</p>`;
  const E = getE(q.d), ra = rt(q.a, E, q.m), rb = rt(q.b, E, q.m);
  if (!ra || !rb) return `<p class="empty">${T('At least one fighter has no rating in this scope. Try "General".', 'Pelo menos um lutador não tem nota neste escopo. Tente "Geral".')}</p>`;
  const G = league(), oa = agg(q.a, q.m), ob = agg(q.b, q.m), xa = rates(oa, G), xb = rates(ob, G), el = r => Math.round(1500 + U * r.mu), sd = r => Math.round(U * Math.sqrt(r.v));
  const env = q.env || 'std', nRds = +(q.rds || 3), anA = S.an?.fighters?.[q.a] || {}, anB = S.an?.fighters?.[q.b] || {};
  const pdA = ra.pd || {age: null, inactM: 0, pen: 0}, pdB = rb.pd || {age: null, inactM: 0, pen: 0};
  const sameDiv = q.d && q.d !== 'ALL' && !NONSTD.has(q.d);
  const md = sameDiv ? {wA: DIV_LBS[q.d] || lbsOf(q.a), wB: DIV_LBS[q.d] || lbsOf(q.b), diffLbs: 0, diffKg: 0, pts: 0, mu: 0} : massDelta(q.a, q.b);
  const physModA = q.m === 'cur' ? Math.max(0.68, 1 - pdA.pen / 950) : 1, physModB = q.m === 'cur' ? Math.max(0.68, 1 - pdB.pen / 950) : 1;
  const stA = (anA.stam || 1) * (q.m === 'cur' ? Math.max(0.75, 1 - pdA.pen / 1200) : 1), stB = (anB.stam || 1) * (q.m === 'cur' ? Math.max(0.75, 1 - pdB.pen / 1200) : 1);
  let envAdj = 0, envNote = '';
  if (xa && xb && env === 'apex') {
    const grA = (xa.td / 3) + xa.ctl * 2 + xa.fin, grB = (xb.td / 3) + xb.ctl * 2 + xb.fin;
    envAdj = Math.max(-.18, Math.min(.18, (grA - grB) * .06));
    envNote = T('25ft Apex cage: +finish & takedown pressure.', 'Octógono Apex 25 pés: maior pressão de quedas e finalizações.');
  } else if (xa && xb && env === 'alt') {
    const ca = cardioRetention(q.a, stA), cb = cardioRetention(q.b, stB);
    envAdj = Math.max(-.15, Math.min(.15, (ca - cb) * .6 + (xa.sl - xb.sl) * .02));
    envNote = T('High altitude (>1,500m): favors late-round cardio retention.', 'Altitude elevada (>1.500m): favorece retenção de cardio nos rounds finais.');
  }
  const rdsAdj = nRds === 5 ? Math.max(-.14, Math.min(.14, (stA - stB) * .35)) : 0;
  const styEdgeRec = (anA.sty && anB.sty && anA.sty !== anB.sty) ? S.an?.style_matrix?.[anA.sty]?.[anB.sty] : null;
  const styAdj = (styEdgeRec && styEdgeRec[1] >= 40) ? Math.max(-.09, Math.min(.09, (styEdgeRec[2] - 0.5) * 0.65)) : 0;
  const s2 = ra.v + rb.v, dm0 = (ra.mu - rb.mu) + md.mu + envAdj + styAdj, dm = dm0 + rdsAdj, p3 = sg(dm0 / Math.sqrt(1 + Math.PI * s2 / 8)), p = sg(dm / Math.sqrt(1 + Math.PI * s2 / 8)), lo = sg(dm - 1.645 * Math.sqrt(s2)), hi = sg(dm + 1.645 * Math.sqrt(s2));
  const da = mainDiv(q.a), db = mainDiv(q.b), age = d => { const t = Date.parse(d); return t ? ((Date.now() - t) / YR).toFixed(1) : '-'; };
  const physAlert = [];
  if (md.diffLbs !== 0) {
    const hv = md.diffLbs > 0 ? A.name : B.name, dl = Math.abs(md.diffLbs), dk = Math.abs(md.diffKg), dp = Math.abs(md.pts);
    physAlert.push(`⚖️ <b>${T('Cross-Division Mass Prior', 'Prior Físico de Massa Corporal')}:</b> ${esc(hv)} ${T(`holds a +${dl} lbs (+${dk} kg) frame & kinetic power advantage (${md.wA} vs ${md.wB} lbs → +${dp} WHR pts)`, `tem vantagem física de +${dl} lbs (+${dk} kg) de massa de competição (${md.wA} vs ${md.wB} lbs → +${dp} pts WHR)`)}`);
  }
  if (q.m === 'cur' && (pdA.pen >= 20 || pdB.pen >= 20)) {
    const parts = [];
    if (pdA.pen >= 20) parts.push(`${esc(A.name)} (${pdA.age ? pdA.age + T(' yrs', ' anos') : ''}${pdA.inactM >= 14 ? `, ${Math.round(pdA.inactM)}m ${T('inactive', 'inativo')}` : ''}: −${Math.round(pdA.pen)} pts)`);
    if (pdB.pen >= 20) parts.push(`${esc(B.name)} (${pdB.age ? pdB.age + T(' yrs', ' anos') : ''}${pdB.inactM >= 14 ? `, ${Math.round(pdB.inactM)}m ${T('inactive', 'inativo')}` : ''}: −${Math.round(pdB.pen)} pts)`);
    physAlert.push(`⏳ <b>${T('Physiological Age & Layoff Curve', 'Curva Fisiológica de Idade & Inatividade')}:</b> ${parts.join(' · ')}`);
  }
  if (styEdgeRec && styEdgeRec[1] >= 40) {
    physAlert.push(`🧬 <b>${T('Style Matchup Matrix', 'Matriz Estilo vs. Estilo')}:</b> ${styLabel(anA.sty)} vs ${styLabel(anB.sty)} — ${T('Historical UFC edge', 'Histórico real no UFC')}: <b>${pc(styEdgeRec[2])}</b> (${styEdgeRec[0]}/${styEdgeRec[1]} ${T('fights', 'lutas')}) <span class="mu sm">${T('(retrospective labels: style is classified from the full career to date and the matrix includes past meetings — descriptive, not point-in-time; read with extra care in "career peak" mode)', '(rótulos retrospectivos: o estilo é classificado pela carreira inteira até hoje e a matriz inclui confrontos passados — descritivo, não ponto-no-tempo; cuidado redobrado no modo "pico da carreira")')}</span>`);
  }
  const physBanner = physAlert.length ? `<div class="card" style="padding:.65rem 1rem;border-left:3px solid var(--cb);margin-bottom:.5rem;font-size:.9rem">${physAlert.join('<br>')}</div>` : '';
  let quick = '';
  if (xa && xb) {
    const fav = p >= .5 ? A.name : B.name, fp = Math.max(p, 1 - p), fx = p >= .5 ? xa : xb, ux = p >= .5 ? xb : xa;
    const edges = [];
    if (md.diffLbs !== 0 && ((p >= .5 && md.diffLbs > 0) || (p < .5 && md.diffLbs < 0))) edges.push(T(`+${Math.abs(md.diffLbs)} lbs (+${Math.abs(md.diffKg)} kg) weight-class advantage`, `+${Math.abs(md.diffLbs)} lbs (+${Math.abs(md.diffKg)} kg) de vantagem de categoria de peso`));
    if (q.m === 'cur' && Math.abs(pdA.pen - pdB.pen) >= 45) edges.push(T('youth & recent octagon activity', 'juventude e atividade recente no octógono'));
    if (Math.abs(fx.sl - ux.sl) >= .8) edges.push(fx.sl > ux.sl ? T('higher striking volume', 'maior volume de golpes') : T('absorbing fewer exchanges', 'ritmo mais cadenciado'));
    if (fx.td - ux.td >= .8) edges.push(T('stronger wrestling/takedown pressure', 'maior pressão de quedas'));
    if (fx.tddef - ux.tddef >= .12) edges.push(T('superior takedown defense', 'defesa de quedas superior'));
    if (fx.fin - ux.fin >= .15) edges.push(T('higher finishing threat', 'maior poder de definição'));
    const ra_i = inch(A.Reach), rb_i = inch(B.Reach);
    if (ra_i && rb_i && Math.abs(ra_i - rb_i) >= 3) {
      const rl = ra_i > rb_i ? A.name : B.name;
      edges.push(T(`${rl} holds a ${Math.abs(ra_i - rb_i)}" reach advantage`, `${rl} tem ${Math.abs(ra_i - rb_i)} pol. a mais de envergadura`));
    }
    const tone = fp >= .7 ? T('Clear favorite', 'Favorito claro') : fp >= .58 ? T('Moderate favorite', 'Favorito moderado') : T('Coin-flip / very close matchup', 'Confronto muito equilibrado');
    quick = `<div class="card" style="padding:.75rem 1rem;border-left:3px solid var(--gd)"><b>${T('Quick read', 'Leitura rápida')}:</b> ${tone} — <b>${esc(fav)}</b> (${pc(fp)}).${edges.length ? ' ' + T('Key factors:', 'Fatores-chave:') + ' ' + edges.slice(0, 3).join('; ') + '.' : ''}${envNote ? ` <span class="tag">${envNote}</span>` : ''}</div>`;
  }
  let h = `<h2>${T('Win probability', 'Probabilidade de vitória')}</h2>${physBanner}${quick}<div class="card" style="padding:1rem 1.1rem"><div class="pb"><i style="flex:${p};background:var(--gd)">${pc(p)}</i><i style="flex:${1 - p};background:var(--cb)">${pc(1 - p)}</i></div>
  <div class="sr"><span style="color:var(--gd)">${esc(A.name)}</span><span></span><span style="color:var(--cb)">${esc(B.name)}</span></div>
  <p class="mu sm">${T('90% interval for A', 'Intervalo de 90% para A')}: ${pc(lo)} – ${pc(hi)}. ${T('Effective Ratings', 'Notas Efetivas')}: ${el(ra)} ± ${sd(ra)} ${T('vs', 'vs')} ${el(rb)} ± ${sd(rb)}${md.pts ? ` (${T('Mass Prior', 'Prior de Massa')}: ${md.pts > 0 ? '+' : ''}${md.pts} pts)` : ''} (${q.m === 'peak' ? T('career peak', 'pico da carreira') : T('current form, adjusted for physiological age & inactivity', 'momento atual, ajustado por idade fisiológica e inatividade')}).</p></div>
  <h2>${T('Tale of the tape', 'Comparativo')}</h2><div class="card" style="padding:.8rem 1.1rem">${sr(T('Record', 'Cartel'), esc(A.record), esc(B.record))}${sr(T('Competition Weight', 'Peso de Competição'), `${md.wA} lbs (${(md.wA * 0.453592).toFixed(1)} kg)`, `${md.wB} lbs (${(md.wB * 0.453592).toFixed(1)} kg)`, md.wA, md.wB)}${sr(T('Height', 'Altura'), esc(A.Height || '-'), esc(B.Height || '-'))}${sr(T('Reach', 'Envergadura'), esc(A.Reach || '-'), esc(B.Reach || '-'))}${sr(T('Stance', 'Base'), esc(A.STANCE || '-'), esc(B.STANCE || '-'))}${sr(T('Age', 'Idade'), age(A.DOB), age(B.DOB))}${tapeExtra(A, B)}${sr(T('Main division', 'Divisão principal'), esc(da), esc(db))}${sr(T('Fights used', 'Lutas usadas'), oa.n, ob.n)}</div>`;
  S.simLast = {A, B, p, lo, hi, m: q.m};
  h += `<div class="acts" style="margin-top:.6rem"><button id="shr">${T('Share card', 'Cartão para compartilhar')}</button><a class="btn" href="#/lab/sim/${q.a}/${q.b}/xray">${T('Open in X-Ray', 'Abrir no Raio-X')}</a></div>`;
  h += models(q, p); h += h2hHtml(q);
  if (!xa || !xb) return h + `<p class="empty">${T('Not enough fight stats in the database.', 'Sem estatísticas de luta suficientes na base.')}</p>`;
  const gtFb = o => Math.min(12, ((o.sg.Ground + 4 * o.sub) + 6) / (Math.max(o.ct / 60, o.sg.Ground / 6.5) + 3)) * (o.ct / 60) / (o.ct / 60 + 8); // intensidade × presença, igual ao analytics.py
  const gta = anA.gt != null ? anA.gt : gtFb(oa), gtb = anB.gt != null ? anB.gt : gtFb(ob);
  const cha = anA.chin != null ? anA.chin : Math.round(100 / (1 + .45 * (xa.kda / Math.max(15 * G.kd / G.min, .05)))), chb = anB.chin != null ? anB.chin : Math.round(100 / (1 + .45 * (xb.kda / Math.max(15 * G.kd / G.min, .05))));
  const fSgn = v => v == null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(2);
  h += `<h2>${T('Striking and grappling profile (Raw + OPA™ Opponent-Adjusted)', 'Perfil de trocação e solo (Bruto + OPA™ Ajustado pelo Rival)')}</h2><div class="card" style="padding:.8rem 1.1rem">
  ${anA.opa_s != null || anB.opa_s != null ? sr(T('OPA™ Striking vs Rival Defense (/min)', 'OPA™ Trocação Ajustada pelo Rival (/min)'), fSgn(anA.opa_s), fSgn(anB.opa_s), (anA.opa_s || 0) + 3, (anB.opa_s || 0) + 3) + sr(T('OPA™ Defense vs Rival Striking (/min)', 'OPA™ Defesa Ajustada pelo Rival (/min)'), fSgn(anA.opa_d), fSgn(anB.opa_d), (anA.opa_d || 0) + 3, (anB.opa_d || 0) + 3) + sr(T('OPA™ Wrestling Pressure (/15m)', 'OPA™ Pressão de Quedas Ajustada (/15m)'), fSgn(anA.opa_g), fSgn(anB.opa_g), (anA.opa_g || 0) + 5, (anB.opa_g || 0) + 5) : ''}
  ${sr(T('Sig. strikes landed / min (raw)', 'Golpes sig. acertados / min (bruto)'), f1(xa.sl), f1(xb.sl), xa.sl, xb.sl)}${sr(T('Sig. strikes absorbed / min', 'Golpes sig. recebidos / min'), f1(xa.ab), f1(xb.ab), xa.ab, xb.ab)}
  ${sr(T('Striking accuracy', 'Precisão de golpes'), pc(xa.acc), pc(xb.acc), xa.acc, xb.acc)}${sr(T('Striking defense', 'Defesa de golpes'), pc(xa.def), pc(xb.def), xa.def, xb.def)}
  ${sr(T('Takedowns / 15 min', 'Quedas / 15 min'), f1(xa.td), f1(xb.td), xa.td, xb.td)}${sr(T('Takedown accuracy', 'Precisão de quedas'), pc(xa.tdacc), pc(xb.tdacc), xa.tdacc, xb.tdacc)}${sr(T('Takedown defense', 'Defesa de quedas'), pc(xa.tddef), pc(xb.tddef), xa.tddef, xb.tddef)}
  ${sr(T('Submission attempts / 15 min', 'Finalizações tentadas / 15 min'), f1(xa.sub), f1(xb.sub), xa.sub, xb.sub)}${sr(T('Knockdowns / 15 min', 'Knockdowns / 15 min'), f1(xa.kd), f1(xb.kd), xa.kd, xb.kd)}
  ${sr(T('Control time share', 'Fração de controle'), pc(xa.ctl), pc(xb.ctl), xa.ctl, xb.ctl)}${sr(T('Damaging control (Ground threat / min)', 'Controle produtivo (Ameaça no solo / min)'), f1(gta), f1(gtb), gta, gtb)}
  ${sr(T('State-Free Cardio Retention', 'Cardio Livre de Viés de Estado'), pc(stA), pc(stB), stA, stB)}
  ${sr(T('Chin durability index (0–100)', 'Índice de resistência de queixo (0–100)'), cha, chb, cha, chb)}${sr(T('Finish rate in wins', 'Taxa de finalização nas vitórias'), pc(xa.fin), pc(xb.fin), xa.fin, xb.fin)}</div>`;
  h += sigHtml(oa, ob, A, B);
  h += roundsSimHtml(q.a, q.b) + wearSimHtml(q.a, q.b);
  const gk = 15 * Math.max(G.kd, 1) / G.min, mRatioA = Math.pow(md.wA / md.wB, 0.75) * physModA, mRatioB = Math.pow(md.wB / md.wA, 0.75) * physModB;
  const pj = (x, y, mr) => ({sl: 15 * x.sl * (y.ab / x.gs) * Math.sqrt(mr), td: x.td * (y.tdab / x.gt15) * mr, kd: x.kd * (y.kda / gk) * mr, ctl: Math.min(.95, x.ctl * (y.cta / x.gc) * mr)});
  const ja = pj(xa, xb, mRatioA), jb = pj(xb, xa, mRatioB);
  h += `<h2>${T('Projected matchup (per 15 minutes)', 'Projeção do confronto (a cada 15 minutos)')}</h2><div class="card" style="padding:.8rem 1.1rem">
  ${sr(T('Sig. strikes landed', 'Golpes sig. acertados'), f1(ja.sl), f1(jb.sl), ja.sl, jb.sl)}${sr(T('Takedowns', 'Quedas'), f1(ja.td), f1(jb.td), ja.td, jb.td)}${sr(T('Knockdowns', 'Knockdowns'), f1(ja.kd), f1(jb.kd), ja.kd, jb.kd)}${sr(T('Control time share', 'Fração de controle'), pc(ja.ctl), pc(jb.ctl), ja.ctl, jb.ctl)}</div>`;
  const ma = meth(oa, ob, G), mb = meth(ob, oa, G), nm = {KO:'KO/TKO', SUB:T('Submission', 'Finalização'), DEC:T('Decision', 'Decisão'), OTH:T('Other', 'Outro')};
  // Desfecho conjunto: hazards empíricos do analytics (league.hazards),
  // p usado uma única vez — ver finishModel() no topo do arquivo.
  const {hz, src: hzSrc} = empiricalHazards(S.an), envMult = env === 'apex' ? 1.08 : 1.0;
  const fA0 = Math.min(.92, ma.KO + ma.SUB), fB0 = Math.min(.92, mb.KO + mb.SUB);
  const fm = finishModel({p, fA: fA0, fB: fB0, nRds, hz, envMult, stA, stB});
  const {rdProbs, totFinA, totFinB, surv} = fm;
  const koShA = (ma.KO + ma.SUB) > 0 ? ma.KO / (ma.KO + ma.SUB) : .6, koShB = (mb.KO + mb.SUB) > 0 ? mb.KO / (mb.KO + mb.SUB) : .6;
  const mA_adj = {KO: totFinA * koShA, SUB: totFinA * (1 - koShA), DEC: fm.decA};
  const mB_adj = {KO: totFinB * koShB, SUB: totFinB * (1 - koShB), DEC: fm.decB};
  h += `<h2>${T(`How it ends & Survival Curve (${nRds} Rounds)`, `Como termina & Curva de Sobrevivência (${nRds} Rounds)`)}</h2><div class="card" style="padding:.8rem 1.1rem">${['KO', 'SUB', 'DEC'].map(k => sr(nm[k], pc(mA_adj[k]), pc(mB_adj[k]), mA_adj[k], mB_adj[k])).join('')}
  <div style="margin-top:.7rem;border-top:1px solid var(--ln);padding-top:.55rem"><b>⏱️ ${T('Finish probability by round (KO/Sub)', 'Probabilidade de interrupção por round (KO/Finalização)')}</b>
  ${rdProbs.map(([r, pa, pb]) => sr(`Round ${r}`, pc(pa), pc(pb), pa, pb)).join('')}</div>
  <p class="mu sm">${T('Goes to the judges', 'Vai para os juízes (Decisão)')}: <b>${pc(surv)}</b> (${T('league finish rate at this distance', 'taxa de finalização da liga nesta duração')}: ${pc(fm.leagueFin)}${hzSrc === 'fallback' ? `; ${T('empirical hazards unavailable, using documented fallback', 'hazards empíricos indisponíveis, usando fallback documentado')}` : ''}).${nRds === 5 ? ` ${T(`5-Round Championship shift vs 3 Rounds: ${esc(A.name)} ${pc(p3)} → ${pc(p)}.`, `Efeito 5 Rounds vs 3 Rounds: ${esc(A.name)} ${pc(p3)} → ${pc(p)}.`)}` : ''}</p></div>`;
  // Monte Carlo: sorteia a categoria do desfecho conjunto (fm.cats), que já
  // fecha com p; KO/Sub pelo perfil de método e placar condicional ao
  // vencedor da decisão (decScore). Nenhum segundo uso de p por round.
  const mcCounts = new Map(), N_MC = 10000, cumCats = [];
  { let acc = 0; for (const c of fm.cats) { acc += c.prob; cumCats.push([acc, c]); } }
  for (let i = 0; i < N_MC; i++) {
    const u = Math.random(), c = (cumCats.find(([a]) => u < a) || cumCats[cumCats.length - 1])[1];
    const wNm = lastName(c.side === 'A' ? A.name : B.name);
    const fin = c.kind === 'fin'
      ? `${wNm} ${Math.random() < (c.side === 'A' ? koShA : koShB) ? 'KO/TKO' : T('Sub', 'Fin.')} R${c.round}`
      : `${wNm} ${T('Dec', 'Dec.')} (${decScore(nRds)})`;
    mcCounts.set(fin, (mcCounts.get(fin) || 0) + 1);
  }
  const topMc = [...mcCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  h += `<h2>🎲 ${T('Monte Carlo Simulation (10,000 Fights — Most Likely Exact Outcomes)', 'Simulação Monte Carlo (10.000 Lutas — Desfechos Exatos Mais Prováveis)')}</h2>
  <div class="card" style="padding:.8rem 1.1rem">${topMc.map(([lbl, cnt]) => {
    const pr = cnt / N_MC, isA = lbl.startsWith(lastName(A.name));
    return `<div class="sr" style="grid-template-columns:1fr 1fr auto;align-items:center"><b>${esc(lbl)}</b><i class="mb" style="margin:0"><b style="width:${Math.min(100, pr * 220)}%;background:${isA ? 'var(--gd)' : 'var(--cb)'}"></b></i><b style="color:${isA ? 'var(--gd)' : 'var(--cb)'}">${pc(pr)}</b></div>`;
  }).join('')}<p class="mu sm" style="margin:.4rem 0 0">${T('10,000 simulated bouts drawn from the joint outcome model above (empirical round hazards for timing, method profile for KO/Sub, scorecard conditional on the decision winner) — totals match the headline probability.', '10.000 lutas sorteadas do modelo de desfecho acima (hazards empíricos por round para o timing, perfil de método para KO/Finalização, placar condicional ao vencedor da decisão) — os totais fecham com a probabilidade do topo.')}</p></div>
  <details class="card"><summary>${T('Method', 'Método')}</summary><p>${T('Win probability comes from the rating model (WHR) with uncertainty, physiological age/inactivity curve, cross-division mass prior, style matchup matrix (retrospective labels, see note above) and stamina adjustment for 5-round fights. Finish timing uses the empirical per-round hazards exported in analytics.json (league.hazards).', 'A probabilidade vem do modelo de notas (WHR) com incerteza, curva fisiológica de idade/inatividade, prior físico de massa corporal, matriz estilo vs. estilo (rótulos retrospectivos, ver nota acima) e ajuste de cardio para 5 rounds. O timing das finalizações usa os hazards empíricos por round exportados no analytics.json (league.hazards).')}</p></details>`;
  return h;
}

export function mainDiv(id) {
  const c = {};
  for (const f of S.fg) if (mid(f.a.id) === id || mid(f.b.id) === id) c[f.div] = (c[f.div] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || '-';
}

/* Fase 3: o Raio-X vive dentro do Simulador como aba. Rotas:
   #/lab/sim[/<a>[/<b>]] (simulação) e #/lab/sim[/<a>[/<b>]]/xray (Raio-X).
   A rota antiga #/xray/<a>/<b> redireciona para cá (ver LEGACY_ROUTES). */
export async function vSim(a, b, tab) {
  if (a === 'xray') { tab = 'xray'; a = ''; }
  if (b === 'xray') { tab = 'xray'; b = ''; }
  tab = tab === 'xray' ? 'xray' : 'sim';
  const q = S.sim; if (a) q.a = mid(a); if (b) q.b = mid(b); if (!q.env) q.env = 'std'; if (!q.rds) q.rds = 3;
  if (!S.legacyFullLoad && (q.a || q.b)) {
    await Promise.all([q.a ? ensureFighterDetail(q.a) : null, q.b ? ensureFighterDetail(q.b) : null]);
    const seg = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    if (seg[0] !== 'lab' || seg[1] !== 'sim') return;
  }
  const pair = `${q.a ? '/' + q.a : ''}${q.b ? '/' + q.b : ''}`;
  const tabs = `<div class="seg" style="margin-bottom:.8rem"><a class="btn pk${tab === 'sim' ? ' on' : ''}" href="#/lab/sim${pair}">${T('Simulation', 'Simulação')}</a><a class="btn pk${tab === 'xray' ? ' on' : ''}" href="#/lab/sim${pair}/xray">${T('X-Ray', 'Raio-X')}</a></div>`;
  if (tab === 'xray') {
    M(`<h1>${T('Simulator', 'Simulador')}</h1>${tabs}<div id="xr"><p class="mu">${T('Loading analytics…', 'Carregando análises…')}</p></div>`);
    if (xrayInto) await xrayInto(q.a, q.b);
    return;
  }
  const divs = [...new Set(S.fg.map(f => f.div))].sort();
  M(`<h1>${T('Simulator', 'Simulador')}</h1>${tabs}<div class="ctl"><label>${T('Mode', 'Modo')}<select id="sm"><option value="cur">${T('Current form (now)', 'Momento atual')}</option><option value="peak">${T('Career peak (all-time)', 'Pico da carreira (histórico)')}</option></select></label>
  <label>${T('Rating scope', 'Escopo da nota')}<select id="sd"><option value="ALL">${T('General (all fights)', 'Geral (todas as lutas)')}</option>${divs.map(d => `<option>${esc(d)}</option>`).join('')}</select></label>
  <label>${T('Scheduled Rounds', 'Duração / Rounds')}<select id="srds"><option value="3">${T('3 Rounds (15 min)', '3 Rounds (15 min)')}</option><option value="5">${T('5 Rounds (25 min — Title / Main)', '5 Rounds (25 min — Cinturão / Main)')}</option></select></label>
  <label>${T('Cage / Environment', 'Octógono / Ambiente')}<select id="se"><option value="std">${T('Standard 30ft Octagon', 'Octógono Padrão (30 pés)')}</option><option value="apex">${T('Apex 25ft Cage (-30% area)', 'Octógono Apex (25 pés, -30% área)')}</option><option value="alt">${T('High Altitude (>1,500m)', 'Altitude Elevada (>1.500m)')}</option></select></label></div>${pick(q, 'a')}<div class="acts" style="justify-content:center;margin:.2rem 0"><button id="swp" type="button">⇄ ${T('Swap A / B', 'Inverter A / B')}</button></div>${pick(q, 'b')}<div id="out"></div>`);
  $('#sm').value = q.m; $('#sd').value = q.d; $('#se').value = q.env; $('#srds').value = String(q.rds);
  $('#sm').onchange = e => { q.m = e.target.value; vSim(); };
  $('#sd').onchange = e => { q.d = e.target.value; vSim(); };
  $('#se').onchange = e => { q.env = e.target.value; vSim(); };
  $('#srds').onchange = e => { q.rds = +e.target.value; vSim(); };
  $('#swp').onclick = () => { const t = q.a; q.a = q.b; q.b = t; vSim(); };
  $('#out').innerHTML = simOut(q);
  const sb = $('#shr'); if (sb) sb.onclick = shareCard;
  $('#m').oninput = e => {
    const i = e.target.closest('[data-q]'); if (!i) return;
    const s = i.dataset.q, t = i.value.toLowerCase().trim();
    $('#r' + s).innerHTML = t ? [...S.F.values()].filter(f => (f.name + ' ' + f.nick).toLowerCase().includes(t)).slice(0, 6).map(f => `<button data-pk="${s}:${f.id}"><span>${esc(f.name)}</span><span class="mu">${esc(f.record)}</span></button>`).join('') : '';
  };
  $('#m').onclick = e => {
    const k = e.target.closest('[data-pk]'), c = e.target.closest('[data-clr]');
    if (k) { const [s, id] = k.dataset.pk.split(':'); q[s] = id; vSim(); }
    else if (c) { q[c.dataset.clr] = ''; vSim(); }
  };
}

export function models(q, p) {
  if (q.m !== 'cur') return `<p class="mu sm">${T('The stats model is available in "Current form" mode.', 'O modelo de estatísticas está disponível no modo "Momento atual".')}</p>`;
  const R = lab(); if (!R || R.none) return '';
  const st = pre().st, a = st.get(q.a), b = st.get(q.b); if (!a || !b) return '';
  const sameDiv = q.d && q.d !== 'ALL' && !NONSTD.has(q.d);
  const md = sameDiv ? {wA: DIV_LBS[q.d] || lbsOf(q.a), wB: DIV_LBS[q.d] || lbsOf(q.b), diffLbs: 0, diffKg: 0, pts: 0, mu: 0} : massDelta(q.a, q.b);
  const pdA = physDecay(q.a), pdB = physDecay(q.b);
  const today = new Date().toISOString().slice(0, 10), fa = feat(a, q.a, today), fb = feat(b, q.b, today);
  const xx = fa.map((v, i) => v == null || fb[i] == null ? 0 : v - fb[i]);
  const xE = [...xx];
  xE[0] += ((pdB.pen - pdA.pen) * 0.85 + md.pts) / 400;
  const xS = [...xx];
  xS[0] += (Math.max(0, pdB.pen - 110) - Math.max(0, pdA.pen - 110)) * 0.65 / 400;
  const ps0 = Math.min(1 - 1e-6, Math.max(1e-6, predLR(R.mF, {x: xS})));
  const ps = sg(Math.log(ps0 / (1 - ps0)) + md.mu), pe = predLR(R.mE, {x: xE}), bl = (p + ps) / 2, m = k => R.M.find(x => x.n === k).ll.toFixed(3);
  const row = (n, k, v) => `<div class="sr"><span style="color:var(--gd)">${pc(v)}</span><span class="lb">${n}${R.best === k ? ' ★' : ''}</span><span style="color:var(--cb)">${pc(1 - v)}</span></div>`;
  return `<h2>${T('Models compared', 'Modelos comparados')}</h2><div class="card" style="padding:.8rem 1.1rem">${row('Elo', 'Elo', pe)}${row('WHR', 'WHR', p)}${row(T('Stats model', 'Modelo de estatísticas'), 'Stats', ps)}${row(T('Blend', 'Combinado'), 'Blend', bl)}<p class="mu sm">${T('★ = model pre-selected in the internal validation period', '★ = modelo pré-selecionado no período interno de validação')} (Elo ${m('Elo')}, WHR ${m('WHR')}, ${T('stats', 'estatísticas')} ${m('Stats')}, ${T('blend', 'combinado')} ${m('Blend')}). ${T('Details in the Lab tab.', 'Detalhes na aba Lab.')}</p></div>`;
}
