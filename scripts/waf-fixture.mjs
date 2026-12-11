// Disposable WAF integration backend only. No store, credentials or data volumes.
import {createServer} from 'node:http';
createServer(async(request,response)=>{
 let size=0;for await(const chunk of request)size+=chunk.length;
 response.setHeader('Content-Type','application/json');
 response.setHeader('Content-Security-Policy',"script-src 'nonce-fixture123456789012345678901234567890' 'strict-dynamic'");
 response.setHeader('Cache-Control','private, no-store');
 response.end(JSON.stringify({ok:true,size,host:request.headers.host,proto:request.headers['x-forwarded-proto'],ip:request.headers['x-forwarded-for'],cookie:request.headers.cookie,authorization:request.headers.authorization}));
}).listen(3000,'0.0.0.0');
