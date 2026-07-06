"""Regenerate js/data.js by embedding the character/race JSON as JS globals.

Avoids fetch()/CORS issues when index.html is opened directly via file://.
Run from the project root: python scripts/build_data_js.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
chars = json.loads((ROOT / "data" / "uma_characters_ko.json").read_text(encoding="utf-8"))
races = json.loads((ROOT / "data" / "uma_races_ko.json").read_text(encoding="utf-8"))

out = ROOT / "js" / "data.js"
with out.open("w", encoding="utf-8") as f:
    f.write("// Auto-generated from data/uma_characters_ko.json and data/uma_races_ko.json\n")
    f.write("// Regenerate with: python scripts/build_data_js.py\n")
    f.write("window.UMA_CHARACTERS = ")
    json.dump(chars, f, ensure_ascii=False)
    f.write(";\n")
    f.write("window.UMA_RACES = ")
    json.dump(races, f, ensure_ascii=False)
    f.write(";\n")

print(f"wrote {out} ({len(chars)} characters, {len(races)} races)")
