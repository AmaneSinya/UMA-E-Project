import {fixtureResult} from './fixture-result.js';
import test from 'node:test';import assert from 'node:assert/strict';
import {rosterText,shareFailureMessage} from '../share-image.js';
test('text fallback preserves snapshot and supports Korean and unassigned',()=>{
 const s={date:'2026-11-19',areas:[{id:'a',name:'화장실',category:'4생'}],people:[{id:'p',name:'가람',category:'4생'},{id:'q',name:'나무',category:'7생'}]},before=JSON.stringify(s),text=rosterText(fixtureResult(s));
 for(const label of ['2026-11-19','화장실','가람','통과 (자동)','나무','시드'])assert.ok(text.includes(label));assert.equal(JSON.stringify(s),before);
});
test('error messages never assert a send or assume every abort is user cancellation',()=>{
 assert.match(shareFailureMessage({name:'AbortError'}),/받을 앱/);assert.match(shareFailureMessage({name:'NotAllowedError'}),/Chrome/);assert.match(shareFailureMessage({name:'InvalidStateError'}),/다른 공유창/);assert.match(shareFailureMessage({name:'TypeError'}),/한 장씩/);
});
