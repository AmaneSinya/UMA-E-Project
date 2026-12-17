import test from 'node:test';import assert from 'node:assert/strict';import {validSnapshot,createRosterCache,createReadGate,rosterConnection} from '../roster-client.js';
const data={date:'2026-11-18',areas:[{id:'a',name:'보존',category:'4생',enabled:false}],people:[]};
test('last successful snapshot persists across next-day load without mutating date or enabled',()=>{let raw=null;const c=createRosterCache(()=>({getItem:()=>raw,setItem:(k,v)=>raw=v}),'x');c.save(data);assert.deepEqual(c.load().data,data);assert.equal(c.load().data.date,'2026-11-18');assert.equal(c.load().data.areas[0].enabled,false);});
test('authoritative empty overwrites cache, failure and malformed data do not',()=>{let raw=null;const c=createRosterCache(()=>({getItem:()=>raw,setItem:(k,v)=>raw=v}),'x');c.save(data);c.save({error:'offline'});assert.equal(c.load().data.areas.length,1);c.save({date:'2026-11-19',areas:[],people:[]});assert.equal(c.load().data.areas.length,0);});
test('denied storage and corrupt cache harmless',()=>{const c=createRosterCache(()=>{throw Error('denied')},'x');assert.equal(c.load(),null);assert.doesNotThrow(()=>c.save(data));assert.equal(createRosterCache(()=>({getItem:()=>'{broken'}),'x').load(),null);assert.equal(validSnapshot({date:'2026-11-19',areas:[null],people:[]}),false);});
test('mutation invalidates old reads and leaves new reads eligible',()=>{const g=createReadGate(),token=g.begin();g.invalidate();assert.equal(g.isCurrent(token),false);assert.equal(g.isCurrent(g.begin()),true);});
test('connection distinguishes unavailable from empty and yesterday',()=>{assert.match(rosterConnection({ready:false,hasSnapshot:false}),/확인 불가/);assert.match(rosterConnection({ready:false,hasSnapshot:true,date:'2026-11-18',today:'2026-11-19'}),/2026-11-18/);assert.match(rosterConnection({ready:true}),/연결됨/);});

import {serverAssignment,validResultSnapshot} from '../roster-client.js';
test('only a complete server assignment is accepted; missing, mismatched, or double-counted participation fails',()=>{
 const snap={date:'2026-11-19',areas:[{id:'a',name:'예시 구역',category:'4생'},{id:'off',name:'제외 구역',category:'All',enabled:false}],
  people:[{id:'p',name:'가명 1',category:'4생'},{id:'q',name:'가명 2',category:'7생'}]};
 const cleaning={version:1,seed:42,rows:[{areaId:'a',personIds:['p']}],passIds:['q']};
 assert.equal(validResultSnapshot(snap),false);
 assert.equal(validResultSnapshot({...snap,cleaning}),true);
 assert.equal(serverAssignment({...snap,cleaning}).rows[0].people[0].name,'가명 1');
 for(const change of [{rows:[]},{passIds:[]},{passIds:['p','q']},{rows:[{areaId:'off',personIds:['p']}]},{rows:[{areaId:'a',personIds:['q']}],passIds:['p']}])
  assert.equal(validResultSnapshot({...snap,cleaning:{...cleaning,...change}}),false);
});

test('server assignment rejects legacy multi-person area rows',()=>{
 const snap={date:'2026-11-19',areas:[{id:'a',name:'예시 구역',category:'All'}],people:[{id:'p',name:'가명 1',category:'4생'},{id:'q',name:'가명 2',category:'7생'}]};
 const cleaning={version:1,seed:42,rows:[{areaId:'a',personIds:['p','q']}],passIds:[]};
 assert.equal(validResultSnapshot({...snap,cleaning}),false);
});
