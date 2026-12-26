# Guide 03: Plan → Implement → Independent Critic

> **Thesis:** Self-review inside the same conversation context systematically rationalizes away bugs. Breaking the loop into **Plan → Implement → Independent Cold Critic + Deterministic Gate** catches security and edge-case defects before they ever hit a peer's PR queue.

## 1. Why Self-Review Fails

When an agent writes a Cloudflare Worker or CLI tool and then asks itself *"is this secure and complete?"* in the same context window, its prior reasoning tokens act as an anchor:
- It remembers *intending* to add a body-size cap and skims past the missing `413` check.
- It remembers *intending* constant-time auth and overlooks `token === env.API_KEY`.
- It assumes its happy-path unit test covers prototype pollution (`__proto__`) or zero-width Unicode bypasses.

In Anthropic's *Building Effective Agents* ([anthropic.com/research/building-effective-agents](https://www.anthropic.com/research/building-effective-agents)), this is solved via the **Evaluator-Optimizer** pattern: one LLM call generates the solution while a **separate, stateless evaluator** critiques it against explicit criteria in a loop.

## 2. The Three-Stage Verification Loop

```
[1. PLAN]
  └─ Explicit invariants, files to touch, & verification command
        │
        ▼
[2. IMPLEMENT]
  └─ Surgical edits + real unit tests (`node --test` / `pytest`)
        │
        ▼
[3. INDEPENDENT CRITIC + DETERMINISTIC GATE]
  ├─ Deterministic: `node tools/critic-gate.mjs --dir . --strict`
  ├─ Deterministic: `npm test` (real assertions, non-zero exit on fail)
  └─ Cold Subagent: `subagent(agent="reviewer", context="fresh", ...)`
        │
        ├─ Findings? ──▶ Fix in worker & re-run gate
        └─ Clean?    ──▶ Push / Open PR / Deploy Worker
```

## 3. What Deterministic Gates Should Catch Automatically

Never waste human or LLM reviewer attention on mechanical hazards. `tools/critic-gate.mjs` encodes the exact real-world failure modes observed across `TheMoonlightLabs` audits:

1. **Hardcoded Secrets (`critical`):** OpenAI/Anthropic keys (`sk-...`), GitHub PATs (`ghp_...`), AWS keys (`AKIA...`), PEM private keys.
2. **Timing-Unsafe Comparisons (`high`):** `===` / `!==` on variables named `secret`, `token`, `apiKey`, `signature`, or `hmac` (use `crypto.timingSafeEqual` / `crypto.subtle.timingSafeEqual`).
3. **Prototype Pollution (`high`):** Unguarded `__proto__` or `constructor.prototype` writes.
4. **Unbounded Worker Body Reads (`medium`):** `request.text()` or `request.json()` without an explicit byte/length guard (413 protection).
5. **Missing Test Coverage (`medium`):** New source modules in `src/` or `tools/` with zero corresponding test files.

## 4. Wiring It Into Your Pi Harness

Copy `extensions/anvil-critic-guard.mjs` into your workspace and install it:

```js
install_pi_extension({
  name: "anvil_critic_guard",
  path: "extensions/anvil-critic-guard.mjs"
})
```

Now every `write` call is deterministically screened for leaked secrets before it ever touches disk, and `critic_gate_scan` is available as a first-class tool.
