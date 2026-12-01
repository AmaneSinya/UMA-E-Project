import {serverAssignment} from './roster-client.js?v=20261201-server1';
import {groupAssignments,sortDisplay,sortPassDisplay,inspectionResult,inspectionLabel} from './core.js?v=20261201-server1';

// Snapshot-only presentation. Does not write to the shared roster or change the seed.
export function imageSections(snapshot){
 const result=serverAssignment(snapshot);
 if(!result)throw new Error('서버 배정을 확인하지 못했어요. 동기화 후 다시 시도해주세요.');
 const sections=sortDisplay(groupAssignments(result.rows)).map(g=>({title:g.name,lines:[
  ...sortDisplay(g.people).map(p=>`${p.name} (${p.category})`),
  ...g.unfilled.map(x=>`미배정 · ${x.area.category||'미지정'}: ${x.reason}`)
 ]}));
 if(result.unassigned.length)sections.push({title:'통과 (자동)',lines:sortPassDisplay(result.unassigned).map(x=>`${x.person.name}${x.person.category?' ('+x.person.category+')':''} · ${x.reason}`)});
 if(!sections.length)sections.push({title:'배정 내역 없음',lines:['ON 상태인 구역과 인원을 확인해주세요.']});
 const inspection=inspectionResult(snapshot);
 if(inspection?.ranked.length)sections.push({title:'선로점검 우선순위',lines:[inspectionLabel(inspection),...inspection.ranked.map((p,i)=>`${i+1}위 · ${p.name}${p.category?' ('+p.category+')':''}`)]});
 return {date:snapshot.date,seed:result.seed.toString(16).toUpperCase(),sections};
}
export function wrapText(text,measure,maxWidth){
 const lines=[];let line='';
 for(const c of String(text)){if(c==='\n'){lines.push(line);line='';continue;}if(line&&measure(line+c)>maxWidth){lines.push(line);line=c;}else line+=c;}
 lines.push(line);return lines;
}
export function layoutPages(model,measure){
 const pages=[[]];let y=190;
 const add=(text,type)=>{const size=type==='heading'?30:24;for(const line of wrapText(text,t=>measure(t,size),760)){
  if(y+44>2250){pages.push([]);y=190;}
  pages.at(-1).push({text:line,type,y});y+=type==='heading'?46:38;
 }};
 for(const section of model.sections){if(y>190)y+=24;add(section.title,'heading');for(const line of section.lines)add(line,'body');}
 return pages;
}
export async function renderImages(snapshot){
 await document.fonts?.ready;
 const model=imageSections(snapshot),probe=document.createElement('canvas').getContext('2d');
 if(!probe)throw new Error('이 브라우저에서 이미지를 만들 수 없어요.');
 const font=size=>`${size}px "Noto Sans KR", sans-serif`;
 const pages=layoutPages(model,(t,size)=>{probe.font=font(size);return probe.measureText(t).width;});
 const files=[];
 for(let i=0;i<pages.length;i++){
  const lines=pages[i],canvas=document.createElement('canvas');canvas.width=880;canvas.height=Math.max(440,(lines.at(-1)?.y||190)+140);
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('이미지 생성 실패');
  ctx.fillStyle='#f7f8f3';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#213d33';ctx.font='bold '+font(36);ctx.fillText('오늘의 청소 당번',60,70);
  ctx.font=font(22);ctx.fillStyle='#657663';ctx.fillText(`${model.date} · 한국시간`,60,112);
  ctx.fillStyle='#dce5d7';ctx.fillRect(60,140,760,2);
  for(const line of lines){ctx.font=(line.type==='heading'?'bold ':'')+font(line.type==='heading'?30:24);ctx.fillStyle=line.type==='heading'?'#23654c':'#213d33';ctx.fillText(line.text,60,line.y);}
  ctx.font=font(18);ctx.fillStyle='#738176';ctx.fillText(`시드 ${model.seed} · ${i+1}/${pages.length} · 생성 시점의 배정`,60,canvas.height-45);
  const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('이미지 파일 생성 실패')),'image/png'));
  files.push(new File([blob],`청소당번_${model.date}_${i+1}.png`,{type:'image/png'}));
 }
 return files;
}
export function canShareFiles(nav,files){try{return !!(files.length&&nav.share&&nav.canShare&&nav.canShare({files}));}catch{return false;}}


export function rosterText(snapshot){
 const model=imageSections(snapshot);
 return [`오늘의 청소 당번 · ${model.date} (한국시간)`, ...model.sections.map(s=>`\n[${s.title}]\n${s.lines.join('\n')}`), `\n생성 시점의 배정 · 시드 ${model.seed}`].join('\n');
}
export function shareFailureMessage(error){
 if(error?.name==='AbortError')return '공유가 취소됐거나 받을 앱을 찾지 못했어요. 아래 이미지 저장 또는 배정표 복사로 전달할 수 있어요.';
 if(error?.name==='NotAllowedError')return '브라우저가 파일 공유를 허용하지 않았어요. Chrome에서 사이트를 직접 열어 다시 누르거나, 이미지 저장 또는 배정표 복사를 이용해주세요.';
 if(error?.name==='InvalidStateError')return '다른 공유창이 열려 있을 수 있어요. 먼저 닫고 다시 시도해주세요.';
 return '파일 공유를 완료하지 못했어요. 한 장씩 공유하거나 이미지를 저장해 카카오톡에서 사진으로 첨부해주세요. 배정표 복사도 사용할 수 있어요.';
}
