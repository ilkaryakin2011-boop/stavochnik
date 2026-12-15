"""Reconstruct series, keeping prematch inputs separate from settlement data."""

from __future__ import annotations

import csv
import gzip
import json
from collections import Counter, defaultdict, deque
from dataclasses import dataclass
from datetime import UTC, datetime

from .season_archive import PLAYER_HISTORY_FROM, RAW, YEARS

START = int(datetime(2022, 7, 1, tzinfo=UTC).timestamp())
END = int(datetime(2023, 7, 1, tzinfo=UTC).timestamp())


@dataclass(frozen=True)
class Side:
    key: str
    name: str
    players: tuple[str, ...]


@dataclass(frozen=True)
class Fixture:
    game: str
    key: str
    start: int
    event: str
    a: Side
    b: Side


@dataclass(frozen=True)
class Result:
    winner: str | None
    available: int
    maps: int


def csv_rows(name):
    with gzip.open(RAW / name, "rt", newline="") as file:
        yield from csv.DictReader(file)


def number(value):
    return int(float(value)) if value else 0


def lineup(players):
    return tuple(sorted({p for p in players if p}))


def dota():
    groups = defaultdict(list)
    players = defaultdict(lambda: [[], []])
    teams = {}
    seen = set()
    extra = {
        str(r["match_id"]): r
        for path in sorted(RAW.glob("lineups-*.json"))
        for r in json.loads(path.read_text())
    }
    for year in YEARS:
        for t in csv_rows(f"{year}-teams.csv.gz"):
            teams[t["match_id"]] = t
        player_file = f"{year}-players.csv.gz"
        for p in csv_rows(player_file) if year >= PLAYER_HISTORY_FROM else ():
            account = number(p["account_id"])
            if account not in (0, 4294967295):
                players[p["match_id"]][number(p["player_slot"]) >= 128].append(
                    str(account)
                )
        for r in csv_rows(f"{year}-main_metadata.csv.gz"):
            mid = r["match_id"]
            if mid in seen:
                continue
            seen.add(mid)
            t = teams.get(mid, {})
            recovered = extra.get(mid, {})
            for i, side in enumerate(("radiant", "dire")):
                if not players[mid][i]:
                    players[mid][i] = [
                        str(x)
                        for x in recovered.get(side + "_players", [])
                        if x and str(x) not in ("0", "4294967295")
                    ]
            sides = []
            for side in ("radiant", "dire"):
                source_ids = (
                    t.get(side + ".team_id"),
                    r[side + "_team_id"],
                    recovered.get(side + "_team_id"),
                )
                key = str(next((number(v) for v in source_ids if number(v) > 0), 0))
                sides.append(
                    (
                        key,
                        t.get(side + ".name")
                        or recovered.get("rt" if side == "radiant" else "dt")
                        or key,
                    )
                )
            fmt = number(r["series_type"]) if r["series_type"] else None
            sid = number(r["series_id"])
            key = f"{r['leagueid']}:{sid}" if sid else f"map-{mid}"
            ts = int(
                datetime.fromisoformat(r["start_date_time"])
                .replace(tzinfo=UTC)
                .timestamp()
            )
            groups[key].append(
                (
                    ts,
                    mid,
                    sides,
                    fmt,
                    r["radiant_win"],
                    number(r["duration"]),
                    r["leagueid"],
                )
            )
    records, missing = [], Counter()
    for key, games in groups.items():
        games.sort()
        start, mid, sides, fmt, _, _, league = games[0]
        if start >= END:
            continue
        initial = []
        for i, ((key_id, name), ps) in enumerate(zip(sides, players[mid])):
            # An anonymous organization still has the actual first-map roster.
            fallback = f"unknown-{key}-{i}"
            known = key_id != "0" and sides[0][0] != sides[1][0]
            initial.append(
                Side(
                    key_id if known else fallback,
                    name if name not in ("0", "<UNKNOWN>") else ("Radiant", "Dire")[i],
                    lineup(ps),
                )
            )
        a, b = initial
        if any(s.key.startswith("unknown-") for s in initial):
            missing["anonymous_teams_scored_by_roster"] += int(START <= start)
        wins = Counter()
        coherent = True
        finish = start
        for ts, game_id, pair, _, radiant_win, duration, _ in games:
            finish = max(finish, ts + (duration if duration > 0 else 86400))
            if radiant_win.lower() not in ("true", "false"):
                coherent = False
                continue
            if game_id == mid:
                order = (a, b)
            elif {x[0] for x in pair} == {a.key, b.key}:
                order = (a, b) if pair[0][0] == a.key else (b, a)
            else:
                r_players, d_players = map(set, players[game_id])
                direct = max(
                    len(r_players.intersection(a.players)),
                    len(d_players.intersection(b.players)),
                )
                reverse = max(
                    len(r_players.intersection(b.players)),
                    len(d_players.intersection(a.players)),
                )
                if max(direct, reverse) < 3 or min(direct, reverse) >= 3:
                    coherent = False
                    continue
                order = (a, b) if direct > reverse else (b, a)
            wins[order[radiant_win.lower() != "true"].key] += 1
        needed = {0: 1, 1: 2, 2: 3}.get(fmt)
        # A partial BO3 (including 1-1) has no verified series winner.
        winner = None
        if coherent and needed and wins and (not key.startswith("map-") or needed == 1):
            top, count = wins.most_common(1)[0]
            if count == needed and sum(wins.values()) - count < needed:
                winner = top
        records.append(
            (
                Fixture("dota", key, start, league, a, b),
                Result(winner, finish, len(games)),
            )
        )
    return records, missing


def _cs_lineups():
    tables = {}
    with (RAW / "game_data_rh.csv").open(newline="") as file:
        for r in csv.DictReader(file):
            sides = [
                lineup(r[f"team{i}_p{n}_name"].strip().casefold() for n in range(1, 6))
                for i in (1, 2)
            ]
            # The detail and listing pages have independent left/right order.
            # Half totals identify the row's team in the archival join only.
            left = int(r["team1_half1_t"]) + int(r["team1_half2_ct"])
            right = int(r["team2_half1_ct"]) + int(
                r["team1_half2_t"] or r["team2_half2_t"]
            )
            tables[r["game_link"]] = ((left, right), sides)
    return tables


def cs():
    tables = _cs_lineups()
    groups = defaultdict(list)
    seen = set()
    with (RAW / "historic_games_list.csv").open(newline="") as file:
        for r in csv.DictReader(file):
            link = r["game_link"]
            if link in seen:
                continue
            seen.add(link)
            start = int(r["date_unix"]) // 1000
            if start >= END:
                continue
            teams = tuple(r[k].strip() for k in ("team1", "team2"))
            values = [r[k].strip(" ()") for k in ("team1_rounds", "team2_rounds")]
            score = (
                tuple(map(int, values)) if all(x.isdigit() for x in values) else None
            )
            map_id = int(link.split("/")[-2])
            groups[(start, r["event_name"].strip(), tuple(sorted(teams)))].append(
                (map_id, link, teams, score)
            )
    records = []
    missing = Counter()
    last_lineup = {}
    opponents = {}
    pending = deque()
    audited, conflicts = 0, 0
    for (start, event, names), maps in sorted(groups.items()):
        # Wait a full day before using older records, including around the split.
        while pending and pending[0][0] < start:
            _, old_teams, known, raw = pending.popleft()
            for team, players in zip(old_teams, known):
                if players:
                    last_lineup[team] = set(players)
            for players in raw:
                if players:
                    opponents[players] = set(old_teams)
        maps.sort()
        map_id, link, teams, score = maps[0]
        halves, rosters = tables.get(link, (None, ((), ())))
        # Reconstruct a labeled training example from two independent source tables.
        # Test assignments use only the two actual fives and older squad memberships.
        verified = None
        if score and score[0] != score[1]:
            if halves == score:
                verified = rosters
            elif halves == score[::-1]:
                verified = rosters[::-1]
        ordered = verified if start + 86400 < START else None
        if not ordered:
            options = []
            for side_order in (rosters, rosters[::-1]):
                supports = []
                for team, players in zip(teams, side_order):
                    overlap = len(last_lineup.get(team, set()).intersection(players))
                    shared = opponents.get(players, set()).intersection(teams)
                    supports.append(overlap >= 3 or shared == {team})
                options.append(any(supports))
            ordered = (
                rosters
                if options == [True, False]
                else rosters[::-1]
                if options == [False, True]
                else ((), ())
            )
        if start >= START and verified and all(ordered):
            audited += 1
            conflicts += int(tuple(verified) != tuple(ordered))
        sides = {t: Side(t.casefold(), t, ps) for t, ps in zip(teams, ordered)}
        pending.append((start + 86400, teams, ordered, rosters))
        a, b = [sides[t] for t in names]
        if not a.key or not b.key or a.key == b.key:
            missing["unidentified_teams"] += int(START <= start)
            continue
        wins = Counter(
            pair[int(s[1] > s[0])].casefold()
            for _, _, pair, s in maps
            if s and s[0] != s[1]
        )
        winner = (
            max(wins, key=wins.get)
            if wins[a.key] != wins[b.key] and all(m[3] for m in maps)
            else None
        )
        # This archive only supplies scheduled starts. Allow a full day to settle.
        result = Result(winner, start + 86400, len(maps))
        records.append((Fixture("cs", str(map_id), start, event, a, b), result))
    missing["roster_audited"] = audited
    missing["roster_assignment_disagreements"] = conflicts
    return records, missing
