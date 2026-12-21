/* js/export.js — Fase 2 (ES Modules). Exportação universal (window.XEXP): PNG, CSV e copiar, para qualquer seção. */
import { S, T } from './state.js';

/* ======== EXPORTAÇÃO UNIVERSAL (window.XEXP): PNG, CSV e Copiar para qualquer seção ========
   Três caminhos para uma seção virar exportável:
   1) XEXP.reg(chave, () => spec) + <span class="xbar" data-xk="chave"></span>   (dados completos do módulo)
   2) qualquer <h2> ganha a barra sozinha e o conteúdo vem do DOM (tabelas .tb, linhas .sr/.h, cards .rk, texto)
   3) qualquer lista com 3+ cards .rk ganha a barra sozinha
   spec = {kind: 'rank'|'table'|'text'|'fighter'|'forecast', title, sub, file, cols, rows, rank, lines, fighter, layout, group, footer, methodology, forecast}                  */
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

  /* ---------- Prognóstico de campeões (kind 'forecast', spec v2.1) ----------
     layout 'complete': altura variável, 2 colunas, leitura completa.
     layout 'social': exatamente 1080×1350 (4:5); masculino 8 divisões em
     2×4, feminino 3 divisões em coluna única + resumo metodológico.
     Percentuais chegam inteiros de forecast.js; intPct/pctClean garantem
     que nenhum percentual saia com casa decimal mesmo se vier float. */
  const intPct = v => (v == null || !isFinite(+v)) ? '—' : Math.round(+v) + '%';
  const pctClean = t => clean(t).replace(/(\d+)[.,](\d+)\s*%/g, (_, a, b) => Math.round(parseFloat(a + '.' + b)) + '%');
  const wrapCap = (x, t, mw, max) => { const ls = wrapT(x, pctClean(t), mw); if (ls.length <= max) return ls; return [...ls.slice(0, max - 1), trunc(x, ls.slice(max - 1).join(' '), mw)]; };
  const candTag = c => {
    let main = pctClean(c.tag || c.reason || '');
    if (c.isChamp) main = main.replace(/^(campe[ãa]o|champion)\b[\s·:—-]*/i, '');
    const bits = [];
    if (c.isChamp) bits.push(T('champion', 'campeão'));
    if (c.rank != null && c.rank !== '' && !main.includes('#' + c.rank)) bits.push('#' + c.rank);
    if (main) bits.push(main);
    return bits.join(' · ');
  };
  const shortDate = d => { const s = clean(d), m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return m ? `${m[3]}/${m[2]}` : s; };
  const schedKind = f => f.announced ? T('Announced title bout', 'Disputa anunciada')
    : f.kind === 'title' ? T('Booked title bout', 'Disputa marcada')
    : f.kind === 'eliminator' ? T('Booked eliminator', 'Eliminatória marcada') : T('Contender', 'Contender');
  const schedWhen = f => f.announced || !f.date ? T('no date yet', 'sem data') : shortDate(f.date);
  const excludedOf = d => { const t = pctClean(d.excludedText || ''); return (!t || t === '—' || t === '-') ? T('none', 'nenhum') : t; };
  const champVacant = d => /^(vago|vacant)$/i.test(clean(d.champName || ''));
  const metaText = d => [ // social: excluídos só com nomes (sem motivos), discreto e cabendo em 2 linhas
    ...(champVacant(d) ? [] : [`${T('Champion retains', 'Campeão mantém')} ${intPct(d.champPct)}`]),
    `${T('Others', 'Outros')} ${intPct(d.othersPct)}`,
    `${T('Vacant', 'Vago')} ${intPct(d.vacantPct)}`,
    `${T('Roster-out', 'Fora do roster')}: ${excludedOf(d).replace(/\s*\([^)]*\)/g, '')}`,
  ].join(' · ');
  /* Header curto do canto superior direito (social): máx. 20 caracteres,
     sem truncar no meio. Ex.: Disputa anunciada, Eliminatória 23/01,
     Contender 16/01, Disputa 30/01, Sem disputa. */
  const schedShort = d => {
    if (d.header) return clean(d.header).slice(0, 20);
    const list = d.scheduled || [], f = list[0];
    if (!f) return T('No booked bout', 'Sem disputa');
    const date = shortDate(f.date), extra = '';
    const head = f.announced ? T('Announced bout', 'Disputa anunciada')
      : f.kind === 'title' ? T(`Title ${date}`, `Disputa ${date}`)
      : f.kind === 'eliminator' ? T(`Eliminator ${date}`, `Eliminatória ${date}`)
      : T(`Contender ${date}`, `Contender ${date}`);
    if ((head + extra).length <= 20) return head + extra;
    const compact = f.announced ? T('Announced', 'Anunciada')
      : f.kind === 'eliminator' ? T(`Elim. ${date}`, `Elim. ${date}`) : head;
    return (compact + extra).slice(0, 20);
  };
  function drawAvatar(x, img, name, X, Y, size) {
    oct(x, X, Y, size, size, Math.round(size * .22)); x.fillStyle = GD; x.fill();
    x.save(); oct(x, X + 3, Y + 3, size - 6, size - 6, Math.round(size * .2)); x.clip();
    x.fillStyle = S1; x.fillRect(X, Y, size, size);
    // iniciais primeiro: se a foto falhar (CORS/rede) ou drawImage lançar, o fallback já está desenhado
    x.fillStyle = TX; x.font = `900 ${Math.round(size * .38)}px ${FD}`; x.textAlign = 'center';
    x.fillText(String(name || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase(), X + size / 2, Y + size * .66);
    if (img && img.naturalWidth) {
      try { const inner = size - 6, s = Math.max(inner / img.naturalWidth, inner / img.naturalHeight), dw = img.naturalWidth * s, dh = img.naturalHeight * s;
        x.drawImage(img, X + 3 + (inner - dw) / 2, Y + 3 + (inner - dh) / 2, dw, dh); } catch (e) {}
    }
    x.restore();
  }
  async function forecastPhotos(divisions) {
    const srcs = [...new Set(divisions.flatMap(d => (d.candidates || []).map(c => c.photo).filter(Boolean)))];
    const map = new Map();
    await Promise.all(srcs.map(async s => map.set(s, await loadImg(s)))); // loadImg devolve null em erro/CORS/timeout → iniciais
    return map;
  }
  function forecastFooterLines(spec) {
    const raw = Array.isArray(spec.footer) ? spec.footer : String(spec.footer || '').split('\n');
    const lines = raw.map(pctClean).filter(Boolean);
    return lines.length ? lines : [T(
      'Linear champion on Dec 31 · Others/Vacant included · roster-excluded names listed per division.',
      'Campeão linear em 31/12 · Outros/Vago incluídos · excluídos por roster listados por divisão.')];
  }
  async function planForecast(spec) {
    const divisions = Array.isArray(spec.forecast) ? spec.forecast : [];
    const social = (spec.layout || (spec.group ? 'social' : 'complete')) === 'social';
    const photos = await forecastPhotos(divisions);
    const m = scratch(), ops = [], add = f => ops.push(f);
    const pad = social ? 44 : PAD, iw = W - 2 * pad;

    /* cabeçalho */
    let titleSize = social ? 52 : 66;
    m.font = `900 ${titleSize}px ${FD}`;
    let titleLines = wrapT(m, String(spec.title || '').toUpperCase(), iw);
    if (social && titleLines.length > 2) { titleSize = 46; m.font = `900 ${titleSize}px ${FD}`; titleLines = wrapT(m, String(spec.title || '').toUpperCase(), iw); }
    titleLines = wrapCap(m, String(spec.title || '').toUpperCase(), iw, social ? 2 : 3);
    const titleLH = Math.round(titleSize * 1.04);
    m.font = `500 ${social ? 21 : 25}px ${FB}`;
    const subLines = spec.sub ? wrapCap(m, spec.sub, iw, social ? 2 : 3) : [];
    const subLH = social ? 27 : 32;
    let cy = social ? 40 : 54;
    const brandY = cy + 24; cy += 36;
    const titleY = cy; cy += titleLines.length * titleLH + 8;
    const subY = cy; if (subLines.length) cy += subLines.length * subLH + 8;
    const headerBottom = cy + 18;
    add((x, Y) => {
      x.fillStyle = GD; x.font = `900 34px ${FD}`; x.textAlign = 'left'; x.fillText('SÚMULA UFC', pad, Y + brandY);
      x.fillStyle = MU; x.font = `600 22px ${FB}`; x.textAlign = 'right';
      x.fillText(new Date().toLocaleDateString(S.pt ? 'pt-BR' : 'en-US'), W - pad, Y + brandY);
      x.fillStyle = TX; x.font = `900 ${titleSize}px ${FD}`; x.textAlign = 'left';
      titleLines.forEach((l, i) => x.fillText(l, pad, Y + titleY + Math.round(titleSize * .88) + i * titleLH));
      x.fillStyle = MU; x.font = `500 ${social ? 21 : 25}px ${FB}`;
      subLines.forEach((l, i) => x.fillText(l, pad, Y + subY + (social ? 20 : 24) + i * subLH));
      x.fillStyle = GD; x.fillRect(pad, Y + headerBottom - 12, 140, 6);
    });

    /* rodapé obrigatório (spec.footer): nunca truncado, só quebrado em linhas */
    let footLH = social ? 22 : 25, footSize = social ? 17 : 19;
    m.font = `500 ${footSize}px ${FB}`;
    let footLines = forecastFooterLines(spec).flatMap(l => wrapT(m, l, iw));
    if (social && footLines.length > 5) { footSize = 15; footLH = 19; m.font = `500 ${footSize}px ${FB}`; footLines = forecastFooterLines(spec).flatMap(l => wrapT(m, l, iw)); }
    const footH = 24 + footLines.length * footLH + 20;
    const drawFooter = top => add((x, Y) => {
      const yy = Y + top;
      x.fillStyle = 'rgba(245,197,24,.55)'; x.fillRect(pad, yy, iw, 2);
      x.textAlign = 'left'; x.fillStyle = MU; x.font = `500 ${footSize}px ${FB}`;
      footLines.forEach((l, i) => x.fillText(l, pad, yy + 24 + i * footLH));
      const by = yy + 24 + footLines.length * footLH + 10;
      x.fillStyle = GD; x.font = `800 19px ${FD}`; x.fillText('SÚMULA UFC', pad, by);
      x.textAlign = 'right'; x.fillStyle = MU; x.font = `600 17px ${FB}`;
      x.fillText(typeof location !== 'undefined' ? location.host : '', W - pad, by);
    });
    const cardShell = (x, X, Y, w, h) => {
      x.fillStyle = S1; x.fillRect(X, Y, w, h);
      x.strokeStyle = 'rgba(245,197,24,.45)'; x.lineWidth = 2; x.strokeRect(X, Y, w, h);
      x.fillStyle = GD; x.fillRect(X, Y, w, 5);
    };
    const divHead = (x, d, X, Y, w, rightText, rightW, bigRight) => {
      x.textAlign = 'left'; x.fillStyle = GD; x.font = `800 21px ${FD}`;
      x.fillText(trunc(x, `${d.kg} KG · ${String(d.division || '').toUpperCase()}`, w - 32 - rightW), X + 16, Y + 32);
      x.textAlign = 'right'; x.fillStyle = bigRight ? GD : MU; x.font = bigRight ? `900 34px ${FD}` : `600 13px ${FB}`;
      x.fillText(trunc(x, rightText, rightW), X + w - 16, Y + (bigRight ? 38 : 30));
    };

    if (social) {
      const H = 1350, footerTop = H - 36 - footH;
      const female = spec.group === 'F' || (!spec.group && divisions.length <= 3);
      /* resumo metodológico: só no feminino (masculino usa o espaço pras 8 divisões) */
      let methLines = [], methH = 0;
      if (female) {
        const meth = pctClean(spec.methodology || '') || T(
          'Quick read: photo, whole-number chance and statistical reason beside each candidate; Others, Vacant and roster-excluded names appear in every division.',
          'Leitura rápida: foto, percentual inteiro e motivo estatístico ao lado de cada candidato; Outros, Vago e excluídos por roster aparecem em cada divisão.');
        m.font = `500 18px ${FB}`; methLines = wrapCap(m, meth, iw - 28, 5);
        methH = 16 + 24 + methLines.length * 24 + 12;
      }
      const bodyTop = headerBottom + 14;
      const bodyBottom = footerTop - 14 - (methH ? methH + 12 : 0);
      const cols = female ? 1 : 2, rows = Math.max(1, Math.ceil(divisions.length / cols)), gap = 12;
      const cardW = (iw - (cols - 1) * gap) / cols;
      const cardH = (bodyBottom - bodyTop - (rows - 1) * gap) / rows;
      divisions.forEach((d, di) => {
        const X0 = pad + (di % cols) * (cardW + gap), Y0 = bodyTop + Math.floor(di / cols) * (cardH + gap);
        const cands = (d.candidates || []).slice(0, 3);
        add((x, Y) => {
          const yy = Y + Y0;
          cardShell(x, X0, yy, cardW, cardH);
          divHead(x, d, X0, yy, cardW, schedShort(d), female ? 300 : 204);
          const metaH = 36, candTop = yy + 42, candH = cardH - 42 - metaH - 6;
          if (female) {
            const colGap = 16, colW = (cardW - 32 - (cands.length - 1) * colGap) / Math.max(1, cands.length);
            cands.forEach((c, ci) => {
              const cx = X0 + 16 + ci * (colW + colGap), photo = Math.min(58, candH - 6), tx = cx + photo + 10, tw = colW - photo - 10;
              drawAvatar(x, c.photo ? photos.get(c.photo) : null, c.name, cx, candTop, photo);
              x.textAlign = 'left'; x.fillStyle = TX; x.font = `800 23px ${FD}`;
              wrapCap(x, `${ci === 0 ? '★ ' : ''}${String(c.name || '').toUpperCase()}`, tw, 2)
                .forEach((l, i) => x.fillText(l, tx, candTop + 24 + i * 25));
              x.fillStyle = ci === 0 ? GD : TX; x.font = `900 32px ${FD}`;
              x.fillText(intPct(c.pct), tx, candTop + 86);
              x.fillStyle = MU; x.font = `500 16px ${FB}`;
              wrapCap(x, candTag(c), tw, 2).forEach((l, i) => x.fillText(l, tx, candTop + 110 + i * 20));
            });
          } else {
            const rowH = candH / Math.max(1, cands.length), photo = Math.min(40, rowH - 6);
            cands.forEach((c, ci) => {
              const ry = candTop + ci * rowH;
              if (ci) { x.strokeStyle = 'rgba(255,255,255,.08)'; x.lineWidth = 1; x.beginPath(); x.moveTo(X0 + 16, ry - 3); x.lineTo(X0 + cardW - 16, ry - 3); x.stroke(); }
              drawAvatar(x, c.photo ? photos.get(c.photo) : null, c.name, X0 + 16, ry + 3, photo);
              const tx = X0 + 16 + photo + 10, tw = cardW - 32 - photo - 10 - 62;
              x.textAlign = 'left'; x.fillStyle = TX; const tight = rowH < 42;
              x.font = `800 ${tight ? 18 : 21}px ${FD}`;
              x.fillText(trunc(x, `${ci === 0 ? '★ ' : ''}${String(c.name || '').toUpperCase()}`, tw), tx, ry + (tight ? 17 : 20));
              x.fillStyle = MU; x.font = `500 ${tight ? 14 : 15}px ${FB}`;
              x.fillText(trunc(x, candTag(c), tw), tx, ry + (tight ? 34 : 39));
              x.textAlign = 'right'; x.fillStyle = ci === 0 ? GD : TX; x.font = `900 ${tight ? 24 : 27}px ${FD}`;
              x.fillText(intPct(c.pct), X0 + cardW - 16, ry + (tight ? 27 : 30));
            });
          }
          x.textAlign = 'left'; x.fillStyle = MU; x.font = `500 14px ${FB}`;
          wrapCap(x, metaText(d), cardW - 32, 2).forEach((l, i) => x.fillText(l, X0 + 16, yy + cardH - 28 + i * 17));
        });
      });
      if (methH) {
        const methTop = footerTop - 14 - methH;
        add((x, Y) => {
          const yy = Y + methTop;
          x.fillStyle = 'rgba(255,255,255,.04)'; x.fillRect(pad, yy, iw, methH);
          x.fillStyle = GD; x.fillRect(pad, yy, 5, methH);
          x.textAlign = 'left'; x.font = `800 19px ${FD}`;
          x.fillText(T('HOW TO READ THIS FORECAST', 'COMO LER ESTE PROGNÓSTICO'), pad + 16, yy + 32);
          x.fillStyle = '#cfd5e0'; x.font = `500 18px ${FB}`;
          methLines.forEach((l, i) => x.fillText(l, pad + 16, yy + 58 + i * 24));
        });
      }
      drawFooter(footerTop);
      return {h: H, ops};
    }

    /* completo: altura variável conforme o conteúdo de cada divisão */
    const gap = 18, cardW = (iw - gap) / 2;
    const schedFull = d => (d.scheduled && d.scheduled.length)
      ? d.scheduled.map(f => `${schedKind(f)}: ${f.aName} × ${f.bName} · ${schedWhen(f)}`).join(' | ')
      : `${T('No booked title bout', 'Sem disputa marcada')} · ~${Math.round(+d.expectedBouts || 0)} ${T('expected', 'esperadas')}`;
    const metaFull = d => [
      champVacant(d) ? T('Title vacant', 'Título vago') : `${T('Champion', 'Campeão')}: ${d.champName} · ${T('retains', 'mantém')} ${intPct(d.champPct)}`,
      `${T('Others', 'Outros')} ${intPct(d.othersPct)} · ${T('Vacant', 'Vago')} ${intPct(d.vacantPct)}`,
      `~${Math.round(+d.expectedBouts || 0)} ${T('title bouts expected', 'disputas esperadas')}`,
    ].join(' · ');
    const prep = divisions.map(d => {
      m.font = `600 17px ${FB}`; const sched = wrapCap(m, schedFull(d), cardW - 36, 2);
      m.font = `600 16px ${FB}`; const meta = wrapCap(m, metaFull(d), cardW - 36, 2);
      m.font = `500 15px ${FB}`; const excl = wrapCap(m, `${T('Excluded by roster/division', 'Excluídos por roster/divisão')}: ${excludedOf(d)}`, cardW - 36, 3);
      const cands = d.candidates || [];
      return {d, sched, meta, excl, cands, h: 46 + sched.length * 21 + 8 + cands.length * 78 + 12 + meta.length * 21 + excl.length * 20 + 16};
    });
    let y = headerBottom + 16;
    for (let r = 0; r < prep.length; r += 2) {
      const rowH = Math.max(prep[r].h, prep[r + 1] ? prep[r + 1].h : 0), rowY = y;
      prep.slice(r, r + 2).forEach((p, ci) => {
        const X0 = pad + ci * (cardW + gap), d = p.d;
        add((x, Y) => {
          const yy = Y + rowY;
          cardShell(x, X0, yy, cardW, rowH);
          divHead(x, d, X0, yy, cardW, p.cands[0] ? intPct(p.cands[0].pct) : '—', 92, true);
          x.textAlign = 'right'; x.fillStyle = MU; x.font = `700 13px ${FB}`;
          x.fillText(T('FAVORITE', 'FAVORITO'), X0 + cardW - 18, yy + 50);
          x.textAlign = 'left'; x.fillStyle = MU; x.font = `600 17px ${FB}`;
          p.sched.forEach((l, i) => x.fillText(l, X0 + 18, yy + 58 + i * 21));
          const candTop = yy + 46 + p.sched.length * 21 + 8;
          p.cands.forEach((c, i) => {
            const ry = candTop + i * 78;
            if (i) { x.strokeStyle = 'rgba(255,255,255,.08)'; x.lineWidth = 1; x.beginPath(); x.moveTo(X0 + 18, ry - 5); x.lineTo(X0 + cardW - 18, ry - 5); x.stroke(); }
            drawAvatar(x, c.photo ? photos.get(c.photo) : null, c.name, X0 + 18, ry + 4, 54);
            const tx = X0 + 84, tw = cardW - 84 - 18 - 72;
            x.textAlign = 'left'; x.fillStyle = TX; x.font = `800 24px ${FD}`;
            x.fillText(trunc(x, `${i === 0 ? '★ ' : ''}${String(c.name || '').toUpperCase()}`, tw), tx, ry + 24);
            x.fillStyle = MU; x.font = `500 17px ${FB}`;
            wrapCap(x, candTag(c), tw, 2).forEach((l, j) => x.fillText(l, tx, ry + 46 + j * 20));
            x.textAlign = 'right'; x.fillStyle = i === 0 ? GD : TX; x.font = `900 30px ${FD}`;
            x.fillText(intPct(c.pct), X0 + cardW - 18, ry + 32);
            x.fillStyle = S2; x.fillRect(tx, ry + 70, tw, 5);
            x.fillStyle = GD; x.fillRect(tx, ry + 70, Math.max(4, tw * Math.min(1, Math.max(0, (+c.pct || 0) / 100))), 5);
          });
          let my = candTop + p.cands.length * 78 + 24;
          x.textAlign = 'left'; x.fillStyle = '#cfd5e0'; x.font = `600 16px ${FB}`;
          p.meta.forEach(l => { x.fillText(l, X0 + 18, my); my += 21; });
          x.fillStyle = MU; x.font = `500 15px ${FB}`;
          p.excl.forEach(l => { x.fillText(l, X0 + 18, my); my += 20; });
        });
      });
      y = rowY + rowH + gap;
    }
    if (spec.methodology) {
      m.font = `500 19px ${FB}`;
      const methLines = wrapT(m, pctClean(spec.methodology), iw - 32);
      const methH = 16 + 26 + methLines.length * 25 + 14, methTop = y + 2;
      add((x, Y) => {
        const yy = Y + methTop;
        x.fillStyle = 'rgba(255,255,255,.04)'; x.fillRect(pad, yy, iw, methH);
        x.fillStyle = GD; x.fillRect(pad, yy, 5, methH);
        x.textAlign = 'left'; x.font = `800 20px ${FD}`;
        x.fillText(T('METHODOLOGY', 'METODOLOGIA'), pad + 16, yy + 34);
        x.fillStyle = '#cfd5e0'; x.font = `500 19px ${FB}`;
        methLines.forEach((l, i) => x.fillText(l, pad + 16, yy + 62 + i * 25));
      });
      y = methTop + methH;
    }
    const footerTop = y + 20;
    drawFooter(footerTop);
    return {h: footerTop + footH + 44, ops};
  }

  async function plan(spec) {
    const m = scratch(), ops = []; let y = 0; const IW = W - 2 * PAD;
    const add = f => ops.push(f);
    if (spec.kind === 'forecast') return planForecast(spec);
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
