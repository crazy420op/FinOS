// Verification loop implementation based on claude.com guidance
// Implements: read -> change -> run -> observe -> fix -> recheck cycle

import { execSync, spawnSync } from 'child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import chalk from 'chalk';
import { parseVitestJsonOutput } from './ai-eval.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export class VerificationLoop {
  constructor(options = {}) {
    this.maxIterations = options.maxIterations || 5;
    this.specPath = options.specPath || 'docs/proposals/safe-ai-release-evidence.md';
    this.evidenceDir = options.evidenceDir || '.eval-cache/verification-loop';
    this.verbose = options.verbose || false;
  }

  log(message, level = 'info') {
    if (this.verbose || level === 'error' || level === 'success') {
      console.log(`[${level.toUpperCase()}] ${message}`);
    }
  }

  async readSpecification() {
    this.log('Reading specification from ' + this.specPath);
    try {
      const content = readFileSync(this.specPath, 'utf8');
      const requirements = this.parseRequirements(content);
      if (!requirements.length) throw new Error("Specification contains no requirements");
      this.log(`Loaded ${requirements.length} requirements`);
      return requirements;
    } catch (e) {
      this.log(`Failed to read spec: ${e.message}`, 'error');
      throw e;
    }
  }

  parseRequirements(content) {
    const requirements = [];
    const lines = content.split('\n');
    const automationStart = lines.findIndex(line => line.trimEnd() === '## Automated checks');
    if (automationStart >= 0) {
      const sectionEnd = lines.findIndex((line, index) => index > automationStart && /^#{1,2} /.test(line));
      const criteria = lines.slice(automationStart + 1, sectionEnd < 0 ? undefined : sectionEnd)
        .flatMap(line => {
          const check = /^- \[[ xX]\] (.+)$/.exec(line.trimEnd());
          return check ? [check[1]] : [];
        });
      return criteria.length ? [{ title: 'Automated checks', criteria, evidence: [] }] : [];
    }
    let currentReq = null;

    for (const line of lines) {
      if (line.startsWith('## ')) {
        // New section, might be a requirement
        if (currentReq && currentReq.criteria.length > 0) {
          requirements.push(currentReq);
        }
        if (line.includes('Evidence') || line.includes('Verification')) { currentReq = null; continue; }
        currentReq = {
          title: line.replace(/^## /, '').trim(),
          criteria: [],
          evidence: []
        };
      } else if (currentReq && /^\s*[-*+]\s+/.test(line) && !line.includes('Evidence so far:')) {
        // Requirement line
        const trimmed = line.replace(/^\s*[-*+]\s+/, '').replace(/^\[[ xX]\]\s*/, '').trim();
        if (trimmed && !trimmed.startsWith('[')) {
          currentReq.criteria.push(trimmed);
        }
      }
    }

    if (currentReq && currentReq.criteria.length > 0) {
      requirements.push(currentReq);
    }

    return requirements.filter(r => r.criteria.length > 0);
  }

  async checkRequirement(req, iteration) {
    this.log(`Checking requirement: ${req.title}`);
    const evidence = [];
    const failures = [];

    for (const criterion of req.criteria) {
      try {
        const result = await this.evaluateCriterion(criterion, iteration);
        evidence.push({
          criterion,
          result,
          timestamp: new Date().toISOString(),
        });
        if (!result.passed) {
          failures.push({
            criterion,
          result,
          suggestion: this.suggestFix(criterion, result)
          });
        }
      } catch (e) {
        failures.push({
          criterion,
          error: e.message,
          suggestion: 'Check implementation and dependencies'
        });
      }
    }

    const passed = failures.length === 0;
    const status = passed ? 'PASS' : 'FAIL';
    const summary = `${status}: ${req.title} - ${passed ? 'All criteria met' : `${failures.length} failures`}`;

    this.log(summary, passed ? 'success' : 'error');

    // Save evidence
    const evidencePath = join(this.evidenceDir, `req-${iteration}-${Date.now()}.json`);
    writeFileSync(evidencePath, JSON.stringify({
      requirement: req.title,
      iteration,
      timestamp: new Date().toISOString(),
      criteriaChecked: req.criteria.length,
      evidence,
      failures,
      passed,
    }, null, 2));

    return { passed, failures, evidencePath, summary };
  }

  async evaluateCriterion(criterion, iteration) {
    // Map criterion text to verification commands
    const commandMap = {
      'npm run verify': () => this.runVerify(),
      'typecheck': () => this.runTypecheck(),
      'lint': () => this.runLint(),
      'build': () => this.runBuild(),
      'tests pass': () => this.runTests(),
      'consent gating': () => this.checkConsentGating(),
      'zero financial data egress': () => this.checkAiBehavior(),
      'source links': () => this.checkSourceLinks(),
      'no mutation ids': () => this.checkNoMutationIds(),
    };

    // Find matching command
    for (const [key, fn] of Object.entries(commandMap)) {
      if (criterion.toLowerCase().includes(key.toLowerCase())) {
        return await fn();
      }
    }

    return { passed: false, unsupported: true, output: 'No automated check available' };
  }

  async runVerify() {
    try {
      execSync('npm run verify -- --require-db', { stdio: 'pipe' });
      return { passed: true, output: 'Verify passed' };
    } catch (e) {
      return { passed: false, output: e.stdout?.toString() || 'Verify failed' };
    }
  }

  runTypecheck() {
    try {
      execSync('npx tsc --noEmit', { stdio: 'pipe' });
      return { passed: true, output: 'Typecheck passed' };
    } catch (e) {
      return { passed: false, output: e.stdout?.toString() || 'Typecheck failed' };
    }
  }

  runLint() {
    try {
      execSync('npm run lint', { stdio: 'pipe' });
      return { passed: true, output: 'Lint passed' };
    } catch (e) {
      return { passed: false, output: e.stdout?.toString() || 'Lint failed' };
    }
  }

  runBuild() {
    try {
      execSync('npm run build', { stdio: 'pipe' });
      return { passed: true, output: 'Build passed' };
    } catch (e) {
      return { passed: false, output: e.stdout?.toString() || 'Build failed' };
    }
  }

  async runTests() {
    try {
      const vitest = execSync('npx vitest run --silent', { stdio: 'pipe', encoding: 'utf8' });
      const testCount = Number(vitest.match(/(\d+) passed/)?.[1] ?? 0);
      return { passed: testCount > 0, output: `Tests: ${vitest.trim()}` };
    } catch (e) {
      return { passed: false, output: e.stdout?.toString() || 'Tests failed' };
    }
  }

  // Execute named test leaves and match their reported status. Reading source
  // text cannot prove behavior and previously produced false mutation results.
  runVitestAssertions(assertions) {
    const files = [...new Set(assertions.map(a => a.file))];
    const vitest = resolve(repoRoot, 'node_modules/vitest/vitest.mjs');
    const result = spawnSync(process.execPath, [vitest, 'run', ...files, '--reporter=json', '--silent'], {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error) return { passed: false, output: result.error.message };
    if (result.status !== 0) {
      return { passed: false, output: result.stderr?.trim() || `Vitest exited ${result.status}` };
    }

    const actual = parseVitestJsonOutput(result.stdout);
    const missing = [];
    const failed = [];
    for (const expected of assertions) {
      const match = actual.find(a =>
        resolve(repoRoot, a.file) === resolve(repoRoot, expected.file) && a.title === expected.leaf
      );
      if (!match) {
        missing.push(`${expected.file}: ${expected.leaf}`);
      } else if (match.status !== 'passed') {
        failed.push(`${expected.leaf}: ${match.status}`);
      }
    }
    if (missing.length || failed.length) {
      return {
        passed: false,
        output: [
          missing.length ? `Assertions not executed: ${missing.join(', ')}` : '',
          failed.length ? `Assertions not passed: ${failed.join(', ')}` : '',
        ].filter(Boolean).join('; '),
      };
    }
    return { passed: true, output: `Executed ${assertions.length} assertions` };
  }

  // The shipped AI boundary is proven by its canonical executable manifest,
  // not by a removed token-economizer module or source text matching.
  checkAiBehavior() {
    const result = spawnSync(process.execPath, [resolve(repoRoot, 'scripts/ai-eval.mjs')], {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error) return { passed: false, output: result.error.message };
    const summary = result.stdout?.match(/Summary:\s*(\d+) passed,\s*(\d+) unverified\/partial,\s*(\d+) failed/);
    if (result.status !== 0 || !summary || Number(summary[3]) > 0) {
      return { passed: false, output: result.stderr?.trim() || result.stdout?.trim() || `AI eval exited ${result.status}` };
    }
    return { passed: true, output: `AI eval: ${summary[1]} passed, ${summary[2]} unverified, ${summary[3]} failed` };
  }

  async checkConsentGating() {
    return this.runVitestAssertions([
      { file: 'src/app/api/v1/ai/signals/route.test.ts', leaf: 'requires reports.view permission' },
      { file: 'src/app/api/v1/copilot/route.test.ts', leaf: 'returns 410 Gone for the deprecated endpoint' },
      {
        file: 'src/app/api/v1/settings/ai/route.test.ts',
        leaf: 'rejects provider without narration consent (validateConsentState)',
      },
    ]);
  }

  async checkSourceLinks() {
    return this.runVitestAssertions([
      {
        file: 'src/lib/server/ai/signals.test.ts',
        leaf: 'only carries navigation actions, fixed report paths and 1-4 facts',
      },
    ]);
  }

  async checkNoMutationIds() {
    return this.runVitestAssertions([
      { file: 'src/lib/copilot/resolver.test.ts', leaf: 'catalog contains no mutation ids' },
    ]);
  }

  suggestFix(criterion, result) {
    const suggestions = {
      'npm run verify': 'Run `npm run verify -- --require-db` locally and fix failing checks',
      'consent gating': 'Fix the failing consent route assertion reported by Vitest',
      'zero financial data egress': 'Run `node scripts/ai-eval.mjs` and repair the failing executable proof',
      'source links': 'Fix the signals fixed-report-path assertion in signals.test.ts',
      'no mutation ids': 'Fix the catalog mutation-id assertion in resolver.test.ts',
    };

    for (const [key, suggestion] of Object.entries(suggestions)) {
      if (criterion.toLowerCase().includes(key.toLowerCase())) {
        return suggestion;
      }
    }
    return 'Review implementation against AGENTS.md requirements';
  }

  async run() {
    this.log('Starting verification loop', 'info');
    const requirements = await this.readSpecification();
    mkdirSync(this.evidenceDir, { recursive: true });
    const results = [];

    for (let i = 0; i < this.maxIterations; i++) {
      this.log(`Iteration ${i + 1}/${this.maxIterations}`, 'info');
      let iterationPassed = true;
      const iterationResults = [];

      for (const req of requirements) {
        const result = await this.checkRequirement(req, i + 1);
        results.push(result);
        if (!result.passed) {
          iterationPassed = false;
        }
        iterationResults.push(result);
      }

      if (iterationPassed) {
        this.log('All requirements satisfied!', 'success');
        break;
      }

      // Apply automatic fixes where possible
      await this.applyFixes(iterationResults, i + 1);
    }

    this.generateFinalReport(results);
    return results;
  }

  async applyFixes(results, iteration) {
    this.log('Applying automatic fixes...', 'info');
    for (const result of results) {
      if (result.failures && result.failures.length > 0) {
        const fix = result.failures[0].suggestion;
        this.log(`Applying fix: ${fix}`, 'info');
        // Could implement automated fix scripts here
      }
    }
  }

  generateFinalReport(results) {
    const passed = results.filter(r => r.passed).length;
    const total = results.length;
    const evidenceCount = results.filter(r => r.evidencePath).length;

    const report = `=== Verification Loop Report ===\n` +
      `Requirements checked: ${total}\n` +
      `Passed: ${passed}\n` +
      `Evidence artifacts: ${evidenceCount}\n` +
      `Status: ${passed === total ? 'SUCCESS' : 'INCOMPLETE'}\n` +
      `Evidence saved to: ${this.evidenceDir}\n` +
      `Specification: ${this.specPath}\n` +
      `=== End Report ===`;

    console.log(chalk.bold(report));
    writeFileSync(join(this.evidenceDir, `final-report-${Date.now()}.txt`), report);
  }
}

// Usage example
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const loop = new VerificationLoop({ verbose: true });
  const results = await loop.run();
  if (results.some(result => !result.passed)) process.exitCode = 1;
}
