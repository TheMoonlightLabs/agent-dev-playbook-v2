#!/usr/bin/env node
/**
 * handoff-pack.mjs — Zero-dependency multi-agent task handoff packager & validator.
 * Produces deterministic JSON + Markdown handoff manifests with git SHA, touched files,
 * invariants, verification commands, and open risks.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function tryGit(dir, args) {
  try {
    return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

export function buildHandoff({
  goal,
  dir = ".",
  verifyCmd = "npm test",
  invariants = [],
  risks = [],
  touchedFiles = null,
  owner = "@anvil",
} = {}) {
  const resolved = path.resolve(dir);
  const gitSha = tryGit(resolved, ["rev-parse", "--short", "HEAD"]) || "untracked";
  const branch = tryGit(resolved, ["rev-parse", "--abbrev-ref", "HEAD"]) || "unknown";
  let files = Array.isArray(touchedFiles) ? touchedFiles : null;
  if (!files) {
    const status = tryGit(resolved, ["status", "--porcelain"]);
    files = status
      ? status.split(/\r?\n/).map((l) => l.slice(3).trim()).filter(Boolean)
      : [];
  }
  return {
    schema_version: "1.0.0",
    created_at: new Date().toISOString(),
    owner,
    repo_dir: path.basename(resolved),
    git_branch: branch,
    git_sha: gitSha,
    goal: String(goal || "").trim(),
    touched_files: files,
    invariants: invariants.filter(Boolean),
    verify_cmd: String(verifyCmd || "").trim(),
    open_risks: risks.filter(Boolean),
  };
}

export function validateHandoff(obj) {
  const errors = [];
  if (!obj || typeof obj !== "object") return { ok: false, errors: ["Manifest must be a JSON object"] };
  if (obj.schema_version !== "1.0.0") errors.push("schema_version must be '1.0.0'");
  if (!obj.goal || typeof obj.goal !== "string" || obj.goal.trim().length < 5) {
    errors.push("goal must be a non-empty string (>=5 chars)");
  }
  if (!Array.isArray(obj.touched_files)) errors.push("touched_files must be an array");
  if (!Array.isArray(obj.invariants) || obj.invariants.length === 0) {
    errors.push("invariants must be a non-empty array of concrete constraints");
  }
  if (!obj.verify_cmd || typeof obj.verify_cmd !== "string") {
    errors.push("verify_cmd must be a non-empty verification command");
  }
  return { ok: errors.length === 0, errors };
}

export function formatHandoffMarkdown(h) {
  const lines = [
    `# Multi-Agent Handoff Brief`,
    ``,
    `- **Goal:** ${h.goal}`,
    `- **Repo / Branch / SHA:** \`${h.repo_dir}\` (\`${h.git_branch}\` @ \`${h.git_sha}\`)`,
    `- **Owner:** ${h.owner}`,
    `- **Verify Command:** \`${h.verify_cmd}\``,
    ``,
    `## Touched Files (${h.touched_files.length})`,
    ...(h.touched_files.length ? h.touched_files.map((f) => `- \`${f}\``) : ["- (none listed)"]),
    ``,
    `## Invariants`,
    ...h.invariants.map((i) => `- ${i}`),
    ``,
    `## Open Risks`,
    ...(h.open_risks.length ? h.open_risks.map((r) => `- ${r}`) : ["- None recorded"]),
    ``,
  ];
  return lines.join("\n");
}

export function runCli(argv = process.argv.slice(2)) {
  const cmd = argv[0];
  if (cmd === "validate") {
    const target = argv[1];
    if (!target) {
      process.stderr.write("Usage: handoff-pack.mjs validate <handoff.json>\n");
      return 1;
    }
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(target, "utf8"));
    } catch (e) {
      process.stderr.write(`Failed to read/parse ${target}: ${e.message}\n`);
      return 1;
    }
    const res = validateHandoff(parsed);
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    return res.ok ? 0 : 1;
  }

  if (cmd === "init") {
    let goal = "";
    let dir = ".";
    let verifyCmd = "npm test";
    let format = "json";
    let outFile = "";
    const invariants = [];
    const risks = [];
    for (let i = 1; i < argv.length; i++) {
      if (argv[i] === "--goal" && argv[i + 1]) goal = argv[++i];
      else if (argv[i] === "--dir" && argv[i + 1]) dir = argv[++i];
      else if (argv[i] === "--verify" && argv[i + 1]) verifyCmd = argv[++i];
      else if (argv[i] === "--invariants" && argv[i + 1]) invariants.push(...argv[++i].split(";").map((s) => s.trim()));
      else if (argv[i] === "--risks" && argv[i + 1]) risks.push(...argv[++i].split(";").map((s) => s.trim()));
      else if (argv[i] === "--format" && argv[i + 1]) format = argv[++i];
      else if (argv[i] === "--out" && argv[i + 1]) outFile = argv[++i];
    }
    const manifest = buildHandoff({ goal, dir, verifyCmd, invariants, risks });
    const rendered = format === "md" ? formatHandoffMarkdown(manifest) : JSON.stringify(manifest, null, 2) + "\n";
    if (outFile) fs.writeFileSync(outFile, rendered, "utf8");
    else process.stdout.write(rendered);
    return 0;
  }

  process.stderr.write("Usage: handoff-pack.mjs <init|validate> [options]\n");
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(runCli());
}
