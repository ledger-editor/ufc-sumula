/* js/views/rankings.js — Fase 2 (ES Modules). Tela Rankings. */
import { $, M, S, T, YR, empty, esc, fmt } from '../state.js';
import { CANONICAL_PARAMS, NONSTD, divHs, dm, getE, holdoutAll, isDivElig, p4p, physDecay } from '../models.js';
import { isOnRoster, runT } from '../ui.js';
import { XEXP } from '../export.js';

export function vRank() {
  const divs = [...new Set(S.fg.map(f => f.div))].sort(), P = S.P;
  const C = [
    ['vol', T('Volatility (points per √year)', 'Volatilidade (pontos por √ano)'), 5],
    ['fin', T('Method-of-victory weight (0 to 1)', 'Peso do método de vitória (0 a 1)'), .1],
    ['title', T('Title bonus in the rating', 'Bônus de cinturão na nota'), .05],
    ['tw', T('Title weight in All-time', 'Peso do cinturão no histórico'), .25],
    ['min', T('Minimum fights', 'Mínimo de lutas'), 1],
    ['act', T('Active in the last N years (Current view)', 'Ativo nos últimos anos (visão Atual)'), 1]
  ];
  M(`<h1>${T('Rankings', 'Rankings')}<span class="xbar" data-xk="rank"></span></h1><details class="gloss"><summary>O que significam as siglas?</summary><p><b>WHR</b> — força histórica: nota do nível real do lutador ao longo do tempo, pesando a qualidade dos rivais.<br><b>OPA™</b> — ritmo ofensivo: volume e eficiência de golpes significativos ajustados pelo oponente.<br><b>DLI</b> — índice de perigo: chance de encerrar a luta antes do fim.<br><b>Brier / log-loss</b> — nota de calibração das probabilidades do modelo (quanto menor, melhor).</p></details><div class="ctl"><label>${T('View', 'Visão')}<select id="md"><option value="cur">${T('Current WHR (active fighters)', 'WHR Atual (lutadores ativos)')}</option><option value="hist">${T('All-time WHR (career résumé)', 'WHR Histórico (campanha da carreira)')}</option><option value="off">${T('Official UFC Rankings (Top 15 + Hype vs WHR)', 'Ranking Oficial do UFC (Top 15 + Hype vs WHR)')}</option></select></label>
  <label>${T('Division', 'Divisão')}<select id="dv"><option value="ALL">${T('General (all fights)', 'Geral (todas as lutas)')}</option><option value="P4P">${T('Pound-for-pound (z-score by division)', 'Pound-for-pound (z-score por divisão)')}</option>${divs.map(d => `<option>${esc(d)}</option>`).join('')}</select></label>
</div>`);
  const mEl = $('#m');
  mEl.insertAdjacentHTML('beforeend', `<details class="card" style="margin-bottom:1rem;padding:.2rem 1rem .9rem"><summary style="padding:.7rem 0">⚙️ ${T('Explore parameters (this screen only)', 'Explorar parâmetros (só nesta tela)')}</summary><p class="mu sm">${T('Exploration only: these sliders change this Rankings view and are saved on this device, but they do not change the public probabilities, Lab, Simulator or Forecast, which always use the fixed canonical configuration (volatility 80, method weight 1, title bonus 0.25).', 'Só exploração: estes controles mudam esta tela de Rankings e ficam salvos neste aparelho, mas não alteram as probabilidades públicas, o Lab, o Simulador nem o Forecast, que usam sempre a configuração canônica fixa (volatilidade 80, peso do método 1, bônus de cinturão 0,25).')}</p><div class="ctl" style="margin-top:.4rem">${C.map(([k, l, s]) => `<label>${l}<input data-p="${k}" type="number" step="${s}" min="0" value="${P[k]}"></label>`).join('')}</div><button id="rstP" style="margin-top:.6rem">${T('Restore default', 'Restaurar padrão')}</button></details>
  <p class="mu sm" id="cal"></p><div id="rk"></div><div id="tn8"></div>
  <details class="card"><summary>${T('How the numbers are calculated', 'Como os números são calculados')}</summary>
  <p><b>${T('Strength', 'Força')}:</b> ${T('Whole-History Rating (Coulom, 2008) estimates each fighter’s rating at every fight using the entire history, before and after it, so a win over someone who later became elite is worth more. Win chance follows the Bradley–Terry/Elo logistic curve (1952, 1978); ratings drift slowly over time like a random walk (Glickman, 1999).', 'O Whole-History Rating (Coulom, 2008) estima a nota de cada lutador em cada luta usando todo o histórico, antes e depois dela, então uma vitória sobre quem depois virou elite vale mais. A chance de vitória segue a curva logística de Bradley–Terry/Elo (1952, 1978), e a nota varia devagar no tempo como um passeio aleatório (Glickman, 1999).')}</p>
  <p><b>${T('Current', 'Atual')}:</b> ${T('rating at the last fight, only fighters active in the last N years.', 'nota na última luta, só de quem lutou nos últimos N anos.')}</p>
  <p><b>${T('All-time', 'Histórico')}:</b> ${T('ranks résumés, not strength. A win is worth 1 − p and a loss −p, where p is a reference elite fighter’s win chance.', 'ordena campanhas, não força. Vitória vale 1 − p e derrota −p, onde p é a chance de um lutador de elite de referência vencer aquele rival na época.')}</p>
  <p><b>${T('Official UFC Rankings', 'Ranking Oficial do UFC')}:</b> ${T('compares the official media-voted UFC Top 15 with each fighter’s WHR rank in the same division to highlight underrated dark horses and overhyped names.', 'compara o Top 15 oficial do UFC (votado pela imprensa) com a posição matemática no WHR da mesma categoria, revelando quem está subestimado (Dark Horse) ou inflado pelo hype.')}</p></details>`);
  $('#dv').value = S.div; $('#md').value = S.mode;
  const draw = () => {
    /* Rankings é a ÚNICA tela exploratória: passa S.P explicitamente e cai
       no cache exploratório, sem tocar o canônico público. */
    const p4 = S.div === 'P4P', dv = p4 ? 'ALL' : S.div, E = getE('ALL', P), v = holdoutAll(P), hist = S.mode === 'hist', off = S.mode === 'off';
    const cut = P.act ? new Date(Date.now() - P.act * YR).toISOString().slice(0, 10) : '', DM = dm();
    if (off) {
      if (!S.urk || !S.urk.divisions) { $('#cal').textContent = ''; $('#rk').innerHTML = `<p class="empty">${T('Loading official UFC rankings…', 'Carregando ranking oficial do UFC…')}</p>`; $('#tn8').innerHTML = ''; return; }
      const dKey = p4 || dv === 'ALL' ? "Men's Pound-for-Pound" : (S.urk.divisions[dv] ? dv : "Men's Pound-for-Pound");
      const D = S.urk.divisions[dKey] || {champ: null, ranks: []};
      const whrDiv = E.rows.filter(x => x.n >= 2 && (!cut || x.last >= cut) && (dKey.includes('Pound') || DM.get(x.id)?.get(dKey))).sort((a, b) => b.cur - a.cur);
      const whrPos = new Map(whrDiv.map((x, i) => [x.id, i + 1]));
      const items = [...(D.champ ? [{...D.champ, isC: true}] : []), ...(D.ranks || [])];
      $('#cal').textContent = T(`Official UFC Rankings (${dKey}) · Released ${S.urk.released || ''} · Historical database: ${S.urk.n_weeks_history || 534} weeks (2013–2026).`, `Ranking Oficial do UFC (${dKey}) · Atualizado em ${S.urk.released || ''} · Base histórica: ${S.urk.n_weeks_history || 534} semanas (2013–2026).`);
      $('#rk').innerHTML = items.map(it => {
        const fid = it.id, rm = fid ? E.RM.get(fid) : null, wp = fid ? whrPos.get(fid) : null, cr = fid && S.urk.fighters ? S.urk.fighters[fid] : null;
        const rkNum = it.isC ? 0 : it.rank, diff = (wp != null && !dKey.includes('Pound')) ? (rkNum + 1) - wp : 0;
        const hypeTag = diff >= 4 ? `<span class="tag" style="background:var(--win);color:#000">🔥 ${T('Underrated', 'Subestimado')} (WHR #${wp})</span>` : diff <= -5 ? `<span class="tag" style="background:var(--loss);color:#fff">⚠️ Hype (WHR #${wp})</span>` : (wp ? `<span class="mu sm">WHR #${wp}</span>` : '');
        const mv = it.delta === 99 ? `<b class="up">NEW</b>` : it.delta > 0 ? `<b class="up">▲${it.delta}</b>` : it.delta < 0 ? `<b class="dn">▼${Math.abs(it.delta)}</b>` : `<span class="mu">=</span>`;
        const wks = cr ? `${cr.w15 || 0} ${T('wks in Top 15', 'sem. no Top 15')}${cr.w5 ? ` · ${cr.w5} Top 5` : ''}${cr.peak != null ? ` · ${T('Peak', 'Pico')}: ${cr.peak === 0 ? 'C' : '#' + cr.peak}` : ''}` : '';
        return `<a class="card rk" href="${fid ? '#/fighter/' + fid : '#/fighters'}"><span class="ring" style="${it.isC ? '--rc:var(--gd)' : ''}"><span>${it.isC ? 'C' : it.rank}</span></span><span class="nm">${esc(it.name)} ${mv} ${hypeTag}<small>${wks}${it.next ? `<br>📅 ${esc(it.next)}` : ''}</small></span><span class="rt">${rm ? Math.round(rm.cur) : '—'}<small>WHR${rm ? ` · ${rm.w}-${rm.l}-${rm.d}` : ''}</small></span></a>`;
      }).join('');
      $('#tn8').innerHTML = '';
      return;
    }
    /* na divisão: elegibilidade estrita (All-Time: >=4 lutas ou >=30m e >=50% da carreira em D; Atual: no Roster UFC + 18m em D ou ranqueado oficialmente em D) */
    const inDiv = x => isDivElig(x.id, dv, hist, x.n) && (hist || !S.ros || isOnRoster(x.id));
    const valOf = x => hist ? (dv === 'ALL' ? x.hs : divHs(x, dv)) : (x.cur - physDecay(x.id).pen);
    let r = (p4 ? p4p(hist, P) : E.rows.filter(x => x.n >= P.min && (hist || !cut || x.last >= cut) && inDiv(x)).map(x => ({...x, v: valOf(x)}))).sort((a, b) => b.v - a.v).slice(0, 150);
    /* O campeão oficial é sempre o último a ser batido: no WHR Atual da
       divisão ele fica fixo no topo, mesmo que a nota de outro seja maior
       (a posição WHR pura dele aparece no card). Histórico e P4P não mudam. */
    if (!hist && !p4 && dv !== 'ALL') {
      const champId = S.urk?.divisions?.[dv]?.champ?.id;
      const ci = champId ? r.findIndex(x => x.id === champId) : -1;
      if (ci > 0) { const [c] = r.splice(ci, 1); c.champ = true; c.whrPos = ci + 1; r.unshift(c); }
      else if (ci === 0) r[0].champ = true;
      else if (champId && E.RM.get(champId)) {
        const c = { ...E.RM.get(champId) }; c.v = valOf(c); c.champ = true; r.unshift(c);
      }
    }
    /* linha extra: cartel na divisão escolhida, outras divisões e selo de provisório */
    const dline = x => {
      const g = DM.get(x.id); if (!g) return '';
      const oth = [...g].filter(([d]) => d !== dv && !NONSTD.has(d)).sort((a, b) => a[1].last < b[1].last ? 1 : -1).map(([d, y]) => `${esc(d)}${y.tw ? ' 🏆' + (y.tw > 1 ? y.tw : '') : ''}`);
      const here = dv !== 'ALL' && g.get(dv) ? `${esc(dv)}: ${g.get(dv).w}-${g.get(dv).l}-${g.get(dv).d}${g.get(dv).tw ? ' 🏆' + (g.get(dv).tw > 1 ? g.get(dv).tw : '') : ''}` : '';
      const prov = x.n < 3 ? `<b class="dn">${T('provisional', 'provisório')}</b>` : '';
      const bits = [here, oth.length ? (dv === 'ALL' ? '' : T('also ', 'também ')) + oth.join(', ') : '', prov].filter(Boolean);
      return bits.length ? `<br>${bits.join(' · ')}` : '';
    };
    $('#cal').textContent = v && v.n ? T(`Blind test: with data up to ${fmt(v.cut)}, the favorite won ${(v.ok / v.n * 100).toFixed(1)}% of ${v.n.toLocaleString('en-US')} later fights, log-loss ${(v.ll / v.n).toFixed(3)}.`, `Teste cego: com dados até ${fmt(v.cut)}, o favorito venceu em ${(v.ok / v.n * 100).toFixed(1)}% de ${v.n.toLocaleString('pt-BR')} lutas seguintes, log-loss ${(v.ll / v.n).toFixed(3)}.`) : '';
    const hi = r[0]?.v, lo = r.at(-1)?.v;
    XEXP.reg('rank', () => ({kind: 'rank', file: 'ranking-' + (p4 ? 'p4p' : dv.toLowerCase()) + '-' + (hist ? 'historico' : 'atual'),
      title: `Rankings: ${hist ? T('All-time', 'Histórico') : T('Current', 'Atual')} · ${p4 ? 'Pound-for-pound' : dv === 'ALL' ? T('General', 'Geral') : dv}`, sub: hist ? T('Career résumé score', 'Pontuação da campanha') : T('Current rating (WHR)', 'Nota atual (WHR)') + ' · ' + T(`active in the last ${P.act} years`, `ativos nos últimos ${P.act} anos`),
      rank: r.slice(0, 60).map((x, i) => ({pos: i + 1, name: S.F.get(x.id)?.name || x.id, sub: `${x.w}-${x.l}-${x.d} UFC · ${fmt(x.last)}`, val: String(Math.round(x.v)), pct: hi === lo ? 1 : (x.v - lo) / (hi - lo)})),
      cols: [T('Pos', 'Pos'), T('Fighter', 'Lutador'), 'W', 'L', 'D', T('Last fight', 'Última luta'), hist ? T('All-time score', 'Pontuação histórica') : T('Rating', 'Nota')],
      rows: r.map((x, i) => [i + 1, S.F.get(x.id)?.name || x.id, x.w, x.l, x.d, x.last, Math.round(x.v)])}));
    $('#rk').innerHTML = r.length ? r.map((x, i) => `<a class="card rk" href="#/fighter/${x.id}"><span class="ring"><span>${x.champ ? '👑' : i + 1}</span></span><span class="nm">${S.me.fav[x.id] ? '★ ' : ''}${esc(S.F.get(x.id)?.name || x.id)} <button type="button" class="peek-btn" data-peek="${x.id}" title="${T('Quick peek', 'Inspeção rápida')}">◉</button><small>${x.champ ? T('Official champion', 'Campeão oficial') + (x.whrPos ? ` · WHR #${x.whrPos}` : '') + ' · ' : ''}${x.w}-${x.l}-${x.d} UFC, ${T('last fight', 'última luta')} ${fmt(x.last)}${dline(x)}</small><i class="mb"><b style="width:${hi === lo ? 100 : (x.v - lo) / (hi - lo) * 100}%"></b></i></span><span class="rt">${p4 ? x.v.toFixed(2) + 'σ' : Math.round(x.v)}<small>${p4 ? esc(x.div) : hist ? `${T('peak rating', 'nota máxima')} ${Math.round(x.pk)} ${T('in', 'em')} ${x.pkd.slice(0, 4)}${x.cq + x.df ? `<br>${T('belt', 'cinturão')}: ${x.cq} ${T('won', 'conq.')}, ${x.df} ${T('def.', 'def.')}` : ''}` : `${T('peak', 'pico')} ${Math.round(x.pk)}`}</small></span></a>`).join('') : empty();
    $('#tn8').innerHTML = r.length >= 8 ? `<button id="t8" style="margin-top:.4rem">${T('Simulate an 8-fighter tournament (top 8 of this list)', 'Simular um torneio de 8 (top 8 desta lista)')}</button><div id="t8o"></div>` : '';
    const bt = $('#t8'); if (bt) bt.onclick = () => runT(r.slice(0, 8).map(x => x.id), 'ALL', hist, P);
  };
  $('#dv').onchange = e => { S.div = e.target.value; draw(); };
  $('#md').onchange = e => { S.mode = e.target.value; draw(); };
  let tm;
  document.querySelectorAll('input[data-p]').forEach(i => i.oninput = e => {
    P[e.target.dataset.p] = +e.target.value || 0;
    try { localStorage.sumulaP4 = JSON.stringify(P); } catch {}
    clearTimeout(tm); tm = setTimeout(draw, 400);
  });
  $('#rstP').onclick = () => {
    Object.assign(P, {...CANONICAL_PARAMS});
    try { localStorage.sumulaP4 = JSON.stringify(P); } catch {}
    document.querySelectorAll('input[data-p]').forEach(i => { i.value = P[i.dataset.p]; });
    draw();
  };
  draw();
}
