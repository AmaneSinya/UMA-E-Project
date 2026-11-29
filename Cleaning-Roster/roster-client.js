export function validSnapshot(data){return !!(data&&/^\d{4}-\d{2}-\d{2}$/.test(data.date)&&(data.inspectionDate===undefined||(typeof data.inspectionDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(data.inspectionDate)))&&(data.inspectionSalt===undefined||(typeof data.inspectionSalt==='string'&&/^[0-9a-f]{32}$/.test(data.inspectionSalt)))&&['areas','people'].every(k=>Array.isArray(data[k])&&data[k].every(x=>x&&typeof x.id==='string'&&typeof x.name==='string'&&(x.category==null||['4생','7생',...(k==='areas'?['All']:[])].includes(x.category))&&(x.enabled===undefined||typeof x.enabled==='boolean')&&(x.communications===undefined||(k==='people'&&typeof x.communications==='boolean')))));}
// Local data is display-only. It can never be replayed to the server.
export function createRosterCache(getStorage,key){return {
 load(){try{const saved=JSON.parse(getStorage().getItem(key));return saved?.version===1&&validSnapshot(saved.data)&&Number.isFinite(saved.savedAt)?saved:null;}catch{return null;}},
 save(data){if(!validSnapshot(data))return;try{getStorage().setItem(key,JSON.stringify({version:1,savedAt:Date.now(),data}));}catch{/* Storage denial/quota must not break live sync. */}}
};}
// A read begun before a mutation must never overwrite the newer mutation response.
export function createReadGate(){let epoch=0;return {begin:()=>epoch,invalidate:()=>++epoch,isCurrent:token=>token===epoch};}
export function rosterConnection({ready,hasSnapshot,date,today}){
 if(ready)return '● 공유 명단 연결됨';
 if(!hasSnapshot)return '연결 실패 · 명단 확인 불가';
 return date!==today?`연결 끊김 · ${date} 기준 이전 명단`:'연결 끊김 · 마지막 확인 명단';
}
