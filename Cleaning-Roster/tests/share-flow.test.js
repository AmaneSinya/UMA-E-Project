import {fixtureResult} from './fixture-result.js';
import test from 'node:test';import assert from 'node:assert/strict';
import {initShareDialog} from '../share-dialog.js';
class Element{
 constructor(tag=''){this.tag=tag;this.children=[];this.listeners={};this.dataset={};this.value='';this.disabled=false;this.open=false;}
 addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);}
 async fire(type){await Promise.all((this.listeners[type]||[]).map(fn=>fn({})));}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 querySelectorAll(selector){const all=this.children.flatMap(c=>[c,...c.querySelectorAll(selector)]);return all.filter(c=>selector==='[data-share-page]'&&c.dataset.sharePage!==undefined);}
 showModal(){this.open=true;}
 close(){this.open=false;this.fire('close');}
 focus(){this.focused=true;}
 select(){this.selectionEnd=this.value.length;}
}
const flush=()=>new Promise(r=>setImmediate(r));
test('share dialog fallback, cancellation, repeated flows and stale render',async()=>{
 const els=Object.fromEntries(['shareDialog','shareStatus','shareImage','imagePreview','shareText','prepareImage','closeShare','copyRoster'].map(id=>[id,new Element()]));els.shareDialog.append(els.imagePreview);
 const nav={canShare:({files})=>files.length===1,share:data=>{calls.push(data);return Promise.resolve();},clipboard:{writeText:text=>{copied=text;return Promise.resolve();}}};let calls=[],copied='',pendingBlob=null;
 const ctx={measureText:t=>({width:t.length*24}),fillRect(){},fillText(){}};
 const doc={getElementById:id=>els[id],fonts:{ready:Promise.resolve()},createElement:tag=>tag==='canvas'?{getContext:()=>ctx,toBlob:cb=>pendingBlob?pendingBlob.push(cb):cb(new Blob(['image']))}:new Element(tag)};
 Object.defineProperty(globalThis,'navigator',{value:nav,configurable:true});globalThis.document=doc;
 const snapshot={date:'2026-11-19',areas:Array.from({length:100},(_,i)=>({id:'a'+i,name:'구역'+i,category:'4생'})),people:[]};
 initShareDialog({getSnapshot:()=>fixtureResult(snapshot),isReady:()=>true});await els.prepareImage.fire('click');
 let pages=els.shareDialog.querySelectorAll('[data-share-page]');assert.ok(pages.length>1);assert.equal(els.shareImage.disabled,true);assert.equal(pages[0].disabled,false);
 await pages[0].fire('click');await flush();assert.equal(calls.length,1);assert.equal(calls[0].files.length,1);
 nav.share=()=>Promise.reject({name:'NotAllowedError'});await pages[0].fire('click');await flush();assert.match(els.shareStatus.textContent,/Chrome/);assert.equal(pages[0].disabled,false);
 nav.share=()=>Promise.reject({name:'AbortError'});await pages[0].fire('click');await flush();assert.match(els.shareStatus.textContent,/받을 앱/);
 await els.copyRoster.fire('click');assert.match(copied,/구역99/);nav.clipboard.writeText=()=>Promise.reject(Error());await els.copyRoster.fire('click');assert.equal(els.shareText.selectionEnd,els.shareText.value.length);
 let finish;nav.share=()=>new Promise(r=>finish=r);const sharing=pages[0].fire('click');assert.equal(pages[0].disabled,true);await els.closeShare.fire('click');finish();await flush();await els.prepareImage.fire('click');assert.equal(els.shareDialog.querySelectorAll('[data-share-page]')[0].disabled,false);
 nav.canShare=()=>false;await els.closeShare.fire('click');await els.prepareImage.fire('click');assert.equal(els.shareImage.disabled,true);assert.match(els.shareStatus.textContent,/지원하지/);assert.ok(els.imagePreview.children[0].children[1].children[0].download.endsWith('.png'));
 // Delayed generation from an already closed dialog must not repopulate its preview.
 await els.closeShare.fire('click');pendingBlob=[];const building=els.prepareImage.fire('click');await flush();await els.closeShare.fire('click');const callbacks=pendingBlob;pendingBlob=null;callbacks.forEach(cb=>cb(new Blob(['image'])));await building;assert.equal(els.imagePreview.children.length,0);assert.equal(els.shareDialog.open,false);
});
