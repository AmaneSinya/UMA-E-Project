export const normalizeName = value => String(value).normalize('NFC').trim().replace(/\s+/g, ' ');
export function koreaDate(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
export function hash(text) { let h=2166136261; for(const c of text) { h^=c.codePointAt(0); h=Math.imul(h,16777619); } return h>>>0; }
function random(seed) { return () => { seed+=0x6D2B79F5; let t=Math.imul(seed^seed>>>15,1|seed); t^=t+Math.imul(t^t>>>7,61|t); return ((t^t>>>14)>>>0)/4294967296; }; }
const sort = list => [...list].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
function shuffle(list,rng) { const a=[...list]; for(let i=a.length-1;i>0;i--){ const j=Math.floor(rng()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }
export function assign(areas,people,date) {
 const canonical=x=>({id:x.id,name:x.name,category:x.category||null,enabled:x.enabled!==false});
 const a=sort(areas.filter(x=>x.enabled!==false).map(canonical)),p=sort(people.filter(x=>x.enabled!==false).map(canonical));
 // Names never participate in the draw. Only the date, stable IDs, and eligibility categories seed it.
 const drawAreas=a.map(({id,category})=>({id,category}));
 const drawPeople=p.map(({id,category})=>({id,category}));
 const seed=hash(JSON.stringify(['cleaning-v4',date,drawAreas,drawPeople])),rng=random(seed);
 const assigned=new Map(a.map(x=>[x.id,[]])),remaining=shuffle(p.filter(x=>['4생','7생'].includes(x.category)),rng);
 const ordered=shuffle(a.filter(x=>['4생','7생','All'].includes(x.category)),rng);
 // Cover restricted areas first to avoid leaving them empty when an eligible person could be assigned there.
 // Within each eligibility group, both people and areas are randomized; no name or pairing receives priority.
 for(const area of [...ordered.filter(x=>x.category!=='All'),...ordered.filter(x=>x.category==='All')]){
  const i=remaining.findIndex(person=>area.category==='All'||person.category===area.category);
  if(i>=0)assigned.get(area.id).push(remaining.splice(i,1)[0]);
 }
 const unassigned=p.filter(x=>!['4생','7생'].includes(x.category)).map(person=>({person,reason:'소속 미지정'}));
 for(const person of remaining){const eligible=ordered.some(x=>x.category==='All'||x.category===person.category);unassigned.push({person,reason:eligible?'배정 가능한 구역 정원 초과':'해당 소속에 배정 가능한 구역 없음'});}
 return {seed,unassigned,rows:a.map(area=>({area,people:assigned.get(area.id),reason:!area.category?'소속 미지정':assigned.get(area.id).length?'':'조건에 맞는 인원 부족'}))};
}
// Presentation only: preserve original assignment slots and identities.
export function groupAssignments(rows) {
 const groups=new Map();
 for(const row of rows){
  const key=normalizeName(row.area.name);
  if(!groups.has(key))groups.set(key,{name:key,areas:[],people:[],unfilled:[]});
  const group=groups.get(key);group.areas.push(row.area);group.people.push(...row.people);
  if(!row.people.length)group.unfilled.push({area:row.area,reason:row.reason});
 }
 return [...groups.values()];
}
// Display-only copies: never mutate canonical roster or assignment order.
const koreanDisplayOrder=new Intl.Collator('ko-KR',{usage:'sort',sensitivity:'variant',numeric:true});
export function compareDisplay(a,b){
 return koreanDisplayOrder.compare(normalizeName(a.name),normalizeName(b.name))
  || koreanDisplayOrder.compare(a.category||'',b.category||'')
  || (String(a.id||'')<String(b.id||'')?-1:String(a.id||'')>String(b.id||'')?1:0);
}
export const sortDisplay=list=>[...list].sort(compareDisplay);
export const sortPassDisplay=list=>[...list].sort((a,b)=>compareDisplay(a.person,b.person));

// Separate noon inspection draw; never affects cleaning assignments.
function lineInspectionDraw(people,date,salt) {
 const candidates=sort(people.filter(p=>p.communications===true));
 const seed=hash(JSON.stringify(['line-inspection-v1',date,candidates.map(p=>p.id),...(salt?[salt]:[])]));
 return {seed,ranked:shuffle(candidates,random(seed))};
}
export const rankLineInspection=(people,date)=>lineInspectionDraw(people,date).ranked;
export function inspectionResult(snapshot) {
 if(!snapshot.inspectionDate)return null;
 return {date:snapshot.inspectionDate,...lineInspectionDraw(snapshot.people,snapshot.inspectionDate,snapshot.inspectionSalt)};
}
export function inspectionLabel({date,seed}) {
 return `${date.replaceAll('-','.')} 낮 12시 기준 · 시드 ${seed.toString(16).toUpperCase()}`;
}
