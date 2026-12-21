/* js/export.js — Fase 2 (ES Modules). Exportação universal (window.XEXP): PNG, CSV e copiar, para qualquer seção. */
import { S, T } from './state.js';

/* ======== EXPORTAÇÃO UNIVERSAL (window.XEXP): PNG, CSV e Copiar para qualquer seção ========
   Três caminhos para uma seção virar exportável:
   1) XEXP.reg(chave, () => spec) + <span class="xbar" data-xk="chave"></span>   (dados completos do módulo)
   2) qualquer <h2> ganha a barra sozinha e o conteúdo vem do DOM (tabelas .tb, linhas .sr/.h, cards .rk, texto)
   3) qualquer lista com 3+ cards .rk ganha a barra sozinha
   spec = {kind: 'rank'|'table'|'text'|'fighter', title, sub, file, cols, rows, rank, lines, fighter}                  */
export const XEXP = window.XEXP = (function () {
  const REG = {}, GD = '#f5c518', BGC = '#090a0d', TX = '#eef1f6', MU = '#8b94a5', S1 = '#12151c', S2 = '#1a1d25', CB = '#4aa3ff', WIN = '#3ddc84', LOSS = '#ff5d5d';
  const FD = '"Big Shoulders Display", Impact, "Arial Narrow", sans-serif', FB = 'Archivo, Arial, sans-serif', W = 1080, PAD = 56;
  const clean = t => String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
  const slug = t => clean(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 44) || 'sumula';
  const num = t => /^[+\-−]?[\d.,]+\s*(%|pp|pts?)?$/.test(clean(t).replace(/\s/g, ''));
  const pctv = t => { const m = /(-?[\d.]+)/.exec(String(t)); return m ? parseFloat(m[1]) : NaN; };

  /* ---------- extração do DOM ---------- */
  const txtNoBar = el => { const c = el.cloneNode(true); c.querySelectorAll('.xbar').forEach(x => x.remove()); return clean(c.textContent); };
  const cells = r => [...r.children].map(c => txtNoBar(c)).filter((c, i, a) => !(c === '' && a.length > 6));
  function fromNodes(nodes, title) {
    const all = sel => nodes.flatMap(n => [...(n.matches && n.matches(sel) ? [n] : []), ...n.querySelectorAll(sel)]);
    const tb = all('.tb'), hd = tb.find(r => r.classList.contains('hd')), body = tb.filter(r => !r.classList.contains('hd'));
    const rk = all('.rk'), sr = all('.sr'), hh = all('.h');
    const base = {title: clean(title), file: slug(title)};
    if (body.length) { const cols = hd ? cells(hd) : null, rows = body.map(cells), k = rows[0].length; return {...base, kind: 'table', cols: cols && cols.length === k ? cols : rows[0].map((_, i) => 'Col ' + (i + 1)), rows}; }
    if (rk.length >= 3) {
      const rank = rk.map((c, i) => { const nm = c.querySelector('.nm'), sm = nm && nm.querySelector('small'), sub = sm ? txtNoBar(sm) : '', head = nm ? clean([...nm.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(' ')) || txtNoBar(nm).replace(sub, '').trim() : txtNoBar(c), b = c.querySelector('.mb b'), v = [...c.children].filter(x => !x.classList.contains('ring') && !x.classList.contains('nm')).map(x => txtNoBar(x)).filter(Boolean).pop() || '';
        return {pos: (c.querySelector('.ring') ? txtNoBar(c.querySelector('.ring')) : String(i + 1)), name: head, sub: sub.slice(0, 120), val: v, pct: b && b.style.width ? parseFloat(b.style.width) / 100 : null}; });
      return {...base, kind: 'rank', rank, cols: [T('Pos', 'Pos'), T('Fighter', 'Lutador'), T('Details', 'Detalhes'), T('Value', 'Valor')], rows: rank.map(r => [r.pos, r.name, r.sub, r.val])};
    }
    if (sr.length >= 2) return {...base, kind: 'table', cols: [T('Item', 'Item'), 'A', 'B'], rows: sr.map(r => { const c = cells(r).filter(Boolean); return c.length >= 3 ? [c[1], c[0], c[2]] : c; })};
    if (hh.length >= 2) { const rows = hh.map(cells); return {...base, kind: 'table', cols: rows[0].map((_, i) => 'Col ' + (i + 1)), rows}; }
    const lines = []; const seen = new Set();
    nodes.forEach(n => { const q = n.matches && n.matches('p,.card,li') ? [n] : n.querySelectorAll('p,li,.card'); [...q].forEach(e => { if (e.querySelector && e.querySelector('.card') && e !== n) return; const t = txtNoBar(e); if (t && t.length > 2 && !seen.has(t)) { seen.add(t); lines.push(t); } }); });
    return {...base, kind: 'text', lines: lines.slice(0, 40)};
  }
  function secNodes(h) { const o = []; let n = h.nextElementSibling; while (n && !/^H[12]$/.test(n.tagName)) { o.push(n); n = n.nextElementSibling; } return o; }
  const fromDom = h => fromNodes(secNodes(h), txtNoBar(h));
  const fromEl = (el, title) => fromNodes([el], title || (el.id || 'Súmula'));

  /* ---------- formatos de saída ---------- */
  const sepc = () => (typeof S !== 'undefined' && S.pt) ? ';' : ',';
  function csvOf(spec) {
    const q = v => { v = clean(v); return /[";,\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    let cols = spec.cols, rows = spec.rows;
    if (!rows) { cols = [T('Field', 'Campo'), T('Value', 'Valor')]; rows = (spec.lines || []).map(l => typeof l === 'string' ? ['', l] : [l.k || '', l.v]); }
    return '\uFEFF' + [cols, ...rows].filter(Boolean).map(r => r.map(q).join(sepc())).join('\r\n');
  }
  function textOf(spec) {
    const out = ['*' + clean(spec.title) + '*']; if (spec.sub) out.push(clean(spec.sub));
    const rows = spec.rows || [];
    if (spec.kind === 'rank' && spec.rank) spec.rank.slice(0, 30).forEach(r => out.push(`${r.pos}. ${r.name}${r.val ? ' — ' + r.val : ''}${r.sub ? ' (' + r.sub + ')' : ''}`));
    else if (spec.kind === 'fighter') { const f = spec.fighter; out.push(`${T('Rating', 'Nota')}: ${f.cur != null ? f.cur : '—'} (${T('peak', 'máx.')} ${f.pk != null ? f.pk : '—'})`); (f.hi || []).forEach(h => out.push(`• ${h.k}: ${h.v}`)); (f.sig || []).forEach(s => out.push(`• ${s[0]}: ${Math.round(s[1] * 100)}%`)); (f.cardio || []).forEach(s => out.push(`• ${s[0]}: ${s[1]}`)); }
    else if (spec.cols && rows.length) { out.push(spec.cols.join(' | ')); rows.slice(0, 60).forEach(r => out.push('• ' + r.map(clean).join(' | '))); if (rows.length > 60) out.push('… +' + (rows.length - 60)); }
    else (spec.lines || []).forEach(l => out.push('• ' + (typeof l === 'string' ? l : (l.k ? l.k + ': ' : '') + l.v)));
    out.push('', 'Súmula UFC · ' + (typeof location !== 'undefined' ? location.host + location.pathname : ''));
    return out.join('\n');
  }

  /* ---------- PNG 1080px ---------- */
  const scratch = () => { const c = document.createElement('canvas'); c.width = W; c.height = 10; return c.getContext('2d'); };
  const poly = (x, p) => { x.beginPath(); p.forEach(([a, b], i) => i ? x.lineTo(a, b) : x.moveTo(a, b)); x.closePath(); };
  const oct = (x, X, Y, w, h, c) => poly(x, [[X + c, Y], [X + w - c, Y], [X + w, Y + c], [X + w, Y + h - c], [X + w - c, Y + h], [X + c, Y + h], [X, Y + h - c], [X, Y + c]]);
  function wrapT(x, t, mw) { const w = clean(t).split(' '), o = []; let c = ''; for (const s of w) { const n = c ? c + ' ' + s : s; if (x.measureText(n).width > mw && c) { o.push(c); c = s; } else c = n; } if (c) o.push(c); return o; }
  function trunc(x, t, mw) { t = clean(t); if (x.measureText(t).width <= mw) return t; while (t.length > 1 && x.measureText(t + '…').width > mw) t = t.slice(0, -1); return t + '…'; }
  const loadImg = src => new Promise(res => { if (!src) return res(null); const i = new Image(); i.crossOrigin = 'anonymous'; i.referrerPolicy = 'no-referrer'; const t = setTimeout(() => res(null), 3500); i.onload = () => { clearTimeout(t); res(i); }; i.onerror = () => { clearTimeout(t); res(null); }; i.src = src; });

  async function plan(spec) {
    const m = scratch(), ops = []; let y = 0; const IW = W - 2 * PAD;
    const add = f => ops.push(f);
    // cabeçalho
    y = 96; add((x, Y) => { x.fillStyle = GD; x.font = `900 34px ${FD}`; x.textAlign = 'left'; x.fillText('SÚMULA UFC', PAD, Y + 20); x.fillStyle = MU; x.font = `600 22px ${FB}`; x.textAlign = 'right'; x.fillText(new Date().toLocaleDateString(S.pt ? 'pt-BR' : 'en-US'), W - PAD, Y + 20); });
    m.font = `900 66px ${FD}`; const tl = wrapT(m, String(spec.title || '').toUpperCase(), IW).slice(0, 3), ty = y;
    add((x, Y) => { x.fillStyle = TX; x.font = `900 66px ${FD}`; x.textAlign = 'left'; tl.forEach((l, i) => x.fillText(l, PAD, Y + ty - 20 + 68 + i * 68)); });
    y += 40 + tl.length * 68;
    if (spec.sub) { m.font = `500 25px ${FB}`; const sl = wrapT(m, spec.sub, IW).slice(0, 3), sy = y; add((x, Y) => { x.fillStyle = MU; x.font = `500 25px ${FB}`; x.textAlign = 'left'; sl.forEach((l, i) => x.fillText(l, PAD, Y + sy + i * 32)); }); y += sl.length * 32 + 8; }
    y += 18; add((x, Y) => { x.fillStyle = GD; x.fillRect(PAD, Y + y - 10, 140, 6); });
    y += 24;
    const body = spec.kind || 'table';
    if (body === 'rank') { const R = (spec.rank || []).slice(0, 15), top = y; R.forEach((r, i) => { const Y0 = top + i * 84; add((x, Y) => {
        const yy = Y + Y0; x.fillStyle = i % 2 ? 'rgba(255,255,255,.025)' : 'rgba(255,255,255,.055)'; x.fillRect(PAD - 10, yy, IW + 20, 78);
        oct(x, PAD, yy + 12, 56, 56, 12); x.fillStyle = i < 3 ? GD : S2; x.fill(); x.fillStyle = i < 3 ? '#000' : TX; x.font = `900 28px ${FD}`; x.textAlign = 'center'; x.fillText(String(r.pos), PAD + 28, yy + 50);
        x.textAlign = 'left'; x.fillStyle = TX; x.font = `800 34px ${FD}`; x.fillText(trunc(x, String(r.name).toUpperCase(), 470), PAD + 76, yy + 38);
        x.fillStyle = MU; x.font = `500 19px ${FB}`; x.fillText(trunc(x, r.sub || '', 470), PAD + 76, yy + 64);
        if (r.pct != null && !isNaN(r.pct)) { x.fillStyle = S2; x.fillRect(PAD + 570, yy + 30, 300, 14); x.fillStyle = GD; x.fillRect(PAD + 570, yy + 30, Math.max(4, 300 * Math.min(1, r.pct)), 14); }
        x.fillStyle = GD; x.font = `900 40px ${FD}`; x.textAlign = 'right'; x.fillText(trunc(x, String(r.val || ''), 140), W - PAD, yy + 50); }); });
      y = top + R.length * 84 + 6; if ((spec.rank || []).length > 15) { const n = spec.rank.length, yy = y; add((x, Y) => { x.fillStyle = MU; x.font = `500 20px ${FB}`; x.textAlign = 'left'; x.fillText(T(`Top 15 of ${n}. The CSV has the full list.`, `Top 15 de ${n}. O CSV traz a lista completa.`), PAD, Y + yy + 14); }); y += 34; } }
    else if (body === 'text') { const L = (spec.lines || []).slice(0, 18); L.forEach(l => { const k = typeof l === 'string' ? '' : l.k, v = typeof l === 'string' ? l : l.v; m.font = `500 29px ${FB}`; const ls = wrapT(m, v, IW - 24).slice(0, 7), yy = y; add((x, Y) => { x.fillStyle = GD; x.fillRect(PAD, Y + yy, 5, ls.length * 38 + (k ? 28 : 0) - 6); x.textAlign = 'left'; let c = 0; if (k) { x.fillStyle = GD; x.font = `800 22px ${FD}`; x.fillText(String(k).toUpperCase(), PAD + 20, Y + yy + 20); c = 28; } x.fillStyle = TX; x.font = `500 29px ${FB}`; ls.forEach((s, i) => x.fillText(s, PAD + 20, Y + yy + 26 + c + i * 38)); }); y += ls.length * 38 + (k ? 28 : 0) + 26; }); }
    else if (body === 'fighter') { const f = spec.fighter, img = await loadImg(f.photo), yy = y;
      add((x, Y) => { const Y0 = Y + yy; oct(x, PAD, Y0, 230, 230, 40); x.fillStyle = GD; x.fill(); x.save(); oct(x, PAD + 5, Y0 + 5, 220, 220, 36); x.clip(); x.fillStyle = S1; x.fillRect(PAD, Y0, 230, 230);
        if (img) { try { x.drawImage(img, PAD + 5, Y0 + 5, 220, 220); } catch (e) {} } else { x.fillStyle = TX; x.font = `900 90px ${FD}`; x.textAlign = 'center'; x.fillText(String(f.name || '?').split(' ').map(w => w[0]).slice(0, 2).join(''), PAD + 115, Y0 + 140); } x.restore();
        x.textAlign = 'left'; x.fillStyle = MU; x.font = `600 24px ${FB}`; x.fillText(T('CURRENT RATING', 'NOTA ATUAL') + (f.scope && f.scope !== 'ALL' ? ' · ' + f.scope : ''), PAD + 270, Y0 + 40); x.fillStyle = GD; x.font = `900 150px ${FD}`; x.fillText(f.cur != null ? String(f.cur) : '—', PAD + 266, Y0 + 168);
        x.fillStyle = MU; x.font = `500 24px ${FB}`; x.fillText(f.pk != null ? `${T('peak', 'máxima')} ${f.pk} · ${f.pkYear}` + (f.hs != null ? ` · ${T('all-time', 'histórica')} ${f.hs}` : '') : '', PAD + 270, Y0 + 208); });
      y += 262;
      if (f.series && f.series.length > 1) { const s = f.series, lo = Math.min(...s), hi = Math.max(...s), yy2 = y; add((x, Y) => { const Y0 = Y + yy2; x.fillStyle = MU; x.font = `700 22px ${FD}`; x.textAlign = 'left'; x.fillText(T('RATING EVOLUTION', 'EVOLUÇÃO DA NOTA'), PAD, Y0 + 18); x.fillStyle = 'rgba(255,255,255,.04)'; x.fillRect(PAD, Y0 + 30, IW, 170); x.strokeStyle = GD; x.lineWidth = 4; x.beginPath(); s.forEach((v, i) => { const X = PAD + 12 + i / (s.length - 1) * (IW - 24), Yv = Y0 + 190 - (v - lo) / (hi - lo || 1) * 140; i ? x.lineTo(X, Yv) : x.moveTo(X, Yv); }); x.stroke(); x.fillStyle = GD; s.forEach((v, i) => { const X = PAD + 12 + i / (s.length - 1) * (IW - 24), Yv = Y0 + 190 - (v - lo) / (hi - lo || 1) * 140; x.beginPath(); x.arc(X, Yv, 5, 0, 6.3); x.fill(); }); }); y += 224; }
      const sect = (title, items, fmtv) => { if (!items || !items.length) return; const y1 = y; add((x, Y) => { x.fillStyle = GD; x.font = `800 26px ${FD}`; x.textAlign = 'left'; x.fillText(title.toUpperCase(), PAD, Y + y1 + 20); }); y += 36; items.forEach(it => { const y2 = y; add((x, Y) => { x.textAlign = 'left'; x.fillStyle = TX; x.font = `600 24px ${FB}`; x.fillText(trunc(x, it[0], 330), PAD, Y + y2 + 22); x.fillStyle = S2; x.fillRect(PAD + 350, Y + y2 + 8, 520, 14); x.fillStyle = it[3] || GD; x.fillRect(PAD + 350, Y + y2 + 8, Math.max(4, 520 * Math.min(1, it[2])), 14); x.fillStyle = TX; x.textAlign = 'right'; x.fillText(fmtv(it), W - PAD, Y + y2 + 24); }); y += 38; }); y += 14; };
      if (f.hi && f.hi.length) { const y3 = y; add((x, Y) => { x.fillStyle = GD; x.font = `800 26px ${FD}`; x.textAlign = 'left'; x.fillText(T('CAREER HIGHLIGHTS', 'DESTAQUES DA CAMPANHA'), PAD, Y + y3 + 20); }); y += 38; f.hi.slice(0, 5).forEach(h => { const y4 = y; add((x, Y) => { x.textAlign = 'left'; x.fillStyle = MU; x.font = `600 22px ${FB}`; x.fillText(h.k, PAD, Y + y4 + 22); x.fillStyle = TX; x.font = `600 24px ${FB}`; x.fillText(trunc(x, h.v, IW - 300), PAD + 280, Y + y4 + 22); }); y += 36; }); y += 14; }
      sect(T('Striking signature', 'Assinatura de golpes'), (f.sig || []).map(s => [s[0], 0, s[1]]), it => Math.round(it[2] * 100) + '%');
      sect(T('Cardio: strikes per round', 'Cardio: golpes por round'), (f.cardio || []).map(s => [s[0], 0, s[2], CB]), it => String((f.cardio.find(c => c[0] === it[0]) || [])[1]));
    }
    else if (body === 'forecast') {
      const divisions = spec.forecast || [];
      const photos = new Map();
      await Promise.all(divisions.flatMap(d => d.candidates.map(async c => {
        if (c.photo && !photos.has(c.photo)) photos.set(c.photo, await loadImg(c.photo));
      })));
      const gap = 18, cardW = (IW - gap) / 2, cardH = 392, top = y;
      const drawAvatar = (x, img, name, X, Y, size) => {
        oct(x, X, Y, size, size, Math.round(size * .22));
        x.fillStyle = GD; x.fill();
        x.save();
        oct(x, X + 3, Y + 3, size - 6, size - 6, Math.round(size * .2));
        x.clip();
        x.fillStyle = S1; x.fillRect(X, Y, size, size);
        if (img) {
          try { x.drawImage(img, X + 3, Y + 3, size - 6, size - 6); } catch (e) {}
        } else {
          x.fillStyle = TX; x.font = `900 ${Math.round(size * .38)}px ${FD}`; x.textAlign = 'center';
          x.fillText(String(name || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase(), X + size / 2, Y + size * .66);
        }
        x.restore();
      };
      divisions.forEach((d, di) => {
        const col = di % 2, row = Math.floor(di / 2);
        const X0 = PAD + col * (cardW + gap), Y0 = top + row * (cardH + gap);
        add((x, Y) => {
          const yy = Y + Y0;
          x.fillStyle = S1; x.fillRect(X0, yy, cardW, cardH);
          x.strokeStyle = 'rgba(245,197,24,.45)'; x.lineWidth = 2; x.strokeRect(X0, yy, cardW, cardH);
          x.fillStyle = GD; x.fillRect(X0, yy, cardW, 5);
          x.textAlign = 'left'; x.fillStyle = GD; x.font = `800 20px ${FD}`;
          x.fillText(trunc(x, `${d.kg} KG · ${String(d.division).toUpperCase()}`, cardW - 118), X0 + 18, yy + 34);
          x.fillStyle = MU; x.font = `600 17px ${FB}`;
          const kind = f => f.kind === 'title' ? T('Title', 'Cinturão') : f.kind === 'eliminator' ? T('Eliminator', 'Eliminatória') : T('Contender', 'Contender');
          const sched = d.scheduled && d.scheduled.length
            ? d.scheduled.map(f => `${kind(f)}: ${f.aName} × ${f.bName} · ${f.date}`).join(' | ')
            : T(`No booked title bout · ~${d.expectedBouts.toFixed(1)} expected`, `Sem disputa marcada · ~${String(d.expectedBouts.toFixed(1)).replace('.', ',')} esperadas`);
          wrapT(x, sched, cardW - 36).slice(0, 2).forEach((l, i) => x.fillText(l, X0 + 18, yy + 59 + i * 21));
          x.textAlign = 'right'; x.fillStyle = GD; x.font = `900 34px ${FD}`;
          x.fillText(d.candidates[0] ? `${d.candidates[0].pct.toFixed(1).replace('.', S.pt ? ',' : '.')}%` : '—', X0 + cardW - 18, yy + 38);
          x.fillStyle = MU; x.font = `700 14px ${FB}`;
          x.fillText(T('FAVORITE', 'FAVORITO'), X0 + cardW - 18, yy + 58);

          d.candidates.slice(0, 3).forEach((c, ci) => {
            const cy = yy + 100 + ci * 70;
            if (ci) { x.strokeStyle = 'rgba(255,255,255,.08)'; x.lineWidth = 1; x.beginPath(); x.moveTo(X0 + 18, cy - 9); x.lineTo(X0 + cardW - 18, cy - 9); x.stroke(); }
            drawAvatar(x, c.photo ? photos.get(c.photo) : null, c.name, X0 + 18, cy, 46);
            x.textAlign = 'left'; x.fillStyle = TX; x.font = `800 23px ${FD}`;
            x.fillText(trunc(x, `${ci === 0 ? '★ ' : ''}${String(c.name).toUpperCase()}${c.isChamp ? ' · ' + T('CHAMPION', 'CAMPEÃO') : ''}`, cardW - 164), X0 + 76, cy + 21);
            x.fillStyle = MU; x.font = `500 17px ${FB}`;
            wrapT(x, c.reason || '', cardW - 164).slice(0, 2).forEach((l, i) => x.fillText(l, X0 + 76, cy + 42 + i * 19));
            x.textAlign = 'right'; x.fillStyle = GD; x.font = `900 27px ${FD}`;
            x.fillText(`${c.pct.toFixed(1).replace('.', S.pt ? ',' : '.')}%`, X0 + cardW - 18, cy + 28);
            x.fillStyle = S2; x.fillRect(X0 + 76, cy + 64, cardW - 164, 5);
            x.fillStyle = GD; x.fillRect(X0 + 76, cy + 64, Math.max(4, (cardW - 164) * Math.min(1, c.pct / 100)), 5);
          });

          x.textAlign = 'left'; x.fillStyle = MU; x.font = `600 16px ${FB}`;
          const foot = `${T('Champion retains', 'Campeão mantém')}: ${d.champPct.toFixed(1).replace('.', S.pt ? ',' : '.')}% · ${T('Cadence', 'Cadência')}: ${d.cadence.toFixed(1).replace('.', S.pt ? ',' : '.')}/${T('yr', 'ano')}${d.othersPct >= .5 ? ` · ${T('Others', 'Outros')}: ${d.othersPct.toFixed(1).replace('.', S.pt ? ',' : '.')}%` : ''}`;
          if (d.excludedText && d.excludedText !== '—') {
            x.fillStyle = LOSS; x.font = `600 15px ${FB}`;
            x.fillText(trunc(x, `${T('Cut by roster', 'Corte roster')}: ${d.excludedText}`, cardW - 36), X0 + 18, yy + cardH - 38);
            x.fillStyle = MU; x.font = `600 16px ${FB}`;
          }
          x.fillText(trunc(x, foot, cardW - 36), X0 + 18, yy + cardH - 16);
        });
      });
      y = top + Math.ceil(divisions.length / 2) * (cardH + gap) + 4;
    }
    else { // tabela
      const cols = spec.cols || [], rows = (spec.rows || []).slice(0, 22), n = cols.length || (rows[0] || []).length, tw = []; m.font = `600 22px ${FB}`;
      for (let c = 0; c < n; c++) tw[c] = Math.min(330, Math.max(64, ...[cols[c], ...rows.map(r => r[c])].map(t => m.measureText(clean(t)).width + 22)));
      const tot = tw.reduce((a, b) => a + b, 0), k = tot > IW ? IW / tot : 1, cw = tw.map(w => w * k), top = y;
      add((x, Y) => { const yy = Y + top; x.fillStyle = S2; x.fillRect(PAD - 10, yy, IW + 20, 50); let cx = PAD; x.font = `800 21px ${FD}`; cols.forEach((c, i) => { x.fillStyle = GD; x.textAlign = num(rows[0] && rows[0][i]) ? 'right' : 'left'; x.fillText(trunc(x, String(c).toUpperCase(), cw[i] - 12), num(rows[0] && rows[0][i]) ? cx + cw[i] - 8 : cx, yy + 33); cx += cw[i]; }); });
      rows.forEach((r, ri) => { add((x, Y) => { const yy = Y + top + 50 + ri * 52; x.fillStyle = ri % 2 ? 'rgba(255,255,255,.02)' : 'rgba(255,255,255,.055)'; x.fillRect(PAD - 10, yy, IW + 20, 52); let cx = PAD; x.font = `600 22px ${FB}`; r.forEach((c, i) => { const rt = num(c); x.fillStyle = i === 0 ? TX : (rt ? TX : '#cfd5e0'); x.textAlign = rt ? 'right' : 'left'; x.fillText(trunc(x, c, cw[i] - 12), rt ? cx + cw[i] - 8 : cx, yy + 34); cx += cw[i]; }); }); });
      y = top + 50 + rows.length * 52 + 12; const tot2 = (spec.rows || []).length;
      if (tot2 > rows.length) { const yy = y; add((x, Y) => { x.fillStyle = MU; x.font = `500 20px ${FB}`; x.textAlign = 'left'; x.fillText(T(`Showing ${rows.length} of ${tot2} rows. The CSV has them all.`, `Mostrando ${rows.length} de ${tot2} linhas. O CSV traz todas.`), PAD, Y + yy + 14); }); y += 34; } }
    y += 24; const fy = y; add((x, Y) => { x.fillStyle = MU; x.font = `600 20px ${FB}`; x.textAlign = 'left'; x.fillText('SÚMULA UFC · ' + (typeof location !== 'undefined' ? location.host : '') , PAD, Y + fy + 10); x.textAlign = 'right'; x.fillText(S.meta && S.meta.updated ? T('data ', 'dados ') + new Date(S.meta.updated).toLocaleDateString(S.pt ? 'pt-BR' : 'en-US') : '', W - PAD, Y + fy + 10); });
    return {h: Math.max(420, y + 56), ops};
  }
  async function makePng(spec) {
    const p = await plan(spec), cv = document.createElement('canvas'); cv.width = W; cv.height = p.h; const x = cv.getContext('2d');
    x.fillStyle = BGC; x.fillRect(0, 0, W, p.h); x.save(); x.strokeStyle = 'rgba(255,255,255,.035)'; x.lineWidth = 2; for (let i = -p.h; i < W; i += 22) { x.beginPath(); x.moveTo(i, p.h); x.lineTo(i + p.h, 0); x.stroke(); } x.restore();
    x.strokeStyle = GD; x.lineWidth = 6; oct(x, 16, 16, W - 32, p.h - 32, 36); x.stroke();
    p.ops.forEach(f => f(x, 0)); return cv;
  }
  function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
  async function png(spec) {
    const cv = await makePng(spec), name = (spec.file || slug(spec.title)) + '.png';
    cv.toBlob(b => { const f = new File([b], name, {type: 'image/png'}), data = {files: [f], title: spec.title}; if (spec.share) data.text = textOf(spec);
      if (navigator.canShare && navigator.canShare(data)) navigator.share(data).catch(() => {}); else download(b, name); }, 'image/png');
  }
  async function copy(t) { try { await navigator.clipboard.writeText(t); return true; } catch (e) { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (_) {} a.remove(); return ok; } }

  /* ---------- barra de botões ---------- */
  const btns = holder => {
    const pngLabel = holder?.dataset?.xlabel || 'PNG';
    const pngBtn = `<button type="button" data-xe="png" title="Exportar PNG">${pngLabel}</button>`;
    if (holder?.dataset?.xonly === 'png') return pngBtn;
    return `${pngBtn}<button type="button" data-xe="csv" title="Exportar CSV">CSV</button><button type="button" data-xe="copy" title="${T('Copy as text', 'Copiar como texto')}">${T('Copy', 'Copiar')}</button>`;
  };
  async function build(holder) {
    const k = holder.dataset.xk;
    if (k && k.startsWith('el:')) { const el = document.querySelector(k.slice(3)); return el ? fromEl(el, holder.dataset.xt) : null; }
    if (k) return REG[k] ? await REG[k]() : null;
    if (holder._src) return fromEl(holder._src, holder.dataset.xt);
    const h = holder.parentElement; return h && /^H[12]$/.test(h.tagName) ? fromDom(h) : null;
  }
  async function run(b) {
    const holder = b.closest('.xbar'), act = b.dataset.xe; let spec; try { spec = await build(holder); } catch (e) { spec = null; }
    if (!spec) return;
    spec.sub = spec.sub || ''; if (!spec.file) spec.file = slug(spec.title);
    if (act === 'png') await png(spec);
    else if (act === 'csv') download(new Blob([csvOf(spec)], {type: 'text/csv;charset=utf-8'}), spec.file + '.csv');
    else if (act === 'copy') { const ok = await copy(textOf(spec)), old = b.innerHTML; b.innerHTML = ok ? '✓ ' + T('Copied!', 'Copiado!') : '✗'; setTimeout(() => { b.innerHTML = old; }, 1600); }
  }
  function attach() {
    const m = document.getElementById('m'); if (!m) return;
    m.querySelectorAll('.xbar[data-xk]').forEach(h => { if (!h.dataset.done) { h.innerHTML = btns(h); h.dataset.done = '1'; } });
    m.querySelectorAll('h2').forEach(h => { if (h.querySelector('.xbar') || h.closest('summary')) return; const b = document.createElement('span'); b.className = 'xbar'; b.innerHTML = btns(); h.classList.add('xh'); h.appendChild(b); });
    m.querySelectorAll('div,section').forEach(c => {   // listas de ranking: 3+ cards .rk como filhos diretos
      if (c.dataset.xl || c.closest('details') || m.querySelector('h1 .xbar[data-xk]')) return; const rk = [...c.children].filter(x => x.classList && x.classList.contains('rk'));
      if (rk.length < 3) return; c.dataset.xl = '1'; const prev = c.previousElementSibling; if (prev && prev.querySelector && prev.querySelector('.xbar')) return;
      const b = document.createElement('div'); b.className = 'xrow'; const s = document.createElement('span'); s.className = 'xbar'; s.dataset.done = '1'; s.dataset.xt = (m.querySelector('h1') ? clean(m.querySelector('h1').textContent) : 'Ranking'); s.innerHTML = btns(s); s._src = c; b.appendChild(s); c.parentNode.insertBefore(b, c);
    });
  }
  let started = false;
  function start() {
    if (started) return; started = true;
    document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-xe]'); if (!b) return; e.preventDefault(); e.stopPropagation(); run(b); }, true);
    const m = document.getElementById('m'); let tm; if (typeof MutationObserver !== 'undefined' && m) new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(attach, 40); }).observe(m, {childList: true, subtree: true});
    attach();
  }
  return {reg: (k, f) => { REG[k] = f; }, start, attach, csvOf, textOf, makePng, png, fromEl, fromNodes, fromDom, btns, slug, REG};
})();
