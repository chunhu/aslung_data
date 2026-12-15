import {GARMIN_ENDPOINTS,garminEndpoint} from './garmin-catalog.mjs';
export class GarminError extends Error{constructor(status,message,retryAfter=0){super(message);this.status=status;this.retryAfter=retryAfter}}
export const GARMIN_ORIGINS={global:'https://personal.connectapi.garmin.com',china:'https://personal.connectapi.garmin.cn'};
const cache=new Map(),pending=new Map();
export function garminDate(value){if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)throw new GarminError(400,'日期格式不正確。');return value}
export function garminRequestSpec(endpointId,values={}){
 const e=garminEndpoint(endpointId);if(!e||!values||typeof values!=='object'||Array.isArray(values))throw new GarminError(400,'資料類型或參數不正確。');
 let path=e.path;const query=new URLSearchParams(),normalized={};
 for(const key of Object.keys(values))if(!e.params.some(p=>p.name===key))throw new GarminError(400,'包含官方規格以外的查詢參數。');
 for(const p of e.params){let value=values[p.name];if(value===undefined||value===null||value===''){if(p.required)throw new GarminError(400,'缺少必要參數：'+p.name);continue}
  if(p.type==='array'){if(!Array.isArray(value)||value.length>30)throw new GarminError(400,'清單參數不正確。')}
  const vals=p.type==='array'?value:[value];const parsed=[];
  for(let v of vals){if(p.format==='date')v=garminDate(v);else if(p.type==='integer'){if(typeof v==='string'&&/^-?\d+$/.test(v))v=Number(v);if(!Number.isSafeInteger(v))throw new GarminError(400,'數值參數不正確。')}
   else if(p.type==='number'){v=Number(v);if(!Number.isFinite(v))throw new GarminError(400,'數值參數不正確。')}
   else if(p.type==='boolean'){if(![true,false,'true','false'].includes(v))throw new GarminError(400,'布林參數不正確。');v=v===true||v==='true'}
   else if(typeof v!=='string'||v.length>200||/[\x00-\x1f\x7f]/.test(v))throw new GarminError(400,'文字參數不正確。');
   if(['activityId'].includes(p.name)&&!/^\d{1,20}$/.test(String(v)))throw new GarminError(400,'活動編號不正確。');
   if(p.name==='limit'&&(!Number.isInteger(v)||v<1||v>100))throw new GarminError(400,'每頁筆數須為 1 至 100。');
   if(p.name==='start'&&(!Number.isInteger(v)||v<0||v>100000))throw new GarminError(400,'分頁超出可處理範圍。');
   parsed.push(v);if(p.in==='path')path=path.replace('{'+p.name+'}',encodeURIComponent(String(v)));else query.append(p.name,String(v));
  }normalized[p.name]=p.type==='array'?parsed:parsed[0];
 }
 return {endpoint:e,path:path+(query.size?'?'+query:''),params:normalized};
}
async function bounded(response,maximum){const parts=[];let size=0;if(!response.body)return Buffer.alloc(0);const reader=response.body.getReader();try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>maximum){await reader.cancel();throw new GarminError(502,'Garmin 回應超出大小限制。')}parts.push(value)}return Buffer.concat(parts)}finally{reader.releaseLock()}}
async function request(url,options,fetcher){let response;try{response=await fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(30000)})}catch{throw new GarminError(502,'Garmin 連線失敗或逾時。')}
 if(!response.ok){await response.body?.cancel();const status=response.status;if([401,403].includes(status))throw new GarminError(status,'Garmin 金鑰已失效、過期或未授權此資料。');if(status===429)throw new GarminError(429,'Garmin 請求過於頻繁，稍後重試。',Math.min(3600,Math.max(60,Number(response.headers.get('retry-after'))||300)));if([404,204].includes(status))throw new GarminError(404,'Garmin 此期間沒有可用資料。');throw new GarminError(502,'Garmin 服務暫時無法使用（HTTP '+status+'）。')};return response;
}
async function accessToken(source,key,fetcher){
 const cacheId=source.id+':'+source.revision,now=Date.now(),cached=cache.get(cacheId);if(cached&&cached.until>now+300000)return cached.token;
 if(pending.has(cacheId))return pending.get(cacheId);
 const task=(async()=>{const response=await request(GARMIN_ORIGINS[source.region]+'/personalapitoken-service/personal-api/personal-api-key/token',{method:'POST',headers:{Authorization:'ApiKey '+key,Accept:'*/*'}},fetcher);
  const token=(await bounded(response,16384)).toString('utf8').trim();if(!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))throw new GarminError(502,'Garmin access token 格式不正確。');
  let exp;try{exp=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()).exp}catch{}if(!Number.isFinite(exp)||exp*1000<=now)throw new GarminError(502,'Garmin access token 已過期。');
  if(cache.size>=200)cache.clear();cache.set(cacheId,{token,until:Math.min(exp*1000,now+86400000)});return token;
 })();pending.set(cacheId,task);try{return await task}catch(e){if([401,403].includes(e.status))e.credential=true;throw e}finally{pending.delete(cacheId)}
}
export async function fetchGarmin(source,key,endpointId,params,{fetcher=fetch}={}){
 if(!GARMIN_ORIGINS[source.region])throw new GarminError(400,'Garmin 區域不正確。');const spec=garminRequestSpec(endpointId,params);
 for(let attempt=0;attempt<2;attempt++){
  const token=await accessToken(source,key,fetcher);let response;
  try{response=await request(GARMIN_ORIGINS[source.region]+spec.path,{headers:{Authorization:'Bearer '+token,Accept:spec.endpoint.binary?'application/octet-stream':'application/json'}},fetcher)}catch(e){if(e.status===401&&attempt===0){cache.delete(source.id+':'+source.revision);continue}if(e.status===401)e.credential=true;throw e}
  const bytes=await bounded(response,spec.endpoint.binary?20*1024*1024:8*1024*1024);
  if(spec.endpoint.binary)return {binary:true,bytes};if(response.status===204||!bytes.length)return {data:null};
  try{return {data:JSON.parse(bytes.toString('utf8'))}}catch{throw new GarminError(502,'Garmin JSON 資料格式不正確。')}
 }
}
