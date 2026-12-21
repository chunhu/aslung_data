import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {readProcessingResult} from '../lib/processing-jobs.mjs';

test('readProcessingResult exits promptly on early break across multiple gzip files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'proc-read-'));
  try {
    const id1 = '00000000-0000-4000-8000-000000000001';
    const id2 = '00000000-0000-4000-8000-000000000002';
    const makeLines = (n) => Array.from({length: n}, (_, i) => JSON.stringify({i})).join('\n') + '\n';
    writeFileSync(join(root, `${id1}.jsonl.gz`), gzipSync(makeLines(868)));
    writeFileSync(join(root, `${id2}.jsonl.gz`), gzipSync(makeLines(500)));

    const rows = [];
    for (const id of [id1, id2]) {
      for await (const row of readProcessingResult({id}, root)) {
        rows.push(row);
        if (rows.length >= 1000) break;
      }
      if (rows.length >= 1000) break;
    }
    assert.equal(rows.length, 1000);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});
