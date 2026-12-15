"""Export trained weights and unambiguous display names for the desktop evaluator."""
import argparse
import base64
import csv
import gzip
import json
import unicodedata
from collections import defaultdict
from pathlib import Path
from urllib.request import urlopen

import torch

ROOT = Path(__file__).resolve().parents[1]


def normalize(name):
    return "".join(c for c in unicodedata.normalize("NFKD", name.lower()) if c.isalnum())


def dota_team_names(raw):
    for year in range(2016, 2023):
        with gzip.open(raw / f"{year}-main_metadata.csv.gz", "rt") as f:
            before = {r["match_id"] for r in csv.DictReader(f) if r["start_date_time"] < "2022-07-01"}
        with gzip.open(raw / f"{year}-teams.csv.gz", "rt") as f:
            for row in csv.DictReader(f):
                if row["match_id"] in before:
                    for side in ("radiant", "dire"):
                        name, key = row[side + ".name"], row[side + ".team_id"]
                        if name and key and float(key) > 0:
                            yield name, str(int(float(key)))


def names(vocab, aliases):
    options, exact = defaultdict(set), defaultdict(set)
    for name, key in [*((k, k) for k in vocab), *aliases]:
        if normalize(name):
            options[normalize(name)].add(key)
            exact[name.strip()].add(key)
    def unique(index):
        return {n: vocab[k] for n, keys in sorted(index.items()) if len(keys) == 1
                for k in keys if k in vocab}
    generic = unique(options)
    specific = {n: i for n, i in unique(exact).items() if generic.get(normalize(n)) != i}
    return generic, specific


def export(checkpoints, raw, pro_names):
    for game in ("cs", "dota"):
        artifact = torch.load(checkpoints / f"{game}.pt", map_location="cpu", weights_only=True)
        vocab, weights = artifact["vocab"], artifact["weights"]
        teams = dota_team_names(raw) if game == "dota" else [
            ("NAVI", "natus vincere"), ("Team Vitality", "vitality"), ("FaZe Clan", "faze"),
            ("G2 Esports", "g2"), ("Team Liquid", "liquid"), ("Team Spirit", "spirit"),
        ]
        players = ((name, str(key)) for name, key in pro_names) if game == "dota" else []
        result = {"version": 1, "layers": {}}
        for field, alias in (("teams", teams), ("players", players)):
            result[field], result["exact_" + field] = names(vocab[field], alias)
        for name, tensor in weights.items():
            raw_bytes = tensor.detach().contiguous().numpy().astype("<f4", copy=False).tobytes()
            result["layers"][name] = base64.b64encode(raw_bytes).decode("ascii")
        out = ROOT / f"src/assets/roster/{game}.json"
        out.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw", type=Path, help="Directory containing the trimmed season archives")
    parser.add_argument("--checkpoints", type=Path, default=ROOT / "research/season")
    parser.add_argument("--pro-names", type=Path, help="Optional saved OpenDota [name, account_id] list")
    args = parser.parse_args()
    if args.pro_names:
        aliases = json.loads(args.pro_names.read_text())
    else:
        with urlopen("https://api.opendota.com/api/proPlayers", timeout=30) as response:
            aliases = [(p["name"], p["account_id"]) for p in json.load(response) if p.get("name") and p.get("account_id")]
    export(args.checkpoints, args.raw, aliases)
