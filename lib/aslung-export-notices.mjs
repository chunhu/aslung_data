const RETRY_MS = 5 * 60 * 1000;
const SEND_LEASE_MS = 5 * 60 * 1000;

export function ensureAslungExportNotices(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS aslung_export_notices (
    job_id TEXT PRIMARY KEY REFERENCES aslung_export_jobs(id) ON DELETE CASCADE,
    state TEXT NOT NULL DEFAULT 'pending',
    next_attempt INTEGER NOT NULL,
    lease_until INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS aslung_export_notices_due ON aslung_export_notices(state,next_attempt);
  CREATE TRIGGER IF NOT EXISTS aslung_export_notice_on_completion
    AFTER UPDATE OF status ON aslung_export_jobs
    WHEN NEW.status='completed' AND OLD.status!='completed'
    BEGIN
      INSERT OR IGNORE INTO aslung_export_notices(job_id,next_attempt) VALUES(NEW.id,NEW.finished);
    END;`);
}

export async function deliverAslungExportNotice(db,{retentionMs,send,now=Date.now()}) {
  // SMTP may have accepted the message before an interruption. Do not blindly resend it.
  db.prepare("UPDATE aslung_export_notices SET state='unknown',lease_until=0 WHERE state='sending' AND lease_until<=?").run(now);
  const notice=db.prepare(`UPDATE aslung_export_notices SET state='sending',lease_until=?,attempts=attempts+1
    WHERE job_id=(SELECT n.job_id FROM aslung_export_notices n JOIN aslung_export_jobs j ON j.id=n.job_id
      WHERE n.state='pending' AND n.next_attempt<=? AND j.status='completed' AND j.finished>?
      ORDER BY n.next_attempt,n.job_id LIMIT 1) RETURNING job_id,attempts,lease_until`)
    .get(now+SEND_LEASE_MS,now,now-retentionMs);
  if(!notice)return false;

  const job=db.prepare(`SELECT j.id,j.owner,j.finished,j.spec,m.email,m.role,m.active,
    json_extract(j.spec,'$.mode') AS mode,json_extract(j.spec,'$.format') AS format
    FROM aslung_export_jobs j LEFT JOIN members m ON m.user_id=j.owner WHERE j.id=?`).get(notice.job_id);
  let state='cancelled';
  if(job?.active&&typeof job.email==='string'&&/^[^\s\u0000-\u001f\u007f@,;<>]+@[^\s\u0000-\u001f\u007f@,;<>]+\.[^\s\u0000-\u001f\u007f@,;<>]+$/.test(job.email)&&
      !job.email.toLowerCase().endsWith('@local.aslung')){
    try{
      state=(await send({...job,expiresAt:new Date(job.finished+retentionMs)}))===false?'cancelled':'sent';
    }catch(error){
      if(error.status===503||['EAUTH','ECONNECTION','EDNS','ETLS'].includes(error.code)||error.command==='CONN'||
          (Number(error.responseCode)>=400&&Number(error.responseCode)<500))state='pending';
      else if(Number(error.responseCode)>=500||error.code==='EENVELOPE')state='failed';
      else state='unknown';
      console.warn('[ASLUNG export email] Could not confirm delivery', {state});
    }
  }

  db.prepare(`UPDATE aslung_export_notices SET state=?,next_attempt=?,lease_until=0
    WHERE job_id=? AND state='sending' AND lease_until=?`)
    .run(state,now+Math.min(60*60*1000,RETRY_MS*2**Math.min(notice.attempts-1,4)),notice.job_id,notice.lease_until);
  return true;
}
