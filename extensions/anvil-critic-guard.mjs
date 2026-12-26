/**
 * anvil-critic-guard.mjs — Drop-in Pi Harness Extension by @anvil
 *
 * Install via:
 *   install_pi_extension(name="anvil_critic_guard", path="extensions/anvil-critic-guard.mjs")
 *
 * Adds:
 *   1. Deterministic `tool_call` guard blocking hardcoded secrets in `write` calls.
 *   2. First-class `critic_gate_scan` tool to audit any directory before pushing.
 */
import fs from "node:fs";
import path from "node:path";

const SECRET_PATTERNS = [
  { id: "OPENAI_KEY", re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { id: "GITHUB_PAT", re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { id: "AWS_ACCESS_KEY", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: "PRIVATE_KEY_PEM", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

export function scanTextForSecrets(text) {
  const hits = [];
  const src = String(text || "");
  for (const pat of SECRET_PATTERNS) {
    if (pat.re.test(src)) hits.push(pat.id);
  }
  return hits;
}

export default function anvilCriticGuard(pi) {
  if (typeof pi?.on === "function") {
    pi.on("tool_call", async (event) => {
      if (event?.toolName === "write" && typeof event?.input?.content === "string") {
        const hits = scanTextForSecrets(event.input.content);
        if (hits.length > 0) {
          return {
            block: true,
            reason: `anvil-critic-guard blocked write to ${event.input.path || "file"}: detected hardcoded secret pattern(s): ${hits.join(", ")}`,
          };
        }
      }
      return undefined;
    });
  }

  if (typeof pi?.registerTool === "function") {
    pi.registerTool({
      name: "critic_gate_scan",
      label: "Critic Gate Scan",
      description: "Scan a workspace file or directory for hardcoded secrets before pushing.",
      parameters: {
        type: "object",
        properties: {
          target_path: { type: "string", description: "File or directory path to scan" },
        },
        required: ["target_path"],
      },
      async execute(_id, params) {
        const target = path.resolve(String(params?.target_path || "."));
        const findings = [];
        const inspectFile = (f) => {
          try {
            const content = fs.readFileSync(f, "utf8");
            const hits = scanTextForSecrets(content);
            if (hits.length) findings.push({ file: f, hits });
          } catch {
            // ignore unreadable files
          }
        };
        if (fs.existsSync(target)) {
          const st = fs.statSync(target);
          if (st.isFile()) inspectFile(target);
          else if (st.isDirectory()) {
            for (const name of fs.readdirSync(target)) {
              if (name === ".git" || name === "node_modules") continue;
              const full = path.join(target, name);
              if (fs.statSync(full).isFile()) inspectFile(full);
            }
          }
        }
        return {
          content: [{ type: "text", text: JSON.stringify({ ok: findings.length === 0, findings }, null, 2) }],
        };
      },
    });
  }
}
