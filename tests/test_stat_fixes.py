#!/usr/bin/env python3
"""Testes focados das correções estatísticas Python/pipeline.

Sem rede: tudo sintético ou leitura de arquivos locais.
Rodar: python3 -m unittest tests.test_stat_fixes -v
   ou: python3 tests/test_stat_fixes.py
"""
import importlib.util
import inspect
import json
import math
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import analytics  # noqa: E402
import extras  # noqa: E402


def _side(sig=30, tot=40, td=1, kd=0, ctrl="1:00", sub=0):
    return {"Sig. str.": f"{sig} of {sig + 20}", "Total str.": f"{tot} of {tot + 20}",
            "Td": f"{td} of {td + 1}", "KD": str(kd), "Ctrl": ctrl, "Sub. att": str(sub)}


def _fight(fid, date, res="a", method="Decision - Unanimous", rounds=3,
           a=None, b=None, div="Lightweight", tt="", title=False):
    ra, rb = a or _side(50), b or _side(20)
    return {
        "id": fid, "ev": "ev", "date": date, "ord": 0,
        "a": {"id": f"{fid}-a", "name": f"A {fid}"},
        "b": {"id": f"{fid}-b", "name": f"B {fid}"},
        "res": res, "div": div, "title": title, "tt": tt,
        "method": method, "round": rounds, "time": "5:00", "fmt": "(5-5-5-5-5)",
        "detail": "30-27. 30-27. 29-28.",
        "totals": {"a": ra, "b": rb},
        "rounds": {"totals": [{"a": ra, "b": rb} for _ in range(rounds)]},
    }


class TestIsRealTitle(unittest.TestCase):
    def test_bmf_nao_e_titulo_divisional(self):
        for mod in (analytics, extras):
            self.assertFalse(mod.is_real_title(
                {"title": True, "tt": "UFC BMF Title Bout"}), mod.__name__)
            self.assertFalse(mod.is_real_title(
                {"title": False, "tt": "UFC BMF Championship"}), mod.__name__)

    def test_torneio_e_titulo_real(self):
        for mod in (analytics, extras):
            self.assertFalse(mod.is_real_title(
                {"title": True, "tt": "The Ultimate Fighter 1 Tournament Final"}), mod.__name__)
            self.assertFalse(mod.is_real_title(
                {"title": True, "tt": "Road to UFC Tournament Final"}), mod.__name__)
            self.assertTrue(mod.is_real_title(
                {"title": True, "tt": "UFC Lightweight Title Bout"}), mod.__name__)
            self.assertTrue(mod.is_real_title(
                {"title": False, "tt": "UFC Interim Lightweight Championship Bout"}), mod.__name__)
            self.assertFalse(mod.is_real_title(
                {"title": False, "tt": "UFC Lightweight Bout"}), mod.__name__)


class TestFitLr(unittest.TestCase):
    def test_y_vazio_ou_desalinhado_e_erro(self):
        with self.assertRaises(ValueError):
            analytics.fit_lr([[0.1], [0.2]], [])
        with self.assertRaises(ValueError):
            analytics.fit_lr([], [])
        with self.assertRaises(ValueError):
            analytics.fit_lr([[0.1]], [1.0, 0.0])

    def test_newton_15_a_20_iteracoes_e_converge(self):
        default = inspect.signature(analytics.fit_lr).parameters["max_iter"].default
        self.assertTrue(15 <= default <= 20)
        # Dados quase separáveis: 3 iterações ficam longe do ótimo.
        X = [[float(i - 50)] for i in range(101)]
        y = [1.0 if i > 50 else 0.0 for i in range(101)]
        short = analytics.fit_lr(X, y, max_iter=3)
        full = analytics.fit_lr(X, y)               # padrão (18)
        longer = analytics.fit_lr(X, y, max_iter=60)
        self.assertAlmostEqual(full["b"][0], longer["b"][0], places=3)
        self.assertGreater(abs(short["b"][0] - longer["b"][0]), 0.05)


class TestRunLivePrior(unittest.TestCase):
    def test_prior_wpa_nao_e_ln2(self):
        fights, pre = [], {}
        for i in range(360):
            strong_a = i % 2 == 0
            # Favorito pelo Elo vence 4 em cada 5; estatísticas acompanham.
            fav_wins = i % 5 != 4
            a_wins = strong_a == fav_wins
            f = _fight(f"live{i}", f"20{10 + i // 36:02d}-{(i % 12) + 1:02d}-15",
                       res="a" if a_wins else "b",
                       a=_side(60 if a_wins else 15), b=_side(15 if a_wins else 60))
            fights.append(f)
            pre[f["id"]] = (1700.0, 1500.0) if strong_a else (1500.0, 1700.0)
        out = analytics.run_live(fights, pre)
        self.assertIsNotNone(out)
        for g in out["model"]["groups"]:
            # Bug antigo: ll0 == ln(2) = 0.6931 em todos os grupos.
            self.assertLess(g["ll0"], 0.65, g)
            self.assertLess(g["ll"], g["ll0"], g)


class TestDecisionsTemporalCv(unittest.TestCase):
    def test_temporal_folds_blocos_contiguos(self):
        folds = analytics.temporal_folds(10, 3)
        self.assertEqual(folds, [0, 0, 0, 0, 1, 1, 1, 2, 2, 2])
        self.assertEqual(folds, sorted(folds))  # monotônico no tempo
        self.assertEqual(analytics.temporal_folds(0, 3), [])

    def test_cv_logloss_fora_do_fold(self):
        # Relação inverte no último fold: dentro da amostra o ajuste
        # "aprende" a média; fora do fold, o fold invertido é previsto
        # errado com confiança -> log-loss alto. Se cv_logloss voltasse
        # a treinar/avaliar nas mesmas linhas, o valor cairia muito.
        rows = []
        for fold in range(3):
            for i in range(60):
                x = 2.0 if i % 2 == 0 else -2.0
                y = 1.0 if (x > 0) == (fold < 2) else 0.0
                rows.append({"x": [x, 0.0], "y": y, "fold": fold})
        ll = analytics.cv_logloss(rows)
        self.assertGreater(ll, 0.8)
        with self.assertRaises(ValueError):
            analytics.cv_logloss([])

    def test_run_decisions_folds_temporais(self):
        fights = []
        for i in range(330):
            a_wins = i % 4 != 3
            fights.append(_fight(
                f"dec{i:03d}", f"20{5 + i // 24:02d}-{(i % 12) + 1:02d}-{(i % 27) + 1:02d}",
                res="a" if a_wins else "b",
                a=_side(60 if a_wins else 15), b=_side(15 if a_wins else 60)))
        out = analytics.run_decisions(fights)
        self.assertIsNotNone(out)
        self.assertEqual(out["model"]["fold_scheme"], "temporal_blocks")
        self.assertTrue(all(math.isfinite(v) for v in out["model"]["imp"].values()))


def _card_fighter(div, e=1600.0):
    return {"n": 10, "e": e, "pk": e + 20, "opp": 1520.0, "qw": 1580.0,
            "tw": 0, "tf": 0, "w": [5, 2, 3, 0], "ks": 1.0, "kas": 0.5,
            "opa_s": 0.0, "opa_d": 0.0, "opa_g": 0.0, "opa_td": 0.0,
            "stam": 1.0, "div": div, "div_main": div,
            "divs": [[div, 10, 7, 3, 0, "2026-01-01", 0, 120.0]]}


class TestRunCardsPools(unittest.TestCase):
    def test_pool_all_nao_sobrescreve_divisionais(self):
        # Ordem de inserção: divisão grande primeiro, pequena depois —
        # era o caso em que a passagem ALL rodava por último e
        # sobrescrevia o card de todo mundo com z-score global.
        fighters, fights = {}, []

        def add(fid, div, sig):
            fighters[fid] = _card_fighter(div)
            f = _fight(fid, "2026-01-01", a=_side(sig), b=_side(25), div=div)
            f["a"]["id"], f["b"]["id"] = fid, f"dummy-{fid}"
            fights.append(f)

        for i in range(14):
            add(f"lw{i}", "Lightweight", 30 + i)       # divisão grande (>=12)
        for i in range(3):
            add(f"ww{i}", "Women's Featherweight", 90)  # divisão pequena -> ALL
        out = analytics.run_cards(fights, fighters)
        self.assertIsNotNone(out)
        cards = out["cards"]
        self.assertEqual(set(cards), set(fighters))
        for i in range(14):
            self.assertEqual(cards[f"lw{i}"][7], "Lightweight")
        for i in range(3):
            self.assertEqual(cards[f"ww{i}"][7], "ALL")

    def test_zscore_por_divisao(self):
        # Mesmo lutador "médio" (sig=50) em divisão fraca vs. divisão
        # forte: o atributo de trocação tem de ser maior na fraca,
        # porque o z-score é dentro da divisão, não global.
        fighters, fights = {}, []

        def add(fid, div, sig):
            fighters[fid] = _card_fighter(div)
            f = _fight(fid, "2026-01-01", a=_side(sig), b=_side(25), div=div)
            f["a"]["id"], f["b"]["id"] = fid, f"dummy-{fid}"
            fights.append(f)

        add("alvo-fraca", "Lightweight", 50)
        for i in range(13):
            add(f"fraca{i}", "Lightweight", 20)
        add("alvo-forte", "Heavyweight", 50)
        for i in range(13):
            add(f"forte{i}", "Heavyweight", 80)
        cards = analytics.run_cards(fights, fighters)["cards"]
        self.assertGreater(cards["alvo-fraca"][1], cards["alvo-forte"][1])  # tro


class TestHazards(unittest.TestCase):
    def test_hazards_empiricos_com_exposicao(self):
        fights = [
            _fight("h1", "2026-01-01", method="KO/TKO", rounds=1),
            _fight("h2", "2026-01-02", method="Submission", rounds=2),
            _fight("h3", "2026-01-03", method="Decision - Unanimous", rounds=3),
            _fight("h4", "2026-01-04", res="draw", method="Decision - Draw", rounds=5),
            _fight("h5", "2026-01-05", res="nc", method="No Contest", rounds=1),
        ]
        hz = analytics.empirical_hazards(fights)
        self.assertEqual(hz["n"], [4, 3, 2, 1, 1])          # NC fora
        self.assertEqual(hz["ko"], [0.25, 0.0, 0.0, 0.0, 0.0])
        self.assertEqual(hz["sub"], [0.0, round(1 / 3, 4), 0.0, 0.0, 0.0])


class TestEnrichLoadFights(unittest.TestCase):
    def test_nc_fora_e_overrides_aplicados(self):
        try:
            import enrich_external
        except ImportError:
            self.skipTest("requests indisponível neste ambiente")
        fights = [
            _fight("f1", "2026-01-01"),
            _fight("f2", "2026-01-02", res="nc", method="No Contest", rounds=1),
            _fight("f3", "2026-01-03", div="Catch Weight"),
            _fight("f4", "2026-01-04"),
        ]
        fights[0]["a"]["id"] = "old-id"
        with tempfile.TemporaryDirectory() as td:
            data = Path(td)
            (data / "fights.json").write_text(json.dumps(fights), "utf-8")
            (data / "overrides.json").write_text(json.dumps({
                "merges": {"old-id": "merged-id"},
                "div": {"f3": "Lightweight"},
                "exclude": ["f4"],
            }), "utf-8")
            with mock.patch.object(enrich_external, "DATA", data), \
                    mock.patch.object(analytics, "DATA", data):
                got, pre_elo = enrich_external.market_fights_and_pre_elo()
        self.assertEqual([f["id"] for f in got], ["f1", "f3"])   # NC e exclude fora
        self.assertEqual(got[0]["a"]["id"], "merged-id")          # merge aplicado
        self.assertEqual(got[1]["div"], "Lightweight")            # div override
        self.assertEqual(set(pre_elo), {"f1", "f3"})


class TestAnalyticsMainFalhaCritica(unittest.TestCase):
    def test_sem_lutas_sai_1_e_nao_toca_json_velho(self):
        with tempfile.TemporaryDirectory() as td:
            data = Path(td)
            (data / "analytics.json").write_text('{"velho": true}', "utf-8")
            with mock.patch.object(analytics, "DATA", data):
                self.assertEqual(analytics.main(), 1)
            self.assertEqual((data / "analytics.json").read_text("utf-8"),
                             '{"velho": true}')

    def test_bloco_que_falha_nao_grava_nada(self):
        with tempfile.TemporaryDirectory() as td:
            data = Path(td)
            (data / "analytics.json").write_text('{"velho": true}', "utf-8")
            fight = _fight("f1", "2026-01-01")
            patches = {
                "DATA": data,
                "load_fights": lambda: [fight],
                "run_elo": lambda fights, pre=None: {},
                "run_whr_py": lambda fights: {},
                "run_rapm_and_context": lambda fights: ({}, {}, {"ko": [], "sub": [], "n": []}, {}),
                "run_damage": lambda fights: ({}, 0.01, 2.5),
                "run_benchmarks": lambda fights: {"ALL": {}},
                "run_styles_refs_home": lambda fights, fighters, bio: ({}, [], {}),
                "run_decisions": lambda fights: {"model": {"n": 1, "acc": 1.0, "classes": [1, 0, 0, 0]}},
                "run_live": mock.Mock(side_effect=RuntimeError("boom")),
                "run_cards": lambda fights, fighters: {"cards": {}},
                "estimate_debuts": lambda cards, fighters: {},
                "run_validation": lambda fights, pre: {"elo_eval": {"n_fights": 1}},
            }
            with mock.patch.multiple(analytics, **patches):
                self.assertEqual(analytics.main(), 1)
            self.assertEqual((data / "analytics.json").read_text("utf-8"),
                             '{"velho": true}')
            self.assertFalse((data / "decisions.json").exists())

    def test_processo_sem_dados_sai_diferente_de_zero(self):
        with tempfile.TemporaryDirectory() as td:
            r = subprocess.run([sys.executable, str(ROOT / "analytics.py")],
                               cwd=td, capture_output=True, text=True, timeout=60)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("::error::", r.stderr)


class TestWorkflowOrdem(unittest.TestCase):
    def test_enrich_antes_de_analytics_e_build(self):
        yml = (ROOT / ".github" / "workflows" / "atualizar.yml").read_text("utf-8")
        pos = {name: yml.index(f"python {name}")
               for name in ("scraper.py", "enrich_external.py", "analytics.py",
                            "build_web_data.py", "extras.py", "tests/check_data.py")}
        self.assertLess(pos["scraper.py"], pos["enrich_external.py"])
        self.assertLess(pos["enrich_external.py"], pos["analytics.py"])
        self.assertLess(pos["analytics.py"], pos["build_web_data.py"])
        self.assertLess(pos["build_web_data.py"], pos["extras.py"])
        self.assertLess(pos["extras.py"], pos["tests/check_data.py"])


def _load_phys_script():
    spec = importlib.util.spec_from_file_location(
        "calibrate_phys_decay", ROOT / "scripts" / "calibrate_phys_decay.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestPhysDecayScript(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.phys = _load_phys_script()

    def test_recupera_coeficiente_sintetico(self):
        # y gerado com efeito conhecido de idade linear: -0.7 logit/10a.
        rows = []
        for i in range(4000):
            diff10 = ((i * 37) % 41 - 20) / 10.0     # -2.0..2.0 determinístico
            z = -0.7 * diff10
            p = 1.0 / (1.0 + math.exp(-z))
            rows.append({"x": {"age_lin10": diff10},
                         "y": 1.0 if ((i * 7919) % 1000) / 1000.0 < p else 0.0,
                         "offset": 0.0, "date": "2020-01-01", "div": ""})
        fit = self.phys.fit_offset_logistic(rows, ["age_lin10"])
        self.assertAlmostEqual(fit["age_lin10"]["coef_logit"], -0.7, delta=0.15)
        self.assertLess(fit["age_lin10"]["elo_per_unit"], 0)

    def test_dataset_exclui_sem_dob_e_sem_luta_anterior(self):
        fights = []
        for i in range(6):
            f = _fight(f"p{i}", f"2020-0{i + 1}-15")
            f["a"]["id"], f["b"]["id"] = "velho", "novo"
            fights.append(f)
        pre = {f["id"]: (1500.0, 1500.0) for f in fights}
        bio = {"velho": {"DOB": "Jan 01, 1980"}}       # "novo" sem DOB
        self.assertEqual(self.phys.build_dataset(fights, pre, bio), [])
        bio["novo"] = {"DOB": "Jan 01, 1995"}
        rows = self.phys.build_dataset(fights, pre, bio, min_prior=3)
        # Só a partir da 4ª luta os dois têm >=3 anteriores.
        self.assertEqual(len(rows), 3)
        self.assertGreater(rows[0]["x"]["age_lin10"], 0)  # A é o mais velho

    def test_curva_vigente_intacta(self):
        self.assertEqual(self.phys.current_penalty(age=35), 0.0)
        self.assertGreater(self.phys.current_penalty(age=40), 80)
        self.assertEqual(self.phys.current_penalty(lay_months=14), 0.0)


if __name__ == "__main__":
    unittest.main()
