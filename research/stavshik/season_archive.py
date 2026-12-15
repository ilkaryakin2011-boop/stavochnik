"""Public historical sources used by the offline season replay."""

from __future__ import annotations

import csv
import gzip
import json
import shutil
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode

from .net import get_json

OUT = Path(__file__).resolve().parents[1] / "data" / "season-2022-23"
RAW = OUT / "raw"
CS_REV = "ce8a5f242a768c5698f8068828eeedc4fc134db1"
CS_BASE = f"https://raw.githubusercontent.com/tedtay/CS-GO-Pro-Matches-Comprehensive-Dataset/{CS_REV}/scraped_data/"
CS_FILES = {"historic_games_list.csv": 20844177, "game_data_rh.csv": 66179433}


DOTA_URL = "https://www.kaggle.com/api/v1/datasets/download/bwandowando/dota-2-pro-league-matches-2023?datasetVersionNumber=257"
YEARS = range(2016, 2024)
PLAYER_HISTORY_FROM = 2021


def download_dota(year):
    from io import TextIOWrapper
    from zipfile import ZipFile

    import fsspec

    columns = {
        "main_metadata": [
            "match_id",
            "series_id",
            "series_type",
            "start_date_time",
            "duration",
            "radiant_win",
            "radiant_team_id",
            "dire_team_id",
            "leagueid",
        ],
        "teams": [
            "match_id",
            "radiant.team_id",
            "radiant.name",
            "dire.team_id",
            "dire.name",
        ],
        "players": ["match_id", "player_slot", "account_id"],
    }
    missing = [k for k in columns if not (RAW / f"{year}-{k}.csv.gz").exists()]
    if year < PLAYER_HISTORY_FROM:
        # These older matches extend the team history. The compact team and
        # metadata files are also available individually, without a huge ZIP.
        for name in (k for k in missing if k != "players"):
            url = DOTA_URL + "&" + urlencode({"filename": f"{year}/{name}.csv"})
            out = RAW / f"{year}-{name}.csv.gz"
            tmp = out.with_suffix(".tmp")
            with (
                urllib.request.urlopen(url, timeout=60) as response,
                gzip.open(tmp, "wt", newline="") as file,
            ):
                source = csv.DictReader(
                    TextIOWrapper(response, encoding="utf-8-sig", newline="")
                )
                if not set(columns[name]).issubset(source.fieldnames or ()):
                    raise ValueError(f"{year}/{name}: unexpected columns")
                writer = csv.DictWriter(
                    file, fieldnames=columns[name], extrasaction="ignore"
                )
                writer.writeheader()
                writer.writerows(source)
            tmp.replace(out)
        return
    if not missing:
        return
    csv.field_size_limit(32 * 1024**2)
    with (
        fsspec.open(DOTA_URL, "rb", block_size=8 * 1024**2) as remote,
        ZipFile(remote) as archive,
    ):
        for name in missing:
            out = RAW / f"{year}-{name}.csv.gz"
            tmp = out.with_suffix(".tmp")
            with (
                archive.open(f"{year}/{name}.csv") as raw,
                gzip.open(tmp, "wt", newline="") as file,
            ):
                source = csv.DictReader(
                    TextIOWrapper(raw, encoding="utf-8-sig", newline="")
                )
                writer = csv.DictWriter(
                    file, fieldnames=columns[name], extrasaction="ignore"
                )
                if not set(columns[name]).issubset(source.fieldnames):
                    raise ValueError(
                        f"{year}/{name}: unexpected columns {source.fieldnames}"
                    )
                writer.writeheader()
                writer.writerows(source)
            tmp.replace(out)
            print(out.name, flush=True)


def supplement_lineups():
    """Recover missing season team sheets by match ID from the source API."""
    missing = set()
    for year in (2022, 2023):
        with gzip.open(RAW / f"{year}-teams.csv.gz", "rt") as file:
            known = {
                r["match_id"]
                for r in csv.DictReader(file)
                if r["radiant.team_id"] and r["dire.team_id"]
            }
        with gzip.open(RAW / f"{year}-main_metadata.csv.gz", "rt") as file:
            missing.update(
                int(r["match_id"])
                for r in csv.DictReader(file)
                if "2022-07-01" <= r["start_date_time"] < "2023-07-01"
                and r["match_id"] not in known
            )
    ids = sorted(missing)
    for offset in range(0, len(ids), 300):
        batch = ids[offset : offset + 300]
        path = RAW / f"lineups-{batch[0]}-{batch[-1]}.json"
        if path.exists():
            continue
        sql = f"""
            SELECT m.match_id,m.radiant_team_id,m.dire_team_id,tr.name rt,td.name dt,
              ARRAY(SELECT p.account_id FROM player_matches p WHERE p.match_id=m.match_id
                    AND p.player_slot<128 ORDER BY p.player_slot) radiant_players,
              ARRAY(SELECT p.account_id FROM player_matches p WHERE p.match_id=m.match_id
                    AND p.player_slot>=128 ORDER BY p.player_slot) dire_players
            FROM matches m LEFT JOIN teams tr ON tr.team_id=m.radiant_team_id
            LEFT JOIN teams td ON td.team_id=m.dire_team_id
            WHERE m.match_id IN ({",".join(map(str, batch))})"""
        url = "https://api.opendota.com/api/explorer?" + urlencode(
            {"sql": " ".join(sql.split())}
        )
        rows = get_json(url, pause=2, attempts=8)["rows"]
        temp = path.with_suffix(".tmp")
        temp.write_text(json.dumps(rows, separators=(",", ":")))
        temp.replace(path)
        print(path.name, len(rows), flush=True)


def download():
    RAW.mkdir(parents=True, exist_ok=True)
    for name, size in CS_FILES.items():
        path = RAW / name
        if path.exists() and path.stat().st_size == size:
            continue
        temp = path.with_suffix(".tmp")
        with (
            urllib.request.urlopen(CS_BASE + name, timeout=90) as response,
            temp.open("wb") as file,
        ):
            shutil.copyfileobj(response, file)
        if temp.stat().st_size != size:
            raise ValueError(f"Incomplete archive: {name}")
        temp.replace(path)
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(download_dota, reversed(YEARS)))
    supplement_lineups()


if __name__ == "__main__":
    download()
