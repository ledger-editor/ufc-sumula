# Prognóstico de Campeões v2.1 — protocolo de backtest walk-forward

Status: **estrutura e protocolo, sem calibração completa.** Os snapshots
históricos congelados de roster, ranking oficial, WHR e Stats em 31/12 de cada
ano não existem no repositório atual. Sem eles, qualquer "backtest" do modelo
completo vazaria informação do futuro. Este documento define o protocolo
honesto e o que já dá para medir hoje com `data/fights_index.json` (cadência
de disputas e um proxy de vacância, via `scripts/forecast_backtest.py`).
Nenhum número aqui deve ser lido como "o modelo foi calibrado".

Parâmetros provisórios da Especificação v2.1, tomados como ponto de partida
(não como resultado de calibração):

- probabilidade de luta sempre pelo **Blend** (sem `pbest()`);
- temperatura **T = 1,08**;
- **forma latente** por lutador na temporada, com escala ligada à incerteza
  do WHR;
- escolha de desafiante/matchmaking por **softmax** sobre utilidades;
- cadência de disputas **Gamma/Weibull**;
- vacância base de **4–5%/ano** (ver a ressalva da seção 8: o proxy histórico
  de incidência de episódios é bem maior; é preciso decidir se o parâmetro é
  hazard anual de episódio ou outra coisa).

Onde a especificação não fixa a forma funcional, este documento registra a
interpretação adotada para o backtest, para ela ser pré-registrada e não
ajustada depois de ver os resultados:

- T atua no logit do Blend: `logit(p) = logit(p_blend) / T + forma_a - forma_b`
  (T > 1 encolhe rumo a 50%);
- a forma latente de cada lutador é sorteada uma vez por simulação e persiste
  na temporada, com desvio `gamma * u_i`, onde `u_i` é a incerteza WHR
  normalizada do lutador no snapshot da origem;
- o softmax de matchmaking escolhe o desafiante **condicional** a haver
  disputa, com utilidade combinando posição no ranking oficial, força WHR,
  atividade recente e penalidade de revanche (coeficientes `beta_*`).

## 1. Estimando e espaço de estados

Para cada uma das 11 divisões do prognóstico e cada origem `Y` (31/12 do ano
`Y`), o estimando é a distribuição de probabilidade sobre **quem é o campeão
undisputed/linear da divisão em 31/12 de `Y+1`** (horizonte de 12 meses).

Espaço de estados por divisão-origem, congelado na origem:

- cada lutador do pool elegível na origem (campeão + Top 10 oficial elegível
  + nomes WHR ativos fora do Top 10, conforme a regra de elegibilidade da
  especificação);
- **VAGO**: não há campeão undisputed na data (cinturão vago, divisão sem
  campeão reconhecido);
- **OUTRO**: o campeão em 31/12 de `Y+1` é alguém fora do pool congelado
  (subiu/desceu de divisão, estreante, retorno, nome fora do Top 10/WHR).

Regras de desfecho:

- Campeão interino **não** é o estado final: se em 31/12 de `Y+1` só há
  interino e o undisputed está vago, o desfecho é VAGO; se o interino foi
  promovido a undisputed até a data, o desfecho é ele.
- Empate/NC em disputa mantém o campeão anterior (ou mantém VAGO).
- O desfecho é apurado pelo estado oficial em 31/12 de `Y+1`, não pela última
  luta do ano: promoção, destituição ou vacância anunciadas até a data contam
  mesmo sem luta.
- Divisão que ainda não existe na origem não entra (ex.: mosca feminino na
  origem 31/12/2016).

O estado OUTRO é obrigatório: sem ele, o log-loss explode (infinito) na
primeira zebra fora do pool, e a comparação entre modelos vira loteria de
quem zerou quem. Todo modelo e baseline deve dar massa mínima positiva a
VAGO e OUTRO (floor/smoothing pré-registrado).

## 2. Protocolo walk-forward 2016–2025

- **Origens pontuadas:** 31/12/2016 até 31/12/2024, prevendo 31/12/2017 até
  31/12/2025 — 9 origens, 98 casos divisão-origem (11 divisões × 9, menos o
  mosca feminino em 2016). A origem 31/12/2025 prevê 31/12/2026 e é
  **prospectiva**: entra no protocolo, mas ainda não tem desfecho pontuável.
- **Janela expansiva:** para pontuar a origem `Y`, parâmetros, baselines e
  qualquer seleção de grade só podem usar informação com data ≤ 31/12/`Y`
  (dados) e desfechos de origens < `Y` (seleção). Nada de escolher T olhando
  2017–2025 inteiro e depois "validar" nos mesmos anos.
- **Burn-in:** nas primeiras origens não há desfechos passados suficientes
  para selecionar grade; usa-se o ponto provisório v2.1 (T = 1,08 etc.) e os
  baselines com priors pré-registrados. A seleção pela grade (seção 6) só
  começa quando houver um mínimo pré-registrado de origens pontuadas
  (sugestão: a partir da origem 2020, com 3 origens anteriores), e o
  relatório separa o trecho burn-in do trecho com seleção.
- **Monte Carlo:** número de simulações, semente e gerador fixos por
  divisão-origem; mesmos números aleatórios comuns (common random numbers)
  entre pontos da grade, para a diferença entre parâmetros não ser ruído de
  simulação. Reportar o erro de Monte Carlo das probabilidades do campeão.
- **Relato:** métricas por origem, por divisão e pooled; diferença pareada
  contra cada baseline caso a caso. Com 98 casos e só 9 origens, intervalos
  de confiança serão largos — bootstrap por cluster de origem (ano), não por
  caso, porque divisões no mesmo ano compartilham regime (pandemia,
  calendário, política de matchmaking). Não prometer significância que o n
  não sustenta.

## 3. Congelamento de dados (o que falta)

Para cada origem, um snapshot imutável com manifest (data de corte, fontes,
hash dos arquivos). Sugestão de layout:
`data/snapshots/forecast/AAAA-12-31/{roster,rankings,whr,stats,scheduled,manifest}.json`.

Conteúdo mínimo por origem, **como era conhecido em 31/12/`Y`**:

| Bloco | Conteúdo | Armadilha |
|---|---|---|
| Campeão oficial | campeão undisputed (ou VAGO) por divisão na data | promoção/destituição anunciada depois não entra |
| Ranking oficial | Top 15 publicado mais recente com data ≤ origem | ranking atual reescreve o passado (nomes removidos, posições corrigidas) |
| Roster | status (ativo/suspenso/dispensado/aposentado) e divisão do roster na data | status atual sabe quem seria dispensado/aposentado depois |
| WHR | rating **e incerteza** recomputados só com lutas ≤ origem | WHR atual usa lutas futuras: vazamento direto |
| Stats/features | features do modelo Stats truncadas na origem | médias de carreira inteira vazam o futuro |
| Lutas marcadas | lutas anunciadas até a origem, com data do anúncio | card final sabe cancelamentos e substituições futuros |
| Sinais | lesão/suspensão/inatividade conhecidos na data, idade, última luta, última disputa da divisão | notícia posterior à origem não entra |

O que o repositório atual permite reconstruir sem vazamento: resultados de
lutas até a origem (de `data/fights_index.json`), idades, atividade e
intervalos de disputa. O que **não** permite: roster vintage, ranking oficial
vintage, WHR vintage (exige rodar o WHR truncado — viável, mas é trabalho
novo), lutas marcadas anunciadas e sinais de lesão da época. Enquanto esses
snapshots não existirem, o backtest completo não roda; rodam só as
estatísticas descritivas da seção 8 e os testes de métricas/baselines.

## 4. Métricas

Primária: **log-loss multiclasse** média sobre os casos,

```
LL = -(1/n) * sum_i log p_i(desfecho_i)
```

Secundária: **Brier multiclasse**,

```
Brier = (1/n) * sum_i sum_s (p_i(s) - y_i(s))^2      (intervalo [0, 2])
```

Ambas são regras de pontuação próprias (proper scoring rules): premiam
probabilidade honesta, não só acertar o favorito. Acurácia top-1 entra só
como descritivo. Implementações testáveis em
`scripts/forecast_backtest.py` (`log_loss_multiclass`, `brier_multiclass`,
`mean_scores`); p = 0 no desfecho devolve log-loss infinito de propósito —
sem clipping silencioso, o floor de VAGO/OUTRO é responsabilidade do modelo.

Agregação: pooled (98 casos) como número principal; macro por divisão e por
origem como diagnóstico. Calibração: curva de confiabilidade pooled só faz
sentido agrupando probabilidades comparáveis — por exemplo o subproblema
binário "campeão atual retém até 31/12" (98 observações) em poucos bins
largos, com a contagem de cada bin impressa. ECE com n = 98 é ruído com
nome bonito; se reportar, reportar com os bins.

## 5. Baselines

Nenhum modelo v2.1 "funciona" se não bater baseline bobo fora da amostra.
Dois baselines obrigatórios, ambos implementados e testáveis no script:

1. **Persistência** (`persistence_baseline`): campeão atual recebe a taxa de
   retenção histórica estimada só com o passado (fração de divisões cujo
   campeão em 31/12/`Y-1` seguia campeão em 31/12/`Y`, janela expansiva, com
   shrinkage por prior Beta pré-registrado nas primeiras origens); massa fixa
   pequena para VAGO; o restante uniforme entre os nomes do Top 5 oficial que
   não são o campeão; smoothing uniforme final garante massa para OUTRO.
2. **Protocolar estilo v1** (`rank_softmax_baseline`): softmax só sobre a
   posição no ranking oficial, com bônus do campeão e massas fixas para
   VAGO/OUTRO. É um **proxy reproduzível** a partir de snapshot, não a v1
   fiel — o código vintage da v1 por origem não está congelado, e fingir o
   contrário seria outro vazamento. Se um dia houver snapshot + código v1
   congelado, a v1 de verdade substitui o proxy.

Sanidade extra recomendada: uniforme sobre o pool + VAGO/OUTRO, para
detectar erro de implementação (se o modelo perde do uniforme, o bug é
nosso, não do UFC).

## 6. Grade de calibração

Grade pequena e pré-registrada — 98 casos não sustentam busca larga, e grade
larga com seleção no mesmo período é overfitting com planilha. Sugestão:
variação um-de-cada-vez em torno do ponto v2.1, mais poucas interações
declaradas antes (T × gamma é a óbvia), total da ordem de dezenas de
combinações, todas reportadas (não só a vencedora).

| Parâmetro | Papel | Grade sugerida |
|---|---|---|
| `T` | temperatura do logit do Blend | 1,00 · 1,04 · **1,08** · 1,12 · 1,20 |
| `gamma` | escala da forma latente (× incerteza WHR) | 0 · 0,5× · **1×** · 1,5× a escala base |
| `beta_rank` | peso da posição no ranking no softmax de matchmaking | 3 valores em torno do provisório |
| `beta_whr` | peso da força WHR no softmax | idem |
| `beta_rematch` | penalidade de revanche imediata | 0 · provisório · 2× |
| `beta_activity` | peso de atividade recente no softmax | 0 · provisório · 2× |
| cadência | Gamma por divisão com shrinkage ao pooled × Weibull | 2–3 variantes (seção 7) |
| vacância | hazard anual de episódio | 0,04 · 0,07 · 0,12 · 0,18 (seção 8) |

Regras: seleção só com origens anteriores à pontuada (seção 2); critério de
seleção = log-loss pooled das origens anteriores, com penalidade de
complexidade declarada se houver empate técnico (preferir o ponto mais perto
do provisório v2.1); resultados de 2022–2024 reportados à parte como trecho
mais recente, sem re-selecionar nada olhando para ele.

## 7. Cadência de disputas: o que os dados atuais dizem

`scripts/forecast_backtest.py` estima, dos últimos 10 anos de
`data/fights_index.json` (janela (2016-11-14, 2026-11-14], fim = última
disputa undisputed do arquivo), os intervalos entre disputas undisputed
consecutivas por divisão. Disputa undisputed = `title` ligado, `tt` sem
"Interim", divisão entre as 11 canônicas (363 disputas na história toda; 42
disputas de título excluídas: interinas, Open Weight/Superfight e o
peso-pena feminino descontinuado). Intervalo entra se a segunda disputa cai
na janela; o intervalo em curso no fim da janela é censurado à direita e não
entra (viés pequeno para baixo na média).

| Divisão | lutas | n_int | média | mediana | desvio | Gamma k | theta | Weibull k |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Pesados | 12 | 12 | 10,18 | 9,66 | 4,31 | 5,58 | 1,82 | 2,53 |
| Meio-pesados | 20 | 20 | 6,31 | 5,86 | 3,73 | 2,86 | 2,21 | 1,74 |
| Médios | 15 | 15 | 7,67 | 6,21 | 4,81 | 2,54 | 3,02 | 1,63 |
| Meio-médios | 16 | 16 | 7,32 | 7,01 | 2,64 | 7,68 | 0,95 | 3,02 |
| Leves | 13 | 13 | 8,85 | 7,59 | 3,65 | 5,88 | 1,51 | 2,60 |
| Penas | 15 | 15 | 8,69 | 7,59 | 3,97 | 4,79 | 1,82 | 2,32 |
| Galos | 18 | 18 | 6,92 | 6,55 | 3,22 | 4,62 | 1,50 | 2,28 |
| Moscas | 19 | 19 | 6,57 | 5,52 | 3,60 | 3,33 | 1,98 | 1,90 |
| Galo feminino | 12 | 12 | 10,35 | 8,18 | 5,44 | 3,62 | 2,86 | 1,99 |
| Mosca feminino | 15 | 14 | 7,58 | 7,13 | 2,87 | 6,99 | 1,08 | 2,87 |
| Palha feminino | 15 | 15 | 7,80 | 6,44 | 2,85 | 7,48 | 1,04 | 2,98 |
| **Pooled (11 div.)** | **170** | **169** | **7,83** | **6,90** | **3,86** | **4,12** | **1,90** | **2,14** |

Tempos em meses. Gamma por método dos momentos: `k = (média/desvio)^2`,
`theta = desvio²/média`, desvio amostral. Weibull idem via coeficiente de
variação. Leitura:

- Intervalo típico pooled ≈ 7,8 meses (≈1,5 disputa/divisão-ano), mas a
  dispersão entre divisões é real: meio-pesados/moscas disputam a cada
  ~6,5 meses; pesados e galo feminino, a cada ~10 meses. Cadência única para
  as 11 divisões achata isso; cadência por divisão sem shrinkage persegue
  ruído (n de 12–20 intervalos). Meio-termo: parâmetros por divisão
  encolhidos ao pooled, com peso crescendo com n.
- Shape Gamma pooled k ≈ 4,1 (Weibull k ≈ 2,1): bem longe de Poisson/exponencial
  (k = 1). Há relógio: quanto mais tempo desde a última disputa, maior a
  chance da próxima. Na simulação, o tempo até a próxima disputa deve ser
  sorteado **condicional ao tempo já decorrido desde a última disputa na
  origem** (vida residual da Gamma/Weibull), não como intervalo cheio a
  partir da origem — ignorar o decorrido atrasa a primeira disputa do ano
  simulado. Luta de título já marcada no snapshot substitui o sorteio.
- Estes intervalos são realizados, não "planejados": incluem adiamentos,
  lesões e disputas por cinturão vago, e excluem interinas (que às vezes
  substituem a undisputed por um ciclo). É a cadência do estimando, que é o
  que interessa, mas não é um processo limpo de agendamento.

## 8. Vacância: proxy, incidência × prevalência, e o atrito com 4–5%/ano

Proxy implementado no script: percorrendo toda a história por divisão, um
**episódio proxy** é uma disputa undisputed na janela em que o campeão
anterior identificado (vencedor da última disputa undisputed decidida) não
está entre os participantes. A estreia da divisão nunca conta. Empate/NC sem
o campeão anterior mantém o cinturão vago e não reconta o episódio na disputa
seguinte. Denominador: disputas da janela com campeão anterior identificado.
Exposição: divisão-anos na janela (mosca feminino só entra a partir da
primeira disputa, dez/2017).

Resultado na janela de 10 anos: **20 episódios em 167 disputas (12,0%)**,
exposição de **108,9 divisão-anos**, ou seja **≈ 0,184 episódio por
divisão-ano** (IC95 aproximado 0,10–0,26, normal sobre a contagem).
Por divisão: meio-pesados 5; leves 3; pesados, penas, galos e mosca feminino
2 cada; médios, moscas, galo feminino e palha feminino 1 cada; meio-médios 0.

Três leituras obrigatórias:

1. **Incidência ≠ prevalência.** 0,184/divisão-ano é a taxa de episódios de
   transição sem o campeão anterior. A probabilidade de o cinturão estar
   VAGO em 31/12 é outra quantidade: incidência × tempo médio até a disputa
   pelo cinturão vago ser realizada. Se o vago dura ~2–3 meses, a prevalência
   fica em ~3–5% mesmo com incidência de 18%/ano. O parâmetro provisório de
   4–5%/ano da v2.1 só é compatível com o histórico se ele representar algo
   próximo da prevalência — ou um hazard residual depois de outros mecanismos
   já capturarem parte das transições. Se ele for o hazard anual de episódio
   na simulação, está subestimando as transições por vacância/subida/
   aposentadoria por um fator de ~4, e o campeão atual fica retido demais
   nas simulações. A grade da seção 6 inclui 0,12 e 0,18 por isso.
2. **O proxy tem viés conhecido, nos dois sentidos.** Promoção de campeão
   interino só aparece na primeira defesa do promovido (ex.: médios em
   out/2019, com o campeão anterior rastreado ainda sendo Georges St-Pierre;
   pesados em out/2025, Tom Aspinall × Ciryl Gane com Jon Jones como anterior
   rastreado): o episódio é real, a data atribuída atrasa. Luta de campeão que
   virou non-title por falta de peso não atualiza o estado rastreado.
   Vacância preenchida sem disputa undisputed registrada pode escapar
   (subcontagem). E o proxy mistura motivos: subida de divisão, aposentadoria,
   destituição, lesão longa — para a simulação pode importar separar "saiu e
   vira OUTRO em outra divisão" de "saiu do esporte", coisa que este proxy
   não faz.
3. **n pequeno.** 20 episódios em 10 anos: a taxa por divisão individual é
   quase ruído (0 a 5 eventos). Hazard pooled com ajustes por sinal
   (inatividade, idade, lesão conhecida na origem) é defensável; hazard livre
   por divisão, não.

## 9. Vazamentos a evitar (checklist)

- WHR/Stats atuais usados numa origem passada (usam lutas futuras).
- Ranking oficial atual no lugar do vintage da origem.
- Roster/status atual: dispensa, aposentadoria e troca de divisão futuras
  não podem filtrar o pool da origem.
- Lutas marcadas: só as anunciadas até a origem; cancelamento/substituição
  futuros são desfecho, não input.
- Lesão/suspensão noticiada depois da origem.
- Campeão "oficial" corrigido retroativamente (promoção anunciada depois).
- Elegibilidade do pool decidida pela divisão futura do lutador.
- Seleção de grade, baselines ou floors olhando desfechos ≥ origem pontuada.
- Ajustar a definição do estimando/desfecho depois de ver onde o modelo erra
  (ex.: reclassificar interino promovido caso a caso).
- Semente/simulações escolhidas pelo resultado; reportar só a melhor divisão
  ou o melhor ano.

## 10. Limitações e próximos passos

Limitações estruturais, mesmo com snapshots perfeitos: 98 casos é pouco para
distinguir parâmetros vizinhos (T = 1,08 × 1,12 provavelmente é indistinguível
neste n); o regime muda (divisões novas, matchmaking, calendário); campeão
que muda de divisão conecta casos entre divisões; e o desfecho depende de
decisões do UFC que nenhum modelo de força captura.

Próximos passos, em ordem de destravamento:

1. Reconstruir snapshots vintage 31/12/2016–2025 (ranking oficial arquivado,
   roster, lutas anunciadas) com manifest e hash — é o gargalo real.
2. Rodar o WHR truncado por origem (rating + incerteza) e congelar junto.
3. Implementar o harness walk-forward consumindo snapshots, reusando
   métricas/baselines de `scripts/forecast_backtest.py`.
4. Pré-registrar a grade (seção 6) antes da primeira pontuação; rodar
   burn-in com o ponto provisório v2.1.
5. Decidir a semântica do parâmetro de vacância (hazard de episódio ×
   prevalência) à luz da seção 8 antes de calibrar qualquer coisa.

## Apêndice: o script

```
python3 scripts/forecast_backtest.py              # relatório curto (10 anos)
python3 scripts/forecast_backtest.py --years 5    # outra janela
python3 scripts/forecast_backtest.py --json       # relatório estruturado
python3 scripts/forecast_backtest.py --self-test  # asserts de métricas/baselines
```

Somente biblioteca padrão; lê `data/fights_index.json` (caminho trocável com
`--data`, fim da janela com `--end`). Ele estima cadência e o proxy de
vacância e expõe `log_loss_multiclass`, `brier_multiclass`, `mean_scores`,
`persistence_baseline` e `rank_softmax_baseline` para o harness futuro.
**Ele não calibra o modelo v2.1** — sem snapshots históricos congelados,
não há calibração honesta para fazer.


## Ajustes v2.2 pós-auditoria dos PNGs (21/12/2026)

A v2.2 mantém o protocolo acima, mas altera o ponto provisório antes do
backtest: vacância anual
`min(0,40; 0,045 + 0,035*Δidade + 0,08[lesão] + bônus_inatividade)`,
com bônus de inatividade +0,03/+0,07/+0,13 acima de 9/12/18 meses;
gatilho de vacância/unificação forçada ao cruzar 14 meses sem defender
na temporada simulada, sem o ex-campeão disputar o cinturão recém-vago;
softmax de matchmaking com escores multiplicados por 1,25 e
`epsilon ~ N(0, 0,25²)`; penalidade de inatividade do #1 oficial com
piso `ln(0,85)` (no máximo -15% no peso); exibição com Top 3 sempre
preenchido pelos três maiores percentuais >=2%, `Outros` do 4º em
diante e headers sociais de no máximo 20 caracteres. Esses ajustes são
calibração editorial pós-auditoria, não resultado do walk-forward; a
grade do backtest deve incluí-los como ponto a testar, não como verdade.

### Seção 3 da v2.2 — fechamento (21/12/2026)

Itens completados sobre os ajustes acima, ainda como ponto provisório
pré-backtest (não calibração):

- **Ex-campeão fora da vaga na temporada.** Quem vaga — vacância
  aleatória ou gatilho forçado de 14 meses — entra num conjunto de
  excluídos da temporada e não disputa cinturão vago de novo nela:
  vale para a disputa vaga sorteada por softmax, para a anunciada sem
  data (oponente sorteado fora do conjunto; se o anunciado é quem
  vagou, a anunciada morre e agenda-se a vaga) e para luta marcada
  undisputed com o cinturão vago (não coroa se um dos lados está
  excluído). Desafiar o novo campeão em defesa continua permitido —
  defesa não é disputa de vaga.
- **Vacância reaplicável a novos campeões.** A taxa anual
  `min(0,40; 0,045 + 0,035*Δidade + 0,08[lesão] + bônus_inatividade)`
  vira hazard mensal `lambda = -ln(1-a)/12`, com `a` recalculado
  quando a inatividade do detentor cruza 9/12/18 meses durante a
  posse. Cada posse — campeão inicial, novo campeão coroado ou defesa
  mantida — sorteia seu próprio tempo de vacância com Δidade, sinal de
  lesão e inatividade do detentor atual (inatividade zera ao lutar e
  volta a contar se ele não defender; idade/lesão são os da base, sem
  lesão nova simulada). Anti-loop: sorteio invalidado por `tenureId`
  quando a posse muda, teto de 3 vacâncias por temporada para novos sorteios
  (`maxVacanciesPerSeason`; o gatilho forçado de 14m continua valendo), guarda de 40 eventos por simulação e
  disputa vaga sempre no futuro (Gamma). O teto de 0,40 é da taxa
  anual; a probabilidade do episódio no horizonte pode passar dele se
  o horizonte passar de um ano ou o hazard subir com a inatividade.
- **Shrinkage da cadência Gamma divisão→pooled.** Prior pooled com
  média 7,83 meses e shape `k=4,12` (constantes em
  `FORECAST_PARAMS`, a recalibrar no walk-forward). Peso da divisão
  `w = n/(n+8)`, `n` = intervalos undisputed da divisão em 10 anos e
  8 = intervalos pseudo-observações do prior. Média encolhida linear:
  `w*média_div + (1-w)*7,83`. Shape em escala log:
  `exp(w*ln k_div + (1-w)*ln 4,12)`, com `k_div` por método dos
  momentos. Sai o teto antigo `shape<=5` (várias divisões batiam
  nele; na base de 21/12/2026, shapes encolhidos vão de ~3,0 a ~7,1);
  restam guardas numéricas largas (média em [4,14], shape em
  [1,3,12], shape bruto em [0,8,15]). Divisão sem intervalos usa o
  pooled puro; não há mais fallback global que apague a divisão.
- **Forma latente com `formSd` efetivo.** `eta_i ~ N(0, formSd_i^2)`,
  `formSd_i = clamp(gamma*whr_sd_i, 0,18, 0,45)`, `gamma=1/800`, e
  `logit(p) = logit(pBlend)/1,08 + etaA - etaB`. Antes o sorteio usava
  `whr_sd` cru com `gamma` aplicado depois, sem o clamp; agora eta já
  nasce em escala de logit e `gamma` só define o desvio (sem
  multiplicação duplicada).
- **Expiração do bônus de eliminatória (+1,75).** Disputar cinturão —
  defesa, vaga, anunciada ou marcada undisputed, coroando ou não — ou
  perder qualquer luta na temporada expira o bônus dos envolvidos.
  Ganhar eliminatória (ou luta de caminho equivalente não-undisputed)
  é o único jeito de (re)obtê-lo.
- **WHR do pool é o efetivo.** Extras e `zWHR` usam
  `analytics.whr_eff` (que na geração é `whr - phys_pen`; conferido
  campo a campo em `data/analytics.json`: `whr`, `whr_eff`, `whr_sd`
  e `phys_pen` presentes para todos os lutadores). Fallback, nessa
  ordem: WHR JS convergido `getE('ALL').RM.cur - physDecay(id).pen`;
  depois `analytics.whr - phys_pen`, que reconstrói o efetivo.
  `analytics.whr` bruto, sem desconto físico, nunca entra — sem
  desconto disponível o WHR é `null` (extra fora do pool, `zWHR=0`).
  A fonte usada fica em `whrSource` de cada candidato do pool.
- **Semente determinística completa.** Hash de base/ano/divisão/pool
  mais hash estável (chaves ordenadas) de upcoming e overrides mais a
  data de referência (dia de `now`). As representações em memória são
  `S.up` (events de `upcoming.json`) e `S.ov` (overrides já com
  merges/div/exclude do boot) — equivalentes carregados dos arquivos.
  A chave de cache do prognóstico usa os mesmos componentes, para não
  devolver resultado velho se upcoming/overrides/dia mudarem na sessão.

Riscos/pendências honestas: constantes pooled (7,83/4,12), peso do
prior (8), teto anti-loop (3) e a semântica de hazard por posse são
escolhas provisórias pré-registradas aqui para a grade do backtest,
não estimativas calibradas; sinal de lesão do novo campeão é o da
base e pode estar vencido quando ele é coroado; e a exclusão do
ex-campeão vale para disputa de vaga na temporada inteira, leitura
mais estrita que só a vaga imediata.
