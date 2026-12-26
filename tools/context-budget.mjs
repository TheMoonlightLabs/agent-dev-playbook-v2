#!/usr/bin/env node
/**
 * context-budget.mjs — Zero-dependency repo & workspace context hygiene analyzer.
 * Measures instruction/memory file token budgets (AGENTS.md, CLAUDE.md, MEMORY.md, CHECKLIST.json)
 * and builds a compact Repo Map for cold subagent handoffs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const IGNORED_DIRS = new Set([".git", "node_modules", ".next", "dist", "build", "__pycache__", ".venv"]);
const MEMORY_FILES = new Set(["AGENTS.md", "CLAUDE.md", "MEMORY.md", "CHECKLIST.json", "README.md"]);
const CODE_EXTS = new Set([".js", ".mjs", ".cjs", ".ts", ".tsx", ".py", ".go", ".rs"]);

export function estimateTokens(text) {
  return Math.ceil(String(text || "").length / 4);
}

function extractSymbols(content, ext) {
  const symbols = [];
  const patterns = ext === ".py"
    ? [/^(?:async\s+)?def\s+([A-Za-z_]\w*)/gm, /^class\s+([A-Za-z_]\w*)/gm]
    : [
        /^export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm,
        /^export\s+(?:const|let|class)\s+([A-Za-z_$][\w$]*)/gm,
        /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm,
      ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(content)) !== null) {
      if (!symbols.includes(m[1])) symbols.push(m[1]);
      if (symbols.length >= 12) return symbols;
    }
  }
  return symbols;
}

function walk(dir, rootDir, acc) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, rootDir, acc);
    } else if (entry.isFile()) {
      acc.push({ full, rel: path.relative(rootDir, full) });
    }
  }
}

export function analyzeBudget(rootDir, { maxContextTokens = 4000 } = {}) {
  const resolved = path.resolve(rootDir);
  const files = [];
  walk(resolved, resolved, files);

  const memoryFiles = [];
  const sourceFiles = [];
  const repoMap = [];
  const warnings = [];

  for (const f of files) {
    let stat;
    try {
      stat = fs.statSync(f.full);
    } catch {
      continue;
    }
    if (stat.size > 512 * 1024) {
      warnings.push({ file: f.rel, issue: `Large file (${stat.size} bytes) — exclude from direct LLM reads` });
      continue;
    }
    const base = path.basename(f.rel);
    const ext = path.extname(f.rel).toLowerCase();
    const isMem = MEMORY_FILES.has(base);
    const isCode = CODE_EXTS.has(ext);
    if (!isMem && !isCode) continue;

    let content = "";
    try {
      content = fs.readFileSync(f.full, "utf8");
    } catch {
      continue;
    }
    const lines = content.split(/\r?\n/).length;
    const tokens = estimateTokens(content);
    const rec = { file: f.rel, bytes: stat.size, lines, tokens };

    if (isMem) {
      const bloated = tokens > maxContextTokens;
      memoryFiles.push({ ...rec, bloated });
      if (bloated) {
        warnings.push({
          file: f.rel,
          issue: `Instruction/memory file is ~${tokens} tokens (limit: ${maxContextTokens}). Move static rules to hooks or split into on-demand skills.`,
        });
      }
    }
    if (isCode) {
      sourceFiles.push(rec);
      const symbols = extractSymbols(content, ext);
      repoMap.push({ file: f.rel, lines, tokens, symbols });
    }
  }

  sourceFiles.sort((a, b) => b.tokens - a.tokens);
  const totalMemoryTokens = memoryFiles.reduce((s, x) => s + x.tokens, 0);
  const totalSourceTokens = sourceFiles.reduce((s, x) => s + x.tokens, 0);

  return {
    root: resolved,
    maxContextTokens,
    summary: {
      memory_files: memoryFiles.length,
      memory_tokens: totalMemoryTokens,
      source_files: sourceFiles.length,
      source_tokens: totalSourceTokens,
      warning_count: warnings.length,
    },
    memoryFiles,
    largestSources: sourceFiles.slice(0, 15),
    repoMap: repoMap.sort((a, b) => a.file.localeCompare(b.file)),
    warnings,
  };
}

export function formatMarkdown(report) {
  const out = [];
  out.push(`# Context Budget Report: ${path.basename(report.root)}`);
  out.push("");
  out.push(`- **Memory / Instruction Tokens:** ~${report.summary.memory_tokens} (${report.summary.memory_files} files, limit ${report.maxContextTokens}/file)`);
  out.push(`- **Source Code Tokens:** ~${report.summary.source_tokens} (${report.summary.source_files} files)`);
  out.push(`- **Warnings:** ${report.summary.warning_count}`);
  out.push("");
  if (report.warnings.length > 0) {
    out.push("## Warnings");
    for (const w of report.warnings) out.push(`- \`${w.file}\`: ${w.issue}`);
    out.push("");
  }
  out.push("## Compact Repo Map (for Cold Subagents)");
  for (const item of report.repoMap.slice(0, 40)) {
    const syms = item.symbols.length ? ` — exports/defs: ${item.symbols.join(", ")}` : "";
    out.push(`- \`${item.file}\` (${item.lines}L, ~${item.tokens} tok)${syms}`);
  }
  return out.join("\n") + "\n";
}

export function runCli(argv = process.argv.slice(2)) {
  let dir = ".";
  let format = "md";
  let maxContextTokens = 4000;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dir" && argv[i + 1]) dir = argv[++i];
    else if (argv[i] === "--format" && argv[i + 1]) format = argv[++i];
    else if (argv[i] === "--max-context-tokens" && argv[i + 1]) maxContextTokens = Number(argv[++i]) || 4000;
  }
  const report = analyzeBudget(dir, { maxContextTokens });
  if (format === "json") {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } else {
    process.stdout.write(formatMarkdown(report));
  }
  return report.warnings.length > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(runCli());
}
