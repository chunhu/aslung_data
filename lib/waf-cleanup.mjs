import {request} from 'node:http';
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {WafControlError} from './waf-control.mjs';
export const wafBackupID=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);
export function wafCleanupCall(body,{socket=process.env.WAF_CONTROL_SOCKET||'/app/waf-control/control.sock'}={}){
 return new Promise((resolve,reject)=>{
  const data=body?JSON.stringify(body):null;
  const req=request({socketPath:socket,path:'/cleanup',method:data?'POST':'GET',headers:{Host:'waf-control',...(data?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}:{})},agent:false,signal:AbortSignal.timeout(30000)},res=>{
   let size=0;const chunks=[];res.on('data',chunk=>{size+=chunk.length;if(size>16384){res.destroy();return}chunks.push(chunk)});
   res.on('error',()=>reject(new WafControlError(503,'WAF 清除服務回應異常。')));
   res.on('end',()=>{let result;try{result=JSON.parse(Buffer.concat(chunks).toString())}catch{return reject(new WafControlError(503,'WAF 清除服務回應異常。'))}
    if(res.statusCode!==200){const status=[400,409,507].includes(res.statusCode)?res.statusCode:503;
     return reject(new WafControlError(status,status===400?'請填寫正確的開始與結束日期。':status===409?'預覽已過期、被取代、資料已輪替或正在維護，請重新預覽。':status===507?'備份空間已達上限，請先下載備份並由伺服器管理員移出舊備份。':'WAF 備份或清除服務異常；請重新整理檢查，勿直接重複送出。'))}
    if(!result||typeof result!=='object'||Array.isArray(result))return reject(new WafControlError(503,'WAF 清除服務回應異常。'));
    if(!body){if(!Array.isArray(result.backups)||!Number.isSafeInteger(result.backup_bytes))return reject(new WafControlError(503,'備份清單異常。'));return resolve({backups:result.backups.filter(v=>wafBackupID(v.id)&&Number.isSafeInteger(v.bytes)&&v.bytes>=0).map(v=>({id:v.id,bytes:v.bytes,created_at:v.created_at})),backup_bytes:result.backup_bytes,backup_limit:result.backup_limit})}
    if(body.action==='preview'){
     if(!wafBackupID(result.token)||!Number.isSafeInteger(result.count)||result.count<0||result.from!==body.from||result.to!==body.to||(result.scope||'health')!==(body.scope||'health'))return reject(new WafControlError(503,'預覽回應異常。'));
     return resolve({scope:result.scope||'health',token:result.token,count:result.count,from:result.from,to:result.to,expires_at:result.expires_at});
    }
    if(!wafBackupID(result.backup_id)||!Number.isSafeInteger(result.removed)||result.removed<0||!Number.isSafeInteger(result.skipped)||result.skipped<0||typeof result.partial!=='boolean')return reject(new WafControlError(503,'清除回應異常，請檢查備份及重新預覽。'));
    resolve({ok:result.ok===true,partial:result.partial,removed:result.removed,skipped:result.skipped,backup_id:result.backup_id,backup_bytes:result.backup_bytes});
   });
  });req.on('error',()=>reject(new WafControlError(503,'WAF 清除服務未就緒或逾時，請確認完整部署新版並重新整理備份清單。')));req.end(data);
 });
}
export async function readWafCleanupBackup(id,{dir=process.env.WAF_EVENTS_DIR||'/app/waf-events'}={}){
 if(!wafBackupID(id))throw new WafControlError(400,'備份識別碼不正確。');
 let f;try{f=await open(join(dir,'cleanup-backup-'+id+'.json'),constants.O_RDONLY|constants.O_NOFOLLOW);const st=await f.stat();if(!st.isFile()||st.size>20*1024*1024)throw Error();return await f.readFile()}
 catch{throw new WafControlError(404,'找不到可下載的備份。')}finally{await f?.close()}
}
