import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const json = name => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));

/* Stubs mínimos para importar os módulos do navegador no Node. */
globalThis.window = globalThis;
globalThis.localStorage = {};
globalThis.Image = class {
  set src(_value) { setTimeout(() => this.onerror?.(), 0); }
};
const drawnText = [];
function fakeContext() {
  return new Proxy({}, {
    get(_target, prop) {
      if (prop === 'measureText') return text => ({ width: String(text).length * 10 });
      if (prop === 'fillText') return text => drawnText.push(String(text));
      return () => {};
    },
    set() { return true; },
  });
}
const mainEl = {
  innerHTML: '',
  querySelectorAll: () => [],
};
const selectEl = { onchange: null, focus() {} };
globalThis.document = {
  querySelector: selector => selector === '#m' ? mainEl : selector === '#forecast-year' ? selectEl : null,
  getElementById: id => id === 'm' ? mainEl : null,
  createElement: () => ({ width: 0, height: 0, getContext: fakeContext }),
};
globalThis.location = { hash: '#/central/campeoes' };

const { S } = await import('../js/state.js');
const forecast = await import('../js/views/forecast.js');
const { XEXP } = await import('../js/export.js');

S.urk = json('ufc_rankings.json');
S.up = json('upcoming.json').events;
S.fg = json('fights_index.json').fights;
S.league = json('fights_index.json').league;
S.modelFeatures = json('model_features.json');
S.meta = json('meta.json');
S.ros = json('roster.json');
S.an = json('analytics.json');
S.ov = { merges: {}, div: {}, exclude: [], ...json('overrides.json') };
for (const f of json('fighters.json')) S.F.set(f.id, f);

assert.equal(forecast.defaultForecastYear(new Date(2026, 11, 19)), 2026);
assert.equal(forecast.defaultForecastYear(new Date(2026, 11, 20)), 2027);
assert.equal(forecast.FORECAST_PARAMS.version, '2.1');
assert.equal(forecast.FORECAST_PARAMS.temperature, 1.08);
assert.ok(forecast.FORECAST_PARAMS.nSim >= 5000 && forecast.FORECAST_PARAMS.nSim <= 10000);
assert.equal(forecast.ageLimitForKg(66), 35);
assert.equal(forecast.ageLimitForKg(84), 37);
assert.equal(forecast.ageLimitForKg(93), 39);
assert.ok(Math.abs(forecast.rankScore(1) - 1 / Math.log(2.5)) < 1e-12);
assert.equal(forecast.rankScore(11), 0.25);
assert.ok(Math.abs(forecast.fightProbFromBlend(0.5) - 0.5) < 1e-12);
assert.ok(forecast.fightProbFromBlend(0.8) < 0.8, 'temperatura deve suavizar extremo sem shrink fixo');
assert.ok(forecast.gammaCdf(7, 2.5, 3) > 0 && forecast.gammaCdf(7, 2.5, 3) < 1);
assert.deepEqual(forecast.apportionDisplay([{pct: 33.4}, {pct: 33.4}, {pct: 33.2}]).reduce((a,b)=>a+b,0), 100);

const now = new Date(2026, 11, 21, 10, 0, 0);
const started = performance.now();
const results = forecast.FORECAST_DIVS.map(d => forecast.simulateDivision(d, 2027, now));
const elapsed = performance.now() - started;

assert.equal(results.length, 11);
for (const r of results) {
  assert.ok(r, 'divisão ausente');
  assert.ok(r.top.length >= 1 && r.top.length <= 3, `${r.key}: Top exibido inválido`);
  assert.ok(r.top.every(c => c.pct >= 4), `${r.key}: candidato abaixo de 4% exibido`);
  assert.ok(r.top.every(c => Number.isInteger(c.displayPct)), `${r.key}: percentual exibido não inteiro`);
  assert.equal(r.top.reduce((s,c)=>s+c.displayPct,0) + r.othersDisplayPct + r.vacantDisplayPct, 100,
    `${r.key}: Top + Outros + Vago não soma 100`);
  assert.ok(r.whrExtraCount <= 5, `${r.key}: extras WHR acima de 5`);
  assert.equal(r.model, 'Blend');
  assert.ok(r.cadenceMeanMonths >= 4.5 && r.cadenceMeanMonths <= 13);
  const total = r.top.reduce((s, c) => s + c.pct, 0) + r.othersPct + r.vacantPct;
  assert.ok(Math.abs(total - 100) < 0.01, `${r.key}: probabilidades somam ${total}`);
  assert.ok(r.poolSize >= 10, `${r.key}: pool estreito demais (${r.poolSize})`);
  for (const c of r.pool) {
    assert.equal(c.eligible, true, `${r.key}: ${c.name} inelegível no pool`);
    if (c.auditException) {
      assert.equal(c.id, r.champ?.id, `${r.key}: exceção de roster fora do campeão`);
    } else {
      assert.equal(c.rosterDiv, r.key, `${r.key}: ${c.name} com roster_div ${c.rosterDiv}`);
      assert.equal(c.status, 'active', `${r.key}: ${c.name} status ${c.status}`);
    }
  }
  for (const c of r.top) {
    assert.ok(c.name, `${r.key}: candidato sem nome`);
    assert.ok(c.reason.length >= 8, `${r.key}: candidato sem motivo estatístico`);
    assert.ok('photo' in c, `${r.key}: candidato sem campo de foto/avatar`);
  }
}

/* Roster/divisão de verdade: ranking oficial não ressuscita quem mudou
   de peso, está suspenso ou saiu do roster. */
const byDiv = Object.fromEntries(results.map(r => [r.key, r]));
const poolNames = div => byDiv[div].pool.map(c => c.name);
const excludedNames = div => byDiv[div].excluded.map(c => c.name);
for (const [div, name] of [
  ['Light Heavyweight', 'Alex Pereira'],
  ['Lightweight', 'Max Holloway'],
  ['Featherweight', 'Diego Lopes'],
  ["Women's Strawweight", 'Zhang Weili'],
  ["Women's Flyweight", 'Manon Fiorot'],
  ["Women's Bantamweight", 'Raquel Pennington'],
]) {
  assert.ok(!poolNames(div).includes(name), `${name} não deveria estar no pool de ${div}`);
  assert.ok(!byDiv[div].top.some(c => c.name === name), `${name} no Top 3 de ${div}`);
  assert.ok(excludedNames(div).includes(name), `${name} deveria constar como excluído em ${div}`);
}
assert.ok(poolNames('Heavyweight').includes('Alex Pereira'), 'Alex Pereira elegível no pesado');
assert.ok(poolNames('Lightweight').includes('Diego Lopes'), 'Diego Lopes elegível no leve');
assert.ok(results.some(r => r.othersPct > 5), 'pool largo deveria deixar massa fora do Top 3');
assert.ok(results.some(r => r.surprise && r.surprise.pct > 1), 'caminho de zebra sem massa real');

/* Disputas 2027: upcoming.json vem com title=false em tudo. Campeão x
   ranqueado elegível infere disputa linear; next recíproco sem data vira
   disputa anunciada; par já marcado não duplica. */
const schedOf = div => byDiv[div].scheduled;
const vanKape = schedOf('Flyweight').filter(f =>
  [f.aName, f.bName].includes('Joshua Van') && [f.aName, f.bName].includes('Manel Kape'));
assert.equal(vanKape.length, 1, 'Van x Kape duplicado ou ausente');
assert.equal(vanKape[0].kind, 'title');
assert.equal(vanKape[0].undisputed, true);
assert.equal(vanKape[0].inferredTitle, true);
assert.equal(vanKape[0].announced, false);
assert.equal(vanKape[0].date, '2027-01-30');
for (const [div, a, b] of [
  ['Middleweight', 'Sean Strickland', 'Nassourdine Imavov'],
  ['Lightweight', 'Justin Gaethje', 'Arman Tsarukyan'],
]) {
  const announced = schedOf(div).filter(f => f.announced);
  assert.equal(announced.length, 1, `${div}: disputa anunciada ausente/duplicada`);
  assert.deepEqual([announced[0].aName, announced[0].bName], [a, b]);
  assert.equal(announced[0].date, null);
  assert.equal(announced[0].kind, 'title');
  assert.equal(announced[0].undisputed, true);
  assert.equal(byDiv[div].announcedTitle.bName, b);
}
for (const [a, b] of [['Carlos Prates', 'Michael Morales'], ['Gabriel Bonfim', 'Sean Brady']]) {
  const elim = schedOf('Welterweight').find(f =>
    [f.aName, f.bName].includes(a) && [f.aName, f.bName].includes(b));
  assert.ok(elim, `${a} x ${b} ausente`);
  assert.equal(elim.kind, 'eliminator', `${a} x ${b} deveria ser eliminatória marcada`);
  assert.equal(elim.announced, false);
}

/* Mesma base + mesmo ano = mesmo prognóstico (print/export estáveis). */
const again = forecast.simulateDivision(forecast.FORECAST_DIVS[0], 2027, now);
assert.deepEqual(
  again.top.map(c => [c.id, c.pct]),
  results[0].top.map(c => [c.id, c.pct]),
);

const spec = forecast.forecastExportSpec(2027, results);
assert.equal(spec.kind, 'forecast');
assert.equal(spec.forecast.length, 11);
assert.equal(spec.layout, 'complete');
assert.ok(Array.isArray(spec.footer) && spec.footer.join(' ').includes('Cinturão linear'));
assert.ok(spec.methodology.includes('temperatura 1,08'));
assert.ok(spec.forecast.every(d => d.candidates.length >= 1 && d.candidates.length <= 3 &&
  d.candidates.every(c => c.reason && Number.isInteger(c.pct))));
assert.ok(spec.forecast.every(d => d.candidates.reduce((s,c)=>s+c.pct,0) + d.othersPct + d.vacantPct === 100));
assert.ok(!/\d+[,.]\d+%/.test(XEXP.csvOf(spec)), 'CSV com percentual decimal');
assert.ok(XEXP.csvOf(spec).includes(results[0].top[0].reason));
assert.ok(XEXP.textOf(spec).includes(results[0].top[0].reason));
assert.ok(XEXP.csvOf(spec).includes('Excluídos por roster/divisão'));
const specM = forecast.forecastExportSpec(2027, results, 'M');
const specF = forecast.forecastExportSpec(2027, results, 'F');
assert.equal(specM.forecast.length, 8);
assert.equal(specF.forecast.length, 3);
assert.equal(specM.layout, 'social');
assert.equal(specF.layout, 'social');
assert.equal(specM.group, 'M');
assert.equal(specF.group, 'F');
assert.ok(specM.file.endsWith('-masculino') && specF.file.endsWith('-feminino'));

/* Geração do PNG: canvas stub registra dimensões e textos desenhados.
   Fotos externas falham de propósito aqui para exercitar o fallback
   com iniciais; no navegador, loadImg usa a foto quando ela carrega. */
const canvas = await XEXP.makePng(spec);
assert.equal(canvas.width, 1080);
assert.ok(canvas.height > 1800, `PNG curto demais: ${canvas.height}`);
assert.ok(drawnText.some(t => t.includes('PESO-PESADO')));
assert.ok(drawnText.some(t => t.toLowerCase().includes('campeão')));
assert.ok(drawnText.some(t => t.includes('%')));
assert.ok(drawnText.some(t => t.includes('Excluídos por roster') || t.includes('Fora do roster')));
const canvasM = await XEXP.makePng(specM);
const canvasF = await XEXP.makePng(specF);
assert.equal(canvasM.width, 1080);
assert.equal(canvasM.height, 1350, 'PNG social masculino deve ser 1080x1350');
assert.equal(canvasF.width, 1080);
assert.equal(canvasF.height, 1350, 'PNG social feminino deve ser 1080x1350');
assert.ok(drawnText.some(t => t.includes('Outros')));
assert.ok(drawnText.some(t => t.includes('Vago')));
assert.ok(!drawnText.some(t => /\d+[,.]\d+%/.test(t)), 'PNG com percentual decimal');

/* Render da rota: loading primeiro, depois os 11 cards com exportação. */
forecast.vForecast();
assert.ok(mainEl.innerHTML.includes('110.000 temporadas simuladas'));
await new Promise(resolve => setTimeout(resolve, 50));
assert.equal((mainEl.innerHTML.match(/class="card fcst-card"/g) || []).length, 11);
assert.ok(mainEl.innerHTML.includes('data-xk="forecast"'));
assert.ok(mainEl.innerHTML.includes('data-xk="forecast-m"'));
assert.ok(mainEl.innerHTML.includes('data-xk="forecast-f"'));
assert.ok(mainEl.innerHTML.includes('Excluídos por roster/divisão'));
assert.ok(mainEl.innerHTML.includes('softmax ortogonal'));
assert.ok(mainEl.innerHTML.includes('estado Vago explícito'));
assert.ok(mainEl.innerHTML.includes('Percentuais inteiros'));
assert.ok(mainEl.innerHTML.includes('1080×1350'));
assert.ok(mainEl.innerHTML.includes('Disputa anunciada'));
assert.ok(mainEl.innerHTML.includes('sem data'));
assert.ok(mainEl.innerHTML.includes('Disputa marcada'));
assert.ok(mainEl.innerHTML.includes('Eliminatória marcada'));
assert.ok(mainEl.innerHTML.includes('id="forecast-year"'));
assert.ok(mainEl.innerHTML.includes('fcst-reason'));
assert.ok(mainEl.innerHTML.includes('role="meter"'));

console.log(
  `OK: prognóstico 2027 com 11 divisões, Top 3 com foto/motivo, ` +
  `PNG ${canvas.width}x${canvas.height}, social M/F 1080x1350, simulação em ${elapsed.toFixed(0)} ms.`,
);
for (const r of results) {
  console.log(`${r.pt}: ${r.top.map(c => `${c.name} ${c.displayPct}%`).join(' | ')} | Outros ${r.othersDisplayPct}% | Vago ${r.vacantDisplayPct}%`);
}
