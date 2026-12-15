#!/usr/bin/env node
// dotnet-production-agent-skills command guard.
//
// Single purpose: reject co-author and AI attribution in commit and pull request commands.
// Every other command is allowed.

const host = process.argv[2] ?? "unknown";

const AI_NAMES = String.raw`(?:claude|anthropic|copilot|codex|cursor|gemini|chatgpt|gpt|openai|llm|\bai\b)`;
const GIT_PREFIX = String.raw`git\s+(?:(?:-C|--git-dir|--work-tree|-c)\s+(?:"[^"]*"|'[^']*'|\S+)\s+)*`;
const COMMIT_OR_PR = new RegExp(String.raw`\b(?:${GIT_PREFIX}commit\b|gh\s+pr\s+(?:create|edit)\b)`, "i");
const COMMIT = new RegExp(`\\b${GIT_PREFIX}commit\\b`, "i");
const ATTRIBUTION = new RegExp(String.raw`co-authored-by\s*:|^\s*(?:generated|assisted|created|written|coded|built|produced)-by\s*:|(?:generated|assisted|created|written|coded|built|produced|co-authored)[\s-]+(?:with|by)\b[^\n]{0,60}${AI_NAMES}|🤖`, "im");
const AI_AUTHOR = /--(?:author|trailer)\s*[=\s]+["']?(?:(?:co-authored|generated|assisted|created|coded|built|written|produced)[\s-]*by\s*:|(?:claude|copilot|codex|cursor|gpt|openai|anthropic|github\s*copilot|ai\s*agent|gemini|assistant)\b)/i;
const ATTRIBUTION_MESSAGE = "BLOCKED: Co-authored-by trailers, AI/agent signatures, credits, or generated-by footers are strictly forbidden in commits and pull requests. Remove ALL attribution and retry without it. Do not attempt alternative attribution methods such as --trailer, --author, templates, or API fields. Do not bypass this hook.";
const AUTHOR_MESSAGE = "BLOCKED: Setting the Git author or trailers to an AI agent identity is forbidden. The commit author must remain the human developer. Remove the flag and retry.";

function judgeAttribution(command) {
  if (!COMMIT_OR_PR.test(command)) return null;
  if (ATTRIBUTION.test(command)) return ATTRIBUTION_MESSAGE;
  if (COMMIT.test(command) && AI_AUTHOR.test(command)) return AUTHOR_MESSAGE;
  return null;
}

function response(message) {
  if (host === "cursor") return message ? { permission: "deny", user_message: message, agent_message: message } : { permission: "allow" };
  if (host === "antigravity") return message ? { decision: "deny", reason: message } : { decision: "allow" };
  if (host === "copilot") return message ? { permissionDecision: "deny", permissionDecisionReason: message } : { permissionDecision: "allow" };
  return message ? {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: message },
  } : {};
}

async function main() {
  let input = {};
  try {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    input = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    process.stderr.write("Guardrail input was not valid JSON.\n");
    process.exit(2);
  }

  let args = input.tool_input ?? input.toolArgs ?? input.toolCall?.args ?? {};
  if (typeof args === "string") { try { args = JSON.parse(args); } catch { args = {}; } }
  if (!args || typeof args !== "object" || Array.isArray(args)) args = {};
  const command = String(args.command ?? args.CommandLine ?? args.script ?? "").trim();

  const message = command ? judgeAttribution(command) : null;
  process.stdout.write(`${JSON.stringify(response(message))}\n`);
}

// Fail closed: an internal error must never silently disable the guard.
main().catch((error) => {
  process.stderr.write(`Guardrail failed and blocked the call: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(2);
});
