/* js/views/fighters.js — Fase 2 (ES Modules). Telas Lutadores e Ficha do lutador. */
import { $, M, S, T, U, av, empty, esc, fmt, lb, mid, name, num, photoOf, saveMe, styLabel } from '../state.js';
import { ensureFighterDetail } from '../data.js';
import { BONUS_USD, CANONICAL_PARAMS, STD, TECHK, TG, agg, artsOf, bonusLine, bonusMap, bonusTot, dom, getE, hm, isTitle, originLabel, pc, precDefHtml, rLab, roundsProfile, sgn, techData, techName, wearStats } from '../models.js';
import { jchip, rosterBadge } from '../ui.js';
import { XEXP } from '../export.js';

export function bioExtra(p) {
  return [[T('Fighting style', 'Estilo base'), p.style], [T('Leg reach', 'Alcance de perna'), p.leg_reach], [T('Hometown', 'Cidade natal'), p.hometown], [T('Base arts', 'Artes de base'), artsOf(p)], [T('UFC origin', 'Origem no UFC'), p.origin ? originLabel(p) : '']].filter(r => r[1]).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
}

export function extLinks(p) {
  return [['sherdog_url', 'Sherdog'], ['tapology_url', 'Tapology']].filter(([k]) => typeof p[k] === 'string' && /^https:\/\//.test(p[k])).map(([k, n]) => `<a class="btn" href="${esc(p[k])}" target="_blank" rel="noopener noreferrer">${n} ↗</a>`).join('');
}

export function bonusIcon(id, fid) {
  const a = bonusMap().get(id); const g = a && a.fights.get(fid); if (!g) return '';
  return ' ' + [...new Set(g.map(t => t === 'fight' ? 'FOTN' : 'POTN'))].map(t => `<span class="bn">💰 ${t}</span>`).join(' ');
}

export function roundsHtml(id) {
  const r = roundsProfile(id); if (!r.any) return '';
  return `<div class="card" id="sc-rd" style="padding:.8rem 1.1rem;margin-top:.6rem"><b>${T('Pace by round', 'Ritmo por round')}</b> <span class="tag">${rLab(r)}</span>
  <div class="tb hd" style="grid-template-columns:.5fr .6fr 1fr 1fr 1fr"><span>R</span><span>n</span><span>${T('Net strikes/round', 'Saldo de golpes/round')}</span><span>${T('Strike share', 'Fatia de golpes')}</span><span>KD +/−</span></div>
  ${r.R.map((x, i) => x.c ? `<div class="tb" style="grid-template-columns:.5fr .6fr 1fr 1fr 1fr"><b>R${i + 1}</b><span>${x.c}</span><span>${sgn((x.l - x.a) / x.c)}</span><span>${pc(x.l / ((x.l + x.a) || 1))}</span><span>${x.kf}/${x.ka}</span></div>` : '').join('')}
  <p style="margin:.6rem 0 .1rem"><b>${T('Championship rounds (R4 & R5)', 'Rounds de campeonato (R4 e R5)')}</b></p>
  <div class="xg"><span>${T('Rounds fought', 'Rounds disputados')} <b>R4 ${r.ch.n4} · R5 ${r.ch.n5}</b></span><span>${T('Net strikes', 'Saldo de golpes')} <b>${sgn(r.ch.net)}</b></span><span>${T('Net takedowns', 'Saldo de quedas')} <b>${sgn(r.ch.td)}</b></span><span>${T('Wins from R4 on', 'Vitórias a partir do R4')} <b>${r.ch.wins}</b></span></div>
  <p class="mu sm">${T('Fast starter: strike share in R1 at least 6 points above R3 (4+ complete rounds each); slow starter: 6 points below. Only complete rounds count; R4/R5 include the round where the fight ended.', 'Fast starter: fatia de golpes no R1 pelo menos 6 pontos acima do R3 (4+ rounds completos de cada); slow starter: 6 pontos abaixo. Só rounds completos contam; R4/R5 incluem o round em que a luta acabou.')}</p></div>`;
}

export function wearHtml(id) {
  const w = wearStats(id); if (!w.n) return '';
  return `<div class="card" id="sc-wr" style="padding:.8rem 1.1rem;margin-top:.6rem"><b>${T('Career wear & tear', 'Desgaste de carreira')}</b><div class="xg"><span>${T('Octagon time', 'Tempo de octógono')} <b>${hm(w.min)}</b></span><span>${T('Head strikes absorbed', 'Golpes na cabeça absorvidos')} <b>${w.head}</b></span><span>${T('Wars (70+ significant absorbed)', 'Guerras (70+ golpes significativos absorvidos)')} <b>${w.wars}</b></span></div></div>`;
}

export function techCard(id) {
  const p = techData().per.get(id); if (!p || (!p.w.size && !p.l.size)) return '';
  const list = (m, type) => [...m].filter(([k]) => TECHK[k].t === type).sort((a, b) => b[1] - a[1] || techName(a[0]).localeCompare(techName(b[0]))).map(([k, n]) => `${techName(k)} ×${n}`).join(' · ');
  const row = (l, a, b) => (a || b) ? `<div class="sr" style="grid-template-columns:.8fr 2fr"><span class="mu">${l}</span><span>${[a && 'KO/TKO: ' + a, b && T('Submissions', 'Finalizações') + ': ' + b].filter(Boolean).join(' · ')}</span></div>` : '';
  return `<div class="card" id="sc-tc" style="padding:.8rem 1.1rem;margin-top:.6rem"><b>${T('Fast-finish arsenal (how he finishes and gets finished)', 'Arsenal de vias rápidas (como finaliza e nocauteia)')}</b>
  ${row(T('Wins by', 'Venceu por'), list(p.w, 'KO'), list(p.w, 'SUB'))}${row(T('Lost by', 'Perdeu por'), list(p.l, 'KO'), list(p.l, 'SUB'))}</div>`;
}

export function vFighters() {
  const stF = S.fRos || 'all', dvF = S.fDiv || 'ALL';
  const nAct = [...S.F.values()].filter(f => f.roster === 'active').length;
  const nOut = [...S.F.values()].filter(f => f.roster && f.roster !== 'active').length;
  M(`<h1>${T('Fighters', 'Lutadores')}</h1>
  <div class="seg" id="f-ros">
    <button type="button" data-fr="all" class="${stF === 'all' ? 'on' : ''}">${T('All', 'Todos')} (${S.F.size})</button>
    <button type="button" data-fr="active" class="${stF === 'active' ? 'on' : ''}">● ${T('Active UFC Roster', 'No Roster Atual')} (${nAct})</button>
    <button type="button" data-fr="former" class="${stF === 'former' ? 'on' : ''}">○ ${T('Former / Outside Roster', 'Fora do Roster')} (${nOut})</button>
  </div>
  <div class="ctl" style="margin-bottom:.6rem">
    <label>${T('Search by name, nickname or gym', 'Buscar por nome, apelido ou academia')}<input id="q" type="search" placeholder="${T('Search by name or nickname…', 'Buscar por nome ou apelido…')}" aria-label="search"></label>
    <label>${T('Division', 'Divisão')}<select id="f-div"><option value="ALL">${T('All divisions', 'Todas as divisões')}</option>${STD.map(d => `<option value="${esc(d)}"${d === dvF ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
  </div>
  <div id="l" style="margin-top:.6rem"></div>
  <p class="mu sm">${T('Gym and style shown in the list are retrospective labels: the current camp and a career-to-date archetype, not necessarily the camp/style at the time of each past fight.', 'Academia e estilo na lista são rótulos retrospectivos: o camp atual e um arquétipo da carreira até hoje, não necessariamente o camp/estilo na época de cada luta passada.')}</p>
  <h2>${T('My data', 'Meus dados')}</h2><p class="mu sm">${T('Photos, notes and favorites live only in this browser. Export a backup so you never lose them.', 'Fotos, anotações e favoritos ficam só neste navegador. Exporte um backup para não perdê-los.')}</p>
  <div class="acts"><button id="ex">${T('Export backup', 'Exportar backup')}</button><label class="btn">${T('Import backup', 'Importar backup')}<input type="file" accept="application/json" id="im" hidden></label></div>`);
  const row = f => {
    const an = S.an?.fighters?.[f.id];
    const dv = f.roster_div || an?.div || '';
    return `<a class="card rk" href="#/fighter/${f.id}">${av(f.id, f.name)}<span class="nm">${S.me.fav[f.id] ? '★ ' : ''}${esc(f.name)} ${rosterBadge(f.id, true)} <button type="button" class="peek-btn" data-peek="${f.id}" title="${T('Quick peek', 'Inspeção rápida')}">◉</button><small>${esc(f.nick)}${dv ? ` · ${esc(dv)}` : ''}${f.team ? ` · ${esc(f.team)}` : ''}${an?.sty ? ` · ${styLabel(an.sty)}` : ''}</small></span><span class="rt" style="font-size:1.3rem">${esc(f.record)}<small>${an?.whr_eff ? 'WHR ' + Math.round(an.whr_eff) : ''}</small></span></a>`;
  };
  const draw = () => {
    const q = $('#q').value.toLowerCase().trim(), rf = S.fRos || 'all', df = $('#f-div').value;
    let pool = [...S.F.values()];
    if (rf === 'active') pool = pool.filter(f => f.roster === 'active');
    else if (rf === 'former') pool = pool.filter(f => f.roster !== 'active');
    if (df !== 'ALL') pool = pool.filter(f => (f.roster_div || S.an?.fighters?.[f.id]?.div) === df);
    let r;
    if (q) r = pool.filter(f => (f.name + ' ' + f.nick + ' ' + (f.team || '') + ' ' + (f.country || '')).toLowerCase().includes(q)).slice(0, 100);
    else if (rf !== 'all' || df !== 'ALL') r = pool.sort((a, b) => ((S.an?.fighters?.[b.id]?.whr_eff || 0) - (S.an?.fighters?.[a.id]?.whr_eff || 0))).slice(0, 100);
    else r = pool.filter(f => S.me.fav[f.id]);
    $('#l').innerHTML = r.length ? r.map(row).join('') : `<p class="empty">${q || rf !== 'all' || df !== 'ALL' ? T('No fighter found.', 'Nenhum lutador encontrado.') : T('Type a name, pick "Active UFC Roster" above, or favorite fighters (★).', 'Digite um nome, selecione "No Roster Atual" acima ou favorite lutadores (★).')}</p>`;
  };
  $('#q').oninput = draw;
  $('#f-div').onchange = e => { S.fDiv = e.target.value; draw(); };
  $('#f-ros').onclick = e => {
    const b = e.target.closest('[data-fr]'); if (!b) return;
    S.fRos = b.dataset.fr;
    document.querySelectorAll('#f-ros button').forEach(x => x.classList.toggle('on', x.dataset.fr === S.fRos));
    draw();
  };
  draw();
  $('#ex').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(S.me)], {type:'application/json'}));
    a.download = 'sumula-backup.json'; a.click();
  };
  $('#im').onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    f.text().then(t => {
      try {
        const d = JSON.parse(t);
        S.me = {ph:{...S.me.ph, ...d.ph}, fav:{...S.me.fav, ...d.fav}, note:{...S.me.note, ...d.note}, log:{...S.me.log, ...d.log}};
        saveMe(); draw();
      } catch { alert(T('Invalid file.', 'Arquivo inválido.')); }
    });
  };
}

export function spark(h) {
  if (h.length < 2) return '';
  const W = 600, Hh = 130, v = h.map(x => x.a), lo = Math.min(...v), hi = Math.max(...v);
  const X = i => i / (h.length - 1) * W, Y = y => Hh - 5 - (y - lo) / (hi - lo || 1) * (Hh - 10);
  const svg = `<svg class="sp" viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none" role="img"><polyline points="${h.map((x, i) => `${X(i)},${Y(x.a)}`).join(' ')}" fill="none" stroke="var(--gd)" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg>`;
  const dots = h.map((x, i) => x.t ? `<button type="button" class="spd" style="left:${(X(i) / W * 100).toFixed(2)}%;top:${(Y(x.a) / Hh * 100).toFixed(2)}%" data-t="${esc(x.t)}" aria-label="${esc(x.t)}" onclick="spI(this)" onmouseenter="spI(this)" onfocus="spI(this)"></button>` : '').join('');
  return `<div class="spw"><div class="spi">${h.some(x => x.t) ? T('Tap or hover a point to see the fight', 'Toque ou passe o mouse num ponto para ver a luta') : ''}</div><div class="spc">${svg}${dots}</div></div>`;
}

export function spI(b) {
  const w = b.closest('.spw'); w.querySelector('.spi').textContent = b.dataset.t;
  w.querySelectorAll('.spd.on').forEach(x => x.classList.remove('on')); b.classList.add('on');
}

export function jmp(id) { const el = document.getElementById(id); if (el) el.scrollIntoView({behavior: 'smooth', block: 'start'}); }

export function fighterPack(id) {
  const rd = [0, 1, 2, 3, 4].map(() => ({l: 0, n: 0})), tg = {Head: 0, Body: 0, Leg: 0, Distance: 0, Clinch: 0, Ground: 0};
  for (const f of S.fg) {
    if (mid(f.a.id) !== id && mid(f.b.id) !== id) continue;
    const me = mid(f.a.id) === id ? 'a' : 'b', full = /decision/i.test(f.method || ''), last = parseInt(f.round) || 0;
    (f.rounds?.totals || []).forEach((r, i) => { if (i < 5 && r[me] && (full || i + 1 < last)) { rd[i].l += num(r[me]['Sig. str.']); rd[i].n++; } });
    if (f.sig) for (const k in tg) tg[k] += num(f.sig[me]?.[k]);
  }
  const rv = rd.map(r => r.n >= 3 ? r.l / r.n : null), mx = Math.max(...rv.filter(v => v != null), 1), t1 = tg.Head + tg.Body + tg.Leg, t2 = tg.Distance + tg.Clinch + tg.Ground;
  const L = {Head: T('Head', 'Cabeça'), Body: T('Body', 'Corpo'), Leg: T('Leg', 'Perna'), Distance: T('Distance', 'Distância'), Clinch: 'Clinch', Ground: T('Ground', 'Solo')};
  return {cardio: rv.map((v, i) => v == null ? null : ['R' + (i + 1), v.toFixed(1), v / mx]).filter(Boolean), sig: t1 + t2 ? Object.keys(tg).map((k, i) => [L[k], tg[k] / ((i < 3 ? t1 : t2) || 1)]) : []};
}

export function photo(id, file) {
  const r = new FileReader();
  r.onload = () => {
    const i = new Image();
    i.onload = () => {
      const c = document.createElement('canvas'), z = 192, s = Math.min(i.width, i.height);
      c.width = c.height = z;
      c.getContext('2d').drawImage(i, (i.width - s) / 2, (i.height - s) / 2, s, s, 0, 0, z, z);
      S.me.ph[id] = c.toDataURL('image/jpeg', .8); saveMe(); vFighter(id);
    };
    i.src = r.result;
  };
  r.readAsDataURL(file);
}

export async function vFighter(id) {
  id = mid(id); const p = S.F.get(id);
  if (!p) return M(empty());
  // Detalhe sob demanda: carrega só os chunks dos anos em que este
  // lutador lutou, para agg()/roundsProfile()/wearStats()/analysis()
  // verem totals/sig/rounds sem baixar os 34 anos.
  if (!S.legacyFullLoad) {
    M(`<p class="mu" style="padding:2rem 0">${T('Loading fighter stats…', 'Carregando estatísticas do lutador…')}</p>`);
    await ensureFighterDetail(id);
    if (location.hash !== '#/fighter/' + id) return;
  }
  const fs = S.fg.filter(f => mid(f.a.id) === id || mid(f.b.id) === id).sort((a, b) => b.date < a.date ? -1 : 1);
  const own = [...new Set(fs.map(f => f.div))], opts = ['ALL', ...own];
  const d = S.ps.id === id && opts.includes(S.ps.d) ? S.ps.d : (S.div !== 'ALL' && own.includes(S.div) ? S.div : 'ALL');
  const E = getE(d), me = E.RM.get(id), N = E.N.get(id) || [], nm = new Map(N.map(n => [n.f, n])), el = r => Math.round(1500 + U * r);
  const skip = ['id', 'name', 'nick', 'record', 'img', 'flag', 'espn_id', 'espn_checked', 'espn_v', 'espn_h', 'espn_r', 'hometown', 'base_arts', 'origin', 'sherdog_id', 'sherdog_url', 'tapology_id', 'tapology_url', 'wd_qid', 'wd_checked', 'leg_reach', 'style', 'origin_src', 'ufc_checked', 'ufc_found', 'ufc_slug'];
  const hist = [...fs].reverse().map(f => {
    const a = mid(f.a.id) === id, o = a ? f.b : f.a, r = f.res === 'draw' ? 'D' : f.res === 'nc' ? 'NC' : (f.res === (a ? 'a' : 'b') ? 'W' : 'L');
    const n = nm.get(f.id), lk = `#/event/${f.ev}/${f.id}`;
    let ex = `<span class="mu sm">${f.res === 'nc' ? T('no points', 'sem pontos') : T('outside scope', 'fora do escopo')}</span>`, sub = '';
    if (n) {
      const q = n.gs[0].o, pc = 1 / (1 + Math.exp(q.r - n.r)), m = isTitle(f) ? 1 + CANONICAL_PARAMS.title : 1;
      const dl = r === 'W' ? 40 * m * dom(f) * (1 - pc) : r === 'L' ? -40 * m * pc : 40 * m * (.5 - pc);
      ex = `<span style="text-align:right"><b class="${dl >= 0 ? 'up' : 'dn'}">${dl >= 0 ? '+' : ''}${dl.toFixed(1)}</b><br><span class="mu sm">${T('rating', 'nota')} ${el(n.r)}</span></span>`;
      sub = `, ${T('win chance', 'chance')} ${Math.round(pc * 100)}%, ${T('opponent then', 'rival na época')} ${el(q.r)}, ${T('opponent peak', 'pico do rival')} ${Math.round(E.RM.get(q.id).pk)}`;
    }
    return `<div class="h"><a class="mu" href="${lk}" style="text-decoration:underline">${fmt(f.date)}</a><span><b class="${r === 'W' ? 'up' : r === 'L' ? 'dn' : ''}">${S.pt ? {W:'V', L:'D', D:'E', NC:'SR'}[r] : r}</b> <a href="#/fighter/${mid(o.id)}"><b>${esc(name(o))}</b></a>${bonusIcon(id, f.id)}<br><span class="mu sm">${esc(f.method)} ${f.round ? 'R' + esc(f.round) : ''}, ${esc(f.div)}${isTitle(f) ? ', ' + (TG(E.tag.get(f.id), r === 'W') || T('title fight', 'cinturão')) : ''}${sub}</span><br><a class="sm" style="color:var(--gd)" href="${lk}">${T('View fight and stats', 'Ver luta e estatísticas')}</a></span>${ex}</div>`;
  }).join('');
  const wl = [];
  for (const f of fs) {
    const n = nm.get(f.id); if (!n || f.res === 'nc') continue;
    const a = mid(f.a.id) === id;
    wl.push({f, r: f.res === 'draw' ? 'D' : (f.res === (a ? 'a' : 'b') ? 'W' : 'L'), o: a ? f.b : f.a, q: n.gs[0].o.r});
  }
  const bw = wl.filter(x => x.r === 'W').sort((x, y) => y.q - x.q).slice(0, 3);
  const wr = wl.filter(x => x.r === 'L').sort((x, y) => x.q - y.q)[0];
  const sos = wl.length ? wl.reduce((a, x) => a + x.q, 0) / wl.length : null;
  const li = (x, c) => `<div class="sr" style="grid-template-columns:1fr auto auto"><a href="#/event/${x.f.ev}/${x.f.id}" style="color:${c}"><b>${esc(name(x.o))}</b></a><span class="mu">${fmt(x.f.date)}</span><span>${el(x.q)}</span></div>`;
  const resume = wl.length ? `<div class="card" style="padding:.8rem 1.1rem"><b>${T('Résumé highlights', 'Destaques da campanha')}</b>${bw.length ? `<p class="mu sm" style="margin:.5rem 0 0">${T('Best wins (opponent rating then)', 'Melhores vitórias (nota do rival na época)')}</p>${bw.map(x => li(x, 'var(--win)')).join('')}` : ''}${wr ? `<p class="mu sm" style="margin:.5rem 0 0">${T('Worst loss', 'Pior derrota')}</p>${li(wr, 'var(--loss)')}` : ''}${sos != null ? `<p class="mu sm" style="margin:.6rem 0 0">${T('Strength of schedule: average opponent rating', 'Força do calendário: nota média dos rivais')} <b style="color:var(--tx)">${el(sos)}</b></p>` : ''}</div>` : '';
  const crk = S.urk?.fighters?.[id], anF = S.an?.fighters?.[id];
  const opaHtml = anF && anF.opa_s != null ? `<div class="xg" style="margin-top:.4rem;border-top:1px solid var(--ln);padding-top:.4rem">
    ${anF.sty ? `<span>${T('Tactical Archetype', 'Arquétipo Tático')}: <b>${styLabel(anF.sty)}</b></span>` : ''}
    <span>OPA™ ${T('Striking vs Rival Def.', 'Trocação Ajustada')}: <b class="${anF.opa_s >= 0 ? 'up' : 'dn'}">${anF.opa_s >= 0 ? '+' : ''}${anF.opa_s}/min</b> <span class="mu sm">(${T('raw', 'bruto')} ${anF.raw_s || 0}/m)</span></span>
    <span>OPA™ ${T('Defense vs Rival Str.', 'Defesa Ajustada')}: <b class="${anF.opa_d >= 0 ? 'up' : 'dn'}">${anF.opa_d >= 0 ? '+' : ''}${anF.opa_d}/min</b></span>
    <span>OPA™ ${T('Wrestling Pressure', 'Pressão de Quedas')}: <b class="${anF.opa_g >= 0 ? 'up' : 'dn'}">${anF.opa_g >= 0 ? '+' : ''}${anF.opa_g}/15m</b></span>
    ${anF.stam ? `<span>${T('State-Free Cardio', 'Cardio Livre de Viés')}: <b>${Math.round(anF.stam * 100)}%</b></span>` : ''}
    ${anF.chin ? `<span>${T('Chin Index', 'Índice de Queixo')}: <b>${anF.chin}/100</b></span>` : ''}
    ${anF.wt_mv ? `<span>${anF.wt_mv[0] > 0 ? '⬆️ ' + T('Moved up', 'Subiu') : '⬇️ ' + T('Moved down', 'Desceu')}: <b>${esc(anF.wt_mv[1])} → ${esc(anF.wt_mv[2])}</b></span>` : ''}
  </div>` : '';
  const rkCard = (crk || opaHtml) ? `<div class="card" style="padding:.8rem 1.1rem"><b>${T('Advanced Metrics (OPA™) & Official UFC Ranking', 'Métricas Ajustadas (OPA™) & Ranking Oficial UFC')}</b>
    ${opaHtml}
    ${(anF?.sty || p.team) ? `<p class="mu sm">${T('Retrospective labels: the tactical archetype summarizes the career to date and the gym is the current camp; neither is necessarily what applied before each past fight.', 'Rótulos retrospectivos: o arquétipo tático resume a carreira até hoje e a academia é o camp atual; nenhum dos dois é necessariamente o que valia antes de cada luta passada.')}</p>` : ''}
    ${crk ? `<div class="xg" style="margin-top:.4rem;border-top:1px solid var(--ln);padding-top:.4rem">${crk.cur_rank != null ? `<span>${T('Current Official Rank', 'Ranking Oficial Atual')}: <b>${crk.cur_rank === 0 ? '👑 ' + T('Champion', 'Campeão') : '#' + crk.cur_rank} (${esc(crk.cur_div)})</b></span>` : ''}${crk.p4p ? `<span>P4P: <b>#${crk.p4p}</b></span>` : ''}${crk.peak != null ? `<span>${T('Career Peak Rank', 'Melhor Posição Oficial')}: <b>${crk.peak === 0 ? T('Champion', 'Campeão') : '#' + crk.peak} (${esc(crk.peak_div)})</b></span>` : ''}<span>${T('Weeks in Top 15', 'Semanas no Top 15')}: <b>${crk.w15 || 0}</b></span>${crk.w5 ? `<span>${T('Weeks in Top 5', 'Semanas no Top 5')}: <b>${crk.w5}</b></span>` : ''}${crk.wp4p ? `<span>${T('Weeks in P4P', 'Semanas no P4P')}: <b>${crk.wp4p}</b></span>` : ''}${crk.next ? `<span>📅 ${T('Next / Status', 'Próxima / Status')}: <b>${esc(crk.next)}</b></span>` : ''}</div>` : ''}
  </div>` : '';
  const bonusCard = rkCard + bonusLine(id) + techCard(id);
  M(`<a class="mu" href="#/fighters">${T('Search fighters', 'Buscar lutadores')}</a>
  <div class="hero">${av(id, p.name, 'big')}<div><h1>${S.me.fav[id] ? '★ ' : ''}${esc(p.name)}</h1><div style="display:flex;flex-wrap:wrap;gap:.4rem;align-items:center;margin:.2rem 0 .3rem">${rosterBadge(id)}${anF?.sty ? `<span class="tag" style="background:var(--s2);color:var(--tx)">${styLabel(anF.sty)}</span>` : ''}${p.roster_div ? `<span class="mu sm">📌 ${esc(p.roster_div)}</span>` : ''}</div><span class="mu">${esc(p.nick)} ${esc(p.record)}${p.country ? ` • ${esc(p.country)}` : ''}${p.team ? ` (${esc(p.team)})` : ''}</span></div></div>
  <div class="acts"><button id="fv">${S.me.fav[id] ? T('★ Favorite', '★ Favorito') : T('☆ Add to favorites', '☆ Favoritar')}</button><label class="btn">${T('Photo', 'Foto')}<input type="file" accept="image/*" id="ph" hidden></label>${S.me.ph[id] ? `<button id="rp">${T('Remove photo', 'Remover foto')}</button>` : ''}<a class="btn" href="#/lab/sim/${id}">${T('Simulate a fight', 'Simular luta')}</a><a class="btn" href="#/lab/sim/${id}/xray">${T('X-Ray', 'Raio-X')}</a>${extLinks(p)}<span class="xbar" data-xk="fighter"></span></div>
  <div class="seg jmp" id="fj">${me ? jchip('sc-rate', '📊 ' + T('Rating & evolution', 'Nota & Evolução')) : ''}${resume || bonusCard ? jchip('sc-hi', '🏆 ' + T('Highlights', 'Destaques')) : ''}${jchip('sc-an', '🧬 ' + T('Tactical analysis', 'Análise Tática'))}${jchip('sc-notes', '📝 ' + T('Notes & profile', 'Notas & Ficha'))}${jchip('sc-hist', '🥊 ' + T('History', 'Histórico'))}</div>
  <label class="ctl" style="display:grid"><span class="mu sm">${T('Rating scope', 'Escopo da nota')}</span><select id="ps">${opts.map(o => `<option value="${esc(o)}"${o === d ? ' selected' : ''}>${o === 'ALL' ? T('General (all fights)', 'Geral (todas as lutas)') : esc(o)}</option>`).join('')}</select></label>
  ${me ? `<div class="card" id="sc-rate" style="padding:1rem 1.1rem"><div style="display:flex;justify-content:space-between;align-items:end;gap:1rem"><div><span class="mu sm">${T('Current rating', 'Nota atual')}</span><div class="rt" style="text-align:left;font-size:3rem">${Math.round(me.cur)}</div></div><span class="mu sm" style="text-align:right">${T('peak rating', 'nota máxima')} ${Math.round(me.pk)} ${T('in', 'em')} ${me.pkd.slice(0, 4)}<br>${T('all-time score', 'pontuação histórica')} ${Math.round(me.hs)}${me.cq + me.df + me.iv ? `<br>${T('belt', 'cinturão')}: ${me.cq} ${T('won', 'conq.')}, ${me.df} ${T('def.', 'def.')}${me.iv ? `, ${me.iv} ${T('interim', 'interino')}` : ''}` : ''}<br>${me.w}-${me.l}-${me.d}</span></div>${spark(N.map(n => { const f = fs.find(x => x.id === n.f), o = n.gs[0].o, s_ = n.gs[0].s, r_ = s_ === 1 ? (S.pt ? 'V' : 'W') : s_ === 0 ? (S.pt ? 'D' : 'L') : (S.pt ? 'E' : 'D'); return {a: el(n.r), t: f ? `${fmt(n.dt)} · vs ${S.F.get(o.id)?.name || o.id} · ${r_}${f.method ? ' (' + f.method + ')' : ''} · ${T('rating', 'nota')} ${el(n.r)}` : ''}; }))}</div>` : ''}
  <div id="sc-hi">${resume}${bonusCard}</div>${window.XP ? window.XP(id) : ''}
  <h2 id="sc-an">${T('Analysis', 'Análise')}</h2>${analysis(id)}${precDefHtml(id)}${roundsHtml(id)}${wearHtml(id)}
  <h2 id="sc-notes">${T('My notes', 'Minhas anotações')}</h2><textarea id="nt" placeholder="${T('Write anything about this fighter…', 'Escreva o que quiser sobre este lutador…')}">${esc(S.me.note[id] || '')}</textarea>
  <h2>${T('Profile', 'Ficha')}</h2><dl class="card bio">${Object.entries(p).filter(([k]) => !skip.includes(k)).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}${bioExtra(p)}</dl>
  <h2 id="sc-hist">${T('Fight history', 'Histórico')}</h2><p class="mu sm">${T('Per fight: points won or lost (right, with the rating after the fight), win chance, both ratings then, and the opponent’s peak. Tap the date or "View fight" to open the fight with full stats.', 'Em cada luta: pontos ganhos ou perdidos (à direita, com a nota depois da luta), chance de vitória, nota dos dois na época e pico do rival. Toque na data ou em "Ver luta" para abrir a luta com todas as estatísticas.')}</p>${hist || empty()}`);
  XEXP.reg('fighter', () => {
    const pk_ = fighterPack(id), res_ = f => { const a = mid(f.a.id) === id; const r = f.res === 'draw' ? 'D' : f.res === 'nc' ? 'NC' : (f.res === (a ? 'a' : 'b') ? 'W' : 'L'); return S.pt ? {W: 'V', L: 'D', D: 'E', NC: 'SR'}[r] : r; };
    const hi = [];
    if (bw.length) hi.push({k: T('Best wins', 'Melhores vitórias'), v: bw.map(x => `${name(x.o)} (${el(x.q)})`).join(', ')});
    if (wr) hi.push({k: T('Worst loss', 'Pior derrota'), v: `${name(wr.o)} (${el(wr.q)})`});
    if (sos != null) hi.push({k: T('Average rival rating', 'Nota média dos rivais'), v: String(el(sos))});
    const bx = bonusMap().get(id); if (bx && (bonusTot(bx) || bx.fin25)) hi.push({k: T('Night bonuses', 'Bônus da Noite'), v: `${bonusTot(bx)} (${bx.fotn} FOTN, ${bx.perf + bx.ko + bx.sub} Performance/KO/Sub${bx.fin25 ? ` + ${bx.fin25}× $25k Finish` : ''}) · ~$${bx.usd.toLocaleString('en-US')}k`});
    if (me) hi.push({k: T('UFC record', 'Cartel no UFC'), v: `${me.w}-${me.l}-${me.d}${me.cq + me.df ? ` · ${T('title wins', 'vitórias de cinturão')} ${me.cq + me.df}` : ''}`});
    return {kind: 'fighter', title: p.name, file: 'atleta-' + XEXP.slug(p.name), share: false, sub: `${p.nick ? '“' + p.nick + '” · ' : ''}${p.record || ''}${p.country ? ' · ' + p.country : ''}${p.team ? ' · ' + p.team : ''}`,
      fighter: {id, name: p.name, photo: photoOf(id), cur: me ? Math.round(me.cur) : null, pk: me ? Math.round(me.pk) : null, pkYear: me ? me.pkd.slice(0, 4) : '', hs: me ? Math.round(me.hs) : null, scope: d, series: N.map(n => el(n.r)), hi, sig: pk_.sig, cardio: pk_.cardio},
      cols: [T('Date', 'Data'), T('Opponent', 'Adversário'), T('Result', 'Resultado'), T('Method', 'Método'), 'Round', T('Division', 'Divisão'), T('Title', 'Cinturão'), T('Rating after', 'Nota depois')],
      rows: fs.map(f => { const a = mid(f.a.id) === id, o = a ? f.b : f.a, n = nm.get(f.id); return [f.date, name(o), res_(f), f.method || '', f.round ? 'R' + f.round : '', f.div, f.title ? T('Title', 'Cinturão') : '', n ? el(n.r) : '']; })};
  });
  $('#fv').onclick = () => { S.me.fav[id] ? delete S.me.fav[id] : S.me.fav[id] = 1; saveMe(); vFighter(id); };
  $('#ph').onchange = e => e.target.files[0] && photo(id, e.target.files[0]);
  const rp = $('#rp'); if (rp) rp.onclick = () => { delete S.me.ph[id]; saveMe(); vFighter(id); };
  $('#nt').oninput = e => { S.me.note[id] = e.target.value; saveMe(); };
  $('#ps').onchange = e => { S.ps = {id, d: e.target.value}; vFighter(id); };
}

export function analysis(id) {
  const fs = S.fg.filter(f => f.res !== 'nc' && (mid(f.a.id) === id || mid(f.b.id) === id)), o = agg(id, 'all');
  const rd = [0, 1, 2, 3, 4].map(() => ({l:0, a:0, n:0})), tg = {Head:0, Body:0, Leg:0, Distance:0, Clinch:0, Ground:0};
  for (const f of fs) {
    const me = mid(f.a.id) === id ? 'a' : 'b', op = me === 'a' ? 'b' : 'a', full = /decision/i.test(f.method || ''), last = parseInt(f.round) || 0;
    (f.rounds?.totals || []).forEach((r, i) => {
      if (i < 5 && r[me] && (full || i + 1 < last)) { rd[i].l += num(r[me]['Sig. str.']); rd[i].a += num(r[op]?.['Sig. str.']); rd[i].n++; }
    });
    if (f.sig) for (const k in tg) tg[k] += num(f.sig[me]?.[k]);
  }
  if (o.min < 15) return `<p class="mu sm">${T('Not enough fight stats yet.', 'Ainda não há estatísticas suficientes.')}</p>`;
  const ln = (l, v, fr) => `<div class="sr" style="grid-template-columns:9.5rem 1fr auto;align-items:center"><span class="mu">${l}</span><i class="mb" style="margin:0"><b style="width:${Math.max(0, Math.min(1, fr)) * 100}%"></b></i><span>${v}</span></div>`;
  const rv = rd.map(r => r.n >= 3 ? r.l / r.n : null), mx = Math.max(...rv.filter(v => v != null), 1), ch = rv[0] && rv[2] != null ? (rv[2] - rv[0]) / rv[0] : null;
  const t1 = tg.Head + tg.Body + tg.Leg || 1, t2 = tg.Distance + tg.Clinch + tg.Ground || 1, sl = o.sl, al = o.al, py = sl * sl / ((sl * sl + al * al) || 1), ac = o.w / ((o.w + o.l) || 1), lw = o.l || 1;
  return `<div class="card" style="padding:.8rem 1.1rem"><b>${T('Cardio: significant strikes landed per round', 'Cardio: golpes significativos acertados por round')}</b>
  ${rv.map((v, i) => v == null ? '' : ln('R' + (i + 1) + ` (${rd[i].n})`, v.toFixed(1), v / mx)).join('')}${ch != null ? `<p class="mu sm">${T('Round 3 vs round 1', 'Round 3 vs round 1')}: <b class="${ch < 0 ? 'dn' : 'up'}">${ch > 0 ? '+' : ''}${(ch * 100).toFixed(0)}%</b>. ${T('Only completed rounds are counted.', 'Só rounds completos entram na conta.')}</p>` : ''}</div>
  <div class="card" style="padding:.8rem 1.1rem"><b>${T('Striking signature (share of significant strikes landed)', 'Assinatura de golpes (parcela dos golpes significativos acertados)')}</b>
  ${['Head', 'Body', 'Leg', 'Distance', 'Clinch', 'Ground'].map((k, i) => ln(lb(k), ((tg[k] / (i < 3 ? t1 : t2)) * 100).toFixed(0) + '%', tg[k] / (i < 3 ? t1 : t2))).join('')}</div>
  <div class="card" style="padding:.8rem 1.1rem"><b>${T('Durability and results', 'Durabilidade e resultados')}</b>
  ${ln(T('Knockdowns absorbed / 15 min', 'Knockdowns sofridos / 15 min'), (15 * o.kdo / o.min).toFixed(2), 15 * o.kdo / o.min / 1.5)}${ln(T('Losses by KO/TKO', 'Derrotas por KO/TKO'), `${o.Ls.KO} / ${o.l}`, o.Ls.KO / lw)}${ln(T('Wins by KO/TKO', 'Vitórias por KO/TKO'), `${o.W.KO} / ${o.w}`, o.W.KO / (o.w || 1))}${ln(T('Wins by submission', 'Vitórias por finalização'), `${o.W.SUB} / ${o.w}`, o.W.SUB / (o.w || 1))}${ln(T('Wins by decision', 'Vitórias por decisão'), `${o.W.DEC} / ${o.w}`, o.W.DEC / (o.w || 1))}
  <p class="mu sm">${T('Pythagorean expectation (strikes landed² vs absorbed², an estimate)', 'Expectativa pitagórica (golpes acertados² vs recebidos², uma estimativa)')}: ${(py * 100).toFixed(0)}% ${T('expected vs', 'esperado vs')} ${(ac * 100).toFixed(0)}% ${T('actual win rate', 'de vitórias reais')} → <b class="${ac >= py ? 'up' : 'dn'}">${ac >= py ? T('overperforming', 'acima do esperado') : T('underperforming', 'abaixo do esperado')}</b>.</p></div>`;
}
