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

test('AI criteria dispatch to executable assertions, not source text matching', async () => {
  const loop = new VerificationLoop({ evidenceDir: mkdtempSync(join(tmpdir(), 'finos-loop-ai-')) });
  const seen = [];
  loop.runVitestAssertions = async assertions => {
    seen.push(assertions.map(a => `${a.file}::${a.leaf}`));
    return { passed: true, output: 'stubbed' };
  };
  loop.checkAiBehavior = () => {
    seen.push('ai-eval');
    return { passed: true, output: 'stubbed' };
  };

  for (const criterion of ['no mutation ids', 'source links', 'consent gating', 'zero financial data egress']) {
    const result = await loop.evaluateCriterion(criterion, 1);
    assert.equal(result.passed, true, `${criterion}: ${result.output}`);
  }
  assert.deepEqual(seen.find(entry => Array.isArray(entry) && entry[0].includes('resolver.test.ts')), [
    'src/lib/copilot/resolver.test.ts::catalog contains no mutation ids',
  ]);
  assert.ok(seen.includes('ai-eval'));
});

test('actual default specification is readable and evaluates without stale helpers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'finos-loop-default-'));
  try {
    const loop = new VerificationLoop({ evidenceDir: dir });
    const requirements = await loop.readSpecification();
    assert.deepEqual(requirements.map(requirement => requirement.title), ['Automated checks']);
    const criteria = requirements.flatMap(r => r.criteria);
    assert.ok(criteria.some(c => c.includes('Zero Financial Data Egress')));

    const calls = [];
    const stub = name => async () => {
      calls.push(name);
      return { passed: true, output: 'stubbed' };
    };
    loop.runVerify = stub('verify');
    loop.runTypecheck = stub('typecheck');
    loop.runLint = stub('lint');
    loop.runBuild = stub('build');
    loop.runTests = stub('tests');
    loop.runVitestAssertions = async assertions => {
      calls.push(`vitest:${assertions.length}`);
      return { passed: true, output: 'stubbed' };
    };
    loop.checkAiBehavior = () => {
      calls.push('ai-eval');
      return { passed: true, output: 'stubbed' };
    };

    for (const criterion of criteria) {
      const result = await loop.evaluateCriterion(criterion, 1);
      assert.equal(result.passed, true, `${criterion}: ${result.output}`);
    }
    assert.ok(calls.includes('ai-eval'), 'default spec must exercise the executable AI eval');
    assert.deepEqual(calls, ['vitest:3', 'ai-eval', 'vitest:1', 'vitest:1']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mutation-id helper runs the real catalog assertion', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'finos-loop-catalog-'));
  try {
    const loop = new VerificationLoop({ evidenceDir: dir });
    const result = await loop.checkNoMutationIds();
    assert.equal(result.passed, true, result.output);
    assert.match(result.output, /Executed 1 assertions/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
