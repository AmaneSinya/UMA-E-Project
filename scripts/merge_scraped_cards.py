"""Merge scripts/scrape/result_*.json (per-costume-card scrape output) into
data/uma_characters_ko.json / .csv, replacing the old one-row-per-base-character
data with one row per costume card (card_id).

Each scraped target_races entry is a full sentence like "국화상에서 3착 이내" or
"주니어급 데뷔전 레이스에 참가" — we strip the trailing condition and keep only
entries that match a canonical race name from data/uma_races_ko.json. Generic,
non-race conditions (e.g. "G1에서 3번 3착 이내로 입상한다", "팬 3000명 이상") don't
match anything and are dropped, with a log line so they can be reviewed.

data/target_race_fixes.json (curated against GameTora objectiveData, 2026-07-09)
overrides the whole target_races list for cards the text scrape got wrong: goals
whose race had no Korean name on the page were silently dropped, and selectable
goals (one objective offering a choice of races, e.g. Fuji Kiseki's NHK Mile Cup
vs Japan Derby) only kept the default option. In the fixed lists an entry is
either a race-name string (fixed goal) or an array of race-name options
(selectable goal, first option = in-game default).

Run from the project root: python scripts/merge_scraped_cards.py
"""
import csv
import glob
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
races = json.loads((ROOT / "data" / "uma_races_ko.json").read_text(encoding="utf-8"))
canonical_names = {r["name"] for r in races}
target_race_fixes = json.loads((ROOT / "data" / "target_race_fixes.json").read_text(encoding="utf-8"))
for card_id, goals in target_race_fixes.items():
    for goal in goals:
        for name in (goal if isinstance(goal, list) else [goal]):
            assert name in canonical_names, f"target_race_fixes.json {card_id}: unknown race '{name}'"

APT_KEYS = ["잔디", "더트", "단거리", "마일", "중거리", "장거리", "도주", "선행", "선입", "추입"]


def extract_race_name(raw):
    text = raw.strip()
    if text in canonical_names:
        return text
    text2 = re.sub(r"\s*레이스에\s*참가$", "", text)
    if text2 in canonical_names:
        return text2
    if "에서" in text:
        candidate = text.split("에서")[0].strip()
        if candidate in canonical_names:
            return candidate
    return None


cards = {}
dropped_log = []
for path in sorted(glob.glob(str(ROOT / "scripts" / "scrape" / "result_*.json"))):
    entries = json.loads(Path(path).read_text(encoding="utf-8"))
    for e in entries:
        card_id = e["card_id"]
        if card_id in cards:
            continue  # keep first occurrence if a card appears in more than one chunk

        if str(card_id) in target_race_fixes:
            target_races = target_race_fixes[str(card_id)]
        else:
            target_races = []
            for raw in e.get("target_races", []):
                name = extract_race_name(raw)
                if name:
                    target_races.append(name)
                else:
                    dropped_log.append(f"{card_id} {e.get('name_ko')}: dropped '{raw}'")

        costume = (e.get("costume_label") or "").strip()
        display_name = f"{e['name_ko']} ({costume})" if costume else e["name_ko"]

        aptitude = {k: e["aptitude"].get(k, "") for k in APT_KEYS}

        cards[card_id] = {
            "char_id": card_id,
            "name": display_name,
            "aptitude": aptitude,
            "target_races": target_races,
        }

result = [cards[k] for k in sorted(cards)]

out_json = ROOT / "data" / "uma_characters_ko.json"
out_json.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

out_csv = ROOT / "data" / "uma_characters_ko.csv"
with out_csv.open("w", encoding="utf-8-sig", newline="") as f:
    writer = csv.writer(f)
    writer.writerow(["char_id", "name", *APT_KEYS, "target_races"])
    for c in result:
        goals_text = "; ".join(
            "|".join(g) if isinstance(g, list) else g for g in c["target_races"]
        )
        writer.writerow([c["char_id"], c["name"], *[c["aptitude"][k] for k in APT_KEYS], goals_text])

print(f"merged {len(result)} cards from {len(glob.glob(str(ROOT / 'scripts' / 'scrape' / 'result_*.json')))} result files")
if dropped_log:
    print(f"dropped {len(dropped_log)} non-race target entries (expected for fan-count/generic conditions):")
    for line in dropped_log[:50]:
        print(" ", line)
    if len(dropped_log) > 50:
        print(f"  ... and {len(dropped_log) - 50} more")
