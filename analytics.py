#!/usr/bin/env python3
"""analytics.py: consolida estatísticas avançadas a partir de data/fights.json.

Roda depois do scraper.py e do enrich_external.py (que enriquece fighters.json)
e grava arquivos leves em data/:
  - analytics.json (ELO, DLI, currículo, SoS e benchmarks por divisão)
  - decisions.json (auditoria de decisões / "roubo?" via regressão logística L2)
  - live.json (probabilidade de vitória ao vivo round a round - WPA)
  - cards.json (cards científicos ponderados por Z-Score, SoS e Gatekeeping de título)
  - validation.json (Brier Score, Log-Loss e curva de calibração dos modelos)

Usa somente a biblioteca padrão do Python.
"""
import bisect
import json
import math
import re
import sys
import zlib
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

DATA = Path("data")

# ---------- Parâmetros (todos ajustáveis e gravados no JSON para auditoria) ----------
BASE = 1500.0                 # nota inicial de todo lutador
K_NEW, K_MID, K_VET = 38.0, 30.0, 22.0   # K calibrado para evitar superinflação em streaks curtas
TITLE_MULT = 1.18             # lutas de cinturão têm peso superior comprovado
PRIOR_STRIKES = 1500          # "pseudo-golpes" (~4 knockdowns de dúvida inicial) para encolhimento Bayesiano
KO_MULT = {1: 1.40, 2: 1.32, 3: 1.25}      # KO/TKO: amortecido para não distorcer ELO contra oposição fraca
SUB_MULT = {1: 1.35, 2: 1.28, 3: 1.20}     # finalização (4+ = 1.18)
DEC_MULT = {"unanimous": 1.00, "majority": 0.90, "split": 0.80}
DQ_MULT = 0.90

KEYS = ("ko", "sub", "dec", "oth")


# ---------- utilitários ----------
def num(v):
    """'34 of 71' -> 34.0 ; '0' -> 0.0 ; '---' -> 0.0"""
    if not v:
        return 0.0
    s = str(v).strip().partition(" ")[0].rstrip("%")
    try:
        return float(s)
    except ValueError:
        return 0.0


def seconds(v):
    if not v:
        return 0
    s = str(v).strip()
    if ":" not in s:
        return 0
    a, _, b = s.partition(":")
    try:
        return int(a) * 60 + int(b)
    except ValueError:
        return 0


FMT_RE = re.compile(r"\((\d+(?:-\d+)+)\)")


def fight_minutes(f):
    try:
        rnd = int(f.get("round") or 0)
    except ValueError:
        rnd = 0
    sec = seconds(f.get("time"))
    if not (rnd and sec):
        return 0.0
    m = FMT_RE.search(str(f.get("fmt") or ""))
    if m:
        lens = [int(x) for x in m.group(1).split("-")]
        prev = sum(lens[: rnd - 1]) if rnd - 1 <= len(lens) else (rnd - 1) * 5
    else:
        prev = (rnd - 1) * 5
    return prev + sec / 60


def klass(method):
    """Classifica o desfecho: ko, sub, dec ou oth (+ subtipo da decisão)."""
    m = (method or "").lower()
    if m.startswith(("ko", "tko")) or "ko/tko" in m:
        return "ko", None
    if m.startswith("sub"):
        return "sub", None
    if "decision" in m:
        sub = "split" if "split" in m else "majority" if "major" in m else "unanimous"
        return "dec", sub
    return "oth", None


TOURN_RE = re.compile(r"ultimate fighter|\btuf\b|road to ufc|tournament|ultimate ultimate|ultimate japan", re.I)


BMF_RE = re.compile(r"\bbmf\b", re.I)


def is_real_title(f):
    # BMF segue a categoria dos lutadores, mas não é cinturão divisional;
    # torneio/TUF/Road to UFC idem (alinhado a extras.py, scraper.py e JS).
    tt = (f.get("tt") or "").lower()
    if TOURN_RE.search(tt) or BMF_RE.search(tt):
        return False
    return bool(f.get("title")) or "championship" in tt


def multiplier(f):
    """Peso do desfecho: KO no 1º round vale mais que decisão dividida."""
    kind, sub = klass(f.get("method"))
    try:
        rnd = int(f.get("round") or 0)
    except ValueError:
        rnd = 0
    if kind == "ko":
        m = KO_MULT.get(rnd, 1.20)
    elif kind == "sub":
        m = SUB_MULT.get(rnd, 1.18)
    elif kind == "dec":
        m = DEC_MULT[sub]
    else:
        m = DQ_MULT if "dq" in (f.get("method") or "").lower() else 1.0
    return m * (TITLE_MULT if is_real_title(f) else 1.0)


def k_factor(n):
    return K_NEW if n < 5 else K_MID if n < 15 else K_VET


def r1(x, d=1):
    return None if x is None else round(x, d)


# ---------- carga ----------
def load_fights():
    fp = DATA / "fights.json"
    if not fp.exists():
        return []
    fights = json.loads(fp.read_text("utf-8"))
    ov_p = DATA / "overrides.json"
    ov = json.loads(ov_p.read_text("utf-8")) if ov_p.exists() else {}
    merges, divs, excl = ov.get("merges", {}), ov.get("div", {}), set(ov.get("exclude", []))
    out = []
    for f in fights:
        if f.get("id") in excl or f.get("res") not in ("a", "b", "draw"):
            continue
        g = dict(f)
        g["a"] = {**f["a"], "id": merges.get(f["a"]["id"], f["a"]["id"])}
        g["b"] = {**f["b"], "id": merges.get(f["b"]["id"], f["b"]["id"])}
        if g["a"]["id"] == g["b"]["id"]:
            continue
        g["div"] = divs.get(f["id"], f.get("div") or "Outros")
        out.append(g)
    # ordem cronológica; no mesmo evento, o card termina pelo main event (ord 0), então inverte
    out.sort(key=lambda f: (f.get("date", ""), -(f.get("ord") or 0)))
    return out


# ---------- 1) ELO dinâmico com amortecimento de SoS e rastreio de cinturão ----------
def run_elo(fights, pre_out=None):
    st = {}

    def get(i):
        if i not in st:
            st[i] = {"r": BASE, "pk": BASE, "n": 0, "opp": [], "wins_opp": [], "w": [0] * 4, "l": [0] * 4,
                     "d": 0, "tw": 0, "tf": 0, "last": "", "divs": Counter(), "dv": {}}
        return st[i]

    for f in fights:
        A, B = get(f["a"]["id"]), get(f["b"]["id"])
        ea = 1.0 / (1.0 + 10 ** ((B["r"] - A["r"]) / 400.0))
        if pre_out is not None:
            pre_out[f["id"]] = (A["r"], B["r"])      # nota de cada um ANTES da luta (sem vazamento do futuro)
        s = 1.0 if f["res"] == "a" else 0.0 if f["res"] == "b" else 0.5
        m = multiplier(f)
        
        # Amortecimento de finalização sobre azarões: evita que finalizar oponentes fracos infle o ELO ao infinito
        is_title = is_real_title(f)
        if s == 1.0 and A["r"] - B["r"] > 120 and not is_title:
            m = 1.0 + (m - 1.0) * (1.0 / (1.0 + (A["r"] - B["r"] - 120) / 200.0))
        elif s == 0.0 and B["r"] - A["r"] > 120 and not is_title:
            m = 1.0 + (m - 1.0) * (1.0 / (1.0 + (B["r"] - A["r"] - 120) / 200.0))

        da = k_factor(A["n"]) * m * (s - ea)
        db = k_factor(B["n"]) * m * ((1 - s) - (1 - ea))
        kind = KEYS.index(klass(f.get("method"))[0])
        if is_title:
            A["tf"] += 1
            B["tf"] += 1
        A["opp"].append(B["r"])
        B["opp"].append(A["r"])
        if f["res"] == "a":
            A["wins_opp"].append(B["r"]); A["w"][kind] += 1; B["l"][kind] += 1
            if is_title:
                A["tw"] += 1
        elif f["res"] == "b":
            B["wins_opp"].append(A["r"]); B["w"][kind] += 1; A["l"][kind] += 1
            if is_title:
                B["tw"] += 1
        else:
            A["d"] += 1; B["d"] += 1
        mn_f = fight_minutes(f)
        for X, d, side in ((A, da, "a"), (B, db, "b")):
            X["r"] += d
            X["pk"] = max(X["pk"], X["r"])
            X["n"] += 1
            X["last"] = f["date"]
            X["divs"][f["div"]] += 1
            # cartel separado por divisão: um lutador pertence a TODAS as divisões
            # em que lutou (ex.: campeão de duas categorias aparece nas duas)
            g = X["dv"].setdefault(f["div"], {"n": 0, "w": 0, "l": 0, "d": 0, "last": "", "tw": 0, "min": 0.0})
            g["n"] += 1
            g["last"] = f["date"]
            g["min"] += mn_f
            if f["res"] == side:
                g["w"] += 1
                g["tw"] += 1 if is_title else 0
            elif f["res"] == "draw":
                g["d"] += 1
            else:
                g["l"] += 1
    return st


# divisões "de verdade": catchweight / open weight não definem onde o lutador compete
NONSTD = {"Catch Weight", "Open Weight", "Outros"}


def division_profile(e):
    """Divisão atual, divisão principal e a lista completa de divisões de um lutador.

    - div      : divisão ATUAL = a da luta mais recente em categoria oficial
    - div_main : divisão com mais lutas (usada para comparar estatísticas entre pares)
    - divs     : [[divisão, lutas, V, D, E, última luta, cinturões, minutos]] da mais recente para a mais antiga
    """
    items = sorted(e["dv"].items(), key=lambda kv: kv[1]["last"], reverse=True)
    std = [k for k, _ in items if k not in NONSTD]
    cur = std[0] if std else items[0][0]
    main_std = [k for k, _ in e["divs"].most_common() if k not in NONSTD]
    main = main_std[0] if main_std else e["divs"].most_common(1)[0][0]
    divs = [[k, g["n"], g["w"], g["l"], g["d"], g["last"], g["tw"], round(g.get("min", 0.0), 1)] for k, g in items]
    return cur, main, divs


# ---------- 2b) MMA-RAPM (Ridge Gauss-Seidel Ajustado por Oponente + Tempo em Pé Limpo) ----------
DIV_WEIGHT_ORDER = [
    "Women's Strawweight", "Women's Flyweight", "Women's Bantamweight", "Women's Featherweight",
    "Flyweight", "Bantamweight", "Featherweight", "Lightweight", "Welterweight",
    "Middleweight", "Light Heavyweight", "Heavyweight"
]
DIV_IDX = {d: idx for idx, d in enumerate(DIV_WEIGHT_ORDER)}
W_FEMALE = {d for d in DIV_WEIGHT_ORDER if d.startswith("Women")}


def _days_since(d_str, ref_str="2026-11-15"):
    try:
        y1, m1, d1 = (int(x) for x in d_str[:10].split("-"))
        y2, m2, d2 = (int(x) for x in ref_str[:10].split("-"))
        return max(0, (y2 - y1) * 365 + (m2 - m1) * 30 + (d2 - d1))
    except Exception:
        return 0


def empirical_hazards(fights):
    """Hazard empírico de interrupção por round (R1..R5), exportado em
    analytics.json -> league.hazards.

    Denominador (n): lutas que CHEGARAM ao round (round final >= r);
    numerador: KO/TKO ou SUB encerrados exatamente naquele round.
    Empates/decisões contam exposição sem evento; NC não entra (load_fights
    já exclui, e aqui res fora de a/b/draw é ignorado por segurança)."""
    exposed = [0] * 5
    ko = [0] * 5
    sub = [0] * 5
    for f in fights:
        if f.get("res") not in ("a", "b", "draw"):
            continue
        try:
            end_rd = int(f.get("round") or 0)
        except (TypeError, ValueError):
            end_rd = 0
        if end_rd < 1:
            continue
        for r_i in range(min(5, end_rd)):
            exposed[r_i] += 1
        if f.get("res") in ("a", "b") and 1 <= end_rd <= 5:
            kind, _ = klass(f.get("method"))
            if kind == "ko":
                ko[end_rd - 1] += 1
            elif kind == "sub":
                sub[end_rd - 1] += 1
    return {
        "ko": [round(ko[i] / max(exposed[i], 1), 4) for i in range(5)],
        "sub": [round(sub[i] / max(exposed[i], 1), 4) for i in range(5)],
        "n": exposed,
    }


def run_rapm_and_context(fights):
    """Calcula:
    1) OPA™ (MMA-RAPM via Gauss-Seidel com meia-vida de 3,0 anos e Tempo em Pé Limpo):
       - opa_s : ataque em pé ajustado pela defesa dos rivais (golpes/min em pé limpo acima do esperado)
       - opa_d : defesa em pé ajustada pelo ataque dos rivais (golpes/min evitados)
       - opa_g : pressão de wrestling/controle por 15 min ajustada pela defesa dos rivais
       - opa_td: neutralização de grappling ajustada pelo wrestling dos rivais
       - raw_s : ritmo bruto em pé limpo (golpes em pé / min em pé)
    2) Cardio Livre de Viés de Estado (stam):
       - Desconta a fração do round gasta controlado por baixo no solo antes de comparar R3+ vs R1.
    3) Sobrevivência Round a Round (hazard rates R1..R5 de KO e SUB) e Mudanças de Peso (Subir vs Descer).
    """
    max_dt = max((f.get("date") or "2026-11-15") for f in fights) if fights else "2026-11-15"
    bouts_str = []
    bouts_grp = []
    div_str_sum = defaultdict(lambda: [0.0, 0.0])
    div_grp_sum = defaultdict(lambda: [0.0, 0.0])
    raw_stand = defaultdict(lambda: [0.0, 0.0])  # [weighted_str, weighted_min]
    stamina_acc = defaultdict(lambda: [0.0, 0.0, 0.0, 0.0])  # [r1_out, n1, r3_out, n3]

    # Histórico longitudinal de categoria e KO
    last_div = {}
    wt_move = {}
    wt_jumps = {
        "up": {"n": 0, "w": 0, "ko_w": 0, "ko_l": 0},
        "down": {"n": 0, "w": 0, "ko_w": 0, "ko_l": 0},
    }

    for f in fights:
        dt = f.get("date") or max_dt
        dv = f.get("div") or "Outros"
        kind, _ = klass(f.get("method"))

        # Mudança de categoria (apenas entre categorias oficiais do mesmo gênero)
        if dv in DIV_IDX and f.get("res") in ("a", "b", "draw"):
            cur_idx = DIV_IDX[dv]
            for side in ("a", "b"):
                fid = f[side]["id"]
                prev_dv = last_div.get(fid)
                if prev_dv and prev_dv != dv and (prev_dv in W_FEMALE) == (dv in W_FEMALE):
                    p_idx = DIV_IDX[prev_dv]
                    direction = "up" if cur_idx > p_idx else "down"
                    wt_move[fid] = [1 if direction == "up" else -1, prev_dv, dv, dt]
                    st_j = wt_jumps[direction]
                    st_j["n"] += 1
                    if f["res"] == side:
                        st_j["w"] += 1
                        if kind == "ko":
                            st_j["ko_w"] += 1
                    elif f["res"] in ("a", "b") and kind == "ko":
                        st_j["ko_l"] += 1
                last_div[fid] = dv

        T = f.get("totals")
        if not T or not T.get("a") or not T.get("b"):
            continue
        mn = fight_minutes(f)
        if mn < 0.5:
            continue
        G = f.get("sig") or {}
        ca = seconds(T["a"].get("Ctrl")) / 60.0
        cb = seconds(T["b"].get("Ctrl")) / 60.0
        t_stand = max(0.5, mn - 0.85 * (ca + cb))
        # Decaimento exponencial com meia-vida de 3,0 anos (1095 dias)
        decay = 2.0 ** (-_days_since(dt, max_dt) / 1095.0)
        w_str = t_stand * decay
        w_grp = mn * decay

        ia, ib = f["a"]["id"], f["b"]["id"]
        for me, op, uid, oid in (("a", "b", ia, ib), ("b", "a", ib, ia)):
            sl_tot = num(T[me].get("Sig. str."))
            gnd_s = num((G.get(me) or {}).get("Ground"))
            stand_s = max(0.0, sl_tot - gnd_s) if G.get(me) else sl_tot * 0.82
            rate_s = stand_s / t_stand
            bouts_str.append((uid, oid, dv, rate_s, w_str))
            div_str_sum[dv][0] += rate_s * w_str
            div_str_sum[dv][1] += w_str
            raw_stand[uid][0] += stand_s * decay
            raw_stand[uid][1] += t_stand * decay

            td_l = num(T[me].get("Td"))
            c_me = ca if me == "a" else cb
            rate_g = 15.0 * (td_l + 0.45 * c_me) / mn
            bouts_grp.append((uid, oid, dv, rate_g, w_grp))
            div_grp_sum[dv][0] += rate_g * w_grp
            div_grp_sum[dv][1] += w_grp

        # Cardio livre de viés de estado (descontando tempo controlado no solo em cada round)
        rp = [(r["a"], r["b"]) for r in ((f.get("rounds") or {}).get("totals") or []) if r.get("a") and r.get("b")]
        done = rp if kind == "dec" else rp[:-1]
        if len(done) >= 3:
            for s_idx, uid in ((0, ia), (1, ib)):
                o_idx = 1 - s_idx
                c_op_1 = min(0.85, seconds(done[0][o_idx].get("Ctrl")) / 300.0)
                out_1 = (num(done[0][s_idx].get("Sig. str.")) + 3.0 * num(done[0][s_idx].get("Td")) + 2.0 * num(done[0][s_idx].get("Sub. att"))) / max(0.25, 1.0 - 0.75 * c_op_1)
                late_outs = []
                for r_pair in done[2:]:
                    c_op_r = min(0.85, seconds(r_pair[o_idx].get("Ctrl")) / 300.0)
                    late_outs.append((num(r_pair[s_idx].get("Sig. str.")) + 3.0 * num(r_pair[s_idx].get("Td")) + 2.0 * num(r_pair[s_idx].get("Sub. att"))) / max(0.25, 1.0 - 0.75 * c_op_r))
                sa_acc = stamina_acc[uid]
                sa_acc[0] += out_1 * decay
                sa_acc[1] += decay
                sa_acc[2] += sum(late_outs) * decay
                sa_acc[3] += len(late_outs) * decay

    def _solve_ridge(bouts, div_sums, lam):
        mu_div = {d: (s[0] / s[1] if s[1] else 3.5) for d, s in div_sums.items()}
        by_att = defaultdict(list)
        by_def = defaultdict(list)
        w_att = defaultdict(float)
        w_def = defaultdict(float)
        for u, v, dv, y, w in bouts:
            r0 = y - mu_div.get(dv, 3.5)
            by_att[u].append((v, r0, w))
            by_def[v].append((u, r0, w))
            w_att[u] += w
            w_def[v] += w
        alpha = defaultdict(float)
        beta = defaultdict(float)
        for _ in range(7):
            for u, items in by_att.items():
                alpha[u] = sum(w * (r0 + beta[v]) for v, r0, w in items) / (w_att[u] + lam)
            for v, items in by_def.items():
                beta[v] = sum(w * (alpha[u] - r0) for u, r0, w in items) / (w_def[v] + lam)
        return alpha, beta, mu_div

    a_str, b_str, mu_s = _solve_ridge(bouts_str, div_str_sum, lam=22.0)
    a_grp, b_grp, mu_g = _solve_ridge(bouts_grp, div_grp_sum, lam=25.0)

    rapm_out = {}
    all_uids = set(a_str) | set(a_grp) | set(raw_stand)
    for uid in all_uids:
        rs = raw_stand[uid]
        raw_rate = rs[0] / rs[1] if rs[1] > 0 else 0.0
        sa_v = stamina_acc[uid]
        if sa_v[1] > 0 and sa_v[3] > 0 and sa_v[0] > 0:
            raw_ratio = (sa_v[2] / sa_v[3]) / (sa_v[0] / sa_v[1])
            stam = (raw_ratio * sa_v[3] + 1.0 * 3.5) / (sa_v[3] + 3.5)
        else:
            stam = 1.0
        rapm_out[uid] = {
            "opa_s": round(a_str[uid], 2),
            "opa_d": round(b_str[uid], 2),
            "opa_g": round(a_grp[uid], 2),
            "opa_td": round(b_grp[uid], 2),
            "raw_s": round(raw_rate, 2),
            "stam": round(max(0.55, min(1.45, stam)), 3),
        }

    haz_summary = empirical_hazards(fights)
    wj_summary = {}
    for k, v in wt_jumps.items():
        n = max(v["n"], 1)
        wj_summary[k] = {
            "n": v["n"],
            "win_pct": round(v["w"] / n, 4),
            "ko_for_pct": round(v["ko_w"] / n, 4),
            "ko_against_pct": round(v["ko_l"] / n, 4),
        }
    return rapm_out, wt_move, haz_summary, wj_summary


def run_whr_py(fights):
    """Whole-History Rating (Coulom, 2008) em Python puro com incerteza dinâmica (Glicko/WHR SD)."""
    U = 400.0 / math.log(10.0)
    w2 = (80.0 / U) ** 2
    tau2 = 6.25
    N = defaultdict(list)
    for f in fights:
        if f.get("res") == "nc":
            continue
        ia, ib = f["a"]["id"], f["b"]["id"]
        if ia == ib:
            continue
        try:
            y, mo, da = (int(x) for x in f["date"][:10].split("-"))
            t = y + (mo - 1) / 12.0 + da / 365.25
        except Exception:
            t = 2020.0
        kind, sub = klass(f.get("method"))
        dom = 1.0 if kind in ("ko", "sub") else (0.7 if sub == "split" else 0.8 if sub == "majority" else 0.9)
        sa = 0.5 if f["res"] == "draw" else (dom if f["res"] == "a" else 1.0 - dom)
        m = 1.25 if is_real_title(f) else 1.0
        na = {"t": t, "r": 0.0, "vr": 1.0, "gs": [], "dt": f["date"]}
        nb = {"t": t, "r": 0.0, "vr": 1.0, "gs": [], "dt": f["date"]}
        na["gs"].append((nb, sa, m))
        nb["gs"].append((na, 1.0 - sa, m))
        N[ia].append(na)
        N[ib].append(nb)

    chains = list(N.values())
    for _ in range(40):  # mesmo teto/critério do WHR JS (WHR_MAX_ITER/WHR_TOL)
        mx = 0.0
        for a in chains:
            n = len(a)
            d = [0.0] * n
            e = [0.0] * n
            g = [0.0] * n
            for i, x in enumerate(a):
                gi = di = 0.0
                xr = x["r"]
                for o, s, m in x["gs"]:
                    diff = max(-20.0, min(20.0, o["r"] - xr))
                    p = 1.0 / (1.0 + math.exp(diff))
                    gi += m * (s - p)
                    di += m * p * (1.0 - p)
                if i == 0:
                    gi -= xr / tau2
                    di += 1.0 / tau2
                else:
                    v = w2 * max(x["t"] - a[i - 1]["t"], 0.05)
                    gi -= (xr - a[i - 1]["r"]) / v
                    di += 1.0 / v
                    e[i - 1] = -1.0 / v
                if i < n - 1:
                    v = w2 * max(a[i + 1]["t"] - x["t"], 0.05)
                    gi += (a[i + 1]["r"] - xr) / v
                    di += 1.0 / v
                d[i] = di
                g[i] = gi
            for i in range(1, n):
                fac = e[i - 1] / d[i - 1]
                d[i] -= fac * e[i - 1]
                g[i] -= fac * g[i - 1]
            for i in range(n):
                a[i]["vr"] = 1.0 / max(d[i], 1e-6)
            g[n - 1] /= d[n - 1]
            for i in range(n - 2, -1, -1):
                g[i] = (g[i] - e[i] * g[i + 1]) / d[i]
            for i in range(n):
                st = max(-2.0, min(2.0, g[i]))
                a[i]["r"] += st
                if abs(st) > mx:
                    mx = abs(st)
        if mx < 2e-3:
            break

    out = {}
    for fid, a in N.items():
        last = a[-1]
        pk = max(x["r"] for x in a)
        inact_yrs = _days_since(last["dt"]) / 365.25
        tot_var = last["vr"] + w2 * max(0.0, inact_yrs)
        out[fid] = (round(1500.0 + U * last["r"], 1), round(1500.0 + U * pk, 1), round(U * math.sqrt(tot_var), 1))
    return out


MONTH_MAP = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
             "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12}


def _parse_dob_year(dob_str):
    if not dob_str or dob_str == "--":
        return None
    s = str(dob_str).strip()
    if len(s) >= 10 and s[4] == "-" and s[7] == "-":
        try:
            y, m, d = (int(x) for x in s[:10].split("-"))
            return y + (m - 1) / 12.0 + d / 365.25
        except Exception:
            return None
    m = re.match(r"([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})", s)
    if m:
        mo = MONTH_MAP.get(m.group(1).lower(), 6)
        da = int(m.group(2))
        yr = int(m.group(3))
        return yr + (mo - 1) / 12.0 + da / 365.25
    return None


def phys_decay(dob_str, last_dt, div_str, ref_dt="2026-11-15"):
    """Curva fisiológica de envelhecimento e inatividade (Age & Layoff Decay).
    Retorna (age_yrs, inact_months, penalty_pts).
    """
    try:
        ry, rm, rd = (int(x) for x in ref_dt[:10].split("-"))
        ref_y = ry + (rm - 1) / 12.0 + rd / 365.25
    except Exception:
        ref_y = 2026.87
    by = _parse_dob_year(dob_str)
    age = round(ref_y - by, 1) if by else None
    inact_m = round(_days_since(last_dt, ref_dt) / 30.4375, 1) if last_dt else 0.0

    age_0 = 37.0 if div_str in ("Light Heavyweight", "Heavyweight") else 35.0
    age_pen = 0.0
    if age is not None and age > age_0:
        da = age - age_0
        age_pen = 8.5 * da + 1.85 * (da ** 2)

    lay_pen = 0.0
    if inact_m > 14.0:
        if inact_m <= 24.0:
            lay_pen = 2.5 * (inact_m - 14.0)
        else:
            lay_pen = min(220.0, 25.0 + 4.2 * (inact_m - 24.0))

    return age, inact_m, round(min(550.0, age_pen + lay_pen), 1)


def run_damage(fights):
    acc = defaultdict(lambda: {"sl": 0.0, "sa": 0.0, "kd": 0.0, "ka": 0.0, "fs": 0,
                               "ha": 0.0, "gs": 0.0, "sb": 0.0, "ct": 0.0, "kol": 0, "last_ko": "",
                               "leg": 0.0, "mn": 0.0, "t_st": 0.0})
    tot_sl = tot_kd = tot_gs = tot_ct = 0.0
    for f in fights:
        T = f.get("totals")
        if not T or not T.get("a") or not T.get("b"):
            continue
        G = f.get("sig") or {}
        mn = fight_minutes(f)
        ca = seconds(T["a"].get("Ctrl")) / 60.0
        cb = seconds(T["b"].get("Ctrl")) / 60.0
        t_st = max(0.5, mn - 0.85 * (ca + cb)) if mn else 0.5
        is_ko = klass(f.get("method"))[0] == "ko"
        for me, op, i in (("a", "b", f["a"]["id"]), ("b", "a", f["b"]["id"])):
            sl, sa = num(T[me].get("Sig. str.")), num(T[op].get("Sig. str."))
            kd, ka = num(T[me].get("KD")), num(T[op].get("KD"))
            sb = num(T[me].get("Sub. att"))
            ct = seconds(T[me].get("Ctrl"))
            gs = num((G.get(me) or {}).get("Ground"))
            leg = num((G.get(me) or {}).get("Leg"))
            ha = num((G.get(op) or {}).get("Head"))
            x = acc[i]
            x["sl"] += sl; x["sa"] += sa; x["kd"] += kd; x["ka"] += ka; x["fs"] += 1
            x["ha"] += ha; x["gs"] += gs; x["sb"] += sb; x["ct"] += ct
            x["leg"] += leg; x["mn"] += mn; x["t_st"] += t_st
            if is_ko and f.get("res") == op:
                x["kol"] += 1
                x["last_ko"] = f["date"]
            tot_sl += sl
            tot_kd += kd
            tot_gs += gs + 4.0 * sb
            tot_ct += ct / 60.0
    p0 = tot_kd / tot_sl if tot_sl else 0.0       # knockdowns por golpe significativo, média da UFC
    g_gt = tot_gs / tot_ct if tot_ct else 2.5     # ações de dano/finalização por minuto de controle no solo
    return acc, p0, g_gt


# ---------- 3) benchmarks por divisão ----------
def run_benchmarks(fights):
    agg = defaultdict(lambda: {"n": 0, "m": [0] * 4, "r1": 0, "min": 0.0, "nmin": 0, "kd": 0.0, "sl": 0.0,
                               "td": 0.0, "ns": 0, "du": 0, "ds": 0, "dm": 0})
    for f in fights:
        if f["res"] == "draw":
            continue
        kind, sub = klass(f.get("method"))
        for key in (f["div"], "ALL"):
            g = agg[key]
            g["n"] += 1
            g["m"][KEYS.index(kind)] += 1
            if kind in ("ko", "sub") and str(f.get("round")) == "1":
                g["r1"] += 1
            if kind == "dec":
                g["du" if sub == "unanimous" else "ds" if sub == "split" else "dm"] += 1
            mn = fight_minutes(f)
            if mn:
                g["min"] += mn; g["nmin"] += 1
            T = f.get("totals")
            if T and T.get("a") and T.get("b"):
                g["ns"] += 1
                for s in "ab":
                    g["kd"] += num(T[s].get("KD"))
                    g["sl"] += num(T[s].get("Sig. str."))
                    g["td"] += num(T[s].get("Td"))
    out = {}
    for k, g in agg.items():
        n = g["n"] or 1
        decs = (g["du"] + g["ds"] + g["dm"]) or 1
        out[k] = {"n": g["n"], "m": [round(x / n, 4) for x in g["m"]], "r1": round(g["r1"] / n, 4),
                  "min": r1(g["min"] / g["nmin"], 2) if g["nmin"] else None,
                  "kd": r1(g["kd"] / g["ns"], 3) if g["ns"] else None,
                  "sl": r1(g["sl"] / g["ns"], 1) if g["ns"] else None,
                  "td": r1(g["td"] / g["ns"], 2) if g["ns"] else None,
                  "dec": [round(g["du"] / decs, 3), round(g["ds"] / decs, 3), round(g["dm"] / decs, 3)]}
    return out


# ---------- 4) checagem de decisões: o resultado oficial bate com os números? ----------
DEC_NAMES = ["sig", "tot", "td", "kd", "ctrl", "sub", "led_sig", "led_ctrl"]
CLS_CUTS = (0.60, 0.35, 0.15)     # P(resultado oficial | números): >=.60 coerente, >=.35 apertada, >=.15 questionável, abaixo disso: possível roubo
FOLDS = 3


def sgn(x):
    return (x > 0) - (x < 0)


def round_pairs(f):
    """Estatísticas round a round (A, B). Sem dados por round, usa os totais da luta como um bloco só."""
    rows = [(r["a"], r["b"]) for r in ((f.get("rounds") or {}).get("totals") or []) if r.get("a") and r.get("b")]
    T = f.get("totals")
    if not rows and T and T.get("a") and T.get("b"):
        rows = [(T["a"], T["b"])]
    return rows


def round_vec(a, b):
    """Diferenças A menos B de UM round. A soma desses vetores é o vetor da luta: o modelo decompõe por round."""
    sig = num(a.get("Sig. str.")) - num(b.get("Sig. str."))
    ctl = (seconds(a.get("Ctrl")) - seconds(b.get("Ctrl"))) / 60.0
    return [sig / 10.0, (num(a.get("Total str.")) - num(b.get("Total str."))) / 10.0,
            num(a.get("Td")) - num(b.get("Td")), num(a.get("KD")) - num(b.get("KD")), ctl,
            num(a.get("Sub. att")) - num(b.get("Sub. att")), float(sgn(sig)), float(sgn(ctl)) if abs(ctl) >= 0.5 else 0.0]


def judge_scores(detail):
    out = []
    for x, y in re.findall(r"(\d{2})\s*-\s*(\d{2})", detail or ""):
        x, y = int(x), int(y)
        if 20 <= x <= 50 and 20 <= y <= 50 and abs(x - y) <= 5:
            out.append((x, y))
    return out


def judge_order(fights):
    """Descobre se os placares dos juízes vêm na ordem dos lutadores listados ou com o vencedor primeiro."""
    listed = winner_first = n = 0
    for f in fights:
        kind, sub = klass(f.get("method"))
        if kind != "dec" or sub != "unanimous" or f["res"] not in ("a", "b"):
            continue
        sc = judge_scores(f.get("detail"))
        if len(sc) < 2:
            continue
        n += 1
        listed += all(((x - y) if f["res"] == "a" else (y - x)) > 0 for x, y in sc)
        winner_first += all(x > y for x, y in sc)
    return ("winner_first" if winner_first > listed else "listed"), listed, winner_first, n


def inv(M):
    n = len(M)
    A = [list(row) + [1.0 if i == j else 0.0 for j in range(n)] for i, row in enumerate(M)]
    for i in range(n):
        p = max(range(i, n), key=lambda r: abs(A[r][i]))
        A[i], A[p] = A[p], A[i]
        d = A[i][i] or 1e-12
        A[i] = [v / d for v in A[i]]
        for r in range(n):
            if r != i and A[r][i]:
                f = A[r][i]
                A[r] = [a - f * b for a, b in zip(A[r], A[i])]
    return [row[n:] for row in A]


def fit_lr(X, y, lam=1.0, max_iter=18):
    """Regressão logística ridge (Newton), variáveis padronizadas. Sem dependências.

    max_iter=18 (com parada antecipada por convergência): 3 iterações
    deixavam coeficientes longe do ótimo em amostras grandes/separáveis.
    X/y vazios ou desalinhados são erro explícito, nunca modelo zerado
    silencioso (foi assim que o prior do WPA virou p=0,5/ln2)."""
    if not X or not y or len(X) != len(y):
        raise ValueError(f"fit_lr: X/y vazios ou desalinhados (len(X)={len(X)}, len(y)={len(y)})")
    n, k = len(X), len(X[0])
    if k == 0 or any(len(x) != k for x in X):
        raise ValueError("fit_lr: linhas de X com larguras inconsistentes")
    sd = [math.sqrt(sum(x[j] ** 2 for x in X) / n) or 1.0 for j in range(k)]
    Z = [[x[j] / sd[j] for j in range(k)] for x in X]
    b, H = [0.0] * k, None
    exp = math.exp
    rng_k = range(k)
    for _ in range(max_iter):
        g = [0.0] * k
        H = [[0.0] * k for _ in rng_k]
        for z, t in zip(Z, y):
            s = sum(bj * zj for bj, zj in zip(b, z))
            if s > 30.0:
                s = 30.0
            elif s < -30.0:
                s = -30.0
            p = 1.0 / (1.0 + exp(-s))
            w = p * (1.0 - p)
            err = t - p
            for j in rng_k:
                zj = z[j]
                g[j] += err * zj
                wz = w * zj
                Hj = H[j]
                for l in range(j + 1):
                    Hj[l] += wz * z[l]
        for j in rng_k:
            g[j] -= lam * b[j]
            H[j][j] += lam
            for l in range(j):
                H[l][j] = H[j][l]
        Hi = inv(H)
        d = [sum(Hi[j][l] * g[l] for l in rng_k) for j in rng_k]
        b = [bj + dj for bj, dj in zip(b, d)]
        if max(abs(v) for v in d) < 5e-4:
            break
    Hi = inv(H)
    return {"b": b, "sd": sd, "se": [math.sqrt(max(Hi[j][j], 0.0)) for j in rng_k]}


def lr_logit(m, x):
    return sum(bj * xj / sj for bj, xj, sj in zip(m["b"], x, m["sd"]))


def sig_(z):
    return 1.0 / (1.0 + math.exp(-max(-30.0, min(30.0, z))))


DEC_GROUPS = {"strike": [0, 1, 6], "grap": [2, 4, 7], "sub": [5], "kd": [3]}


def temporal_folds(n, folds=FOLDS):
    """Fold de cada item (já em ordem cronológica) em blocos temporais contíguos.

    Substitui o hash aleatório (crc32 % FOLDS), que misturava eras no treino
    e no teste e escondia deriva temporal do modelo. Blocos quase iguais:
    os primeiros `n % folds` blocos levam um item a mais. Ressalva: é CV
    bloqueada, não walk-forward — o modelo do bloco k treina nos demais
    blocos (incl. posteriores); serve para comparar/importância sem o
    vazamento de vizinhos temporais do hash, não como backtest puro."""
    if n <= 0 or folds <= 0:
        return []
    base, extra = divmod(n, folds)
    out = []
    for k in range(folds):
        out.extend([k] * (base + (1 if k < extra else 0)))
    return out


def cv_logloss(rows, drop=()):
    """Log-loss FORA DO FOLD sem as variáveis em `drop` (importância por grupo).

    Para cada fold, treina nos outros folds e avalia só no fold retido —
    comparável ao ll fora do fold do modelo completo. (Antes treinava e
    avaliava nas mesmas linhas: importância otimista/incomparável.)"""
    if not rows:
        raise ValueError("cv_logloss: rows vazio")
    keep = [j for j in range(len(rows[0]["x"])) if j not in drop]
    if not keep:
        raise ValueError("cv_logloss: drop remove todas as variáveis")
    tot, n_eval = 0.0, 0
    for k in sorted({r["fold"] for r in rows}):
        train = [r for r in rows if r["fold"] != k]
        test = [r for r in rows if r["fold"] == k]
        if not train or not test:
            continue
        m = fit_lr([[r["x"][j] for j in keep] for r in train], [r["y"] for r in train])
        for r in test:
            p = sig_(lr_logit(m, [r["x"][j] for j in keep]))
            tot -= math.log(max(p if r["y"] == 1.0 else 1.0 - p, 1e-6))
            n_eval += 1
    if not n_eval:
        raise ValueError("cv_logloss: nenhum fold avaliável (fold único?)")
    return tot / n_eval


def run_decisions(fights):
    rows = []
    for f in fights:
        kind, sub = klass(f.get("method"))
        if kind != "dec" or f["res"] not in ("a", "b"):
            continue
        rp = round_pairs(f)
        if not rp:
            continue
        vs = [round_vec(a, b) for a, b in rp]
        fl = zlib.crc32(f["id"].encode()) & 1
        sign = -1.0 if fl else 1.0
        x = [sign * sum(v[j] for v in vs) for j in range(len(DEC_NAMES))]
        subj_won = (f["res"] == "a") != bool(fl)
        rows.append({"id": f["id"], "x": x, "y": 1.0 if subj_won else 0.0, "rv": [[sign * c for c in v] for v in vs],
                     "date": f.get("date") or "", "sub": sub, "f": f, "sj": subj_won})
    if len(rows) < 300:
        return None
    # Folds temporais (blocos cronológicos contíguos), não hash aleatório.
    rows.sort(key=lambda r: (r["date"], r["id"]))
    for r, k in zip(rows, temporal_folds(len(rows), FOLDS)):
        r["fold"] = k
    full = fit_lr([r["x"] for r in rows], [r["y"] for r in rows])
    models = [fit_lr([r["x"] for r in rows if r["fold"] != k], [r["y"] for r in rows if r["fold"] != k]) for k in range(FOLDS)]
    order, n_listed, n_wf, n_un = judge_order(fights)
    out, cnt = {}, Counter()
    agree, ll, by = 0, 0.0, defaultdict(lambda: [0, 0])
    for r in rows:
        m = models[r["fold"]]
        p = sig_(lr_logit(m, r["x"]))
        po = p if r["y"] == 1.0 else 1.0 - p
        cls = 0 if po >= CLS_CUTS[0] else 1 if po >= CLS_CUTS[1] else 2 if po >= CLS_CUTS[2] else 3
        cnt[cls] += 1
        agree += po > 0.5
        ll -= math.log(max(po, 1e-6))
        by[r["sub"]][0] += po > 0.5
        by[r["sub"]][1] += 1
        flip = 1.0 if r["sj"] else -1.0
        rs = [round(flip * lr_logit(m, v), 2) for v in r["rv"]]
        f = r["f"]
        sc = judge_scores(f.get("detail"))
        if sc and order == "listed" and f["res"] == "b":
            sc = [(y, x) for x, y in sc]
        out[r["id"]] = [round(po, 3), cls, (r["sub"] or "unanimous")[0], ",".join(f"{x}-{y}" for x, y in sc), rs]
    n = len(rows)
    model = {"n": n, "acc": round(agree / n, 4), "ll": round(ll / n, 4),
             "acc_by": {k: [round(v[0] / v[1], 4), v[1]] for k, v in by.items()},
             "classes": [cnt[i] for i in range(4)], "cuts": list(CLS_CUTS), "folds": FOLDS,
             "fold_scheme": "temporal_blocks", "names": DEC_NAMES,
             "judge_order": order, "judge_check": [n_listed, n_wf, n_un],
             "imp": {g: round(cv_logloss(rows, ix) - ll / n, 4) for g, ix in DEC_GROUPS.items()},
             "b": [round(full["b"][j] / full["sd"][j], 4) for j in range(len(DEC_NAMES))],
             "se": [round(full["se"][j] / full["sd"][j], 4) for j in range(len(DEC_NAMES))]}
    return {"v": 1, "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"), "model": model, "fights": out}


# ---------- 5) probabilidade de vitória AO VIVO (round a round) ----------
LIVE_NAMES = ["prior", "sig", "tot", "td", "kd", "ctrl", "sub"]


def run_live(fights, pre):
    items = []
    for f in fights:
        if f["res"] not in ("a", "b") or f["id"] not in pre:
            continue
        rp = [(r["a"], r["b"]) for r in ((f.get("rounds") or {}).get("totals") or []) if r.get("a") and r.get("b")]
        if not rp:
            continue
        kind, _ = klass(f.get("method"))
        vs = [round_vec(a, b)[:6] for a, b in rp]
        last = len(vs) if kind == "dec" else len(vs) - 1
        fl = zlib.crc32(f["id"].encode()) & 1
        sign = -1.0 if fl else 1.0
        ea, eb = pre[f["id"]]
        prior = sign * (ea - eb) / 400.0
        won = (f["res"] == "a") != bool(fl)
        cum, rows = [0.0] * 6, []
        for r in range(1, last + 1):
            cum = [c + sign * v for c, v in zip(cum, vs[r - 1])]
            rows.append([prior] + cum[:])
        items.append({"id": f["id"], "prior": prior, "y": 1.0 if won else 0.0, "rows": rows, "fold": zlib.crc32(f["id"].encode()) % FOLDS})
    if len(items) < 300:
        return None
    # Prior (só Elo pré-luta) fora do fold: X e y vêm dos MESMOS itens de
    # treino. (Bug anterior: o y era filtrado por `it_fold != k` com
    # it_fold == k, ou seja, vetor y vazio -> coeficiente 0, p=0,5 sempre
    # e ll0 = ln(2) = 0,6931 em todos os grupos.)
    m0 = [fit_lr([[i["prior"]] for i in items if i["fold"] != k],
                 [i["y"] for i in items if i["fold"] != k])
          for k in range(FOLDS)]
    groups = {}
    for i in items:
        for r, x in enumerate(i["rows"], 1):
            groups.setdefault(min(r, 4), []).append((i, x))
    mg = {g: [fit_lr([x for it, x in rows if it["fold"] != k], [it["y"] for it, x in rows if it["fold"] != k]) for k in range(FOLDS)]
          for g, rows in groups.items() if len(rows) >= 150}
    out, gstats, lows = {}, [], []
    for it in items:
        p0 = sig_(lr_logit(m0[it["fold"]], [it["prior"]]))
        seq = [p0 if it["y"] == 1.0 else 1 - p0]
        for r, x in enumerate(it["rows"], 1):
            g = min(r, 4)
            if g not in mg:
                break
            p = sig_(lr_logit(mg[g][it["fold"]], x))
            seq.append(p if it["y"] == 1.0 else 1 - p)
        seq = [min(0.995, max(0.005, v)) for v in seq]
        out[it["id"]] = [round(v, 3) for v in seq]
        if len(seq) > 1:
            lows.append((min(seq[1:]), it["id"], 1 + seq[1:].index(min(seq[1:]))))
    for g in sorted(groups):
        if g not in mg:
            continue
        n = ll0 = ll = 0
        for it, x in groups[g]:
            p = sig_(lr_logit(mg[g][it["fold"]], x))
            q = sig_(lr_logit(m0[it["fold"]], [it["prior"]]))
            ll -= math.log(max(p if it["y"] == 1.0 else 1 - p, 1e-6))
            ll0 -= math.log(max(q if it["y"] == 1.0 else 1 - q, 1e-6))
            n += 1
        gstats.append({"g": g, "n": n, "ll0": round(ll0 / n, 4), "ll": round(ll / n, 4)})
    lows.sort()
    return {"v": 1, "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "model": {"n": len(items), "groups": gstats, "names": LIVE_NAMES},
            "comebacks": [[i, round(p, 3), r] for p, i, r in lows[:60]], "fights": out}


# ---------- 6) cards de atributos científicos (Z-Score + SoS + Gatekeeping de Título) ----------
CARD_MIN_FIGHTS, CARD_MIN_MIN = 1, 0.0   # 1 luta basta: o encolhimento bayesiano puxa amostra curta para a média
# Pesos internos de cada atributo:
# tro: [volume_por_min (2), precisao (1.2), kd_rate (0.8)]
# def: [def_str (1.5), -sapm (1.2), def_td (1.2), -kas_queixo (1.5)]
# lut: [td_por_15m (1.5), td_acc (1.0), tempo_controle (1.5)]
# sub: [sub_att_15m (1.0), sub_win_rate (1.8)]
# peg: [ks_letalidade (1.8), ko_win_rate (1.2)]
# car: [ritmo_r3_vs_r1 (1.5), duracao_media (0.8)]
CARD_W = {
    "tro": [2.0, 1.2, 0.8],
    "def": [1.5, 1.2, 1.2, 1.5],
    "lut": [1.5, 1.0, 1.5],
    "sub": [1.0, 1.8],
    "peg": [1.8, 1.2],
    "car": [1.5, 0.8],
}


def att_of(v):
    if not v:
        return 0.0
    s = str(v)
    if "of " not in s:
        return 0.0
    try:
        return float(s.partition("of ")[2].strip().partition(" ")[0])
    except ValueError:
        return 0.0


def z_to_fifa_rating(z, sos_adj=0.0, low=48.0, high=98.0, k=0.72):
    """Converte Z-Score + ajuste de Nível de Oposição (SoS) em nota estilo FIFA/EA UFC (48 a 98).
    Z = 0.0 -> ~73 | Z = +1.0 -> ~82 | Z = +2.0 -> ~89 | Z = +3.0 -> ~94+"""
    z_eff = max(-3.5, min(3.8, z + sos_adj))
    p = 1.0 / (1.0 + math.exp(-k * (z_eff - 0.15)))
    return int(round(low + p * (high - low)))


def run_cards(fights, fighters):
    A = defaultdict(lambda: defaultdict(float))
    for f in fights:
        T = f.get("totals")
        if not T or not T.get("a") or not T.get("b"):
            continue
        mn = fight_minutes(f)
        if not mn:
            continue
        rp = [(r["a"], r["b"]) for r in ((f.get("rounds") or {}).get("totals") or []) if r.get("a") and r.get("b")]
        full = klass(f.get("method"))[0] == "dec"
        done = rp if full else rp[:-1]                          # só rounds completos entram no cardio
        for me, op, i in (("a", "b", f["a"]["id"]), ("b", "a", f["b"]["id"])):
            x, a, o = A[i], T[me], T[op]
            x["mn"] += mn
            x["fs"] += 1
            x["sl"] += num(a.get("Sig. str.")); x["sat"] += att_of(a.get("Sig. str."))
            x["sa"] += num(o.get("Sig. str.")); x["oat"] += att_of(o.get("Sig. str."))
            x["tl"] += num(a.get("Td")); x["ta"] += att_of(a.get("Td"))
            x["otl"] += num(o.get("Td")); x["ota"] += att_of(o.get("Td"))
            x["ct"] += seconds(a.get("Ctrl")); x["sb"] += num(a.get("Sub. att"))
            if len(done) >= 3:
                x["c1"] += num(done[0][0 if me == "a" else 1].get("Sig. str.")); x["n1"] += 1
                late = [num(r[0 if me == "a" else 1].get("Sig. str.")) for r in done[2:]]
                x["c3"] += sum(late); x["n3"] += len(late)
    tot = defaultdict(float)
    for x in A.values():
        for k, v in x.items():
            tot[k] += v
    if not tot["mn"] or not tot["sat"]:
        return None
    K = 25.0  # Maior encolhimento Bayesiano para evitar extremos com pouca minutagem
    g_sl, g_acc = tot["sl"] / tot["mn"], tot["sl"] / tot["sat"]
    g_tl, g_ta = tot["tl"] / tot["mn"], tot["tl"] / max(tot["ta"], 1)
    g_ct, g_sb = tot["ct"] / 60.0 / tot["mn"], tot["sb"] / tot["mn"]
    g_dur = tot["mn"] / max(tot["fs"], 1)

    met = {}
    for i, x in A.items():
        f = fighters.get(i)
        if not f or f["n"] < CARD_MIN_FIGHTS or x["mn"] <= CARD_MIN_MIN or "ks" not in f:
            continue
        mn = x["mn"]
        sh = lambda v, g, k=K: (v + g * k) / (mn + k)
        card = lambda v, att, g, k: (v + g * k) / (att + k)
        ratio = ((x["c3"] / x["n3"]) / (x["c1"] / x["n1"])) if x["n3"] >= 2 and x["c1"] > 0 else 1.0
        ratio = (ratio * x["n3"] + 1.0 * 4) / (x["n3"] + 4)
        avg_dur = (mn + g_dur * 4) / (x["fs"] + 4)
        wins = sum(f["w"])
        ko_rate = (f["w"][0] + 0.8) / (wins + 6)
        sub_rate = (f["w"][1] + 0.6) / (wins + 6)
        opa_s = f.get("opa_s", 0.0)
        opa_d = f.get("opa_d", 0.0)
        opa_g = f.get("opa_g", 0.0)
        opa_td = f.get("opa_td", 0.0)
        stam = f.get("stam", ratio)

        met[i] = {
            "tro": [sh(x["sl"], g_sl) + 0.65 * opa_s, card(x["sl"], x["sat"], g_acc, 70), f["ks"]],
            "def": [1 - card(x["sa"], x["oat"], g_acc, 70) + 0.04 * opa_d, -sh(x["sa"], g_sl) + 0.55 * opa_d, 1 - card(x["otl"], x["ota"], g_ta, 10) + 0.03 * opa_td, -f["kas"]],
            "lut": [15 * sh(x["tl"], g_tl) + 0.45 * opa_g, card(x["tl"], x["ta"], g_ta, 10), sh(x["ct"] / 60.0, g_ct)],
            "sub": [15 * sh(x["sb"], g_sb), sub_rate],
            "peg": [f["ks"], ko_rate],
            "car": [0.65 * stam + 0.35 * ratio, avg_dur],
        }

    groups = defaultdict(list)
    for i in met:
        groups[fighters[i].get("div_main", fighters[i]["div"])].append(i)
    big = {d: ids for d, ids in groups.items() if len(ids) >= 12}
    pools = {i: (d if d in big else "ALL") for d, ids in groups.items() for i in ids}
    members = defaultdict(list)
    for i, d in pools.items():
        members[d].append(i)

    raw = {}
    for d, ids in members.items():
        # Pool "ALL" (divisões pequenas): o z-score usa a população inteira
        # como referência, mas a atribuição abaixo é SÓ de quem pertence ao
        # pool. Antes, a passagem ALL sobrescrevia raw[] de todos os
        # lutadores (inclusive divisionais) se rodasse depois deles — o
        # resultado dependia da ordem de inserção dos pools.
        if d == "ALL":
            ids = list(met)
        z = {}
        for key in ("tro", "def", "lut", "sub", "peg", "car"):
            cols = []
            for j in range(len(met[ids[0]][key])):
                vals = [met[i][key][j] for i in ids]
                mu = sum(vals) / len(vals)
                sd = math.sqrt(sum((v - mu) ** 2 for v in vals) / len(vals)) or 1.0
                cols.append([(v - mu) / sd for v in vals])
            wt = CARD_W[key]
            z[key] = [sum(w * c[k] for w, c in zip(wt, cols)) / sum(wt) for k in range(len(ids))]

        for k, i in enumerate(ids):
            if pools[i] != d:
                continue
            f = fighters[i]
            elo_cur = f["e"]
            elo_pk = f["pk"]
            opp_elo = f.get("opp") or BASE
            qw_elo = f.get("qw") or opp_elo
            tw = f.get("tw", 0)
            tf = f.get("tf", 0)

            # Ajuste científico de Força de Calendário (SoS):
            # Quem enfrenta oponentes com média > 1540 ganha bônus nos atributos; < 1490 sofre desconto
            sos_adj = max(-0.45, min(0.55, (opp_elo - 1510.0) / 110.0)) + max(-0.20, min(0.35, (elo_cur - 1520.0) / 350.0))

            tro = z_to_fifa_rating(z["tro"][k], sos_adj * 0.85)
            dfn = z_to_fifa_rating(z["def"][k], sos_adj * 0.80)
            lut = z_to_fifa_rating(z["lut"][k], sos_adj * 0.85)
            sub = z_to_fifa_rating(z["sub"][k], sos_adj * 0.75)
            peg = z_to_fifa_rating(z["peg"][k], sos_adj * 0.80)
            car = z_to_fifa_rating(z["car"][k], sos_adj * 0.60)

            # ----- Overall (OVR): 1ª passagem, nota BRUTA em escala livre -----
            # A nota final só é fechada depois, quando toda a população já foi pontuada
            # (ver calibrate_ovr): assim o intervalo 48-98 é sempre ocupado por inteiro.

            # 1) Nota Técnica ponderando as especialidades (impede que striker puro ou grappler puro seja punido)
            s_attrs = sorted([tro, dfn, lut, sub, peg, car], reverse=True)
            tech_ovr = (0.30 * s_attrs[0] + 0.25 * s_attrs[1] + 0.20 * s_attrs[2] +
                        0.12 * s_attrs[3] + 0.08 * s_attrs[4] + 0.05 * s_attrs[5])

            # 2) Dominância/ELO: posição RELATIVA na população, não limiares absolutos.
            #    (o ELO de pico real do acervo chega a ~1820, então cortes fixos de
            #     1780/1830 eram inalcançáveis e achatavam todo mundo no mesmo valor)
            elo_comp = 0.50 * elo_cur + 0.30 * elo_pk + 0.20 * qw_elo

            # 3) Currículo em disputas de cinturão, com retorno decrescente
            title_bonus = TITLE_CAP * (1.0 - math.exp(-TITLE_RATE * tw)) + (0.8 if tf > 0 and tw == 0 else 0.0)

            raw[i] = {"tech": tech_ovr, "elo_comp": elo_comp, "pk": elo_pk,
                      "title": title_bonus, "n": f["n"], "attrs": [tro, dfn, lut, sub, peg, car], "d": d,
                      "divs": [x[0] for x in f.get("divs", []) if x[0] not in NONSTD and (x[1] >= 4 or (len(x) > 7 and x[7] >= 30 and x[1] / max(f["n"], 1) >= 0.4) or x[0] == f.get("div_main"))] or [f["div"]]}

    return calibrate_ovr(raw)


# ---------- 6b) Calibração do OVR na população inteira ----------
# Sem isto o OVR vira um amontoado: as notas brutas ficam num intervalo estreito e
# qualquer teto/piso fixo cola dezenas de lutadores no MESMO número. Aqui a nota
# bruta é convertida em posição percentil e a posição é esticada por uma normal,
# o que garante: (a) intervalo completo OVR_LOW..OVR_HIGH, (b) poucos no topo e
# poucos no fundo, muitos no meio, (c) nenhum buraco na escala.
OVR_LOW, OVR_HIGH = 48, 98
OVR_MU, OVR_SD = 72.0, 8.2        # centro e dispersão da curva final
W_TECH, W_ELO = 0.42, 0.53        # peso da nota técnica e da dominância
TITLE_CAP, TITLE_RATE = 6.0, 0.55  # bônus máximo de cinturão e velocidade de saturação
LEGACY_BONUS = 3.5                # prêmio para o pico de ELO no topo 10% histórico
PRIOR_N = 4                       # lutas-fantasma: puxa cartel curto para a média
PROVISIONAL_N = 4                 # abaixo disso o card é marcado como provisório na interface


def _ranker(values):
    """Devolve f(v) = percentil de v na população (média entre empates)."""
    s = sorted(values)
    n = float(len(s)) or 1.0
    def rank(v):
        return (bisect.bisect_left(s, v) + bisect.bisect_right(s, v)) / (2.0 * n)
    return rank


def _probit(p):
    """Inversa da normal padrão (algoritmo de Acklam). Converte percentil em z."""
    p = min(1.0 - 1e-6, max(1e-6, p))
    a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
         1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00]
    b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
         6.680131188771972e+01, -1.328068155288572e+01]
    c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
         -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00]
    d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00]
    lo = 0.02425
    if p < lo:
        q = math.sqrt(-2 * math.log(p))
        return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1)
    if p > 1 - lo:
        q = math.sqrt(-2 * math.log(1 - p))
        return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1)
    q, r = p - 0.5, (p - 0.5) ** 2
    return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1)


def calibrate_ovr(raw):
    """2ª passagem: nota bruta -> percentil -> OVR final na escala 48-98."""
    if not raw:
        return None
    ids = list(raw)
    p_elo = _ranker([raw[i]["elo_comp"] for i in ids])
    p_pk = _ranker([raw[i]["pk"] for i in ids])

    score = {}
    for i in ids:
        r = raw[i]
        # dominância já na escala da nota (percentil esticado sobre o intervalo)
        elo_ovr = OVR_LOW + (OVR_HIGH - OVR_LOW) * p_elo(r["elo_comp"])
        # prêmio de legado: só para quem esteve no topo 10% de pico histórico
        legacy = LEGACY_BONUS * max(0.0, p_pk(r["pk"]) - 0.90) / 0.10
        s = W_TECH * r["tech"] + W_ELO * elo_ovr + r["title"] + legacy
        # encolhimento por amostra: cartel curto não ocupa extremo da escala
        score[i] = (s * r["n"] + OVR_MU * PRIOR_N) / (r["n"] + PRIOR_N)

    p_score = _ranker(list(score.values()))
    out = {}
    for i in ids:
        v = OVR_MU + OVR_SD * _probit(p_score(score[i]))
        ovr = int(round(min(float(OVR_HIGH), max(float(OVR_LOW), v))))
        # [ovr, 6 atributos, grupo de comparação, nº de lutas UFC, divisões (atual primeiro)]
        out[i] = [ovr, *raw[i]["attrs"], raw[i]["d"], raw[i]["n"], raw[i]["divs"]]

    vals = [v[0] for v in out.values()]
    return {"v": 3, "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "names": ["ovr", "tro", "def", "lut", "sub", "peg", "car", "pool", "n", "divs"],
            "min_fights": CARD_MIN_FIGHTS, "provisional_below": PROVISIONAL_N,
            "ovr_scale": {"low": OVR_LOW, "high": OVR_HIGH, "mu": OVR_MU, "sd": OVR_SD,
                          "w_tech": W_TECH, "w_elo": W_ELO, "title_cap": TITLE_CAP,
                          "observed": [min(vals), max(vals)], "n": len(vals)},
            "cards": out}


# ---------- 6c) Estimativa pré-UFC para quem ainda não tem luta no UFC ----------
# Sem luta no UFC não há estatística de golpes/quedas, então não existe OVR de verdade.
# Para não deixar o estreante em branco, o card recebe uma ESTIMATIVA transparente:
# parte do OVR típico de quem tem 1-2 lutas no UFC e ajusta pelo cartel profissional
# (taxa de vitória encolhida e experiência). Sempre marcada como "EST" na interface.
REC_RE = re.compile(r"(\d+)\s*-\s*(\d+)(?:\s*-\s*(\d+))?")


def parse_record(rec):
    m = REC_RE.search(str(rec or ""))
    return (int(m.group(1)), int(m.group(2)), int(m.group(3) or 0)) if m else None


def estimate_debuts(cards, analytics_fighters):
    fp = DATA / "fighters.json"
    if not fp.exists() or not cards:
        return {}
    people = json.loads(fp.read_text("utf-8"))
    early = sorted(v[0] for v in cards.values() if len(v) > 8 and v[8] is not None and v[8] <= 2)
    base = early[len(early) // 2] if len(early) >= 20 else 66
    est = {}
    for p in people:
        i = p.get("id")
        if not i or i in cards or (analytics_fighters.get(i) or {}).get("n"):
            continue
        r = parse_record(p.get("record"))
        if not r:
            continue
        w, l, d = r
        wr = (w + 2.0) / (w + l + 4.0)              # taxa de vitória encolhida (2 V + 2 D fantasmas)
        exp = w + l + d
        v = base + 10.0 * (wr - 0.75) + max(-3.0, min(3.0, (exp - 12) * 0.3))
        ovr = int(round(max(OVR_LOW + 4, min(base + 6, v))))
        prior = round(BASE + max(-40.0, min(40.0, 150.0 * (wr - 0.75))), 1)   # nota-base para a probabilidade
        est[i] = [ovr, w, l, d, prior]
    return est


# ---------- 7) validação estatística do motor (Brier Score, Log-Loss e Calibração) ----------
def run_validation(fights, pre_elo):
    """Avalia o poder preditivo fora da amostra do ELO pré-luta (sem data leakage)."""
    brier = logloss = acc = n = 0
    bins = defaultdict(lambda: [0, 0.0, 0.0])  # decil -> [count, sum_pred, sum_actual]
    for f in fights:
        if f["res"] not in ("a", "b") or f["id"] not in pre_elo:
            continue
        ea, eb = pre_elo[f["id"]]
        if ea == BASE and eb == BASE:
            continue  # ignora lutas entre dois estreantes absolutos sem histórico
        fl = zlib.crc32(f["id"].encode()) & 1
        if fl:
            ea, eb = eb, ea
            y = 1.0 if f["res"] == "b" else 0.0
        else:
            y = 1.0 if f["res"] == "a" else 0.0
        p_a = 1.0 / (1.0 + 10 ** ((eb - ea) / 400.0))
        brier += (p_a - y) ** 2
        p_clip = min(0.999, max(0.001, p_a))
        logloss -= y * math.log(p_clip) + (1.0 - y) * math.log(1.0 - p_clip)
        if p_a != 0.5:
            acc += (p_a > 0.5) == (y == 1.0)
        b_idx = min(9, int(p_a * 10))
        bins[b_idx][0] += 1
        bins[b_idx][1] += p_a
        bins[b_idx][2] += y
        n += 1
    if not n:
        return None
    cal = []
    for k in range(10):
        cnt, sp, sy = bins[k]
        if cnt:
            cal.append({"bin": k, "n": cnt, "pred": round(sp / cnt, 4), "obs": round(sy / cnt, 4)})
    return {
        "v": 1,
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "elo_eval": {
            "n_fights": n,
            "accuracy": round(acc / n, 4),
            "brier_score": round(brier / n, 4),
            "log_loss": round(logloss / n, 4),
            "calibration": cal
        }
    }


# ---------- 8) Matriz Estilo vs Estilo, Tendências de Árbitros, Viés de Casa e Risco de Corte ----------
def _classify_style(f):
    if not f or f.get("n", 0) < 3:
        return None
    wins = sum(f.get("w") or [0])
    opa_g = f.get("opa_g") or 0.0
    opa_s = f.get("opa_s") or 0.0
    opa_d = f.get("opa_d") or 0.0
    raw_s = f.get("raw_s") or 0.0
    dli = f.get("dli") or 100
    sub15 = f.get("sub15") or 0.0
    leg_m = f.get("leg_m") or 0.0
    ko_w = (f.get("w") or [0, 0, 0, 0])[0]
    sub_w = (f.get("w") or [0, 0, 0, 0])[1]
    if opa_g >= 1.10:
        return "wrestler"
    if (sub15 >= 1.25 and sub_w >= 2) or (wins >= 3 and sub_w / max(wins, 1) >= 0.45):
        return "sub"
    if dli >= 140 or (ko_w >= 3 and ko_w / max(wins, 1) >= 0.65):
        return "power"
    if opa_s >= 0.65 or raw_s >= 5.1:
        return "pressure"
    if opa_d >= 0.55 or leg_m >= 1.25:
        return "sniper"
    return "hybrid"


def run_styles_refs_home(fights, fighters, bio_map):
    # 1) Sequência atual (streak: +N vitórias seguidas, -N derrotas seguidas)
    streaks = defaultdict(int)
    for f in fights:
        res = f.get("res")
        if res not in ("a", "b"):
            continue
        ia, ib = f["a"]["id"], f["b"]["id"]
        w_id, l_id = (ia, ib) if res == "a" else (ib, ia)
        streaks[w_id] = streaks[w_id] + 1 if streaks[w_id] > 0 else 1
        streaks[l_id] = streaks[l_id] - 1 if streaks[l_id] < 0 else -1

    # 2) Classifica estilos e Cut Risk (0-100)
    for fid, row in fighters.items():
        st = streaks.get(fid, 0)
        row["strk"] = st
        sty = _classify_style(row)
        if sty:
            row["sty"] = sty
        # Cut Risk Score (relevante para lutadores ativos no roster fora do Top 15)
        cr = 10.0
        if st < 0:
            cr += min(55.0, abs(st) * 19.0)
        elif st >= 2:
            cr -= min(10.0, st * 3.5)
        age = row.get("age")
        if age and age >= 34:
            cr += min(22.0, (age - 33.0) * 3.2)
        if (row.get("fin") or 0.5) < 0.35 and st < 0:
            cr += 8.0
        if (row.get("whr_eff") or 1500) < 1480:
            cr += 10.0
        if (row.get("tw") or 0) > 0:
            cr -= 25.0
        row["cut_risk"] = int(round(max(2.0, min(98.0, cr))))

    # 3) Matriz Empírica Estilo vs Estilo
    sm_acc = defaultdict(lambda: defaultdict(lambda: [0, 0]))
    for f in fights:
        if f.get("res") not in ("a", "b"):
            continue
        sa = (fighters.get(f["a"]["id"]) or {}).get("sty")
        sb = (fighters.get(f["b"]["id"]) or {}).get("sty")
        if not sa or not sb or sa == sb:
            continue
        sm_acc[sa][sb][1] += 1
        sm_acc[sb][sa][1] += 1
        if f["res"] == "a":
            sm_acc[sa][sb][0] += 1
        else:
            sm_acc[sb][sa][0] += 1
    style_matrix = {
        s1: {s2: [v[0], v[1], round(v[0] / v[1], 4)] for s2, v in d2.items() if v[1] >= 15}
        for s1, d2 in sm_acc.items()
    }

    # 4) Tendências de Árbitros (Early vs Late Stoppage)
    ref_acc = defaultdict(lambda: [0, 0, 0, 0, 0])  # [n, ko, r1_ko, sub, dec]
    tot_n = tot_ko = 0
    for f in fights:
        if f.get("res") not in ("a", "b", "draw"):
            continue
        kind, _ = klass(f.get("method"))
        tot_n += 1
        if kind == "ko":
            tot_ko += 1
        rf = (f.get("ref") or "").strip()
        if not rf or rf == "--":
            continue
        x = ref_acc[rf]
        x[0] += 1
        if kind == "ko":
            x[1] += 1
            if str(f.get("round")) == "1":
                x[2] += 1
        elif kind == "sub":
            x[3] += 1
        elif kind == "dec":
            x[4] += 1
    lg_ko = tot_ko / max(tot_n, 1)
    referees = []
    for rf, x in ref_acc.items():
        if x[0] < 30:
            continue
        ko_p = x[1] / x[0]
        referees.append({
            "name": rf,
            "n": x[0],
            "ko": round(ko_p, 4),
            "r1_ko": round(x[2] / x[0], 4),
            "sub": round(x[3] / x[0], 4),
            "dec": round(x[4] / x[0], 4),
            "stop_idx": int(round(100.0 * ko_p / max(lg_ko, 0.01))),
        })
    referees.sort(key=lambda r: -r["n"])

    # 5) Viés de Casa em Decisões (Home-Country Judging Bias)
    ev_loc = {}
    ev_p = DATA / "events.json"
    if ev_p.exists():
        for ev in json.loads(ev_p.read_text("utf-8")):
            loc = (ev.get("location") or "").split(",")[-1].strip().lower()
            if loc:
                ev_loc[ev["id"]] = loc

    def _norm_ctry(c):
        c = (c or "").strip().lower()
        if c in ("usa", "united states", "united states of america", "us"):
            return "usa"
        if c in ("uk", "united kingdom", "england", "scotland", "wales", "northern ireland"):
            return "uk"
        return c

    hb = {"all": [0, 0], "split": [0, 0], "by_country": defaultdict(lambda: [0, 0])}
    for f in fights:
        if f.get("res") not in ("a", "b"):
            continue
        kind, sub = klass(f.get("method"))
        if kind != "dec":
            continue
        ec = _norm_ctry(ev_loc.get(f.get("ev"), ""))
        if not ec:
            continue
        ca = _norm_ctry((bio_map.get(f["a"]["id"]) or {}).get("country", ""))
        cb = _norm_ctry((bio_map.get(f["b"]["id"]) or {}).get("country", ""))
        if (ca == ec) == (cb == ec):
            continue  # ambos em casa ou ambos visitantes
        home_side = "a" if ca == ec else "b"
        won_home = 1 if f["res"] == home_side else 0
        hb["all"][0] += won_home
        hb["all"][1] += 1
        hb["by_country"][ec][0] += won_home
        hb["by_country"][ec][1] += 1
        if sub == "split":
            hb["split"][0] += won_home
            hb["split"][1] += 1

    home_bias = {
        "all": [hb["all"][0], hb["all"][1], round(hb["all"][0] / max(hb["all"][1], 1), 4)],
        "split": [hb["split"][0], hb["split"][1], round(hb["split"][0] / max(hb["split"][1], 1), 4)],
        "by_country": sorted(
            [[k.upper(), v[0], v[1], round(v[0] / v[1], 4)] for k, v in hb["by_country"].items() if v[1] >= 25],
            key=lambda x: -x[2]
        )[:12],
    }
    return style_matrix, referees[:45], home_bias


# ---------- montagem ----------
def main():
    fights = load_fights()
    if not fights:
        # Falha crítica: sem lutas não há analytics novo; sair != 0 para o
        # workflow parar em vez de publicar o JSON velho como se fosse novo.
        print("::error::analytics: data/fights.json ausente ou vazio; nenhum JSON foi atualizado.",
              file=sys.stderr)
        return 1
    max_dt = max((f.get("date") or "2026-11-15") for f in fights)
    fp = DATA / "fighters.json"
    bio_map = {}
    if fp.exists():
        for p in json.loads(fp.read_text("utf-8")):
            if p.get("id"):
                bio_map[p["id"]] = p
    pre_elo = {}
    elo = run_elo(fights, pre_elo)
    whr_map = run_whr_py(fights)
    rapm_map, wt_move, haz_summary, wj_summary = run_rapm_and_context(fights)
    dmg, p0, g_gt = run_damage(fights)
    bench = run_benchmarks(fights)
    k100_lg = 100 * p0
    fighters = {}
    for i, e in elo.items():
        d = dmg.get(i)
        rp = rapm_map.get(i, {})
        whr_cur, whr_pk, whr_sd = whr_map.get(i, (round(e["r"], 1), round(e["pk"], 1), 110.0))
        wins = sum(e["w"])
        top3 = sorted(e["wins_opp"], reverse=True)[:3]
        cur_div, main_div, all_divs = division_profile(e)
        bio = bio_map.get(i, {})
        age_y, inact_m, phys_pen = phys_decay(bio.get("DOB"), e["last"], main_div, max_dt)
        whr_eff = round(whr_cur - phys_pen, 1)
        e_eff = round(e["r"] - phys_pen * 0.85, 1)
        row = {"n": e["n"], "e": round(e["r"], 1), "e_eff": e_eff, "pk": round(e["pk"], 1),
               "whr": whr_cur, "whr_eff": whr_eff, "whr_pk": whr_pk, "whr_sd": whr_sd,
               "age": age_y, "inact_m": inact_m, "phys_pen": phys_pen,
               "opp": r1(sum(e["opp"]) / len(e["opp"])) if e["opp"] else None,
               "qw": r1(sum(top3) / len(top3)) if top3 else None,
               "w": e["w"], "l": e["l"], "d": e["d"],
               "tw": e["tw"], "tf": e["tf"],
               "last": e["last"],
               "div": cur_div, "div_main": main_div, "divs": all_divs,
               "fin": round((e["w"][0] + e["w"][1]) / wins, 3) if wins else None}
        if rp:
            row.update(rp)
        if i in wt_move:
            row["wt_mv"] = wt_move[i]
        if d and d["fs"]:
            sl, sa, kd, ka = d["sl"], d["sa"], d["kd"], d["ka"]
            ks = 100 * (kd + p0 * PRIOR_STRIKES) / (sl + PRIOR_STRIKES)
            kas = 100 * (ka + p0 * PRIOR_STRIKES) / (sa + PRIOR_STRIKES)
            ss = (sl + PRIOR_STRIKES) / (kd + p0 * PRIOR_STRIKES) if (kd + p0 * PRIOR_STRIKES) else None
            ct_m = max(d["ct"] / 60.0, d["gs"] / 6.5)
            # Ameaça no solo = intensidade × presença. Só intensidade
            # (dano/min de controle) infla striker que bate no solo após
            # knockdown sem controlar (ex.: 59 golpes em 2,7 min de
            # controle). O peso ct/(ct+8) exige volume real de controle:
            # quem quase nunca está por cima não é ameaça no solo.
            intensidade = min(12.0, ((d["gs"] + 4.0 * d["sb"]) + 3.0 * g_gt) / (ct_m + 3.0))
            presenca = (d["ct"] / 60.0) / (d["ct"] / 60.0 + 8.0)
            gt = intensidade * presenca
            leg_m = (d["leg"] + 1.5) / (d["t_st"] + 5.0)
            sub15 = 15.0 * (d["sb"] + 0.8) / (d["mn"] + 15.0)
            # Índice de Resistência de Queixo (0-100, média ~65): combina KDs sofridos + KOs sofridos por golpe absorvido + recência pós-KO
            ko_rec_pen = 0.35 * math.exp(-_days_since(d["last_ko"], max_dt) / 210.0) if d.get("last_ko") else 0.0
            vuln = (kas / (k100_lg or 0.27)) * 0.60 + ((d["kol"] + 0.4) / (d["fs"] + 4.0) / 0.10) * 0.35 + ko_rec_pen
            chin = int(round(max(20.0, min(98.0, 100.0 / (1.0 + 0.55 * vuln)))))
            row.update({"fs": d["fs"], "sl": int(sl), "sa": int(sa), "kd": int(kd), "ka": int(ka),
                        "k100": r1(100 * kd / sl, 2) if sl else None, "spk": r1(sl / kd, 0) if kd else None,
                        "ks": round(ks, 3), "ss": r1(ss, 0), "kas": round(kas, 3),
                        "dli": round(100 * ks / k100_lg) if k100_lg else None,
                        "gt": round(gt, 2), "chin": chin,
                        "leg_m": round(leg_m, 2), "leg_tot": int(d["leg"]), "sub15": round(sub15, 2)})
            if d.get("last_ko"):
                row["last_ko"] = d["last_ko"]
        fighters[i] = row
    style_matrix, referees, home_bias = run_styles_refs_home(fights, fighters, bio_map)
    out = {
        "v": 3,
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "params": {"base": BASE, "k": [K_NEW, K_MID, K_VET], "title": TITLE_MULT, "prior_strikes": PRIOR_STRIKES,
                   "ko": KO_MULT, "sub": SUB_MULT, "dec": DEC_MULT},
        "league": {"k100": round(k100_lg, 3), "spk": round(1 / p0, 1) if p0 else None,
                   "hazards": haz_summary, "weight_jumps": wj_summary},
        "style_matrix": style_matrix,
        "referees": referees,
        "home_bias": home_bias,
        "divisions": bench,
        "fighters": fighters,
    }
    # Calcula TODOS os blocos antes de escrever qualquer arquivo: se um
    # bloco crítico falhar (exceção ou dados insuficientes), nada é
    # gravado, o processo sai != 0 e o workflow não publica mistura de
    # JSON novo com JSON velho silencioso.
    blocks = {"analytics": out}
    failures = []
    for nome, fn in (
        ("decisions", lambda: run_decisions(fights)),
        ("live", lambda: run_live(fights, pre_elo)),
        ("cards", lambda: (lambda r: r and {**r, "est": estimate_debuts(r["cards"], fighters)})(run_cards(fights, fighters))),
        ("validation", lambda: run_validation(fights, pre_elo)),
    ):
        try:
            res = fn()
        except Exception as ex:
            failures.append(f"{nome}: {type(ex).__name__}: {ex}")
            continue
        if res:
            blocks[nome] = res
        else:
            failures.append(f"{nome}: dados insuficientes para gerar o bloco")
    if failures:
        for msg in failures:
            print(f"::error::analytics: falha crítica em {msg}; nenhum JSON foi atualizado.",
                  file=sys.stderr)
        return 1
    DATA.mkdir(exist_ok=True)
    for nome, res in blocks.items():
        tmp = DATA / f".{nome}.json.tmp"
        tmp.write_text(json.dumps(res, ensure_ascii=False, separators=(",", ":")), "utf-8")
        tmp.replace(DATA / f"{nome}.json")
    size = (DATA / "analytics.json").stat().st_size / 1024
    print(f"analytics: {len(fighters)} lutadores, {len(bench) - 1} divisões, {size:.0f} KB -> data/analytics.json")
    m = blocks["decisions"]["model"]
    print(f"decisions: {m['n']} decisões, concordância {m['acc']*100:.1f}% (validação cruzada), "
          f"classes {m['classes']} -> data/decisions.json")
    for nome in ("live", "cards", "validation"):
        res = blocks[nome]
        n = len(res["fights"]) if nome == "live" else len(res["cards"]) if nome == "cards" else res["elo_eval"]["n_fights"]
        print(f"{nome}: {n} registros -> data/{nome}.json")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as ex:
        print(f"::error::analytics: erro crítico ({type(ex).__name__}: {ex}); "
              "nenhum JSON foi atualizado.", file=sys.stderr)
        sys.exit(1)
