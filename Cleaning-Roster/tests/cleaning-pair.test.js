import test from 'node:test';
import assert from 'node:assert/strict';
import {assign,groupAssignments,inspectionResult} from '../core.js';
import {imageSections,rosterText} from '../share-image.js';
const names=['황호준','기존 인원','신윤성','강민성','참여자','추가 인원'];
const people=names.map((name,i)=>({id:String(i),name,category:'4생',communications:i%2===0}));
const areas=['복도',' 복도 ','계단'].map((name,i)=>({id:'abcd'[i],name,category:'All'}));
const ids=r=>r.rows.map(row=>row.people.map(p=>p.id));
const getPass=(r,id)=>r.unassigned.find(entry=>entry.person.id===id);
const pairIds=new Set(['2','3']);

test('swap one existing cleaner to pass when both companions started in pass',()=>{
 const r=assign(areas,people,'2026-11-05');
 assert.deepEqual(ids(r),[['2'],['0'],['4']]);
 assert.equal(getPass(r,'1').reason,'동반 배정으로 자리 교체');
 assert.ok(!getPass(r,'2'));
 assert.ok(getPass(r,'3'));
 assert.equal(groupAssignments(r.rows).find(g=>g.name==='복도').people.length,2);
});

test('same displayed area already holds a companion; no swap',()=>{
 const r=assign(areas,people,'2026-11-07');
 assert.deepEqual(ids(r),[['3'],['0'],['1']]);
 assert.ok(!r.unassigned.some(x=>x.reason.includes('동반 배정')));
});

test('anchor in pass never forces a pair',()=>{
 const r=assign(areas,people,'2026-11-02');
 assert.deepEqual(ids(r),[['4'],['2'],['1']]);
 assert.ok(getPass(r,'0'));
 assert.ok(!r.unassigned.some(x=>x.reason.includes('동반 배정')));
});

test('solo slot permits just the additional companion; original cleaner remains',()=>{
 const pool=[people[0],people[2]];
 const r=Array.from({length:30},(_,i)=>assign(areas.slice(0,1),pool,'solo'+i))
  .find(r=>r.rows[0].people.some(p=>p.id==='0'));
 assert.deepEqual(ids(r),[['0','2']]);
 assert.equal(r.unassigned.length,0);
});

test('OFF or wrong-group companions (and OFF anchor) cannot be forced',()=>{
 const a=[{...areas[0],category:'4생'}];
 const p=[people[0],{...people[2],enabled:false},{...people[3],category:'7생'}];
 for(const roster of [p,[{...p[0],enabled:false},...p.slice(1)]]){
  const r=assign(a,roster,'today');
  assert.deepEqual(ids(r),[roster[0].enabled===false?[]:['0']]);
  assert.equal(getPass(r,'3').reason,'해당 소속에 배정 가능한 구역 없음');
  assert.ok(!getPass(r,'2'));
 }
});

test('same-name slots in separate groups can pair people without crossing exclusive slots',()=>{
 const a=['4생','7생'].map((category,i)=>({id:'ab'[i],name:'복도',category}));
 const p=[people[0],{...people[1],category:'7생'},{...people[2],category:'7생'}];
 const r=assign(a,p,'mixed0');
 assert.deepEqual(ids(r),[['0'],['2']]);
 assert.equal(getPass(r,'1').reason,'동반 배정으로 자리 교체');
 assert.equal(groupAssignments(r.rows).length,1);
});

test('an eligible pass candidate wins over an equivalent cleaner, so their area stays staffed',()=>{
 const a=[...areas,{id:'d',name:'창고',category:'All'}];
 const r=assign(a,people,'2026-11-13');
 assert.deepEqual(ids(r),[['3'],['0'],['2'],['4']]);
 assert.equal(getPass(r,'5').reason,'동반 배정으로 자리 교체');
 assert.ok(!getPass(r,'3'));
});

test('move an assigned candidate if neither candidate is in pass',()=>{
 const a=[...areas,{id:'d',name:'창고',category:'All'}];
 const r=assign(a,people.slice(0,4),'2026-11-15');
 assert.deepEqual(ids(r),[['2'],['0'],['3'],[]]);
 assert.equal(r.rows[3].reason,'동반 배정으로 이동');
 assert.equal(getPass(r,'1').reason,'동반 배정으로 자리 교체');
});

test('favor a candidate who can actually replace the incumbent in a same-name slot',()=>{
 const a=['계단','복도','창고','계단'].map((name,i)=>({id:'a'+i,name,category:['4생','All','7생','All'][i],enabled:true}));
 const p=[people[0],people[2],people[3],{name:'가상3'}].map((x,i)=>({...x,id:String(i),category:['7생','4생','7생','4생'][i],enabled:true}));
 const r=assign(a,p,'2024-04-26');
 assert.deepEqual(ids(r),[['1'],[],['2'],['0']]);
 assert.equal(getPass(r,'3').reason,'동반 배정으로 자리 교체');
 assert.ok(!getPass(r,'1'));
});

test('matching dates and ON states stay deterministic across permutations; no duplicates, mutation, or inspection changes',()=>{
 const a=[...areas,{id:'d',name:'복도',category:'7생'},{id:'e',name:'외부',enabled:false,category:'All'}];
 const p=[...people,{id:'q',name:'7생 예시',category:'7생'}].map(x=>x.id==='3'?{...x,category:'7생'}:x);
 const s={areas:a,people:p,date:'2026-11-05',inspectionDate:'2026-11-05'};
 const before=structuredClone(s),inspection=inspectionResult(s);
 const chosen=new Set();
 for(let i=0;i<150;i++){
  const d='draw'+i,r=assign(a,p,d);
  assert.deepEqual(r,assign([...a].reverse(),[...p].reverse(),d));
  const listed=[...r.rows.flatMap(row=>row.people),...r.unassigned.map(x=>x.person)].map(x=>x.id);
  assert.deepEqual(listed.sort(),p.map(x=>x.id).sort());
  for(const row of r.rows)for(const person of row.people)assert.ok(row.area.category==='All'||row.area.category===person.category);
  for(const group of groupAssignments(r.rows))if(group.people.some(x=>x.id==='0'))for(const person of group.people)if(pairIds.has(person.id))chosen.add(person.id);
 }
 assert.deepEqual(chosen,pairIds);
 assert.deepEqual(s,before);
 assert.deepEqual(inspectionResult(s),inspection);
});

test('shared image and copy text report the same paired area and displaced person',()=>{
 const s={areas,people,date:'2026-11-05',inspectionDate:'2026-11-05'};
 const {sections}=imageSections(s);
 assert.deepEqual(sections.find(x=>x.title==='복도').lines,['신윤성 (4생)','황호준 (4생)']);
 assert.ok(sections.find(x=>x.title==='통과 (자동)').lines.includes('기존 인원 (4생) · 동반 배정으로 자리 교체'));
 assert.match(rosterText(s),/신윤성 \(4생\)[\s\S]*황호준 \(4생\)/);
});
