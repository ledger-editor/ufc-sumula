import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/* Stubs mínimos para importar os módulos do navegador no Node. */
globalThis.window = globalThis;
globalThis.localStorage = {};
globalThis.document = {
  querySelector: () => null,
  getElementById: () => null,
  createElement: () => ({ style: {}, getContext: () => new Proxy({}, { get: () => () => 0 }) }),
};
globalThis.location = { hash: '' };

const { empiricalHazards, finishModel, decScore, FALLBACK_HAZARDS } = await import('../js/views/sim.js');
const an = JSON.parse(readFileSync(new URL('../data/analytics.json', import.meta.url), 'utf8'));

/* hazards empíricos vêm do analytics.json (league.hazards ko+sub) */
const { hz, src } = empiricalHazards(an);
assert.equal(src, 'analytics');
assert.equal(hz.length, 5);
hz.forEach((v, i) => assert.ok(Math.abs(v - (an.league.hazards.ko[i] + an.league.hazards.sub[i])) < 1e-12));
assert.ok(hz[0] > hz[2] && hz[2] > hz[4], 'hazard cai com o round');

/* fallback documentado quando a exportação falta/quebra */
for (const bad of [null, {}, { league: {} }, { league: { hazards: { ko: [0.1], sub: [] } } },
                   { league: { hazards: { ko: [9, 9, 9, 9, 9], sub: [0, 0, 0, 0, 0] } } }]) {
  const r = empiricalHazards(bad);
  assert.equal(r.src, 'fallback');
  assert.deepEqual(r.hz, FALLBACK_HAZARDS);
}

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

/* p entra uma vez: categorias somam 1 e P(A)=p exato, em qualquer cenário */
for (const [p, fA, fB, nRds] of [[0.5, 0.52, 0.52, 3], [0.5, 0.52, 0.52, 5], [0.85, 0.9, 0.2, 3],
                                  [0.1, 0.92, 0.1, 5], [0.97, 0.3, 0.8, 3], [0.03, 0.8, 0.3, 5]]) {
  const fm = finishModel({ p, fA, fB, nRds, hz, stA: 1.1, stB: 0.85 });
  close(fm.cats.reduce((s, c) => s + c.prob, 0), 1);
  close(fm.cats.filter(c => c.side === 'A').reduce((s, c) => s + c.prob, 0), p);
  close(fm.totFinA + fm.decA, p);
  close(fm.totFinB + fm.decB, 1 - p);
  close(fm.surv, fm.decA + fm.decB);
  assert.ok(fm.decA >= 0 && fm.decB >= 0, 'decisão nunca negativa');
  assert.equal(fm.rdProbs.length, nRds);
}

/* calibração de liga: lutador mediano (f=0,52) ~52% fin. em 3R, ~63% em 5R,
   decisão ~48%/~37% — igual aos hazards empíricos, não aos 66% do hardcoded antigo */
const m3 = finishModel({ p: 0.5, fA: 0.52, fB: 0.52, nRds: 3, hz });
close(m3.totFinA + m3.totFinB, 0.52, 0.01);
close(m3.surv, 0.48, 0.01);
const m5 = finishModel({ p: 0.5, fA: 0.52, fB: 0.52, nRds: 5, hz });
close(m5.totFinA + m5.totFinB, 0.627, 0.01);
close(m5.leagueFin, 1 - hz.reduce((s, h) => s * (1 - h), 1));

/* timing: R1 concentra a maior fatia das finalizações; cardio melhor
   desloca finalização do próprio lutador para rounds finais */
assert.ok(m3.rdProbs[0][1] > m3.rdProbs[1][1] && m3.rdProbs[1][1] > m3.rdProbs[2][1]);
const fresh = finishModel({ p: 0.5, fA: 0.52, fB: 0.52, nRds: 5, hz, stA: 1.3, stB: 1 });
const tired = finishModel({ p: 0.5, fA: 0.52, fB: 0.52, nRds: 5, hz, stA: 0.7, stB: 1 });
assert.ok(fresh.rdProbs[4][1] > tired.rdProbs[4][1]);
close(fresh.totFinA, tired.totFinA); // cardio muda timing, não o total

/* favorito finalizador vs azarão de decisão: sem dupla contagem,
   P(A fin) <= p mesmo com fA alto */
const fav = finishModel({ p: 0.9, fA: 0.92, fB: 0.15, nRds: 3, hz });
assert.ok(fav.totFinA < 0.9 && fav.decA > 0);

/* placar condicional: sempre vencedor à frente, formatos válidos */
assert.equal(decScore(3, () => 0), '30-27');
assert.equal(decScore(3, () => 0.99), '29-28');
assert.equal(decScore(5, () => 0), '50-45');
assert.equal(decScore(5, () => 0.5), '49-46');
assert.equal(decScore(5, () => 0.99), '48-47');

console.log('sim.test.mjs: OK');
