// Only synthetic bilingual post requests against the isolated WAF fixture.
export async function checkWafPosts(origin,{fetchImpl=fetch}={}){
 if(origin!=='http://waf:8080')throw new Error('Only the isolated WAF fixture is accepted');
 const document=text=>JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text}]},{type:'paragraph',content:[{type:'text',text:'Download / request access',marks:[{type:'link',attrs:{href:'/file-catalog?lang=en'}}]}]}]});
 for(const kind of ['news','article'])for(const status of ['draft','published','archived']){
  const body=JSON.stringify({kind,status,title:'WBGT 濕球黑球溫度計算 Python 程式已上架',summary:'提供研究使用者申請下載。',body:'環境觀測資料與熱暴露研究。',body_json:document('環境觀測資料與熱暴露研究。'),title_en:'WBGT Calculation Python Code Now Available',summary_en:'Request access to the Python code for environmental heat exposure research.',body_en:'Please verify your email and describe the intended use before requesting download access.',body_json_en:document('Please verify your email and describe the intended use before requesting download access.'),display_author:'平台編輯團隊',display_author_en:'Editorial team',visibility:'public',pinned:false});
  const response=await fetchImpl(origin+'/api/posts',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json',Host:'api.lunglab.rcec.sinica.edu.tw','User-Agent':'ASLUNG-WAF-Verification/1.0'},body,signal:AbortSignal.timeout(15000)});
  if(response.status!==200)throw new Error(`WAF rejected synthetic bilingual ${kind} ${status}: HTTP ${response.status}`);
  const result=await response.json();if(result.ok!==true||result.size!==Buffer.byteLength(body))throw new Error('WAF did not forward the complete synthetic JSON request');
 }
 return 'PASS: bilingual news/article JSON draft, publish and archive requests pass the isolated WAF.';
}
