"""Offline 2022/23 replay. Write all blind forecasts before opening the settlement ledger."""

from __future__ import annotations

import argparse
import csv
import hashlib
import heapq
import json
import math
from collections import Counter
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path

import torch

from stavshik.puremath import pick_value
from stavshik.season_archive import OUT, download
from stavshik.season_cs import download_rosters, download_schedule
from stavshik.season_cs import season as cs
from stavshik.season_data import END, START, dota
from stavshik.season_net import probabilities, train

BANK = Decimal(2000)
STAKE = Decimal(50)
PRICE = 1.85


def stamp(ts):
    return datetime.fromtimestamp(ts, UTC).isoformat()


def write_csv(path, rows):
    with path.open("w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, fieldnames=rows[0].keys())
        writer.writeheader()
        writer.writerows(rows)


def archived_prices(path):
    if path is None:
        return None
    prices = {}
    with path.open(newline="") as file:
        for row in csv.DictReader(file):
            key = row["game"], row["series_id"]
            pair = tuple(float(row[k]) for k in ("odds_a", "odds_b"))
            ts = datetime.fromisoformat(row["quoted_at"])
            if (
                ts.utcoffset() is None
                or not row["source"]
                or not all(math.isfinite(p) and p > 1 for p in pair)
            ):
                raise ValueError(f"Invalid price or timestamp for {key}")
            prices.setdefault(key, []).append(
                (ts.timestamp(), row["a_id"], row["b_id"], pair)
            )
    return prices


def settle(predictions, outcomes, prices):
    cash = BANK
    pending = []
    ledger = []
    totals = Counter()
    for seq, p in enumerate(predictions):
        start = p["start"]
        while pending and pending[0][0] < start:
            cash += heapq.heappop(pending)[2]
        key = p["game"], p["series_id"]
        odds = None
        if prices is None:
            odds = PRICE, PRICE
        else:
            valid = [
                q
                for q in prices.get(key, [])
                if q[0] < start and q[1:3] == (p["a_id"], p["b_id"])
            ]
            if valid:
                odds = max(valid, key=lambda x: x[0])[3]
        pick = pick_value(p["p_a"], *odds) if odds else None
        stake = STAKE if pick and cash >= STAKE else Decimal(0)
        chosen = (p["a_id"] if pick["side"] == 1 else p["b_id"]) if pick else ""
        cash -= stake
        # The stake is locked before the settlement record is accessed.
        r = outcomes[key]
        payout = Decimal(0)
        if stake:
            if r.winner is None:
                payout = stake
                totals["void"] += 1
            elif chosen == r.winner:
                payout = (stake * Decimal(str(pick["odds"]))).quantize(Decimal("0.01"))
                totals["wins"] += 1
            totals["bets"] += 1
            heapq.heappush(pending, (r.available, seq, payout))
        ledger.append(
            {
                **p,
                "actual_id": r.winner or "",
                "verified": int(r.winner is not None),
                "hit": int(p["pick_id"] == r.winner) if r.winner is not None else "",
                "bet_id": chosen if stake else "",
                "stake": str(stake),
                "odds": pick["odds"] if stake else "",
                "payout": str(payout),
                "settled_at": stamp(r.available),
                "available_cash_after_placement": str(cash),
            }
        )
    end = cash + sum(payout for _, _, payout in pending)
    assert end == BANK + sum(Decimal(r["payout"]) - Decimal(r["stake"]) for r in ledger)
    return ledger, {
        "initial": float(BANK),
        "final": float(end),
        "profit": float(end - BANK),
        "bets": totals["bets"],
        "winning_bets": totals["wins"],
        "void": totals["void"],
        "stake": float(STAKE),
        "flat_price": PRICE if prices is None else None,
        "price_mode": "hypothetical_fixed" if prices is None else "supplied_prematch",
        "losses": totals["bets"] - totals["wins"] - totals["void"],
    }


def forecast(game, loader):
    records, missing = loader()
    records.sort(key=lambda t: (t[0].start, t[0].key))
    if len({f.key for f, _ in records}) != len(records):
        raise ValueError(f"Duplicate series ID in {game}")
    history = [(f, r) for f, r in records if f.start < START and r.available < START]
    exam = [(f, r) for f, r in records if START <= f.start < END]
    weights = OUT / f"{game}.pt"
    training = train(history, weights)
    fixtures = [f for f, _ in exam]
    probs = probabilities(weights, fixtures)
    rows = []
    for f, p in zip(fixtures, probs, strict=True):
        rows.append(
            {
                "game": game,
                "series_id": f.key,
                "start": f.start,
                "utc": stamp(f.start),
                "event": f.event,
                "team_a": f.a.name,
                "team_b": f.b.name,
                "a_id": f.a.key,
                "b_id": f.b.key,
                "roster_a": "|".join(f.a.players),
                "roster_b": "|".join(f.b.players),
                "p_a": p,
                "pick_id": f.a.key if p >= 0.5 else f.b.key,
                "pick_name": f.a.name if p >= 0.5 else f.b.name,
            }
        )
    before_grading = OUT / f"{game}-forecasts.csv"
    write_csv(before_grading, rows)
    manifest = {
        "training": training,
        "predicted": len(rows),
        "two_complete_lineups": sum(
            len(f.a.players) == len(f.b.players) == 5 for f in fixtures
        ),
        "archive_audit": dict(missing),
        "forecast_sha256": hashlib.sha256(before_grading.read_bytes()).hexdigest(),
    }
    return rows, {(game, f.key): r for f, r in exam}, manifest


def run(prices_path=None):
    OUT.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    predictions, outcomes, games = [], {}, {}
    for game, loader in (("cs", cs), ("dota", dota)):
        rows, results, games[game] = forecast(game, loader)
        predictions.extend(rows)
        outcomes.update(results)
    predictions.sort(key=lambda p: (p["start"], p["game"], p["series_id"]))
    ledger, bank = settle(predictions, outcomes, archived_prices(prices_path))
    for game, stats in games.items():
        subset = [p for p in ledger if p["game"] == game]
        graded = [p for p in subset if p["verified"]]
        n = len(graded)
        complete = [
            p
            for p in graded
            if all(len(p[k].split("|")) == 5 for k in ("roster_a", "roster_b"))
        ]
        stats.update(
            {
                "verified": n,
                "correct": sum(p["hit"] for p in graded),
                "unresolved": len(subset) - n,
                "accuracy": sum(p["hit"] for p in graded) / n,
                "complete_lineups_verified": len(complete),
                "complete_lineups_correct": sum(p["hit"] for p in complete),
                "even_predictions": sum(p["p_a"] == 0.5 for p in subset),
                "first_ten": [
                    {
                        "utc": p["utc"],
                        "series_id": p["series_id"],
                        "teams": [p["team_a"], p["team_b"]],
                        "pick": p["pick_name"],
                        "confidence": max(p["p_a"], 1 - p["p_a"]),
                        "winner": p["team_a"]
                        if p["actual_id"] == p["a_id"]
                        else p["team_b"],
                        "hit": p["hit"],
                    }
                    for p in graded[:10]
                ],
            }
        )
    suffix = "-market" if prices_path else ""
    write_csv(OUT / f"ledger{suffix}.csv", ledger)
    report = {
        "start_utc": stamp(START),
        "end_exclusive_utc": stamp(END),
        "games": games,
        "bankroll": bank,
    }
    (OUT / f"report{suffix}.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n"
    )
    write_summary(OUT / f"season{suffix}.md", report, suffix)
    print(json.dumps(report, indent=2, ensure_ascii=False))


def write_summary(path, report, suffix):
    def num(value):
        return f"{value:,.2f}".replace(",", " ").replace(".", ",").removesuffix(",00")

    def cell(value):
        return str(value).replace("|", "／").replace("\n", " ")

    bank = report["bankroll"]
    names = {"cs": "CS:GO", "dota": "Dota 2"}
    lines = [
        "# Прогнозы на сезон 2022/23",
        "",
        "Период с 1 июля 2022 по 30 июня 2023 включительно, UTC. Один прогноз на серию из архивного календаря.",
        "",
        f"**Стартовый банк {num(bank['initial'])}. Итог после расчёта всех ставок {num(bank['final'])} усл. ед.**",
        "",
        (
            "Симуляция принимала ставку по условному коэффициенту 1,85 на любую команду. "
            "Реальная предматчевая линия за этот период в расчёте отсутствует."
            if bank["flat_price"]
            else "Симуляция использовала последние предоставленные котировки до старта. Матчи без котировок получили только прогноз."
        ),
        (
            f"Ставка {num(bank['stake'])} при положительном ожидаемом выигрыше. "
            f"Всего ставок {num(bank['bets'])}, выигрышей {num(bank['winning_bets'])}, "
            f"проигрышей {num(bank['losses'])}, возвратов {num(bank['void'])}. "
            "Открытые ставки расходуют общий свободный остаток обеих дисциплин."
        ),
        "",
        "| Игра | Серий в обучении | Прогнозов | Верно / с известным победителем | Точность | Обе пятёрки известны | Первые 10 |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    for game, s in report["games"].items():
        ten = sum(p["hit"] for p in s["first_ten"])
        lines.append(
            f"| {names[game]} | {num(s['training']['series'])} | {num(s['predicted'])} | "
            f"{num(s['correct'])} / {num(s['verified'])} | {num(100 * s['accuracy'])}% | "
            f"{num(s['two_complete_lineups'])} | {ten}/10 |"
        )
    lines.extend(
        [
            "",
            (
                "Две сети PyTorch учились с нуля. Число эпох выбиралось по последним 90 дням до сезона. "
                "Во время проверки веса были зафиксированы. Входы сети — идентификаторы команд и игроков. "
                "Начальные составы восстановлены по участникам первой доступной карты. Время публикации заявок архивы не подтверждают. "
                "При пропусках сеть использует доступных игроков и команды. Неизвестным идентификаторам соответствует нулевой вектор."
            ),
            "",
            (
                "В точность входят серии с установленным победителем. Для ничьих и неполных результатов симуляция возвращала ставку. "
                "Матчи с равной оценкой сторон получили прогноз на первую сторону и нулевую ставку при 1,85. "
                "Стороны CS упорядочены по идентификатору команды, первая сторона Dota — Radiant первой карты."
            ),
        ]
    )
    for game, s in report["games"].items():
        t = s["training"]
        lines.extend(
            [
                "",
                f"## {names[game]}",
                "",
                (
                    f"Обучение на {num(t['series'])} сериях ({num(t['maps'])} карт) "
                    f"с {stamp(t['first_start_utc'])[:10]} по {stamp(t['last_training_result_utc'])[:10]}. "
                    f"Обе пятёрки известны для {num(t['two_complete_lineups'])} обучающих серий. "
                    f"Эпох в финальном обучении — {t['epochs']}."
                ),
                "",
                (
                    f"В сезоне при двух полных составах правильно {num(s['complete_lineups_correct'])} "
                    f"из {num(s['complete_lineups_verified'])} проверенных прогнозов. "
                    f"Серий без однозначного победителя — {num(s['unresolved'])}. "
                    f"Оценку 50/50 получили {num(s['even_predictions'])} серий."
                ),
                "",
                "Первые десять серий с известным победителем в хронологическом порядке.",
                "",
                "| Начало, UTC | Соперники | Прогноз | Вероятность победы | Победитель |",
                "|---|---|---|---:|---|",
            ]
        )
        for pick in s["first_ten"]:
            left, right = map(cell, pick["teams"])
            lines.append(
                f"| {pick['utc'][:16].replace('T', ' ')} | {left} — {right} | {cell(pick['pick'])} | "
                f"{num(pick['confidence'] * 100)}% | {cell(pick['winner'])} |"
            )
    lines.extend(
        [
            "",
            (
                f"[Полный журнал](ledger{suffix}.csv) · [Отчёт JSON](report{suffix}.json) · "
                "[Прогнозы CS:GO](cs-forecasts.csv) · [Прогнозы Dota 2](dota-forecasts.csv)"
            ),
            "",
        ]
    )
    path.write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--download", action="store_true", help="fetch any missing historical archives"
    )
    parser.add_argument(
        "--odds", type=Path, help="CSV with dated pre-match two-way prices"
    )
    args = parser.parse_args()
    if args.download:
        download()
        download_schedule()
        download_rosters()
    run(args.odds)
