import {API_URL} from './config.js?v=20261117-delete1';
import {assign,normalizeName,koreaDate} from './core.js';
const $=id=>document.getElementById(id);
let state={areas:[],people:[],date:koreaDate()}, ready=false, loading=false, busy=false;
const notice=(text='')=>{$('notice').textContent=text;$('notice').hidden=!text;};
async function request(method='GET',body){
 const response=await fetch(API_URL,{method,cache:'no-store',signal:AbortSignal.timeout(15000),headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 let data;try{data=await response.json();}catch{throw new Error('공유 저장소 응답을 읽을 수 없어요. 잠시 후 다시 시도해주세요.');}
 if(!response.ok||data.error)throw new Error(data.error||'공유 저장소 연결에 실패했어요.');
 if(!Array.isArray(data.areas)||!Array.isArray(data.people)||!/^\d{4}-\d{2}-\d{2}$/.test(data.date))throw new Error('공유 데이터 형식이 올바르지 않아요.');
 return data;
}
const read=()=>request();
function render(){
 $('date').textContent=state.date.replaceAll('-','.');
 $('areaCount').textContent=state.areas.length;$('peopleCount').textContent=state.people.length;
 for(const kind of ['areas','people']){$(kind+'List').replaceChildren(...state[kind].map(x=>{const li=document.createElement('li'),label=document.createElement('span'),button=document.createElement('button');label.textContent=x.name;button.type='button';button.className='delete-item';button.textContent='삭제';button.setAttribute('aria-label',x.name+' 삭제');button.disabled=!ready||busy;button.addEventListener('click',()=>removeItem(kind,x));li.append(label,button);return li;}));}
 const result=assign(state.areas,state.people,state.date);
 $('seed').textContent='오늘의 시드 '+result.seed.toString(16).toUpperCase();
 $('summary').textContent=`${state.areas.length}개 구역 · ${state.people.length}명 참여`;
 $('assignments').replaceChildren();
 if(!state.areas.length||!state.people.length){const p=document.createElement('p');p.className='empty';p.textContent=ready?'구역과 인원을 추가하면 오늘의 배정이 나타나요.':'공유 명단을 연결하면 배정이 나타나요.';$('assignments').append(p);return;}
 result.rows.forEach(({area,people},i)=>{const card=document.createElement('article');card.className='assignment';const n=document.createElement('span');n.className='number';n.textContent='AREA '+String(i+1).padStart(2,'0');const h=document.createElement('h3');h.textContent=area.name;card.append(n,h);for(const person of people){const t=document.createElement('span');t.className='tag';t.textContent=person.name;card.append(t);}if(!people.length){const t=document.createElement('span');t.className='unassigned';t.textContent='미배정 · 참여 인원 부족';card.append(t);}$('assignments').append(card);});
}
function enable(){document.querySelectorAll('form button,form input,.delete-item').forEach(x=>x.disabled=!ready||busy);}
async function sync(showError=true){if(loading||!API_URL)return;loading=true;$('refresh').disabled=true;try{const data=await read();if(!Array.isArray(data.areas)||!Array.isArray(data.people)||!/^\d{4}-\d{2}-\d{2}$/.test(data.date))throw new Error('공유 데이터 형식이 올바르지 않아요.');state=data;ready=true;$('connection').textContent='● 공유 명단 연결됨';render();if(showError&&!busy)notice();}catch(e){ready=false;$('connection').textContent='연결 끊김 · 이전 명단';if(showError)notice(e.message);}finally{loading=false;$('refresh').disabled=false;enable();}}
async function removeItem(kind,item){
 if(busy||!ready)return;
 if(!confirm(`“${item.name}”을(를) 공유 ${kind==='areas'?'청소 구역':'참여 인원'}에서 삭제할까요?\n모든 사용자의 목록에서 사라지고 오늘 배정도 바뀝니다. 같은 이름을 추가하면 복원할 수 있어요.`))return;
 busy=true;enable();notice('공유 명단에서 삭제 중이에요…');
 try{const data=await request('DELETE',{kind,id:item.id,name:item.name});if(data[kind].some(x=>x.id===item.id))throw new Error('삭제를 확인하지 못했어요. 동기화 후 확인해주세요.');state=data;render();notice('공유 명단에서 삭제했어요. 같은 이름을 추가하면 복원할 수 있어요.');}
 catch(err){notice(err.message);}finally{busy=false;enable();}
}
for(const [kind,inputId] of [['areas','areaInput'],['people','personInput']]){
 $(kind+'Form').addEventListener('submit',async e=>{e.preventDefault();if(busy||!ready)return;const input=$(inputId),name=normalizeName(input.value);if(!name)return;if(state[kind].some(x=>x.name===name)){notice('이미 등록된 이름이에요. 동명이인은 구분해서 입력해주세요.');return;}busy=true;enable();notice('공유 명단에 저장 중이에요…');
 try{const data=await request('POST',{kind,name});state=data;render();if(!data[kind].some(x=>x.name===name))throw new Error('저장을 확인하지 못했어요. 동기화 후 다시 확인해주세요.');input.value='';notice('모든 사용자의 공유 명단에 저장했어요.');
 }catch(err){notice(err.message);}finally{busy=false;enable();input.focus();}});
}
$('refresh').addEventListener('click',()=>sync());
if(!API_URL){$('connection').textContent='공유 저장소 설정 대기';notice('아직 공유 저장소가 연결되지 않았어요. 서버 설정을 완료하면 함께 사용할 수 있어요.');}else{sync();setInterval(()=>{if(!document.hidden&&!busy)sync(false);},10000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync();});}
render();enable();
