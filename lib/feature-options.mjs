export const FEATURES=[
 ['news','最新消息'],['articles','文章專區'],['files','檔案專區'],['docs','功能說明文件'],['messages','站內信'],
 ['realtime','即時線上狀態'],['data','資料查詢'],['wbgt','氣象署 WBGT 資料'],['hobo','LI-COR / HOBO'],['garmin','Garmin 手錶資料'],['connection','API 資料串接'],
 ['personal','我的設備與校正'],['devices','ASLUNG ID 管理'],['locations','設備追蹤'],['labs','地點庫 (Lab ID)'],['maintainers','維護人員名單'],['maintenance','維修保養'],['alerts','設備斷線通知'],
 ['calibration','校正管理'],['archives','封存資料管理'],
 ['members','會員管理'],['permissions','資料授權'],['feature-access','功能存取設定'],
 ['homepage','首頁設定'],['activity','使用紀錄'],['waf','WAF 偵測紀錄'],['disposable-email-records','拋棄式信箱紀錄']
].map(([id,label])=>({id,label}));
export const EDITABLE_ROLES=['basic','member','viewer','device_manager','calibration_manager'];
export function roleFeatureAllowed(role,id){
 if(role==='admin')return FEATURES.some(f=>f.id===id);
 if(['news','articles','files','docs','messages','wbgt'].includes(id))return ['basic','member','viewer','device_manager','calibration_manager'].includes(role);
 if(role==='basic')return false;
 if(!['member','viewer','device_manager','calibration_manager'].includes(role))return false;
 if(['realtime','data','alerts','connection','garmin'].includes(id))return true;
 if(id==='maintenance')return role!=='viewer';
 if(id==='personal')return role==='member';
 if(id==='devices')return role==='device_manager';
 if(id==='calibration')return role==='calibration_manager';
 return false;
}
export function roleFeatureCeiling(role,id){
 if(role==='admin')return FEATURES.some(f=>f.id===id);
 if(['news','articles','files','docs','messages','wbgt'].includes(id))return ['basic','member','viewer','device_manager','calibration_manager'].includes(role);
 if(role==='basic')return false;
 if(!['member','viewer','device_manager','calibration_manager'].includes(role))return false;
 if(['realtime','data','hobo','garmin','alerts','connection'].includes(id))return true;
 if(id==='maintenance')return role!=='viewer';
 if(id==='personal')return role==='member';
 if(id==='devices')return role==='device_manager';
 if(id==='calibration')return role==='calibration_manager';
 return false;
}
export function ceilingRolesForFeature(id){
 return EDITABLE_ROLES.filter(role=>roleFeatureCeiling(role,id));
}
export function isNonAdminGrantableFeature(id){
 return ceilingRolesForFeature(id).length>0;
}
