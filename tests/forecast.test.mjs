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
S.ov = { merges: {}, div: {}, exclude: [], ...json('overrides.json') };
for (const f of json('fighters.json')) S.F.set(f.id, f);

assert.equal(forecast.defaultForecastYear(new Date(2026, 11, 19)), 2026);
assert.equal(forecast.defaultForecastYear(new Date(2026, 11, 20)), 2027);
assert.equal(forecast.samplePoisson(0, () => 0.5), 0);

const now = new Date(2026, 11, 21, 10, 0, 0);
const started = performance.now();
const results = forecast.FORECAST_DIVS.map(d => forecast.simulateDivision(d, 2027, now));
const elapsed = performance.now() - started;

assert.equal(results.length, 11);
for (const r of results) {
  assert.ok(r, 'divisão ausente');
  assert.equal(r.top.length, 3, `${r.key}: Top 3 incompleto`);
  const total = r.top.reduce((s, c) => s + c.pct, 0) + r.othersPct + r.vacantPct;
  assert.ok(Math.abs(total - 100) < 0.01, `${r.key}: probabilidades somam ${total}`);
  for (const c of r.top) {
    assert.ok(c.name, `${r.key}: candidato sem nome`);
    assert.ok(c.reason.length >= 8, `${r.key}: candidato sem motivo estatístico`);
    assert.ok('photo' in c, `${r.key}: candidato sem campo de foto/avatar`);
  }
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
assert.ok(spec.forecast.every(d => d.candidates.length === 3 && d.candidates.every(c => c.reason)));
assert.ok(XEXP.csvOf(spec).includes(results[0].top[0].reason));
assert.ok(XEXP.textOf(spec).includes(results[0].top[0].reason));

/* Geração do PNG: canvas stub registra dimensões e textos desenhados.
   Fotos externas falham de propósito aqui para exercitar o fallback
   com iniciais; no navegador, loadImg usa a foto quando ela carrega. */
const canvas = await XEXP.makePng(spec);
assert.equal(canvas.width, 1080);
assert.ok(canvas.height > 1800, `PNG curto demais: ${canvas.height}`);
assert.ok(drawnText.some(t => t.includes('PESO-PESADO')));
assert.ok(drawnText.some(t => t.toLowerCase().includes('campeão atual')));
assert.ok(drawnText.some(t => t.includes('%')));

/* Render da rota: loading primeiro, depois os 11 cards com exportação. */
forecast.vForecast();
assert.ok(mainEl.innerHTML.includes('55.000 temporadas simuladas'));
await new Promise(resolve => setTimeout(resolve, 50));
assert.equal((mainEl.innerHTML.match(/class="card fcst-card"/g) || []).length, 11);
assert.ok(mainEl.innerHTML.includes('data-xk="forecast"'));
assert.ok(mainEl.innerHTML.includes('id="forecast-year"'));
assert.ok(mainEl.innerHTML.includes('fcst-reason'));
assert.ok(mainEl.innerHTML.includes('role="meter"'));

console.log(
  `OK: prognóstico 2027 com 11 divisões, Top 3 com foto/motivo, ` +
  `PNG ${canvas.width}x${canvas.height}, simulação em ${elapsed.toFixed(0)} ms.`,
);
for (const r of results) {
  console.log(`${r.pt}: ${r.top.map(c => `${c.name} ${c.pct.toFixed(1)}%`).join(' | ')}`);
}
