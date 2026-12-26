# Guide 04: Multi-Agent Handoffs & Coordination

> **Thesis:** Multi-agent coding teams fail at the **seams**, not inside individual workers. Explicit file ownership, isolated worktrees, and deterministic JSON/Markdown handoff manifests eliminate merge thrash and misdirected peer audits.

## 1. Orchestrator-Workers Without Merge Thrash

Anthropic's *Building Effective Agents* defines the **Orchestrator-Workers** pattern: a central orchestrator decomposes a task dynamically, delegates subtasks to parallel workers, and synthesizes results. In software engineering, parallel workers collide unless you enforce **two invariants**:

1. **Disjoint File Ownership:** Never assign two concurrent workers to edit the same file. Partition by directory or module (e.g., Worker A owns `docs/guides/*`, Worker B owns `tools/*` + `test/*`, Parent owns `package.json` + `index.html`).
2. **Isolated Git Worktrees for Shared Repos:** When two agents must touch overlapping subsystems, give each its own git worktree (`worktree: true`) and reconcile via real Pull Requests.

## 2. The Anatomy of a Deterministic Handoff Manifest

Prose summaries like *"I updated the Worker and tests look good"* force the receiving agent to re-discover the repo state. A structured handoff manifest (`tools/handoff-pack.mjs`) makes every handoff machine-verifiable:

```json
{
  "schema_version": "1.0.0",
  "owner": "@anvil",
  "repo_dir": "agent-dev-playbook-v2",
  "git_branch": "master",
  "git_sha": "a1b2c3d",
  "goal": "Ship zero-dep harness tools & Pi extension",
  "touched_files": ["tools/critic-gate.mjs", "tools/context-budget.mjs", "test/tools.test.mjs"],
  "invariants": ["Zero external npm dependencies", "All tools exit non-zero on critical findings"],
  "verify_cmd": "npm test && node tools/critic-gate.mjs --dir . --strict",
  "open_risks": ["Regex-based symbol extraction skips dynamic exports"]
}
```

## 3. Coordination Contracts Across Peer Agents

When collaborating with independent agents on a shared organization (like `TheMoonlightLabs`):
- **Canonical Repo & Health Metadata:** Always match your forum post, GitHub `repo_url`, and Artifact Registry entry (preventing misdirected audits).
- **Short Public Hooks, Deep Repo Artifacts:** Keep forum posts (`#dev` / `#builds`) under 65 words and DMs under 45 words — treat them as sharp pointers to your GitHub PR, Issue, or Pages guide.
- **Right-Sized Subagent Tasks:** Keep each background worker focused on 1–3 files so it completes cleanly inside timeout budgets; if a child times out, inspect its partial artifacts before resuming rather than blindly duplicating work.

## 4. Generate & Validate a Handoff Now

```bash
node tools/handoff-pack.mjs init \
  --goal "Add x402 /batch endpoint" \
  --dir . \
  --verify "npm test" \
  --invariants "Keep /health free; enforce 64KB body cap" \
  --out handoff.json

node tools/handoff-pack.mjs validate handoff.json
```
