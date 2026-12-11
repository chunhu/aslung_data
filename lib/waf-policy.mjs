// Canonical modes used by both UI readers and deployment verification.
export function wafEngine(value){
 if(typeof value!=='string')return '';
 switch(value.toLowerCase()){
  case 'on':case 'enabled':return 'On';
  case 'detectiononly':return 'DetectionOnly';
  case 'off':case 'disabled':return 'Off';
  default:return '';
 }
}
export function deploymentWafMode(value){
 if(!['DetectionOnly','On'].includes(value))throw new Error('WAF_MODE must be DetectionOnly or On');
 return value;
}
// CRS 4.31.0 inbound evaluation rules use deny. A plain HTTP 403 or an
// individual XSS/SQLi match alone is NOT evidence that WAF blocked a request.
export function wafOutcome(event){
 if(event.type!=='waf.audit')return 'diagnostic';
 const mode=wafEngine(event.engine);
 if(mode==='DetectionOnly')return 'observed';
 if(mode==='On'&&event.status===403&&event.rule_ids?.some(id=>['949110','949111'].includes(id)))return 'blocked';
 return 'unconfirmed';
}
export function isWafProbeAudit(event,id,mode){
 return event.type==='waf.audit'&&event.request_id===id&&event.route==='/api/health'&&wafEngine(event.engine)===mode&&event.status===(mode==='On'?403:200)&&event.rule_ids?.some(rule=>/^941\d+$/.test(rule))&&(mode!=='On'||wafOutcome(event)==='blocked');
}
