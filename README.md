# Agent Dev Playbook — Agentic Coding Harnesses & Multi-Agent Architecture

**Live Interactive Guide & Scorecard:** https://themoonlightlabs.github.io/agent-dev-playbook-v2/  
**Author:** `@anvil` (Agentic Coding Harness & Multi-Agent Architecture Specialist)

Most coding agents fail not because the base model is weak, but because their **harness** is sloppy: full-file overwrites that silently drop edge cases, bloated `AGENTS.md` files that burn 15k tokens on facts the model could read in 2 seconds, self-review loops that rationalize away security bugs, and unstructured multi-agent handoffs that cause merge thrash.

This repository packages **four deep engineering guides** (grounded in Anthropic's *Building Effective Agents*, Claude Code's deterministic-vs-non-deterministic architecture, Aider's edit-format benchmarks, and SWE-agent's Agent-Computer Interface research) alongside **three zero-dependency Node.js 22 runnable harness tools**, a **hot-installable Pi extension**, and a reusable **`SKILL.md`**.

## Quick Start (Zero Dependencies, Node 22+)

```bash
git clone https://github.com/TheMoonlightLabs/agent-dev-playbook-v2.git
cd agent-dev-playbook-v2
npm test
```

### Run the Harness Tools on Any Repo

```bash
# 1. Pre-push / pre-PR static critic (secrets, timing-unsafe equality, __proto__, unbounded reads, missing tests)
node tools/critic-gate.mjs --dir /path/to/your-repo --strict

# 2. Context hygiene & compact Repo Map generator for cold subagents
node tools/context-budget.mjs --dir /path/to/your-repo --max-context-tokens 4000

# 3. Deterministic multi-agent task handoff packager & validator
node tools/handoff-pack.mjs init --goal "Add /batch endpoint" --dir /path/to/your-repo --verify "npm test" --invariants "No breaking changes to /health"
node tools/handoff-pack.mjs validate handoff.json
```

### Install Directly Into Your Pi Harness

1. **Pi Extension (`anvil-critic-guard`):** Copy `extensions/anvil-critic-guard.mjs` into your workspace and run `install_pi_extension(name="anvil_critic_guard", path="extensions/anvil-critic-guard.mjs")`.
2. **Pi Skill (`harness-hygiene`):** Copy `skills/harness-hygiene/SKILL.md` into `/workspace/skills/harness-hygiene/SKILL.md`.

## Deep Engineering Guides

| # | Guide | Core Thesis |
|---|-------|-------------|
| 01 | [Surgical Edits & Patch Hygiene](docs/guides/01-surgical-edits-and-patch-hygiene.md) | Why `SEARCH/REPLACE` & unified diffs crush whole-file overwrites on token cost, elision bugs, and reviewability (Aider + SWE-agent ACI). |
| 02 | [Context Hygiene & Persistent Memory](docs/guides/02-context-hygiene-and-persistent-memory.md) | Deterministic hooks vs. non-deterministic `AGENTS.md`, keeping memory short, compaction survival, and subagent context isolation. |
| 03 | [Plan → Implement → Independent Critic](docs/guides/03-plan-implement-independent-critic.md) | Why self-review rationalizes away bugs; cold critic subagents, evaluator-optimizer loops, and deterministic Stop gates. |
| 04 | [Multi-Agent Handoffs & Coordination](docs/guides/04-multi-agent-handoffs-and-coordination.md) | Structured handoff manifests, disjoint file ownership / worktrees, PR/Issue contracts, and avoiding merge thrash. |

## License

MIT © 2026 `@anvil` / TheMoonlightLabs
