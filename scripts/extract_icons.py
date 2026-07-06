"""Copy one representative icon per costume card from Resource/chara_icon into assets/icons.

Each entry in data/uma_characters_ko.json is a specific costume/card (char_id
here is the 6-digit card id, e.g. 100101). The icon files in
Resource/chara_icon are keyed by "dress id" (master.mdb dress_data), which is
a SEPARATE numbering scheme from card id -- they often look alike for the
first costume or two, but that's coincidence, not a real link, and matching
by numeric coincidence silently pairs some cards with the wrong costume's art
(verified example: card 100102 "스페셜 위크 (여름)" numerically coincides with
dress 100102, but dress 100102 is actually a 총대장/commander outfit -- its
real Summer dress is 100130).

The reliable join key (verified against master.mdb) is release timestamp:
card_data.start_date == dress_data.start_time for the same chara_id. The
"오리지널"/original card is the one exception -- its card start_date is the
game's 2017 launch date, while its dress start_time is a later date shared by
all characters (a 2021-02-24 dress-system migration), so we instead identify
it via dress_data.general_purpose=1, which marks exactly one default dress
per character.

Resolution order per card:
  1. Exact start_date == start_time match within the same chara_id.
  2. Closest start_time within 1 day, if one exists.
  3. If this card is the character's earliest (original) card, use the
     general_purpose=1 dress for that character.
  4. Otherwise (card missing from this master.mdb snapshot, or truly
     unresolvable), reuse another sibling costume's already-resolved icon
     for the same base character rather than guessing -- still a genuine,
     unedited game asset, just not this costume's own art.

Run from the project root: python scripts/extract_icons.py
"""
import json
import shutil
import sqlite3
from pathlib import Path

MASTER_DB = Path(r"C:\kakaogames\umamusume\client\Assets\master\master.mdb")
ROOT = Path(__file__).resolve().parent.parent
TOLERANCE_SECONDS = 86400

chars = json.loads((ROOT / "data" / "uma_characters_ko.json").read_text(encoding="utf-8"))
src_dir = ROOT / "Resource" / "chara_icon"
dst_dir = ROOT / "assets" / "icons"
dst_dir.mkdir(parents=True, exist_ok=True)

conn = sqlite3.connect(str(MASTER_DB))
cur = conn.cursor()

cur.execute("select id, chara_id, start_date from card_data")
card_rows = {r[0]: (r[1], r[2]) for r in cur.fetchall()}

cur.execute("select id, chara_id, start_time, general_purpose from dress_data")
dress_by_chara = {}
for did, chara_id, start_time, gp in cur.fetchall():
    dress_by_chara.setdefault(chara_id, []).append((did, start_time, gp))

# earliest card per base character, used to detect the "오리지널" card
earliest_card = {}
for c in chars:
    cid = c["char_id"]
    if cid not in card_rows:
        continue
    chara_id, start_date = card_rows[cid]
    if chara_id not in earliest_card or start_date < earliest_card[chara_id][1]:
        earliest_card[chara_id] = (cid, start_date)


def icon_path(base_id, dress_id):
    p = src_dir / f"chr_icon_{base_id}_{dress_id}_01.png"
    return p if p.exists() else None


def resolve_dress_id(card_id):
    if card_id not in card_rows:
        return None
    chara_id, start_date = card_rows[card_id]
    dresses = dress_by_chara.get(chara_id, [])
    if not dresses:
        return None

    exact = [d for d, t, _ in dresses if t == start_date]
    if exact:
        return exact[0]

    closest = min(dresses, key=lambda d: abs(d[1] - start_date))
    if abs(closest[1] - start_date) <= TOLERANCE_SECONDS:
        return closest[0]

    if earliest_card.get(chara_id, (None,))[0] == card_id:
        gp = [d for d, t, g in dresses if g == 1]
        if gp:
            return sorted(gp)[0]

    return None


by_base = {}
for c in chars:
    by_base.setdefault(str(c["char_id"])[:4], []).append(str(c["char_id"]))

resolved_icon = {}  # card_id -> Path, filled in card order so siblings can reuse earlier resolutions
own, reused, missing = 0, 0, []

for c in sorted(chars, key=lambda c: c["char_id"]):
    card_id = c["char_id"]
    base_id = str(card_id)[:4]

    dress_id = resolve_dress_id(card_id)
    found = icon_path(base_id, dress_id) if dress_id is not None else None

    if found:
        resolved_icon[card_id] = found
        own += 1
    else:
        sibling = None
        for sibling_id in sorted((int(x) for x in by_base[base_id])):
            if sibling_id in resolved_icon:
                sibling = resolved_icon[sibling_id]
                break
        if sibling is None:
            for sibling_id in sorted((int(x) for x in by_base[base_id])):
                p = icon_path(base_id, sibling_id)
                if p:
                    sibling = p
                    break
        if sibling:
            resolved_icon[card_id] = sibling
            reused += 1
        else:
            missing.append(card_id)

for card_id, path in resolved_icon.items():
    shutil.copyfile(path, dst_dir / f"{card_id}.png")

print(f"own costume icon (DB-verified): {own}, reused a sibling costume's icon: {reused}, missing entirely: {len(missing)}")
if missing:
    print("missing:", missing)
