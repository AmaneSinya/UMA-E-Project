import {initShareDialog} from './share-dialog.js?v=20261201-server1';
import {validResultSnapshot,serverAssignment,createRosterCache,createReadGate,rosterConnection} from './roster-client.js?v=20261201-server1';
import {API_URL} from './config.js?v=20261201-server1';
import {groupAssignments,normalizeName,koreaDate,sortDisplay,sortPassDisplay,inspectionResult,inspectionLabel} from './core.js?v=20261201-server1';
const $=id=>document.getElementById(id);
let undo=null;
const rosterCache=createRosterCache(()=>localStorage,'cleaning-roster:last-success:v2:'+API_URL,validResultSnapshot), cachedRoster=rosterCache.load(),readGate=createReadGate();
let state=cachedRoster?.data||{areas:[],people:[],date:koreaDate()},hasSnapshot=!!cachedRoster,ready=false,loading=false,busy=false;
function acceptSnapshot(data){state=data;hasSnapshot=true;ready=data.date===koreaDate();rosterCache.save(data);$('connection').textContent=ready?'● 공유 명단 연결됨':'날짜 변경 · 오늘 명단 확인 중';}
const notice=(text='')=>{$('notice').textContent=text;$('notice').hidden=!text;};
async function request(method='GET',body){
 if(method!=='GET')readGate.invalidate();
 const response=await fetch(API_URL,{method,cache:'no-store',signal:AbortSignal.timeout(15000),headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 let data;try{data=await response.json();}catch{throw new Error('공유 저장소 응답을 읽을 수 없어요. 잠시 후 다시 시도해주세요.');}
 if(!response.ok||data.error)throw new Error(data.error||'공유 저장소 연결에 실패했어요.');
 if(!validResultSnapshot(data))throw new Error('공유 데이터 형식이 올바르지 않아요.');
 return data;
}
const read=()=>request();
function categoryButtons(kind,current,onSelect,label){
 const group=document.createElement('div');group.className='category-buttons';group.setAttribute('role','group');group.setAttribute('aria-label',label);
 for(const value of ['4생','7생',...(kind==='areas'?['All']:[])]){const b=document.createElement('button');b.type='button';b.className='category-choice';b.textContent=value;b.dataset.value=value;b.setAttribute('aria-pressed',String(value===current));b.disabled=!ready||busy;b.addEventListener('click',()=>{if(!ready||busy)return;onSelect(value);});group.append(b);}
 return group;
}
for(const kind of ['areas','people']){
 const target=$(kind+'Category');target.replaceChildren(categoryButtons(kind,'',value=>{target.dataset.value=value;target.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.value===value)));},kind==='areas'?'새 구역 소속':'새 인원 소속'));
}
const communicationsButton=$('personCommunications');
communicationsButton.addEventListener('click',()=>{
 if(!ready||busy)return;
 communicationsButton.setAttribute('aria-pressed',String(communicationsButton.getAttribute('aria-pressed')!=='true'));
});
function renderInspection(){
 const list=$('inspectionRanks'),empty=$('inspectionEmpty'),meta=$('inspectionMeta');
 const inspection=hasSnapshot?inspectionResult(state):null;
 const ranked=inspection?.ranked??[];
 meta.hidden=!inspection;
 meta.textContent=inspection?inspectionLabel(inspection)+(!ready?' · 마지막 확인 결과':''):'';

 list.replaceChildren(...ranked.map(person=>{
  const li=document.createElement('li');li.textContent=person.name+(person.category?' ('+person.category+')':'');return li;
 }));
 empty.hidden=ranked.length>0;
 empty.textContent=inspection?'현재 통신 인원이 없어요.':'선로점검 기준일을 확인 중이에요.';
}
function render(){
 renderInspection();
 $('date').textContent=hasSnapshot?state.date.replaceAll('-','.'):'확인 중';
 $('areaCount').textContent=hasSnapshot?state.areas.length:'—';$('peopleCount').textContent=hasSnapshot?state.people.length:'—';
 for(const kind of ['areas','people']){$(kind+'List').replaceChildren(...sortDisplay(state[kind]).map(x=>{
 const li=document.createElement('li'),label=document.createElement('span'),button=document.createElement('button');
 label.textContent=x.name+(x.category?'':' · 소속 지정 필요');
 const choices=categoryButtons(kind,x.category,value=>{if(value!==x.category)changeCategory(kind,x,value);},x.name+' 소속');
 button.type='button';button.className='delete-item';button.textContent='삭제';button.setAttribute('aria-label',x.name+' 삭제');button.disabled=!ready||busy;button.addEventListener('click',()=>removeItem(kind,x));const toggle=document.createElement('button');toggle.type='button';toggle.className='toggle-item';toggle.setAttribute('role','switch');toggle.setAttribute('aria-checked',String(x.enabled!==false));toggle.setAttribute('aria-label',x.name+' 배정 참여');toggle.textContent=x.enabled===false?'OFF':'ON';toggle.disabled=!ready||busy;toggle.addEventListener('click',()=>changeEnabled(kind,x));li.classList.toggle('is-off',x.enabled===false);li.append(label,toggle,choices);
 if(kind==='people'){
  const comm=document.createElement('button');comm.type='button';comm.className='communications-choice';
  comm.textContent='통신';comm.setAttribute('aria-label',x.name+' 통신');
  comm.setAttribute('aria-pressed',String(x.communications===true));comm.disabled=!ready||busy;
  comm.addEventListener('click',()=>changeCommunications(x));li.append(comm);
 }
 li.append(button);return li;}));}

 if(!hasSnapshot){$('seed').textContent='서버 응답 대기';$('summary').textContent='공유 명단을 확인 중입니다. 아직 빈 명단으로 확인된 것이 아니에요.';const p=document.createElement('p');p.className='empty';p.textContent='명단을 불러오지 못하면 동기화를 눌러 다시 확인해주세요.';$('assignments').replaceChildren(p);return;}
 const result=serverAssignment(state);
 $('seed').textContent='오늘의 시드 '+result.seed.toString(16).toUpperCase();
 $('summary').textContent=`ON ${state.areas.filter(x=>x.enabled!==false).length}개 구역 · ${state.people.filter(x=>x.enabled!==false).length}명 참여`;
 if(!ready)$('summary').textContent+=' · 이전에 확인한 명단 (현재 상태 확인 전)';
 $('assignments').replaceChildren();
 if(!result.rows.length&&!result.unassigned.length){const p=document.createElement('p');p.className='empty';p.textContent=ready?'구역과 인원을 추가하면 오늘의 배정이 나타나요.'+(result.unassigned.length?' 미배정 인원: '+result.unassigned.map(x=>x.person.name).join(', '):''):'공유 명단을 연결하면 배정이 나타나요.';$('assignments').append(p);return;}
 sortDisplay(groupAssignments(result.rows)).forEach(({name,people,unfilled})=>{
 const card=document.createElement('article');card.className='assignment';
 const h=document.createElement('h3');h.textContent=name;card.append(h);
 for(const person of sortDisplay(people)){const t=document.createElement('span');t.className='tag';t.textContent=person.name+' ('+person.category+')';card.append(t);}
 if(unfilled.length){const t=document.createElement('p');t.className='unassigned';t.textContent=(people.length?'일부 미배정':'미배정')+' · '+unfilled.map(x=>(x.area.category||'미지정')+': '+x.reason).join(' / ');card.append(t);}
 $('assignments').append(card);
 });
 if(result.unassigned.length){const card=document.createElement('article');card.className='assignment pass-card';const h=document.createElement('h3');h.textContent='통과 (자동)';card.append(h);for(const {person,reason} of sortPassDisplay(result.unassigned)){const p=document.createElement('p');p.className='pass-person';p.textContent=person.name+(person.category?' ('+person.category+')':'')+' · '+reason;card.append(p);}$('assignments').append(card);}
}
function enable(){ $('prepareImage').disabled=!ready||busy||state.date!==koreaDate(); document.querySelectorAll('form button,form input,.category-choice,.communications-choice,.toggle-item,.delete-item,#undoDelete').forEach(x=>x.disabled=!ready||busy);}
async function sync(showError=true){
 if(loading||busy||!API_URL)return;const wasReady=ready;if(hasSnapshot&&state.date!==koreaDate()){ready=false;$('connection').textContent='날짜 변경 · 오늘 명단 확인 중';enable();}loading=true;const token=readGate.begin();$('refresh').disabled=true;
 try{const data=await read();if(!readGate.isCurrent(token))return;acceptSnapshot(data);render();if(ready&&(showError||!wasReady)&&!busy)notice();}
 catch(e){if(!readGate.isCurrent(token))return;ready=false;$('connection').textContent=rosterConnection({ready,hasSnapshot,date:state.date,today:koreaDate()});render();if(showError)notice(e.message+' 목록이 삭제된 것은 아닐 수 있어요. 연결 후 다시 확인해주세요.');}
 finally{loading=false;$('refresh').disabled=false;enable();}
}

async function removeItem(kind,item){
 if(busy||!ready)return;
 if(!confirm(`“${item.name}”을(를) 공유 ${kind==='areas'?'청소 구역':'참여 인원'}에서 삭제할까요?\n모든 사용자의 목록에서 사라지고 오늘 배정도 바뀝니다. 삭제 직후 되돌리기 버튼으로 복원할 수 있어요.`))return;
 busy=true;enable();notice('공유 명단에서 삭제 중이에요…');
 try{const data=await request('DELETE',{kind,id:item.id,name:item.name});if(data[kind].some(x=>x.id===item.id))throw new Error('삭제를 확인하지 못했어요. 동기화 후 확인해주세요.');acceptSnapshot(data);undo={kind,...item};$('undoDelete').hidden=false;render();notice('공유 명단에서 삭제했어요. 되돌리기로 복원할 수 있어요.');}
 catch(err){notice(err.message);}finally{busy=false;enable();}
}
async function changeEnabled(kind,item){
 if(busy||!ready)return;busy=true;enable();const enabled=item.enabled===false;
 try{const data=await request('PATCH',{kind,id:item.id,name:item.name,enabled});if(data[kind].find(x=>x.id===item.id)?.enabled!==enabled)throw new Error('ON/OFF 변경을 확인하지 못했어요.');acceptSnapshot(data);notice('모든 사용자에게 '+(enabled?'ON':'OFF')+' 상태를 반영했어요.');}catch(e){notice(e.message);}finally{busy=false;render();enable();}
}
async function changeCommunications(item){
 if(busy||!ready)return;busy=true;enable();const communications=item.communications!==true;
 try{
  const data=await request('PATCH',{kind:'people',id:item.id,name:item.name,communications});
  if(data.people.find(p=>p.id===item.id)?.communications!==communications)throw new Error('통신 설정 변경을 확인하지 못했어요.');
  acceptSnapshot(data);notice('통신 설정을 공유 명단에 반영했어요.');
 }catch(e){notice(e.message);}finally{busy=false;render();enable();}
}
async function changeCategory(kind,item,category){
 if(busy||!ready)return;busy=true;enable();
 try{const data=await request('PATCH',{kind,id:item.id,name:item.name,category});if(data[kind].find(x=>x.id===item.id)?.category!==category)throw new Error('소속을 변경하지 못했어요. 같은 소속의 중복 이름인지 확인해주세요.');acceptSnapshot(data);notice('소속을 변경했어요. 배정에 반영됩니다.');}catch(e){notice(e.message);}finally{busy=false;render();enable();}
}
$('undoDelete').addEventListener('click',async()=>{if(!undo||busy)return;busy=true;enable();try{const data=await request('PATCH',{id:undo.id,kind:undo.kind,name:undo.name,restore:true});if(!data[undo.kind].some(x=>x.id===undo.id))throw new Error('복원하지 못했어요. 같은 소속의 중복 인원 또는 목록 한도를 확인해주세요.');acceptSnapshot(data);undo=null;$('undoDelete').hidden=true;render();notice('삭제를 되돌렸어요.');}catch(e){notice(e.message);}finally{busy=false;enable();}});
for(const [kind,inputId] of [['areas','areaInput'],['people','personInput']]){
 $(kind+'Form').addEventListener('submit',async e=>{e.preventDefault();if(busy||!ready)return;const input=$(inputId),name=normalizeName(input.value);if(!name)return;const category=$(kind+'Category').dataset.value;if(!category){notice('소속을 선택해주세요.');return;}if(kind==='people'&&state[kind].some(x=>x.name===name&&x.category===category)){notice('이미 등록된 이름이에요. 동명이인은 구분해서 입력해주세요.');return;}busy=true;enable();notice('공유 명단에 저장 중이에요…');
 try{const id=crypto.randomUUID(),communications=communicationsButton.getAttribute('aria-pressed')==='true';const data=await request('POST',{kind,name,category,id,...(kind==='people'?{communications}:{})});acceptSnapshot(data);render();if(!data[kind].some(x=>x.id===id&&(kind!=='people'||x.communications===communications)))throw new Error('저장을 확인하지 못했어요. 동기화 후 다시 확인해주세요.');input.value='';if(kind==='people')communicationsButton.setAttribute('aria-pressed','false');notice('모든 사용자의 공유 명단에 저장했어요.');
 }catch(err){notice(err.message);}finally{busy=false;enable();input.focus();}});
}
$('refresh').addEventListener('click',()=>sync());
if(cachedRoster){$('connection').textContent='마지막 확인 명단 · 서버 확인 중';notice('이 기기에 마지막으로 확인된 명단을 표시합니다. 서버 연결 전에는 수정하거나 공유할 수 없어요.');}
if(!API_URL){$('connection').textContent='공유 저장소 설정 대기';notice('아직 공유 저장소가 연결되지 않았어요. 서버 설정을 완료하면 함께 사용할 수 있어요.');}else{sync();setInterval(()=>{if(!document.hidden&&!busy){if(hasSnapshot&&state.date!==koreaDate()){ready=false;$('connection').textContent='날짜 변경 · 오늘 명단 확인 중';notice('한국시간 날짜가 바뀌어 오늘 배정을 확인 중이에요. 연결 전까지 '+state.date+' 결과를 표시합니다.');enable();}sync(false);}},10000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync();});}
render();enable();

initShareDialog({getSnapshot:()=>structuredClone(state),isReady:()=>ready&&!busy&&state.date===koreaDate()});
