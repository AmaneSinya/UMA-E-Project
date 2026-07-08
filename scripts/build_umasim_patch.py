# -*- coding: utf-8 -*-
"""umasim 저장소 데이터에서 코스/스킬 보강 패치(data_umasim_patch.js)를 생성한다.

입력 (umasim 클론 경로를 인자로 받음):
  - race/.../data/rawData.kt : 코스 JSON (slopes, finishTime, courseSetStatus, runUp)
  - data/skill_data.txt      : 스킬 메타 (cd 쿨다운, activateLot)

출력:
  - js/course/data_umasim_patch.js
    window.UMA_UMASIM_PATCH = {
      courses: { "<courseId>": { slopes:[[slopePercent,start,end],...], ft:[min,max], runUp:n, stats:[...] } },
      skills:  { "<skillId>": { cd:<sec-coef>, lot:0|1 } }
    }

수치 데이터(게임 상수)만 추출하며 umasim 코드는 포함하지 않는다.
"""
import json
import re
import sys
import io
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_raw_course_json(umasim_root: Path):
    text = (umasim_root / "race/src/commonMain/kotlin/io/github/mee1080/umasim/race/data/rawData.kt").read_text(
        encoding="utf-8")
    m = re.search(r'rawCourseData = """\s*(\{.*)"""', text, re.S)
    if not m:
        raise RuntimeError("rawCourseData block not found")
    return json.loads(m.group(1))


def load_skill_data(umasim_root: Path):
    text = (umasim_root / "data/skill_data.txt").read_text(encoding="utf-8")
    # kotlinx.serialization은 trailing comma 허용 → 표준 JSON으로 정리
    text = re.sub(r",\s*([\]}])", r"\1", text)
    return json.loads(text)


def load_existing_course_ids():
    text = (ROOT / "js/course/data_courses.js").read_text(encoding="utf-8")
    m = re.search(r"window\.UMA_COURSE_DATA = (\{.*\});?\s*$", text, re.S)
    data = json.loads(m.group(1).rstrip(";"))
    return data["courses"]


def load_existing_skill_ids():
    text = (ROOT / "js/course/data_skills.js").read_text(encoding="utf-8")
    m = re.search(r"window\.UMA_SKILL_DATA = (\{.*\});?\s*$", text, re.S)
    data = json.loads(m.group(1).rstrip(";"))
    return set(data["skills"].keys())


def main():
    umasim_root = Path(sys.argv[1])
    raw = load_raw_course_json(umasim_root)
    skills = load_skill_data(umasim_root)
    my_courses = load_existing_course_ids()
    my_skill_ids = load_existing_skill_ids()

    # ---- 코스 패치 ----
    course_patch = {}
    matched = 0
    slope_added = 0
    for loc_id, loc in raw.items():
        for cid, c in loc["courses"].items():
            if cid not in my_courses:
                continue
            matched += 1
            slopes = [
                [round(s["slope"] * 0.0001, 4), s["start"], s["start"] + s["length"]]
                for s in c.get("slopes", [])
            ]
            entry = {
                "slopes": slopes,
                "ft": [c["finishTimeMin"], c["finishTimeMax"]],
                "runUp": c.get("runUp", 0),
                "stats": c.get("courseSetStatus", []),
            }
            course_patch[cid] = entry
            if slopes and not my_courses[cid].get("slopes"):
                slope_added += 1

    # ---- 스킬 메타 패치 ----
    skill_patch = {}
    id_hit = 0
    for sk in skills:
        sid = sk["id"]
        if sid not in my_skill_ids:
            continue
        id_hit += 1
        invokes = sk.get("invokes", [])
        cds = [iv.get("cd", 500.0) for iv in invokes] or [500.0]
        entry = {}
        cd = min(cds)  # 반복 발동 가능성이 가장 큰 쿨다운 채택
        if cd != 500.0:
            entry["cd"] = cd
        if sk.get("activateLot", 1) == 0:
            entry["lot"] = 0
        if any(iv.get("oonige") for iv in invokes):
            entry["oonige"] = 1
        if entry:
            skill_patch[sid] = entry

    out = {
        "courses": course_patch,
        "skills": skill_patch,
    }
    out_path = ROOT / "js/course/data_umasim_patch.js"
    with io.open(out_path, "w", encoding="utf-8") as f:
        f.write("window.UMA_UMASIM_PATCH = ")
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")

    total_my = len(my_courses)
    print(f"courses: mine={total_my}, umasim-matched={matched}, slope-supplemented={slope_added}")
    print(f"skills: umasim={len(skills)}, id-matched={id_hit}, meta-patched={len(skill_patch)}")
    print(f"wrote {out_path}")


if __name__ == "__main__":
    main()
