import {fixtureResult} from './fixture-result.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {assign,koreaDate,rankLineInspection,inspectionResult,inspectionLabel} from '../core.js';
import {validSnapshot} from '../roster-client.js';
import {imageSections,rosterText} from '../share-image.js';
import worker,{rosterDates,inspectionOverride} from '../cloudflare/worker.js';

const people=Array.from({length:6},(_,i)=>({id:'p'+i,name:'가명 '+i,category:i%2?'4생':'7생',enabled:true,communications:i<5}));
const areas=[{id:'a',name:'예시',category:'All'}];
const date='2026-11-29';
test('inspection: all communications participants are ranked regardless of cleaning ON/OFF',()=>{
 const input=[...people,{id:'off',name:'청소 제외',category:'4생',enabled:false,communications:true},{id:'legacy',name:'통신 미설정',enabled:true},{id:'off-noncomms',name:'통신 아님',enabled:false,communications:false}];
 const ranked=rankLineInspection(input,date);
 assert.deepEqual(new Set(ranked.map(p=>p.id)),new Set(['p0','p1','p2','p3','p4','off']));
 assert.equal(ranked.length,6);
 assert.deepEqual(ranked,rankLineInspection([...input].reverse(),date));
 assert.deepEqual(rankLineInspection([],date),[]);
 const flipped=input.map(p=>({...p,enabled:!p.enabled}));
 const draw=list=>inspectionResult({inspectionDate:date,people:list,inspectionSalt:'a'.repeat(32)});
 assert.equal(draw(input).seed,draw(flipped).seed);
 assert.deepEqual(draw(input).ranked.map(p=>p.id),draw(flipped).ranked.map(p=>p.id));
 const cleaning=assign(areas,input,date);
 assert.deepEqual(cleaning,assign(areas,input.filter(p=>p.id!=='off'),date));
});
test('inspection: distinct period keys produce separate draws; comms alone never affects cleaning',()=>{
 const before=koreaDate(new Date('2026-11-28T14:59:59Z')),after=koreaDate(new Date('2026-11-28T15:00:00Z'));
 assert.deepEqual([before,after],['2026-11-28','2026-11-29']);
 assert.notDeepEqual(rankLineInspection(people,before),rankLineInspection(people,after));
 assert.deepEqual(assign(areas,people,date),assign(areas,people.map(p=>({...p,communications:!p.communications})),date));
});
test('inspection: old snapshots work and text and image use the identical rank',()=>{
 const snap={date,inspectionDate:'2026-11-28',areas,people:people.map(p=>p.id==='p0'?{...p,enabled:false}:p)};
 assert.equal(validSnapshot(snap),true);
 assert.equal(validSnapshot({...snap,people:[{id:'old',name:'기존'}]}),true);
 assert.equal(validSnapshot({...snap,people:[{id:'bad',name:'이상',communications:'true'}]}),false);
 const lines=rankLineInspection(snap.people,snap.inspectionDate).map((p,i)=>`${i+1}위 · ${p.name} (${p.category})`);
 assert.deepEqual(imageSections(fixtureResult(snap)).sections.at(-1),{title:'선로점검 우선순위',lines:[inspectionLabel(inspectionResult(snap)),...lines]});
 assert.ok(rosterText(fixtureResult(snap)).includes(lines.join('\n')));
 assert.ok(lines.some(line=>line.includes('가명 0 (7생)')));
});
test('inspection: migration preserves existing rows; POST/PATCH/GET persist flag only on people',async()=>{
 const sql=new DatabaseSync(':memory:');
 sql.exec(`CREATE TABLE roster_v2(id TEXT PRIMARY KEY,kind TEXT,name TEXT,category TEXT,enabled INTEGER DEFAULT 1,deleted_at TEXT);
 INSERT INTO roster_v2(id,kind,name,category) VALUES('old','people','기존','7생'),('area','areas','구역','All');`);
 sql.exec(readFileSync(new URL('../cloudflare/migrations/0005_communications.sql',import.meta.url),'utf8'));
 const DB={prepare(q){const stmt=sql.prepare(q);let values=[];return {bind(...args){values=args;return this},run:()=>stmt.run(...values),first:()=>stmt.get(...values),all:()=>({results:stmt.all(...values)})}}};
 const req=(method,body)=>worker.fetch(new Request('https://test.example/api/roster',{method,headers:{'Content-Type':'application/json'},body:body&&JSON.stringify(body)}),{DB});
 const before=await (await req('GET')).json();
 assert.equal(before.people[0].communications,false);
 assert.match(before.inspectionDate,/^\d{4}-\d{2}-\d{2}$/);
 assert.equal('communications' in before.areas[0],false);
 const id=crypto.randomUUID(),person={id,kind:'people',name:'가명'};
 assert.equal((await req('POST',{...person,category:'4생',communications:true})).status,200);
 assert.equal((await (await req('GET')).json()).people.find(p=>p.id===id).communications,true);
 for(const invalid of [{...person,communications:'true'},{...person,communications:false,category:'7생'},{...person,communications:true,enabled:false},{...person,kind:'areas',communications:true}]) assert.equal((await req('PATCH',invalid)).status,400);
 await req('PATCH',{...person,enabled:false});
 await req('PATCH',{...person,category:'7생'});
 assert.deepEqual((await (await req('GET')).json()).people.find(p=>p.id===id),{id,name:'가명',category:'7생',enabled:false,communications:true});
 await req('DELETE',person);
 assert.equal((await (await req('GET')).json()).people.some(p=>p.id===id),false);
 await req('PATCH',{...person,restore:true});
 assert.equal((await (await req('GET')).json()).people.find(p=>p.id===id).communications,true);
 await req('PATCH',{...person,communications:false});
 assert.equal((await (await req('GET')).json()).people.find(p=>p.id===id).communications,false);
 const legacy={id:crypto.randomUUID(),kind:'people',name:'이전 탭',category:'4생'};
 assert.equal((await req('POST',legacy)).status,200);
 assert.equal((await (await req('GET')).json()).people.find(p=>p.id===legacy.id).communications,false);
});
test('inspection: exact noon boundary and cleaning midnight are independent, including year rollover',()=>{
 const instant=iso=>rosterDates(Date.parse(iso));
 const expected=[
  ['2026-12-31T14:59:59.999Z','2026-12-31','2026-12-31'],
  ['2026-12-31T15:00:00.000Z','2027-01-01','2026-12-31'],
  ['2027-01-01T02:59:59.999Z','2027-01-01','2026-12-31'],
  ['2027-01-01T03:00:00.000Z','2027-01-01','2027-01-01'],
  ['2027-01-01T03:00:00.001Z','2027-01-01','2027-01-01']
 ];
 for(const [iso,date,inspectionDate] of expected)assert.deepEqual(instant(iso),{date,inspectionDate});
 const snapshots=expected.map(([iso])=>({...instant(iso),areas,people}));
 const draws=snapshots.map(inspectionResult),clean=snapshots.map(s=>assign(areas,people,s.date));
 assert.deepEqual(draws[0],draws[1]);assert.deepEqual(draws[1],draws[2]);
 assert.notEqual(draws[2].seed,draws[3].seed);assert.deepEqual(draws[3],draws[4]);
 assert.notEqual(clean[0].seed,clean[1].seed);assert.deepEqual(clean[2],clean[3]);
 assert.deepEqual(imageSections(fixtureResult(snapshots[2])).sections.at(-1).lines[0],inspectionLabel(draws[2]));
 assert.ok(rosterText(fixtureResult(snapshots[3])).includes(inspectionLabel(draws[3])));
});
test('inspection: legacy cached rosters never guess the new period from the cleaning date',()=>{
 const legacy={date,people,areas};
 assert.equal(validSnapshot(legacy),true);
 assert.equal(inspectionResult(legacy),null);
 assert.equal(validSnapshot({...legacy,inspectionDate:'not-a-date'}),false);
 assert.equal(imageSections(fixtureResult(legacy)).sections.some(x=>x.title==='선로점검 우선순위'),false);
});
test('inspection: temporary reroll affects the current period only, keeping the clean draw intact',()=>{
 const before=rosterDates(Date.parse('2026-11-29T02:59:59Z')),after=rosterDates(Date.parse('2026-11-29T03:00:00Z'));
 const salt='a'.repeat(32), setting=before.inspectionDate+':'+salt;
 const original={...before,areas,people}, rerolled={...original,...inspectionOverride(before.inspectionDate,setting)};
 assert.equal(validSnapshot(rerolled),true);
 assert.equal(validSnapshot({...original,inspectionSalt:'invalid'}),false);
 assert.notEqual(inspectionResult(rerolled).seed,inspectionResult(original).seed);
 assert.deepEqual(inspectionResult(rerolled),inspectionResult({...rerolled,people:[...people].reverse()}));
 assert.deepEqual(assign(areas,people,rerolled.date),assign(areas,people,original.date));
 assert.deepEqual(inspectionOverride(after.inspectionDate,setting),{});
 assert.deepEqual(inspectionOverride(before.inspectionDate,undefined),{});
 assert.deepEqual(inspectionOverride(before.inspectionDate,before.inspectionDate+':invalid'),{});
 assert.ok(rosterText(fixtureResult(rerolled)).includes(inspectionLabel(inspectionResult(rerolled))));
});
