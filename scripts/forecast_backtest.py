#!/usr/bin/env python3
"""Estrutura viável de backtest do Prognóstico de Campeões (Especificação v2.1).

O que este script FAZ, usando apenas ``data/fights_index.json`` atual:

1. Estima, de forma descritiva, a cadência histórica de disputas *undisputed*
   por divisão nos últimos N anos (intervalos entre disputas consecutivas):
   média, mediana, desvio-padrão, shape/escala Gamma pelo método dos momentos
   e shape Weibull também pelo método dos momentos (via coeficiente de
   variação).
2. Estima um *proxy* documentado de vacância: disputa undisputed em que o
   campeão anterior identificado não está entre os participantes (excluída a
   estreia da divisão). Ver ``vacancy_proxy`` para a máquina de estados e
   ``docs/forecast-v2.1-backtest.md`` para os vieses conhecidos.
3. Expõe funções testáveis de log-loss e Brier multiclasse e dois baselines
   (persistência e proxy protocolar por ranking), para uso no protocolo
   walk-forward descrito no documento acima.

O que este script NÃO faz: calibrar o modelo v2.1. Snapshots históricos
congelados de roster, ranking oficial, WHR e Stats em 31/12 de cada ano não
existem no repositório atual; sem eles não há backtest honesto do prognóstico
completo, só estas estatísticas descritivas de cadência/vacância e a
infraestrutura de métricas/baselines.

Uso:
    python3 scripts/forecast_backtest.py [--years 10] [--end AAAA-MM-DD]
                                         [--data CAMINHO] [--json]
    python3 scripts/forecast_backtest.py --self-test

Somente biblioteca padrão.
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

# As 11 divisões do prognóstico. Women's Featherweight (descontinuada) e
# Open Weight ficam fora; disputas interinas também (o estimando é o campeão
# undisputed/linear, com estado Vago).
CANONICAL_DIVISIONS = [
    "Heavyweight",
    "Light Heavyweight",
    "Middleweight",
    "Welterweight",
    "Lightweight",
    "Featherweight",
    "Bantamweight",
    "Flyweight",
    "Women's Bantamweight",
    "Women's Flyweight",
    "Women's Strawweight",
]

DIVISION_PT = {
    "Heavyweight": "Pesados",
    "Light Heavyweight": "Meio-pesados",
    "Middleweight": "Médios",
    "Welterweight": "Meio-médios",
    "Lightweight": "Leves",
    "Featherweight": "Penas",
    "Bantamweight": "Galos",
    "Flyweight": "Moscas",
    "Women's Bantamweight": "Galo feminino",
    "Women's Flyweight": "Mosca feminino",
    "Women's Strawweight": "Palha feminino",
}

DAYS_PER_MONTH = 365.25 / 12.0
VACANT = "VAGO"
OTHER = "OUTRO"


# ---------------------------------------------------------------------------
# Carga e filtro de disputas undisputed
# ---------------------------------------------------------------------------

def load_fights(path: Path) -> list[dict]:
    with path.open(encoding="utf-8") as fh:
        payload = json.load(fh)
    fights = payload["fights"] if isinstance(payload, dict) else payload
    return fights


def is_undisputed_title_bout(fight: dict) -> bool:
    """Disputa de cinturão undisputed numa das 11 divisões canônicas.

    Critério transparente sobre os campos atuais do índice: ``title`` ligado,
    ``tt`` sem "Interim" e divisão canônica. Isto inclui disputas por
    cinturão vago e exclui interinas, Superfight/Open Weight e o peso-pena
    feminino descontinuado. Luta de campeão que virou non-title por falta de
    peso não aparece como ``title`` e, portanto, não entra (limitação
    conhecida do proxy de vacância).
    """
    return bool(
        fight.get("title")
        and "Interim" not in (fight.get("tt") or "")
        and fight.get("div") in CANONICAL_DIVISIONS
    )


def undisputed_bouts(fights: list[dict]) -> list[dict]:
    bouts = [f for f in fights if is_undisputed_title_bout(f)]
    return sorted(bouts, key=lambda f: (f["date"], f.get("ord", 0)))


def _parse_date(value: str) -> date:
    return date.fromisoformat(value)


def _years_before(end: date, years: int) -> date:
    try:
        return end.replace(year=end.year - years)
    except ValueError:  # 29/02 -> 28/02
        return end.replace(year=end.year - years, day=28)


# ---------------------------------------------------------------------------
# Cadência: intervalos entre disputas undisputed consecutivas
# ---------------------------------------------------------------------------

def _weibull_shape_mom(cv: float) -> float:
    """Shape Weibull k tal que CV(k) = cv, por bisseção.

    CV^2 = Gamma(1 + 2/k) / Gamma(1 + 1/k)^2 - 1, decrescente em k.
    """
    if cv <= 0:
        return math.inf
    target = cv * cv

    def cv2(k: float) -> float:
        return math.gamma(1.0 + 2.0 / k) / math.gamma(1.0 + 1.0 / k) ** 2 - 1.0

    lo, hi = 0.05, 200.0
    for _ in range(200):
        mid = (lo + hi) / 2.0
        if cv2(mid) > target:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2.0


def cadence_stats(intervals_days: list[int]) -> dict:
    """Resumo de intervalos (dias) com Gamma/Weibull por método dos momentos.

    Gamma: k = (média/desvio)^2, theta = desvio^2/média (meses).
    Desvio amostral (ddof=1). Com n < 2, devolve só o que é estimável.
    """
    months = [d / DAYS_PER_MONTH for d in intervals_days]
    out: dict = {"n_intervals": len(months)}
    if not months:
        return out
    mean = statistics.mean(months)
    out["mean_months"] = mean
    out["median_months"] = statistics.median(months)
    out["min_months"] = min(months)
    out["max_months"] = max(months)
    if len(months) >= 2:
        sd = statistics.stdev(months)
        out["sd_months"] = sd
        out["cv"] = sd / mean if mean > 0 else math.nan
        if sd > 0:
            out["gamma_shape_k"] = (mean / sd) ** 2
            out["gamma_scale_theta_months"] = sd * sd / mean
            out["weibull_shape_k"] = _weibull_shape_mom(sd / mean)
    return out


def cadence_by_division(bouts: list[dict], start: date, end: date) -> dict:
    """Cadência por divisão na janela (start, end].

    Um intervalo entra se a *segunda* disputa cai na janela (a primeira pode
    ser anterior). O intervalo em curso no fim da janela é censurado à
    direita e não entra — viés pequeno para baixo na média, documentado.
    """
    by_div: dict[str, list[dict]] = defaultdict(list)
    for bout in bouts:
        by_div[bout["div"]].append(bout)

    result: dict[str, dict] = {}
    pooled_intervals: list[int] = []
    for div in CANONICAL_DIVISIONS:
        xs = by_div.get(div, [])
        intervals = []
        for prev, cur in zip(xs, xs[1:]):
            cur_date = _parse_date(cur["date"])
            if start < cur_date <= end:
                intervals.append((cur_date - _parse_date(prev["date"])).days)
        pooled_intervals.extend(intervals)
        stats = cadence_stats(intervals)
        stats["bouts_in_window"] = sum(
            1 for x in xs if start < _parse_date(x["date"]) <= end
        )
        stats["first_bout"] = xs[0]["date"] if xs else None
        result[div] = stats
    result["_pooled"] = cadence_stats(pooled_intervals)
    result["_pooled"]["bouts_in_window"] = sum(
        result[d]["bouts_in_window"] for d in CANONICAL_DIVISIONS
    )
    return result


# ---------------------------------------------------------------------------
# Proxy de vacância
# ---------------------------------------------------------------------------

def vacancy_proxy(bouts: list[dict], start: date, end: date) -> dict:
    """Proxy de episódios de vacância a partir das disputas undisputed.

    Máquina de estados por divisão, percorrendo TODA a história (para saber
    quem era o campeão ao abrir a janela), contando só a janela (start, end]:

    - ``prev_champion`` = vencedor da última disputa undisputed decidida.
      Empate/NC com o campeão no octógono mantém o campeão.
    - Evento proxy: disputa na janela em que há campeão anterior identificado
      e ele NÃO está entre os participantes. A estreia da divisão (sem
      campeão anterior) nunca conta.
    - Se essa disputa termina em empate/NC, o cinturão segue vago:
      ``prev_champion`` vira None e a disputa seguinte não reconta o mesmo
      episódio (nem entra no denominador, pois não há campeão anterior).
    - Denominador: disputas na janela com campeão anterior identificado.
    - Exposição: divisão-anos na janela, de max(start, primeira disputa
      undisputed da divisão) até ``end``. Taxa = eventos / divisão-anos.

    Vieses conhecidos (detalhe no documento): promoção de campeão interino
    aparece como evento na primeira defesa do promovido (o episódio de
    vacância é real, mas a data atribuída atrasa); luta de campeão que virou
    non-title por falta de peso não atualiza o estado; vacância preenchida
    sem disputa undisputed registrada pode escapar. É um proxy de incidência
    de episódios, NÃO a probabilidade de o cinturão estar vago em 31/12
    (prevalência), que também depende do tempo até a disputa pelo cinturão
    vago.
    """
    by_div: dict[str, list[dict]] = defaultdict(list)
    for bout in bouts:
        by_div[bout["div"]].append(bout)

    per_division: dict[str, dict] = {}
    events: list[dict] = []
    total_denominator = 0
    total_exposure_years = 0.0

    for div in CANONICAL_DIVISIONS:
        xs = by_div.get(div, [])
        prev_champion: dict | None = None
        denominator = 0
        div_events = 0
        for bout in xs:
            bout_date = _parse_date(bout["date"])
            in_window = start < bout_date <= end
            participants = {bout["a"]["id"], bout["b"]["id"]}
            champion_absent = (
                prev_champion is not None
                and prev_champion["id"] not in participants
            )
            if in_window and prev_champion is not None:
                denominator += 1
                if champion_absent:
                    div_events += 1
                    events.append(
                        {
                            "date": bout["date"],
                            "division": div,
                            "previous_champion": prev_champion["name"],
                            "participants": [bout["a"]["name"], bout["b"]["name"]],
                            "result": bout.get("res"),
                        }
                    )
            if bout.get("res") in ("a", "b"):
                prev_champion = bout[bout["res"]]
            elif champion_absent:
                # Disputa sem o campeão anterior terminou sem vencedor:
                # cinturão continua vago; não recontar o episódio.
                prev_champion = None
            # Empate/NC com o campeão presente: campeão retém (sem mudança).

        if xs:
            exposure_start = max(start, _parse_date(xs[0]["date"]))
            exposure_years = max(0.0, (end - exposure_start).days / 365.25)
        else:
            exposure_years = 0.0
        per_division[div] = {
            "events": div_events,
            "denominator_bouts": denominator,
            "exposure_division_years": exposure_years,
        }
        total_denominator += denominator
        total_exposure_years += exposure_years

    n_events = len(events)
    rate = n_events / total_exposure_years if total_exposure_years else math.nan
    # IC aproximado (normal sobre a contagem de Poisson): só para dar a ordem
    # de grandeza da incerteza com n pequeno; rotulado como aproximado.
    half = 1.96 * math.sqrt(n_events) if n_events else 0.0
    return {
        "events": events,
        "n_events": n_events,
        "denominator_bouts": total_denominator,
        "share_of_bouts": (n_events / total_denominator) if total_denominator else math.nan,
        "exposure_division_years": total_exposure_years,
        "events_per_division_year": rate,
        "events_per_division_year_ci95_approx": [
            max(0.0, (n_events - half) / total_exposure_years)
            if total_exposure_years
            else math.nan,
            (n_events + half) / total_exposure_years
            if total_exposure_years
            else math.nan,
        ],
        "per_division": per_division,
    }


# ---------------------------------------------------------------------------
# Métricas multiclasse
# ---------------------------------------------------------------------------

def _validate_probs(probs: dict[str, float]) -> None:
    if not probs:
        raise ValueError("distribuição vazia")
    if any(p < 0 or not math.isfinite(p) for p in probs.values()):
        raise ValueError("probabilidades devem ser finitas e >= 0")
    total = sum(probs.values())
    if abs(total - 1.0) > 1e-6:
        raise ValueError(f"probabilidades somam {total}, não 1")


def log_loss_multiclass(probs: dict[str, float], outcome: str) -> float:
    """-log p(outcome). Estado fora do suporte ou p=0 devolve infinito.

    Sem clipping silencioso: quem pontua deve garantir massa mínima (floor)
    para VAGO/OUTRO antes, como os baselines abaixo fazem via smoothing.
    """
    _validate_probs(probs)
    p = probs.get(outcome, 0.0)
    if p <= 0.0:
        return math.inf
    return -math.log(p)


def brier_multiclass(probs: dict[str, float], outcome: str) -> float:
    """Soma de (p_i - y_i)^2 sobre todos os estados; intervalo [0, 2]."""
    _validate_probs(probs)
    states = set(probs) | {outcome}
    return sum((probs.get(s, 0.0) - (1.0 if s == outcome else 0.0)) ** 2 for s in states)


def mean_scores(cases: list[tuple[dict[str, float], str]]) -> dict:
    """Médias de log-loss/Brier sobre casos (distribuição, desfecho)."""
    if not cases:
        raise ValueError("sem casos")
    return {
        "n": len(cases),
        "log_loss": statistics.mean(log_loss_multiclass(p, y) for p, y in cases),
        "brier": statistics.mean(brier_multiclass(p, y) for p, y in cases),
    }


# ---------------------------------------------------------------------------
# Baselines testáveis
# ---------------------------------------------------------------------------

def _smooth(probs: dict[str, float], alpha: float) -> dict[str, float]:
    """Mistura (1-alpha)*p + alpha*uniforme sobre os estados de ``probs``."""
    if not 0.0 <= alpha < 1.0:
        raise ValueError("alpha deve estar em [0, 1)")
    k = len(probs)
    return {s: (1.0 - alpha) * p + alpha / k for s, p in probs.items()}


def persistence_baseline(
    champion: str,
    top5: list[str],
    retention: float,
    vacant_prob: float = 0.02,
    smoothing: float = 0.01,
) -> dict[str, float]:
    """Baseline de persistência: retenção histórica + uniforme no Top 5.

    - Campeão atual recebe ``retention`` (estimada só com o passado, no
      protocolo walk-forward; aqui é parâmetro).
    - ``vacant_prob`` vai para o estado VAGO.
    - O restante é dividido uniformemente entre os nomes do Top 5 oficial
      que não são o campeão. OUTRO (campeão fora do conjunto congelado)
      recebe massa só via ``smoothing`` uniforme final.
    """
    if not 0.0 <= retention <= 1.0 or not 0.0 <= vacant_prob <= 1.0:
        raise ValueError("retention/vacant_prob fora de [0, 1]")
    if retention + vacant_prob > 1.0:
        raise ValueError("retention + vacant_prob > 1")
    contenders = [c for c in dict.fromkeys(top5) if c != champion]
    rest = 1.0 - retention - vacant_prob
    probs: dict[str, float] = {champion: retention, VACANT: vacant_prob, OTHER: 0.0}
    if contenders:
        for c in contenders:
            probs[c] = rest / len(contenders)
    else:
        probs[OTHER] = rest
    return _smooth(probs, smoothing)


def rank_softmax_baseline(
    ranked: list[str],
    champion: str | None,
    beta_rank: float = 0.35,
    champion_bonus: float = 1.2,
    vacant_prob: float = 0.02,
    other_prob: float = 0.01,
    smoothing: float = 0.01,
) -> dict[str, float]:
    """Proxy protocolar estilo v1: softmax só sobre o ranking oficial.

    NÃO é uma reimplementação fiel da v1 (cujo código vintage por origem não
    está congelado no repo); é o baseline "protocolar" reproduzível a partir
    de um snapshot: utilidade = -beta_rank * posição (0-based) + bônus do
    campeão, com massas fixas para VAGO/OUTRO e smoothing uniforme. Os
    parâmetros devem ser pré-registrados ou escolhidos só com origens
    anteriores no walk-forward.
    """
    if vacant_prob + other_prob >= 1.0:
        raise ValueError("vacant_prob + other_prob deve ser < 1")
    names = list(dict.fromkeys(ranked))
    if champion is not None and champion not in names:
        names = [champion] + names
    if not names:
        raise ValueError("ranking vazio")
    utilities = {}
    for pos, name in enumerate(names):
        u = -beta_rank * pos
        if name == champion:
            u += champion_bonus
        utilities[name] = u
    peak = max(utilities.values())
    weights = {n: math.exp(u - peak) for n, u in utilities.items()}
    total_w = sum(weights.values())
    mass = 1.0 - vacant_prob - other_prob
    probs = {n: mass * w / total_w for n, w in weights.items()}
    probs[VACANT] = vacant_prob
    probs[OTHER] = other_prob
    return _smooth(probs, smoothing)


# ---------------------------------------------------------------------------
# Relatório
# ---------------------------------------------------------------------------

def build_report(fights: list[dict], years: int, end: date | None) -> dict:
    bouts = undisputed_bouts(fights)
    if not bouts:
        raise ValueError("nenhuma disputa undisputed encontrada")
    if end is None:
        end = _parse_date(bouts[-1]["date"])
    start = _years_before(end, years)
    excluded_title = sum(
        1 for f in fights if f.get("title") and not is_undisputed_title_bout(f)
    )
    return {
        "window": {"start_exclusive": start.isoformat(), "end_inclusive": end.isoformat(), "years": years},
        "undisputed_bouts_total_history": len(bouts),
        "excluded_title_bouts_total_history": excluded_title,
        "cadence": cadence_by_division(bouts, start, end),
        "vacancy_proxy": vacancy_proxy(bouts, start, end),
        "note": (
            "Estatísticas descritivas de cadência e proxy de vacância. "
            "Isto NÃO calibra o modelo v2.1: faltam snapshots históricos "
            "congelados de roster/ranking/WHR/Stats por origem."
        ),
    }


def _fmt(value: float | None, digits: int = 2) -> str:
    if value is None or (isinstance(value, float) and not math.isfinite(value)):
        return "  -  "
    return f"{value:.{digits}f}"


def print_report(report: dict) -> None:
    w = report["window"]
    print("Backtest v2.1 — cadência e proxy de vacância (descritivo, sem calibração)")
    print(f"Janela: ({w['start_exclusive']}, {w['end_inclusive']}]  ({w['years']} anos)")
    print(
        f"Disputas undisputed (história toda, 11 divisões): "
        f"{report['undisputed_bouts_total_history']}; "
        f"disputas de título excluídas (interinas/fora das 11): "
        f"{report['excluded_title_bouts_total_history']}"
    )
    print()
    print("Cadência de disputas undisputed — intervalos entre disputas consecutivas")
    header = (
        f"{'Divisão':<18} {'lutas':>5} {'n_int':>5} {'média':>6} {'mediana':>7} "
        f"{'desvio':>6} {'Gamma k':>7} {'theta':>6} {'Weib. k':>7}"
    )
    print(header)
    print("-" * len(header))
    for div in CANONICAL_DIVISIONS:
        s = report["cadence"][div]
        print(
            f"{DIVISION_PT[div]:<18} {s['bouts_in_window']:>5} {s['n_intervals']:>5} "
            f"{_fmt(s.get('mean_months')):>6} {_fmt(s.get('median_months')):>7} "
            f"{_fmt(s.get('sd_months')):>6} {_fmt(s.get('gamma_shape_k')):>7} "
            f"{_fmt(s.get('gamma_scale_theta_months')):>6} "
            f"{_fmt(s.get('weibull_shape_k')):>7}"
        )
    pooled = report["cadence"]["_pooled"]
    print("-" * len(header))
    print(
        f"{'POOLED (11 div.)':<18} {pooled['bouts_in_window']:>5} "
        f"{pooled['n_intervals']:>5} {_fmt(pooled.get('mean_months')):>6} "
        f"{_fmt(pooled.get('median_months')):>7} {_fmt(pooled.get('sd_months')):>6} "
        f"{_fmt(pooled.get('gamma_shape_k')):>7} "
        f"{_fmt(pooled.get('gamma_scale_theta_months')):>6} "
        f"{_fmt(pooled.get('weibull_shape_k')):>7}"
    )
    print("(tempos em meses; Gamma/Weibull por método dos momentos)")

    vac = report["vacancy_proxy"]
    print()
    print("Proxy de vacância (campeão anterior ausente da disputa undisputed)")
    print(
        f"Eventos: {vac['n_events']} em {vac['denominator_bouts']} disputas com "
        f"campeão anterior identificado ({vac['share_of_bouts']:.1%} das disputas)"
    )
    lo, hi = vac["events_per_division_year_ci95_approx"]
    print(
        f"Exposição: {vac['exposure_division_years']:.1f} divisão-anos -> "
        f"{vac['events_per_division_year']:.3f} eventos/divisão-ano "
        f"(IC95 aprox. {lo:.3f}–{hi:.3f})"
    )
    by_div = ", ".join(
        f"{DIVISION_PT[d]} {vac['per_division'][d]['events']}"
        for d in CANONICAL_DIVISIONS
        if vac["per_division"][d]["events"]
    )
    print(f"Eventos por divisão: {by_div}")
    print()
    print("Limitações: proxy conta episódios de transição sem o campeão anterior")
    print("(inclui promoção de interino detectada na 1ª defesa; pode perder")
    print("vacância sem disputa registrada). Incidência de episódios não é")
    print("P(vago em 31/12). Sem snapshots históricos congelados, isto não")
    print("calibra T/gamma/betas nem valida o prognóstico completo.")


def self_test() -> None:
    uniform = {s: 0.25 for s in "abcd"}
    assert abs(log_loss_multiclass(uniform, "a") - math.log(4)) < 1e-12
    assert abs(brier_multiclass(uniform, "a") - 0.75) < 1e-12
    assert brier_multiclass({"a": 1.0}, "a") == 0.0
    assert log_loss_multiclass({"a": 1.0}, "b") == math.inf

    pers = persistence_baseline("champ", ["champ", "c1", "c2", "c3", "c4", "c5"], 0.55)
    assert abs(sum(pers.values()) - 1.0) < 1e-12
    assert pers["champ"] > pers["c1"] > pers[OTHER] > 0.0
    assert pers[VACANT] > 0.0

    rank = rank_softmax_baseline(["c1", "c2", "c3"], champion="champ")
    assert abs(sum(rank.values()) - 1.0) < 1e-12
    assert rank["champ"] > rank["c1"] > rank["c2"] > rank["c3"]

    stats = cadence_stats([180, 210, 240, 300])
    assert stats["n_intervals"] == 4 and stats["gamma_shape_k"] > 1.0
    assert stats["weibull_shape_k"] > 1.0

    scores = mean_scores([(uniform, "a"), ({"a": 1.0}, "a")])
    assert scores["n"] == 2 and scores["brier"] == 0.375
    print("self-test OK")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--years", type=int, default=10, help="janela em anos (padrão: 10)")
    parser.add_argument("--end", help="fim da janela AAAA-MM-DD (padrão: última disputa undisputed)")
    parser.add_argument(
        "--data",
        type=Path,
        default=Path(__file__).resolve().parent.parent / "data" / "fights_index.json",
        help="caminho de fights_index.json",
    )
    parser.add_argument("--json", action="store_true", help="emitir relatório em JSON")
    parser.add_argument("--self-test", action="store_true", help="rodar asserts das métricas/baselines")
    args = parser.parse_args(argv)

    if args.self_test:
        self_test()
        return 0
    fights = load_fights(args.data)
    end = _parse_date(args.end) if args.end else None
    report = build_report(fights, years=args.years, end=end)
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print_report(report)
    return 0


if __name__ == "__main__":
    sys.exit(main())
