import {DATA_MODES,DEFAULT_DATA_MODE} from "./data-modes.mjs";
import {dataModeAccess,FeatureAccessError} from "./feature-access.mjs";
import {canExportData} from "./permissions.mjs";
import {getConnection} from "./store.mjs";
import {AppError,fail} from "./server";

type DataMode = (typeof DATA_MODES)[number]["id"];
class DataModeAccessError extends AppError {
  constructor(public dataModes: DataMode[]) {
    super(403, "您尚未取得所選資料模式的權限。");
  }
}
export function requireDataMode(member:{email:string;role:string}, mode:string|null, download:boolean){
  const requested = mode === 'archived' ? DEFAULT_DATA_MODE : (mode ?? DEFAULT_DATA_MODE);
  const known = DATA_MODES.find(option=>option.id===requested);
  if(!known)throw new AppError(400,"資料模式僅支援 raw、both、personal 或 processed。");
  let modes:DataMode[];
  try{
    modes=dataModeAccess(getConnection(),member).modes;
  }catch(e){
    if(e instanceof FeatureAccessError)throw new AppError(e.status,e.message);
    throw e;
  }
  if(!modes.includes(known.id))throw new DataModeAccessError(modes);
  if(download&&!canExportData(member))throw new AppError(403,"此帳號沒有下載或批次匯出權限。");
  return known.id;
}
export function failDataRequest(error:unknown){
  if(error instanceof DataModeAccessError){
    return Response.json({error:error.message,dataModes:error.dataModes},{
      status:error.status,headers:{"Cache-Control":"no-store"}
    });
  }
  return fail(error);
}
