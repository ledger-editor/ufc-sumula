/* js/views/studio.js — Fase 2 (ES Modules). Estúdio (registra window.XV.studio, window.XP, window.XCARD). */
import { $, M, S, T, U, YR, av, esc, fmt, mid, name, photoOf, saveMe } from '../state.js';
import { fetchJson } from '../data.js';
import { CANONICAL_PARAMS, STD, cls, divOf, fightHome, fmapAll, getE, isDivElig, pc, physDecay, pre, scope, wearIdx, whr } from '../models.js';
import { isOnRoster } from '../ui.js';
import { XEXP } from '../export.js';

/* Gancho da Fase 3: deixa o roteador escolher a aba do Estúdio antes de
   abrir a tela (Cards / Cruzador / Máquina do Tempo / Viradas). Atribuído
   pelo IIFE abaixo; o binding é vivo (ESM). */
export let setStudioTab = null;

export function homeD(r) { const f = fmapAll().get(r.fid); if (!f) return 0; const h = fightHome(f); return !h ? 0 : (mid((h === 'a' ? f.a : f.b).id) === r.ix ? 1 : -1); }

export const wearD = r => { const m = wearIdx(); return (m.get(r.fid + '|' + r.ix) || 0) - (m.get(r.fid + '|' + r.iy) || 0); };

/* ======== MÓDULO ESTÚDIO: Cruzador, Cards Científicos, Máquina do tempo e Viradas ======== */
(function() {
  const Z = {tab:'cards', v:'reach', T:3, side:'more', div:'ALL', sub:'all', met:'win', e3:1, from:2010, tests:new Set(), a:'', b:'', t:'', fl:new Set(), cards:null, live:null, cb:null, lm:null, cdiv:'ALL', csort:0};
  const sum = a => a.reduce((x, y) => x + y, 0), nm = id => S.F.get(id)?.name || id;
  const erf = x => { const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + .3275911 * x); return s * (1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-x * x)); };
  const pval = z => 2 * (1 - .5 * (1 + erf(Math.abs(z) / Math.SQRT2)));
  const wil = (k, n) => { if (!n) return [0, 1]; const z = 1.96, p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), a = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)); return [(c - a) / d, (c + a) / d]; };
  const ppf = v => (v * 100).toFixed(1) + '%', sg2 = v => (v >= 0 ? '+' : '') + v.toFixed(1);
  const prevLoad = window.XLOAD;
  window.XLOAD = async () => {
    if (prevLoad) await prevLoad();
    const [c, l] = await Promise.all([fetchJson('cards'), fetchJson('live')]);
    Z.cards = c && c.cards; Z.live = l && l.fights; Z.lm = l && l.model; Z.cb = l && l.comebacks;
  };
  const fmap = () => Z._fm || (Z._fm = new Map(S.fg.map(f => [f.id, f])));

  const VARS = () => [
    {k:'reach', l:T('Reach', 'Envergadura'), u:T('inches', 'polegadas'), f:r => r.x[3] * 10, T:3, s:1},
    {k:'height', l:T('Height', 'Altura'), u:T('inches', 'polegadas'), f:r => r.x[4] * 10, T:3, s:1},
    {k:'age', l:T('Age', 'Idade'), u:T('years', 'anos'), f:r => r.x[2] * 10, T:3, s:1},
    {k:'stance', l:T('Southpaw vs orthodox', 'Canhoto vs destro'), u:'', f:r => r.x[5], T:1, bin:true},
    {k:'exp', l:T('Experience (ratio of fights)', 'Experiência (razão de lutas)'), u:'×', f:r => r.x[1], tf:Math.log, T:2, s:.5},
    {k:'lay', l:T('Time off', 'Tempo parado'), u:T('years', 'anos'), f:r => r.x[6], T:1, s:.5},
    {k:'form', l:T('Recent form (last 3 fights)', 'Fase recente (últimas 3 lutas)'), u:T('wins/3', 'vitórias/3'), f:r => r.x[7], T:.34, s:.01},
    {k:'elo', l:T('Elo gap (control check)', 'Diferença de Elo (teste de controle)'), u:T('points', 'pontos'), f:r => r.x[0] * 400, T:100, s:10},
    {k:'home', l:T('Fighting at home vs away', 'Lutando em casa vs. visitante'), u:'', f:r => homeD(r), T:1, bin:true},
    {k:'wear', l:T('Mileage: head strikes absorbed before the fight', 'Milhagem: golpes na cabeça acumulados antes da luta'), u:T('strikes', 'golpes'), f:r => wearD(r), T:200, s:50}
  ];
  const slope = pop => {
    let c = Math.LN10; if (pop.length < 50) return c;
    for (let i = 0; i < 14; i++) {
      let g = 0, h = 0;
      for (const [x, y] of pop) { const p = 1 / (1 + Math.exp(-c * x)); g += (y - p) * x; h += p * (1 - p) * x * x; }
      if (!h) break; const d = g / h; c += d; if (Math.abs(d) < 1e-6) break;
    }
    return c;
  };
  function cross() {
    const V = VARS().find(v => v.k === Z.v), thr = V.tf ? V.tf(Z.T) : Z.T, fm = fmap(), q = [], base = [], bko = [], pop = [];
    for (const r of pre().rows) {
      if (Z.e3 && (r.nx < 3 || r.ny < 3)) continue;
      const f = fm.get(r.fid); if (!f || +f.date.slice(0, 4) < Z.from || (Z.div !== 'ALL' && f.div !== Z.div)) continue;
      const m = cls(f.method), fin = m === 'KO' || m === 'SUB';
      if (Z.met === 'win' && !(Z.sub === 'all' || (Z.sub === 'fin' && fin) || (Z.sub === 'ko' && m === 'KO') || (Z.sub === 'sub' && m === 'SUB') || (Z.sub === 'dec' && m === 'DEC') || (Z.sub === 'spl' && /split|majority/i.test(f.method || '')))) continue;
      const koX = r.y === 0 && m === 'KO' ? 1 : 0, koY = r.y === 1 && m === 'KO' ? 1 : 0; if (Z.met === 'kol') bko.push(koX, koY);
      base.push(fin ? 1 : 0); pop.push([r.x[0], r.y]);
      let d = V.f(r); if (Z.side === 'less' && !V.bin) d = -d;
      if (d >= thr) q.push({y:r.y, e0:r.x[0] * 400, fin:fin ? 1 : 0, ko:koX, date:r.date});
      else if (d <= -thr) q.push({y:1 - r.y, e0:-r.x[0] * 400, fin:fin ? 1 : 0, ko:koY, date:r.date});
    }
    const key = JSON.stringify([Z.v, Z.T, Z.side, Z.div, Z.sub, Z.met, Z.e3, Z.from]); Z.tests.add(key);
    const n = q.length, K = Z.tests.size, res = {n, K, V, base:Z.met === 'kol' ? bko.length : base.length};
    if (Z.met === 'kol') {   /* risco de sofrer KO/TKO DESCONTADA a força: esperado = (parte das derrotas que termina em KO) x (1 - chance de vitória pelo Elo) */
      const cal = slope(pop), E = q.map(r => 1 / (1 + Math.exp(-cal * r.e0 / 400))), k = sum(q.map(r => r.ko)), kap = 2 * sum(bko) / Math.max(bko.length, 1), pk = E.map(e => kap * (1 - e)), Es = sum(pk), Vr = sum(pk.map(p => p * (1 - p)));
      Object.assign(res, {cal:cal / Math.LN10, k, rate:n ? k / n : 0, ci:wil(k, n), exp:n ? Es / n : 0, basel:sum(bko) / Math.max(bko.length, 1), diff:n ? (k - Es) / n : 0, se:n ? Math.sqrt(Vr) / n : 0, z:Vr ? (k - Es) / Math.sqrt(Vr) : 0});
      res.p = Vr ? pval(res.z) : 1;
      return res;
    }
    if (Z.met === 'fin') {
      const k = sum(base.length ? q.map(r => r.fin) : []), b = sum(base), N = base.length, p1 = k / Math.max(n, 1), p2 = b / Math.max(N, 1), pp = (k + b) / (n + N || 1), se = Math.sqrt(pp * (1 - pp) * (1 / Math.max(n, 1) + 1 / Math.max(N, 1)));
      Object.assign(res, {rate:p1, ci:wil(k, n), basel:p2, diff:p1 - p2, z:se ? (p1 - p2) / se : 0, p:se ? pval((p1 - p2) / se) : 1, se});
      return res;
    }
    const cal = slope(pop), E = q.map(r => 1 / (1 + Math.exp(-cal * r.e0 / 400))), k = sum(q.map(r => r.y)), Es = sum(E), Vr = sum(E.map(e => e * (1 - e)));
    Object.assign(res, {cal:cal / Math.LN10, k, rate:n ? k / n : 0, ci:wil(k, n), exp:n ? Es / n : 0, diff:n ? (k - Es) / n : 0, se:n ? Math.sqrt(Vr) / n : 0, z:Vr ? (k - Es) / Math.sqrt(Vr) : 0, p0:n ? pval((k - n / 2) / Math.sqrt(n / 4)) : 1});
    res.p = Vr ? pval(res.z) : 1;
    return res;
  }
  function zres() {
    const el = $('#zr'); if (!el) return;
    const r = cross(), pct = Z.met === 'fin' || Z.met === 'kol';
    if (r.n < 30) return el.innerHTML = `<div class="card" style="padding:.8rem 1.1rem"><p class="dn">${T(`Only ${r.n} fights match: too few to conclude anything.`, `Só ${r.n} lutas atendem: pouco para concluir qualquer coisa.`)}</p></div>`;
    const al = .05 / r.K, sig = r.p < al, weak = !sig && r.p < .05, row = (l, v) => `<div class="sr" style="grid-template-columns:1fr auto"><span class="mu">${l}</span><b>${v}</b></div>`;
    const verdict = sig ? T(`Evidence of an effect (p = ${r.p.toFixed(4)}).`, `Há evidência de efeito (p = ${r.p.toFixed(4)}).`) : weak ? T(`Weak signal (p = ${r.p.toFixed(3)}).`, `Sinal fraco (p = ${r.p.toFixed(3)}).`) : T(`No evidence of an effect (p = ${r.p.toFixed(2)}).`, `Sem evidência de efeito (p = ${r.p.toFixed(2)}).`);
    el.innerHTML = `<div class="card" style="padding:.9rem 1.1rem"><b>${sig ? '● ' : ''}${verdict}</b>
    ${row(T('Fights matched', 'Lutas encontradas'), r.n.toLocaleString(S.pt ? 'pt-BR' : 'en-US'))}
    ${pct ? row((Z.met === 'kol' ? T('KO/TKO loss rate', 'Taxa de derrota por KO/TKO') : T('Finish rate', 'Taxa de finalização')), `${ppf(r.rate)} (${ppf(r.ci[0])} – ${ppf(r.ci[1])})`) + (Z.met === 'kol' ? row(T('Expected given Elo', 'Esperado dado o Elo'), ppf(r.exp)) : '') + row(T('Difference', 'Diferença'), `${sg2(r.diff * 100)} pp`)
          : row(T('Win rate', 'Taxa de vitória'), `${ppf(r.rate)} (${ppf(r.ci[0])} – ${ppf(r.ci[1])})`) + row(T('Expected from Elo', 'Esperado pelo Elo'), ppf(r.exp)) + row(T('Above expectation', 'Acima do esperado'), `<span style="color:${r.diff >= 0 ? 'var(--win)' : 'var(--loss)'}">${sg2(r.diff * 100)} pp</span>`)}</div>`;
  }
  function tCross() {
    const Vs = VARS(), V = Vs.find(v => v.k === Z.v), dv = [...new Set(S.fg.map(f => f.div))].sort();
    const op = (a, v) => a.map(([k, l]) => `<option value="${k}"${String(k) === String(v) ? ' selected' : ''}>${l}</option>`).join('');
    return `<div class="ctl"><label>${T('Trait', 'Característica')}<select data-zf="v">${op(Vs.map(v => [v.k, v.l]), Z.v)}</select></label>
    ${V.bin ? '' : `<label>${T('Gap of at least', 'Diferença mínima')} (${V.u})<input data-zf="T" type="number" step="${V.s || 1}" min="0" value="${Z.T}"></label><label>${T('Side analysed', 'Lado analisado')}<select data-zf="side">${op([['more', T('The higher value', 'O maior valor')], ['less', T('The lower value', 'O menor valor')]], Z.side)}</select></label>`}
    <label>${T('Outcome', 'Desfecho')}<select data-zf="met">${op([['win', T('That side wins', 'Esse lado vence')], ['fin', T('Fight ends by finish', 'Luta termina em finalização')], ['kol', T('That side is stopped by KO/TKO', 'Esse lado sofre KO/TKO')]], Z.met)}</select></label>
    ${Z.met === 'win' ? `<label>${T('Method', 'Método')}<select data-zf="sub">${op([['all', T('Any', 'Qualquer')], ['fin', T('Finish', 'Finalização')], ['ko', 'KO/TKO'], ['sub', T('Submission', 'Finalização por chave')], ['dec', T('Decision', 'Decisão')], ['spl', T('Split decision', 'Decisão dividida')]], Z.sub)}</select></label>` : ''}
    <label>${T('Division', 'Divisão')}<select data-zf="div">${op([['ALL', T('All', 'Todas')], ...dv.map(d => [d, d])], Z.div)}</select></label>
    <label>${T('From year', 'A partir do ano')}<input data-zf="from" type="number" min="1993" value="${Z.from}"></label></div><div class="xrow"><span class="xbar" data-xk="el:#zr" data-xt="${T('Cross-tab: tested hypothesis', 'Cruzador: hipótese testada')}"></span></div><div id="zr"></div>`;
  }

  /* ================= 2) CARDS CIENTÍFICOS ================= */
  const TIER = o => o >= 93 ? ['legend', T('Legend', 'Lenda')] : o >= 89 ? ['elite', T('Elite', 'Elite')] : o >= 82 ? ['gold', T('Contender', 'Contender')] : o >= 74 ? ['silver', T('Veteran', 'Veterano')] : ['bronze', T('Prospect', 'Prospecto')];
  const AK = ['tro', 'def', 'lut', 'sub', 'peg', 'car'], AL = () => ({tro:T('STR', 'TRO'), def:T('DEF', 'DEF'), lut:T('WRE', 'LUT'), sub:'SUB', peg:T('PWR', 'PEG'), car:T('CAR', 'CAR')});
  const CC = {legend:['#fff2a8', '#e0a800'], elite:['#ffe484', '#c9920e'], gold:['#f3d27a', '#a67c1e'], silver:['#e6ebf2', '#8e98a8'], bronze:['#e0a877', '#8a5428']};
  /* divisões do card (cards.json v3: c[9], atual primeiro); cai para o grupo antigo c[7] */
  const cDivs = c => Array.isArray(c[9]) && c[9].length ? c[9] : (c[7] === 'ALL' ? [] : [c[7]]);
  const cLabel = c => (cDivs(c).join(' · ') || T('All divisions', 'Todas as divisões')) + (c[8] != null && c[8] < 4 ? ` · ${c[8]} ${T(c[8] === 1 ? 'UFC fight' : 'UFC fights', c[8] === 1 ? 'luta no UFC' : 'lutas no UFC')} (${T('provisional', 'provisório')})` : '');
  function cardHtml(id) {
    const c = Z.cards && Z.cards[id], p = S.F.get(id); if (!c || !p) return '';
    const t = TIER(c[0]), L = AL();
    return `<div class="fc ${t[0]}"><div class="fct"><div class="fco">${c[0]}<small>${T('OVR', 'GER')}</small><em>${t[1]}</em></div>${av(id, p.name, 'big')}</div><div class="fcn">${esc(p.name)}</div><div class="fcd">${esc(cLabel(c))}${p.country ? ` • ${esc(p.country)}` : ''}</div>
    ${AK.map((k, i) => `<div class="fca"><b>${L[k]}</b><i><u style="width:${c[i + 1]}%"></u></i><span>${c[i + 1]}</span></div>`).join('')}<div class="fcf">SÚMULA UFC</div></div>`;
  }
  function radar(a, b) {
    const C = [Z.cards[a], b && Z.cards[b]].filter(Boolean), R = 90, cx = 120, cy = 115, L = AL();
    const pt = (i, v) => { const g = -Math.PI / 2 + i * Math.PI / 3; return [cx + R * v / 99 * Math.cos(g), cy + R * v / 99 * Math.sin(g)]; };
    const poly = (c, col) => `<polygon points="${AK.map((_, i) => pt(i, c[i + 1]).join(',')).join(' ')}" fill="${col}" fill-opacity=".25" stroke="${col}" stroke-width="2"/>`;
    return `<svg class="rdr" viewBox="0 0 240 230">${[.33, .66, 1].map(s => `<polygon points="${AK.map((_, i) => pt(i, 99 * s).join(',')).join(' ')}" fill="none" stroke="var(--ln)"/>`).join('')}${AK.map((k, i) => { const [x, y] = pt(i, 112); return `<text x="${x}" y="${y + 4}" text-anchor="middle" font-size="11" fill="var(--mu)">${L[k]}</text>`; }).join('')}${poly(C[0], '#f5c518')}${C[1] ? poly(C[1], '#6c8cff') : ''}</svg>`;
  }
  function cardImg(id) {
    const c = Z.cards[id], p = S.F.get(id), t = TIER(c[0]), [c1, c2] = CC[t[0]], F = '"Big Shoulders Display",Impact,"Arial Narrow",sans-serif', L = AL();
    const cv = document.createElement('canvas'); cv.width = 900; cv.height = 1260; const x = cv.getContext('2d');
    const fin = () => cv.toBlob(b => {
      const f = new File([b], 'card-' + (p.name || id).replace(/\W+/g, '-') + '.png', {type:'image/png'});
      if (navigator.canShare && navigator.canShare({files:[f]})) navigator.share({files:[f]}).catch(() => {});
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = f.name; a.click(); }
    });
    const g = x.createLinearGradient(0, 0, 900, 1260); g.addColorStop(0, c1); g.addColorStop(1, c2);
    x.fillStyle = '#090a0d'; x.fillRect(0, 0, 900, 1260);
    const oct = (cx, cy, r) => { x.beginPath(); for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + i * Math.PI / 4; x[i ? 'lineTo' : 'moveTo'](cx + r * Math.cos(a), cy + r * Math.sin(a)); } x.closePath(); };
    x.fillStyle = g; x.beginPath(); x.moveTo(60, 0); x.lineTo(840, 0); x.lineTo(900, 60); x.lineTo(900, 1200); x.lineTo(840, 1260); x.lineTo(60, 1260); x.lineTo(0, 1200); x.lineTo(0, 60); x.closePath(); x.fill();
    x.fillStyle = '#14110a'; x.textAlign = 'left'; x.font = `900 230px ${F}`; x.fillText(String(c[0]), 70, 260);
    x.font = `800 44px ${F}`; x.fillText(T('OVR', 'GER'), 78, 320); x.font = `800 40px ${F}`; x.fillText(t[1].toUpperCase(), 78, 372);
    const draw = img => {
      x.save(); oct(650, 250, 170); x.clip(); x.fillStyle = '#f3efe2'; x.fillRect(470, 70, 360, 360);
      if (img) x.drawImage(img, 470, 70, 360, 360);
      else { x.fillStyle = '#14110a'; x.textAlign = 'center'; x.font = `800 150px ${F}`; x.fillText(p.name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase(), 650, 300); }
      x.restore(); x.strokeStyle = '#14110a'; x.lineWidth = 10; oct(650, 250, 170); x.stroke();
      x.fillStyle = '#14110a'; x.textAlign = 'left'; let fs = 96; x.font = `900 ${fs}px ${F}`;
      while (x.measureText(p.name.toUpperCase()).width > 760 && fs > 40) { fs -= 4; x.font = `900 ${fs}px ${F}`; }
      x.fillText(p.name.toUpperCase(), 70, 540);
      x.font = '500 34px Archivo,Arial,sans-serif'; x.globalAlpha = .7; { const lb = cLabel(c); let fz = 34; x.font = `500 ${fz}px Archivo,Arial,sans-serif`; while (x.measureText(lb).width > 760 && fz > 18) { fz -= 2; x.font = `500 ${fz}px Archivo,Arial,sans-serif`; } x.fillText(lb, 72, 592); } x.globalAlpha = 1;
      AK.forEach((k, i) => {
        const y = 700 + i * 80; x.font = `800 50px ${F}`; x.fillText(L[k], 70, y);
        x.fillStyle = 'rgba(0,0,0,.18)'; x.fillRect(220, y - 34, 520, 30);
        x.fillStyle = '#14110a'; x.fillRect(220, y - 34, 520 * c[i + 1] / 99, 30);
        x.textAlign = 'right'; x.font = `900 56px ${F}`; x.fillText(String(c[i + 1]), 830, y); x.textAlign = 'left';
      });
      x.globalAlpha = .55; x.font = `800 34px ${F}`; x.fillText('SÚMULA UFC', 70, 1200); x.globalAlpha = 1; fin();
    };
    const im = photoOf(id);
    if (im) { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => draw(i); i.onerror = () => draw(null); i.src = im; }
    else draw(null);
  }
  function upPhoto(id, file) {
    const r = new FileReader();
    r.onload = () => {
      const i = new Image();
      i.onload = () => {
        const c = document.createElement('canvas'), s = Math.min(i.width, i.height);
        c.width = c.height = 192; c.getContext('2d').drawImage(i, (i.width - s) / 2, (i.height - s) / 2, s, s, 0, 0, 192, 192);
        S.me.ph[id] = c.toDataURL('image/jpeg', .8); saveMe(); draw();
      };
      i.src = r.result;
    };
    r.readAsDataURL(file);
  }
  const slot = (s, lbl, only) => {
    const id = Z[s], p = S.F.get(id);
    return `<div class="card" style="padding:.8rem 1rem"><div class="mu sm">${lbl}</div>${p ? `<div class="sel">${av(id, p.name, 'sm')}<b>${esc(p.name)}</b><button data-zc="${s}">×</button></div>` : `<input data-zq="${s}:${only}" type="search" placeholder="${T('Search a fighter…', 'Buscar lutador…')}"><div class="res" id="zs${s}"></div>`}</div>`;
  };
  function tCards() {
    if (!Z.cards) return `<p class="empty">${T('cards.json not found.', 'cards.json não encontrado.')}</p>`;
    const L = AL(), cdivs = [...new Set(Object.values(Z.cards).flatMap(c => cDivs(c)))].filter(d => !['Catch Weight', 'Open Weight', 'Outros'].includes(d)).sort();
    const sOpts = [[0, T('Overall (OVR)', 'Geral (GER)')], ...AK.map((k, i) => [i + 1, L[k]])];
    const topList = Object.entries(Z.cards).filter(([id, c]) => Z.cdiv === 'ALL' || cDivs(c).includes(Z.cdiv)).sort((x, y) => y[1][Z.csort] - x[1][Z.csort] || y[1][0] - x[1][0]).slice(0, 50);
    let h = `<p class="mu sm">${T('Scientific FIFA-style attributes on a full 48–98 scale: z-score by division, strength of schedule (rival ELO), Bayesian shrinkage and title equity. They are a retrospective career-to-date snapshot, not what was known before each past fight. The overall is calibrated against the whole population, so every grade from 48 to 98 is occupied and the best and worst are real extremes, not caps.', 'Atributos científicos estilo FIFA em escala cheia de 48 a 98: z-score por divisão, força do calendário (ELO dos rivais), encolhimento bayesiano e currículo de cinturão. São um retrato retrospectivo da carreira até hoje, não o que se sabia antes de cada luta passada. O overall é calibrado contra a população inteira, então toda nota de 48 a 98 é ocupada e o melhor e o pior são extremos de verdade, não tetos.')}</p><div class="xs">${slot('a', T('Fighter A', 'Lutador A'), 'c')}${slot('b', T('Compare with (optional)', 'Comparar com (opcional)'), 'c')}</div>`;
    if (Z.a && !Z.cards[Z.a]) h += `<p class="dn sm">${T('This fighter has no card yet (no UFC fight with recorded statistics).', 'Este lutador ainda não tem card (nenhuma luta no UFC com estatísticas registradas).')}</p>`;
    if (Z.a && Z.cards[Z.a]) {
      h += `<div class="xs"><div>${cardHtml(Z.a)}</div>${Z.b && Z.cards[Z.b] ? `<div>${cardHtml(Z.b)}</div>` : ''}</div>${radar(Z.a, Z.b && Z.cards[Z.b] ? Z.b : null)}
      <div class="acts" style="margin-top:.8rem"><button data-zimg="${Z.a}">${T('Share card as image', 'Compartilhar card como imagem')}</button><label class="btn">${T('Add photo', 'Adicionar foto')}<input type="file" accept="image/*" data-zph="${Z.a}" hidden></label><a class="btn" href="#/fighter/${Z.a}">${T('Open profile', 'Abrir ficha')}</a></div>`;
      if (Z.b && Z.cards[Z.b]) h += `<div class="acts"><button data-zimg="${Z.b}">${T('Share B as image', 'Compartilhar o B como imagem')}</button></div>`;
    }
    h += `<h2>${T('Card leaderboard', 'Ranking de Cards')}</h2><div class="ctl">
    <label>${T('Division', 'Divisão')}<select data-zcf="cdiv"><option value="ALL"${Z.cdiv === 'ALL' ? ' selected' : ''}>${T('All divisions', 'Todas as divisões')}</option>${cdivs.map(d => `<option${d === Z.cdiv ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
    <label>${T('Sort by attribute', 'Ordenar por atributo')}<select data-zcf="csort">${sOpts.map(([v, l]) => `<option value="${v}"${v === Z.csort ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <div>${topList.map(([id, c], i) => { const t = TIER(c[0]); return `<div class="card rk" style="cursor:pointer" data-zp="a:${id}"><span class="ring"><span>${i + 1}</span></span><span class="nm">${esc(nm(id))}<small>${esc(c[7])} • ${t[1]} \vert{}${AK.map((k, j) => `${L[k]} ${c[j + 1]}`).join(' · ')}</small></span><span class="rt">${c[Z.csort]}<small>${Z.csort === 0 ? T('OVR', 'GER') : sOpts[Z.csort][1]}</small></span></div>`; }).join('')}</div>`;
    return h;
  }

  /* ================= 3) MÁQUINA DO TEMPO ("E SE?" — REALIDADE ALTERNATIVA + INVERSÃO HISTÓRICA) ================= */
  function altPoolAt(E, dv, dtStr, selfId) {
    const tMs = Date.parse(dtStr), winLo = tMs - 1.5 * YR, winHi = tMs + 1.2 * YR;
    const cands = [];
    for (const [id, nodes] of E.N) {
      if (id === selfId) continue;
      let best = null, bestDiff = Infinity;
      for (const n of nodes) {
        if (n.dv !== dv) continue;
        const nt = Date.parse(n.dt);
        if (nt < winLo || nt > winHi) continue;
        const df = Math.abs(nt - tMs);
        if (df < bestDiff) { bestDiff = df; best = n; }
      }
      if (best) cands.push({id, r: best.r, dt: best.dt});
    }
    // Se a data ultrapassar a data atual da base, usa o plantel ativo atual da divisão
    if (cands.length < 6) {
      const seen = new Set(cands.map(c => c.id));
      for (const x of E.rows) {
        if (x.id === selfId || seen.has(x.id)) continue;
        if (!isDivElig(x.id, dv, false, x.n)) continue;
        if (S.ros && !isOnRoster(x.id)) continue;
        const pd = physDecay(x.id);
        cands.push({id: x.id, r: x.ln.r - pd.pen / U, dt: x.last});
      }
    }
    return cands.sort((a, b) => b.r - a.r);
  }

  function champAt(E, dv, dtStr) {
    for (let i = E.rg.length - 1; i >= 0; i--) {
      const r = E.rg[i];
      if (r.div === dv && r.start <= dtStr && (!r.end || r.end >= dtStr)) return r.id;
    }
    return null;
  }

  function agePenAt(id, dv, dtStr) {
    const p = S.F.get(id);
    if (!p || !p.DOB) return 0;
    const dob = Date.parse(p.DOB);
    if (isNaN(dob)) return 0;
    const age = (Date.parse(dtStr) - dob) / YR;
    const age0 = (dv === 'Light Heavyweight' || dv === 'Heavyweight') ? 37 : 35;
    if (age <= age0) return 0;
    const da = age - age0;
    return Math.min(480, 8.5 * da + 1.85 * da * da);
  }

  function runAltTimeline(id, dv, nFights) {
    const E = getE('ALL'), rm = E.RM.get(id), p = S.F.get(id), an = S.an?.fighters?.[id] || {};
    if (!rm || !p) return null;
    const startDt = rm.last || '2025-01-01';
    const startMs = Date.parse(startDt);
    const wasChamp = champAt(E, dv, startDt) === id;
    const finR = an.fin ?? 0.52, koSh = (an.w && (an.w[0] + an.w[1]) > 0) ? an.w[0] / (an.w[0] + an.w[1]) : 0.58;
    const baseR = rm.ln.r;

    // Pré-calcula o pool de rivais reais de cada janela temporal (a cada ~8 meses)
    const steps = [];
    for (let k = 1; k <= nFights; k++) {
      const dt = new Date(startMs + k * 245 * 864e5).toISOString().slice(0, 10);
      const pool = altPoolAt(E, dv, dt, id);
      const realChamp = champAt(E, dv, dt);
      const agePen = agePenAt(id, dv, dt);
      steps.push({k, dt, pool, realChamp, agePen});
    }

    const pickOpp = (step, isChamp, streak, fought) => {
      const pool = step.pool;
      if (!pool.length) return null;
      if (!isChamp && streak >= 1 && step.realChamp && step.realChamp !== id && !fought.has(step.realChamp)) {
        const chObj = pool.find(x => x.id === step.realChamp);
        if (chObj) return {...chObj, role: 'title'};
      }
      const tier = isChamp ? pool.slice(0, 5) : streak >= 1 ? pool.slice(0, 6) : pool.slice(3, 12);
      const avail = tier.filter(x => !fought.has(x.id));
      const pickFrom = avail.length ? avail : (pool.filter(x => !fought.has(x.id)).slice(0, 5));
      const chosen = pickFrom.length ? pickFrom[Math.floor(Math.random() * Math.min(3, pickFrom.length))] : pool[0];
      const role = isChamp ? 'def' : (chosen.id === step.realChamp ? 'title' : 'cont');
      return {...chosen, role};
    };

    const simOne = (recordChronicle) => {
      let curR = baseR, isChamp = wasChamp, streak = rm.w > 0 ? 1 : 0;
      let wins = 0, losses = 0, defs = 0, wonBelt = wasChamp;
      const fought = new Set(), log = [];
      for (const st of steps) {
        const opp = pickOpp(st, isChamp, streak, fought);
        if (!opp) break;
        fought.add(opp.id);
        const effR = curR - st.agePen / U;
        const pWin = 1 / (1 + Math.exp(-(effR - opp.r) / 1.15));
        const won = Math.random() < pWin;
        const mth = Math.random() < finR ? (Math.random() < koSh ? 'KO/TKO' : T('Submission', 'Finalização')) : T('Decision', 'Decisão');
        const rd = mth === T('Decision', 'Decisão') ? ((isChamp || opp.role === 'title') ? 5 : 3) : (1 + Math.floor(Math.random() * 3));
        const roleBefore = isChamp ? 'def' : (opp.role === 'title' ? 'title' : 'cont');
        if (won) {
          wins++; streak = streak > 0 ? streak + 1 : 1;
          curR += 0.22 * (1 - pWin);
          if (isChamp) defs++;
          else if (opp.role === 'title') { isChamp = true; wonBelt = true; }
        } else {
          losses++; streak = streak < 0 ? streak - 1 : -1;
          curR -= 0.26 * pWin;
          if (isChamp) isChamp = false;
        }
        if (recordChronicle) {
          log.push({dt: st.dt, oppId: opp.id, oppR: Math.round(1500 + U * opp.r), myR: Math.round(1500 + U * effR), pWin, won, mth, rd, role: roleBefore});
        }
      }
      return {wins, losses, defs, wonBelt, endedChamp: isChamp, unbeaten: losses === 0, log};
    };

    // 1.000 Universos Paralelos (Monte Carlo)
    const N_U = 1000;
    let sumW = 0, sumL = 0, sumDef = 0, cntChamp = 0, cntEndChamp = 0, cntUnb = 0;
    const oppThreat = new Map();
    for (let u = 0; u < N_U; u++) {
      const r = simOne(u === 0);
      sumW += r.wins; sumL += r.losses; sumDef += r.defs;
      if (r.wonBelt) cntChamp++;
      if (r.endedChamp) cntEndChamp++;
      if (r.unbeaten) cntUnb++;
      if (u === 0) var sampleChronicle = r.log;
    }
    // Identifica os 3 rivais mais perigosos da divisão nessa janela
    for (const st of steps) {
      for (const o of st.pool.slice(0, 6)) {
        const effR = baseR - st.agePen / U;
        const pW = 1 / (1 + Math.exp(-(effR - o.r) / 1.15));
        const cur = oppThreat.get(o.id);
        if (!cur || pW < cur.pW) oppThreat.set(o.id, {id: o.id, pW, dt: st.dt, r: Math.round(1500 + U * o.r)});
      }
    }
    const toughest = [...oppThreat.values()].sort((a, b) => a.pW - b.pW).slice(0, 4);
    return {
      startDt, dv, nFights, wasChamp,
      avgW: (sumW / N_U).toFixed(1), avgL: (sumL / N_U).toFixed(1), avgDef: (sumDef / N_U).toFixed(1),
      pChamp: cntChamp / N_U, pEndChamp: cntEndChamp / N_U, pUnb: cntUnb / N_U,
      toughest, chronicle: sampleChronicle || []
    };
  }

  function tTm() {
    const mode = Z.tmode || 'alt', id = Z.t, p = S.F.get(id);
    const bt = (k, l) => `<button data-ztm="${k}" class="pk${mode === k ? ' on' : ''}">${l}</button>`;
    let h = `<div class="acts">${bt('alt', T('Alternate Career Reality (1,000 Universes)', 'Realidade Alternativa (1.000 Universos)'))}${bt('flip', T('Flip Historical Fights', 'Inverter Lutas Históricas'))}</div>`;

    if (mode === 'alt') {
      const dv = Z.tdiv || (id ? (divOf(id, true) || 'Lightweight') : 'Lightweight');
      const nF = Z.tn || 5;
      h += `<p class="mu sm">${T('Simulate what would happen if a fighter kept fighting (or returned) against the real top contenders and champions of their division at each point in time, with physiological aging and dynamic WHR.', 'Simule o que aconteceria se um lutador continuasse lutando contra os adversários e campeões reais daquela divisão em cada época, com envelhecimento fisiológico e WHR dinâmico.')}</p>
      ${slot('t', T('Choose a fighter (e.g. Khabib, GSP, Zabit, Anderson Silva…)', 'Escolha um lutador (ex.: Khabib, GSP, Zabit, Anderson Silva…)'), 'f')}`;
      if (p) {
        h += `<div class="ctl" style="margin-top:.6rem">
          <label>${T('Division in Alternate Reality', 'Divisão na Realidade Alternativa')}<select data-ztd="1">${STD.map(d => `<option value="${esc(d)}"${d === dv ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
          <label>${T('Next Fights to Simulate', 'Lutas Futuras a Simular')}<select data-ztn="1">${[3, 4, 5, 6, 8].map(n => `<option value="${n}"${n === nF ? ' selected' : ''}>${n} ${T('fights', 'lutas')}</option>`).join('')}</select></label>
        </div>
        <div class="acts"><button data-ztrun="1" class="pk on">${T('Simulate Another Universe', 'Simular Outro Universo')} ↻</button></div>`;
        const sim = runAltTimeline(id, dv, nF);
        if (sim) {
          const roleTag = r => r === 'def' ? `<span class="tag">${T('Title Defense', 'Defesa Cinturão')}</span>` : r === 'title' ? `<span class="tag">${T('Title Shot', 'Disputa Cinturão')}</span>` : `<span class="tag ros-out">Contender</span>`;
          h += `<div class="qpk-grid" style="grid-template-columns:repeat(auto-fit,minmax(135px,1fr))">
            <div class="qpk-stat"><small>${T('Champion Probability', 'Chance de Cinturão')}</small><b>${pc(sim.pChamp)}</b></div>
            <div class="qpk-stat"><small>${T('Projected Record', 'Cartel Médio')}</small><b>${sim.avgW}V – ${sim.avgL}D</b></div>
            <div class="qpk-stat"><small>${T('Avg Title Defenses', 'Média de Defesas')}</small><b>+${sim.avgDef}</b></div>
            <div class="qpk-stat"><small>${T('Unbeaten Run', 'Sair Invicto')}</small><b>${pc(sim.pUnb)}</b></div>
          </div>
          <h2>${T('Sample Alternate Timeline (Fight by Fight)', 'Crônica de 1 Universo Simulado (Luta a Luta)')}</h2>
          <div class="card" style="padding:.7rem 1rem">${sim.chronicle.map((c, idx) => `<div class="h" style="grid-template-columns:5.2rem 1fr auto">
            <span class="mu sm">${c.dt.slice(0, 7)}</span>
            <span><b class="${c.won ? 'up' : 'dn'}">${c.won ? (S.pt ? 'V' : 'W') : (S.pt ? 'D' : 'L')}</b> vs <a href="#/fighter/${c.oppId}"><b>${esc(nm(c.oppId))}</b></a> ${roleTag(c.role)}<br><span class="mu sm">${esc(c.mth)} R${c.rd} · ${T('Pre-fight win %', 'Chance pré-luta')}: ${pc(c.pWin)} (WHR ${c.myR} vs ${c.oppR})</span></span>
            <span class="mu sm" style="text-align:right">#${idx + 1}</span>
          </div>`).join('')}</div>
          <h2>${T('Most Dangerous Opponents in This Timeline', 'Rivais Mais Perigosos Dessa Época')}</h2>
          <div class="card" style="padding:.6rem 1rem">${sim.toughest.map(o => `<div class="sr" style="grid-template-columns:1fr auto auto"><a href="#/fighter/${o.id}"><b>${esc(nm(o.id))}</b></a><span class="mu sm">WHR ${o.r} (${o.dt.slice(0, 4)})</span><b class="${o.pW >= .5 ? 'up' : 'dn'}">${pc(o.pW)}</b></div>`).join('')}</div>`;
        }
      }
      return h;
    }

    h += `<p class="mu sm">${T('Flip the result of any historical fight and watch the ripple: ratings, rankings, title reigns.', 'Inverta o resultado de qualquer luta histórica e veja o efeito cascata: notas, rankings e reinados.')}</p>${slot('t', T('Fighter', 'Lutador'), 'f')}`;
    if (p) {
      const fs = S.fg.filter(f => (f.res === 'a' || f.res === 'b') && (mid(f.a.id) === id || mid(f.b.id) === id)).sort((a, b) => b.date < a.date ? -1 : 1);
      h += fs.map(f => { const on = Z.fl.has(f.id), ow = f.res === 'a' ? f.a : f.b, ol = f.res === 'a' ? f.b : f.a, w = on ? ol : ow, l = on ? ow : ol; return `<div class="h" style="grid-template-columns:5.5rem 1fr auto"><span class="mu">${fmt(f.date)}</span><span><b>${esc(name(w))}</b> ${T('beat', 'venceu')} ${esc(name(l))}<br><span class="mu sm">${esc(f.method)}, ${esc(f.div)}</span></span><button data-ztf="${f.id}" class="pk${on ? ' on' : ''}">${on ? T('Flipped', 'Invertida') : T('Flip', 'Inverter')}</button></div>`; }).join('');
    }
    h += `<div class="acts" style="margin-top:.8rem"><button id="ztr" ${Z.fl.size ? '' : 'disabled'}>${T('Recalculate history', 'Recalcular a história')} (${Z.fl.size})</button>${Z.fl.size ? `<button data-ztc="1">${T('Clear flips', 'Limpar inversões')}</button>` : ''}</div><div class="acts" style="margin-top:.4rem"><span class="xbar" data-xk="tm"></span><span class="mu sm">${T('One-click scenarios', 'Cenários de 1 clique')}:</span><button data-ztrob="1">${T('Fix all possible robberies', 'Corrigir todos os Possíveis Roubos')}${Z.dj && Z.dj.fights ? ' (' + Object.values(Z.dj.fights).filter(v => v[1] === 3).length + ')' : ''}</button><button data-ztsp="1">${T('Flip all split decisions', 'Inverter todas as Decisões Divididas')} (${S.fg.filter(f => (f.res === 'a' || f.res === 'b') && /split/i.test(f.method || '')).length})</button></div><div id="zt"></div>`;
    return h;
  }
  /* inverte de uma vez todas as lutas que o decisions.json classifica como "possível roubo" (classe 3) e recalcula o WHR inteiro */
  function zSplit() { for (const f of S.fg) if ((f.res === 'a' || f.res === 'b') && /split/i.test(f.method || '')) Z.fl.add(f.id); draw(); tmRun(); }
  /* quais reinados e campeões mudariam: compara os reinados da história real (E0) com os da história com as inversões (E1) */
  function reignData(E0, E1) {
    const key = r => r.id + '|' + r.div + '|' + r.start, m0 = new Map(E0.rg.map(r => [key(r), r])), m1 = new Map(E1.rg.map(r => [key(r), r]));
    const lost = E0.rg.filter(r => !m1.has(key(r))), gain = E1.rg.filter(r => !m0.has(key(r))), dd = E0.rg.filter(r => m1.has(key(r)) && m1.get(key(r)).def !== r.def);
    const recent = r => !r.end && Date.now() - Date.parse(r.last) < 3 * YR, cur = rg => { const o = new Map(); for (const r of rg) if (recent(r)) o.set(r.div, r); return o; }, c0 = cur(E0.rg), c1 = cur(E1.rg);
    const chg = [...new Set([...c0.keys(), ...c1.keys()])].filter(d => (c0.get(d) || {}).id !== (c1.get(d) || {}).id).sort();
    return {lost, gain, dd, c0, c1, chg};
  }
  function reignDiff(E0, E1) {
    const {lost, gain, dd, c0, c1, chg} = reignData(E0, E1);
    const per = r => `${r.start.slice(0, 4)}–${r.end ? r.end.slice(0, 4) : T('now', 'hoje')}`, line = (sg_, r, cl) => `<div class="h" style="grid-template-columns:auto 1fr"><b class="${cl}">${sg_}</b><span><a href="#/fighter/${r.id}"><b>${esc(nm(r.id))}</b></a> <span class="mu sm">${esc(r.div)}, ${per(r)}, ${r.def} ${T('def.', 'def.')}</span></span></div>`;
    const none = !lost.length && !gain.length && !dd.length && !chg.length;
    return `<h2>${T('Which champions and reigns would change', 'Quais campeões e reinados mudariam')}</h2><div class="card" style="padding:.8rem 1.1rem">${none ? `<p class="mu">${T('No title reign would change.', 'Nenhum reinado mudaria.')}</p>` : `
      ${chg.length ? `<b>${T('Champions today', 'Campeões hoje')}</b>${chg.map(d => `<div class="sr" style="grid-template-columns:1fr auto 1fr"><span class="mu">${esc(d)}</span><span><b>${esc(c0.get(d) ? nm(c0.get(d).id) : T('vacant', 'vago'))}</b> →</span><b class="up">${esc(c1.get(d) ? nm(c1.get(d).id) : T('vacant', 'vago'))}</b></div>`).join('')}` : `<p class="mu sm">${T('Today’s champions would not change.', 'Os campeões de hoje não mudariam.')}</p>`}
      ${lost.length ? `<p style="margin:.6rem 0 .2rem"><b>${T('Reigns that would disappear', 'Reinados que desapareceriam')} (${lost.length})</b></p>${lost.slice(0, 12).map(r => line('−', r, 'dn')).join('')}` : ''}
      ${gain.length ? `<p style="margin:.6rem 0 .2rem"><b>${T('New reigns', 'Reinados novos')} (${gain.length})</b></p>${gain.slice(0, 12).map(r => line('+', r, 'up')).join('')}` : ''}
      ${dd.length ? `<p class="mu sm">${dd.length} ${T('reigns would keep the same start but with a different number of defenses.', 'reinados manteriam o início mas com outro número de defesas.')}</p>` : ''}`}</div>`;
  }
  async function zRob() {
    const j = Z.dj || (Z.dj = await fetchJson('decisions'));
    if (!j || !j.fights) { alert(T('decisions.json not found.', 'decisions.json não encontrado.')); return; }
    const by = fmap();
    for (const [id, v] of Object.entries(j.fights)) { const f = by.get(id); if (v[1] === 3 && f && (f.res === 'a' || f.res === 'b')) Z.fl.add(id); }
    draw(); tmRun();
  }
  function tmRun() {
    const el = $('#zt'); if (!el) return;
    el.innerHTML = `<p class="mu">${T('Recalculating the whole history…', 'Recalculando a história inteira…')}</p>`;
    setTimeout(() => {
      const L1 = scope('ALL').map(f => Z.fl.has(f.id) ? {...f, res: f.res === 'a' ? 'b' : f.res === 'b' ? 'a' : f.res} : f), E0 = getE('ALL'), E1 = whr(L1, CANONICAL_PARAMS);   /* mesmo parâmetro dos dois lados: só as lutas viradas mudam */
      const rows = [...E1.RM.values()].filter(x => E0.RM.has(x.id)).map(x => ({id:x.id, d:x.cur - E0.RM.get(x.id).cur, c0:E0.RM.get(x.id).cur, c1:x.cur, n:x.n}));
      const big = rows.filter(r => r.n >= 3).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 10), rows_ = b => b.map(r => [T('Rating', 'Nota'), nm(r.id), '', Math.round(r.c0), Math.round(r.c1), (r.d >= 0 ? '+' : '') + r.d.toFixed(0)]);
      el.innerHTML = `<h2>${T('Biggest changes in current rating', 'Maiores mudanças na nota atual')}</h2><div class="card" style="padding:.8rem 1.1rem">${big.map(r => `<div class="sr" style="grid-template-columns:1fr auto auto"><a href="#/fighter/${r.id}"><b>${esc(nm(r.id))}</b></a><span class="mu">${Math.round(r.c0)} →${Math.round(r.c1)}</span><b class="${r.d >= 0 ? 'up' : 'dn'}">${r.d >= 0 ? '+' : ''}${r.d.toFixed(0)}</b></div>`).join('')}</div>`;
      el.innerHTML += reignDiff(E0, E1);
      XEXP.reg('tm', () => {
        const R = reignData(E0, E1), per = r => `${r.start.slice(0, 4)}–${r.end ? r.end.slice(0, 4) : T('now', 'hoje')}`, rows = [];
        rows.push(...rows_(big));
        R.chg.forEach(d => rows.push([T('Champion today', 'Campeão hoje'), `${R.c0.get(d) ? nm(R.c0.get(d).id) : T('vacant', 'vago')} → ${R.c1.get(d) ? nm(R.c1.get(d).id) : T('vacant', 'vago')}`, d, '', '', '']));
        R.lost.forEach(r => rows.push([T('Reign disappears', 'Reinado desaparece'), nm(r.id), r.div, per(r), '', `${r.def} ${T('def.', 'def.')}`]));
        R.gain.forEach(r => rows.push([T('New reign', 'Reinado novo'), nm(r.id), r.div, '', per(r), `${r.def} ${T('def.', 'def.')}`]));
        return {kind: 'table', title: T('Time machine: what would change', 'Máquina do Tempo: o que mudaria'), file: 'maquina-do-tempo', sub: `${Z.fl.size} ${T('fights reversed', 'lutas invertidas')} · ${R.chg.length} ${T('champions today change', 'campeões de hoje mudam')} · ${R.lost.length} ${T('reigns disappear', 'reinados desaparecem')} · ${R.gain.length} ${T('new reigns', 'reinados novos')}`,
          cols: [T('Type', 'Tipo'), T('Fighter / change', 'Lutador / mudança'), T('Division', 'Divisão'), T('Before', 'Antes'), T('After', 'Depois'), T('Change', 'Variação')], rows};
      });
    }, 30);
  }

  /* ================= 4) VIRADAS E GRÁFICO AO VIVO ================= */
  function liveChart(f) {
    const v = Z.live && Z.live[f.id]; if (!v || v.length < 2) return '';
    const w = f.res === 'a' ? f.a : f.b, pts = [...v, 1], n = pts.length, W = 320, H = 130, X = i => 26 + i * (W - 52) / (n - 1), Y = p => H - 26 - p * (H - 46), lab = pts.map((_, i) => i === 0 ? T('Pre', 'Antes') : i === n - 1 ? T('Result', 'Final') : 'R' + i);
    return `<div class="card" style="padding:.8rem 1.1rem;margin-bottom:.8rem"><b>${T('Live win probability', 'Probabilidade de vitória ao vivo')}: ${esc(name(w))}</b>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;display:block"><line x1="26" x2="${W - 26}" y1="${Y(.5)}" y2="${Y(.5)}" stroke="var(--ln)" stroke-dasharray="4"/><polyline points="${pts.map((p, i) => X(i) + ',' + Y(p)).join(' ')}" fill="none" stroke="var(--gd)" stroke-width="2.5"/>${pts.map((p, i) => `<circle cx="${X(i)}" cy="${Y(p)}" r="4" fill="${i === n - 1 ? 'var(--win)' : 'var(--gd)'}"/><text x="${X(i)}" y="${Math.max(12, Y(p) - 9)}" text-anchor="middle" font-size="10" fill="var(--tx)">${Math.round(p * 100)}%</text><text x="${X(i)}" y="${H - 6}" text-anchor="middle" font-size="10" fill="var(--mu)">${lab[i]}</text>`).join('')}</svg></div>`;
  }
  const pxs = window.XS; window.XS = f => (pxs ? pxs(f) : '') + liveChart(f);
  function tCb() {
    if (!Z.cb) return `<p class="empty">${T('live.json not found.', 'live.json não encontrado.')}</p>`;
    const by = fmap();
    return `<h2>${T('Biggest comebacks in UFC history', 'Maiores viradas da história do UFC')}</h2>${Z.cb.slice(0, 25).map(([id, p, r]) => { const f = by.get(id); if (!f) return ''; const w = f.res === 'a' ? f.a : f.b, l = f.res === 'a' ? f.b : f.a; return `<div class="card h" style="grid-template-columns:1fr auto;padding:.6rem 1rem;border-bottom:0"><span><a href="#/event/${f.ev}/${id}"><b>${esc(name(w))}</b></a> ${T('beat', 'venceu')}${esc(name(l))}<br><span class="mu sm">${fmt(f.date)},${esc(f.method)}</span></span><span style="text-align:right"><b class="up">${Math.round(p * 100)}%</b><br><span class="mu sm">${T('after R', 'depois do R')}${r}</span></span></div>`; }).join('')}`;
  }

  function draw() {
    const el = $('#zx'); if (!el) return;
    const tb = (k, l) => `<button data-zt="${k}" class="${Z.tab === k ? 'on' : ''}">${l}</button>`;
    el.innerHTML = `<div class="seg">${tb('cards', 'Cards')}${tb('cross', T('Cross-tabs', 'Cruzador'))}${tb('tm', T('What if?', 'E se?'))}${tb('cb', T('Comebacks', 'Viradas'))}</div>` + ({cross:tCross, cards:tCards, tm:tTm, cb:tCb}[Z.tab])();
    if (Z.tab === 'cross') zres();
    const m = $('#m');
    m.onclick = e => {
      const t = e.target.closest('[data-zt],[data-zp],[data-zc],[data-zimg],[data-ztf],[data-ztc],[data-ztrob],[data-ztsp],[data-ztm],[data-ztrun],#ztr'); if (!t) return;
      const d = t.dataset;
      if (d.zt) { Z.tab = d.zt; draw(); }
      else if (d.ztm) { Z.tmode = d.ztm; draw(); }
      else if (d.ztrun) { draw(); }
      else if (d.zp) { const [s, id] = d.zp.split(':'); Z[s] = id; if (s === 't') Z.tdiv = divOf(id, true) || 'Lightweight'; draw(); scrollTo({top:0, behavior:'smooth'}); }
      else if (d.zc) { Z[d.zc] = ''; if (d.zc === 't') Z.tdiv = ''; draw(); }
      else if (d.zimg) cardImg(d.zimg);
      else if (d.ztf) { Z.fl.has(d.ztf) ? Z.fl.delete(d.ztf) : Z.fl.add(d.ztf); draw(); }
      else if (d.ztc) { Z.fl.clear(); draw(); }
      else if (d.ztrob) zRob();
      else if (d.ztsp) zSplit();
      else if (t.id === 'ztr') tmRun();
    };
    m.oninput = e => {
      const q = e.target.closest('[data-zq]');
      if (q) {
        const [s, only] = q.dataset.zq.split(':'), t = q.value.toLowerCase().trim(), r = $('#zs' + s);
        if (r) r.innerHTML = t ? [...S.F.values()].filter(f => (only === 'c' ? Z.cards && Z.cards[f.id] : true) && (f.name + ' ' + f.nick).toLowerCase().includes(t)).slice(0, 6).map(f => `<button data-zp="${s}:${f.id}"><span>${esc(f.name)}</span><span class="mu">${esc(f.record)}</span></button>`).join('') : '';
        return;
      }
      const td = e.target.closest('[data-ztd]'); if (td) { Z.tdiv = td.value; draw(); return; }
      const tn = e.target.closest('[data-ztn]'); if (tn) { Z.tn = +tn.value; draw(); return; }
      const ph = e.target.closest('[data-zph]'); if (ph) { if (ph.files[0]) upPhoto(ph.dataset.zph, ph.files[0]); return; }
      const cf = e.target.closest('[data-zcf]'); if (cf) { Z[cf.dataset.zcf] = cf.dataset.zcf === 'csort' ? +cf.value : cf.value; draw(); return; }
      const f = e.target.closest('[data-zf]'); if (!f) return;
      const k = f.dataset.zf, num = ['T', 'from', 'e3'].includes(k); Z[k] = num ? +f.value : f.value;
      if (k === 'v') { Z.T = VARS().find(v => v.k === Z.v).T; Z.side = 'more'; draw(); }
      else if (k === 'met') draw();
      else zres();
    };
  }
  async function vStudio(a) {
    if (a) { Z.a = mid(a); Z.tab = 'cards'; }
    M(`<h1>${T('Studio', 'Estúdio')}</h1><div id="zx"><p class="mu">${T('Loading…', 'Carregando…')}</p></div>`);
    if (window.XLOAD) await window.XLOAD();
    draw();
  }
  const pxt = window.XT; window.XT = () => [...(pxt ? pxt() : []), ['studio', T('Studio', 'Estúdio')]];
  setStudioTab = t => { if (['cards', 'cross', 'tm', 'cb'].includes(t)) Z.tab = t; };
  window.XCARD = id => { Z.tab = 'cards'; Z.a = id; if (location.hash === '#/lab/cards' || location.hash === '#/studio') vStudio(); };
  window.XV = {...(window.XV || {}), studio: vStudio};
  const pxp = window.XP; window.XP = id => (pxp ? pxp(id) : '') + (Z.cards && Z.cards[id] ? `<div class="acts"><a class="btn" href="#/lab/cards/${id}">${T('See the card', 'Ver o card')}</a></div>` : '');
})();
