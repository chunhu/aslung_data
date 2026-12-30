import {randomUUID} from 'node:crypto';
import {mkdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {
  disposableEmailDirectory, getDisposableEmailPolicy, makeBlocklistSnapshot,
  MAX_BLOCKLIST_BYTES, normalizeEmailDomain, readPolicyFile, validateAllowlist,
} from '../lib/disposable-email.mjs';
import {recordDisposableEmailUpdate} from '../lib/disposable-email-records.mjs';

const REPO = 'disposable-email-domains/disposable-email-domains';
const REF = `https://api.github.com/repos/${REPO}/git/ref/heads/main`;
const STALE_MS = 72 * 60 * 60 * 1000;

function writeJson(directory, filename, value) {
  const data = JSON.stringify(value) + '\n';
  if (Buffer.byteLength(data) > MAX_BLOCKLIST_BYTES) throw new Error('Policy file exceeds the size limit');
  const target = join(directory, filename);
  const temporary = target + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, data, {flag: 'wx', mode: 0o600, flush: true});
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, {force: true});
  }
}

// A separate SQLite lock serializes scheduled and manual writes, including after a process crash.
async function withPolicyLock(directory, operation) {
  mkdirSync(directory, {recursive: true, mode: 0o700});
  const lock = new DatabaseSync(join(directory, 'update-lock.sqlite'));
  try {
    lock.exec('BEGIN IMMEDIATE');
    const result = await operation();
    lock.exec('COMMIT');
    return result;
  } finally {
    lock.close();
  }
}

class DownloadError extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

async function downloadText(url, maxBytes, fetcher) {
  try {
    const response = await fetcher(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: {'User-Agent': 'ASLUNG-disposable-email-update'},
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new DownloadError('github-http', 'GitHub response was unsuccessful');
    }
    if (Number(response.headers.get('Content-Length')) > maxBytes) {
      await response.body.cancel();
      throw new DownloadError('github-size', 'GitHub response exceeded the size limit');
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxBytes) throw new DownloadError('github-size', 'GitHub response exceeded the size limit');
      chunks.push(chunk);
    }
    try {
      return new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks));
    } catch {
      throw new DownloadError('github-encoding', 'GitHub response is not valid UTF-8');
    }
  } catch (error) {
    if (error instanceof DownloadError) throw error;
    throw new DownloadError('github-connection', 'GitHub connection failed: ' + error.message);
  }
}

function plainSnapshot({lookup, ...snapshot}) {
  return snapshot;
}

function statusOf(directory, now = Date.now()) {
  const policy = getDisposableEmailPolicy(directory);
  const snapshot = policy.snapshot;
  const {value: update} = readPolicyFile(join(directory, 'update-status.json'), value => value);
  return {
    source: policy.source,
    commit: snapshot?.commit || null,
    domains: snapshot?.domains.length || 0,
    checkedAt: snapshot?.checkedAt || null,
    stale: !snapshot || now - Date.parse(snapshot.checkedAt) > STALE_MS,
    invalidSnapshot: policy.invalidSnapshot,
    invalidAllowlist: policy.invalidAllowlist,
    allowlistEntries: policy.allowlist.filter(entry => entry.enabled).length,
    lastUpdate: update || null,
  };
}

export async function updateDisposableEmailBlocklist({directory = disposableEmailDirectory(), fetcher = fetch} = {}) {
  let stage = 'lock';
  let candidate = null;
  let unchanged = false;
  try {
    const status = await withPolicyLock(directory, async () => {
      const policy = getDisposableEmailPolicy(directory);
      const previous = policy.snapshot;
      const checkedAt = new Date().toISOString();

      try {
        stage = 'invalid-ref';
        const ref = JSON.parse(await downloadText(REF, 16 * 1024, fetcher));
        const commit = ref?.object?.sha;
        if (ref?.object?.type !== 'commit' || typeof commit !== 'string' || !/^[a-f0-9]{40}$/.test(commit))
          throw new Error('GitHub returned an invalid upstream commit');
        candidate = commit;

        let next;
        const skipped = [];
        unchanged = policy.source === 'active' && previous?.commit === commit;
        if (unchanged) {
          next = {...plainSnapshot(previous), checkedAt};
        } else {
          stage = 'invalid-list';
          const url = `https://raw.githubusercontent.com/${REPO}/${commit}/disposable_email_blocklist.conf`;
          next = makeBlocklistSnapshot(await downloadText(url, MAX_BLOCKLIST_BYTES, fetcher), commit, checkedAt, {
            skipInvalid: true,
            onSkip: line => skipped.push(line),
          });
          if (skipped.length > 0) {
            console.warn(`[Disposable email policy] Skipped ${skipped.length} invalid/public-suffix entries:`, skipped.slice(0, 20).join(', '));
          }
          if (previous) {
            const nextDomains = new Set(next.domains);
            const removed = previous.domains.filter(domain => !nextDomains.has(domain)).length;
            const added = next.domains.filter(domain => !previous.lookup.has(domain)).length;
            if (added + removed > previous.domains.length * 0.20) {
              stage = 'large-change';
              throw new Error('Blocklist changed by more than 20%; review it before publishing a new seed');
            }
          }
        }

        stage = 'storage';
        if (previous && previous.sha256 !== next.sha256)
          writeJson(directory, 'previous.json', plainSnapshot(previous));
        writeJson(directory, 'snapshot.json', next);
        writeJson(directory, 'update-status.json', {
          ok: true,
          attemptedAt: checkedAt,
          ...(skipped.length > 0 ? {
            skippedCount: skipped.length,
            skippedSample: skipped.slice(0, 20),
            warning: `Skipped ${skipped.length} invalid/public-suffix entries`,
          } : {}),
        });
        return statusOf(directory);
      } catch (error) {
        writeJson(directory, 'update-status.json', {ok: false, attemptedAt: checkedAt, message: error.message});
        throw error;
      }
    });
    recordDisposableEmailUpdate(directory, {
      createdAt: new Date().toISOString(), success: true, reason: unchanged ? 'unchanged' : 'published',
      commit: status.commit, candidate,
    });
    return status;
  } catch (error) {
    const reason = error instanceof DownloadError ? error.reason :
      stage === 'lock' ? (error.errcode === 5 ? 'busy' : 'storage') : stage;
    recordDisposableEmailUpdate(directory, {
      createdAt: new Date().toISOString(), success: false, reason,
      commit: getDisposableEmailPolicy(directory).snapshot?.commit, candidate,
    });
    throw error;
  }
}

async function setAllowlistEntry(directory, command, rawDomain, reason) {
  const domain = normalizeEmailDomain(rawDomain);
  if (!domain || typeof reason !== 'string' || !reason.trim() || reason.length > 300)
    throw new Error('Specify an exact domain and a reason of up to 300 characters');
  return withPolicyLock(directory, () => {
    const policy = getDisposableEmailPolicy(directory);
    if (policy.invalidAllowlist) throw new Error('Repair the invalid allowlist before editing it');
    const entry = {domain, enabled: command === 'allow', reason: reason.trim(), updatedAt: new Date().toISOString()};
    const entries = [...policy.allowlist.filter(item => item.domain !== domain), entry].sort((a, b) => a.domain.localeCompare(b.domain));
    writeJson(directory, 'allowlist.json', validateAllowlist(entries));
    return entry;
  });
}

async function main([command, domain, reason, ...extra]) {
  const directory = disposableEmailDirectory();
  let result;
  if (command === 'update' && !domain) result = await updateDisposableEmailBlocklist({directory});
  else if (command === 'status' && !domain) {
    result = statusOf(directory);
    if (result.stale || result.invalidSnapshot || result.invalidAllowlist || result.lastUpdate?.ok === false) process.exitCode = 1;
  } else if (['allow', 'remove'].includes(command) && !extra.length) {
    result = await setAllowlistEntry(directory, command, domain, reason);
  } else throw new Error('Usage: disposable-email.mjs update | status | allow DOMAIN REASON | remove DOMAIN REASON');
  console.log(JSON.stringify(result));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(process.argv.slice(2)); }
  catch (error) {
    console.error('[Disposable email policy]', error.message);
    if (process.argv[2] === 'update' && statusOf(disposableEmailDirectory()).stale)
      console.error('[Disposable email policy] No successful blocklist check within 72 hours');
    process.exitCode = 1;
  }
}
