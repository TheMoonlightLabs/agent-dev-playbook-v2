#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const IGNORED_DIRS = new Set(['.git', 'node_modules']);
const SUPPORTED_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.py', '.json']);
const CODE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.py']);
const JS_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts']);

export const SECRET_PATTERNS = [
  {
    name: 'OpenAI/Anthropic-style API key',
    regex: /(?<![A-Za-z0-9_-])sk-(?:proj-|ant-[a-z0-9]+-)?[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])/g,
  },
  {
    name: 'GitHub token',
    regex: /(?<![A-Za-z0-9_])gh[pousr]_[A-Za-z0-9]{16,}(?![A-Za-z0-9_])/g,
  },
  {
    name: 'AWS Access Key ID',
    regex: /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![A-Za-z0-9])/g,
  },
  {
    name: 'Private key block',
    regex: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g,
  },
];

const SENSITIVE_VAR_REGEX = /\b[A-Za-z0-9_$]*(?:secret|token|api_?key|signature|hmac)[A-Za-z0-9_$]*\b/i;
const EQUALITY_REGEX =
  /([A-Za-z0-9_$.[\]'`"]+|\btypeof\s+[A-Za-z0-9_$.[\]]+)\s*(===|!==|==|!=)\s*([A-Za-z0-9_$.[\]'`"]+)/g;
const SAFE_LITERAL_REGEX = /^(?:null|undefined|None|true|false|True|False|""|''|``|\d+(?:\.\d+)?)$/;

const PROTO_POLLUTION_PATTERNS = [
  /(?:\.__proto__|\[['"]__proto__['"]\])(?:\.[A-Za-z0-9_$]+|\[[^\]]+\])*\s*=(?!=)/,
  /(?:\.constructor\.prototype|\[['"]constructor['"]\]\s*\[['"]prototype['"]\])(?:\.[A-Za-z0-9_$]+|\[[^\]]+\])*\s*=(?!=)/,
  /Object\.defineProperty\s*\([^,]+,\s*['"]__proto__['"]/,
];

const UNBOUNDED_BODY_REGEX = /\b(?:request|req)\.(?:text|json)\s*\(\s*\)/;
const BODY_GUARD_REGEX =
  /(?:content-length|contentlength|max[_-]?bytes|max[_-]?size|max[_-]?len(?:gth)?|body[_-]?limit|bytelength|\.length\s*(?:>|>=|<|<=)|size\s*(?:>|>=)|limit\s*(?:>|>=)|max_body|max_bytes|max_size|max_len)/i;

function redactSecret(match) {
  if (match.startsWith('-----BEGIN')) {
    return '[REDACTED PRIVATE KEY HEADER]';
  }
  if (match.length <= 10) {
    return `${match.slice(0, 4)}...`;
  }
  return `${match.slice(0, 6)}...${match.slice(-4)}`;
}

function isCommentLine(trimmed, ext) {
  if (ext === '.py') {
    return trimmed.startsWith('#');
  }
  return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*');
}

function isTestFilePath(filePath) {
  const base = path.basename(filePath);
  const segments = filePath.split(path.sep);
  if (segments.includes('test') || segments.includes('tests')) {
    return true;
  }
  return /\.(?:test|spec)\.[A-Za-z0-9]+$/i.test(base) || /^test_/i.test(base) || /_test\.py$/i.test(base);
}

export function scanTextForSecrets(text, filePath = '<input>') {
  const findings = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const pattern of SECRET_PATTERNS) {
      pattern.regex.lastIndex = 0;
      let match;
      while ((match = pattern.regex.exec(line)) !== null) {
        findings.push({
          rule: 'hardcoded-secret',
          severity: 'critical',
          file: filePath,
          line: i + 1,
          message: `Hardcoded ${pattern.name} detected (${redactSecret(match[0])})`,
          recommendation: 'Remove the secret from source, rotate the credential, and load it from environment or secret storage.',
        });
      }
    }
  }
  return findings;
}

function scanTimingUnsafeComparisons(lines, filePath, ext) {
  const findings = [];
  if (!CODE_EXTENSIONS.has(ext)) {
    return findings;
  }
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || isCommentLine(trimmed, ext)) {
      continue;
    }
    if (/timingSafeEqual|compare_digest/i.test(line)) {
      continue;
    }
    EQUALITY_REGEX.lastIndex = 0;
    let match;
    while ((match = EQUALITY_REGEX.exec(line)) !== null) {
      const lhs = match[1].trim();
      const op = match[2];
      const rhs = match[3].trim();

      if (lhs.startsWith('typeof ') || rhs.startsWith('typeof ')) {
        continue;
      }
      if (lhs.endsWith('.length') || rhs.endsWith('.length')) {
        continue;
      }
      if (SAFE_LITERAL_REGEX.test(lhs) || SAFE_LITERAL_REGEX.test(rhs)) {
        continue;
      }
      if (SENSITIVE_VAR_REGEX.test(lhs) || SENSITIVE_VAR_REGEX.test(rhs)) {
        findings.push({
          rule: 'timing-unsafe-compare',
          severity: 'high',
          file: filePath,
          line: i + 1,
          message: `Timing-unsafe comparison (${op}) on sensitive value: ${trimmed.slice(0, 120)}`,
          recommendation:
            ext === '.py'
              ? 'Use hmac.compare_digest() for constant-time comparison.'
              : 'Use crypto.timingSafeEqual() on equal-length Buffers for constant-time comparison.',
        });
        break;
      }
    }
  }
  return findings;
}

function scanPrototypePollution(lines, filePath, ext) {
  const findings = [];
  if (!JS_EXTENSIONS.has(ext)) {
    return findings;
  }
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || isCommentLine(trimmed, ext)) {
      continue;
    }
    for (const pattern of PROTO_POLLUTION_PATTERNS) {
      if (pattern.test(line)) {
        findings.push({
          rule: 'prototype-pollution',
          severity: 'high',
          file: filePath,
          line: i + 1,
          message: `Unguarded prototype assignment hazard: ${trimmed.slice(0, 120)}`,
          recommendation: 'Reject __proto__, constructor, and prototype keys or use Object.create(null) / Map.',
        });
        break;
      }
    }
  }
  return findings;
}

function scanUnboundedBodyReads(lines, filePath, ext) {
  const findings = [];
  if (!JS_EXTENSIONS.has(ext)) {
    return findings;
  }
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || isCommentLine(trimmed, ext)) {
      continue;
    }
    if (!UNBOUNDED_BODY_REGEX.test(line)) {
      continue;
    }
    const start = Math.max(0, i - 15);
    const end = Math.min(lines.length - 1, i + 5);
    const windowText = lines.slice(start, end + 1).join('\n');
    if (!BODY_GUARD_REGEX.test(windowText)) {
      findings.push({
        rule: 'unbounded-body-read',
        severity: 'medium',
        file: filePath,
        line: i + 1,
        message: `Unbounded HTTP body read without nearby size/length guard: ${trimmed.slice(0, 120)}`,
        recommendation: 'Validate Content-Length and enforce a strict maxBytes cap before buffering request.text() or request.json().',
      });
    }
  }
  return findings;
}

function walkFiles(dirPath, collected = []) {
  if (!fs.existsSync(dirPath)) {
    return collected;
  }
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) {
      continue;
    }
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, collected);
    } else if (entry.isFile()) {
      collected.push(fullPath);
    }
  }
  return collected;
}

export function collectTargetFiles(dirPath) {
  const resolved = path.resolve(dirPath);
  return walkFiles(resolved).filter((file) => SUPPORTED_EXTENSIONS.has(path.extname(file).toLowerCase()));
}

function loadTestsForRoot(projectRoot, cache) {
  if (cache.has(projectRoot)) {
    return cache.get(projectRoot);
  }
  const testEntries = [];
  for (const dirName of ['test', 'tests']) {
    const testDir = path.join(projectRoot, dirName);
    if (!fs.existsSync(testDir) || !fs.statSync(testDir).isDirectory()) {
      continue;
    }
    for (const file of walkFiles(testDir)) {
      const ext = path.extname(file).toLowerCase();
      if (!CODE_EXTENSIONS.has(ext)) {
        continue;
      }
      let content = '';
      try {
        content = fs.readFileSync(file, 'utf8');
      } catch {
        content = '';
      }
      testEntries.push({
        path: file,
        baseName: path.basename(file).toLowerCase(),
        content,
      });
    }
  }
  cache.set(projectRoot, testEntries);
  return testEntries;
}

function findSourceContainerRoot(absFilePath) {
  const parsed = path.parse(absFilePath);
  const rel = absFilePath.slice(parsed.root.length);
  const parts = rel.split(path.sep);
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    if (parts[i] === 'src' || parts[i] === 'tools') {
      return path.join(parsed.root, ...parts.slice(0, i));
    }
  }
  return null;
}

function checkMissingTestCoverage(absFilePath, displayPath, testCache) {
  const ext = path.extname(absFilePath).toLowerCase();
  if (!CODE_EXTENSIONS.has(ext) || isTestFilePath(absFilePath)) {
    return null;
  }
  const projectRoot = findSourceContainerRoot(absFilePath);
  if (!projectRoot) {
    return null;
  }
  const testEntries = loadTestsForRoot(projectRoot, testCache);
  const baseName = path.basename(absFilePath);
  const stem = path.basename(absFilePath, ext).toLowerCase();
  const normalizedStem = stem.replace(/-/g, '_');

  const isCovered = testEntries.some((entry) => {
    const testBase = entry.baseName;
    if (
      testBase.startsWith(`${stem}.`) ||
      testBase.startsWith(`${stem}_`) ||
      testBase.startsWith(`test_${stem}.`) ||
      testBase.startsWith(`test_${normalizedStem}.`) ||
      testBase.includes(`.${stem}.`) ||
      testBase.startsWith(`${normalizedStem}_test.`)
    ) {
      return true;
    }
    if (entry.content.includes(baseName)) {
      return true;
    }
    const importStemPattern = new RegExp(`(?:^|['"\`/\\\\])${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:['"\`\\s.,;)]|$)`, 'i');
    return importStemPattern.test(entry.content);
  });

  if (isCovered) {
    return null;
  }
  return {
    rule: 'missing-test-coverage',
    severity: 'medium',
    file: displayPath,
    line: null,
    message: `No corresponding test file found in test/ or tests/ for ${displayPath}`,
    recommendation: 'Add a focused unit test in test/ or tests/ covering happy path and failure cases.',
  };
}

export function analyzeFiles(files, options = {}) {
  const rootDir = options.rootDir ? path.resolve(options.rootDir) : null;
  const findings = [];
  const testCache = new Map();
  let filesScanned = 0;

  for (const inputFile of files) {
    const absPath = path.resolve(inputFile);
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      continue;
    }
    const ext = path.extname(absPath).toLowerCase();
    if (!SUPPORTED_EXTENSIONS.has(ext)) {
      continue;
    }
    filesScanned += 1;
    const displayPath = rootDir ? path.relative(rootDir, absPath) || path.basename(absPath) : inputFile;
    const content = fs.readFileSync(absPath, 'utf8');
    const lines = content.split(/\r?\n/);

    findings.push(...scanTextForSecrets(content, displayPath));
    findings.push(...scanTimingUnsafeComparisons(lines, displayPath, ext));
    findings.push(...scanPrototypePollution(lines, displayPath, ext));
    findings.push(...scanUnboundedBodyReads(lines, displayPath, ext));

    const coverageFinding = checkMissingTestCoverage(absPath, displayPath, testCache);
    if (coverageFinding) {
      findings.push(coverageFinding);
    }
  }

  const summary = {
    critical: findings.filter((f) => f.severity === 'critical').length,
    high: findings.filter((f) => f.severity === 'high').length,
    medium: findings.filter((f) => f.severity === 'medium').length,
    total: findings.length,
  };

  return {
    filesScanned,
    findings,
    summary,
  };
}

export function formatMarkdownReport(report) {
  const lines = [
    '# Critic Gate Report',
    '',
    `- Files scanned: ${report.filesScanned}`,
    `- Findings: ${report.summary.total} (critical: ${report.summary.critical}, high: ${report.summary.high}, medium: ${report.summary.medium})`,
    '',
  ];
  if (report.findings.length === 0) {
    lines.push('PASS: No issues detected.');
    return lines.join('\n');
  }
  lines.push('| Severity | Rule | Location | Message |');
  lines.push('| --- | --- | --- | --- |');
  for (const f of report.findings) {
    const loc = f.line ? `${f.file}:${f.line}` : f.file;
    const msg = f.message.replace(/\|/g, '\\|');
    lines.push(`| ${f.severity} | ${f.rule} | ${loc} | ${msg} |`);
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  const opts = {
    dir: '.',
    files: null,
    format: 'md',
    strict: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--strict') {
      opts.strict = true;
    } else if (arg === '--dir') {
      if (i + 1 >= argv.length) throw new Error('--dir requires a path');
      opts.dir = argv[++i];
    } else if (arg === '--files') {
      if (i + 1 >= argv.length) throw new Error('--files requires a comma-separated list');
      const items = argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      opts.files = opts.files ? opts.files.concat(items) : items;
    } else if (arg === '--format') {
      if (i + 1 >= argv.length) throw new Error('--format requires json or md');
      opts.format = argv[++i];
      if (opts.format !== 'json' && opts.format !== 'md') {
        throw new Error(`Unsupported format: ${opts.format} (expected json or md)`);
      }
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

const USAGE = `Usage: critic-gate.mjs [--dir <path>] [--files <f1,f2>] [--format json|md] [--strict]`;

export function runCli(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    return {
      exitCode: 1,
      output: '',
      error: `${err.message}\n${USAGE}`,
      report: null,
    };
  }
  if (opts.help) {
    return { exitCode: 0, output: USAGE, error: '', report: null };
  }

  let files;
  let rootDir = null;
  if (opts.files && opts.files.length > 0) {
    files = opts.files;
  } else {
    rootDir = path.resolve(opts.dir);
    if (!fs.existsSync(rootDir)) {
      return {
        exitCode: 1,
        output: '',
        error: `Directory not found: ${opts.dir}`,
        report: null,
      };
    }
    files = collectTargetFiles(rootDir);
  }

  const report = analyzeFiles(files, { rootDir });
  const shouldFail =
    report.summary.critical > 0 || (opts.strict && report.summary.high > 0);
  const output =
    opts.format === 'json'
      ? JSON.stringify(report, null, 2)
      : formatMarkdownReport(report);

  return {
    exitCode: shouldFail ? 1 : 0,
    output,
    error: '',
    report,
  };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isMainModule()) {
  const result = runCli(process.argv.slice(2));
  if (result.output) {
    process.stdout.write(`${result.output}\n`);
  }
  if (result.error) {
    process.stderr.write(`${result.error}\n`);
  }
  process.exitCode = result.exitCode;
}
