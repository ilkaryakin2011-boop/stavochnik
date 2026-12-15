"""Чистая математика без матчей и без дисциплин."""

from __future__ import annotations

import math


def clip(value: float, lo: float, hi: float) -> float:
    return lo if value < lo else hi if value > hi else value


def sigmoid(value: float) -> float:
    if value >= 0:
        z = math.exp(-value)
        return 1.0 / (1.0 + z)
    z = math.exp(value)
    return z / (1.0 + z)


def logit(prob: float) -> float:
    p = clip(prob, 1e-6, 1.0 - 1e-6)
    return math.log(p / (1.0 - p))


def shrink(diff: float, games: int, threshold: int = 8) -> float:
    if games <= 0:
        return 0.0
    if games >= threshold:
        return diff
    return diff * (games / threshold)


def implied_prob(odds_a: float, odds_b: float) -> float | None:
    """Вероятность стороны A после снятия маржи. Коэффициенты десятичные."""
    if odds_a is None or odds_b is None:
        return None
    if odds_a <= 1.0 or odds_b <= 1.0:
        return None
    raw_a = 1.0 / odds_a
    raw_b = 1.0 / odds_b
    total = raw_a + raw_b
    if total <= 0:
        return None
    return raw_a / total


def pick_value(prob_left: float, odds_left: float | None, odds_right: float | None) -> dict | None:
    """Сторона с плюсом к десятичному кэфу. Кэф 6.00 берётся, если плюс на нём.

    Плюс = шанс модели × кэф − 1. Фаворит без плюса не выбирается.
    При равном плюсе остаётся более высокий кэф.
    """
    options = []
    for side, prob, odds in ((1, prob_left, odds_left), (2, 1.0 - prob_left, odds_right)):
        if odds is None or odds <= 1.0:
            continue
        price = float(odds)
        chance = clip(prob, 0.0, 1.0)
        options.append((chance * price - 1.0, price, side, chance))
    if not options:
        return None
    ev, price, side, chance = max(options, key=lambda item: (item[0], item[1]))
    if ev <= 0:
        return None
    return {"side": side, "odds": price, "prob": chance, "ev": ev}


def blend_with_line(model_prob: float, market_prob: float | None) -> float:
    """0.45 модель / 0.55 линия. Без линии остаётся модель."""
    if market_prob is None:
        return model_prob
    mixed = 0.45 * logit(model_prob) + 0.55 * logit(market_prob)
    return sigmoid(mixed)


def elo_expected(rating: float, opponent: float) -> float:
    return 1.0 / (1.0 + 10 ** ((opponent - rating) / 400.0))


def clamp_step(current: float, proposed: float, anchor: float, cap: float) -> float:
    lo = anchor - cap
    hi = anchor + cap
    return clip(proposed, lo, hi)


def decay_rating(rating: float, rate: float = 0.9, center: float = 1500.0) -> float:
    return center + rate * (rating - center)


class LogitModel:
    """Один проход логистической регрессии. Веса живут между турнирами."""

    def __init__(self, width: int) -> None:
        self.width = width
        self.weights = [0.0] * width
        self.bias = 0.0

    def predict(self, row: list[float]) -> float:
        total = self.bias
        for weight, value in zip(self.weights, row):
            total += weight * value
        return sigmoid(total)

    def partial_fit(self, rows: list[tuple[list[float], float, float]], lr: float = 0.08, l2: float = 1e-3) -> None:
        for features, label, sample_weight in rows:
            if sample_weight <= 0:
                continue
            pred = self.predict(features)
            grad = (pred - label) * sample_weight
            for index, value in enumerate(features):
                self.weights[index] -= lr * (grad * value + l2 * self.weights[index])
            self.bias -= lr * grad

    def to_dict(self) -> dict:
        return {"width": self.width, "weights": self.weights, "bias": self.bias}

    @classmethod
    def from_dict(cls, payload: dict) -> "LogitModel":
        model = cls(int(payload["width"]))
        model.weights = [float(item) for item in payload["weights"]]
        model.bias = float(payload["bias"])
        return model
