"""Extract the game's actual race-simulation formula constants into a
standalone SQLite database (data/uma_race_params.db).

Unlike master.mdb (a plain SQLite file), this comes from the game client's
AssetBundle cache at Assets/dat, which is NOT encrypted (plain UnityFS
containers) and still carries full TypeTree info -- so MonoBehaviour data can
be read back with its original field names via UnityPy, no IL2CPP dump
needed.

Source asset: assets/_gallopresources/bundle/resources/race/racemain/
ast_race_paramdefine.asset (C# class RaceParamDefine, namespace Gallop).
This is the single ScriptableObject holding every global constant the race
engine uses: acceleration/deceleration coefficients, phase-based target-speed
tables, uphill/downhill speed modifiers, HP consumption, position-keep,
last-spurt, skill-activation-probability constants, etc.

NOTE: this only covers the GLOBAL formula constants, not per-course track
geometry (corner/straight/slope positions). That geometry was not found in
the currently-cached bundles under Assets/dat (the local client only caches
bundles for content actually played), and may require either playing every
course to force a download, or deriving it from the course's 3D track mesh
directly -- both out of scope for now.

Requires: pip install UnityPy

Run from the project root: python scripts/build_race_params_db.py
"""
import json
import os
import sqlite3
from pathlib import Path

import UnityPy

DAT_DIR = Path(r"C:\kakaogames\umamusume\client\Assets\dat")
ROOT = Path(__file__).resolve().parent.parent
OUT_DB = ROOT / "data" / "uma_race_params.db"
TARGET_ASSET_PATH = "assets/_gallopresources/bundle/resources/race/racemain/ast_race_paramdefine.asset"

# hash -> internal-path index built once by tools/scan_bundle_paths_full.py
# (a full Assets/dat walk takes ~35-40 min; reuse it instead of rescanning).
PATH_INDEX = ROOT / "tools" / "bundle_paths_full.txt"


def find_bundle_file(target_path: str) -> Path:
    """Locate the hash-named bundle file under Assets/dat whose UnityFS
    container lists target_path, using the prebuilt path index if available."""
    if PATH_INDEX.exists():
        with open(PATH_INDEX, "r", encoding="utf-8") as f:
            for line in f:
                file_hash, path = line.rstrip("\n").split("\t", 1)
                if path == target_path:
                    return DAT_DIR / file_hash[:2] / file_hash

    # fall back to a full scan if the index doesn't have it
    for prefix_dir in sorted(os.listdir(DAT_DIR)):
        dp = DAT_DIR / prefix_dir
        if not dp.is_dir():
            continue
        for fn in os.listdir(dp):
            p = dp / fn
            try:
                env = UnityPy.load(str(p))
            except Exception:
                continue
            if target_path in env.container:
                return p
    raise FileNotFoundError(f"no bundle found containing {target_path}")


def main():
    bundle_path = find_bundle_file(TARGET_ASSET_PATH)
    print(f"found asset in {bundle_path}")

    env = UnityPy.load(str(bundle_path))
    data = None
    for obj in env.objects:
        if obj.class_id == 114:  # MonoBehaviour
            tree = obj.read_typetree()
            if tree.get("m_Name") == "ast_race_paramdefine":
                data = tree
                break
    if data is None:
        raise RuntimeError("MonoBehaviour ast_race_paramdefine not found in bundle")

    if OUT_DB.exists():
        OUT_DB.unlink()
    con = sqlite3.connect(str(OUT_DB))
    con.execute(
        """
        CREATE TABLE race_param_define (
            id INTEGER PRIMARY KEY CHECK (id = 0),
            param_define_version TEXT,
            raw_json TEXT
        )
        """
    )
    con.execute(
        "INSERT INTO race_param_define (id, param_define_version, raw_json) VALUES (0, ?, ?)",
        (data.get("paramDefineVersion"), json.dumps(data, ensure_ascii=False)),
    )

    # flatten one level of top-level nested groups (Global, Speed, Slope, Hp, ...)
    # into their own tables so common lookups don't need JSON parsing.
    con.execute("CREATE TABLE race_param_groups (group_name TEXT PRIMARY KEY, raw_json TEXT)")
    skip_keys = {"m_GameObject", "m_Enabled", "m_Script", "m_Name", "paramDefineVersion"}
    for key, value in data.items():
        if key in skip_keys:
            continue
        if isinstance(value, dict):
            con.execute(
                "INSERT INTO race_param_groups (group_name, raw_json) VALUES (?, ?)",
                (key, json.dumps(value, ensure_ascii=False)),
            )
    con.commit()

    n_groups = con.execute("SELECT COUNT(*) FROM race_param_groups").fetchone()[0]
    con.close()

    print(f"wrote {OUT_DB}")
    print(f"  race_param_define: 1 row (full raw_json)")
    print(f"  race_param_groups: {n_groups} rows (Global/Speed/Slope/Hp/PositionKeep/Skill/...)")


if __name__ == "__main__":
    main()
