/* js/ui.js — Fase 2 (ES Modules). Chrome da interface: sheets, busca global, peek e componentes compartilhados entre telas. (O menu "Mais" foi removido na Fase 3: a navegação agora é por pilares, em js/router.js.) */
import { $, NRM, S, T, YR, av, esc, fmt, mid, saveMe, styLabel } from './state.js';
import { NONSTD, RD_OPTS, STD, agg, divOf, ensureCards, getE, lastName, league, meth, pbest, pc, physDecay, probs, rdTot, rt, sg, sigRows, sigShares, sr, tapeExtra } from './models.js';
import { XEXP } from './export.js';

export async function upxToggle(k) {
  if (!S.upX) S.upX = new Set();
  if (S.upX.has(k)) S.upX.delete(k); else { S.upX.add(k); await ensureCards(); }
  drawUp();
}

export function upRound(spec) {
  const [ev, ia, ib, r, v] = spec.split(':'), k = `${ev}:${ia}:${ib}`, E = S.up.find(x => x.id === ev);
  const L = S.me.log[k] || (S.me.log[k] = {date: E?.date, a: ia, b: ib}), fi = E && E.fights.find(f => mid(f.a.id) === ia && mid(f.b.id) === ib), n = fi && (fi.title || E.fights.indexOf(fi) === 0) ? 5 : 3;
  const a = Array.from({length: n}, (_, i) => (L.rds && L.rds[i] != null ? L.rds[i] : null));
  a[+r] = a[+r] === +v ? null : +v; L.rds = a; saveMe(); drawUp();
}

export function scoreCtl(e, f, i, ia, ib, k) {
  const n = f.title || i === 0 ? 5 : 3, L = S.me.log[k], v = (L && L.rds) || [], t = rdTot(v), la = lastName(f.a.name), lb = lastName(f.b.name);
  return `<p class="mu sm" style="margin:.7rem 0 .2rem">${T('Live scorecard', 'Scorecard ao vivo')} · ${n} ${T('rounds', 'rounds')} · A = ${esc(la)}, B = ${esc(lb)}</p>` +
    Array.from({length: n}, (_, r) => `<div class="rdrow"><b>R${r + 1}</b>${RD_OPTS.map(([x, l]) => `<button class="pk${v[r] === x ? ' on' : ''}" data-rd="${k}:${r}:${x}">${l}</button>`).join('')}</div>`).join('') +
    (t.n ? `<p style="margin:.3rem 0"><b>${esc(la)} ${t.a}</b> – <b>${esc(lb)} ${t.b}</b> <span class="mu sm">(${t.n}/${n} ${T('rounds scored', 'rounds pontuados')})</span></p>` : '');
}

export function upxHtml(e, f, i, ia, ib, k, pr, pb) {
  const A = S.F.get(ia) || {}, B = S.F.get(ib) || {}, cd = S.cdj && S.cdj.cards, es = S.cdj && S.cdj.est, age = p => { const t = Date.parse(p.DOB); return t ? ((Date.now() - t) / YR).toFixed(1) : '-'; };
  let h = sr(T('Reach', 'Envergadura'), esc(A.Reach || '-'), esc(B.Reach || '-')) + sr(T('Height', 'Altura'), esc(A.Height || '-'), esc(B.Height || '-')) + sr(T('Age', 'Idade'), age(A), age(B)) + sr(T('Stance', 'Base'), esc(A.STANCE || '-'), esc(B.STANCE || '-')) + tapeExtra(A, B);
  const ca = cd && cd[ia], cb = cd && cd[ib], ea = es && es[ia], eb = es && es[ib], ov = (c, x) => c ? c[0] : x ? x[0] : null, oa0 = ov(ca, ea), ob0 = ov(cb, eb);
  if (oa0 != null || ob0 != null) h += sr('OVR', oa0 == null ? '-' : oa0 + (ca ? '' : '*'), ob0 == null ? '-' : ob0 + (cb ? '' : '*'), oa0 || 0, ob0 || 0);
  if (ca || cb) ATL().forEach((l, j) => { h += sr(l, ca ? ca[j + 1] : '-', cb ? cb[j + 1] : '-', ca ? ca[j + 1] : 0, cb ? cb[j + 1] : 0); });
  if ((!ca && ea) || (!cb && eb)) h += `<p class="mu sm">* ${T('pre-UFC estimate', 'estimativa pré-UFC')}</p>`;
  const G = league(), ga = agg(ia, 'cur'), gb = agg(ib, 'cur'), ma = meth(ga, gb, G), mb = meth(gb, ga, G), p = pr ? pb : .5, nmk = {KO: 'KO/TKO', SUB: T('Submission', 'Finalização'), DEC: T('Decision', 'Decisão')};
  h += `<p class="mu sm" style="margin:.7rem 0 .1rem">${T('How it could end', 'Como pode terminar')}${pr ? '' : ' (' + T('no rating yet: 50/50', 'sem nota ainda: 50/50') + ')'}</p>` + ['KO', 'SUB', 'DEC'].map(x => sr(nmk[x], pc(p * ma[x]), pc((1 - p) * mb[x]), p * ma[x], (1 - p) * mb[x])).join('');
  const sa = sigShares(ga), sb = sigShares(gb);
  if (sa.t1 >= 60 || sb.t1 >= 60) h += `<p class="mu sm" style="margin:.7rem 0 .1rem">${T('Target & position signature', 'Assinatura de alvo e posição')}</p>` + sigRows(ga, gb);
  return `<div style="padding-top:.6rem"><div class="sr"><b style="color:var(--gd)">${esc(lastName(f.a.name))}</b><span></span><b style="color:var(--cb)">${esc(lastName(f.b.name))}</b></div>${h}${scoreCtl(e, f, i, ia, ib, k)}</div>`;
}

export function upEvent(e, idx, body, tm) {
  const open = S.upOpen[e.id] ?? idx === 0, n = e.fights.length;
  return `<details class="card up-ev" data-ev="${esc(e.id)}"${open ? ' open' : ''} style="margin-bottom:.9rem"><summary><span class="ue-t">${esc(e.name)}</span><span class="ue-b"><span class="mu sm">${fmt(e.date)}${e.location ? ', ' + esc(e.location) : ''}</span>
    <span class="tag">${n} ${T('fights', 'lutas')}</span><span class="tag" style="background:var(--s2);color:var(--tx)">${tm.pk}/${n} ${T('picks', 'palpites')}</span>
    ${tm.best ? `<span class="mu sm">★ ${esc(tm.best)}</span>` : ''}<span class="xbar" data-xk="ev:${esc(e.id)}"></span></span></summary><div class="ue-body">${body}</div></details>`;
}

/* palpites do usuário em um evento futuro + probabilidades dos modelos (para PNG, CSV e texto) */
export function picksSpec(e) {
  const P = v => v == null ? '—' : pc(v);
  const rows = e.fights.map(f => {
    const ia = mid(f.a.id), ib = mid(f.b.id), L = S.me.log[`${e.id}:${ia}:${ib}`], pr = probs(ia, ib, f.div), m = pr || (L && L.pE != null ? {pE: L.pE, pW: L.pW, pS: L.pS, pB: L.pB} : null);
    return [`${lastName(f.a.name)} x ${lastName(f.b.name)}`, L && L.pick ? lastName(L.pick === 'a' ? f.a.name : f.b.name) : '—', m ? P(m.pE) : '—', m ? P(m.pW) : '—', m ? P(m.pS) : '—', m ? P(m.pB) : '—'];
  });
  const n = rows.filter(r => r[1] !== '—').length;
  return {kind: 'table', share: true, title: T('My picks: ', 'Meus palpites: ') + e.name, file: 'palpites-' + XEXP.slug(e.name),
    sub: `${fmt(e.date)}${e.location ? ' · ' + e.location : ''} · ${n}/${e.fights.length} ${T('picks', 'palpites')} · ${T('model probabilities refer to the first-named fighter', 'probabilidades dos modelos são do primeiro lutador citado')}`,
    cols: [T('Fight', 'Luta'), T('My pick', 'Meu palpite'), 'Elo', 'WHR', T('Stats', 'Estat.'), T('Blend', 'Combinado')], rows};
}

/* Status oficial de Roster UFC + Arquétipo Tático + Banger Index™ */
export function isOnRoster(id) {
  const p = S.F.get(mid(id));
  if (p && p.roster) return p.roster === 'active';
  return !S.ros && S.urk?.fighters?.[mid(id)]?.cur_rank != null;
}

export function rosterBadge(id, compact = false) {
  const p = S.F.get(mid(id));
  const st = p?.roster || (!S.ros && S.urk?.fighters?.[mid(id)]?.cur_rank != null ? 'active' : '');
  if (!st) return '';
  if (st === 'active') return `<span class="tag ros-act">${compact ? '● Roster' : '● ' + T('UFC Roster', 'Ativo no Roster')}</span>`;
  if (st === 'suspended') return `<span class="tag ros-sus">! ${T('Suspended', 'Suspenso')}</span>`;
  if (st === 'retired') return `<span class="tag ros-out">✦ ${T('Retired', 'Aposentado')}</span>`;
  if (st === 'released') return `<span class="tag ros-rel">✕ ${T('Released', 'Dispensado')}</span>`;
  return compact ? `<span class="mu sm">○ ${T('Ex-UFC', 'Ex-UFC')}</span>` : `<span class="tag ros-out">○ ${T('Former UFC', 'Fora do Roster')}</span>`;
}

export function bangerScore(ia, ib, ev) {
  const anA = S.an?.fighters?.[ia], anB = S.an?.fighters?.[ib];
  if (!anA || !anB) return null;
  const pace = ((anA.raw_s || 3.5) + (anB.raw_s || 3.5)) / 2;
  const dli = ((anA.dli || 100) + (anB.dli || 100)) / 2;
  const fin = ((anA.fin ?? 0.5) + (anB.fin ?? 0.5)) / 2;
  const exp = Math.max(0, 1.5 - ((anA.opa_d || 0) + (anB.opa_d || 0)) / 2);
  const apex = /las vegas/i.test(ev?.location || '') && /fight night/i.test(ev?.name || '') ? 4 : 0;
  return Math.max(25, Math.min(99, Math.round(18 + pace * 6.8 + (dli - 70) * 0.22 + fin * 22 + exp * 5 + apex)));
}

export function upAlerts(e, f, ia, ib) {
  const out = [], evT = Date.parse(e.date), loc = (e.location || '').toLowerCase();
  const bs = bangerScore(ia, ib, e);
  if (bs != null) {
    const cls = bs >= 80 ? 'ros-rel' : bs >= 68 ? '' : 'ros-out';
    out.push(`<span class="tag ${cls}">Banger ${bs}/100</span>`);
  }
  if (/salt lake|mexico city|cidade do mexico|denver|bogot/i.test(loc)) out.push(`<span class="tag sty-tag">${T('High Altitude', 'Altitude Elevada')}</span>`);
  for (const [id, nm_] of [[ia, lastName(f.a.name)], [ib, lastName(f.b.name)]]) {
    const fs = S.fg.filter(x => x.res !== 'nc' && (mid(x.a.id) === id || mid(x.b.id) === id)).sort((a, b) => a.date < b.date ? -1 : 1);
    if (!fs.length) continue;
    const last = fs.at(-1), days = Math.round((evT - Date.parse(last.date)) / 864e5);
    const meSide = mid(last.a.id) === id ? 'a' : 'b';
    if (last.res !== meSide && last.res !== 'draw' && /^(ko|tko)/i.test(last.method || '') && days > 0 && days <= 240) {
      out.push(`<span class="tag" style="background:var(--loss);color:#fff">⚠️ ${T(`KO Turnaround: ${nm_} (${days}d ago)`, `Retorno pós-KO: ${nm_} (${days}d)`)}</span>`);
    } else if (days >= 420) {
      out.push(`<span class="tag" style="background:var(--s2);color:var(--mu)">⏳ ${T(`Layoff: ${nm_} (${Math.round(days / 30)}mo)`, `Inativo: ${nm_} (${Math.round(days / 30)}m)`)}</span>`);
    }
    if (!NONSTD.has(f.div) && !NONSTD.has(last.div) && f.div !== last.div) {
      const i0 = STD.indexOf(last.div), i1 = STD.indexOf(f.div);
      const dir = i1 > i0 ? '⬆️ ' + T('Moving up', 'Subindo') : '⬇️ ' + T('Moving down', 'Descendo');
      out.push(`<span class="tag" style="background:var(--s2);color:var(--gd)">${dir}: ${esc(nm_)} (${esc(last.div)} → ${esc(f.div)})</span>`);
    }
  }
  return out.length ? `<div class="fi" style="margin-top:.35rem">${out.join('')}</div>` : '';
}

export function drawUp() {
  const el = $('#up');
  if (!el) return;
  if (S.cdj === undefined) { S.cdj = null; ensureCards().then(() => { if ($('#up')) drawUp(); }).catch(() => {}); }
  const today = new Date().toISOString().slice(0, 10);
  let dirty = false;
  if (!S.upOpen) S.upOpen = {};
  if (!S.upX) S.upX = new Set();
  if (el.querySelectorAll) el.querySelectorAll('details.up-ev').forEach(d => { S.upOpen[d.dataset.ev] = d.open; });   /* o redesenho não pode fechar o que o usuário abriu */
  const E = getE('ALL'), cut = new Date(Date.now() - 2 * YR).toISOString().slice(0, 10), act = E.rows.filter(x => x.last >= cut).map(x => x.cur).sort((a, b) => a - b);
  const pct = c => { let lo = 0, hi = act.length; while (lo < hi) { const m = (lo + hi) >> 1; act[m] < c ? lo = m + 1 : hi = m; } return act.length ? lo / act.length : .5; };
  el.innerHTML = S.up.map((e, idx) => { const tm = {pk: 0, best: '', bs: -1}; XEXP.reg('ev:' + e.id, () => picksSpec(e)); const body = e.fights.map((f, i) => {
    const ia = mid(f.a.id), ib = mid(f.b.id), k = `${e.id}:${ia}:${ib}`, pr = probs(ia, ib, f.div);
    let L = S.me.log[k];
    const staleLog = L && (L.ver !== 2 || L.pE <= 0.005 || L.pE >= 0.995 || L.pS <= 0.005 || L.pS >= 0.995);
    if (pr && today <= e.date && (!(L && L.t) || staleLog)) {
      L = S.me.log[k] = {...(L || {}), ver: 2, t: L?.t || Date.now(), date:e.date, a:ia, b:ib, pE:pr.pE, pW:pr.pW, pS:pr.pS, pB:pr.pB, best:pr.best};
      dirty = true;
    }
    const pk = L?.pick, pb = pr ? pbest(pr) : 0;
    if (pk) tm.pk++;
    if (pr && !pr.prov) {   /* luta mais aguardada: equilíbrio da previsão + nível dos dois (percentil da nota WHR entre os ativos) */
      const ca = E.RM.get(ia)?.cur, cb = E.RM.get(ib)?.cur, sc = (1 - Math.abs(2 * pb - 1)) + ((ca != null ? pct(ca) : .4) + (cb != null ? pct(cb) : .4)) / 2;
      if (sc > tm.bs) { tm.bs = sc; tm.best = `${lastName(f.a.name)} x ${lastName(f.b.name)}`; }
    }
    return `<div class="card fight${S.upX.has(k) ? ' open' : ''}"><div class="fx up-fx"><a class="fa" href="#/fighter/${ia}">${av(ia, f.a.name, 'sm')}<span>${esc(f.a.name)}</span></a><span class="ring"><span>VS</span></span><a class="fa" href="#/fighter/${ib}"><span>${esc(f.b.name)}</span>${av(ib, f.b.name, 'sm')}</a></div>
    ${pr ? `<div class="fav" role="img" aria-label="${pc(pb)} / ${pc(1 - pb)}"><i style="width:${(pb * 100).toFixed(1)}%"></i></div><div class="fvl"><b style="color:var(--gd)">${pc(pb)}</b><span class="mu">★ ${pr.best}${pr.prov ? ` · ${T('debut est.', 'est. estreante')}` : ''}</span><b style="color:var(--cb)">${pc(1 - pb)}</b></div>` : ''}
    <div class="fi"><span>${esc(f.div)}</span>${f.title ? `<span class="tag">${T('Title', 'Cinturão')}</span>` : ''}${pr ? `<span>Elo ${pc(pr.pE)} · WHR ${pc(pr.pW)} · ${T('Stats', 'Estat.')} ${pc(pr.pS)}</span>` : `<span>${T('no rating yet', 'sem nota ainda')}</span>`}</div>${upAlerts(e, f, ia, ib)}
    <div class="fa2"><button class="pk${S.upX.has(k) ? ' on' : ''}" data-upx="${k}">🔍 ${T('X-Ray', 'Raio-X')}</button><span class="pickbox"><span class="mu sm">${T('Pick', 'Palpite')}:</span><button class="pk${pk === 'a' ? ' on' : ''}" data-pick="${k}:a">${esc(lastName(f.a.name))}</button><button class="pk${pk === 'b' ? ' on' : ''}" data-pick="${k}:b">${esc(lastName(f.b.name))}</button></span></div><div class="st" id="upx-${e.id}-${ia}-${ib}">${S.upX.has(k) ? upxHtml(e, f, i, ia, ib, k, pr, pb) : ''}</div></div>`;
  }).join(''); return upEvent(e, idx, body, tm); }).join('');
  if (dirty) saveMe();
  if (window.XEXP) window.XEXP.attach();
}

export function runT(ids, d, hist, P) {
  /* Sem P = canônico público; Rankings passa a cópia exploratória. */
  const E = getE(d, P), R = ids.map(id => rt(id, E, hist ? 'peak' : 'cur', P));
  if (R.some(x => !x)) return;
  const N = 20000, w = Array(8).fill(0), fin = Array(8).fill(0);
  const gs = () => Math.sqrt(-2 * Math.log(Math.random() + 1e-12)) * Math.cos(2 * Math.PI * Math.random()), ord = [0, 7, 3, 4, 1, 6, 2, 5];
  for (let n = 0; n < N; n++) {
    const r = R.map(x => x.mu + Math.sqrt(x.v) * gs());
    let al = ord;
    while (al.length > 1) {
      const nx = [];
      for (let i = 0; i < al.length; i += 2) nx.push(Math.random() < sg(r[al[i]] - r[al[i + 1]]) ? al[i] : al[i + 1]);
      if (nx.length === 2) nx.forEach(k => fin[k]++);
      al = nx;
    }
    w[al[0]]++;
  }
  $('#t8o').innerHTML = `<div class="card" style="padding:.8rem 1.1rem;margin-top:.7rem">${ids.map((id, i) => [i, id]).sort((a, b) => w[b[0]] - w[a[0]]).map(([i, id]) => `<div class="sr" style="grid-template-columns:1fr auto auto"><span>${esc(S.F.get(id)?.name || id)}</span><b style="color:var(--gd)">${pc(w[i] / N)}</b><span class="mu">${T('final', 'final')} ${pc(fin[i] / N)}</span></div>`).join('')}<p class="mu sm">${T('20,000 simulated tournaments: ratings are drawn from their uncertainty each time; seeds 1v8, 4v5, 2v7, 3v6. Probabilities, not predictions.', '20.000 torneios simulados: as notas são sorteadas dentro da incerteza a cada vez; chaves 1v8, 4v5, 2v7, 3v6. Probabilidades, não previsões.')}</p></div>`;
}

export function shareCard() {
  const o = S.simLast;
  if (!o) return;
  const c = document.createElement('canvas'); c.width = 1080; c.height = 1350;
  const x = c.getContext('2d'), F = '"Big Shoulders Display",Impact,"Arial Narrow",sans-serif';
  x.fillStyle = '#090a0d'; x.fillRect(0, 0, 1080, 1350);
  x.strokeStyle = 'rgba(255,255,255,.045)'; x.lineWidth = 1;
  for (let i = -1350; i < 1080; i += 40) {
    x.beginPath(); x.moveTo(i, 0); x.lineTo(i + 1350, 1350); x.stroke();
    x.beginPath(); x.moveTo(i + 1350, 0); x.lineTo(i, 1350); x.stroke();
  }
  x.strokeStyle = '#f5c518'; x.lineWidth = 8; x.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + i * Math.PI / 4, px = 540 + 640 * Math.cos(a), py = 675 + 640 * Math.sin(a);
    i ? x.lineTo(px, py) : x.moveTo(px, py);
  }
  x.closePath(); x.stroke();
  x.textAlign = 'center'; x.fillStyle = '#f5c518'; x.font = `900 54px ${F}`; x.fillText('SÚMULA UFC', 540, 170);
  const fit = (t, y, col, px) => {
    let z = px; x.font = `900 ${z}px ${F}`;
    while (x.measureText(t).width > 860 && z > 40) { z -= 4; x.font = `900 ${z}px ${F}`; }
    x.fillStyle = col; x.fillText(t, 540, y);
  };
  fit(o.A.name.toUpperCase(), 420, '#f5c518', 120);
  x.fillStyle = '#8b94a5'; x.font = `800 50px ${F}`; x.fillText('VS', 540, 520);
  fit(o.B.name.toUpperCase(), 640, '#6c8cff', 120);
  x.font = `900 190px ${F}`; x.fillStyle = '#f5c518'; x.textAlign = 'left'; x.fillText((o.p * 100).toFixed(0) + '%', 130, 900);
  x.fillStyle = '#6c8cff'; x.textAlign = 'right'; x.fillText(((1 - o.p) * 100).toFixed(0) + '%', 950, 900);
  x.fillStyle = '#f5c518'; x.fillRect(130, 950, 820 * o.p, 26);
  x.fillStyle = '#6c8cff'; x.fillRect(130 + 820 * o.p, 950, 820 * (1 - o.p), 26);
  x.textAlign = 'center'; x.fillStyle = '#8b94a5'; x.font = '500 34px Archivo,Arial,sans-serif';
  x.fillText(`${T('90% interval for', 'Intervalo de 90% para')} ${lastName(o.A.name)}: ${(o.lo * 100).toFixed(0)}–${(o.hi * 100).toFixed(0)}%`, 540, 1040);
  x.fillText(o.m === 'peak' ? T('Career peak', 'Pico da carreira') : T('Current form', 'Momento atual'), 540, 1090);
  x.fillText(new Date().toLocaleDateString(S.pt ? 'pt-BR' : 'en-US'), 540, 1140);
  c.toBlob(b => {
    const f = new File([b], 'sumula.png', {type:'image/png'});
    if (navigator.canShare && navigator.canShare({files:[f]})) navigator.share({files:[f], title:'Súmula UFC'}).catch(() => {});
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'sumula.png'; a.click(); }
  });
}

export const jchip = (id, l) => `<button type="button" onclick="jmp('${id}')">${l}</button>`;

/* ---------- Assinatura de alvo e posição (a partir de f.sig) ---------- */
export const ATL = () => [T('Striking', 'Trocação'), T('Defense', 'Defesa'), T('Wrestling', 'Luta agarrada'), T('Submissions', 'Finalizações'), T('Power', 'Pegada'), T('Cardio', 'Cardio')];

export const NAV_ICO = {
  home: '<svg class="ico" viewBox="0 0 24 24"><path d="M12 2l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V6l8-4z"/></svg>',
  events: '<svg class="ico" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
  ranking: '<svg class="ico" viewBox="0 0 24 24"><path d="M4 18h16M5 14l2-8 5 4 5-4 2 8H5z"/></svg>',
  fighters: '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M5 20c0-4 3-6 7-6s7 2 7 6"/></svg>',
  sim: '<svg class="ico" viewBox="0 0 24 24"><path d="M14.5 17.5L3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M9.5 6.5L15 3h3v3l-3.5 3.5M5 19l6-6M4 16l4 4"/></svg>',
  ideal: '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="7" r="1.8"/><path d="M6.5 11h11M12 9v6l-3 5M12 15l3 5"/></svg>',
  lab: '<svg class="ico" viewBox="0 0 24 24"><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/></svg>',
  xray: '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/></svg>',
  studio: '<svg class="ico" viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
  extras: '<svg class="ico" viewBox="0 0 24 24"><path d="M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z"/></svg>',
  sherdog: '<svg class="ico" viewBox="0 0 24 24"><path d="M12 3v12m0 0l-4-4m4 4l4-4M4 19h16"/></svg>',
  more: '<svg class="ico" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>'
};

export const icoOf = k => NAV_ICO[k] || '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/></svg>';

export function closeAll() { ['sh', 'gsm', 'qpk'].forEach(i => { const e = document.getElementById(i); if (e) e.classList.remove('open'); }); }

/* Banner de atualização do Service Worker (Fase 4): aparece quando há um
   worker novo em "waiting". Só recarrega quando o usuário toca no banner —
   nunca automaticamente. O toque chama onReload(), que envia SKIP_WAITING
   ao worker; o reload acontece no 'controllerchange' (js/main.js). */
export function showUpdateBanner(onReload) {
  if (document.getElementById('updbanner')) return;
  const b = document.createElement('button');
  b.id = 'updbanner';
  b.type = 'button';
  b.innerHTML = `<span>${T('New version available', 'Nova versão disponível')}</span><b>— ${T('Reload', 'Recarregar')}</b>`;
  b.onclick = () => { b.remove(); onReload(); };
  document.body.appendChild(b);
}

export function openPeek(id) {
  id = mid(id); const p = S.F.get(id); if (!p) return;
  const an = S.an?.fighters?.[id] || {}, rk = S.urk?.fighters?.[id], rm = getE('ALL').RM.get(id);
  const dv = p.roster_div || an.div || divOf(id, false) || '—';
  const el = document.getElementById('qpk-body'); if (!el) return;
  const whrVal = rm ? Math.round(rm.cur - physDecay(id).pen) : (an.whr_eff ? Math.round(an.whr_eff) : '—');
  const pkVal = rm ? Math.round(rm.pk) : (an.whr_pk ? Math.round(an.whr_pk) : '—');
  el.innerHTML = `<div style="display:flex;align-items:center;gap:.9rem;margin-bottom:.75rem">
    ${av(id, p.name, 'big')}
    <div style="min-width:0;flex:1">
      <div style="display:flex;flex-wrap:wrap;gap:.35rem;margin-bottom:.25rem">${rosterBadge(id)}${an.sty ? `<span class="tag sty-tag">${styLabel(an.sty)}</span>` : ''}${rk?.cur_rank != null ? `<span class="tag">${rk.cur_rank === 0 ? 'Campeão' : '#' + rk.cur_rank}</span>` : ''}</div>
      <div style="font:800 1.45rem/1.1 var(--d);text-transform:uppercase">${esc(p.name)}</div>
      <div class="mu sm">${esc(p.nick ? '“' + p.nick + '” · ' : '')}${esc(p.record || '')}${p.country ? ' · ' + esc(p.country) : ''}</div>
      <div class="mu sm">${esc(dv)}${p.team ? ' · ' + esc(p.team) : ''}${an.age ? ' · ' + an.age + T(' yrs', ' anos') : ''}</div>
    </div>
  </div>
  <div class="qpk-grid">
    <div class="qpk-stat"><small>WHR ${T('Current', 'Atual')}</small><b>${whrVal}</b></div>
    <div class="qpk-stat"><small>WHR ${T('Peak', 'Pico')}</small><b>${pkVal}</b></div>
    <div class="qpk-stat"><small>${T('Chin Index', 'Queixo')}</small><b>${an.chin != null ? an.chin + '/100' : '—'}</b></div>
    <div class="qpk-stat"><small>OPA™ Str</small><b class="${(an.opa_s || 0) >= 0 ? 'up' : 'dn'}">${an.opa_s != null ? (an.opa_s >= 0 ? '+' : '') + an.opa_s : '—'}</b></div>
    <div class="qpk-stat"><small>OPA™ Wres</small><b class="${(an.opa_g || 0) >= 0 ? 'up' : 'dn'}">${an.opa_g != null ? (an.opa_g >= 0 ? '+' : '') + an.opa_g : '—'}</b></div>
    <div class="qpk-stat"><small>${T('Cardio R3+', 'Cardio R3+')}</small><b>${an.stam ? Math.round(an.stam * 100) + '%' : '—'}</b></div>
  </div>
  <div class="acts" style="margin-bottom:0;justify-content:stretch">
    <a class="btn pk on" style="flex:1" href="#/fighter/${id}" data-close="1">${T('Full Profile', 'Ficha Completa')}</a>
    <a class="btn" style="flex:1" href="#/lab/sim/${id}" data-close="1">${T('Simulate', 'Simular')}</a>
    <a class="btn" href="#/lab/cards/${id}" data-close="1">Card</a>
  </div>`;
  closeAll();
  document.getElementById('qpk').classList.add('open');
}

export function gsFind(q) {
  const n = NRM(q).trim(); if (!n) return {f: [], e: []};
  const f = [...S.F.values()].filter(x => NRM(x.name + ' ' + (x.nick || '') + ' ' + (x.team || '')).includes(n)).sort((a, b) => (NRM(a.name).startsWith(n) ? 0 : 1) - (NRM(b.name).startsWith(n) ? 0 : 1) || a.name.localeCompare(b.name)).slice(0, 8);
  const ev = [...S.up.map(e => ({...e, fut: true})), ...S.ev].filter(e => NRM(e.name + ' ' + (e.location || '') + ' ' + (e.date || '')).includes(n)).sort((a, b) => b.date < a.date ? -1 : 1).slice(0, 6);
  return {f, e: ev};
}

export function gsRender(q) {
  const r = gsFind(q), el = document.getElementById('gsr');
  if (!NRM(q).trim()) { el.innerHTML = `<p class="mu sm">${T('Type a fighter or event name. Shortcut: / or Ctrl+K.', 'Digite o nome de um lutador ou evento. Atalho: / ou Ctrl+K.')}</p>`; return; }
  el.innerHTML = (r.f.length ? `<p class="mu sm" style="margin:.6rem 0 0">${T('Fighters', 'Lutadores')}</p>` + r.f.map(f => `<div class="card gsr">${av(f.id, f.name, 'sm')}<span class="nm">${esc(f.name)} ${rosterBadge(f.id, true)}<small>${esc(f.nick || '')} ${esc(f.record || '')}</small></span><span class="gsb"><a href="#/fighter/${f.id}">${T('Profile', 'Ficha')}</a><a href="#/lab/sim/${f.id}">${T('Simulate', 'Simular')}</a><a href="#/lab/cards" data-gcard="${f.id}">Card</a></span></div>`).join('') : '')
    + (r.e.length ? `<p class="mu sm" style="margin:.8rem 0 0">${T('Events', 'Eventos')}</p>` + r.e.map(e => `<a class="card gsr" href="${e.fut ? '#/events' : '#/event/' + e.id}"${e.fut ? ` data-gup="${esc(e.id)}"` : ''}><span>${e.fut ? '🗓️' : '📅'}</span><span class="nm">${esc(e.name)}<small>${fmt(e.date)}${e.location ? ', ' + esc(e.location) : ''} · ${e.fut ? T('upcoming', 'próximo') : T('past', 'passado')}</small></span></a>`).join('') : '')
    || `<p class="empty">${T('Nothing found.', 'Nada encontrado.')}</p>`;
}

export function gsOpen() { closeAll(); const m = document.getElementById('gsm'); m.classList.add('open'); const i = document.getElementById('gsi'); i.placeholder = T('Search fighters and events…', 'Buscar lutadores e eventos…'); i.focus(); i.select(); gsRender(i.value); }

export function uiInit(onRoute) {
  document.body.insertAdjacentHTML('beforeend', `<div id="gsm" class="sheet gs" role="dialog" aria-modal="true"><div class="bd" data-close="1"></div><div class="pn"><input id="gsi" type="search" autocomplete="off" aria-label="search"><div id="gsr"></div></div></div>
   <div id="qpk" class="sheet" role="dialog" aria-modal="true"><div class="bd" data-close="1"></div><div class="pn"><div class="grab"></div><div id="qpk-body"></div></div></div>
   <button id="top2" class="totop" aria-label="Top" type="button">↑</button>`);
  document.addEventListener('click', e => {
    const pk = e.target.closest('[data-peek]');
    if (pk) { e.preventDefault(); e.stopPropagation(); openPeek(pk.dataset.peek); return; }
    if (e.target.closest('[data-close]')) return closeAll();
    if (e.target.closest('#gs')) return gsOpen();
    if (e.target.closest('#shg a')) return closeAll();
    const gc = e.target.closest('[data-gcard]'); if (gc) { if (window.XCARD) window.XCARD(gc.dataset.gcard); closeAll(); if (location.hash === '#/lab/cards' || location.hash === '#/studio') onRoute(); return; }
    const gu = e.target.closest('[data-gup]'); if (gu) { S.upOpen = S.upOpen || {}; S.upOpen[gu.dataset.gup] = true; closeAll(); const d0 = document.querySelector(`details[data-ev="${gu.dataset.gup}"]`); if (d0) { d0.open = true; if (d0.scrollIntoView) d0.scrollIntoView({behavior: 'smooth', block: 'start'}); e.preventDefault(); } else setTimeout(() => { const d = document.querySelector(`details[data-ev="${gu.dataset.gup}"]`); if (d && d.scrollIntoView) d.scrollIntoView({block: 'start'}); }, 400); return; }
    if (e.target.closest('#gsr a')) closeAll();
  });
  document.addEventListener('keydown', e => {
    const t = e.target, typing = t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || (t && t.isContentEditable);
    if ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); return gsOpen(); }
    if (e.key === '/' && !typing) { e.preventDefault(); return gsOpen(); }
    if (e.key === 'Escape') closeAll();
    if (e.key === 'Enter' && t && t.id === 'gsi') { const a = document.querySelector('#gsr a'); if (a) { a.click(); location.hash = a.getAttribute('href'); } }
  });
  document.getElementById('gsi').addEventListener('input', e => gsRender(e.target.value));
  addEventListener('scroll', () => document.getElementById('top2').classList.toggle('show', (window.scrollY || 0) > 500), {passive: true});
  document.getElementById('top2').onclick = () => scrollTo({top: 0, behavior: 'smooth'});
  XEXP.start();
}
