// uma-skill-tools 브라우저 번들 엔트리 — window.UmaSkillTools로 노출
// (uma-skill-tools © pecan, GPL-3.0-or-later — vendor/uma-skill-tools/LICENSE 참조)
export { RaceSolver, SkillType, SkillRarity, Perspective } from '../uma-skill-tools/RaceSolver';
export {
	RaceSolverBuilder, buildBaseStats, buildAdjustedStats, buildSkillData
} from '../uma-skill-tools/RaceSolverBuilder';
export { Region, RegionList } from '../uma-skill-tools/Region';
export { CourseHelpers } from '../uma-skill-tools/CourseData';
export { getParser } from '../uma-skill-tools/ConditionParser';
export { Rule30CARng } from '../uma-skill-tools/Random';
export { GameHpPolicy, NoopHpPolicy } from '../uma-skill-tools/HpPolicy';

import courses from '../uma-skill-tools/data/course_data.json';
import skills from '../uma-skill-tools/data/skill_data.json';
export { courses, skills };
