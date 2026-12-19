import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MYSQL_CHANNEL_ALIASES, MYSQL_FIELD_MAPPINGS, exportTimestamp} from '../lib/aslung-fields.mjs';
import {csvChunks} from '../lib/csv-zip.mjs';

test('ASLUNG field mappings contain only known MySQL aliases and identify device and record IDs',()=>{
  assert.deepEqual(Object.fromEntries(MYSQL_FIELD_MAPPINGS.filter(row=>row.mysql.startsWith('ch')).map(row=>[row.mysql,row.output])),MYSQL_CHANNEL_ALIASES);
  assert.equal(MYSQL_CHANNEL_ALIASES.ch1,'PM1_G3');
  assert.equal(MYSQL_CHANNEL_ALIASES.ch2,'PM2.5_G3');
  assert.ok(!Object.hasOwn(MYSQL_CHANNEL_ALIASES,'ch15'));
  assert.deepEqual(MYSQL_FIELD_MAPPINGS.slice(0,3).map(row=>[row.mysql,row.output]),[['time','timestamp'],['id','id'],['uid','aslung_id']]);
});
test('member exports format timestamp in UTC with a 24-hour clock and retain the empty mapping header',async()=>{
  assert.equal(exportTimestamp('2026-12-19T08:09:10.000+08:00'),'2026/12/19 00:09:10');
  assert.equal(exportTimestamp('2026-12-19T23:59:59.000Z'),'2026/12/19 23:59:59');
  assert.equal(exportTimestamp(null),null);
  const chunks=[];
  for await(const chunk of csvChunks([],['mysql','output','downloaded_fields','format']))chunks.push(chunk);
  assert.deepEqual(chunks,['\uFEFFmysql,output,downloaded_fields,format\r\n']);
});
