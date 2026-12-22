import {request} from 'node:http';
import {deploymentWafMode} from './waf-policy.mjs';
export class WafControlError extends Error{constructor(status,message){super(message);this.status=status}}
export function wafControlCall(body,{socket=process.env.WAF_CONTROL_SOCKET||'/app/waf-control/control.sock'}={}){
 return new Promise((resolve,reject)=>{
  const data=body?JSON.stringify(body):null;
  const req=request({socketPath:socket,path:'/mode',method:data?'POST':'GET',headers:{Host:'waf-control',...(data?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}:{})},agent:false,signal:AbortSignal.timeout(data?80000:2000)},res=>{
   const parts=[];let size=0;res.on('data',chunk=>{size+=chunk.length;if(size>4096){res.destroy();reject(new WafControlError(503,'WAF 控制回應異常。'));return}parts.push(chunk)});
   res.on('error',()=>reject(new WafControlError(503,'WAF 控制服務暫時無法使用。')));
   res.on('end',()=>{
    let result;try{result=JSON.parse(Buffer.concat(parts).toString())}catch{return reject(new WafControlError(503,'WAF 控制回應異常。'))}
    if(!result||typeof result!=='object'||Array.isArray(result))return reject(new WafControlError(503,'WAF 控制回應異常。'));
    if(res.statusCode!==200){
     const message=res.statusCode===409?'WAF 模式已變更或正在切換，請重新整理後再試。':result.rolled_back===true?'切換驗證失敗，已恢復原模式。':result.manual_check_required===true?'切換及恢復驗證失敗，請立即由伺服器檢查 WAF。':'WAF 控制服務無法套用設定，請檢查伺服器。';
     return reject(new WafControlError(res.statusCode===409?409:503,message));
    }
    try{deploymentWafMode(result.mode);if(!Number.isSafeInteger(result.revision)||result.revision<0)throw Error();
     if(body&&(!result.verified||result.mode!==body.mode||result.revision!==body.expected_revision+1||typeof result.request_id!=='string'||!/^[a-f0-9]{32}$/.test(result.request_id)))throw Error();
     resolve({available:true,mode:result.mode,revision:result.revision,changed_at:typeof result.changed_at==='string'?result.changed_at:'',switching:result.switching===true,degraded:result.degraded===true,verified:result.verified===true,request_id:typeof result.request_id==='string'&&/^[a-f0-9]{32}$/.test(result.request_id)?result.request_id:''});
    }catch{reject(new WafControlError(503,'WAF 控制回應異常。'))}
   });
  });req.on('error',()=>reject(new WafControlError(503,'WAF 控制服務暫時無法使用，請確認已完整部署新版。')));req.end(data);
 });
}
export async function wafControlStatus(){try{return await wafControlCall()}catch{return {available:false,mode:'',revision:null,changed_at:'',switching:false,degraded:false}}}

export function wafBlocklistCall(body,{socket=process.env.WAF_CONTROL_SOCKET||'/app/waf-control/control.sock'}={}){
 return new Promise((resolve,reject)=>{
  const data=body?JSON.stringify(body):null;
  const req=request({socketPath:socket,path:'/blocklist',method:data?'POST':'GET',headers:{Host:'waf-control',...(data?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}:{})},agent:false,signal:AbortSignal.timeout(10000)},res=>{
   const parts=[];let size=0;res.on('data',chunk=>{size+=chunk.length;if(size>262144){res.destroy();reject(new WafControlError(503,'WAF 黑名單回應異常。'));return}parts.push(chunk)});
   res.on('error',()=>reject(new WafControlError(503,'WAF 控制服務暫時無法使用。')));
   res.on('end',()=>{
    let result;try{result=JSON.parse(Buffer.concat(parts).toString())}catch{return reject(new WafControlError(503,'WAF 黑名單回應異常。'))}
    if(res.statusCode!==200)return reject(new WafControlError(res.statusCode===400?400:503,result?.error||'WAF 黑名單設定失敗。'));
    resolve(result);
   });
  });
  req.on('error',()=>reject(new WafControlError(503,'WAF 控制服務暫時無法使用。')));
  req.end(data);
 });
}
export async function wafBlocklistStatus(){try{return await wafBlocklistCall()}catch{return {available:false,policy:null,manual:[],auto:[],active_count:0}}}
