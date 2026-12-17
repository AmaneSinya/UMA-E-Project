import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{normalize} from '../cloudflare/worker.js';
const url='https://example.com/api/roster';
test('worker validates names and controls',()=>{assert.equal(normalize('  홍  길동 '),'홍 길동');for(const x of ['',null,'x'.repeat(41),'a\u200bb'])assert.throws(()=>normalize(x));});
test('CORS preflight allows GitHub origin',async()=>{const r=await worker.fetch(new Request(url,{method:'OPTIONS',headers:{Origin:'https://amanesinya.github.io'}}),{});assert.equal(r.status,204);assert.equal(r.headers.get('Access-Control-Allow-Origin'),'https://amanesinya.github.io');});
test('foreign browser origin rejected',async()=>{assert.equal((await worker.fetch(new Request(url,{headers:{Origin:'https://evil.test'}}),{})).status,403);});
test('database quota failure is visible and never acknowledged as saved',async()=>{const r=await worker.fetch(new Request(url),{DB:{prepare(){throw Error('quota');}}});assert.equal(r.status,503);assert.match((await r.json()).error,/무료 사용량/);});
test('malformed posts rejected before database access',async()=>{for(const body of ['{}','{"kind":"admin","name":"test"}','{"kind":"areas","name":""}']){assert.equal((await worker.fetch(new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body}),{})).status,400);}});
test('oversized payload rejected',async()=>{assert.equal((await worker.fetch(new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:'x'.repeat(1025)}),{})).status,413);});
test('DELETE validates exact ID and uses recoverable removal',async()=>{
 const name='테스트',kind='areas',id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(kind+':'+name))),x=>x.toString(16).padStart(2,'0')).join('');
 const queries=[];const DB={prepare(sql){queries.push(sql);return {bind(...args){return this;},async run(){return{};},async all(){return{results:[]};}};}};
 const req=body=>new Request(url,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await worker.fetch(req({kind,name,id:'wrong'}),{DB})).status,400);assert.equal(queries.length,0);
 const result=await worker.fetch(req({kind,name,id}),{DB});assert.equal(result.status,200);assert.deepEqual((await result.json()).areas,[]);assert.match(queries[0],/^UPDATE roster_v2 SET deleted_at/);assert.match(queries[1],/deleted_at IS NULL/);
});
test('DELETE preflight includes method',async()=>{const r=await worker.fetch(new Request(url,{method:'OPTIONS'}),{});assert.match(r.headers.get('Access-Control-Allow-Methods'),/DELETE/);});
test('people cannot use All; unknown categories rejected',async()=>{for(const body of [{kind:'people',name:'x',category:'All',id:crypto.randomUUID()},{kind:'areas',name:'x',category:'unknown',id:crypto.randomUUID()}])assert.equal((await worker.fetch(new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),{})).status,400);});
test('toggle validates boolean and updates exact item without changing category',async()=>{let enabled=1;const id=crypto.randomUUID(),queries=[];const DB={prepare(sql){queries.push(sql);return{bind(...args){this.args=args;return this},async run(){if(sql.includes('SET enabled='))enabled=this.args[0];return{}},async all(){return{results:[{id,kind:'areas',name:'test',category:null,enabled}]}}}}};const req=body=>new Request(url,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,kind:'areas',name:'test',...body})});for(const value of [false,true]){const r=await worker.fetch(req({enabled:value}),{DB});assert.equal(r.status,200);assert.equal((await r.json()).areas[0].enabled,value);}assert.match(queries[0],/SET enabled=\? WHERE id=\? AND kind=\? AND name=\?/);assert.equal((await worker.fetch(req({enabled:'false'}),{DB})).status,400);assert.equal((await worker.fetch(req({enabled:false,category:'All'}),{DB})).status,400);});

import {cleaningResult,rosterDates,inspectionOverride} from '../cloudflare/worker.js';
import {assign} from '../cloudflare/core.js';

test('cleaning result has one person maximum per area and accounts for every active person once',()=>{
 const snapshot={date:'2026-12-17',areas:[{id:'a1',name:'구역 1',category:'All'},{id:'a2',name:'구역 2',category:'All'}],people:[
  {id:'p1',name:'황호준',category:'4생'},{id:'p2',name:'강민성',category:'4생'},
  {id:'p3',name:'신윤성',category:'7생'},{id:'p4',name:'이진영',category:'7생'}]};
 const result=cleaningResult(snapshot);
 assert.ok(result.rows.every(row=>row.personIds.length<=1));
 const ids=[...result.rows.flatMap(row=>row.personIds),...result.passIds].sort();
 assert.deepEqual(ids,['p1','p2','p3','p4']);assert.equal(new Set(ids).size,4);
});

test('assignment is name-agnostic: renaming any person or area never changes the draw',()=>{
 const areas=[{id:'a1',name:'팔각정',category:'All'},{id:'a2',name:'생활관 쓸기',category:'7생'},{id:'a3',name:'생활관 닦기',category:'4생'}];
 const people=[{id:'p1',name:'황호준',category:'7생'},{id:'p2',name:'강민성',category:'4생'},{id:'p3',name:'신윤성',category:'7생'},{id:'p4',name:'이진영',category:'7생'},{id:'p5',name:'강지환',category:'4생'}];
 const renamedAreas=areas.map((area,i)=>({...area,name:`이름 변경 ${i}`}));
 const renamedPeople=people.map((person,i)=>({...person,name:`임의 이름 ${i}`}));
 const ids=result=>result.rows.map(row=>[row.area.id,row.people.map(person=>person.id)]);
 assert.deepEqual(ids(assign(areas,people,'2026-12-17')),ids(assign(renamedAreas,renamedPeople,'2026-12-17')));
});

test('every active person is assigned at most once and only to an eligible area',()=>{
 const areas=[{id:'a1',name:'공용',category:'All'},{id:'a2',name:'4생 전용',category:'4생'},{id:'a3',name:'7생 전용',category:'7생'}];
 const people=[{id:'p1',name:'황호준',category:'7생'},{id:'p2',name:'강민성',category:'4생'},{id:'p3',name:'신윤성',category:'7생'},{id:'p4',name:'이진영',category:'7생'},{id:'p5',name:'강지환',category:'4생'}];
 const result=assign(areas,people,'2026-12-17');
 const ids=[...result.rows.flatMap(row=>row.people.map(person=>person.id)),...result.unassigned.map(entry=>entry.person.id)];
 assert.equal(new Set(ids).size,people.length);
 assert.deepEqual(ids.slice().sort(),people.map(person=>person.id).sort());
 for(const row of result.rows)for(const person of row.people)assert.ok(row.area.category==='All'||row.area.category===person.category);
});

test('date and inspection override keep their existing boundary and format',()=>{
 assert.deepEqual(rosterDates(new Date('2026-12-17T14:59:59Z')),{date:'2026-12-17',inspectionDate:'2026-12-17'});
 assert.deepEqual(rosterDates(new Date('2026-12-17T15:00:00Z')),{date:'2026-12-18',inspectionDate:'2026-12-17'});
 assert.deepEqual(inspectionOverride('2026-12-17','2026-12-17:0123456789abcdef0123456789abcdef'),{inspectionSalt:'0123456789abcdef0123456789abcdef'});
 assert.deepEqual(inspectionOverride('2026-12-18','2026-12-17:0123456789abcdef0123456789abcdef'),{});
});
