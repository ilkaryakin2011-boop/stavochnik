"""Symmetric team-strength network, trained on identities of teams and starting players."""

import math
from collections import Counter

import torch
from torch import nn
from torch.nn import functional as F

from .season_data import START, Side

SEED = 1729
VALID_FROM = START - 90 * 86400
MAX_EPOCHS = 60
BATCH = 384


class RosterNet(nn.Module):
    def __init__(self, team_count, player_count):
        super().__init__()
        self.team = nn.Embedding(team_count + 1, 12, padding_idx=0)
        self.player = nn.Embedding(player_count + 1, 12, padding_idx=0)
        self.score = nn.Sequential(
            nn.Linear(24, 48),
            nn.ReLU(),
            nn.Dropout(0.15),
            nn.Linear(48, 16),
            nn.ReLU(),
            nn.Linear(16, 1),
        )
        for table in (self.team, self.player):
            nn.init.normal_(table.weight, std=0.05)
            with torch.no_grad():
                table.weight[0].zero_()

    def forward(self, sides):
        teams = self.team(sides[:, :, 0])
        players = self.player(sides[:, :, 1:]).sum(dim=2) / 5
        scores = self.score(torch.cat((teams, players), dim=-1)).squeeze(-1)
        return scores[:, 0] - scores[:, 1]


def vocabulary(rows):
    teams, players = Counter(), Counter()
    for fixture, _ in rows:
        for side in (fixture.a, fixture.b):
            teams[side.key] += 1
            players.update(side.players)
    return {
        name: {
            k: i
            for i, k in enumerate(sorted(k for k, n in counter.items() if n >= 2), 1)
        }
        for name, counter in (("teams", teams), ("players", players))
    }


def encode(fixtures, vocab):
    def side_ids(side: Side):
        ids = sorted(vocab["players"].get(p, 0) for p in side.players)
        if len(ids) > 5:
            raise ValueError(f"Invalid starting five: {side}")
        return [vocab["teams"].get(side.key, 0)] + ids + [0] * (5 - len(ids))

    return torch.tensor(
        [[side_ids(f.a), side_ids(f.b)] for f in fixtures], dtype=torch.long
    )


def examples(rows, vocab):
    return (
        encode([f for f, _ in rows], vocab),
        torch.tensor([float(r.winner == f.a.key) for f, r in rows]),
        torch.tensor([f.start for f, _ in rows], dtype=torch.float64),
    )


def fit(training, cutoff, epochs, validation=None):
    torch.manual_seed(SEED)
    vocab = vocabulary(training)
    model = RosterNet(len(vocab["teams"]), len(vocab["players"]))
    opt = torch.optim.AdamW(model.parameters(), lr=0.002, weight_decay=0.02)
    x, y, t = examples(training, vocab)
    weights = torch.exp2((t - cutoff) / (86400 * 365)).float()
    if validation:
        xv, yv, _ = examples(validation, vocab)
    best_epoch, best_loss = 0, math.inf
    for epoch in range(1, epochs + 1):
        model.train()
        for ids in torch.randperm(len(x)).split(BATCH):
            loss = F.binary_cross_entropy_with_logits(
                model(x[ids]), y[ids], weight=weights[ids]
            )
            opt.zero_grad()
            loss.backward()
            opt.step()
        if validation:
            model.eval()
            with torch.no_grad():
                loss = F.binary_cross_entropy_with_logits(model(xv), yv).item()
            if loss < best_loss - 0.0001:
                best_epoch, best_loss = epoch, loss
            if epoch - best_epoch >= 6:
                break
    model.eval()
    return model, vocab, best_epoch, best_loss


def train(rows, out):
    history = [
        (f, r)
        for f, r in rows
        if r.available < START and f.start < START and r.winner is not None
    ]
    early = [(f, r) for f, r in history if r.available < VALID_FROM]
    validation = [(f, r) for f, r in history if f.start >= VALID_FROM]
    if not early or not validation:
        raise ValueError("Insufficient pre-season training or validation data")
    _, _, epochs, loss = fit(early, VALID_FROM, MAX_EPOCHS, validation)
    model, vocab, _, _ = fit(history, START, epochs)
    torch.save({"weights": model.state_dict(), "vocab": vocab, "cutoff": START}, out)
    return {
        "series": len(history),
        "maps": sum(r.maps for f, r in history),
        "first_start_utc": min(f.start for f, r in history),
        "two_complete_lineups": sum(
            len(f.a.players) == len(f.b.players) == 5 for f, r in history
        ),
        "epochs": epochs,
        "validation_series": len(validation),
        "validation_log_loss": loss,
        "last_training_result_utc": max(r.available for f, r in history),
    }


def probabilities(checkpoint, fixtures):
    payload = torch.load(checkpoint, map_location="cpu", weights_only=True)
    vocab = payload["vocab"]
    model = RosterNet(len(vocab["teams"]), len(vocab["players"]))
    model.load_state_dict(payload["weights"])
    model.eval()
    with torch.inference_mode():
        return torch.sigmoid(model(encode(fixtures, vocab))).tolist()
