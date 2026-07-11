# -*- coding: utf-8 -*-
"""Export course/skill/card data from SQLite DBs to static JS files for the course site.

Inputs:
  data/uma_courses.db     - course geometry (gt_* tables), tracks, course sets
  data/uma_skills.db      - skills, cards, card skills
  data/uma_race_params.db - race physics constants
  master.mdb              - skill pt costs, card unique-skill mapping

Outputs (window globals, UTF-8):
  js/course/data_courses.js       -> UMA_COURSE_DATA
  js/course/data_skills.js        -> UMA_SKILL_DATA
  js/course/data_cards.js         -> UMA_CARD_DATA
  js/course/data_params.js        -> UMA_PARAM_DATA
  js/course/data_skill_sources.js -> UMA_SKILL_SOURCES
"""
import json
import os
import re
import sqlite3
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')
OUT = os.path.join(ROOT, 'js', 'course')
MASTER_MDB = r'C:\kakaogames\umamusume\client\Assets\master\master.mdb'

# Hiragana + katakana (excluding the middle dot U+30FB and prolonged sound
# mark U+30FC, which double as ordinary punctuation in Korean skill text)
# signal raw, untranslated Japanese text left over from a recent game update.
_KANA_RE = re.compile(r'[ぁ-ヺヽ-ヿ]')


def is_untranslated(name, desc):
    return bool(_KANA_RE.search(name or '') or _KANA_RE.search(desc or ''))


def write_js(filename, var_name, obj):
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, filename)
    with open(path, 'w', encoding='utf-8') as f:
        f.write('window.%s = ' % var_name)
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';\n')
    print('wrote %s (%.1f KB)' % (path, os.path.getsize(path) / 1024))


def build_courses():
    con = sqlite3.connect(os.path.join(DATA, 'uma_courses.db'))
    con.row_factory = sqlite3.Row

    tracks = {}
    for r in con.execute('SELECT id, name_kr FROM race_tracks'):
        # Skip racecourses whose name is still raw Japanese (kana): these are
        # overseas tracks not yet localized / released on the KR server.
        if is_untranslated(r['name_kr'], ''):
            continue
        tracks[str(r['id'])] = r['name_kr']

    status = {}
    for r in con.execute('SELECT course_set_status_id, target_status_1, target_status_2 FROM race_course_set_status'):
        status[r['course_set_status_id']] = [r['target_status_1'], r['target_status_2']]

    courses = {}
    for r in con.execute('SELECT * FROM race_course_sets'):
        cid = r['id']
        if str(r['race_track_id']) not in tracks:
            continue  # drop courses belonging to a filtered-out track
        courses[str(cid)] = {
            'track': r['race_track_id'],
            'dist': r['distance'],
            'ground': r['ground'],          # 1 turf, 2 dirt
            'inout': r['inout'],            # 1 in, 2 out, 3 straight-ish variants
            'turn': r['turn'],              # 1 right, 2 left, 4 straight
            'stats': status.get(r['course_set_status_id'], []),
        }

    for r in con.execute('SELECT * FROM gt_course_meta'):
        c = courses.get(str(r['course_id']))
        if not c:
            continue
        c['posKeepEnd'] = r['position_keep_end']
        c['spurtStart'] = r['spurt_start_meters']

    def attach(table, key, row_fn, order='start_m'):
        for r in con.execute('SELECT * FROM %s ORDER BY course_id, %s' % (table, order)):
            c = courses.get(str(r['course_id']))
            if c is not None:
                c.setdefault(key, []).append(row_fn(r))

    attach('gt_course_corners', 'corners', lambda r: [r['number'], r['start_m'], r['end_m']])
    attach('gt_course_straights', 'straights', lambda r: [r['front_type'], r['start_m'], r['end_m']])
    attach('gt_course_slopes', 'slopes', lambda r: [r['slope_pct'], r['start_m'], r['end_m']])
    attach('gt_course_phases', 'phases', lambda r: [r['phase_id'], r['start_m'], r['end_m']], order='phase_id')

    # fallback geometry for courses missing gametora data
    for tbl, key, fn in (
        ('course_geometry_sections', '_sections', lambda r: [r['kind'], r['start_m'], r['end_m']]),
        ('course_geometry_slopes', '_slopes', lambda r: [r['grade_pct'], r['start_m'], r['end_m']]),
        ('course_geometry_phases', '_phases', lambda r: [r['phase'], r['start_m'], r['end_m']]),
    ):
        for r in con.execute('SELECT * FROM %s ORDER BY course_id, start_m' % tbl):
            c = courses.get(str(r['course_id']))
            if c is not None and 'corners' not in c:
                c.setdefault(key, []).append(fn(r))

    con.close()
    return {'tracks': tracks, 'courses': courses}


def build_skills():
    con = sqlite3.connect(os.path.join(DATA, 'uma_skills.db'))
    con.row_factory = sqlite3.Row
    mdb = sqlite3.connect(MASTER_MDB)

    costs = {sid: pt for sid, pt in mdb.execute(
        'SELECT id, need_skill_point FROM single_mode_skill_need_point')}

    skills = {}
    for r in con.execute('SELECT * FROM skills'):
        sid = r['id']
        is_normal = 200000 <= sid < 300000 and sid in costs
        is_unique = 100000 <= sid < 200000 and r['rarity'] >= 3
        is_inherit = 900000 <= sid < 1000000
        # 각성 스킬(고유 아님, rarity 6): 카드별 조건 충족 시 일반 스킬이 자동으로
        # 강화판으로 승급되는 스킬. id = card_id(6자리) + 3자리 접미사 형태가 대부분이나
        # 전부는 아니라서(카드 미매칭분은 build_cards에서 소유자 없이 남음) 소유권과
        # 무관하게 rarity만으로 판별한다. 훈련 중 포인트 구매 불가(disable_singlemode=1)라
        # costs 테이블에 없어 cost는 자연히 0으로 떨어진다.
        is_awakened = r['rarity'] == 6
        if not (is_normal or is_unique or is_inherit or is_awakened):
            continue
        if is_untranslated(r['name'], r['description']):
            continue
        blocks = []
        for i in (1, 2):
            cond = r['condition_%d' % i]
            if not cond:
                continue
            abilities = []
            for j in (1, 2, 3):
                t = r['ability_type_%d_%d' % (i, j)]
                v = r['float_ability_value_%d_%d' % (i, j)]
                if t and v:
                    abilities.append([t, v, r['target_type_%d_%d' % (i, j)]])
            if not abilities:
                continue
            blocks.append({
                'pre': r['precondition_%d' % i] or '',
                'cond': cond,
                'dur': r['float_ability_time_%d' % i],
                'ab': abilities,
            })
        if not blocks:
            continue
        skills[str(sid)] = {
            'name': r['name'],
            'desc': r['description'] or '',
            'rarity': r['rarity'],
            'grade': r['grade_value'],
            'cost': costs.get(sid, 0),
            'icon': r['icon_id'],
            'blocks': blocks,
            'kind': 'inherit' if is_inherit else ('unique' if is_unique else ('awakened' if is_awakened else 'normal')),
        }
    con.close()
    mdb.close()
    return {'skills': skills}


def build_cards():
    con = sqlite3.connect(os.path.join(DATA, 'uma_skills.db'))
    con.row_factory = sqlite3.Row
    mdb = sqlite3.connect(MASTER_MDB)

    # card -> unique skill + distance/ground aptitude via highest-rarity row
    unique_of = {}
    innate_of = {}
    apt_of = {}
    for row in mdb.execute(
            'SELECT card_id, skill_set, proper_distance_short, proper_distance_mile, '
            '       proper_distance_middle, proper_distance_long, '
            '       proper_ground_turf, proper_ground_dirt, '
            '       proper_running_style_nige, proper_running_style_senko, '
            '       proper_running_style_sashi, proper_running_style_oikomi '
            'FROM card_rarity_data '
            'WHERE rarity = (SELECT MAX(rarity) FROM card_rarity_data c2 WHERE c2.card_id = card_rarity_data.card_id)'):
        card_id, set_id = row[0], row[1]
        # [distShort, distMile, distMiddle, distLong, groundTurf, groundDirt,
        #  styleNige, styleSenko, styleSashi, styleOikomi] (1=G .. 7=A, 8=S)
        apt_of[card_id] = list(row[2:12])
        ss_row = mdb.execute('SELECT * FROM skill_set WHERE id=?', (set_id,)).fetchone()
        if not ss_row:
            continue
        ids = [s for s in ss_row[1::2] if s]
        unique_of[card_id] = next((s for s in ids if 100000 <= s < 200000), 0)
        innate_of[card_id] = [s for s in ids if s >= 200000]

    avail = {}
    for r in con.execute('SELECT card_id, skill_id, need_rank FROM card_available_skills'):
        avail.setdefault(r['card_id'], []).append([r['skill_id'], r['need_rank']])

    # 각성 스킬 소유자: id 의 앞 6자리가 card_id 와 일치하는 경우만 연결(전체 610개 중
    # 약 570개). 나머지는 지원카드 전용 등 다른 접두 규칙이라 소유자 없이 공용으로 남긴다.
    known_card_ids = {r[0] for r in con.execute('SELECT card_id FROM cards')}
    awakened_of = {}
    for sid, in mdb.execute('SELECT id FROM skill_data WHERE rarity = 6'):
        cid = sid // 1000
        if cid in known_card_ids:
            awakened_of.setdefault(cid, []).append(sid)

    # trainee-card costume label (text_data category 5 = "[의상명]"); different
    # costumes of the same character are distinct trainees with distinct kits.
    outfit_of = {}
    for idx, txt in mdb.execute('SELECT "index", text FROM text_data WHERE category = 5'):
        outfit_of[idx] = (txt or '').strip('[]【】「」 ')

    cards = []
    for r in con.execute('SELECT * FROM cards ORDER BY card_id'):
        cid = r['card_id']
        cards.append({
            'id': cid,
            'chara': r['chara_id'],
            'name': r['chara_name'],
            'outfit': outfit_of.get(cid, ''),
            'rarity': r['default_rarity'],
            'style': r['running_style'],
            'unique': unique_of.get(cid, 0),
            'innate': innate_of.get(cid, []),
            'skills': avail.get(cid, []),
            'awakened': awakened_of.get(cid, []),
            'apt': apt_of.get(cid, [0] * 10),
        })
    con.close()
    mdb.close()
    return {'cards': cards}


def build_skill_sources():
    """Support-card hint routes for each skill.

    Character self-hold routes are derived in the browser from the already
    exported card data (card.innate / card.skills), so only the support-card
    side needs a dedicated table here.

    Linkage: support_card_data.skill_set_id -> single_mode_hint_gain.hint_id,
    whose hint_value_1 is the hinted skill id. Card display metadata (name,
    rarity, training type) comes from uma_skills.db's support_cards table plus
    the command_id in master.mdb.
    """
    sk = sqlite3.connect(os.path.join(DATA, 'uma_skills.db'))
    mdb = sqlite3.connect(MASTER_MDB)

    # command_id -> training type (verified against known cards)
    TYPE_BY_CMD = {101: 'speed', 102: 'power', 103: 'guts', 105: 'stamina', 106: 'wisdom'}

    # support card -> (hint skill_set, command_id)
    hintset_of = {}
    cmd_of = {}
    for cid, ss, cmd in mdb.execute('SELECT id, skill_set_id, command_id FROM support_card_data'):
        hintset_of[cid] = ss
        cmd_of[cid] = cmd

    # hint skill_set -> [skill_id]; hint_gain_type 0 rows carry a skill id in
    # hint_value_1 (type 1 rows are stat hints with small param ids, skipped).
    hints_by_set = {}
    for hint_id, skid in mdb.execute(
            'SELECT hint_id, hint_value_1 FROM single_mode_hint_gain WHERE hint_gain_type = 0'):
        hints_by_set.setdefault(hint_id, set()).add(skid)

    # support card display metadata (names are UTF-8 in this DB)
    meta = {}
    for cid, title, rarity, sc_type in sk.execute(
            'SELECT support_card_id, title, rarity, support_card_type FROM support_cards'):
        cmd = cmd_of.get(cid, 0)
        if cmd in TYPE_BY_CMD:
            typ = TYPE_BY_CMD[cmd]
        elif sc_type == 3:
            typ = 'group'
        else:
            typ = 'friend'
        meta[cid] = {'name': title, 'rarity': rarity, 'type': typ}

    # skill_id -> [support_card_id]
    hints = {}
    for cid, ss in hintset_of.items():
        if cid not in meta:
            continue
        for skid in hints_by_set.get(ss, ()):
            hints.setdefault(str(skid), []).append(cid)

    # keep only support cards actually referenced, and sort by rarity desc
    used = set()
    for lst in hints.values():
        lst.sort(key=lambda c: (-meta[c]['rarity'], c))
        used.update(lst)
    supports = {str(c): meta[c] for c in used}

    sk.close()
    mdb.close()
    return {'hints': hints, 'supports': supports}


def build_params():
    con = sqlite3.connect(os.path.join(DATA, 'uma_race_params.db'))
    groups = {}
    wanted = ('Skill', 'Hp', 'Slope', 'Speed', 'BasetTargetSpeed', 'Global', 'PositionKeep')
    for name, raw in con.execute('SELECT group_name, raw_json FROM race_param_groups'):
        if name in wanted:
            groups[name] = json.loads(raw)
    con.close()
    return groups


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    write_js('data_courses.js', 'UMA_COURSE_DATA', build_courses())
    write_js('data_skills.js', 'UMA_SKILL_DATA', build_skills())
    write_js('data_cards.js', 'UMA_CARD_DATA', build_cards())
    write_js('data_skill_sources.js', 'UMA_SKILL_SOURCES', build_skill_sources())
    write_js('data_params.js', 'UMA_PARAM_DATA', build_params())


if __name__ == '__main__':
    main()
