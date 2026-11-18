// Verification loop implementation based on claude.com guidance
// Implements: read -> change -> run -> observe -> fix -> recheck cycle

import { execSync } from 'child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join, resolve } from 'path';
import { fileURLToPath } from 'url';
import chalk from 'chalk';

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
      'token usage': () => this.checkTokenUsage(),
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

  async checkConsentGating() {
    // Check AI endpoints have proper consent checks
    const endpoints = [
      'src/app/api/v1/ai/signals/route.ts',
      'src/app/api/v1/copilot/route.ts',
      'src/app/api/v1/settings/ai/route.ts',
    ];

    for (const endpoint of endpoints) {
      const content = readFileSync(endpoint, 'utf8');
      if (!content.includes('getAiConsent') || !content.includes('consent.narrationEnabled')) {
        return { passed: false, output: `Endpoint ${endpoint} missing consent checks` };
      }
    }
    return { passed: true, output: 'Consent gating verified' };
  }

  async checkTokenUsage() {
    // Check TokenEconomizer integration
    const tokensFile = 'src/lib/server/tokeneconomizer.ts';
    const content = readFileSync(tokensFile, 'utf8');
    if (!content.includes('consumeTokens') || !content.includes('checkCapabilityLimit')) {
      return { passed: false, output: 'TokenEconomizer not integrated' };
    }
    return { passed: true, output: 'Token usage controls present' };
  }

  async checkSourceLinks() {
    // Check signals have source paths
    const signalsFile = 'src/lib/ai/signals.ts';
    const content = readFileSync(signalsFile, 'utf8');
    if (!content.includes('source: { label:') || !content.includes('path: ')) {
      return { passed: false, output: 'Source links missing in signals' };
    }
    return { passed: true, output: 'Source links verified' };
  }

  async checkNoMutationIds() {
    const catalogFile = 'src/lib/copilot/catalog.ts';
    const content = readFileSync(catalogFile, 'utf8');
    if (content.includes('mutation') || content.includes('delete') || content.includes('post')) {
      return { passed: false, output: 'Mutation actions found in catalog' };
    }
    return { passed: true, output: 'No mutation IDs in catalog' };
  }

  suggestFix(criterion, result) {
    const suggestions = {
      'npm run verify': 'Run `npm run verify -- --require-db` locally and fix failing checks',
      'consent gating': 'Add `getAiConsent` call and permission checks to the endpoint',
      'token usage': 'Integrate TokenEconomizer consumeTokens() before API calls',
      'source links': 'Add source object with label and path to each signal',
      'no mutation ids': 'Remove any mutation-related actions from catalog.ts',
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
