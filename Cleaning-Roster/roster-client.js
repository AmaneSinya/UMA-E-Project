export function validSnapshot(data){return !!(data&&/^\d{4}-\d{2}-\d{2}$/.test(data.date)&&(data.inspectionDate===undefined||(typeof data.inspectionDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(data.inspectionDate)))&&(data.inspectionSalt===undefined||(typeof data.inspectionSalt==='string'&&/^[0-9a-f]{32}$/.test(data.inspectionSalt)))&&['areas','people'].every(k=>Array.isArray(data[k])&&data[k].every(x=>x&&typeof x.id==='string'&&typeof x.name==='string'&&(x.category==null||['4생','7생',...(k==='areas'?['All']:[])].includes(x.category))&&(x.enabled===undefined||typeof x.enabled==='boolean')&&(x.communications===undefined||(k==='people'&&typeof x.communications==='boolean')))));}
// Local data is display-only. It can never be replayed to the server.
export function createRosterCache(getStorage,key,validate=validSnapshot){return {
 load(){try{const saved=JSON.parse(getStorage().getItem(key));return saved?.version===1&&validate(saved.data)&&Number.isFinite(saved.savedAt)?saved:null;}catch{return null;}},
 save(data){if(!validate(data))return;try{getStorage().setItem(key,JSON.stringify({version:1,savedAt:Date.now(),data}));}catch{/* Storage denial/quota must not break live sync. */}}
};}
// A read begun before a mutation must never overwrite the newer mutation response.
export function createReadGate(){let epoch=0;return {begin:()=>epoch,invalidate:()=>++epoch,isCurrent:token=>token===epoch};}
export function rosterConnection({ready,hasSnapshot,date,today}){
 if(ready)return '● 공유 명단 연결됨';
 if(!hasSnapshot)return '연결 실패 · 명단 확인 불가';
 return date!==today?`연결 끊김 · ${date} 기준 이전 명단`:'연결 끊김 · 마지막 확인 명단';
}

// Map the authoritative result onto the same roster snapshot. Reject partial or stale ID sets.
export function serverAssignment(snapshot) {
 const wire=snapshot?.cleaning;
 if(wire?.version!==1||!Number.isInteger(wire.seed)||wire.seed<0||wire.seed>0xFFFFFFFF||!Array.isArray(wire.rows)||!Array.isArray(wire.passIds))return null;
 const areas=new Map(snapshot.areas.filter(a=>a.enabled!==false).map(a=>[a.id,a]));
 const people=new Map(snapshot.people.filter(p=>p.enabled!==false).map(p=>[p.id,p]));
 const remaining=new Map(people);
 const seenAreas=new Set(),rows=[],unassigned=[];
 for(const row of wire.rows){
  const area=areas.get(row?.areaId);
  if(!area||seenAreas.has(area.id)||!Array.isArray(row.personIds)||row.personIds.length>2)return null;
  seenAreas.add(area.id);
  const assigned=[];
  for(const id of row.personIds){
   const person=remaining.get(id);
   if(!person||!['4생','7생'].includes(person.category)||(area.category!=='All'&&area.category!==person.category))return null;
   assigned.push(person);remaining.delete(id);
  }
  rows.push({area,people:assigned,reason:assigned.length?'':area.category?'조건에 맞는 인원 부족':'소속 미지정'});
 }
 for(const id of wire.passIds){
  const person=remaining.get(id);
  if(!person)return null;
  remaining.delete(id);
  unassigned.push({person,reason:person.category?'오늘 배정 없음':'소속 미지정'});
 }
 return seenAreas.size===areas.size&&!remaining.size?{seed:wire.seed,rows,unassigned}:null;
}
export const validResultSnapshot=data=>validSnapshot(data)&&!!serverAssignment(data);
