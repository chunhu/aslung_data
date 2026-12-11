import {randomBytes} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
import {pageCsp} from './lib/csp.mjs';

export function proxy(request:NextRequest){
 const nonce=randomBytes(32).toString('base64');
 const csp=pageCsp(nonce,process.env.NODE_ENV==='development');
 const requestHeaders=new Headers(request.headers);
 requestHeaders.set('x-nonce',nonce);
 requestHeaders.set('Content-Security-Policy',csp);
 const response=NextResponse.next({request:{headers:requestHeaders}});
 response.headers.set('Content-Security-Policy',csp);
 // A nonce-bearing HTML/RSC response must never be replayed from a shared cache.
 response.headers.set('Cache-Control','private, no-store');
 return response;
}

export const config={matcher:['/((?!api(?:/|$)|docs(?:/|$)|_next(?:/|$)|favicon\\.svg$|.*\\.(?:svg|png|jpg|jpeg|webp|ico|css|js)$).*)']};
