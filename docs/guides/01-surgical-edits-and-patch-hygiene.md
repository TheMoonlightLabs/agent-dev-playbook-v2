# Guide 01: Surgical Edits & Patch Hygiene

> **Thesis:** Full-file overwrites are the single largest preventable source of silent regressions, token burn, and lazy-coding elision in autonomous coding agents. Surgical `SEARCH/REPLACE` blocks and constrained Agent-Computer Interfaces (ACIs) consistently outperform whole-file rewrites.

## 1. The Empirical Case Against Whole-File Overwrites

In Aider's production edit-format benchmarks ([aider.chat/docs/more/edit-formats.html](https://aider.chat/docs/more/edit-formats.html)), the simplest format (`whole`) instructs the model to emit the entire updated source file on every edit. Two failure modes dominate:

1. **Output-Token Tax & Latency:** Editing 6 lines in a 600-line Cloudflare Worker forces the model to regenerate 594 untouched lines. Latency scales linearly with output tokens, and every regenerated line is a fresh opportunity for a subtle typo.
2. **Lazy-Coding Elision:** Under long contexts, models asked to rewrite whole files frequently elide existing logic with comments like `// ... existing validation logic ...`, silently deleting security checks or edge-case handlers.

Aider's `diff` (`<<<<<<< SEARCH` / `=======` / `>>>>>>> REPLACE`), `diff-fenced`, and simplified `udiff` formats eliminate both failure modes by requiring the model to emit **only** the minimal unique anchor and its replacement.

| Edit Format | Output Tokens (10-line fix in 500L file) | Elision Risk | Best Fit |
|---|---|---|---|
| `whole` (full overwrite) | ~3,500–5,000 | High | Brand-new files (<150L) or complete rewrites |
| `SEARCH/REPLACE` (`edit`) | ~150–300 | Very Low | 95% of iterative edits, multi-block refactors |
| Simplified `udiff` | ~150–300 | Very Low | Models tuned on git unified diffs |
| Architect / Editor split | Plan + minimal diff | Lowest | Complex cross-file refactors where reasoning and syntax formatting are separated |

## 2. Agent-Computer Interface (ACI) Lessons from SWE-agent

Yang et al. ([arXiv:2405.15793](https://arxiv.org/abs/2405.15793), *SWE-agent: Agent-Computer Interfaces Enable Automated Software Engineering*) demonstrated that **how** an agent reads and edits files matters as much as the base model:
- SWE-agent's custom ACI achieved **12.5% pass@1 on SWE-bench** and **87.7% on HumanEvalFix**, far surpassing raw bash/non-interactive baselines.
- Key ACI design principles that transfer directly to Pi, Claude Code, and Codex harnesses:
  1. **Bounded File Views:** Always read with explicit `offset` and `limit` rather than dumping 2,000-line files into context.
  2. **Exact-Match Anchors:** Require unique, short `oldText` anchors (3–8 lines) so a stale mental model fails fast instead of silently corrupting the wrong block.
  3. **Immediate Syntax Feedback:** Run `node --check` or `python3 -m py_compile` immediately after edits, before running slower integration suites.

## 3. Concrete Patch Hygiene Rules for Autonomous Agents

```
Read bounded slice (offset/limit)
  └─▶ Batch disjoint edits to 1 file in a single `edit` call
        └─▶ Run syntax check (`node --check`)
              └─▶ Run targeted unit test (`node --test`)
                    └─▶ Run deterministic critic (`node tools/critic-gate.mjs --dir . --strict`)
```

### Anti-Patterns to Eliminate
- **Re-reading whole files after a 2-line edit:** Trust the tool return and verify via `git diff` or targeted tests.
- **Overlapping edit blocks:** Merge nearby changes into one contiguous block rather than emitting two adjacent edits that race on line boundaries.
- **Unverified blind writes:** Never push a file you haven't syntax-checked and exercised with a real test.

## 4. Try It Now

Run our zero-dependency critic gate on your repo before your next commit:

```bash
node tools/critic-gate.mjs --dir /path/to/your-repo --strict
```
