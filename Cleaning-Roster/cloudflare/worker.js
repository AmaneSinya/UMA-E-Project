import {assign} from './core.js';
const ORIGIN = 'https://amanesinya.github.io';
export function normalize(value) {
 if(typeof value !== 'string') throw new Error('이름을 입력해주세요.');
 const name=value.normalize('NFC').trim().replace(/\s+/gu,' ');
 if(!name || [...name].length>40 || /[\p{Cc}\p{Cf}]/u.test(name)) throw new Error('이름은 특수 제어문자 없이 1~40자로 입력해주세요.');
 return name;
}
const koreanDateFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
const HALF_DAY_MS=12*60*60*1000;
export function rosterDates(now=Date.now()) {
 return {date:koreanDateFormat.format(now),inspectionDate:koreanDateFormat.format(now-HALF_DAY_MS)};
}
export function inspectionOverride(period,setting) {
 const match=typeof setting==='string'&&/^(\d{4}-\d{2}-\d{2}):([0-9a-f]{32})$/.exec(setting);
 return match&&match[1]===period?{inspectionSalt:match[2]}:{};
}
export function cleaningResult(snapshot) {
 const {seed,rows,unassigned}=assign(snapshot.areas,snapshot.people,snapshot.date);
 return {version:1,seed,rows:rows.map(({area,people})=>({areaId:area.id,personIds:people.map(p=>p.id)})),passIds:unassigned.map(({person})=>person.id)};
}
export default {async fetch(request,env) {
 const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':ORIGIN,'Vary':'Origin','X-Content-Type-Options':'nosniff'};
 const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
 const origin=request.headers.get('Origin');
 if(origin && origin!==ORIGIN) return reply({error:'허용되지 않은 요청 출처입니다.'},403);
 if(new URL(request.url).pathname!=='/api/roster')return reply({error:'Not found'},404);
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'GET, POST, PATCH, DELETE, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Access-Control-Max-Age':'86400'}});
 if(!['GET','POST','PATCH','DELETE'].includes(request.method))return reply({error:'허용되지 않은 요청입니다.'},405);
 try {
  if(request.method!=='GET') {
   if(!request.headers.get('Content-Type')?.startsWith('application/json'))return reply({error:'JSON 요청만 지원합니다.'},415);
   const reader=request.body?.getReader();if(!reader)return reply({error:'입력이 비어 있습니다.'},400);
   let size=0,chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024){await reader.cancel();return reply({error:'입력이 너무 큽니다.'},413);}chunks.push(value);}
   const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
   let body,name;try{body=JSON.parse(new TextDecoder().decode(bytes));name=normalize(body.name);}catch{return reply({error:'이름을 1~40자로 입력해주세요.'},400);}
   if(!['areas','people'].includes(body.kind))return reply({error:'목록 종류가 올바르지 않습니다.'},400);
   const category=body.category;
   const hasCommunications=Object.hasOwn(body,'communications');
   const communicationsPatch=request.method==='PATCH' && hasCommunications;
   if(hasCommunications && (body.kind!=='people' || !['POST','PATCH'].includes(request.method) ||
      typeof body.communications!=='boolean' || Object.hasOwn(body,'enabled') || body.restore===true ||
      (communicationsPatch && Object.hasOwn(body,'category'))))return reply({error:'통신 설정 요청이 올바르지 않습니다.'},400);
   const toggle=request.method==='PATCH' && Object.hasOwn(body,'enabled');
   if(toggle && (typeof body.enabled!=='boolean'||body.restore===true||Object.hasOwn(body,'category')))return reply({error:'ON/OFF 요청이 올바르지 않습니다.'},400);
   if(request.method!=='DELETE' && !(body.restore===true) && !toggle && !communicationsPatch && !(['4생','7생',...(body.kind==='areas'?['All']:[])].includes(category)))return reply({error:'소속을 선택해주세요.'},400);
   if(request.method==='POST') {
    if(typeof body.id!=='string'||!/^[0-9a-f-]{36}$/.test(body.id))return reply({error:'등록 ID가 올바르지 않습니다.'},400);
    await env.DB.prepare('INSERT OR IGNORE INTO roster_v2 (id,kind,name,category,communications) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM roster_v2 WHERE kind=? AND deleted_at IS NULL)<200').bind(body.id,body.kind,name,category,body.communications===true?1:0,body.kind).run();
    if(!await env.DB.prepare('SELECT id FROM roster_v2 WHERE id=? AND deleted_at IS NULL').bind(body.id).first())return reply({error:'인원 이름이 해당 소속에 이미 있거나 목록 한도(200개)에 도달했어요.'},409);
   } else {
    if(typeof body.id!=='string'||!/^[0-9a-f-]{36,64}$/.test(body.id))return reply({error:'항목 ID가 올바르지 않습니다.'},400);
    if(request.method==='DELETE')await env.DB.prepare('UPDATE roster_v2 SET deleted_at=CURRENT_TIMESTAMP WHERE id=? AND kind=? AND name=? AND deleted_at IS NULL').bind(body.id,body.kind,name).run();
    else if(communicationsPatch)await env.DB.prepare('UPDATE roster_v2 SET communications=? WHERE id=? AND kind=? AND name=? AND deleted_at IS NULL').bind(body.communications?1:0,body.id,body.kind,name).run();
    else if(toggle)await env.DB.prepare('UPDATE roster_v2 SET enabled=? WHERE id=? AND kind=? AND name=? AND deleted_at IS NULL').bind(body.enabled?1:0,body.id,body.kind,name).run();
    else if(body.restore===true)await env.DB.prepare('UPDATE OR IGNORE roster_v2 SET deleted_at=NULL WHERE id=? AND kind=? AND name=? AND (SELECT COUNT(*) FROM roster_v2 WHERE kind=? AND deleted_at IS NULL)<200').bind(body.id,body.kind,name,body.kind).run();
    else await env.DB.prepare('UPDATE OR IGNORE roster_v2 SET category=? WHERE id=? AND kind=? AND name=? AND deleted_at IS NULL').bind(category,body.id,body.kind,name).run();
   }
  }
  const {results}=await env.DB.prepare('SELECT id,kind,name,category,enabled,communications FROM roster_v2 WHERE deleted_at IS NULL ORDER BY id').all();
  const dates=rosterDates();
  const snapshot={areas:[],people:[],...dates,...inspectionOverride(dates.inspectionDate,env.INSPECTION_OVERRIDE)};
  for(const row of results)snapshot[row.kind].push({id:row.id,name:row.name,category:row.category,enabled:row.enabled!==0,...(row.kind==='people'?{communications:row.communications===1}:{})});
  return reply({...snapshot,cleaning:cleaningResult(snapshot)});
 }catch{return reply({error:'공유 저장소를 이용할 수 없어요. 무료 사용량 한도 또는 일시적 오류일 수 있습니다. 나중에 다시 시도해주세요.'},503);}
}};
