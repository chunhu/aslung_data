import {once} from 'node:events';
import {readFileSync, writeFileSync} from 'node:fs';
import mysql from 'mysql2/promise';

const {escape,escapeId}=mysql;
const [mode, manifest] = process.argv.slice(2);
if (!['pilot', 'full'].includes(mode) || !manifest) throw Error('Invalid export mode');
const options = JSON.parse(readFileSync('/run/aslung-source.json','utf8'));
const expectedUuid = '3c2fe37c-0ea5-11e7-a7d7-02e77e8a0163';
const db = await mysql.createConnection({
  ...options, ssl:{ca:readFileSync('/run/aslung-source-ca.pem'), rejectUnauthorized:true, minVersion:'TLSv1.2'},
  compress:true, dateStrings:true, charset:'UTF8MB4_GENERAL_CI', supportBigNumbers:true, bigNumberStrings:true,
  connectTimeout:10000
});
const pageSize=20000;
const sampleFields="CAST(id AS CHAR),DATE_FORMAT(time,'%Y-%m-%d %H:%i:%s'),COALESCE(HEX(uid),'-'),COALESCE(HEX(ch1),'-'),COALESCE(HEX(ch2),'-'),COALESCE(HEX(ch3),'-')";
const write=async chunk=>{
  if(!process.stdout.write(chunk)) await once(process.stdout,'drain');
};
const query=async (sql,values=[]) => (await db.query({sql,values,rowsAsArray:true,timeout:60000}))[0];
try {
  const [[serverUuid,dbName]]=await query('SELECT @@server_uuid,DATABASE()');
  if(serverUuid!==expectedUuid||dbName!=='rcec_lung') throw Error('Unexpected source identity');
  const [[,cipher]]=await query("SHOW SESSION STATUS LIKE 'Ssl_cipher'");
  if(!cipher) throw Error('Unencrypted source connection');
  const variables=await query("SHOW VARIABLES WHERE Variable_name IN ('log_bin','binlog_format','binlog_row_image','gtid_mode','expire_logs_days')");
  console.error(JSON.stringify({stage:'source_binlog_settings',values:Object.fromEntries(variables)}));
  await query("SET SESSION time_zone='+00:00'");
  await query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  await query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
  const [[,ddl]]=await query('SHOW CREATE TABLE rawdata');
  const [[high]]=await query('SELECT CAST(MAX(id) AS CHAR) FROM rawdata');
  if(!high) throw Error('Source table is empty');
  console.error(JSON.stringify({stage:'export_started',mode,high,cipher}));
  await write("SET NAMES utf8mb4;\nSET SESSION time_zone='+00:00';\nSET SESSION sql_mode='NO_AUTO_VALUE_ON_ZERO';\n"+ddl+";\n");

  let cursor=null, count=0, minimum=null, maximum=null, firstId=null;
  let usedColumns;
  const started=Date.now();
  let lastProgress=started;
  while(mode==='full'||count<1000){
    const limit=mode==='pilot'?Math.min(pageSize,1000-count):pageSize;
    const where=cursor===null?'id<=?':'id<=? AND id>?';
    const [rows,columns]=await db.query({
      sql:`SELECT * FROM rawdata WHERE ${where} ORDER BY id LIMIT ${limit}`,
      values:cursor===null?[high]:[high,cursor], rowsAsArray:true, timeout:60000
    });
    if(!rows.length) break;
    const idIndex=columns.findIndex(column=>column.name==='id');
    const timeIndex=columns.findIndex(column=>column.name==='time');
    if(idIndex<0||timeIndex<0) throw Error('Source schema does not contain id/time');
    usedColumns??=columns.map(column=>escapeId(column.name)).join(',');
    for(let start=0;start<rows.length;start+=1000){
      const values=[];
      for(const row of rows.slice(start,start+1000)){
        const id=String(row[idIndex]), time=String(row[timeIndex]);
        firstId??=id;
        cursor=id;
        minimum=minimum===null||time<minimum?time:minimum;
        maximum=maximum===null||time>maximum?time:maximum;
        values.push('('+row.map(value=>escape(value)).join(',')+')');
      }
      await write(`INSERT INTO \`rawdata\` (${usedColumns}) VALUES ${values.join(',')};\n`);
    }
    count+=rows.length;
    if(Date.now()-lastProgress>30000){
      console.error(JSON.stringify({stage:'exporting',count,cursor,elapsed_seconds:Math.round((Date.now()-started)/1000)}));
      lastProgress=Date.now();
    }
    if(rows.length<limit) break;
  }
  if(!count||(mode==='full'&&cursor!==high)) throw Error('Export did not reach its snapshot boundary');
  const samples=await query(`SELECT ${sampleFields} FROM rawdata WHERE id IN (?,?) ORDER BY id`,[firstId,cursor]);
  await query('COMMIT');
  writeFileSync(manifest,JSON.stringify({mode,serverUuid,dbName,cipher,count,minimum,maximum,firstId,lastId:cursor,high,samples},null,2)+'\n',{mode:0o600});
  console.error(JSON.stringify({stage:'export_complete',count,minimum,maximum,lastId:cursor}));
} catch(error) {
  console.error('ASLUNG_EXPORT_FAILED='+(error.code||error.name));
  process.exitCode=1;
} finally {await db.end();}
