import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('mobile viewport permits pinch zoom for financial tables and controls', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const viewport = html.match(/<meta name="viewport" content="([^"]+)">/);
  assert.ok(viewport);
  assert.doesNotMatch(viewport[1], /user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?:\D|$)/i);
});
