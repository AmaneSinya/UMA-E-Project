"""Extract all racecourse/track data from the game's master.mdb into a
standalone SQLite database (data/uma_courses.db), as a companion to
data/uma_skills.db for a future skill-efficiency-per-course service.

master.mdb tables used:
  - race_track            one row per physical venue (Sapporo, Tokyo, ...),
                           gate/camera/flag presentation flags only -- no
                           surface or distance (that's per course_set).
  - race_course_set        one row per (track, distance, ground, direction)
                           combination actually run in-game -- this is the
                           "course" a race takes place on. inout/turn/
                           tight_track/run_up describe the specific path
                           taken on that track for this distance.
  - race_course_set_status per-course-set status/condition link
                           (course_set_status_id -> target_status_1/2).
  - race                  named races (e.g. Japan Cup), each pinned to one
                           course_set via `course_set`.
  - race_condition        season/weather/ground-type -> ground(condition)
                           probability weighting.
  - race_proper_distance_rate / race_proper_ground_rate /
    race_proper_runningstyle_rate   aptitude-rank (S/A/B/C/D/E/F/G, id 1-8)
                                     -> stat-multiplier tables. These are
                                     fixed lookup tables, not per-course, but
                                     are required alongside course distance/
                                     ground/running-style to reproduce the
                                     game's speed formula.
  - race_fence_set        inner-fence-position-by-segment sets referenced by
                           race_course_set.fence_set.
  - race_overrun_pattern  post-finish-line overrun animation per finish rank
                           (cosmetic, kept for completeness).
  - text_data             localized strings; category 31 = plain track name
                           (indexed by race_track.id), category 33 = race
                           name (indexed by race.id).

NOTE: this only covers metadata present in master.mdb (track/distance/
ground/direction identity, aptitude-rate tables, and which named races run
on which course). It does NOT include the physical course geometry (corner
start/end position, slope position and grade, final-straight length) that a
real skill-activation simulator needs -- that geometry lives in separate
Unity course asset files, not in master.mdb, and would need to be extracted
from the game client's AssetBundles instead.

Run from the project root: python scripts/build_course_db.py
"""
import sqlite3
from pathlib import Path

MASTER_DB = Path(r"C:\kakaogames\umamusume\client\Assets\master\master.mdb")
ROOT = Path(__file__).resolve().parent.parent
OUT_DB = ROOT / "data" / "uma_courses.db"

if OUT_DB.exists():
    OUT_DB.unlink()

con = sqlite3.connect(str(OUT_DB))
con.execute("ATTACH DATABASE ? AS src", (str(MASTER_DB),))

con.executescript(
    """
    CREATE TABLE race_tracks AS
    SELECT rt.*, t.text AS name_kr
    FROM src.race_track rt
    LEFT JOIN src.text_data t ON t.category = 31 AND t."index" = rt.id;

    CREATE TABLE race_course_sets AS
    SELECT cs.*, rt.name_kr AS track_name
    FROM src.race_course_set cs
    LEFT JOIN race_tracks rt ON rt.id = cs.race_track_id;

    CREATE TABLE race_course_set_status AS
    SELECT * FROM src.race_course_set_status;

    CREATE TABLE races AS
    SELECT r.*, t.text AS name_kr, cs.track_name, cs.distance, cs.ground, cs.turn
    FROM src.race r
    LEFT JOIN src.text_data t ON t.category = 33 AND t."index" = r.id
    LEFT JOIN race_course_sets cs ON cs.id = r.course_set;

    CREATE TABLE race_condition AS
    SELECT * FROM src.race_condition;

    CREATE TABLE race_proper_distance_rate AS
    SELECT * FROM src.race_proper_distance_rate;

    CREATE TABLE race_proper_ground_rate AS
    SELECT * FROM src.race_proper_ground_rate;

    CREATE TABLE race_proper_runningstyle_rate AS
    SELECT * FROM src.race_proper_runningstyle_rate;

    CREATE TABLE race_fence_set AS
    SELECT * FROM src.race_fence_set;

    CREATE TABLE race_overrun_pattern AS
    SELECT * FROM src.race_overrun_pattern;

    CREATE INDEX idx_rcs_track ON race_course_sets(race_track_id);
    CREATE INDEX idx_races_course_set ON races(course_set);
    """
)
con.commit()

counts = {}
for tbl in [
    "race_tracks", "race_course_sets", "race_course_set_status", "races",
    "race_condition", "race_proper_distance_rate", "race_proper_ground_rate",
    "race_proper_runningstyle_rate", "race_fence_set", "race_overrun_pattern",
]:
    counts[tbl] = con.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]

con.close()

print(f"wrote {OUT_DB}")
for tbl, n in counts.items():
    print(f"  {tbl}: {n} rows")
