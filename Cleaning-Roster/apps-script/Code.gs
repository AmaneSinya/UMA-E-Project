/** Google Apps Script V8. 배포: 웹앱 / 실행 사용자: 나 / 액세스: 모든 사용자 */
const SPREADSHEET_ID = '1hBSJ7NvdBODcdCZVz6AJFxFTIqjVdupOTfnZd37P4KA';
const TAB_NAME = '공유명단';
function sheet_() {
  const file = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = file.getSheetByName(TAB_NAME);
  if (!sheet) { sheet=file.insertSheet(TAB_NAME); sheet.appendRow(['종류','ID','이름','추가시각']);sheet.setFrozenRows(1); }
  return sheet;
}
function setup() { sheet_(); }
function normalize_(name) { return String(name).normalize('NFC').trim().replace(/\s+/g,' '); }
function snapshot_() {
 const sheet=sheet_();const result={areas:[],people:[],date:Utilities.formatDate(new Date(),'Asia/Seoul','yyyy-MM-dd')};
 if(sheet.getLastRow()>1){sheet.getRange(2,1,sheet.getLastRow()-1,4).getValues().forEach(row=>{if((row[0]==='areas'||row[0]==='people')&&row[1]&&row[2])result[row[0]].push({id:String(row[1]),name:String(row[2])});});}
 return result;
}
function output_(value,callback) {
 const json=JSON.stringify(value).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
 if(callback&&/^cleaning_[a-zA-Z0-9_]+$/.test(callback)) return ContentService.createTextOutput(callback+'('+json+');').setMimeType(ContentService.MimeType.JAVASCRIPT);
 return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}
function doGet(e) {
 try {return output_(snapshot_(),e&&e.parameter.callback);}catch(err){return output_({error:'공유 명단을 불러올 수 없습니다. 시트 연결을 확인해주세요.'},e&&e.parameter.callback);}
}
function doPost(e) {
 const lock=LockService.getScriptLock();
 try {
  const text=e&&e.postData&&e.postData.contents;
  if(!text||text.length>1000)throw Error('잘못된 요청');
  const data=JSON.parse(text),name=normalize_(data.name||'');
  if(!['areas','people'].includes(data.kind)||!name||name.length>40||/[\u0000-\u001f\u007f]/.test(name))throw Error('이름은 1~40자로 입력해주세요.');
  lock.waitLock(20000);
  const state=snapshot_();
  if(state[data.kind].some(x=>x.name===name))return output_({ok:true,duplicate:true});
  if(state[data.kind].length>=200)throw Error('목록은 최대 200개까지 등록할 수 있습니다.');
  const id=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,data.kind+'\n'+name,Utilities.Charset.UTF_8).map(b=>('0'+((b+256)%256).toString(16)).slice(-2)).join('').slice(0,24);
  // Leading apostrophe prevents spreadsheet formula interpretation while getValues returns the original text.
  sheet_().appendRow([data.kind,id,"'"+name,new Date().toISOString()]);
  SpreadsheetApp.flush();return output_({ok:true,id:id});
 }catch(err){return output_({error:String(err.message||err)});}finally{if(lock.hasLock())lock.releaseLock();}
}
