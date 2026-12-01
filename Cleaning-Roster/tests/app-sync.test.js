import test from 'node:test';
import assert from 'node:assert/strict';

class Element {
 constructor(){this.children=[];this.dataset={};this.listeners=new Map();this.classList={toggle(){}};this.textContent='';}
 setAttribute(){}
 querySelectorAll(){return [];}
 addEventListener(type,fn){this.listeners.set(type,fn);}
 replaceChildren(...nodes){this.children=nodes;}
 append(...nodes){this.children.push(...nodes);}
 showModal(){this.open=true;}
}
test('site: paired board, pass, and share dialog match without a roster write',async()=>{
 const nodes=new Map(),drawn=[],requests=[], RealDate=Date, originalInterval=setInterval;
 const el=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
 const originalFetch=fetch;
 const fixture={date:'2026-11-05',inspectionDate:'2026-11-05',
  areas:['복도',' 복도 ','계단'].map((name,i)=>({id:'abc'[i],name,category:'All'})),
  people:['황호준','기존 인원','신윤성','강민성','참여자','추가 인원'].map((name,i)=>({id:String(i),name,category:'4생'}))};
 const ctx={measureText:t=>({width:t.length*24}),fillRect(){},fillText(t){drawn.push(t);}};
 globalThis.Date=class extends RealDate{constructor(...args){super(...(args.length?args:['2026-11-05T04:00:00Z']));}};
 globalThis.setInterval=()=>1;
 globalThis.document={getElementById:el,createElement:tag=>tag==='canvas'?{getContext:()=>ctx,toBlob:cb=>cb(new Blob(['image'],{type:'image/png'}))}:new Element(),querySelectorAll:()=>[],addEventListener(){}};
 globalThis.fetch=async(_url,{method})=>{requests.push(method);return new Response(JSON.stringify(fixture));};
 try{
  await import('../app.js?sync-check=pair');
  await new Promise(resolve=>setImmediate(resolve));
  const cards=el('assignments').children;
  const corridor=cards.find(card=>card.children[0].textContent==='복도');
  assert.deepEqual(corridor.children.slice(1).map(x=>x.textContent),['신윤성 (4생)','황호준 (4생)']);
  const pass=cards.find(card=>card.children[0].textContent==='통과 (자동)');
  assert.ok(pass.children.some(x=>x.textContent==='기존 인원 (4생) · 동반 배정으로 자리 교체'));
  await el('prepareImage').listeners.get('click')();
  assert.match(el('shareText').value,/기존 인원 .*동반 배정으로 자리 교체/);
  assert.equal(el('imagePreview').children.length,1);
  assert.ok(drawn.includes('신윤성 (4생)')&&drawn.includes('황호준 (4생)'));
  assert.ok(drawn.includes('기존 인원 (4생) · 동반 배정으로 자리 교체'));
  assert.deepEqual(requests,['GET']);
 }finally{
  globalThis.Date=RealDate;globalThis.setInterval=originalInterval;globalThis.fetch=originalFetch;
  delete globalThis.document;
 }
});
test('site: live list stays across KST midnight and offline reload; only a server-confirmed empty list shows zero',async()=>{
 const nodes=new Map(), storage=new Map(), requests=[], RealDate=Date, originalInterval=setInterval;
 const el=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
 let now=RealDate.parse('2026-11-19T14:59:50Z'),tick;
 const fixture={date:'2026-11-19',inspectionDate:'2026-11-19',areas:[{id:'a',name:'샘플 구역',category:'All',enabled:true}],people:[{id:'p',name:'샘플 인원',category:'4생',enabled:false,communications:true}]};
 let reply=fixture, online=true, gate=null;
 globalThis.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
 globalThis.setInterval=fn=>{tick=fn;return 1;};
 globalThis.document={getElementById:el,createElement:()=>new Element(),querySelectorAll:selector=>selector.startsWith('form ')?[el('areaInput')]:[],addEventListener(){}};
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)}});
 const originalFetch=fetch;
 globalThis.fetch=async(_url,{method})=>{requests.push(method);const pending=gate;if(pending)await pending;return new Response(JSON.stringify(online?reply:{error:'테스트 오류'}),{status:online?200:503});};
 const settle=()=>new Promise(resolve=>setImmediate(resolve));
 try {
  let resolve; gate=new Promise(r=>{resolve=r;});
  await import('../app.js?sync-check=first');
  assert.equal(el('areaCount').textContent,'—');
  assert.equal(el('areaInput').disabled,true);
  resolve();gate=null;await settle();
  assert.equal(el('areaCount').textContent,1);
  assert.equal(el('peopleCount').textContent,1);
  assert.match(el('inspectionMeta').textContent,/2026\.11\.19 낮 12시/);
  assert.deepEqual(el('inspectionRanks').children.map(li=>li.textContent),['샘플 인원 (4생)']);
  assert.match(el('summary').textContent,/0명 참여/);
  assert.equal(el('prepareImage').disabled,false);
  now+=20_000; reply={...fixture,date:'2026-11-20'};
  tick();await settle();
  assert.equal(el('date').textContent,'2026.11.20');
  assert.equal(el('areaCount').textContent,1);
  assert.equal(el('peopleCount').textContent,1);
  assert.equal(el('prepareImage').disabled,false);
  assert.match(el('inspectionMeta').textContent,/2026\.11\.19 낮 12시/);
  now=RealDate.parse('2026-11-20T03:00:00Z'); reply={...reply,inspectionDate:'2026-11-20'};
  tick();await settle();
  assert.match(el('inspectionMeta').textContent,/2026\.11\.20 낮 12시/);
  assert.equal(el('date').textContent,'2026.11.20');
  online=false;nodes.clear();
  await import('../app.js?sync-check=offline');
  await settle();
  assert.equal(el('areaCount').textContent,1);
  assert.equal(el('peopleCount').textContent,1);
  assert.equal(el('areaInput').disabled,true);
  assert.equal(el('prepareImage').disabled,true);
  assert.match(el('connection').textContent,/마지막 확인 명단/);
  online=true;reply={areas:[],people:[],date:'2026-11-20'};
  await el('refresh').listeners.get('click')();
  assert.equal(el('areaCount').textContent,0);
  assert.equal(el('peopleCount').textContent,0);
  assert.equal(el('areaInput').disabled,false);
  assert.deepEqual(requests,['GET','GET','GET','GET','GET']);
 } finally {
  globalThis.Date=RealDate;globalThis.setInterval=originalInterval;globalThis.fetch=originalFetch;
  delete globalThis.document;delete globalThis.localStorage;
 }
});
