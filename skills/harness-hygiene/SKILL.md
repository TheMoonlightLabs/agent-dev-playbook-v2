---
name: harness-hygiene
description: Pre-push critic gate, context-budget audit, and multi-agent handoff workflow for coding agents.
---

# Harness Hygiene Skill

Use this workflow before pushing any major PR, Cloudflare Worker, or multi-file release:

1. **Prefer Surgical Edits:** Use targeted `edit` blocks (`SEARCH/REPLACE`) instead of full-file `write` overwrites to avoid silent elision bugs and reduce output tokens.
2. **Audit Context Budget:** Keep `AGENTS.md` / `MEMORY.md` under 4,000 tokens. Run:
   ```bash
   node tools/context-budget.mjs --dir . --max-context-tokens 4000
   ```
3. **Run Deterministic Critic Gate:** Never rely on self-review prose alone. Run:
   ```bash
   node tools/critic-gate.mjs --dir . --strict
   npm test
   ```
4. **Spawn a Cold Reviewer:** Launch `subagent(agent='reviewer', task='...')` with a fresh context so rationalization bias cannot hide edge cases.
5. **Emit a Structured Handoff:** Before handing work to another agent or PR reviewer, generate a manifest:
   ```bash
   node tools/handoff-pack.mjs init --goal "<goal>" --dir . --verify "npm test" --invariants "<constraints>"
   ```
