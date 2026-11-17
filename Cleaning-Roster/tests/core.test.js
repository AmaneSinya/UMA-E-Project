import test from 'node:test';import assert from 'node:assert/strict';import {assign,groupAssignments,koreaDate,normalizeName,sortDisplay,sortPassDisplay} from '../core.js';
const areas=Array.from({length:3},(_,i)=>({id:'a'+i,name:'구역'+i,category:'All'}));const people=Array.from({length:10},(_,i)=>({id:'p'+i,name:'사람'+i,category:'4생'}));
test('deterministic regardless of insertion order',()=>{assert.deepEqual(assign(areas,people,'2026-11-17'),assign([...areas].reverse(),[...people].reverse(),'2026-11-17'));});
test('one person per slot and excess pass',()=>{const {rows,unassigned}=assign(areas,people,'today');assert.ok(rows.every(r=>r.people.length===1));assert.equal(unassigned.length,7);assert.equal(new Set([...rows.flatMap(r=>r.people),...unassigned.map(x=>x.person)].map(x=>x.id)).size,10);});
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
test('OFF excluded; default ON and toggling back restores exact result',()=>{const a=[...areas,{id:'off',name:'OFF',category:'All',enabled:false}],p=[...people,{id:'offp',name:'OFF',category:'7생',enabled:false}];assert.deepEqual(assign(a,p,'today'),assign(areas,people,'today'));const off=areas.map((x,i)=>({...x,enabled:i!==0}));assert.equal(assign(off,people,'today').rows.length,2);assert.deepEqual(assign(off.map(x=>({...x,enabled:true})),people,'today'),assign(areas,people,'today'));});
test('maximum valid cardinality over all small group counts',()=>{for(let a4=0;a4<4;a4++)for(let a7=0;a7<4;a7++)for(let all=0;all<4;all++)for(let p4=0;p4<4;p4++)for(let p7=0;p7<4;p7++){const make=(n,c,prefix)=>Array.from({length:n},(_,i)=>({id:prefix+i,name:prefix+i,category:c}));const a=[...make(a4,'4생','a'),...make(a7,'7생','b'),...make(all,'All','c')],p=[...make(p4,'4생','p'),...make(p7,'7생','q')];const r=assign(a,p,'today');const expected=Math.min(a4,p4)+Math.min(a7,p7)+Math.min(all,Math.max(0,p4-a4)+Math.max(0,p7-a7));assert.equal(r.rows.flatMap(x=>x.people).length,expected);for(const row of r.rows){assert.ok(row.people.length<=1);assert.ok(row.people.every(x=>row.area.category==='All'||row.area.category===x.category));}}});
test('pass reasons distinguish full slots, no eligible slots, and unclassified',()=>{assert.match(assign(areas,people,'today').unassigned[0].reason,/정원 초과/);assert.match(assign([],people,'today').unassigned[0].reason,/구역 없음/);assert.equal(assign(areas,[{id:'p',name:'미분류'}],'today').unassigned[0].reason,'소속 미지정');});

test('Korean display sort copies arrays and breaks same-name ties stably',()=>{
 const input=[{id:'z',name:'하늘'},{id:'c',name:'가람',category:'7생'},{id:'b',name:'가람',category:'4생'},{id:'a',name:'가람',category:'4생'},{id:'x',name:'나무'}];const before=JSON.stringify(input);
 assert.deepEqual(sortDisplay(input).map(x=>x.id),['a','b','c','x','z']);assert.equal(JSON.stringify(input),before);assert.deepEqual(sortDisplay([...input].reverse()),sortDisplay(input));
});
test('all display sorts leave assignments and seed unchanged',()=>{
 const original=assign(areas,people,'today'),before=JSON.stringify(original);
 const groups=sortDisplay(groupAssignments(original.rows));for(const g of groups)sortDisplay(g.people);sortPassDisplay(original.unassigned);sortDisplay(areas);sortDisplay(people);
 assert.equal(JSON.stringify(original),before);assert.deepEqual(assign(areas,people,'today'),original);
 const pass=[{person:{id:'b',name:'하늘'},reason:'x'},{person:{id:'a',name:'가람'},reason:'y'}];assert.deepEqual(sortPassDisplay(pass).map(x=>x.person.name),['가람','하늘']);assert.equal(pass[0].person.name,'하늘');
});
