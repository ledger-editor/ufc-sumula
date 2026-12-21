#!/usr/bin/env python3
"""Calibração empírica (offline, reproduzível) da curva physDecay.

Pergunta: a penalidade atual de idade/inatividade
(analytics.phys_decay / js/models.js physDecay — mesmos parâmetros)
combina com o que os resultados dizem DEPOIS de descontar a força
pré-luta (Elo)?

Método (resíduo vitória-esperado, sem rede, só dados locais):
  1. Lutas via analytics.load_fights() (sem NC, com overrides/merges),
     em ordem cronológica; Elo pré-luta via analytics.run_elo().
  2. Para cada luta decisiva, offset = logit(p_Elo do lutador A) e
     y = 1 se A venceu. Covariáveis são DIFERENÇAS (A - B) de funções
     de idade na data da luta e de meses desde a luta anterior de cada
     um. Regressão logística com offset (Newton + ridge fraco):
     coeficiente != 0 é o efeito incremental além do Elo.
  3. Conversão para pontos de Elo: dlogit = ln(10)/400 * dElo, logo
     dElo = coef * 400/ln(10).
  4. Dois modelos:
       A "forma atual": hinge idade>35, hinge^2, hinge inatividade>14m,
          hinge extra >24m (a forma funcional vigente);
       B "diagnóstico": idade linear/10 anos + hinge>35 + hinge
          inatividade>14m (testa se o limiar de 35 basta).
     Estabilidade: refit pré-2015 e 2015+.

Amostra: ambos com DOB conhecido, luta anterior conhecida e >=
--min-prior lutas anteriores no acervo (Elo minimamente assentado).

Limites (por que o resultado é PROVISÓRIO e não troca parâmetro sozinho):
  - O Elo pré-luta já absorve parte do envelhecimento (o rating cai
    conforme o lutador perde): o resíduo mede o efeito INCREMENTAL/
    de trajetória, não a penalidade total desde o pico. Trocar a curva
    atual por estes coeficientes sem validação fora da amostra pode
    contar o efeito duas vezes ou de menos.
  - Seleção/sobrevivência: quem luta aos 40 ou volta após 3 anos parado
    tende a ser elite (título, nome), o que achata/inverte a cauda.
  - Inatividade mistura lesão, suspensão, negociação e aposentadoria
    temporária; DOB ausente exclui boa parte das eras antigas.
  - Limiar único de 35 anos aqui (a curva vigente usa 37 p/ meio-pesado/
    pesado); sem interação por divisão nesta versão.

Uso: python3 scripts/calibrate_phys_decay.py [--data-dir data]
     [--min-prior 3] [--json saida.json]
Não escreve nada sem --json; não altera parâmetros de JS nem de Python.
Somente biblioteca padrão.
"""
import argparse
import json
import math
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import analytics  # noqa: E402

ELO_PER_LOGIT = 400.0 / math.log(10.0)

FEATURES = {
    "age_hinge35": "idade acima de 35 (por ano)",
    "age_hinge35_sq": "idade acima de 35 ao quadrado",
    "lay_hinge14": "inatividade acima de 14 meses (por mês)",
    "lay_hinge24": "inatividade acima de 24 meses, extra (por mês)",
    "age_lin10": "idade linear (por 10 anos)",
}
MODEL_A = ["age_hinge35", "age_hinge35_sq", "lay_hinge14", "lay_hinge24"]
MODEL_B = ["age_lin10", "age_hinge35", "lay_hinge14"]


def _year_frac(iso):
    y, m, d = (int(x) for x in iso[:10].split("-"))
    return y + (m - 1) / 12.0 + d / 365.25


def _features(age_a, lay_a, age_b, lay_b):
    ha, hb = max(0.0, age_a - 35.0), max(0.0, age_b - 35.0)
    return {
        "age_hinge35": ha - hb,
        "age_hinge35_sq": ha * ha - hb * hb,
        "lay_hinge14": max(0.0, lay_a - 14.0) - max(0.0, lay_b - 14.0),
        "lay_hinge24": max(0.0, lay_a - 24.0) - max(0.0, lay_b - 24.0),
        "age_lin10": (age_a - age_b) / 10.0,
    }


def build_dataset(fights, pre_elo, bio_map, min_prior=3):
    """Linhas {x: {feature: diff}, y, offset, date, div} sem vazamento:
    idade/inatividade usam só informação anterior à luta."""
    last, count, rows = {}, {}, []
    for f in fights:
        sides = []
        for side in ("a", "b"):
            fid = f[side]["id"]
            born = analytics._parse_dob_year((bio_map.get(fid) or {}).get("DOB"))
            age = _year_frac(f["date"]) - born if born else None
            lay = None
            if fid in last:
                lay = (date.fromisoformat(f["date"][:10])
                       - date.fromisoformat(last[fid][:10])).days / 30.4375
            sides.append((age, lay, count.get(fid, 0)))
        if f.get("res") in ("a", "b") and f["id"] in pre_elo:
            (age_a, lay_a, n_a), (age_b, lay_b, n_b) = sides
            if (age_a is not None and age_b is not None
                    and lay_a is not None and lay_b is not None
                    and n_a >= min_prior and n_b >= min_prior):
                ea, eb = pre_elo[f["id"]]
                p = 1.0 / (1.0 + 10.0 ** ((eb - ea) / 400.0))
                rows.append({
                    "x": _features(age_a, lay_a, age_b, lay_b),
                    "y": 1.0 if f["res"] == "a" else 0.0,
                    "offset": math.log(p / (1.0 - p)),
                    "date": f["date"], "div": f.get("div") or "",
                })
        for side in ("a", "b"):
            fid = f[side]["id"]
            last[fid] = f["date"]
            count[fid] = count.get(fid, 0) + 1
    return rows


def fit_offset_logistic(rows, names, lam=1.0, max_iter=50):
    """Logística com offset (Newton + ridge fraco). Retorna coef/SE em
    logit e convertidos para pontos de Elo por unidade da covariável."""
    if not rows:
        raise ValueError("fit_offset_logistic: rows vazio")
    k = len(names)
    b = [0.0] * k
    hess_inv = None
    for _ in range(max_iter):
        g = [-lam * bj for bj in b]
        h = [[lam if i == j else 0.0 for j in range(k)] for i in range(k)]
        for r in rows:
            x = [r["x"][nm] for nm in names]
            z = r["offset"] + sum(bj * xj for bj, xj in zip(b, x))
            p = 1.0 / (1.0 + math.exp(-max(-30.0, min(30.0, z))))
            w = p * (1.0 - p)
            for i in range(k):
                g[i] += (r["y"] - p) * x[i]
                for j in range(k):
                    h[i][j] += w * x[i] * x[j]
        hess_inv = analytics.inv(h)
        step = [sum(hess_inv[i][j] * g[j] for j in range(k)) for i in range(k)]
        b = [bj + sj for bj, sj in zip(b, step)]
        if max(abs(s) for s in step) < 1e-9:
            break
    out = {}
    for i, nm in enumerate(names):
        se = math.sqrt(max(hess_inv[i][i], 0.0))
        out[nm] = {
            "coef_logit": round(b[i], 4), "se_logit": round(se, 4),
            "elo_per_unit": round(b[i] * ELO_PER_LOGIT, 1),
            "elo_se": round(se * ELO_PER_LOGIT, 1),
        }
    return out


def implied_penalty(fit_a, age=None, lay_months=None):
    """Penalidade (pontos de Elo, positiva = desconto) implícita no
    modelo A para um lutador isolado vs. referência (35 anos/14 meses)."""
    pen = 0.0
    if age is not None:
        h = max(0.0, age - 35.0)
        pen -= (fit_a["age_hinge35"]["elo_per_unit"] * h
                + fit_a["age_hinge35_sq"]["elo_per_unit"] * h * h)
    if lay_months is not None:
        pen -= (fit_a["lay_hinge14"]["elo_per_unit"] * max(0.0, lay_months - 14.0)
                + fit_a["lay_hinge24"]["elo_per_unit"] * max(0.0, lay_months - 24.0))
    return round(pen, 1)


def current_penalty(age=None, lay_months=None):
    """Curva vigente (analytics.phys_decay, divisão leve: limiar 35)."""
    pen = 0.0
    if age is not None and age > 35.0:
        da = age - 35.0
        pen += 8.5 * da + 1.85 * da * da
    if lay_months is not None and lay_months > 14.0:
        pen += (2.5 * (lay_months - 14.0) if lay_months <= 24.0
                else min(220.0, 25.0 + 4.2 * (lay_months - 24.0)))
    return round(pen, 1)


def _fmt_fit(label, rows, names):
    fit = fit_offset_logistic(rows, names)
    lines = [f"{label} (n={len(rows)}):"]
    for nm in names:
        v = fit[nm]
        lines.append(f"  {FEATURES[nm]:48s} {v['elo_per_unit']:+7.1f} ± {v['elo_se']:.1f} Elo/unidade")
    return fit, lines


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data-dir", default=str(ROOT / "data"))
    ap.add_argument("--min-prior", type=int, default=3)
    ap.add_argument("--json", default=None, help="grava o resumo neste caminho (opcional)")
    args = ap.parse_args(argv)

    analytics.DATA = Path(args.data_dir)
    fights = analytics.load_fights()
    bio_map = {}
    fp = analytics.DATA / "fighters.json"
    if fp.exists():
        bio_map = {p["id"]: p for p in json.loads(fp.read_text("utf-8")) if p.get("id")}
    pre_elo = {}
    analytics.run_elo(fights, pre_elo)
    rows = build_dataset(fights, pre_elo, bio_map, min_prior=args.min_prior)

    print("physDecay — calibração empírica por resíduo vitória-esperado (PROVISÓRIO)")
    print(f"lutas no acervo={len(fights)}  amostra utilizável={len(rows)} "
          f"(DOB conhecido, luta anterior conhecida, >={args.min_prior} lutas anteriores)")
    if len(rows) < 300:
        print("amostra insuficiente (<300): estimativa não confiável; nada a concluir.")
        return 0

    summary = {"n": len(rows), "min_prior": args.min_prior, "provisional": True}
    for label, names in (("modelo A (forma atual)", MODEL_A), ("modelo B (diagnóstico)", MODEL_B)):
        fit, lines = _fmt_fit(label, rows, names)
        print("\n".join(lines))
        summary[label] = fit
        for era, sub in (("pré-2015", [r for r in rows if r["date"] < "2015"]),
                         ("2015+", [r for r in rows if r["date"] >= "2015"])):
            if len(sub) >= 200:
                fit_e, lines_e = _fmt_fit(f"  {label} {era}", sub, names)
                print("\n".join(lines_e))
                summary[f"{label} {era}"] = fit_e

    fit_a = summary["modelo A (forma atual)"]
    print("\npenalidade implícita (modelo A) vs. curva vigente, pontos de Elo:")
    print("  idade:      " + "  ".join(
        f"{a}a: {implied_penalty(fit_a, age=a):.0f} vs {current_penalty(age=a):.0f}"
        for a in (36, 38, 40, 42)))
    print("  inatividade:" + "  ".join(
        f"{m}m: {implied_penalty(fit_a, lay_months=m):.0f} vs {current_penalty(lay_months=m):.0f}"
        for m in (18, 24, 36, 60)))
    summary["implied_vs_current"] = {
        "age": {str(a): [implied_penalty(fit_a, age=a), current_penalty(age=a)]
                for a in (36, 38, 40, 42)},
        "lay_months": {str(m): [implied_penalty(fit_a, lay_months=m), current_penalty(lay_months=m)]
                       for m in (18, 24, 36, 60)},
    }
    print("\nleitura: coeficiente é efeito INCREMENTAL além do Elo pré-luta (que já "
          "absorve parte do envelhecimento), com seleção forte nas caudas "
          "(idade alta/inatividade longa). Se a penalidade implícita de "
          "inatividade deixar de crescer ou inverter, é seleção, não "
          "rejuvenescimento. NÃO trocar parâmetros de JS/Python só com isto: "
          "validar fora da amostra antes. Ver docstring do script.")
    if args.json:
        Path(args.json).write_text(json.dumps(summary, ensure_ascii=False, indent=1), "utf-8")
        print(f"resumo gravado em {args.json}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
