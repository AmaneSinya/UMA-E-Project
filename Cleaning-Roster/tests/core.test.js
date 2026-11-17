import test from 'node:test';import assert from 'node:assert/strict';import {assign,groupAssignments,koreaDate,normalizeName} from '../core.js';
const areas=Array.from({length:3},(_,i)=>({id:'a'+i,name:'구역'+i,category:'All'}));const people=Array.from({length:10},(_,i)=>({id:'p'+i,name:'사람'+i,category:'4생'}));
test('deterministic regardless of insertion order',()=>{assert.deepEqual(assign(areas,people,'2026-11-17'),assign([...areas].reverse(),[...people].reverse(),'2026-11-17'));});
test('everyone assigned once; loads differ by at most one',()=>{const {rows}=assign(areas,people,'2026-11-17');assert.equal(new Set(rows.flatMap(r=>r.people.map(p=>p.id))).size,10);const loads=rows.map(r=>r.people.length);assert.equal(Math.max(...loads)-Math.min(...loads),1);});
test('fewer people leave areas empty',()=>{assert.equal(assign(areas,people.slice(0,1),'2026-11-17').rows.filter(r=>!r.people.length).length,2);});
test('empty lists safe',()=>{assert.deepEqual(assign([],people,'2026-11-17').rows,[]);assert.ok(assign(areas,[],'2026-11-17').rows.every(r=>!r.people.length));});
test('day and list affect seed',()=>{const original=assign(areas,people,'2026-11-17');assert.notEqual(original.seed,assign(areas,people,'2026-11-18').seed);assert.notEqual(original.seed,assign(areas,people.slice(1),'2026-11-17').seed);});
test('Korean midnight',()=>{assert.equal(koreaDate(new Date('2026-11-17T14:59:59Z')),'2026-11-17');assert.equal(koreaDate(new Date('2026-11-17T15:00:00Z')),'2026-11-18');});
test('normalization',()=>assert.equal(normalizeName('  홍  길동  '),'홍 길동'));

test('strict group eligibility and All coverage',()=>{const a=[{id:'a',name:'전용',category:'4생'},{id:'b',name:'공용',category:'All'}],p=[{id:'p',name:'4',category:'4생'},{id:'q',name:'7',category:'7생'}];for(let i=1;i<30;i++){const r=assign(a,p,'2026-11-'+i);assert.equal(r.rows[0].people[0].category,'4생');assert.equal(r.rows[1].people[0].category,'7생');}});
test('missing group stays unassigned and mismatches never assigned',()=>{const r=assign([{id:'a',name:'a',category:'7생'},{id:'b',name:'b'}],[{id:'p',name:'p',category:'4생'},{id:'q',name:'q'}],'today');assert.ok(r.rows.every(x=>x.people.length===0));assert.equal(r.unassigned.length,2);});
test('duplicate area names are independent by ID',()=>{const r=assign([{id:'a',name:'같음',category:'All'},{id:'b',name:'같음',category:'All'}],[{id:'p',name:'p',category:'4생'},{id:'q',name:'q',category:'7생'}],'today');assert.equal(r.rows.length,2);assert.ok(r.rows.every(x=>x.people.length===1));});

test('same-name display groups combine people without changing assignment',()=>{
 const a=[{id:'a',name:'화장실',category:'4생'},{id:'b',name:'화장실',category:'7생'}],p=[{id:'p',name:'4인',category:'4생'},{id:'q',name:'7인',category:'7생'}];
 const original=assign(a,p,'2026-11-17'),before=JSON.stringify(original),groups=groupAssignments(original.rows);
 assert.equal(groups.length,1);assert.equal(groups[0].areas.length,2);assert.equal(groups[0].people.length,2);assert.equal(JSON.stringify(original),before);assert.equal(original.rows[0].people[0].category,'4생');assert.equal(original.rows[1].people[0].category,'7생');
});
test('merged display preserves shortages and distinct names',()=>{const groups=groupAssignments([{area:{id:'a',name:'A',category:'4생'},people:[{id:'p',name:'P'}],reason:''},{area:{id:'b',name:'A',category:'7생'},people:[],reason:'조건에 맞는 인원 부족'},{area:{id:'c',name:'B',category:null},people:[],reason:'소속 미지정'}]);assert.equal(groups.length,2);assert.equal(groups[0].unfilled[0].area.id,'b');assert.equal(groups[1].name,'B');});
test('same-name people are not collapsed',()=>{const g=groupAssignments([{area:{id:'a',name:'A'},people:[{id:'p',name:'동명'},{id:'q',name:'동명'}]}]);assert.equal(g[0].people.length,2);});
