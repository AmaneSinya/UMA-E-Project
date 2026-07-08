/* 레이스 시뮬레이션 워커
 * uma-skill-tools 번들 + 어댑터를 로드하고, 스킬 평가 잡 배치를 처리한다.
 * 진행 상황은 chunk 단위로 스트리밍한다.
 */
'use strict';

importScripts('vendor/uma_skill_tools.js', 'ust_adapter.js');

var UST = self.UmaSkillTools;
var Adapter = self.UstAdapter;

var CHUNK = 8; // 결과 스트리밍 단위

self.onmessage = function (e) {
  var msg = e.data;

  if (msg.type === 'eval') {
    var courseObj = Adapter.getCourseObj(UST, msg.courseId, msg.courseRaw, msg.coursePatch);
    var results = [];
    for (var i = 0; i < msg.jobs.length; i++) {
      var job = msg.jobs[i];
      var res;
      try {
        res = Adapter.evalSkill(UST, courseObj, msg.cond, job);
      } catch (err) {
        res = { ok: false, bashin: 0, prob: 0, reason: 'worker:' + err.message };
      }
      results.push({ key: job.key, res: res });
      if (results.length >= CHUNK) {
        self.postMessage({ type: 'progress', reqId: msg.reqId, results: results });
        results = [];
      }
    }
    self.postMessage({ type: 'done', reqId: msg.reqId, results: results });
  } else if (msg.type === 'raceInfo') {
    var course = Adapter.getCourseObj(UST, msg.courseId, msg.courseRaw, msg.coursePatch);
    var info;
    try {
      info = Adapter.raceInfo(UST, course, msg.cond, msg.style);
    } catch (err) {
      info = { error: err.message };
    }
    self.postMessage({ type: 'raceInfo', reqId: msg.reqId, info: info });
  }
};

self.postMessage({ type: 'ready' });
