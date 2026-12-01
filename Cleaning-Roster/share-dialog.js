import {renderImages,canShareFiles,rosterText,shareFailureMessage} from './share-image.js?v=20261130-pair-local3';

export function initShareDialog({getSnapshot,isReady}){
 const $=id=>document.getElementById(id),dialog=$('shareDialog');
 let files=[],urls=[],generation=0,sharing=false;
 const status=text=>{$('shareStatus').textContent=text;};
 const release=()=>{urls.forEach(url=>URL.revokeObjectURL(url));urls=[];files=[];$('imagePreview').replaceChildren();};
 const buttons=()=>{
  $('shareImage').disabled=sharing||!canShareFiles(navigator,files);
  dialog.querySelectorAll('[data-share-page]').forEach(b=>{b.disabled=sharing||!canShareFiles(navigator,[files[Number(b.dataset.sharePage)]] .filter(Boolean));});
 };
 // Called directly by a trusted click, without rendering/fetching/await before share().
 async function share(selected){
  if(sharing||!selected.length)return;
  if(!canShareFiles(navigator,selected)){status('이 브라우저는 파일 공유를 지원하지 않아요. 이미지 저장 또는 배정표 복사를 이용해주세요.');return;}
  const current=generation;sharing=true;buttons();
  try{await navigator.share({files:[...selected]});if(current===generation)status('기기 공유창에 전달했어요. 실제 전송 여부는 선택한 채팅방에서 확인해주세요.');}
  catch(error){if(current===generation)status(shareFailureMessage(error));}
  finally{sharing=false;buttons();}
 }
 $('prepareImage').addEventListener('click',async()=>{
  if(!isReady())return;
  const current=++generation,snapshot=getSnapshot();release();buttons();
  $('shareText').value=rosterText(snapshot);status('배정 이미지를 만드는 중이에요. 텍스트 복사는 바로 사용할 수 있어요.');
  dialog.showModal();
  try{
   const rendered=await renderImages(snapshot);
   if(current!==generation||!dialog.open)return;
   files=rendered;
   for(const [i,file] of files.entries()){
    const url=URL.createObjectURL(file);urls.push(url);
    const figure=document.createElement('figure'),img=document.createElement('img'),actions=document.createElement('div'),save=document.createElement('a'),one=document.createElement('button');
    img.src=url;img.alt=`${snapshot.date} 청소 배정 ${i+1}/${files.length}쪽`;
    actions.className='image-actions';save.href=url;save.download=file.name;save.textContent=`이미지 ${i+1} 저장`;save.className='secondary image-save';
    one.type='button';one.className='secondary';one.textContent=`이미지 ${i+1}만 공유`;one.dataset.sharePage=String(i);one.addEventListener('click',()=>share([file]));
    actions.append(save,one);figure.append(img,actions);$('imagePreview').append(figure);
   }
   buttons();$('shareImage').textContent=files.length>1?`이미지 ${files.length}장 함께 공유`:'이미지 공유창 열기';
   status(canShareFiles(navigator,files)?'공유창에서 카카오톡을 선택하세요. 표시되지 않거나 전송이 안 되면 아래 저장·복사 방법을 이용해주세요.':files.some(f=>canShareFiles(navigator,[f]))?'여러 장을 함께 공유할 수 없어요. 아래에서 한 장씩 공유하거나 저장해주세요.':'이 브라우저는 이미지 파일 공유를 지원하지 않아요. 아래 이미지 저장 또는 배정표 복사를 이용해주세요.');
  }catch(error){if(current===generation)status((error.message||'이미지 생성 실패')+' 배정표 텍스트는 복사할 수 있어요.');}
 });
 $('closeShare').addEventListener('click',()=>dialog.close());
 dialog.addEventListener('close',()=>{generation++;release();buttons();});
 $('shareImage').addEventListener('click',()=>share(files));
 $('copyRoster').addEventListener('click',async()=>{
  const current=generation,text=$('shareText').value;
  try{if(!navigator.clipboard?.writeText)throw Error('clipboard unavailable');await navigator.clipboard.writeText(text);if(current===generation)status('배정표를 복사했어요. 카카오톡 대화방에 붙여넣고 직접 전송해주세요.');}
  catch{if(current!==generation)return;$('shareText').focus();$('shareText').select();status('자동 복사가 차단됐어요. 선택된 배정표를 길게 눌러 복사하거나 Ctrl+C를 누른 뒤 카카오톡에 붙여넣어주세요.');}
 });
}
