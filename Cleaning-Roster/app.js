import {renderImages,canShareFiles} from './share-image.js?v=20261118-share1';
import {API_URL} from './config.js?v=20261118-share1';
import {assign,groupAssignments,normalizeName,koreaDate,sortDisplay,sortPassDisplay} from './core.js?v=20261118-share1';
const $=id=>document.getElementById(id);
let undo=null;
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
function categoryButtons(kind,current,onSelect,label){
 const group=document.createElement('div');group.className='category-buttons';group.setAttribute('role','group');group.setAttribute('aria-label',label);
 for(const value of ['4생','7생',...(kind==='areas'?['All']:[])]){const b=document.createElement('button');b.type='button';b.className='category-choice';b.textContent=value;b.dataset.value=value;b.setAttribute('aria-pressed',String(value===current));b.disabled=!ready||busy;b.addEventListener('click',()=>{if(!ready||busy)return;onSelect(value);});group.append(b);}
 return group;
}
for(const kind of ['areas','people']){
 const target=$(kind+'Category');target.replaceChildren(categoryButtons(kind,'',value=>{target.dataset.value=value;target.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.value===value)));},kind==='areas'?'새 구역 소속':'새 인원 소속'));
}
function render(){
 $('date').textContent=state.date.replaceAll('-','.');
 $('areaCount').textContent=state.areas.length;$('peopleCount').textContent=state.people.length;
 for(const kind of ['areas','people']){$(kind+'List').replaceChildren(...sortDisplay(state[kind]).map(x=>{
 const li=document.createElement('li'),label=document.createElement('span'),button=document.createElement('button');
 label.textContent=x.name+(x.category?'':' · 소속 지정 필요');
 const choices=categoryButtons(kind,x.category,value=>{if(value!==x.category)changeCategory(kind,x,value);},x.name+' 소속');
 button.type='button';button.className='delete-item';button.textContent='삭제';button.setAttribute('aria-label',x.name+' 삭제');button.disabled=!ready||busy;button.addEventListener('click',()=>removeItem(kind,x));const toggle=document.createElement('button');toggle.type='button';toggle.className='toggle-item';toggle.setAttribute('role','switch');toggle.setAttribute('aria-checked',String(x.enabled!==false));toggle.setAttribute('aria-label',x.name+' 배정 참여');toggle.textContent=x.enabled===false?'OFF':'ON';toggle.disabled=!ready||busy;toggle.addEventListener('click',()=>changeEnabled(kind,x));li.classList.toggle('is-off',x.enabled===false);li.append(label,toggle,choices,button);return li;}));}

 const result=assign(state.areas,state.people,state.date);
 $('seed').textContent='오늘의 시드 '+result.seed.toString(16).toUpperCase();
 $('summary').textContent=`ON ${state.areas.filter(x=>x.enabled!==false).length}개 구역 · ${state.people.filter(x=>x.enabled!==false).length}명 참여`;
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
function enable(){ $('prepareImage').disabled=!ready||busy; document.querySelectorAll('form button,form input,.category-choice,.toggle-item,.delete-item,#undoDelete').forEach(x=>x.disabled=!ready||busy);}
async function sync(showError=true){if(loading||!API_URL)return;loading=true;$('refresh').disabled=true;try{const data=await read();if(!Array.isArray(data.areas)||!Array.isArray(data.people)||!/^\d{4}-\d{2}-\d{2}$/.test(data.date))throw new Error('공유 데이터 형식이 올바르지 않아요.');state=data;ready=true;$('connection').textContent='● 공유 명단 연결됨';render();if(showError&&!busy)notice();}catch(e){ready=false;$('connection').textContent='연결 끊김 · 이전 명단';if(showError)notice(e.message);}finally{loading=false;$('refresh').disabled=false;enable();}}
async function removeItem(kind,item){
 if(busy||!ready)return;
 if(!confirm(`“${item.name}”을(를) 공유 ${kind==='areas'?'청소 구역':'참여 인원'}에서 삭제할까요?\n모든 사용자의 목록에서 사라지고 오늘 배정도 바뀝니다. 삭제 직후 되돌리기 버튼으로 복원할 수 있어요.`))return;
 busy=true;enable();notice('공유 명단에서 삭제 중이에요…');
 try{const data=await request('DELETE',{kind,id:item.id,name:item.name});if(data[kind].some(x=>x.id===item.id))throw new Error('삭제를 확인하지 못했어요. 동기화 후 확인해주세요.');state=data;undo={kind,...item};$('undoDelete').hidden=false;render();notice('공유 명단에서 삭제했어요. 되돌리기로 복원할 수 있어요.');}
 catch(err){notice(err.message);}finally{busy=false;enable();}
}
async function changeEnabled(kind,item){
 if(busy||!ready)return;busy=true;enable();const enabled=item.enabled===false;
 try{const data=await request('PATCH',{kind,id:item.id,name:item.name,enabled});if(data[kind].find(x=>x.id===item.id)?.enabled!==enabled)throw new Error('ON/OFF 변경을 확인하지 못했어요.');state=data;notice('모든 사용자에게 '+(enabled?'ON':'OFF')+' 상태를 반영했어요.');}catch(e){notice(e.message);}finally{busy=false;render();enable();}
}
async function changeCategory(kind,item,category){
 if(busy||!ready)return;busy=true;enable();
 try{const data=await request('PATCH',{kind,id:item.id,name:item.name,category});if(data[kind].find(x=>x.id===item.id)?.category!==category)throw new Error('소속을 변경하지 못했어요. 같은 소속의 중복 이름인지 확인해주세요.');state=data;notice('소속을 변경했어요. 배정에 반영됩니다.');}catch(e){notice(e.message);}finally{busy=false;render();enable();}
}
$('undoDelete').addEventListener('click',async()=>{if(!undo||busy)return;busy=true;enable();try{const data=await request('PATCH',{id:undo.id,kind:undo.kind,name:undo.name,restore:true});if(!data[undo.kind].some(x=>x.id===undo.id))throw new Error('복원하지 못했어요. 같은 소속의 중복 인원 또는 목록 한도를 확인해주세요.');state=data;undo=null;$('undoDelete').hidden=true;render();notice('삭제를 되돌렸어요.');}catch(e){notice(e.message);}finally{busy=false;enable();}});
for(const [kind,inputId] of [['areas','areaInput'],['people','personInput']]){
 $(kind+'Form').addEventListener('submit',async e=>{e.preventDefault();if(busy||!ready)return;const input=$(inputId),name=normalizeName(input.value);if(!name)return;const category=$(kind+'Category').dataset.value;if(!category){notice('소속을 선택해주세요.');return;}if(kind==='people'&&state[kind].some(x=>x.name===name&&x.category===category)){notice('이미 등록된 이름이에요. 동명이인은 구분해서 입력해주세요.');return;}busy=true;enable();notice('공유 명단에 저장 중이에요…');
 try{const data=await request('POST',{kind,name,category,id:crypto.randomUUID()});state=data;render();if(!data[kind].some(x=>x.name===name))throw new Error('저장을 확인하지 못했어요. 동기화 후 다시 확인해주세요.');input.value='';notice('모든 사용자의 공유 명단에 저장했어요.');
 }catch(err){notice(err.message);}finally{busy=false;enable();input.focus();}});
}
$('refresh').addEventListener('click',()=>sync());
if(!API_URL){$('connection').textContent='공유 저장소 설정 대기';notice('아직 공유 저장소가 연결되지 않았어요. 서버 설정을 완료하면 함께 사용할 수 있어요.');}else{sync();setInterval(()=>{if(!document.hidden&&!busy)sync(false);},10000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync();});}
render();enable();

let imageFiles=[],imageUrls=[],imagePreparing=false;
const shareStatus=text=>{$('shareStatus').textContent=text;};
function clearImagePreview(){imageUrls.forEach(url=>URL.revokeObjectURL(url));imageUrls=[];imageFiles=[];$('imagePreview').replaceChildren();}
$('prepareImage').addEventListener('click',async()=>{
 if(!ready||busy||imagePreparing)return;
 imagePreparing=true;clearImagePreview();$('shareImage').disabled=true;shareStatus('배정 이미지를 만드는 중이에요…');$('shareDialog').showModal();
 // Capture a fixed roster, even if a background refresh arrives during rendering.
 const snapshot=structuredClone(state);
 try{
  const files=await renderImages(snapshot);
  if(!$('shareDialog').open)return;
  imageFiles=files;
  for(const [i,file] of files.entries()){
   const url=URL.createObjectURL(file);imageUrls.push(url);const figure=document.createElement('figure'),img=document.createElement('img'),save=document.createElement('a');
   img.src=url;img.alt=`${snapshot.date} 청소 배정 ${i+1}/${files.length}쪽`;save.href=url;save.download=file.name;save.textContent=`이미지 ${i+1} 저장`;save.className='secondary image-save';figure.append(img,save);$('imagePreview').append(figure);
  }
  const supported=canShareFiles(navigator,files);$('shareImage').disabled=!supported;
  shareStatus(supported?'공유 버튼을 누른 뒤 기기 공유창에서 카카오톡과 단톡방을 직접 선택하세요. 카카오톡 표시 여부는 기기·앱에 따라 달라요.':'이 브라우저는 이미지 파일 공유를 지원하지 않아요. 이미지를 저장한 뒤 카카오톡 단톡방에서 사진으로 첨부하세요.');
 }catch(e){shareStatus(e.message||'이미지를 만들지 못했어요. 다시 시도해주세요.');}finally{imagePreparing=false;}
});
$('closeShare').addEventListener('click',()=>$('shareDialog').close());
$('shareDialog').addEventListener('close',()=>{clearImagePreview();$('shareImage').disabled=true;});
$('shareImage').addEventListener('click',async()=>{
 if(!canShareFiles(navigator,imageFiles))return;
 $('shareImage').disabled=true;
 try{await navigator.share({files:imageFiles});shareStatus('기기 공유창으로 이미지를 전달했어요. 실제 전송 여부는 선택한 카카오톡 채팅방에서 확인해주세요.');}
 catch(e){shareStatus(e.name==='AbortError'?'공유를 취소했어요. 다시 공유하거나 이미지를 저장할 수 있어요.':'공유창을 열지 못했어요. 이미지를 저장한 뒤 카카오톡에 사진으로 첨부해주세요.');}
 finally{$('shareImage').disabled=!canShareFiles(navigator,imageFiles);}
});
