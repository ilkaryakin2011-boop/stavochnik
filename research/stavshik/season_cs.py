"""Use BO3's finished-series schedule, including fixtures without an HLTV map sheet."""

import json
import re
import unicodedata
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime
from itertools import product
from urllib.error import HTTPError
from urllib.parse import urlencode

from .net import get_json
from .season_archive import RAW
from .season_data import END, START, Fixture, Result, Side, cs

API = "https://api.bo3.gg/api/v1"


def download_schedule():
    def page(offset):
        params = {
            "page[limit]": 100,
            "page[offset]": offset,
            "scope": "widget-matches",
            "sort": "start_date,id",
            "filter[matches.status][in]": "finished",
            "filter[matches.discipline_id][eq]": 1,
            "filter[matches.start_date][gt]": "2022-06-30",
            "filter[matches.start_date][lt]": "2023-07-02",
            "with": "games",
        }
        return get_json(f"{API}/matches?" + urlencode(params), pause=0.3)

    def store(offset):
        path = RAW / f"bo3-{offset:05}.json"
        if path.exists():
            return
        rows = []
        for m in page(offset)["results"]:
            games = sorted(m.get("games") or [], key=lambda r: r.get("number") or 0)
            names = {}
            for g in games[:1]:
                for field in ("winner", "loser"):
                    clan = g.get(field + "_team_clan") or {}
                    if clan.get("team_id"):
                        names[clan["team_id"]] = clan.get("clan_name") or g.get(
                            field + "_clan_name"
                        )
            fields = (
                "id",
                "slug",
                "start_date",
                "end_date",
                "team1_id",
                "team2_id",
                "team1_score",
                "team2_score",
                "winner_team_id",
                "bo_type",
            )
            rows.append(
                {
                    **{k: m.get(k) for k in fields},
                    "names": names,
                    "first_game": games[0]["id"] if games else None,
                }
            )
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(rows, ensure_ascii=False))
        tmp.replace(path)

    count = page(0)["total"]["count"]
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(store, range(0, count, 100)))
    (RAW / "bo3-count.txt").write_text(str(count))


def normalized(name):
    name = unicodedata.normalize("NFKD", name.casefold())
    return "".join(c for c in name if c.isalnum())


def name_keys(name):
    key = normalized(name)
    reduced = re.sub(r"^(?:team)(?=.)", "", key)
    reduced = re.sub(r"(?:esports?|gaming|csgo)$", "", reduced)
    return {k for k in (key, reduced) if k}


def epoch(text):
    return int(datetime.fromisoformat(text).timestamp())


def match_archive():
    history, audit = cs()
    index = defaultdict(list)
    historical_names = defaultdict(set)
    for f, _ in history:
        if f.start >= START - 86400:
            for pair in product(name_keys(f.a.name), name_keys(f.b.name)):
                index[frozenset(pair)].append(f)
        if f.start < START:
            for side in (f.a, f.b):
                for k in name_keys(side.name):
                    historical_names[k].add(side.key)
    games = [
        row
        for path in sorted(RAW.glob("bo3-*.json"))
        for row in json.loads(path.read_text())
    ]
    if len({g["id"] for g in games}) != int((RAW / "bo3-count.txt").read_text()) or len(
        games
    ) != len({g["id"] for g in games}):
        raise ValueError("Incomplete BO3 schedule. Run with --download.")
    fixtures = []
    prior_names = {}
    sheets_used = defaultdict(list)
    for m in sorted(games, key=lambda item: item["start_date"]):
        start = epoch(m["start_date"])
        if not START <= start < END:
            continue
        slugs = re.sub(r"-\d\d?-\d\d?-\d{4}(?:-\d+)?$", "", m["slug"]).split("-vs-", 1)
        ids = [str(m["team1_id"]), str(m["team2_id"])]
        names = [m["names"].get(k) or prior_names.get(k) or f"bo3-{k}" for k in ids]
        prior_names.update({k: v for k, v in m["names"].items() if v})
        aliases = [name_keys(n) for n in names]
        # BO3 URL order need not match team1/team2. Orient URL aliases only if
        # at least one of the recorded team names agrees with its URL name.
        if len(slugs) == 2:
            slug_keys = list(map(name_keys, slugs))
            direct = any(k & a for k, a in zip(slug_keys, aliases))
            reverse = any(k & a for k, a in zip(reversed(slug_keys), aliases))
            if direct != reverse:
                if reverse:
                    slug_keys.reverse()
                for k, a in zip(slug_keys, aliases):
                    a.update(k)
        options = {}
        for pair in product(*aliases):
            for f in index.get(frozenset(pair), []):
                if abs(f.start - start) <= 4 * 3600:
                    options[f.key] = f
        known = next(iter(options.values())) if len(options) == 1 else None
        sides = []
        for name, keys in zip(names, aliases):
            match = (
                [s for s in (known.a, known.b) if name_keys(s.name) & keys]
                if known
                else []
            )
            trained = set().union(*(historical_names.get(k, set()) for k in keys))
            identity = next(iter(trained)) if len(trained) == 1 else name.casefold()
            sides.append(match[0] if len(match) == 1 else Side(identity, name, ()))
        if sides[0].key == sides[1].key:
            sides = [Side("bo3-" + i, n, ()) for i, n in zip(ids, names)]
        fixtures.append((m, start, ids, sides))
        if known:
            sheets_used[known.key].append(sides)
    for linked in sheets_used.values():
        if len(linked) > 1:
            for sides in linked:
                sides[:] = [replace(s, players=()) for s in sides]
    training = [
        (replace(f, key="hltv-" + f.key), r) for f, r in history if f.start < START
    ]
    return training, fixtures, audit


def roster_file(game_id):
    return RAW / "bo3-lineups" / f"{game_id}.json"


def scoreboard(game_id):
    url = f"{API}/games/{game_id}/players_stats"
    try:
        return get_json(url)
    except HTTPError as err:
        if err.code != 404:
            raise
        return []


def download_roster(game_id):
    path = roster_file(game_id)
    if path.exists():
        return
    roster = defaultdict(set)
    stats = scoreboard(game_id)
    for row in stats:
        team = (row.get("team_clan") or {}).get("team_id")
        profile = row.get("steam_profile") or {}
        nick = (profile.get("player") or {}).get("nickname") or profile.get("nickname")
        if team and nick:
            roster[str(team)].add(nick.strip().casefold())
    tmp = path.with_suffix(".tmp")
    tmp.write_text(
        json.dumps({k: sorted(v) for k, v in roster.items()}, ensure_ascii=False)
    )
    tmp.replace(path)


def download_rosters():
    _, fixtures, _ = match_archive()
    targets = sorted(
        {
            m["first_game"]
            for m, _, _, sides in fixtures
            if m["first_game"] and any(len(s.players) != 5 for s in sides)
        }
    )
    roster_file(0).parent.mkdir(exist_ok=True)
    targets = [game_id for game_id in targets if not roster_file(game_id).exists()]
    with ThreadPoolExecutor(4) as pool:
        for offset in range(0, len(targets), 32):
            try:
                list(pool.map(download_roster, targets[offset : offset + 32]))
            except (HTTPError, RuntimeError) as err:
                print(
                    f"Дополнительные составы BO3 недоступны ({err}). "
                    "Продолжаю с сохранёнными протоколами.",
                    flush=True,
                )
                return
            if offset % 512 == 0:
                print(
                    f"CS team sheets {min(offset + 32, len(targets))}/{len(targets)}",
                    flush=True,
                )


def season():
    history, fixtures, _ = match_archive()
    audit = Counter()
    for m, start, ids, sides in fixtures:
        if (
            any(len(s.players) != 5 for s in sides)
            and m["first_game"]
            and roster_file(m["first_game"]).is_file()
        ):
            rosters = json.loads(roster_file(m["first_game"]).read_text())
            sides = [
                Side(s.key, s.name, tuple(rosters[k]))
                if 0 < len(rosters.get(k, [])) <= 5
                else s
                for k, s in zip(ids, sides)
            ]
        # Source team1/team2 order can reflect editorial choices. Make equal
        # probability tie-breaks independent of the side ordering in the feed.
        a, b = sorted(sides, key=lambda s: s.key)
        series_id = str(m["id"])
        finish = epoch(m["end_date"]) if m["end_date"] else start + 86400
        winner_id = str(m["winner_team_id"])
        winner = sides[ids.index(winner_id)].key if winner_id in ids else None
        audit["missing_winner"] += int(winner is None)
        history.append(
            (
                Fixture("cs", series_id, start, m["slug"], a, b),
                Result(winner, finish if finish > start else start + 86400, 0),
            )
        )
    return history, audit
