import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VerificationLoop } from './verify-loop.mjs';

test('checks all criteria, fails unsupported criteria and rejects empty specs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'finos-loop-'));
  try {
    const loop = new VerificationLoop({ evidenceDir: dir, specPath: join(dir, 'spec.md') });
    assert.equal(loop.parseRequirements('## Requirement\n- one\n* two\n  + three\n- [ ] four')[0].criteria.length, 4);
    const seen = [];
    loop.evaluateCriterion = async c => { seen.push(c); return { passed: c !== 'four' }; };
    const result = await loop.checkRequirement({ title: 'all', criteria: ['one', 'two', 'three', 'four'] }, 1);
    assert.equal(seen.length, 4);
    assert.equal(result.passed, false);
    assert.equal((await new VerificationLoop().evaluateCriterion('manual review', 1)).unsupported, true);
    writeFileSync(loop.specPath, '# Empty');
    await assert.rejects(loop.run(), /no requirements/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
