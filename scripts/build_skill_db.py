"""Extract all character/card skill data from the game's master.mdb into a
standalone SQLite database (data/uma_skills.db) for use in a future
skill-efficiency service (similar to the course/skill calculators on DC).

master.mdb tables used:
  - chara_data          base character records (id, e.g. 1001)
  - card_data           per-costume/card records (id, e.g. 100101) with
                         chara_id, running_style, talents, etc.
  - skill_data          one row per learnable skill: raw activation
                         conditions (precondition_N/condition_N strings),
                         up to 2 effect blocks x 3 abilities each
                         (ability_type/value/target), rarity, category.
  - available_skill_set generic-skill unlock list per card
                         (card_data.available_skill_set_id -> skill_id,
                         need_rank).
  - skill_level_value   per (ability_type, level) -> effect value coefficient,
                         needed to compute a skill's actual magnitude at a
                         given skill level.
  - skill_upgrade_description      unique-skill evolution per card+rank
  - skill_upgrade_succession_skill unique-skill evolution via inherited factor
  - skill_upgrade_speciality       unique-skill evolution in specific
                                   single-mode scenarios
  - support_card_data     one row per support card; its own unique skill is
                           skill_data rows where skill_category=5 and
                           group_id == support_card_data.id (not a foreign
                           key in the source schema, but the id ranges line
                           up 1:1 and were verified by name/effect match).
  - heroes_skill / heroes_skill_item   the skill pool + drop-item link used
                          by Champions Meeting (챔피언스 미팅) NPC skill grants.
  - text_data            localized strings; category 6 = character name,
                          47 = skill name, 48 = skill description,
                          75 = support card full title ("[트레센 학원] 이름").

Every skill_data row ends up in the `skills` table regardless of source, but
skill ids fall into non-overlapping-ish groups worth knowing about when
querying:
  - in `card_available_skills`      -> a specific card can train it directly
  - in `skill_unique_upgrades`      -> a card's own unique skill (by rank)
  - in `skill_succession_upgrades`  -> unique skill evolved via inherited factor
  - in `skill_speciality_upgrades`  -> unique skill evolved in one scenario
  - in `support_card_skills`        -> a support card's own unique skill
  - is_general_skill=1 and none of the above -> generic pool skill any
    character can pick up (course/distance/ground/season aptitude bonuses,
    etc.), not tied to a specific card's list
  - skill_category=101              -> temporary event-only skill (e.g.
    Racing Carnival point bonus), not used in normal race simulation

Run from the project root: python scripts/build_skill_db.py
"""
import sqlite3
from pathlib import Path

MASTER_DB = Path(r"C:\kakaogames\umamusume\client\Assets\master\master.mdb")
ROOT = Path(__file__).resolve().parent.parent
OUT_DB = ROOT / "data" / "uma_skills.db"

if OUT_DB.exists():
    OUT_DB.unlink()

con = sqlite3.connect(str(OUT_DB))
con.execute("ATTACH DATABASE ? AS src", (str(MASTER_DB),))

con.executescript(
    """
    CREATE TABLE characters AS
    SELECT c.id AS chara_id, t.text AS name_kr
    FROM src.chara_data c
    LEFT JOIN src.text_data t ON t.category = 6 AND t."index" = c.id;

    CREATE TABLE cards AS
    SELECT cd.id AS card_id,
           cd.chara_id,
           ch.name_kr AS chara_name,
           cd.default_rarity,
           cd.limited_chara,
           cd.running_style,
           cd.talent_speed,
           cd.talent_stamina,
           cd.talent_pow,
           cd.talent_guts,
           cd.talent_wiz,
           cd.available_skill_set_id,
           cd.start_date
    FROM src.card_data cd
    LEFT JOIN characters ch ON ch.chara_id = cd.chara_id;

    CREATE TABLE skills AS
    SELECT s.*, n.text AS name, d.text AS description
    FROM src.skill_data s
    LEFT JOIN src.text_data n ON n.category = 47 AND n."index" = s.id
    LEFT JOIN src.text_data d ON d.category = 48 AND d."index" = s.id;

    CREATE TABLE card_available_skills AS
    SELECT cd.id AS card_id, a.skill_id, a.need_rank
    FROM src.card_data cd
    JOIN src.available_skill_set a ON a.available_skill_set_id = cd.available_skill_set_id;

    CREATE TABLE skill_level_values AS
    SELECT * FROM src.skill_level_value;

    CREATE TABLE skill_exp AS
    SELECT * FROM src.skill_exp;

    CREATE TABLE skill_unique_upgrades AS
    SELECT * FROM src.skill_upgrade_description;

    CREATE TABLE skill_succession_upgrades AS
    SELECT * FROM src.skill_upgrade_succession_skill;

    CREATE TABLE skill_speciality_upgrades AS
    SELECT * FROM src.skill_upgrade_speciality;

    CREATE TABLE support_cards AS
    SELECT scd.id AS support_card_id,
           scd.chara_id,
           ch.name_kr AS chara_name,
           t.text AS title,
           scd.rarity,
           scd.support_card_type,
           scd.effect_table_id,
           scd.start_date
    FROM src.support_card_data scd
    LEFT JOIN characters ch ON ch.chara_id = scd.chara_id
    LEFT JOIN src.text_data t ON t.category = 75 AND t."index" = scd.id;

    CREATE TABLE support_card_skills AS
    SELECT s.group_id AS support_card_id, s.id AS skill_id
    FROM skills s
    WHERE s.skill_category = 5;

    CREATE TABLE heroes_skills AS
    SELECT hs.id,
           hs.league_rank_min,
           hs.league_rank_max,
           hs.skill_id,
           hs.rate,
           sk.name AS skill_name
    FROM src.heroes_skill hs
    LEFT JOIN skills sk ON sk.id = hs.skill_id;

    CREATE TABLE heroes_skill_items AS
    SELECT * FROM src.heroes_skill_item;

    CREATE INDEX idx_cards_chara ON cards(chara_id);
    CREATE INDEX idx_cas_card ON card_available_skills(card_id);
    CREATE INDEX idx_cas_skill ON card_available_skills(skill_id);
    CREATE INDEX idx_slv_type_level ON skill_level_values(ability_type, level);
    CREATE INDEX idx_suu_card ON skill_unique_upgrades(card_id);
    CREATE INDEX idx_ssu_card ON skill_succession_upgrades(card_id);
    CREATE INDEX idx_ssp_scenario ON skill_speciality_upgrades(scenario_id);
    CREATE INDEX idx_sc_chara ON support_cards(chara_id);
    CREATE INDEX idx_scs_card ON support_card_skills(support_card_id);
    CREATE INDEX idx_scs_skill ON support_card_skills(skill_id);
    CREATE INDEX idx_hs_skill ON heroes_skills(skill_id);
    """
)
con.commit()

counts = {}
for tbl in [
    "characters", "cards", "skills", "card_available_skills",
    "skill_level_values", "skill_exp", "skill_unique_upgrades",
    "skill_succession_upgrades", "skill_speciality_upgrades",
    "support_cards", "support_card_skills", "heroes_skills", "heroes_skill_items",
]:
    counts[tbl] = con.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]

con.close()

print(f"wrote {OUT_DB}")
for tbl, n in counts.items():
    print(f"  {tbl}: {n} rows")
