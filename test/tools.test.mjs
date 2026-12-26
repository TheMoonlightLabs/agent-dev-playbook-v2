import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { analyzeBudget } from "../tools/context-budget.mjs";
import { buildHandoff, validateHandoff } from "../tools/handoff-pack.mjs";
import { scanTextForSecrets } from "../extensions/anvil-critic-guard.mjs";

const REPO_ROOT = path.resolve(new URL("..", import.meta.url).pathname);

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "anvil-playbook-test-"));
}

test("critic-gate CLI passes cleanly on a safe repo with tests", () => {
  const dir = makeTempDir();
  try {
    fs.mkdirSync(path.join(dir, "src"));
    fs.mkdirSync(path.join(dir, "test"));
    fs.writeFileSync(path.join(dir, "src", "math.mjs"), "export function add(a, b) { return a + b; }\n");
    fs.writeFileSync(path.join(dir, "test", "math.test.mjs"), "import { add } from '../src/math.mjs';\n");

    const out = execFileSync(process.execPath, [
      path.join(REPO_ROOT, "tools", "critic-gate.mjs"),
      "--dir", dir,
      "--format", "json",
      "--strict",
    ], { encoding: "utf8" });
    const parsed = JSON.parse(out);
    assert.equal(parsed.findings.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("critic-gate CLI flags hardcoded secret, timing-unsafe equality, and __proto__", () => {
  const dir = makeTempDir();
  try {
    fs.mkdirSync(path.join(dir, "src"));
    const fakeKey = "sk-" + "1234567890abcdefghijklmnop";
    const eqOp = "===";
    const protoKey = "__pro" + "to__";
    fs.writeFileSync(
      path.join(dir, "src", "bad.js"),
      [
        `const apiKey = "${fakeKey}";`,
        `export function check(token, expectedSecret) { return token ${eqOp} expectedSecret; }`,
        `export function merge(a) { a.${protoKey}.polluted = true; }`,
      ].join("\n") + "\n"
    );

    let exitCode = 0;
    let stdout = "";
    try {
      stdout = execFileSync(process.execPath, [
        path.join(REPO_ROOT, "tools", "critic-gate.mjs"),
        "--dir", dir,
        "--format", "json",
      ], { encoding: "utf8" });
    } catch (err) {
      exitCode = err.status;
      stdout = err.stdout || "";
    }
    assert.equal(exitCode, 1, "should exit 1 on critical secret finding");
    const parsed = JSON.parse(stdout);
    const severities = new Set(parsed.findings.map((f) => f.severity));
    assert.ok(severities.has("critical"), "should report critical secret");
    assert.ok(severities.has("high"), "should report high timing/proto hazard");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("context-budget detects bloated AGENTS.md and builds Repo Map", () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(path.join(dir, "AGENTS.md"), "x".repeat(20000));
    fs.writeFileSync(path.join(dir, "index.mjs"), "export function helloWorld() { return 'hi'; }\n");

    const report = analyzeBudget(dir, { maxContextTokens: 1000 });
    assert.equal(report.summary.warning_count, 1);
    assert.equal(report.repoMap.length, 1);
    assert.ok(report.repoMap[0].symbols.includes("helloWorld"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("handoff-pack builds and validates manifests", () => {
  const manifest = buildHandoff({
    goal: "Ship harness tools v1.0.0",
    dir: REPO_ROOT,
    verifyCmd: "npm test",
    invariants: ["Zero external dependencies"],
    touchedFiles: ["tools/critic-gate.mjs"],
  });
  const okRes = validateHandoff(manifest);
  assert.equal(okRes.ok, true);

  const badRes = validateHandoff({ schema_version: "1.0.0", goal: "hi", touched_files: [], invariants: [], verify_cmd: "" });
  assert.equal(badRes.ok, false);
  assert.ok(badRes.errors.length >= 2);
});

test("Pi extension anvil-critic-guard passes node --check and detects secrets", () => {
  const extPath = path.join(REPO_ROOT, "extensions", "anvil-critic-guard.mjs");
  execFileSync(process.execPath, ["--check", extPath]);
  assert.deepEqual(scanTextForSecrets("const safe = 'hello';"), []);
  const fakeGh = "ghp_" + "1234567890abcdefghijklmnop";
  assert.ok(scanTextForSecrets(`const k = '${fakeGh}';`).includes("GITHUB_PAT"));
});
