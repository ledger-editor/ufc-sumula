import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const json = name => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));

/* Stubs mínimos para importar os módulos do navegador no Node.
   O localStorage já nasce com sliders exploratórios extremos: nada público
   pode mudar por causa deles. */
globalThis.window = globalThis;
globalThis.localStorage = {sumulaP4: JSON.stringify({vol: 5, fin: 0, title: 2, tw: 9, min: 9, act: 9})};
const mainEl = {innerHTML: '', querySelectorAll: () => []};
globalThis.document = {
  querySelector: selector => selector === '#m' ? mainEl : null,
  getElementById: id => id === 'm' ? mainEl : null,
  createElement: () => ({getContext: () => new Proxy({}, {get: () => () => 0, set: () => true})})
};
globalThis.location = {hash: '#/lab/sobre'};

const {S, CANONICAL_PARAMS} = await import('../js/state.js');
const M = await import('../js/models.js');
const labView = await import('../js/views/lab.js');

S.ev = json('events.json');
S.fg = json('fights_index.json').fights;
S.league = json('fights_index.json').league;
S.modelFeatures = json('model_features.json');
S.an = json('analytics.json');
S.meta = json('meta.json');
S.ov = {merges: {}, div: {}, exclude: [], ...json('overrides.json')};
for (const f of json('fighters.json')) S.F.set(f.id, f);

/* --- Configuração canônica desvinculada de S.P/localStorage --- */
assert.equal(Object.isFrozen(CANONICAL_PARAMS), true);
assert.deepEqual({...CANONICAL_PARAMS}, {vol: 80, fin: 1, title: 0.25, tw: 1, min: 1, act: 2});
assert.equal(S.P.vol, 5, 'slider exploratório veio do localStorage');
assert.equal(M.isCanonicalParams(), true);
assert.equal(M.isCanonicalParams(S.P), false);

const E = M.getE('ALL');
assert.equal(E.params, CANONICAL_PARAMS);
assert.ok(E.iters <= M.WHR_MAX_ITER && E.maxStep < M.WHR_TOL, `WHR parou em ${E.iters} iters, passo ${E.maxStep}`);
const expl = M.getE('ALL', S.P);
assert.notEqual(expl, E, 'exploratório tem cache próprio');
assert.equal(M.getE('ALL'), E, 'cache canônico intacto após exploração');
for (let v = 10; v < 400; v += 30) M.getE('ALL', {...CANONICAL_PARAMS, vol: v});
assert.equal(M.getE('ALL'), E, 'exploração em massa não despeja o canônico');

/* --- WHR JS alinhado ao analytics.py: DQ e datas --- */
assert.equal(M.dom({method: 'KO/TKO'}), 1);
assert.equal(M.dom({method: 'Submission'}), 1);
assert.equal(M.dom({method: 'Decision - Split'}), 0.7);
assert.equal(M.dom({method: 'Decision - Majority'}), 0.8);
assert.equal(M.dom({method: 'Decision - Unanimous'}), 0.9);
assert.equal(M.dom({method: 'DQ'}), 0.9, 'DQ é 0,9 como no Python, não 0,7');
assert.ok(Math.abs(M.whrTime('2026-12-12') - (2026 + 11 / 12 + 12 / 365.25)) < 1e-12);

/* --- physDecay provisório: fórmula as-of, sem futuro --- */
assert.equal(M.physPen(30, 0, 'Lightweight'), 0);
assert.ok(M.physPen(40, 0, 'Lightweight') > M.physPen(40, 0, 'Heavyweight'));
assert.ok(M.physPen(30, 30, 'Lightweight') > M.physPen(30, 20, 'Lightweight'));
const someId = E.rows.find(x => x.n >= 10).id;
const pdThen = M.physDecayAt(someId, '2015-01-01', {lastMs: Date.parse('2014-01-01'), div: 'Lightweight'});
assert.ok(pdThen.inactM > 11 && pdThen.inactM < 13);

/* --- Lab: backtest montado, seleção interna, pesos pré-definidos --- */
const R = M.lab();
assert.equal(R.none, undefined);
assert.ok(R.n >= 30 && R.nIn >= 30 && R.cutIn < R.cut);
const names = R.M.map(m => m.n);
for (const n of ['Coin flip', 'Elo', 'WHR', 'Stats', 'Blend', 'Weighted', 'LogitBlend', 'Best']) assert.ok(names.includes(n), `Lab sem ${n}`);
const innerBest = R.inner.slice().sort((a, b) => a.ll - b.ll)[0].n;
assert.equal(R.best, innerBest, 'best exibido vem do período interno, não do avaliado');
const bestRow = R.M.find(m => m.n === 'Best'), selRow = R.M.find(m => m.n === R.best);
assert.equal(bestRow.ll, selRow.ll, 'pbest avaliado é o modelo pré-selecionado');
assert.equal(R.bins.reduce((s, b) => s + b.n, 0), R.n, 'calibração cobre o período avaliado');
assert.deepEqual({...M.BLEND_WEIGHTS}, {stats: 0.6, whr: 0.4});

/* probs() pública é invariante aos sliders exploratórios */
const [ia, ib] = E.rows.filter(x => x.n >= 10).sort((a, b) => b.cur - a.cur).slice(0, 2).map(x => x.id);
const p1 = M.probs(ia, ib, 'Lightweight');
S.P.vol = 200; S.P.fin = 0; S.P.title = 3;
const p2 = M.probs(ia, ib, 'Lightweight');
assert.deepEqual(p2, p1);
assert.equal(p1.best, R.best);
assert.equal(M.pbest(p1), {Elo: p1.pE, WHR: p1.pW, Stats: p1.pS, Blend: p1.pB}[p1.best]);
assert.equal(M.lab(), R, 'Lab não recalcula nem muda com S.P');

/* --- Juízes: shrinkage K=40 e dissidência só em dividida --- */
assert.ok(Math.abs(labView.shrunkRate(10, 100, 0.05) - (10 + 40 * 0.05) / 140) < 1e-12);
const judgesHtml = labView.judgesPanel();
assert.match(judgesHtml, /ajustada|shrunk/);
assert.doesNotMatch(judgesHtml, /60[,.]\d%/, 'taxa da liga não pode ser a dissidência invertida do judges.json');

/* Árbitros/academias usam os agregados do extras.py quando carregados */
S.judgesX = json('judges.json');
S.campsX = json('camps.json');
assert.match(labView.refsPanel(), /extras\.py/);
const campsHtml = labView.campsPanel();
assert.match(campsHtml, /extras\.py/);
assert.match(campsHtml, /retrospectiv/i, 'academia atual aplicada à carreira é sinalizada');

/* --- Sobre/Metodologia: números dinâmicos e definições corrigidas --- */
S.validationX = json('validation.json');
S.marketX = json('market.json');
await labView.vSobre();
const sobre = mainEl.innerHTML;
assert.match(sobre, /0,65 mercado \+ 0,35 Elo|0\.65 market \+ 0\.35 Elo/);
assert.match(sobre, /DLI 150/);
assert.match(sobre, /1\.500|1,500/);
assert.match(sobre, /provisóri|PROVISIONAL/i);
assert.doesNotMatch(sobre, /8\.327|8,327|799 eventos|Blend \(app\)/);
assert.ok(sobre.includes(String(S.validationX.elo_eval.n_fights).replace(/\B(?=(\d{3})+(?!\d))/g, S.pt ? '.' : ',')),
  'validação do Elo vem do validation.json atual');

console.log(`models.test: ok (Lab n=${R.n}, interno n=${R.nIn}, best=${R.best}, WHR ${E.iters} iters)`);
