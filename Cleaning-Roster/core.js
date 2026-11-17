export const normalizeName = value => String(value).normalize('NFC').trim().replace(/\s+/g, ' ');
export function koreaDate(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
export function hash(text) { let h=2166136261; for(const c of text) { h^=c.codePointAt(0); h=Math.imul(h,16777619); } return h>>>0; }
function random(seed) { return () => { seed+=0x6D2B79F5; let t=Math.imul(seed^seed>>>15,1|seed); t^=t+Math.imul(t^t>>>7,61|t); return ((t^t>>>14)>>>0)/4294967296; }; }
const sort = list => [...list].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
function shuffle(list,rng) { const a=[...list]; for(let i=a.length-1;i>0;i--){ const j=Math.floor(rng()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }
export function assign(areas,people,date) {
 const a=sort(areas), p=sort(people);
 const seed=hash(JSON.stringify(['cleaning-v1',date,a,p]));
 const rng=random(seed), shuffledAreas=shuffle(a,rng), shuffledPeople=shuffle(p,rng);
 const assigned=new Map(a.map(x=>[x.id,[]]));
 // Every person receives one area. Excess areas are visibly unassigned.
 shuffledPeople.forEach((person,i)=>{if(a.length) assigned.get(shuffledAreas[i%a.length].id).push(person);});
 return {seed,rows:a.map(area=>({area,people:assigned.get(area.id)}))};
}
