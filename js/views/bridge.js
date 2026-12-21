/* js/views/bridge.js — Ponte da Glória.
   Travessia visual da divisão: 20 portões do WHR Atual, do #20 ao #1.
   Cada portão é um card com foto grande, retrato 3x4, ameaças (derivadas
   das métricas do analytics), estilo e maiores vitórias. Com um entrante
   escolhido, cada portão mostra a chance dele de passar (logística WHR). */
import { $, M, S, T, U, YR, esc, fmt, ini, mid, photoOf, styLabel } from '../state.js';
import { CANONICAL_PARAMS, getE, isDivElig, physDecay } from '../models.js';
import { isOnRoster } from '../ui.js';

const DIVS = ['Heavyweight', 'Light Heavyweight', 'Middleweight', 'Welterweight',
  'Lightweight', 'Featherweight', 'Bantamweight', 'Flyweight',
  "Women's Bantamweight", "Women's Flyweight", "Women's Strawweight"];

/* Ameaças: percentil dentro do próprio top 20 da divisão. Só entra selo
   forte (percentil >= 65); completa com os melhores disponíveis. */
function threats(an, pool) {
  if (!an) return [];
  const pct = key => {
    const vals = pool.map(x => x[key]).filter(v => v != null).sort((a, b) => a - b);
    if (!vals.length || an[key] == null) return 0;
    return vals.filter(v => v <= an[key]).length / vals.length;
  };
  const cand = [
    { p: pct('k100'), t: T('Heavy hands', 'Mão pesada'), d: `${an.kd || 0} knockdowns · DLI ${an.dli ?? '—'}` },
    { p: pct('sub15'), t: T('Submission threat', 'Ameaça de finalização'), d: `${(an.sub15 ?? 0).toFixed(2)} ${T('att/15min', 'tent./15min')} · ${an.w?.[1] || 0} ${T('subs', 'finalizações')}` },
    /* gt = dano por minuto de controle: striker que só bate no solo após
       knockdown (Poatan: 59 golpes em 2,7 min de controle) infla a métrica.
       Selo de solo exige volume de grappling de verdade. */
    { p: pct('gt') * ((an.sub15 ?? 0) >= 0.8 || (an.opa_g ?? 0) > 0.5 || (an.w?.[1] || 0) >= 2 ? 1 : 0.25),
      t: T('Ground danger', 'Perigo no solo'), d: `${(an.gt ?? 0).toFixed(1)}/min` },
    { p: pct('opa_s'), t: T('Adjusted striking', 'Trocação ajustada'), d: `OPA™ ${(an.opa_s ?? 0) >= 0 ? '+' : ''}${an.opa_s ?? 0}/min` },
    { p: pct('chin'), t: T('Granite chin', 'Queixo de granito'), d: `${T('Chin index', 'Índice de queixo')} ${an.chin ?? '—'}/100` },
    { p: pct('stam'), t: T('Endless cardio', 'Cardio infinito'), d: `${Math.min(100, Math.round((an.stam ?? 0) * 100))}%` },
    { p: pct('fin'), t: T('Finisher', 'Definidor'), d: `${Math.round((an.fin ?? 0) * 100)}% ${T('of wins by finish', 'das vitórias por interrupção')}` },
    { p: pct('opa_g'), t: T('Wrestling pressure', 'Pressão de quedas'), d: `OPA™ ${(an.opa_g ?? 0) >= 0 ? '+' : ''}${an.opa_g ?? 0}/15min` },
  ].sort((a, b) => b.p - a.p);
  const strong = cand.filter(c => c.p >= .65).slice(0, 3);
  return strong.length >= 2 ? strong : cand.slice(0, 3);
}

function bestWins(E, id) {
  const N = E.N.get(id) || [], byF = new Map(N.map(n => [n.f, n])), out = [];
  for (const f of S.fg) {
    const a = mid(f.a.id) === id, b = mid(f.b.id) === id;
    if (!a && !b) continue;
    if (f.res !== (a ? 'a' : 'b')) continue;
    const n = byF.get(f.id); if (!n) continue;
    out.push({ o: a ? f.b : f.a, date: f.date, method: f.method, q: Math.round(1500 + U * n.gs[0].o.r) });
  }
  return out.sort((x, y) => y.q - x.q).slice(0, 3);
}

export function vBridge(divArg, entrantArg) {
  const dv = DIVS.includes(divArg) ? divArg : (DIVS.includes(S.div) ? S.div : 'Lightweight');
  const E = getE('ALL'), P = CANONICAL_PARAMS;   /* Ponte é pública: sliders de Rankings não a alteram */
  const cut = P.act ? new Date(Date.now() - P.act * YR).toISOString().slice(0, 10) : '';
  const pool = E.rows
    .filter(x => x.n >= P.min && (!cut || x.last >= cut) && isDivElig(x.id, dv, false, x.n) && (!S.ros || isOnRoster(x.id)))
    .map(x => ({ ...x, v: x.cur - physDecay(x.id).pen }))
    .sort((a, b) => b.v - a.v);
  /* O campeão oficial é sempre o último portão (o trono), mesmo que o WHR
     de outro seja maior: 19 portões do WHR Atual + o campeão no fim. */
  const champId = S.urk?.divisions?.[dv]?.champ?.id;
  const champRow = champId ? (pool.find(x => x.id === champId)
    || (E.RM.get(champId) ? { ...E.RM.get(champId), v: E.RM.get(champId).cur - physDecay(champId).pen } : null)) : null;
  const contenders = pool.filter(x => x.id !== champId).slice(0, champRow ? 19 : 20);
  const top = champRow ? [champRow, ...contenders] : contenders;
  const ans = top.map(x => S.an?.fighters?.[x.id]).filter(Boolean);
  const entrants = pool.filter(x => x.id !== champId).slice(19, 70);
  const entrant = entrants.find(x => x.id === entrantArg) || null;
  const winP = gate => entrant ? 1 / (1 + Math.exp(-(entrant.v - gate.v) / U)) : null;

  const gateHtml = (x, i) => {
    const pos = i + 1, p = S.F.get(x.id) || {}, an = S.an?.fighters?.[x.id];
    /* Foto grande só quando existe OUTRA foto além do retrato 3x4:
       corpo inteiro do ufc.com (photos_big) ou foto verificada diferente. */
    const portrait = photoOf(x.id);
    const big = S.big?.[mid(x.id)] || (S.pu?.[mid(x.id)] && S.pu[mid(x.id)] !== portrait ? S.pu[mid(x.id)] : null);
    const photo = big || portrait, rk = S.urk?.fighters?.[x.id];
    const tier = pos === 1 ? 'throne' : pos <= 5 ? 'marble' : pos <= 10 ? 'torch' : 'stone';
    const th = threats(an, ans), bw = bestWins(E, x.id), wp = winP(x);
    const next = top[i - 1];
    return `<section class="gate ${tier}" data-pos="${pos}">
      <div class="gate-arch"><span>${pos === 1 ? '👑 ' + T('The Throne', 'O Trono') : T('Gate', 'Portão') + ' ' + (21 - pos) + ' · #' + pos}</span></div>
      <article class="gate-card">
        <div class="gate-photo">${photo ? `<img src="${esc(photo)}" alt="${esc(p.name || '')}" loading="lazy" onerror="this.remove()">` : `<span class="gate-ini">${esc(ini(p.name || '?'))}</span>`}
          <div class="gate-shade"></div>
          ${big && portrait ? `<img class="gate-34" src="${esc(portrait)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
          <div class="gate-id">
            <h2>${esc(p.name || x.id)}</h2>
            <p>${p.nick ? '“' + esc(p.nick) + '” · ' : ''}${x.w}-${x.l}-${x.d} UFC${p.country ? ' · ' + esc(p.country) : ''}${rk?.cur_rank != null ? ` · ${T('Official', 'Oficial')} ${rk.cur_rank === 0 ? '👑' : '#' + rk.cur_rank}` : ''}</p>
          </div>
          <div class="gate-whr"><b>${Math.round(x.v)}</b><small>WHR</small></div>
        </div>
        <div class="gate-body">
          ${an?.sty ? `<p class="gate-style">${esc(styLabel(an.sty))}${p.team ? ' · ' + esc(p.team) : ''}</p>` : ''}
          <div class="gate-threats">${th.map(t => `<span class="threat"><b>${esc(t.t)}</b><small>${esc(t.d)}</small></span>`).join('')}</div>
          ${bw.length ? `<div class="gate-wins"><h3>${T('Greatest wins', 'Maiores vitórias')}</h3>${bw.map(w => `<p><b>${esc(S.F.get(mid(w.o.id))?.name || w.o.name)}</b><span>${fmt(w.date)} · ${esc(w.method || '')} · ${T('rival then', 'rival na época')} ${w.q}</span></p>`).join('')}</div>` : ''}
          <div class="gate-foot">
            ${wp != null ? `<span class="gate-odds ${wp >= .5 ? 'up' : 'dn'}">${esc(S.F.get(entrant.id)?.name || '')}: <b>${Math.round(wp * 100)}%</b> ${T('to pass', 'pra passar')}</span>` : `<span class="mu sm">${T('Last fight', 'Última luta')} ${fmt(x.last)}</span>`}
            ${next ? `<span class="mu sm">${T('Next gate', 'Próximo portão')}: +${Math.max(0, Math.round(next.v - x.v))} WHR</span>` : `<span class="mu sm">${T('End of the bridge', 'Fim da ponte')}</span>`}
            <a class="btn" href="#/fighter/${x.id}">${T('Profile', 'Ficha')}</a>
          </div>
        </div>
      </article>
    </section>`;
  };

  M(`<div class="bridge-head">
      <h1>${T('Bridge of Glory', 'Ponte da Glória')}</h1>
      <p class="mu">${T('Twenty gates stand between an entrant and glory. Cross them one by one, from #20 to the throne — WHR Current.', 'Vinte portões entre um entrante e a glória. Atravesse um por um, do #20 ao trono — WHR Atual.')}</p>
      <div class="ctl">
        <label>${T('Division', 'Divisão')}<select id="bdv">${DIVS.map(d => `<option${d === dv ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
        <label>${T('Entrant', 'Entrante')}<select id="bent"><option value="">${T('— just walk the bridge —', '— só atravessar —')}</option>${entrants.map(x => `<option value="${x.id}"${entrant && x.id === entrant.id ? ' selected' : ''}>${esc(S.F.get(x.id)?.name || x.id)} (${Math.round(x.v)})</option>`).join('')}</select></label>
      </div>
    </div>
    <div class="bridge-progress"><i id="bprog"></i><span id="bgate">${T('Entrance', 'Entrada')}</span></div>
    <div class="bridge">
      <div class="bridge-start"><span>⚔️</span><p>${entrant ? `${esc(S.F.get(entrant.id)?.name || '')} ${T('steps onto the bridge.', 'pisa na ponte.')}` : T('The bridge begins.', 'A ponte começa.')}</p></div>
      ${[...top].reverse().map((x, ri) => gateHtml(x, top.length - 1 - ri)).join('')}
      <div class="bridge-end"><span>🏆</span><p>${T('Glory.', 'Glória.')}</p></div>
    </div>`);

  const go = () => { location.hash = '#/lutadores/ponte/' + encodeURIComponent($('#bdv').value) + ($('#bent').value ? '/' + $('#bent').value : ''); };
  $('#bdv').onchange = () => { $('#bent').value = ''; go(); };
  $('#bent').onchange = go;

  const gates = [...document.querySelectorAll('.gate')], prog = $('#bprog'), label = $('#bgate');
  const io = new IntersectionObserver(es => {
    for (const e of es) if (e.isIntersecting) {
      const pos = +e.target.dataset.pos;
      prog.style.width = ((21 - pos) / 20 * 100) + '%';
      label.textContent = pos === 1 ? T('The Throne', 'O Trono') : `${T('Gate', 'Portão')} ${21 - pos}/20 · #${pos}`;
      e.target.classList.add('seen');
    }
  }, { rootMargin: '-35% 0px -45% 0px' });
  gates.forEach(g => io.observe(g));
}
