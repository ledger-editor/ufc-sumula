/* js/views/home.js — Fase 2 (ES Modules). Tela Início. */
import { $, M, S, T, YR, av, esc, fmt, mid } from '../state.js';
import { CANONICAL_PARAMS, getE, p4p, pc, probs } from '../models.js';
import { paintValterColumn } from '../valter.js';

/* ---------- Views ---------- */
export const ACTIVE_DIVS = ['Heavyweight', 'Light Heavyweight', 'Middleweight', 'Welterweight', 'Lightweight', 'Featherweight', 'Bantamweight', 'Flyweight', "Women's Bantamweight", "Women's Flyweight", "Women's Strawweight"];

export function vHome() {
  const E = getE('ALL'), now = Date.now(), cut = new Date(now - CANONICAL_PARAMS.act * YR).toISOString().slice(0, 10);
  const champs = ACTIVE_DIVS.map(dv => {
    const r = E.rg.filter(x => !x.end && x.div === dv && now - Date.parse(x.last) < 3 * YR).sort((a, b) => b.start < a.start ? -1 : 1)[0];
    return {dv, r, f: r ? S.F.get(r.id) : null};
  });
  const topP4P = p4p(false).filter(x => x.n >= 3).sort((a, b) => b.v - a.v).slice(0, 5);
  // Maior sequência ativa de vitórias no UFC
  const strk = new Map();
  for (const f of [...S.fg].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (b.ord || 0) - (a.ord || 0))) {
    if (f.res === 'nc' || f.res === 'draw') {
      if (f.res === 'draw') { strk.set(mid(f.a.id), 0); strk.set(mid(f.b.id), 0); }
      continue;
    }
    const w = mid(f[f.res].id), l = mid(f[f.res === 'a' ? 'b' : 'a'].id);
    strk.set(w, (strk.get(w) || 0) + 1);
    strk.set(l, 0);
  }
  const activeIds = new Set(E.rows.filter(r => r.last >= cut).map(r => r.id));
  const bestStreak = [...strk.entries()].filter(([id, s]) => s >= 3 && activeIds.has(id)).sort((a, b) => b[1] - a[1]).slice(0, 4);

  let upHtml = '';
  const nx = S.up && S.up[0];
  if (nx) {
    const days = Math.ceil((Date.parse(nx.date + 'T00:00:00') - now) / 864e5);
    const when = days > 1 ? T(`in ${days} days`, `em ${days} dias`) : days === 1 ? T('tomorrow', 'amanhã') : T('today', 'hoje');
    const mf = nx.fights && nx.fights[0];
    let mainHtml = '';
    if (mf) {
      const ia = mid(mf.a.id), ib = mid(mf.b.id), pr = probs(ia, ib, mf.div);
      mainHtml = `<div class="fx" style="margin-top:.7rem"><span class="fa">${esc(mf.a.name)}</span><span class="mu">vs</span><span class="fa">${esc(mf.b.name)}</span></div>
      ${pr ? `<div class="fav" style="margin-top:.5rem"><i style="width:${(pr.pB * 100).toFixed(1)}%"></i></div><div class="fvl"><b>${pc(pr.pB)}</b><span class="mu sm">${T('Model blend', 'Modelo combinado')} · ${esc(mf.div)}</span><b>${pc(1 - pr.pB)}</b></div>` : `<p class="mu sm" style="margin:.4rem 0 0">${esc(mf.div)}</p>`}`;
    }
    upHtml = `<h2>${T('Next UFC event', 'Próximo evento do UFC')}</h2><div class="card" style="padding:1rem 1.1rem">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:.6rem;flex-wrap:wrap"><b>${esc(nx.name)}</b><span class="tag">${fmt(nx.date)} · ${when}</span></div>
      <p class="mu sm" style="margin:.25rem 0 0">${esc(nx.location || '')} · ${nx.fights?.length || 0} ${T('fights', 'lutas')}</p>
      ${mainHtml}
      <div class="acts" style="margin-top:.8rem;margin-bottom:0"><a class="btn" href="#/central/eventos">${T('Full card & picks', 'Card completo & palpites')}</a>${mf ? `<a class="btn" href="#/lab/sim/${mid(mf.a.id)}/${mid(mf.b.id)}">${T('Simulate main event', 'Simular luta principal')}</a>` : ''}</div>
    </div>`;
  }

  M(`<h1>${T('UFC Central', 'Central UFC')}</h1>
  <p class="mu sm">${S.ev.length} ${T('events', 'eventos')} · ${S.fg.length.toLocaleString(S.pt ? 'pt-BR' : 'en-US')} ${T('fights', 'lutas')} · ${S.F.size.toLocaleString(S.pt ? 'pt-BR' : 'en-US')} ${T('fighters', 'lutadores')}</p>
  <div id="valter-col"></div>
  <div class="card" style="padding:.85rem 1.1rem;display:flex;justify-content:space-between;align-items:center;gap:.8rem;flex-wrap:wrap;border-left:3px solid var(--gd)">
    <div><b>🎮 ${T('UFC Promoter Sim & Lab Games: Matchmaker War Room + Secret DNA', 'Simulador de Promoter & Games: War Room do Matchmaker + DNA Secreto')}</b><div class="mu sm">${T('Choose from 8 world arenas, manage fighter purses & weigh-in drama, and simulate round-by-round UFC cards — or play today’s Secret DNA.', 'Escolha entre 8 arenas mundiais, gerencie bolsas e pesagem e simule eventos completos round a round — ou jogue o DNA Secreto do dia.')}</div></div>
    <div style="display:flex;gap:.4rem;flex-wrap:wrap"><a class="btn" style="background:linear-gradient(180deg,var(--gd2),var(--gd));color:var(--ink-on-gd);font-weight:800" href="#/jogos/matchmaker">🏟️ ${T('Matchmaker War Room', 'War Room Matchmaker')}</a><a class="btn" href="#/jogos/dna">🧬 ${T('Secret DNA', 'DNA Secreto')}</a></div>
  </div>
  ${upHtml}
  <h2>${T('Current UFC Champions', 'Campeões Atuais do UFC')}</h2>
  <div class="chgrid">${champs.map(({dv, r, f}) => r && f ? `<a class="card chc" href="#/fighter/${r.id}">${av(r.id, f.name, 'sm')}<div><div class="chd">${esc(dv)}</div><div class="chn">${esc(f.name)}</div><div class="mu sm">${r.def} ${T('def.', 'def.')} · ${T('since', 'desde')} ${r.start.slice(0, 4)}</div></div></a>` : `<div class="card chc"><span class="ring sm"><span>—</span></span><div><div class="chd">${esc(dv)}</div><div class="mu sm">${T('Vacant', 'Vago')}</div></div></div>`).join('')}</div>
  <div class="xs" style="margin-top:.8rem">
    <div><h2>${T('Top 5 Pound-for-Pound (WHR)', 'Top 5 Pound-for-Pound (WHR)')}</h2><div class="card" style="padding:.5rem .9rem">${topP4P.map((x, i) => `<a class="sr" style="grid-template-columns:1.5rem 1fr auto;align-items:center" href="#/fighter/${x.id}"><b style="color:var(--gd)">${i + 1}</b><span><b>${esc(S.F.get(x.id)?.name || x.id)}</b> <span class="mu sm">${esc(x.div)}</span></span><b>${x.v.toFixed(2)}σ</b></a>`).join('')}</div></div>
    <div><h2>${T('Longest active UFC win streaks', 'Maiores sequências ativas no UFC')}</h2><div class="card" style="padding:.5rem .9rem">${bestStreak.map(([id, s]) => `<a class="sr" style="grid-template-columns:1fr auto;align-items:center" href="#/fighter/${id}"><b>${esc(S.F.get(id)?.name || id)}</b><b class="up">${s} ${T('wins', 'vitórias')}</b></a>`).join('')}</div></div>
  </div>`);
  paintValterColumn($('#valter-col'), null); // coluna pós-card do último evento, se existir
}
