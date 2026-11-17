const ORIGIN = 'https://amanesinya.github.io';
export function normalize(value) {
 if(typeof value !== 'string') throw new Error('이름을 입력해주세요.');
 const name=value.normalize('NFC').trim().replace(/\s+/gu,' ');
 if(!name || [...name].length>40 || /[\p{Cc}\p{Cf}]/u.test(name)) throw new Error('이름은 특수 제어문자 없이 1~40자로 입력해주세요.');
 return name;
}
const date=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export default {async fetch(request,env) {
 const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':ORIGIN,'Vary':'Origin','X-Content-Type-Options':'nosniff'};
 const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
 const origin=request.headers.get('Origin');
 if(origin && origin!==ORIGIN) return reply({error:'허용되지 않은 요청 출처입니다.'},403);
 if(new URL(request.url).pathname!=='/api/roster')return reply({error:'Not found'},404);
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'GET, POST, DELETE, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Access-Control-Max-Age':'86400'}});
 if(!['GET','POST','DELETE'].includes(request.method))return reply({error:'허용되지 않은 요청입니다.'},405);
 try {
  if(request.method==='POST' || request.method==='DELETE') {
   if(!request.headers.get('Content-Type')?.startsWith('application/json'))return reply({error:'JSON 요청만 지원합니다.'},415);
   const reader=request.body?.getReader();if(!reader)return reply({error:'입력이 비어 있습니다.'},400);
   let size=0,chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024){await reader.cancel();return reply({error:'입력이 너무 큽니다.'},413);}chunks.push(value);}
   const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
   let body,name;try{body=JSON.parse(new TextDecoder().decode(bytes));name=normalize(body.name);}catch{return reply({error:'이름을 1~40자로 입력해주세요.'},400);}
   if(!['areas','people'].includes(body.kind))return reply({error:'목록 종류가 올바르지 않습니다.'},400);
   const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body.kind+':'+name))),x=>x.toString(16).padStart(2,'0')).join('');
   if(request.method==='DELETE') {
    if(body.id!==id)return reply({error:'삭제할 항목 정보가 일치하지 않습니다.'},400);
    await env.DB.prepare('UPDATE roster SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND kind = ? AND name = ? AND deleted_at IS NULL').bind(id,body.kind,name).run();
   } else {
    // Atomic limit check; re-adding a removed item restores its existing record.
    await env.DB.prepare('INSERT INTO roster (id, kind, name) SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM roster WHERE kind = ? AND deleted_at IS NULL) < 200 ON CONFLICT(id) DO UPDATE SET deleted_at = NULL WHERE roster.deleted_at IS NOT NULL').bind(id,body.kind,name,body.kind).run();
    if(!await env.DB.prepare('SELECT id FROM roster WHERE id = ? AND deleted_at IS NULL').bind(id).first())return reply({error:'목록은 구역과 인원 각각 최대 200개까지 등록할 수 있어요.'},409);
   }
  }
  const {results}=await env.DB.prepare('SELECT id,kind,name FROM roster WHERE deleted_at IS NULL ORDER BY id').all();
  const snapshot={areas:[],people:[],date:date()};for(const row of results)snapshot[row.kind].push({id:row.id,name:row.name});return reply(snapshot);
 }catch{return reply({error:'공유 저장소를 이용할 수 없어요. 무료 사용량 한도 또는 일시적 오류일 수 있습니다. 나중에 다시 시도해주세요.'},503);}
}};
