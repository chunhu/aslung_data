import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {pageCsp,staticCsp,documentationCsp} from '../lib/csp.mjs';
test('production scripts require a nonce, block inline handlers/eval, preserve rich styles',()=>{
 const nonce=randomBytes(32).toString('base64'),csp=pageCsp(nonce);
 assert.match(csp,new RegExp(`script-src 'self' 'nonce-${nonce.replace(/[+]/g,'\\+')}' 'strict-dynamic'`));
 assert.match(csp,/script-src-attr 'none'/);assert.doesNotMatch(csp,/unsafe-eval/);
 assert.doesNotMatch(csp.split(';').find(s=>s.trim().startsWith('script-src ')),/unsafe-inline/);
 assert.match(csp,/style-src 'self' 'unsafe-inline'/);assert.match(csp,/frame-ancestors 'none'/);
 assert.match(pageCsp(nonce,true),/unsafe-eval/);assert.match(pageCsp(nonce,true),/ws: wss:/);
 for(const bad of ['',"client-value",'abc\r\nInjected: yes',"'unsafe-inline'"])assert.throws(()=>pageCsp(bad));
});
test('non-page policies restrict execution and documentation remains frameable only by same origin',()=>{
 assert.match(staticCsp,/script-src 'none'/);assert.match(documentationCsp,/script-src 'self'/);
 assert.match(documentationCsp,/script-src-attr 'none'/);assert.match(documentationCsp,/frame-ancestors 'self'/);
});
