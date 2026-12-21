import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getDocsGuide, setDocVisibility} from '../lib/docs-catalog.mjs';

test('docs guide filters sections by per-doc visibility and reflects APP_ORIGIN', () => {
  const root = mkdtempSync(join(tmpdir(), 'docs-test-'));
  const d = new DatabaseSync(join(root, 'test.sqlite'));
  try {
    const guestDefault = getDocsGuide(d, 'guest', {APP_ORIGIN: 'https://data.lunglab.rcec.sinica.edu.tw'});
    assert.equal(guestDefault.siteOrigin, 'https://data.lunglab.rcec.sinica.edu.tw');
    assert.deepEqual(guestDefault.items.map((x) => x.id), ['overview']);
    assert.ok(guestDefault.items[0].zhBody.includes('https://data.lunglab.rcec.sinica.edu.tw'));

    const memberDefault = getDocsGuide(d, 'member', {});
    assert.ok(memberDefault.items.some((x) => x.id === 'garmin'));
    assert.ok(!memberDefault.items.some((x) => x.id === 'hobo'));
    assert.ok(!memberDefault.items.some((x) => x.id === 'admin-ops'));

    setDocVisibility(d, {doc_id: 'garmin', visibility: 'admin'});
    setDocVisibility(d, {doc_id: 'hobo', visibility: 'public'});
    const guestUpdated = getDocsGuide(d, 'guest', {});
    assert.deepEqual(guestUpdated.items.map((x) => x.id), ['overview', 'hobo']);
    const memberUpdated = getDocsGuide(d, 'member', {});
    assert.ok(!memberUpdated.items.some((x) => x.id === 'garmin'));
    const adminUpdated = getDocsGuide(d, 'admin', {});
    assert.equal(adminUpdated.items.length, 10);
  } finally {
    d.close();
    rmSync(root, {recursive: true, force: true});
  }
});
