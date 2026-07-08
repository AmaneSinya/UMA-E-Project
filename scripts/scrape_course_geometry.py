"""Fill in the track geometry that master.mdb doesn't have (corner/straight
boundaries, slope grade by section, race-phase boundaries) by scraping
https://xn--gck1f423k.xn--1bvt37a.tools/race/courses/<id> -- a community
site that server-renders this data as plain, structured HTML (no JS
execution needed).

This is the piece we couldn't find in the game's own asset bundles: the
in-game course models are 3D meshes with no simple "corner starts at Xm"
field to read out (see scripts/build_race_params_db.py's docstring for what
*was* recoverable directly from the client). Everything else in data/
uma_courses.db (track list, distances, named races, aptitude-rate tables)
came straight from master.mdb; only the four tables below are sourced
externally and carry an `origin='kouryaku.tools'` marker column for that
reason.

HTML structure (verified 2026-07 against courses 10101 and 10508):
  <div class="...courseChart_component_slope__section...">        one row per
    slope segment; style="width:X%" of total distance, a
    ...slopeLabel...>N<!-- -->%</div> grade string, and (except the first
    segment) a ...distanceLabel...>M</div> giving the segment's START
    distance in meters (comma-thousands, e.g. "1,000").
  <div class="...courseChart_component_course__section--straight/corner...">
    same convention: width%, and a distanceLabel giving the START distance
    (except the first section, which always starts at 0).
  <div class="...courseChart_component_phase__opening/middle/final...">
    same convention for the 序盤/中盤/終盤 (opening/middle/final) phase split.
  <div class="...courseChart_component_others__last...">                the
    last-spurt zone's start distance.

Run from the project root: python scripts/scrape_course_geometry.py
"""
import re
import sqlite3
import time
from pathlib import Path

import requests
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "data" / "uma_courses.db"
BASE_URL = "https://xn--gck1f423k.xn--1bvt37a.tools/race/courses/{}"
ORIGIN = "kouryaku.tools"

DISTANCE_TITLE_RE = re.compile(r"(\d+)m（(芝|ダート)）")
WIDTH_RE = re.compile(r"width:([\d.]+)%")


def to_int(s):
    return int(s.replace(",", "")) if s else None


def _own_distance_label(div):
    """The distanceLabel div that is a direct child of this section div (not
    one belonging to a nested descendant), or None."""
    for child in div.find_all("div", recursive=False):
        classes = child.get("class") or []
        if any("distanceLabel" in c for c in classes):
            return to_int(child.get_text(strip=True))
    return None


def _resolve_boundaries(items, total_distance):
    """First item always starts at 0; every other item's own label is its
    start; each item's end is the next item's start (or total_distance)."""
    for i, item in enumerate(items):
        item["start_m"] = 0 if i == 0 else item["start_label"]
    for i, item in enumerate(items):
        item["end_m"] = items[i + 1]["start_m"] if i + 1 < len(items) else total_distance


def parse_course(html, course_id):
    soup = BeautifulSoup(html, "html.parser")

    title_el = soup.find(class_=re.compile("headlineDefault_component_headlineDefault__body"))
    m = DISTANCE_TITLE_RE.search(title_el.get_text()) if title_el else None
    total_distance = int(m.group(1)) if m else None

    chart = soup.find(class_=re.compile(r"^courseChart_component_courseChart_"))
    if chart is None:
        return {"course_id": course_id, "total_distance": total_distance,
                "sections": [], "slopes": [], "phases": [], "last_spurt_start_m": None}

    sections = []
    for div in chart.find_all(class_=re.compile(r"course__section--(straight|corner)")):
        width_m = WIDTH_RE.search(div.get("style", ""))
        kind = "corner" if "section--corner" in " ".join(div.get("class")) else "straight"
        sections.append({
            "kind": kind,
            "width_pct": float(width_m.group(1)) if width_m else None,
            "start_label": _own_distance_label(div),
        })
    if not sections:
        # some overseas courses (e.g. Longchamp 1000m, a pure sprint straight)
        # have no corners at all, so the site renders no section divs
        sections = [{"kind": "straight", "width_pct": 100.0, "start_label": None}]
    for i, sec in enumerate(sections):
        sec["seq"] = i
    _resolve_boundaries(sections, total_distance)

    slopes = []
    for div in chart.find_all(class_=re.compile(r"^courseChart_component_slope__section__")):
        width_m = WIDTH_RE.search(div.get("style", ""))
        grade_el = div.find(class_=re.compile("slopeLabel"))
        grade_text = grade_el.get_text(strip=True).replace("%", "") if grade_el else None
        slopes.append({
            "width_pct": float(width_m.group(1)) if width_m else None,
            "grade_pct": float(grade_text) if grade_text not in (None, "") else None,
            "start_label": _own_distance_label(div),
        })
    for i, sl in enumerate(slopes):
        sl["seq"] = i
    _resolve_boundaries(slopes, total_distance)

    phases = []
    for phase_name in ("opening", "middle", "final"):
        div = chart.find(class_=re.compile(rf"^courseChart_component_phase__{phase_name}__"))
        if div is not None:
            phases.append({"phase": phase_name, "start_label": _own_distance_label(div)})
    _resolve_boundaries(phases, total_distance)

    last_div = chart.find(class_=re.compile(r"^courseChart_component_others__last__"))
    last_spurt_start_m = _own_distance_label(last_div) if last_div is not None else None

    return {
        "course_id": course_id,
        "total_distance": total_distance,
        "sections": sections,
        "slopes": slopes,
        "phases": phases,
        "last_spurt_start_m": last_spurt_start_m,
    }


def main():
    con = sqlite3.connect(str(DB))
    course_ids = [r[0] for r in con.execute("SELECT id FROM race_course_sets ORDER BY id")]

    con.executescript(
        """
        DROP TABLE IF EXISTS course_geometry_sections;
        DROP TABLE IF EXISTS course_geometry_slopes;
        DROP TABLE IF EXISTS course_geometry_phases;
        DROP TABLE IF EXISTS course_geometry_meta;

        CREATE TABLE course_geometry_meta (
            course_id INTEGER PRIMARY KEY,
            total_distance INTEGER,
            last_spurt_start_m INTEGER,
            origin TEXT
        );
        CREATE TABLE course_geometry_sections (
            course_id INTEGER, seq INTEGER, kind TEXT, start_m INTEGER, end_m INTEGER, origin TEXT
        );
        CREATE TABLE course_geometry_slopes (
            course_id INTEGER, seq INTEGER, grade_pct REAL, start_m INTEGER, end_m INTEGER, origin TEXT
        );
        CREATE TABLE course_geometry_phases (
            course_id INTEGER, phase TEXT, start_m INTEGER, end_m INTEGER, origin TEXT
        );
        """
    )

    session = requests.Session()
    session.headers.update({"User-Agent": "Mozilla/5.0 (data collection for personal fan project)"})

    ok, failed = 0, []
    for course_id in course_ids:
        try:
            resp = session.get(BASE_URL.format(course_id), timeout=20)
            resp.raise_for_status()
            parsed = parse_course(resp.text, course_id)
            if not parsed["sections"]:
                raise ValueError("no course sections parsed")

            con.execute(
                "INSERT INTO course_geometry_meta VALUES (?, ?, ?, ?)",
                (course_id, parsed["total_distance"], parsed["last_spurt_start_m"], ORIGIN),
            )
            con.executemany(
                "INSERT INTO course_geometry_sections VALUES (?, ?, ?, ?, ?, ?)",
                [(course_id, s["seq"], s["kind"], s["start_m"], s["end_m"], ORIGIN) for s in parsed["sections"]],
            )
            con.executemany(
                "INSERT INTO course_geometry_slopes VALUES (?, ?, ?, ?, ?, ?)",
                [(course_id, s["seq"], s["grade_pct"], s["start_m"], s["end_m"], ORIGIN) for s in parsed["slopes"]],
            )
            con.executemany(
                "INSERT INTO course_geometry_phases VALUES (?, ?, ?, ?, ?)",
                [(course_id, p["phase"], p["start_m"], p["end_m"], ORIGIN) for p in parsed["phases"]],
            )
            con.commit()
            ok += 1
        except Exception as e:
            failed.append((course_id, str(e)))
        time.sleep(0.3)  # be polite to the site

    con.close()
    print(f"done: {ok}/{len(course_ids)} courses parsed")
    if failed:
        print("failed:", failed)


if __name__ == "__main__":
    main()
