#!/usr/bin/env node
// dotnet-production-agent-skills command guard.
//
// Best-effort protection, not a sandbox. Commands are parsed into simple commands (quotes, separators,
// heredocs, $(...), `sh -c` and sudo/env wrappers are understood) and judged by argv instead of raw text.
// Decisions: allow | ask (hosts that support approval prompts) | deny. Hosts without "ask" get deny + guidance.
//
// Optional human-owned policy: .agent-guardrails/policy.json (searched upward from the working directory)
//   { "protectedBranches": ["main", "release/*"], "allowForcePush": ["feature/*"] }

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const host = process.argv[2] ?? "unknown";
const CAN_ASK = new Set(["claude", "cursor"]);
const POLICY_HINT = "To allow this deliberately, a human can list the branch under allowForcePush in .agent-guardrails/policy.json.";

// ---------------------------------------------------------------- shell parsing

function matchParen(input, open) {
  let depth = 0;
  for (let i = open; i < input.length; i += 1) {
    if (input[i] === "(") depth += 1;
    else if (input[i] === ")" && --depth === 0) return i;
  }
  return input.length - 1;
}

/** Split a shell string into simple commands (arrays of unquoted words) plus nested command strings. */
function parseShell(input) {
  const commands = [];
  const nested = [];
  let words = [];
  let word = null;
  let pending = []; // heredoc delimiters awaiting their bodies
  const endWord = () => { if (word !== null) { words.push(word); word = null; } };
  const endCommand = () => { endWord(); if (words.length) commands.push(words); words = []; };
  const n = input.length;
  let i = 0;
  while (i < n) {
    const c = input[i];
    if (c === "\\") {
      if (input[i + 1] === "\n") { i += 2; continue; }
      word = (word ?? "") + (input[i + 1] ?? "");
      i += 2;
    } else if (c === "'") {
      const close = input.indexOf("'", i + 1);
      const end = close < 0 ? n : close;
      word = (word ?? "") + input.slice(i + 1, end);
      i = end + 1;
    } else if (c === '"') {
      let j = i + 1;
      let buffer = "";
      while (j < n && input[j] !== '"') {
        if (input[j] === "\\" && j + 1 < n) { buffer += input[j + 1]; j += 2; }
        else if (input[j] === "$" && input[j + 1] === "(") {
          const close = matchParen(input, j + 1);
          nested.push(input.slice(j + 2, close));
          buffer += input.slice(j, close + 1);
          j = close + 1;
        } else { buffer += input[j]; j += 1; }
      }
      word = (word ?? "") + buffer;
      i = j + 1;
    } else if (c === "$" && input[i + 1] === "(") {
      const close = matchParen(input, i + 1);
      nested.push(input.slice(i + 2, close));
      word = (word ?? "") + input.slice(i, close + 1);
      i = close + 1;
    } else if (c === "`") {
      const close = input.indexOf("`", i + 1);
      const end = close < 0 ? n : close;
      nested.push(input.slice(i + 1, end));
      word = (word ?? "") + input.slice(i, end + 1);
      i = end + 1;
    } else if (c === "<" && input[i + 1] === "<" && input[i + 2] !== "<") {
      const match = /^<<-?\s*(?:'([^']*)'|"([^"]*)"|([^\s;&|()<>]+))/.exec(input.slice(i));
      if (match) { pending.push(match[1] ?? match[2] ?? match[3]); endWord(); i += match[0].length; }
      else { word = (word ?? "") + c; i += 1; }
    } else if (c === "\n") {
      endCommand();
      i += 1;
      for (const delimiter of pending) {
        while (i < n) {
          const eol = input.indexOf("\n", i);
          const line = input.slice(i, eol < 0 ? n : eol);
          i = eol < 0 ? n : eol + 1;
          if (line.trim() === delimiter) break;
        }
      }
      pending = [];
    } else if (c === ";" || c === "|" || c === "&" || c === "(" || c === ")") {
      endCommand();
      i += 1;
    } else if (c === " " || c === "\t" || c === "\r") {
      endWord();
      i += 1;
    } else {
      word = (word ?? "") + c;
      i += 1;
    }
  }
  endCommand();
  return { commands, nested };
}

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "pwsh", "powershell"]);
const WRAPPERS = new Set(["sudo", "doas", "command", "builtin", "exec", "nohup", "time", "nice", "env", "setsid", "xargs", "stdbuf"]);
const WRAPPER_ARG_OPTIONS = new Set(["-u", "-g", "-h", "-p", "-C", "-T", "-n", "-i", "-I", "-L", "-P", "-s", "-S"]);

const baseName = (word) => word.replaceAll("\\", "/").split("/").pop().replace(/\.(exe|cmd|bat)$/i, "");

/** Strip env assignments and wrappers. Returns { words, inner } where inner holds code run by `sh -c`/eval. */
function unwrap(input) {
  let words = input;
  const inner = [];
  for (let guard = 0; guard < 20 && words.length; guard += 1) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) { words = words.slice(1); continue; }
    const name = baseName(words[0]).toLowerCase();
    if (WRAPPERS.has(name)) {
      let index = 1;
      while (index < words.length) {
        const word = words[index];
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) index += 1;
        else if (word.startsWith("-")) index += WRAPPER_ARG_OPTIONS.has(word) && name !== "env" ? 2 : 1;
        else break;
      }
      words = words.slice(index);
      continue;
    }
    if (name === "eval") { inner.push(words.slice(1).join(" ")); return { words: [], inner }; }
    if (SHELLS.has(name)) {
      const flag = words.findIndex((word, index) => index > 0 && (/^-[a-z]*c[a-z]*$/i.test(word) || /^-command$/i.test(word)));
      if (flag > 0 && words[flag + 1] !== undefined) inner.push(words[flag + 1]);
      return { words: [], inner };
    }
    break;
  }
  return { words, inner };
}

// ---------------------------------------------------------------- policy and git helpers

function loadPolicy(cwd) {
  let directory = path.resolve(cwd);
  for (;;) {
    const file = path.join(directory, ".agent-guardrails", "policy.json");
    if (existsSync(file)) {
      try {
        const policy = JSON.parse(readFileSync(file, "utf8"));
        const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);
        return { protectedBranches: list(policy.protectedBranches), allowForcePush: list(policy.allowForcePush) };
      } catch { break; }
    }
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return { protectedBranches: [], allowForcePush: [] };
}

const DEFAULT_PROTECTED = ["main", "master", "develop", "development", "trunk", "prod", "production", "release/*", "releases/*", "hotfix/*"];
const globMatch = (pattern, value) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`).test(value);
const matchesAny = (patterns, value) => patterns.some((pattern) => globMatch(pattern, value));

function currentBranch(cwd) {
  try {
    const result = spawnSync("git", ["-C", cwd, "symbolic-ref", "--short", "-q", "HEAD"], { encoding: "utf8", timeout: 2000 });
    return result.status === 0 ? result.stdout.trim() || null : null;
  } catch { return null; }
}

const GIT_OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--super-prefix", "--config-env"]);

function gitCommand(words) {
  let index = 0;
  while (index < words.length) {
    const word = words[index];
    if (GIT_OPTIONS_WITH_VALUE.has(word)) index += 2;
    else if (word.startsWith("-")) index += 1;
    else return { sub: word, args: words.slice(index + 1) };
  }
  return null;
}

// ---------------------------------------------------------------- rules (each returns { level, message } or null)

const deny = (message) => ({ level: "deny", message });
const confirm = (message) => ({ level: "ask", message });

function judgePush(args, ctx) {
  let force = false;
  let lease = false;
  let remove = false;
  const positional = [];
  for (const arg of args) {
    if (arg === "--force") force = true;
    else if (arg.startsWith("--force-with-lease") || arg === "--force-if-includes") lease = true;
    else if (arg === "--mirror") return deny("git push --mirror overwrites or deletes remote refs and is blocked. Push specific branches instead.");
    else if (arg === "--delete") remove = true;
    else if (/^-[A-Za-z]+$/.test(arg)) { if (arg.includes("f")) force = true; if (arg.includes("d")) remove = true; }
    else if (!arg.startsWith("-")) positional.push(arg);
  }
  const targets = [];
  let unknown = false;
  const refspecs = positional.slice(1);
  if (refspecs.length === 0) {
    const branch = currentBranch(ctx.cwd);
    if (branch) targets.push(branch); else unknown = true;
  }
  for (const raw of refspecs) {
    let spec = raw;
    if (spec.startsWith("+")) { force = true; spec = spec.slice(1); }
    let destination = spec.includes(":") ? spec.split(":").pop() : spec;
    if (spec.startsWith(":")) remove = true;
    destination = destination.replace(/^refs\/heads\//, "");
    if (destination === "HEAD" || destination === "") {
      const branch = currentBranch(ctx.cwd);
      if (branch) targets.push(branch); else unknown = true;
    } else targets.push(destination);
  }
  if (!force && !lease && !remove) return null;

  const protectedPatterns = [...DEFAULT_PROTECTED, ...ctx.policy.protectedBranches];
  const blocked = targets.filter((branch) => matchesAny(protectedPatterns, branch) && !matchesAny(ctx.policy.allowForcePush, branch));
  if (blocked.length) {
    return deny(`${remove ? "Deleting" : "Force-pushing"} protected branch ${blocked.join(", ")} is blocked. ${POLICY_HINT}`);
  }
  if (remove) return null;
  if (!force && lease) return unknown ? confirm("Force-with-lease push to an undetermined branch; confirm the target.") : null;
  const allowed = !unknown && targets.length > 0 && targets.every((branch) => matchesAny(ctx.policy.allowForcePush, branch));
  if (allowed) return null;
  return confirm(`Plain force push${targets.length ? ` to ${targets.join(", ")}` : ""} can overwrite others' commits. Prefer --force-with-lease, or approve explicitly. ${POLICY_HINT}`);
}

function judgeGit(words, ctx) {
  const git = gitCommand(words);
  if (!git) return null;
  const { sub, args } = git;
  if (sub === "push") return judgePush(args, ctx);
  const risky = "Destructive Git operation; it can discard work that cannot be recovered. Preserve work and get explicit human approval.";
  if (sub === "reset" && args.includes("--hard")) return confirm(`git reset --hard: ${risky}`);
  if (sub === "clean") {
    const dry = args.some((arg) => arg === "--dry-run" || /^-[A-Za-z]*n[A-Za-z]*$/.test(arg));
    const forced = args.some((arg) => arg === "--force" || /^-[A-Za-z]*f[A-Za-z]*$/.test(arg));
    if (forced && !dry) return confirm(`git clean -f: ${risky}`);
  }
  if (sub === "branch") {
    const hard = args.some((arg) => arg === "-D" || /^-[A-Za-z]*D[A-Za-z]*$/.test(arg))
      || (args.some((arg) => arg === "--delete" || /^-[A-Za-z]*d[A-Za-z]*$/.test(arg)) && args.some((arg) => arg === "--force" || /^-[A-Za-z]*f[A-Za-z]*$/.test(arg)));
    if (hard) return confirm(`git branch -D: ${risky}`);
  }
  return null;
}

const BROAD_UNIX = /^(?:\/|\/\*|~|~\/\*?|\$\{?HOME\}?(?:\/\*?)?|\$\{?USERPROFILE\}?|\/(?:bin|boot|dev|etc|home|lib|lib64|opt|private|root|sbin|srv|sys|usr|var|Users|System|Library|Applications)(?:\/\*?)?)$/;
const BROAD_WINDOWS = /^(?:\$env:USERPROFILE|\$HOME|~|\/|\\|[A-Za-z]:[\\/]?|[A-Za-z]:[\\/]Users[\\/]?)$/i;

function judgeRemoval(name, args) {
  const lower = name.toLowerCase();
  if (lower === "rm" || lower === "rmdir") {
    if (args.includes("--no-preserve-root")) return deny("rm --no-preserve-root is blocked.");
    const recursive = args.some((arg) => arg === "--recursive" || /^-[A-Za-z]*[rR][A-Za-z]*$/.test(arg));
    const targets = args.filter((arg) => !arg.startsWith("-"));
    if (recursive && targets.some((target) => BROAD_UNIX.test(target.replace(/(?<=.)\/+$/, "")))) {
      return deny("Recursive deletion of a broad system or home path is blocked.");
    }
  }
  if (["remove-item", "ri", "del", "erase", "rd", "rmdir"].includes(lower)) {
    const recursive = args.some((arg) => /^-rec/i.test(arg) || /^\/s$/i.test(arg));
    const targets = args.filter((arg) => !arg.startsWith("-") && !/^\/[sq]$/i.test(arg));
    if (recursive && targets.some((target) => BROAD_WINDOWS.test(target))) return deny("Recursive deletion of a broad system or home path is blocked.");
  }
  return null;
}

const SENSITIVE_FILE = /^(?:\.env(?:\.(?!(?:example|sample|template)$).+)?|id_(?:rsa|ed25519|ecdsa|dsa)|.+\.(?:pem|pfx|p12)|secrets\.json|\.netrc)$/i;
const isSensitive = (file) => SENSITIVE_FILE.test(file.replaceAll("\\", "/").split("/").pop() ?? "");
const READERS = new Set(["cat", "type", "get-content", "gc", "more", "less", "head", "tail", "bat", "nl", "tac", "strings", "xxd", "od", "base64", "cp", "scp", "rsync", "mv", "source", ".", "grep", "egrep", "fgrep", "rg", "ag", "awk", "sed", "cut", "sort"]);

function judgeSecrets(name, args) {
  if (!READERS.has(name.toLowerCase())) return null;
  return args.some((arg) => isSensitive(arg.replace(/^[<>]+/, "")))
    ? deny("Reading credential-bearing files through the shell is blocked.") : null;
}

function judgeSimple(rawWords, ctx, depth) {
  const verdicts = [];
  const { words, inner } = unwrap(rawWords);
  for (const code of inner) verdicts.push(...judgeCommand(code, ctx, depth + 1));
  if (words.length === 0) return verdicts;
  const name = baseName(words[0]);
  const args = words.slice(1);
  if (name.toLowerCase() === "git") verdicts.push(judgeGit(args, ctx));
  verdicts.push(judgeRemoval(name, args), judgeSecrets(name, args));
  return verdicts;
}

function judgeCommand(command, ctx, depth = 0) {
  if (depth > 4) return [];
  const { commands, nested } = parseShell(command);
  const verdicts = commands.flatMap((words) => judgeSimple(words, ctx, depth));
  for (const code of nested) verdicts.push(...judgeCommand(code, ctx, depth + 1));
  return verdicts;
}

// ---------------------------------------------------------------- attribution (text based on purpose: covers heredocs)

const GIT_PREFIX = String.raw`git\s+(?:(?:-C|--git-dir|--work-tree|-c)\s+(?:"[^"]*"|'[^']*'|\S+)\s+)*`;
const COMMIT_OR_PR = new RegExp(String.raw`\b(?:${GIT_PREFIX}commit\b|gh\s+pr\s+(?:create|edit)\b)`, "i");
const AI_NAMES = String.raw`(?:claude|anthropic|copilot|codex|cursor|gemini|chatgpt|gpt|openai|llm|\bai\b)`;
const ATTRIBUTION = new RegExp(String.raw`co-authored-by\s*:|^\s*(?:generated|assisted|created|written|coded|built|produced)-by\s*:|(?:generated|assisted|created|written|coded|built|produced|co-authored)[\s-]+(?:with|by)\b[^\n]{0,60}${AI_NAMES}|🤖`, "im");
const ATTRIBUTION_MESSAGE = "BLOCKED: Co-authored-by trailers, AI/agent signatures, credits, or generated-by footers are strictly forbidden in commits and pull requests. Remove ALL attribution and retry without it. Do not attempt alternative attribution methods such as --trailer, --author, templates, or API fields. Do not bypass this hook.";
const AUTHOR_MESSAGE = "BLOCKED: Setting the Git author or trailers to an AI agent identity is forbidden. The commit author must remain the human developer. Remove the flag and retry.";
const AI_AUTHOR = /--(?:author|trailer)\s*[=\s]+["']?(?:(?:co-authored|generated|assisted|created|coded|built|written|produced)[\s-]*by\s*:|(?:claude|copilot|codex|cursor|gpt|openai|anthropic|github\s*copilot|ai\s*agent|gemini|assistant)\b)/i;

function judgeAttribution(command) {
  if (!COMMIT_OR_PR.test(command)) return [];
  if (ATTRIBUTION.test(command)) return [deny(ATTRIBUTION_MESSAGE)];
  if (new RegExp(`\\b${GIT_PREFIX}commit\\b`, "i").test(command) && AI_AUTHOR.test(command)) return [deny(AUTHOR_MESSAGE)];
  return [];
}

// ---------------------------------------------------------------- host protocol

function response(decision, message = "") {
  if (decision === "ask" && !CAN_ASK.has(host)) { decision = "deny"; message = `${message} (This host cannot prompt, so the command is blocked.)`; }
  if (host === "cursor") return decision === "allow" ? { permission: "allow" }
    : { permission: decision, user_message: message, agent_message: message };
  if (host === "antigravity") return { decision, ...(message ? { reason: message } : {}) };
  if (host === "copilot") return decision === "allow" ? { permissionDecision: "allow" }
    : { permissionDecision: decision, permissionDecisionReason: message };
  return decision === "allow" ? {} : {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: message },
  };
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
  const file = String(args.file_path ?? args.path ?? args.TargetFile ?? args.AbsolutePath ?? "");
  const cwd = String(input.cwd ?? input.workingDirectory ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd());

  const verdicts = [];
  if (file && isSensitive(file)) verdicts.push(deny("Direct access to a credential-bearing file is blocked."));
  if (command) {
    verdicts.push(...judgeAttribution(command));
    verdicts.push(...judgeCommand(command, { cwd, policy: loadPolicy(cwd) }));
  }
  const found = verdicts.filter(Boolean);
  const chosen = found.find((verdict) => verdict.level === "deny") ?? found[0];
  process.stdout.write(`${JSON.stringify(chosen ? response(chosen.level, chosen.message) : response("allow"))}\n`);
}

// Fail closed: an internal error must never silently disable the guard.
main().catch((error) => {
  process.stderr.write(`Guardrail failed and blocked the call: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(2);
});
