import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {
  checkDisposableEmail, getDisposableEmailPolicy, makeBlocklistSnapshot,
  normalizeEmailDomain, validateAllowlist,
} from '../lib/disposable-email.mjs';
import {
  initializeRegistrationSchema, registerMember, resendVerification, reviewRegistration, verifyRegistration,
} from '../lib/registration.mjs';
import {updateDisposableEmailBlocklist} from '../scripts/disposable-email.mjs';
import {listDisposableEmailRecords, recordDisposableEmailBlock} from '../lib/disposable-email-records.mjs';

const initial=() => getDisposableEmailPolicy().snapshot;
const commit = digit => digit.repeat(40);

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'aslung-disposable-email-'));
  const original = process.env.DISPOSABLE_EMAIL_DIR;
  process.env.DISPOSABLE_EMAIL_DIR = directory;
  t.after(() => {
    if (original === undefined) delete process.env.DISPOSABLE_EMAIL_DIR;
    else process.env.DISPOSABLE_EMAIL_DIR = original;
    rmSync(directory, {recursive: true, force: true});
  });
  return directory;
}

function github(ref, domains, {onFile} = {}) {
  return async url => {
    if (url === 'https://api.github.com/repos/disposable-email-domains/disposable-email-domains/git/ref/heads/main')
      return Response.json({object: {type: 'commit', sha: ref}});
    assert.equal(url, `https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/${ref}/disposable_email_blocklist.conf`);
    await onFile?.();
    return new Response(domains);
  };
}

test('normalizes exact domain labels and rejects malformed entries or public suffixes', t => {
  fixture(t);
  assert.equal(normalizeEmailDomain('BÜCHER.Example.'), 'xn--bcher-kva.example');
  assert.equal(normalizeEmailDomain('example.org/path'), '');
  assert.equal(normalizeEmailDomain('127.0.0.1'), '');
  assert.equal(normalizeEmailDomain('-example.org'), '');
  const bundled = initial().domains.join('\n');
  assert.throws(() => makeBlocklistSnapshot(bundled + '\nco.uk', commit('1')), /public suffix/);
  assert.throws(() => makeBlocklistSnapshot(bundled + '\ngithub.io', commit('1')), /public suffix/);
  assert.throws(() => makeBlocklistSnapshot(bundled + '\n<invalid>', commit('1')), /invalid domain/);
  assert.throws(() => makeBlocklistSnapshot('', commit('1')), /small/);
});

test('sync skips occasional invalid or public-suffix lines and records a warning', async t => {
  const directory = fixture(t);
  const base = initial();
  const text = base.domains.join('\n') + '\nnett.to\n<invalid>\nmail-skip-fixture.example';
  const status = await updateDisposableEmailBlocklist({directory, fetcher: github(commit('5'), text)});
  assert.equal(status.commit, commit('5'));
  assert.equal(status.lastUpdate.ok, true);
  assert.equal(status.lastUpdate.skippedCount, 2);
  assert.deepEqual(status.lastUpdate.skippedSample, ['nett.to', '<invalid>']);
  assert.match(status.lastUpdate.warning, /Skipped 2/);
  assert.equal(checkDisposableEmail('user@mail-skip-fixture.example').status, 'blocked');
  assert.equal(checkDisposableEmail('user@sub.nett.to').status, 'allowed');
});

test('scheduled refresh publishes valid snapshots atomically and preserves the last good version on failure', async t => {
  const directory = fixture(t);
  const base = initial();
  const text = base.domains.join('\n');
  const next = text + '\nmail-update-fixture.example';
  let releaseDownload;
  let startDownload;
  const downloading = new Promise(resolve => { startDownload = resolve; });
  const wait = new Promise(resolve => { releaseDownload = resolve; });
  const first = updateDisposableEmailBlocklist({directory, fetcher: github(commit('1'), next, {
    onFile: async () => { startDownload(); await wait; },
  })});
  await downloading;
  try {
    assert.equal(checkDisposableEmail('user@mail-update-fixture.example').status, 'allowed');
    await assert.rejects(updateDisposableEmailBlocklist({directory, fetcher: github(commit('2'), text)}), /locked/);
  } finally { releaseDownload(); }
  assert.equal((await first).commit, commit('1'));
  assert.equal(checkDisposableEmail('user@sub.mail-update-fixture.example').status, 'blocked');
  assert.equal(checkDisposableEmail('user@notmail-update-fixture.example').status, 'allowed');
  assert.equal(checkDisposableEmail('user@mail-update-fixture.example.other').status, 'allowed');
  await assert.rejects(updateDisposableEmailBlocklist({directory, fetcher: async () => { throw new Error('GitHub offline'); }}), /offline/);
  assert.equal(JSON.parse(readFileSync(join(directory, 'update-status.json'))).ok, false);
  await assert.rejects(updateDisposableEmailBlocklist({directory, fetcher: github(commit('2'), '')}), /small/);
  await assert.rejects(updateDisposableEmailBlocklist({directory, fetcher: github(commit('2'), base.domains.slice(0, 7500).join('\n'))}), /20%/);
  assert.equal(getDisposableEmailPolicy().snapshot.commit, commit('1'));
  const unchanged = await updateDisposableEmailBlocklist({directory, fetcher: github(commit('1'), null, {onFile: () => assert.fail('same commit should not download again')})});
  assert.equal(unchanged.lastUpdate.ok, true);
  const history=listDisposableEmailRecords('updates',0);
  assert.equal(history.active.commit,commit('1'));
  assert.deepEqual(history.rows.map(row=>row.reason),[
    'unchanged','large-change','invalid-list','github-connection','published','busy',
  ]);
  assert.equal(history.rows[1].candidate,commit('2'));
  assert.equal(history.rows[1].commit,commit('1'));
  writeFileSync(join(directory, 'snapshot.json'), '{"domains":[]}');
  assert.equal(getDisposableEmailPolicy().source, 'previous');
  assert.equal(getDisposableEmailPolicy().snapshot.commit, base.commit);
});

test('newly listed addresses cannot register, get a fresh token, verify or be approved', async t => {
  const directory = fixture(t);
  const d = new DatabaseSync(':memory:');
  t.after(() => d.close());
  d.exec(`CREATE TABLE members(email TEXT PRIMARY KEY,user_id TEXT,name TEXT,nickname TEXT UNIQUE,
    role TEXT,active INTEGER,password_hash TEXT);`);
  initializeRegistrationSchema(d);
  const input = {name:'Test', country:'TW', institution:'Lab', project_name:'Test', project_summary:'Study',
    password:'Test-fixture-password', confirm_password:'Test-fixture-password'};
  const prepareNever = {prepare: () => assert.fail('SMTP must not be initialized for blocked mail')};
  const register = (name, domain, sender) => registerMember(d, {...input, nickname: name, email: name+'@'+domain}, sender);
  const domain='mail-policy-fixture.example';
  const base=initial().domains.join('\n');
  const mails=[];
  const send = async mail => {mails.push(mail);};
  await register('verified', domain, send);
  verifyRegistration(d, mails[0].token);
  await register('waiting', domain, send);
  const tokenRows=d.prepare('SELECT * FROM email_verifications').all();

  await updateDisposableEmailBlocklist({directory, fetcher: github(commit('3'), base+'\n'+domain)});
  await assert.rejects(register('blocked','SUB.'+domain,prepareNever), e=>e.status===400 && /可長期收信/.test(e.message));
  assert.equal(d.prepare('SELECT count(*) n FROM members').get().n,2);
  await resendVerification(d,{email:'waiting@'+domain,password:input.password},prepareNever);
  assert.deepEqual(d.prepare('SELECT * FROM email_verifications').all(),tokenRows);
  assert.throws(()=>verifyRegistration(d,mails[1].token), e=>e.status===400 && /可長期收信/.test(e.message));
  assert.throws(()=>reviewRegistration(d,'verified@'+domain,'approve','admin@example.test'), e=>e.status===400 && /可長期收信/.test(e.message));
  assert.deepEqual(d.prepare('SELECT registration_status FROM member_profiles ORDER BY email').all().map(row=>row.registration_status),['pending_review','pending_email']);
  const blocked=listDisposableEmailRecords('blocked',0);
  assert.deepEqual(blocked.rows.map(row=>row.stage),['approve','verify','resend','register']);
  assert.ok(blocked.rows.every(row=>row.commit===commit('3')&&row.createdAt));
  assert.ok(!JSON.stringify(blocked).includes(domain));

  const allow = validateAllowlist([{domain, enabled:true, reason:'Known legitimate fixture', updatedAt:new Date().toISOString()}]);
  writeFileSync(join(directory, 'allowlist.json'), JSON.stringify(allow));
  assert.equal(checkDisposableEmail('user@sub.'+domain).status, 'blocked');
  verifyRegistration(d,mails[1].token);
  reviewRegistration(d,'verified@'+domain,'approve','admin@example.test');
  assert.equal(d.prepare("SELECT active FROM members WHERE nickname='verified'").get().active,1);
});

test('block records are private, sorted newest first and paginated with a stable cursor', t => {
  fixture(t);
  assert.deepEqual(listDisposableEmailRecords('blocked',0).rows,[]);
  for(let i=0;i<51;i++)recordDisposableEmailBlock('register',commit('4'));
  const first=listDisposableEmailRecords('blocked',0);
  assert.equal(first.rows.length,50);
  assert.equal(first.next,first.rows.at(-1).id);
  assert.ok(first.rows[0].id>first.rows.at(-1).id);
  recordDisposableEmailBlock('approve',commit('4'));
  const older=listDisposableEmailRecords('blocked',first.next);
  assert.equal(older.rows.length,1);
  assert.ok(older.rows[0].id<first.next);
  assert.equal(older.next,null);
});
