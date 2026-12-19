import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import ts from 'typescript';
import {deliverAslungExportNotice,ensureAslungExportNotices} from '../lib/aslung-export-notices.mjs';

const now=Date.parse('2026-12-20T04:10:00Z'), day=86_400_000, retentionMs=3*day;
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE members(user_id TEXT,email TEXT,role TEXT,active INTEGER);
    INSERT INTO members VALUES ('owner','owner@example.test','member',1);
    CREATE TABLE aslung_export_jobs(id TEXT PRIMARY KEY,owner TEXT,status TEXT,finished INTEGER,spec TEXT);
    INSERT INTO aslung_export_jobs VALUES ('older','owner','completed',1,'{}');`);
  ensureAslungExportNotices(db);
  const complete=(id,finished=now,spec={mode:'raw'})=>{
    db.prepare("INSERT INTO aslung_export_jobs VALUES (?,'owner','queued',NULL,?)").run(id,JSON.stringify(spec));
    db.prepare("UPDATE aslung_export_jobs SET status='completed',finished=? WHERE id=?").run(finished,id);
  };
  const state=id=>db.prepare('SELECT state FROM aslung_export_notices WHERE job_id=?').get(id)?.state;
  return {db,complete,state};
}

test('completion queues one email, keeps previously deployed jobs unchanged and expires after three days',async t=>{
  const {db,complete,state}=fixture(t);
  let sends=0;
  const send=async job=>{
    sends++;
    assert.equal(job.email,'owner@example.test');
    assert.equal(job.expiresAt.getTime(),now+day);
  };
  complete('within-retention',now-2*day);
  complete('expired',now-retentionMs);
  db.prepare("UPDATE aslung_export_jobs SET status='completed' WHERE id='within-retention'").run();
  await deliverAslungExportNotice(db,{now,retentionMs,send});
  await deliverAslungExportNotice(db,{now,retentionMs,send});
  assert.equal(sends,1);
  assert.equal(state('within-retention'),'sent');
  assert.equal(state('expired'),'pending');
  assert.equal(state('older'),undefined);
});

test('missed SMTP delivery is retried, but an ambiguous result is not resent',async t=>{
  const {db,complete,state}=fixture(t);
  complete('retry');
  await deliverAslungExportNotice(db,{now,retentionMs,send:async()=>{
    throw Object.assign(new Error('SMTP not configured'),{status:503});
  }});
  assert.equal(state('retry'),'pending');
  assert.equal(await deliverAslungExportNotice(db,{now,retentionMs,send:()=>assert.fail()}),false);
  await deliverAslungExportNotice(db,{now:now+5*60_000,retentionMs,send:async()=>{throw new Error('interrupted during SMTP DATA');}});
  assert.equal(state('retry'),'unknown');
  assert.equal(await deliverAslungExportNotice(db,{now:now+day,retentionMs,send:()=>assert.fail()}),false);
});

test('only one worker sends a completed notice and inactive accounts are skipped',async t=>{
  const {db,complete,state}=fixture(t);
  complete('one');
  let release;
  const waiting=new Promise(resolve=>{release=resolve;});
  const first=deliverAslungExportNotice(db,{now,retentionMs,send:()=>waiting});
  assert.equal(await deliverAslungExportNotice(db,{now,retentionMs,send:()=>assert.fail()}),false);
  release();await first;
  assert.equal(state('one'),'sent');
  complete('disabled');
  db.exec('UPDATE members SET active=0');
  await deliverAslungExportNotice(db,{now,retentionMs,send:()=>assert.fail()});
  assert.equal(state('disabled'),'cancelled');
});

test('a completed calibration query registers one notice for its owner',async t=>{
  const {db,complete,state}=fixture(t);
  const spec={format:'calibration',mode:'processed',targets:[{id:'AL-0514',snapshot:'processed:test'}]};
  complete('calibration',now,spec);
  let sends=0;
  const send=async job=>{
    sends++;
    assert.equal(job.format,'calibration');
    assert.equal(job.owner,'owner');
    assert.equal(job.email,'owner@example.test');
    assert.deepEqual(JSON.parse(job.spec),spec);
  };
  await deliverAslungExportNotice(db,{now,retentionMs,send});
  await deliverAslungExportNotice(db,{now,retentionMs,send});
  assert.equal(sends,1);
  assert.equal(state('calibration'),'sent');
});

test('completion mail contains the sign-in download link and deadline without attaching the ZIP',async t=>{
  const original=process.env.APP_ORIGIN;
  process.env.APP_ORIGIN='https://aslung.example.test';
  t.after(()=>{
    if(original===undefined)delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN=original;
  });
  const messages=[],module={exports:{}};
  const code=ts.transpileModule(readFileSync(new URL('../lib/registration-mail.ts',import.meta.url),'utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const deps={
    nodemailer:{default:{createTransport:()=>({sendMail:async message=>{messages.push(message);return {accepted:[message.to.address]};}})}},
    './store.mjs':{getConnection:()=>({prepare:()=>({get:()=>({smtp_host:'localhost',smtp_from:'site@example.test'})})})},
    './registration.mjs':{RegistrationError:Error},
  };
  new Function('require','module','exports',code)(path=>deps[path],module,module.exports);
  const id='83f700c9-ea7a-4ef5-a508-02db678a4b95';
  await module.exports.registrationMailer().exportReady('owner@example.test',id,new Date(now+retentionMs));
  assert.equal(messages[0].to.address,'owner@example.test');
  assert.equal(messages[0].messageId,`<aslung-export-${id}@aslung.local>`);
  assert.match(messages[0].text,new RegExp(`https://aslung\\.example\\.test/login\\?export=${id}`));
  assert.match(messages[0].text,/2026-12-23 12:10/);
  assert.equal(messages[0].attachments,undefined);
  await module.exports.registrationMailer().calibrationReady('owner@example.test',id);
  assert.equal(messages[1].to.address,'owner@example.test');
  assert.equal(messages[1].messageId,`<aslung-calibration-${id}@aslung.local>`);
  assert.match(messages[1].text,/資料查詢 → 背景工作/);
  assert.match(messages[1].text,/https:\/\/aslung\.example\.test\/login/);
  assert.equal(messages[1].attachments,undefined);
});
