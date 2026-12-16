// Only the isolated test backend: never probe production with attack fixtures.
export async function checkWafArticleAssets(origin,mode,{fetchImpl=fetch}={}){
 if(origin!=='http://waf:8080'||!['DetectionOnly','On'].includes(mode))throw new Error('Only isolated WAF modes and target are accepted');
 const path='/_next/static/chunks/app/articles/[id]/page-ace28aebf129db28.js';
 const encoded=path.replace('[id]','%5Bid%5D');
 const checks=[
  {path,method:'GET',blocked:false},
  {path:encoded,method:'GET',blocked:false},
  {path:encoded,method:'HEAD',blocked:false},
  {path:encoded+'?waf_probe=%24%28id%29',method:'GET',blocked:true},
  {path:encoded,method:'GET',cookie:'waf_probe=$(id)',blocked:true},
  {path:'/api/health?waf_probe=%24%28id%29',method:'GET',blocked:true},
 ];
 for(const check of checks){
  const response=await fetchImpl(origin+check.path,{method:check.method,headers:{Host:'api.lunglab.rcec.sinica.edu.tw',Accept:'*/*','User-Agent':'ASLUNG-WAF-Verification/1.0',...(check.cookie?{Cookie:check.cookie}:{})},signal:AbortSignal.timeout(15000)});
  const expected=check.blocked&&mode==='On'?403:200;
  await response.body?.cancel();
  if(response.status!==expected)throw new Error(`Article asset WAF check failed (${mode}, ${check.method}, ${check.blocked?'attack':'benign'}): expected ${expected}, got ${response.status}`);
 }
 return `PASS: article chunks load and query/cookie RCE protection remains active (${mode}).`;
}
