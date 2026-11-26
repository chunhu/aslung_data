// Optional independent scheduled check: no source MySQL connection is opened.
import {getConnection} from '../lib/store.mjs';
import {runHoboNotifications} from '../lib/hobo-notifications.mjs';
const d=getConnection();
try{const result=await runHoboNotifications(d);console.log('[HOBO notifications]',JSON.stringify(result));}
catch{console.error('[HOBO notifications] check failed; inspect notification settings/logs.');process.exitCode=1;}
finally{d.close();}
