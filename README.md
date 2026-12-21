# ufc-sumula

Súmula UFC — Códice de Combate: app estático (PWA) com eventos, lutadores,
rankings, simulador, Lutador Ideal, Lab estatístico, Raio-X, Estúdio e Jogos.

## O que o app entrega

- **Eventos & Central**: todos os eventos do UFC (801 eventos, 9.048 lutas e
  2.802 lutadores na base atualizada em 2026-12-20; a tela Sobre/Metodologia
  lê as contagens da base carregada, então ela é a fonte viva), com card
  completo, palpites, probabilidades dos modelos e probabilidade ao vivo.
- **Lutadores & Rankings**: fichas dos lutadores, rankings WHR por
  divisão, Roster UFC, Radar & Prospectos e Academias.
- **Laboratório**: Simulador (Monte Carlo com 10.000 simulações, com o Raio-X
  como aba), Lutador Ideal (esqueleto anatômico com 7 zonas), Cards
  Científicos, Cruzador, Máquina do Tempo, Auditoria de Juízes e Árbitros,
  Lab Estatístico e Sobre / Metodologia.
- **Jogos**: DNA Secreto, Seja o Juiz, Matchmaker e Card dos Sonhos.
- **Compartilhar**: cartões PNG (Sherdog) e exportação universal (PNG, CSV,
  copiar) em todas as telas.

## Modelos e validação

- **WHR** (Whole-History Rating), **Elo**, **OPA™** e **DLI** alimentam os
  rankings, o simulador e as probabilidades. As probabilidades públicas,
  o Lab, o Simulador e o Forecast usam uma **configuração canônica fixa**
  (`CANONICAL_PARAMS` em `js/state.js`: volatilidade WHR 80, peso do método
  1, bônus de cinturão 0,25), imune a slider e `localStorage`. Os controles
  da tela Rankings são exploração só daquela tela, em cache separado.
- O WHR exibido é **reajustado no cliente** a partir da base carregada
  (mesmo modelo do `analytics.py`: dominância KO/SUB 1, dividida 0,7,
  majoritária 0,8, demais desfechos 0,9 — inclusive DQ —, tempo em fração
  de ano, parada com maior passo < 0,002 em até 40 iterações). O reajuste
  a cada 6 meses é só o cadenciamento dos snapshots dentro do backtest do
  Lab; o snapshot do pipeline (`analytics.json`) pode ficar atrás do
  reajuste no cliente.
- **DLI** é letalidade de knockdown por golpe significativo **indexada à
  média da liga (= 100)**, com encolhimento bayesiano de **1.500
  pseudo-golpes** na taxa da liga; os mesmos pseudo-golpes encolhem o
  `kas` (knockdowns sofridos por 100 golpes absorvidos, base do queixo).
  Pseudo-golpes são do DLI/kas, não do Elo. O decaimento fisiológico
  (idade/inatividade) é uma curva **provisória**, ainda sem calibração
  fora da amostra.
- Validação do Elo pré-luta sequencial em 8.353 lutas: acurácia 56,59%,
  Brier 0,2436, log-loss 0,6803 (`data/validation.json`). Mercado (6.765
  lutas com odds): acurácia 66,42%, Brier 0,2102, log-loss 0,6077; o
  **combinado de mercado** (0,65 × mercado + 0,35 × Elo pré-luta — não é o
  Blend 50/50 WHR+Estatísticas do app) chega a 66,31% (Brier 0,2156,
  log-loss 0,6215) em `data/market.json`.
- Backtest walk-forward do Lab da probabilidade **montada como exibida**
  (decaimento fisiológico, massa, incerteza do WHR e pré-seleção do modelo
  incluídos; só lutadores estabelecidos): 560 lutas após o corte, com
  Stats log-loss 0,6389, Blend 50/50 0,6404 e ponderado pré-definido
  60/40 0,6384; a escolha exibida (Blend) foi pré-selecionada no período
  interno anterior, não no período avaliado. Não há autoajuste: otimizar
  no mesmo holdout do reporte era seleção no próprio teste. Números vivos
  e limites na aba Sobre / Metodologia (`#/lab/sobre`) e no Lab.

## Como rodar localmente

```bash
python -m http.server 8000
# abrir http://localhost:8000
```

O app usa **ES Modules nativos** (`type="module"`, sem build e sem frameworks)
e **não abre direto pelo arquivo (`file://`)** — o navegador bloqueia os
módulos. Use sempre um servidor local ou o GitHub Pages. Se a tela ficar
no "Módulo não carregou", é isso.

## Arquitetura (ES Modules)

Zero frameworks, zero build step. Direção única de dependências
(`state → data → models → ui/export → views → router → main`), sem ciclos:

- `index.html` — shell enxuto (marca `#m`, handler global de erro, módulo principal).
- `css/style.css` — temas Obsidiana e Pergaminho, responsivo.
- `js/state.js` — estado global `S`, `CANONICAL_PARAMS` congelado, utilidades e preferências exploratórias de Rankings (`localStorage`).
- `js/data.js` — carregamento: `fights_index.json`, chunks por ano sob demanda.
- `js/models.js` — WHR/Elo/OPA/DLI, montagem canônica de probabilidades (`combineProbs`), backtest walk-forward do Lab, Monte Carlo e agregações. `getE()`/`lab()`/`probs()` sem parâmetro são sempre canônicos; só Rankings passa a cópia exploratória.
- `js/ui.js` — sheets, busca global, componentes compartilhados entre telas,
  banner de atualização do Service Worker.
- `js/export.js` — exportação universal (`window.XEXP`): PNG, CSV, copiar.
- `js/views/` — uma tela por módulo (`home`, `events`, `fighters`, `rankings`,
  `sim`, `ideal`, `lab`, `xray`, `studio`, `games`).
- `js/router.js` — navegação em 4 pilares + `LEGACY_ROUTES` (ver abaixo).
- `js/legacy-bridge.js` — ponte para os scripts clássicos `extras.js` e
  `sherdog.js` (não reescritos; carregados nessa ordem, depois do boot).
- `js/main.js` — boot: carrega os legados, roda `init()` e a primeira rota.

As chaves de `localStorage` são preservadas entre versões: `sumulaP4`,
`sumulaP3`, `sumulaMe`, `sumulaLang`, `sumulaTheme`, `sumulaDna`,
`sumulaJuiz`.

## Dados (carregamento progressivo)

O boot baixa ~8,9 MB em vez de ~27 MB:

- `data/fights_index.json` (3,8 MB) — lutas enxutas, carregado no boot.
- `data/fights_chunks/<ano>.json` — detalhe round a round, carregado sob
  demanda, só o ano da luta ou do lutador aberto.
- `data/model_features.json` — pré-agregados por luta para o Lab e o
  simulador (nada de varrer todas as lutas no navegador).
- `data/lab_aggregates.json` — árbitros, ápices, altitude e pool de juízes.
- `data/web_manifest.json` — contagens e hashes dos arquivos gerados.
- Sem o índice, o app faz fallback para `data/fights.json` completo
  (timeout de 45 s) e para os cálculos antigos.

Os arquivos particionados são gerados por `build_web_data.py` a partir de
`data/fights.json` e validados por `tests/check_data.py`.

## PWA

- `sw.js` (cache versionado no próprio arquivo) pré-cacheia o shell: `index.html`,
  `css/style.css`, todos os módulos `js/` (inclusive `js/views/*`),
  `extras.js`, `sherdog.js`, `manifest.webmanifest` e os ícones.
  Dados em `/data/` são *network-first* (chegam frescos quando há rede,
  com fallback de cache offline).
- **Versionamento do shell:** a versão do cache vive no próprio `sw.js`.
  Todo deploy de código sobe o `CACHE` para a versão seguinte. Não há placeholder
  substituído pelo `build_web_data.py` — o pipeline diário só commita
  `data/`, e o manifesto de dados muda todo dia, o que rebaixaria o shell
  sem necessidade.
- **Banner de atualização:** quando há uma versão nova, o worker fica em
  `waiting` e o app mostra o banner discreto
  "Nova versão disponível — Recarregar". **Só recarrega quando o usuário
  toca no banner** (envia `SKIP_WAITING` ao worker; o reload acontece no
  `controllerchange`). Nunca há reload automático. O banner usa as cores
  do tema ativo e, no celular, fica acima da barra inferior de pilares.

## Navegação em 4 pilares (Fase 3)

Menu principal com 4 pilares; cada pilar tem sua sub-navegação (chips sob o
topo). No celular, os pilares ficam na barra inferior fixa; no desktop, no
topo. O Raio-X vive dentro do Simulador como aba, e o Laboratório tem a aba
Sobre / Metodologia (WHR, OPA™, DLI e os números reais de validação).

| Pilar | Itens |
|---|---|
| **Central** | Início (`#/central`), Eventos (`#/central/eventos`), Previsões (`#/central/previsoes`), Probabilidade ao vivo (`#/central/ao-vivo`), Compartilhar (`#/central/sherdog`) |
| **Lutadores** | Fichas (`#/lutadores`), Rankings (`#/lutadores/rankings`), Roster UFC (`#/lutadores/roster`), Radar & Prospectos (`#/lutadores/radar`), Academias (`#/lutadores/academias`) |
| **Laboratório** | Simulador (`#/lab/sim`, com aba Raio-X em `#/lab/sim/<a>/<b>/xray`), Lutador Ideal (`#/lab/ideal`), Cards Científicos (`#/lab/cards`), Cruzador (`#/lab/cruzador`), Máquina do Tempo (`#/lab/tempo`), Juízes e árbitros (`#/lab/juizes`), Lab Estatístico (`#/lab`), Sobre / Metodologia (`#/lab/sobre`) |
| **Jogos** | DNA Secreto (`#/jogos/dna`), Seja o Juiz (`#/jogos/juiz`), Matchmaker (`#/jogos/matchmaker`), Card dos Sonhos (`#/jogos/sonhos`) |

Detalhes de evento e de lutador continuam em `#/event/<id>` e `#/fighter/<id>`.

### Rotas antigas (`LEGACY_ROUTES`, em `js/router.js`)

Todas as rotas antigas continuam funcionando e são reescritas de forma
transparente para a canônica (sem entrada extra no histórico):

| Antiga | Canônica |
|---|---|
| `#/home` | `#/central` |
| `#/events` | `#/central/eventos` |
| `#/ranking` | `#/lutadores/rankings` |
| `#/fighters` | `#/lutadores` |
| `#/sim/<a>/<b>` | `#/lab/sim/<a>/<b>` |
| `#/ideal` | `#/lab/ideal` |
| `#/xray/<a>/<b>` | `#/lab/sim/<a>/<b>/xray` |
| `#/studio[/<id>]` | `#/lab/cards[/<id>]` |
| `#/extras` | `#/jogos` |
| `#/sherdog[/f/<id>]` | `#/central/sherdog[/f/<id>]` |

## Pipeline de dados

Diário (GitHub Actions, 09:00 UTC, `.github/workflows/atualizar.yml`):
`scraper.py` (busca o que é novo no ufcstats.com) → `analytics.py`
(WHR/Elo/OPA/DLI) → `build_web_data.py` (índice, chunks, pré-agregados) →
`enrich_external.py` (odds, ranking oficial, perfis) → `extras.py` →
`tests/check_data.py` → commit de `data/` pelo bot `ufc-bot`.

O passo do `build_web_data.py` tem a guarda
`if: hashFiles('build_web_data.py') != ''`, para o workflow não falhar
antes do script existir na `main`.
