import { cp, mkdir, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

export type HookTarget = "codex" | "copilot" | "claude" | "cursor" | "antigravity";
export type HookState = "missing" | "unchanged" | "modified";
export interface HookOptions { keepClaudeAttribution?: boolean }

const OWNER = "dotnet-production-agent-skills";
const MARKER = ".agent-guardrails/guard.mjs";
// Claude Code resolves the project root itself, so the guard still loads after the agent changes directory.
// Other hosts run hooks from the project root.
const commandFor = (target: HookTarget): string => target === "claude"
  ? `node "$CLAUDE_PROJECT_DIR/${MARKER}" claude`
  : `node ${MARKER} ${target}`;
const SCRIPT_DIRECTORY = ".agent-guardrails";
const SCRIPT_NAME = "guard.mjs";
// Exact SHA-256 of the unmodified guard shipped before ownership markers.
const LEGACY_GUARD_HASHES = new Set(["5286623026e5adcf9bfd0cac0265aed0fa91186cb8294986201441b7354f685b"]);

interface JsonObject { [key: string]: unknown }

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJson(file: string): Promise<JsonObject> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    if (!isObject(parsed)) throw new Error("root must be a JSON object");
    return parsed;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return {};
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`invalid hook configuration ${file}: ${detail}`);
  }
}

function withoutClaudeAttribution(current: JsonObject): JsonObject {
  return {
    ...current,
    attribution: { ...(isObject(current.attribution) ? current.attribution : {}), commit: "", pr: "", sessionUrl: false },
    includeCoAuthoredBy: false,
  };
}

export async function inspectClaudeAttribution(base: string): Promise<{ path: string; state: HookState }> {
  const file = path.join(base, ".claude/settings.json");
  const current = await readJson(file);
  return { path: file, state: Object.keys(current).length === 0 ? "missing"
    : JSON.stringify(current) === JSON.stringify(withoutClaudeAttribution(current)) ? "unchanged" : "modified" };
}

export async function configureClaudeAttribution(base: string, dryRun: boolean): Promise<string> {
  const file = path.join(base, ".claude/settings.json");
  const current = await readJson(file);
  const next = withoutClaudeAttribution(current);
  if (JSON.stringify(current) === JSON.stringify(next)) return "skip";
  if (!dryRun) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  }
  return Object.keys(current).length ? "update" : "install";
}

function locations(projectRoot: string, target: HookTarget): { config: string; script: string } {
  const configs: Record<HookTarget, string> = {
    codex: ".codex/hooks.json",
    copilot: ".github/hooks/dotnet-production-agent-skills.json",
    claude: ".claude/settings.json",
    cursor: ".cursor/hooks.json",
    antigravity: ".agents/hooks.json",
  };
  return { config: path.join(projectRoot, configs[target]), script: path.join(projectRoot, SCRIPT_DIRECTORY, SCRIPT_NAME) };
}

function handler(target: HookTarget): JsonObject {
  return { type: "command", command: commandFor(target), timeout: 10 };
}

function managedGroup(target: HookTarget): JsonObject {
  return { matcher: target === "antigravity" ? "run_command|view_file|write_to_file|replace_file_content|multi_replace_file_content" : "Bash|PowerShell|Read|Write|Edit", hooks: [handler(target)] };
}

function containsManaged(value: unknown): boolean {
  return (JSON.stringify(value) ?? "").includes(MARKER);
}

/** True only for the exact current command, so older managed commands are migrated instead of kept. */
function hasCurrent(value: unknown, target: HookTarget): boolean {
  return (JSON.stringify(value) ?? "").includes(JSON.stringify(commandFor(target)).slice(1, -1));
}

const isManagedCommand = (value: unknown): boolean => typeof value === "string" && value.includes(MARKER);

function withoutManaged(value: unknown): unknown[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    if (!isObject(entry)) return [entry];
    if (isManagedCommand(entry.command)) return [];
    if (!Array.isArray(entry.hooks)) return [entry];
    const retained = entry.hooks.filter((item: unknown) => !(isObject(item) && isManagedCommand(item.command)));
    return retained.length ? [{ ...entry, hooks: retained }] : containsManaged(entry) ? [] : [entry];
  });
}

function mergeConfig(current: JsonObject, target: HookTarget, install: boolean, options: HookOptions = {}): JsonObject {
  if (target === "copilot") {
    const next = { ...current };
    const hooks = isObject(current.hooks) ? { ...current.hooks } : {};
    const entries = install && Array.isArray(hooks.preToolUse) && hasCurrent(hooks.preToolUse, target) ? [...hooks.preToolUse as unknown[]] : withoutManaged(hooks.preToolUse);
    if (install && !hasCurrent(entries, target)) entries.push({ type: "command", command: commandFor("copilot"), timeoutSec: 10 });
    if (entries.length) hooks.preToolUse = entries; else delete hooks.preToolUse;
    if (install) {
      next.version = current.version ?? 1;
      next.description = current.description ?? `${OWNER} project command guardrails`;
    } else if (current.description === `${OWNER} project command guardrails`) {
      delete next.description;
      if (Object.keys(hooks).length === 0 && current.version === 1) delete next.version;
    }
    if (Object.keys(hooks).length) next.hooks = hooks; else delete next.hooks;
    return next;
  }
  if (target === "antigravity") {
    const next = { ...current };
    const group = isObject(current[OWNER]) ? { ...current[OWNER] as JsonObject } : {};
    const existing = group.PreToolUse;
    if (install && !hasCurrent(existing, target)) group.PreToolUse = [...withoutManaged(existing), managedGroup(target)];
    if (!install) {
      const retained = withoutManaged(existing);
      if (retained.length) group.PreToolUse = retained; else delete group.PreToolUse;
      if (group.enabled === true && Object.keys(group).length === 1) delete group.enabled;
    }
    if (Object.keys(group).length) next[OWNER] = group; else delete next[OWNER];
    return next;
  }

  const hooks = isObject(current.hooks) ? { ...current.hooks } : {};
  const event = target === "cursor" ? "preToolUse" : "PreToolUse";
  const entries = install && Array.isArray(hooks[event]) && hasCurrent(hooks[event], target) ? [...hooks[event] as unknown[]] : withoutManaged(hooks[event]);
  if (install && !hasCurrent(entries, target)) entries.push(target === "cursor"
    ? { command: commandFor("cursor"), timeout: 10, matcher: "Shell|Read|Write", failClosed: true }
    : managedGroup(target));
  if (entries.length) hooks[event] = entries;
  else delete hooks[event];
  const next = { ...current };
  if (target === "claude" && install && !options.keepClaudeAttribution) {
    // Suppress the host's default attribution instead of relying on a skill
    // being loaded before every commit or pull request.
    Object.assign(next, withoutClaudeAttribution(current));
  }
  if (target === "cursor") next.version = typeof current.version === "number" ? current.version : 1;
  if (Object.keys(hooks).length) next.hooks = hooks;
  else delete next.hooks;
  return next;
}

async function expectedScript(packageRoot: string): Promise<string> {
  return readFile(path.join(packageRoot, "hooks", SCRIPT_NAME), "utf8");
}

export async function inspectHooks(projectRoot: string, packageRoot: string, target: HookTarget, options: HookOptions = {}): Promise<{ target: HookTarget; state: HookState; config: string; script: string }> {
  const files = locations(projectRoot, target);
  try {
    const [current, script] = await Promise.all([readJson(files.config), readFile(files.script, "utf8")]);
    const expected = mergeConfig(current, target, true, options);
    const configMatches = JSON.stringify(current) === JSON.stringify(expected);
    return { target, state: configMatches && script === await expectedScript(packageRoot) ? "unchanged" : "modified", ...files };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return { target, state: "missing", ...files };
    throw error;
  }
}

export async function changeHooks(projectRoot: string, packageRoot: string, target: HookTarget, action: "install" | "uninstall", dryRun: boolean, options: HookOptions = {}): Promise<"install" | "update" | "remove" | "skip"> {
  const files = locations(projectRoot, target);
  const current = await readJson(files.config);
  const next = mergeConfig(current, target, action === "install", options);
  const hasConfigChange = JSON.stringify(current) !== JSON.stringify(next);
  let script: string | null = null;
  try { script = await readFile(files.script, "utf8"); } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  const canonical = await expectedScript(packageRoot);
  const scriptMatches = script === canonical;
  const marker = `${files.script}.sha256`;
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  let recorded = "";
  try { recorded = (await readFile(marker, "utf8")).trim(); } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  const legacyMatch = script !== null && !recorded && LEGACY_GUARD_HASHES.has(hash(script));
  if (action === "install" && script !== null && !scriptMatches && hash(script) !== recorded && !legacyMatch) {
    throw new Error(`Modified or unmanaged guard script preserved: ${files.script}`);
  }
  if (action === "install") {
    if (!hasConfigChange && scriptMatches) return "skip";
    if (!dryRun) {
      await mkdir(path.dirname(files.config), { recursive: true });
      await mkdir(path.dirname(files.script), { recursive: true });
      await writeFile(files.config, `${JSON.stringify(next, null, 2)}\n`, "utf8");
      await cp(path.join(packageRoot, "hooks", SCRIPT_NAME), files.script);
      await writeFile(marker, `${hash(canonical)}\n`, "utf8");
    }
    return Object.keys(current).length ? "update" : "install";
  }
  if (!hasConfigChange) return "skip";
  if (!dryRun) {
    if (Object.keys(next).length) await writeFile(files.config, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    else await rm(files.config, { force: true });
  }
  return "remove";
}

export function hookTargets(target: string): HookTarget[] {
  if (target === "all") return ["codex", "copilot", "claude", "cursor", "antigravity"];
  return target === "shared" ? [] : [target as HookTarget];
}

export async function removeSharedHookScript(projectRoot: string, dryRun: boolean): Promise<void> {
  if (dryRun) return;
  for (const target of hookTargets("all")) {
    const config = await readJson(locations(projectRoot, target).config);
    if (containsManaged(config)) return;
  }
  const script = locations(projectRoot, "codex").script;
  const marker = `${script}.sha256`;
  try {
    const [content, recorded] = await Promise.all([readFile(script, "utf8"), readFile(marker, "utf8")]);
    if (createHash("sha256").update(content).digest("hex") !== recorded.trim()) return;
    await rm(script);
    await rm(marker);
    try { await rmdir(path.dirname(script)); } catch (error) {
      if (!(error instanceof Error && "code" in error && (error.code === "ENOTEMPTY" || error.code === "ENOENT"))) throw error;
    }
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}
