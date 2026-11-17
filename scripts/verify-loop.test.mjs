import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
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

test('default evidence output leaves the evaluated working tree clean', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'finos-loop-clean-'));
  const previous = process.cwd();
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  try {
    git('init', '--quiet');
    writeFileSync(join(dir, '.gitignore'), '/.eval-cache/\n');
    git('add', '.gitignore');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@finos.test', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'fixture');
    process.chdir(dir);
    const loop = new VerificationLoop({ maxIterations: 1 });
    loop.readSpecification = async () => [{ title: 'Fixture', criteria: ['fixture criterion'] }];
    loop.evaluateCriterion = async () => ({ passed: true });
    await loop.run();
    assert.equal(git('status', '--porcelain', '--untracked-files=normal').trim(), '');
  } finally {
    process.chdir(previous);
    rmSync(dir, { recursive: true, force: true });
  }
});
