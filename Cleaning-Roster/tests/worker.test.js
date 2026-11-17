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
