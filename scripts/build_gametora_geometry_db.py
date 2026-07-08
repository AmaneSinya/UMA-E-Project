"""Pull GameTora's own racetrack geometry data into data/uma_courses.db,
as a second, independently-sourced set of tables alongside the
course_geometry_* tables scraped from kouryaku.tools.

GameTora (a Next.js static export) loads this data client-side from a
content-hashed JSON file rather than embedding it server-side or exposing a
stable URL, so the hash has to be resolved through its own manifest first:

    https://gametora.com/data/manifests/umamusume.json   maps logical
        dataset names (e.g. "racetracks") to their current content hash
    https://gametora.com/data/umamusume/racetracks.<hash>.json   the actual
        per-course geometry data

Its schema is richer than kouryaku.tools's rendered chart in a few ways
worth keeping separately rather than merging:
  - corners carry a `number` (1st/2nd/3rd/4th corner)
  - `laps` splits multi-lap courses (distances that loop past the start)
  - `spurtStart` gives lap + location tags (e.g. "final_corner"), not just
    a raw meter offset
  - `statThresholds`, `noMansLand`, `overlaps`, `terrainChanges` (dirt/turf
    transition courses) have no equivalent in the kouryaku.tools chart at all
  - slope grade is a raw fixed-point int (percent * 10000, e.g. -15000 for
    -1.5%) rather than a plain percent string

Cross-checked against course_geometry_slopes (kouryaku.tools) for course
10508: both agree on -1.5%/175-350m and +1.5%/1000-1175m.

Requires: pip install requests

Run from the project root: python scripts/build_gametora_geometry_db.py
"""
import json
import sqlite3
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "data" / "uma_courses.db"
MANIFEST_URL = "https://gametora.com/data/manifests/umamusume.json"
DATA_URL_TMPL = "https://gametora.com/data/umamusume/racetracks.{}.json"
ORIGIN = "gametora"


def fetch_racetracks_json():
    manifest = requests.get(MANIFEST_URL, timeout=20).json()
    data_hash = manifest["racetracks"]
    return requests.get(DATA_URL_TMPL.format(data_hash), timeout=20).json()


def main():
    tracks = fetch_racetracks_json()

    con = sqlite3.connect(str(DB))
    con.executescript(
        """
        DROP TABLE IF EXISTS gt_course_meta;
        DROP TABLE IF EXISTS gt_course_corners;
        DROP TABLE IF EXISTS gt_course_straights;
        DROP TABLE IF EXISTS gt_course_slopes;
        DROP TABLE IF EXISTS gt_course_phases;
        DROP TABLE IF EXISTS gt_course_laps;
        DROP TABLE IF EXISTS gt_course_terrain_changes;

        CREATE TABLE gt_course_meta (
            course_id INTEGER PRIMARY KEY,
            track_id INTEGER,
            length INTEGER,
            terrain INTEGER,
            turn INTEGER,
            inout INTEGER,
            distance_type INTEGER,
            position_keep_end INTEGER,
            spurt_start_meters INTEGER,
            spurt_start_lap INTEGER,
            spurt_start_location TEXT,
            stat_thresholds TEXT,
            no_mans_land TEXT,
            overlaps TEXT,
            origin TEXT
        );
        CREATE TABLE gt_course_corners (
            course_id INTEGER, number INTEGER, start_m INTEGER, end_m INTEGER, origin TEXT
        );
        CREATE TABLE gt_course_straights (
            course_id INTEGER, seq INTEGER, front_type INTEGER, start_m INTEGER, end_m INTEGER, origin TEXT
        );
        CREATE TABLE gt_course_slopes (
            course_id INTEGER, seq INTEGER, slope_raw INTEGER, slope_pct REAL, start_m INTEGER, end_m INTEGER, origin TEXT
        );
        CREATE TABLE gt_course_phases (
            course_id INTEGER, phase_id INTEGER, start_m INTEGER, end_m INTEGER, origin TEXT
        );
        CREATE TABLE gt_course_laps (
            course_id INTEGER, lap INTEGER, start_m INTEGER, end_m INTEGER, origin TEXT
        );
        CREATE TABLE gt_course_terrain_changes (
            course_id INTEGER, start_m INTEGER, terrain INTEGER, origin TEXT
        );
        """
    )

    n_courses = 0
    for track in tracks:
        track_id = int(track["id"])
        for c in track["courses"]:
            cid = c["id"]
            n_courses += 1
            spurt = c.get("spurtStart") or {}
            con.execute(
                """INSERT INTO gt_course_meta VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    cid, track_id, c.get("length"), c.get("terrain"), c.get("turn"),
                    c.get("inout"), c.get("distance"), c.get("positionKeepEnd"),
                    spurt.get("meters"), spurt.get("lap"),
                    json.dumps(spurt.get("location"), ensure_ascii=False),
                    json.dumps(c.get("statThresholds"), ensure_ascii=False),
                    json.dumps(c.get("noMansLand"), ensure_ascii=False),
                    json.dumps(c.get("overlaps"), ensure_ascii=False),
                    ORIGIN,
                ),
            )
            con.executemany(
                "INSERT INTO gt_course_corners VALUES (?,?,?,?,?)",
                [(cid, co["number"], co["start"], co["end"], ORIGIN) for co in c.get("corners", [])],
            )
            con.executemany(
                "INSERT INTO gt_course_straights VALUES (?,?,?,?,?,?)",
                [(cid, i, s.get("frontType"), s["start"], s["end"], ORIGIN)
                 for i, s in enumerate(c.get("straights", []))],
            )
            con.executemany(
                "INSERT INTO gt_course_slopes VALUES (?,?,?,?,?,?,?)",
                [(cid, i, s["slope"], s["slope"] / 10000, s["start"], s["end"], ORIGIN)
                 for i, s in enumerate(c.get("slopes", []))],
            )
            con.executemany(
                "INSERT INTO gt_course_phases VALUES (?,?,?,?,?)",
                [(cid, p["id"], p["start"], p["end"], ORIGIN) for p in c.get("phases", [])],
            )
            con.executemany(
                "INSERT INTO gt_course_laps VALUES (?,?,?,?,?)",
                [(cid, l["lap"], l["start"], l["end"], ORIGIN) for l in c.get("laps", [])],
            )
            con.executemany(
                "INSERT INTO gt_course_terrain_changes VALUES (?,?,?,?)",
                [(cid, t["start"], t["terrain"], ORIGIN) for t in c.get("terrainChanges", [])],
            )
    con.commit()

    counts = {}
    for tbl in ["gt_course_meta", "gt_course_corners", "gt_course_straights",
                "gt_course_slopes", "gt_course_phases", "gt_course_laps", "gt_course_terrain_changes"]:
        counts[tbl] = con.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]
    con.close()

    print(f"parsed {n_courses} courses from gametora")
    for tbl, n in counts.items():
        print(f"  {tbl}: {n} rows")


if __name__ == "__main__":
    main()
