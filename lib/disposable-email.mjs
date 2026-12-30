import {createHash} from 'node:crypto';
import {readFileSync, statSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {domainToASCII} from 'node:url';
import {getDomain} from 'tldts';
import seed from './disposable-email-data/seed.json' with {type: 'json'};

export const MAX_BLOCKLIST_BYTES = 4 * 1024 * 1024;
const MIN_DOMAINS = 1000;
const SHA = /^[a-f0-9]{40}$/;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const cache = new Map();

export function disposableEmailDirectory() {
  return resolve(process.env.DISPOSABLE_EMAIL_DIR ||
    join(dirname(resolve(process.env.DATABASE_PATH || 'data/aslung.sqlite')), 'disposable-email'));
}

export function normalizeEmailDomain(value) {
  if (typeof value !== 'string' || /[\s\u0000-\u001f\u007f:/\\@?#%\[\]]/.test(value)) return '';
  const name = domainToASCII(value).toLowerCase().replace(/\.$/, '');
  const labels = name.split('.');
  if (name.length > 253 || labels.length < 2 || !labels.every(label => LABEL.test(label)) ||
      !/[a-z]/.test(labels.at(-1))) return '';
  return name;
}

function registrableDomain(value) {
  const domain = normalizeEmailDomain(value);
  return domain && getDomain(domain, {allowPrivateDomains: true, extractHostname: false}) ? domain : '';
}

function domainDigest(domains) {
  return createHash('sha256').update(domains.join('\n') + '\n').digest('hex');
}

export function makeBlocklistSnapshot(
  text,
  commit,
  checkedAt = new Date().toISOString(),
  {skipInvalid = false, onSkip} = {},
) {
  if (typeof commit !== 'string' || !SHA.test(commit) || typeof checkedAt !== 'string' ||
      !Number.isFinite(Date.parse(checkedAt)) || Buffer.byteLength(text) > MAX_BLOCKLIST_BYTES)
    throw new Error('Invalid blocklist metadata or size');
  const domains = new Set();
  let skippedCount = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const domain = registrableDomain(line);
    if (!domain) {
      if (!skipInvalid) throw new Error('Blocklist contains an invalid domain or public suffix');
      skippedCount += 1;
      if (skippedCount > 100) throw new Error('Blocklist contains too many invalid domains or public suffixes');
      onSkip?.(line);
      continue;
    }
    domains.add(domain);
  }
  if (domains.size < MIN_DOMAINS) throw new Error('Blocklist is empty or unexpectedly small');
  const sorted = [...domains].sort();
  return {commit, checkedAt, sha256: domainDigest(sorted), domains: sorted};
}

function validateSnapshot(value) {
  if (!value || typeof value.checkedAt !== 'string' || !Array.isArray(value.domains))
    throw new Error('Invalid blocklist snapshot');
  const expected = makeBlocklistSnapshot(value.domains.join('\n'), value.commit, value.checkedAt);
  if (value.sha256 !== expected.sha256 || value.domains.length !== expected.domains.length ||
      !value.domains.every((domain, i) => domain === expected.domains[i]))
    throw new Error('Blocklist snapshot failed integrity validation');
  return {...expected, lookup: new Set(expected.domains)};
}

export function validateAllowlist(value) {
  if (!Array.isArray(value) || value.length > 1000) throw new Error('Invalid disposable email allowlist');
  const seen = new Set();
  for (const entry of value) {
    if (!entry || !entry.domain || registrableDomain(entry.domain) !== entry.domain || seen.has(entry.domain) ||
        typeof entry.enabled !== 'boolean' || typeof entry.reason !== 'string' || !entry.reason.trim() || entry.reason.length > 300 ||
        !Number.isFinite(Date.parse(entry.updatedAt))) throw new Error('Invalid disposable email allowlist entry');
    seen.add(entry.domain);
  }
  return value;
}

export function readPolicyFile(path, validate) {
  let stamp;
  try {
    const stat = statSync(path, {bigint: true});
    stamp = [stat.dev, stat.ino, stat.mtimeNs, stat.size].join(':');
    const saved = cache.get(path);
    if (saved?.stamp === stamp) return saved;
    if (!stat.isFile() || stat.size > MAX_BLOCKLIST_BYTES) throw new Error('Invalid policy file size or type');
    const value = validate(JSON.parse(readFileSync(path, 'utf8')));
    const entry = {stamp, value};
    cache.set(path, entry);
    return entry;
  } catch (error) {
    if (error.code === 'ENOENT') {
      cache.delete(path);
      return {missing: true};
    }
    const entry = {stamp, invalid: true};
    if (stamp !== undefined) cache.set(path, entry);
    return entry;
  }
}

let bundled;
export function getDisposableEmailPolicy(directory = disposableEmailDirectory()) {
  const current = readPolicyFile(join(directory, 'snapshot.json'), validateSnapshot);
  const previous = current.value ? {} : readPolicyFile(join(directory, 'previous.json'), validateSnapshot);
  const allowlist = readPolicyFile(join(directory, 'allowlist.json'), validateAllowlist);
  if (!current.value && !previous.value && bundled === undefined) {
    try { bundled = validateSnapshot(seed); } catch { bundled = null; }
  }
  return {
    snapshot: current.value || previous.value || bundled,
    source: current.value ? 'active' : previous.value ? 'previous' : 'bundled',
    invalidSnapshot: !!current.invalid,
    invalidAllowlist: !!allowlist.invalid,
    allowlist: allowlist.value || [],
  };
}

export function checkDisposableEmail(email) {
  const at = email.indexOf('@');
  if (at < 1 || at !== email.lastIndexOf('@')) return {status: 'invalid'};
  const domain = normalizeEmailDomain(email.slice(at + 1));
  if (!domain) return {status: 'invalid'};
  const policy = getDisposableEmailPolicy();
  if (!policy.snapshot) return {status: 'unavailable'};
  const {commit, lookup} = policy.snapshot;
  if (policy.allowlist.some(entry => entry.enabled && entry.domain === domain)) return {status: 'allowed', commit};
  const labels = domain.split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    if (lookup.has(labels.slice(i).join('.'))) return {status: 'blocked', commit};
  }
  return {status: 'allowed', commit};
}
