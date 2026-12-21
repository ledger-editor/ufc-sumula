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
assert.equal(forecast.FORECAST_PARAMS.version, '2.2');
assert.equal(forecast.FORECAST_PARAMS.epsilonSd, 0.25);
assert.equal(forecast.FORECAST_PARAMS.softmaxScale, 1.25);
assert.equal(forecast.FORECAST_PARAMS.displayCutPct, 2);
assert.equal(forecast.FORECAST_PARAMS.forcedVacancyMonths, 14);
/* Vacância v2.2: fórmula exata + bônus de inatividade v2.1. */
assert.ok(Math.abs(forecast.vacancyAnnualFor({}) - 0.045) < 1e-12);
assert.ok(Math.abs(forecast.vacancyAnnualFor({ageExcess: 2, injury: true, inactiveMonths: 13}) - (0.045 + 0.07 + 0.08 + 0.07)) < 1e-12);
assert.equal(forecast.vacancyAnnualFor({ageExcess: 20, injury: true, inactiveMonths: 30}), 0.40);
assert.equal(forecast.vacancyInactivityBonus(9), 0);
assert.equal(forecast.vacancyInactivityBonus(10), 0.03);
assert.equal(forecast.vacancyInactivityBonus(13), 0.07);
assert.equal(forecast.vacancyInactivityBonus(19), 0.13);
/* Proteção do #1: penalidade de inatividade nunca pior que ln(0,85). */
assert.equal(forecast.inactivityPenalty(1, 36), Math.log(0.85));
assert.ok(Math.abs(Math.exp(forecast.inactivityPenalty(1, 36)) - 0.85) < 1e-12);
assert.ok(forecast.inactivityPenalty(8, 36) < Math.log(0.85));
assert.equal(forecast.inactivityPenalty(1, 9), 0);
assert.equal(forecast.forcedVacancyTime(0, 123), Infinity);
assert.ok(forecast.forcedVacancyTime(Date.UTC(2025,0,1), Date.UTC(2026,11,21)) === Date.UTC(2026,11,21),
  'gatilho de 14 meses já vencido deve disparar agora');
assert.ok(forecast.forcedVacancyTime(Date.UTC(2026,0,1), Date.UTC(2026,11,21)) > Date.UTC(2027,2,1));
/* Headers sociais curtos: máx. 20 caracteres. */
assert.equal(forecast.forecastShortHeader([]), 'Sem disputa');
assert.equal(forecast.forecastShortHeader([{announced: true, kind: 'title', date: null}]), 'Disputa anunciada');
assert.equal(forecast.forecastShortHeader([{kind: 'eliminator', date: '2027-01-23'}]), 'Eliminatória 23/01');
assert.equal(forecast.forecastShortHeader([{kind: 'contender', date: '2027-01-16'}]), 'Contender 16/01');
assert.equal(forecast.forecastShortHeader([{kind: 'title', date: '2027-01-30'}]), 'Disputa 30/01');
for (const h of [
  forecast.forecastShortHeader([{kind: 'eliminator', date: '2027-01-23'}, {kind: 'eliminator', date: '2027-01-30'}]),
  forecast.forecastShortHeader([{announced: true, kind: 'title', date: null}, {kind: 'contender', date: '2027-01-16'}]),
]) assert.ok(h.length <= 20, `header longo demais: ${h}`);
/* Seção 3 v2.2: shrinkage de cadência, formSd, vacância reaplicável,
   expiração do bônus, WHR efetivo e semente com upcoming/overrides. */
assert.equal(forecast.FORECAST_PARAMS.cadencePooledMeanMonths, 7.83);
assert.equal(forecast.FORECAST_PARAMS.cadencePooledShape, 4.12);
assert.equal(forecast.FORECAST_PARAMS.cadencePriorIntervals, 8);
assert.equal(forecast.formSdFor(100), 0.18, 'formSd piso');
assert.ok(Math.abs(forecast.formSdFor(220) - 0.275) < 1e-12);
assert.equal(forecast.formSdFor(1000), 0.45, 'formSd teto');
assert.ok(Math.abs(forecast.fightProbFromBlend(0.5, 0.45, -0.45) -
  1 / (1 + Math.exp(-0.9))) < 1e-12, 'eta já em logit, sem gamma duplicado');
{
  const pooledOnly = forecast.shrinkCadence({n: 0});
  assert.equal(pooledOnly.meanMonths, 7.83);
  assert.equal(pooledOnly.shape, 4.12);
  assert.equal(pooledOnly.weight, 0);
  const half = forecast.shrinkCadence({mean: 10, shape: 9, n: 8});
  assert.equal(half.weight, 0.5);
  assert.ok(Math.abs(half.meanMonths - (10 + 7.83) / 2) < 1e-12);
  assert.ok(Math.abs(half.shape - Math.sqrt(9 * 4.12)) < 1e-12, 'shape em escala log');
  const regular = forecast.shrinkCadence({mean: 7.56, shape: 9.48, n: 15});
  assert.ok(regular.shape > 5 && regular.shape < 9.48,
    `shape não pode bater no teto antigo de 5: ${regular.shape}`);
  assert.ok(regular.meanMonths > 7.56 && regular.meanMonths < 7.83);
}
{
  const segs = forecast.vacancySegments({inactiveMonths: 8, months: 12});
  assert.deepEqual(segs.map(x => Math.round(x.months)), [1, 3, 6, 2]);
  assert.deepEqual(segs.map(x => +x.annual.toFixed(3)), [0.045, 0.075, 0.115, 0.175],
    'bônus de inatividade entra ao cruzar 9/12/18m durante a posse');
  const young = forecast.vacancyProbOverMonths({months: 12});
  const oldInjured = forecast.vacancyProbOverMonths(
    {ageExcess: 3, injury: true, inactiveMonths: 13, months: 12});
  assert.ok(oldInjured > young * 3, 'idade/lesão/inatividade do detentor sobem o hazard');
  const start = Date.UTC(2027, 0, 1), end = Date.UTC(2029, 0, 1);
  const u = () => 0.05;
  const tYoung = forecast.drawVacancyTime(u, {startTime: start, endTime: end});
  const tOld = forecast.drawVacancyTime(u,
    {ageExcess: 3, injury: true, inactiveMonths: 13, startTime: start, endTime: end});
  assert.ok(tOld < tYoung, 'novo detentor velho/lesionado vaga antes com o mesmo sorteio');
  assert.equal(forecast.drawVacancyTime(() => 0.999999,
    {startTime: start, endTime: Date.UTC(2028, 0, 1)}), Infinity);
}
{
  const bonus = new Set(['a', 'b', 'c']);
  forecast.expireEliminatorBonus(bonus, 'a', 'b');
  assert.deepEqual([...bonus], ['c'], 'disputar cinturão/perder expira o +1,75');
}
assert.deepEqual(forecast.resolveEffectiveWhr({whrEff: 1900, rawWhr: 2000}),
  {value: 1900, source: 'analytics.whr_eff'});
assert.deepEqual(forecast.resolveEffectiveWhr({jsWhr: 1950, physPen: 80, rawWhr: 2000}),
  {value: 1870, source: 'js-whr-physDecay'});
assert.deepEqual(forecast.resolveEffectiveWhr({rawWhr: 2000, physPen: 80}),
  {value: 1920, source: 'analytics.whr-phys_pen'});
assert.deepEqual(forecast.resolveEffectiveWhr({rawWhr: 2000}),
  {value: null, source: null}, 'WHR bruto sem desconto físico não entra');
{
  const base = {baseStamp: 'base', targetYear: 2027, divKey: 'Heavyweight',
    poolIds: ['a', 'b'], upcoming: [{date: '2027-01-30', fights: [{a: 'x'}]}],
    overrides: {merges: {}, div: {f1: 'Heavyweight'}},
    referenceDate: new Date(2026, 11, 21)};
  const seed = forecast.forecastSeedText(base);
  assert.equal(forecast.stableHashHex({b: 1, a: 2}), forecast.stableHashHex({a: 2, b: 1}),
    'hash estável ignora ordem de chaves');
  assert.notEqual(forecast.forecastSeedText({...base,
    upcoming: [{date: '2027-02-01', fights: [{a: 'x'}]}]}), seed,
    'upcoming muda a semente');
  assert.notEqual(forecast.forecastSeedText({...base,
    overrides: {merges: {}, div: {}}}), seed, 'overrides mudam a semente');
  assert.notEqual(forecast.forecastSeedText({...base,
    referenceDate: new Date(2026, 11, 22)}), seed, 'data de referência muda a semente');
}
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
  assert.ok(r.top.every(c => c.pct >= 2), `${r.key}: candidato abaixo de 2% exibido`);
  assert.equal(r.top.length, Math.min(3, r.pool.filter(c => c.pct >= 2).length >= 3 ? 3 : r.top.length),
    `${r.key}: Top 3 deveria estar preenchido quando há 3 candidatos >=2%`);
  if (r.pool[2]?.pct >= 2) assert.equal(r.top.length, 3, `${r.key}: Top 3 não preenchido`);
  assert.deepEqual(r.top.map(c => c.id), r.pool.slice(0, r.top.length).map(c => c.id),
    `${r.key}: Top exibido não são os maiores percentuais`);
  assert.ok(r.shortHeader.length <= 20, `${r.key}: header longo demais: ${r.shortHeader}`);
  assert.ok(r.top.every(c => Number.isInteger(c.displayPct)), `${r.key}: percentual exibido não inteiro`);
  assert.equal(r.top.reduce((s,c)=>s+c.displayPct,0) + r.othersDisplayPct + r.vacantDisplayPct, 100,
    `${r.key}: Top + Outros + Vago não soma 100`);
  assert.ok(r.whrExtraCount <= 5, `${r.key}: extras WHR acima de 5`);
  assert.equal(r.model, 'Blend');
  assert.ok(r.cadenceMeanMonths >= 4 && r.cadenceMeanMonths <= 14);
  assert.equal(r.cadenceSource, 'division-shrunk-to-pooled', `${r.key}: cadência sem shrinkage`);
  assert.ok(Math.abs(r.cadenceShrinkWeight -
    r.cadenceIntervalCount / (r.cadenceIntervalCount + 8)) < 1e-12,
    `${r.key}: peso de shrinkage != n/(n+8)`);
  assert.equal(r.cadencePooledMeanMonths, 7.83);
  assert.equal(r.cadencePooledShape, 4.12);
  if (r.cadenceRawMeanMonths != null) {
    const lo = Math.min(r.cadenceRawMeanMonths, 7.83), hi = Math.max(r.cadenceRawMeanMonths, 7.83);
    assert.ok(r.cadenceMeanMonths >= lo - 1e-9 && r.cadenceMeanMonths <= hi + 1e-9,
      `${r.key}: média encolhida fora do intervalo divisão-pooled`);
  }
  assert.ok(r.vacancyEventsPerSim >= r.forcedVacancyEventsPerSim &&
    r.vacancyEventsPerSim <= 4, `${r.key}: vacâncias/sim fora do anti-loop`);
  assert.match(r.seedHash, /^[0-9a-f]{8}$/, `${r.key}: seedHash ausente`);
  for (const c of r.pool) {
    const an = S.an.fighters[c.id];
    if (an) {
      assert.equal(c.whr, an.whr_eff, `${r.key}: ${c.name} WHR não é whr_eff`);
      assert.equal(c.whrSource, 'analytics.whr_eff');
    }
    assert.ok(c.formSd >= 0.18 && c.formSd <= 0.45, `${r.key}: formSd fora do clamp`);
    assert.ok(Math.abs(c.formSd - forecast.formSdFor(c.whrSd)) < 1e-12);
  }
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
assert.ok(results.some(r => r.cadenceShape > 5),
  'nenhuma divisão passou do teto antigo de shape=5; shrinkage não liberou a cadência');
assert.ok(results.some(r => r.vacancyEventsPerSim > r.forcedVacancyEventsPerSim),
  'vacância aleatória reaplicável sem massa');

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
assert.ok(spec.methodology.includes('whr_eff'));
assert.ok(spec.methodology.includes('shrinkage'));
assert.ok(spec.methodology.includes('expirando'));
assert.ok(spec.forecast.every(d => d.candidates.length >= 1 && d.candidates.length <= 3 && d.header.length <= 20 &&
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
assert.ok(drawnText.includes('Disputa anunciada'), 'PNG social sem header curto de disputa anunciada');
assert.ok(drawnText.includes('Eliminatória 23/01'), 'PNG social sem header curto de eliminatória');
assert.ok(!drawnText.some(t => t.includes('Eliminatória marcada 23/01') || t.includes('Disputa anunciada sem data')),
  'PNG social com header longo antigo');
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
assert.ok(mainEl.innerHTML.includes('WHR efetivo'));
assert.ok(mainEl.innerHTML.includes('formSd=clamp'));
assert.ok(mainEl.innerHTML.includes('shrinkage para a cadência pooled'));
assert.ok(mainEl.innerHTML.includes('não disputa cinturão vago de novo na temporada'));
assert.ok(mainEl.innerHTML.includes('expirando após disputar cinturão ou perder'));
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
