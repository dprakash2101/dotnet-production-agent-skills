#!/usr/bin/env node

import { createHash, randomUUID } from "node:crypto";
import {
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { changeInstructions, inspectInstructions } from "./copilot/instructions.js";
import { changeHooks, configureClaudeAttribution, hookTargets, inspectClaudeAttribution, inspectHooks, removeSharedHookScript, type HookOptions, type HookState } from "./hooks.js";
import { validateSkills } from "./skills/validation.js";
import { installGitHook } from "./git-hook.js";
import { ask, banner, box, intro, note, outro, spinner, style, WizardCancelled } from "./wizard.js";

type Command = "install" | "update" | "list" | "doctor" | "uninstall" | "git-hook";
type Target = "all" | "shared" | "codex" | "copilot" | "claude" | "cursor" | "antigravity";
type Scope = "user" | "project";
type InstallMode = "copy" | "link";
type InstallationState = "missing" | "unmanaged" | "unchanged" | "modified";
type InspectionState = InstallationState | "stale";

interface Options {
  target: Target;
  scope: Scope;
  project: string;
  mode: InstallMode;
  dryRun: boolean;
  force: boolean;
  yes: boolean;
  json: boolean;
  help?: boolean;
  /** Keep Claude Code's own commit/PR attribution instead of disabling it. */
  keepClaudeAttribution?: boolean;
  /** True when --target, --scope, or --project was given, so no questions are needed. */
  explicit?: boolean;
}

interface SkillRecord {
  digest: string;
  mode: InstallMode;
  source: string | null;
}

interface InstallManifest {
  schemaVersion: 1;
  packageVersion: string | null;
  target?: string;
  skills: Record<string, SkillRecord>;
}

interface Destination {
  target: string;
  directory: string;
}

interface State {
  state: InstallationState;
  kind: "missing" | "link" | "directory" | "file";
  installedPath: string;
}

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SKILLS_ROOT = path.join(PACKAGE_ROOT, "skills");
const MANIFEST_NAME = ".dotnet-agent-skills.json";
const SUPPORTED_TARGETS = new Set<Target>(["all", "shared", "codex", "copilot", "claude", "cursor", "antigravity"]);

function usage(): string {
  return `Usage: dotnet-production-agent-skills <command> [options]

Commands:
  install      Install canonical skills
  update       Refresh a managed installation without overwriting local edits
  list         List packaged skills and installation state
  doctor       Validate packaged skills and inspect installation health
  uninstall    Remove only skills tracked by this package
  git-hook     Opt in to a Git commit-msg hook in the current/--project repository

Options:
  --target <all|shared|codex|copilot|claude|cursor|antigravity>
                                                      Default: all
  --scope <user|project>                             Default: user
  --project <path>                                   Project root; implies project scope
  --mode <copy|link>                                 Default: copy
  --dry-run                                          Show planned changes only
  --force                                            Permit replacement/removal of conflicts
  --yes                                              Confirm --force non-interactively
  --json                                             JSON output for list/doctor
  --keep-claude-attribution                          Leave Claude Code's commit/PR attribution settings alone
  -h, --help                                         Show help

For --target all, one shared .agents/skills installation serves compatible agents,
a second .claude/skills installation serves Claude Code, and project scope installs
native command-guardrail hooks for Codex, Copilot, Claude, Cursor, and Antigravity.`;
}

function requireValue(argv: readonly string[], index: number, option: string): string {
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${option} requires a value`);
  return value;
}

function parseArgs(argv: readonly string[]): { command: string | undefined; options: Options } {
  const options: Options = {
    target: "all",
    scope: "user",
    project: process.cwd(),
    mode: "copy",
    dryRun: false,
    force: false,
    yes: false,
    json: false,
  };

  let projectSpecified = false;
  for (let index = 1; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument) continue;
    if (argument === "--target") options.target = requireValue(argv, index, argument) as Target;
    else if (argument === "--scope") options.scope = requireValue(argv, index, argument) as Scope;
    else if (argument === "--project") {
      options.project = requireValue(argv, index, argument);
      projectSpecified = true;
    }
    else if (argument === "--mode") options.mode = requireValue(argv, index, argument) as InstallMode;
    else if (argument === "--dry-run") options.dryRun = true;
    else if (argument === "--force") options.force = true;
    else if (argument === "--yes") options.yes = true;
    else if (argument === "--json") options.json = true;
    else if (argument === "--keep-claude-attribution") options.keepClaudeAttribution = true;
    else if (argument === "-h" || argument === "--help") options.help = true;
    else throw new Error(`unknown option: ${argument}`);
    if (["--target", "--scope", "--project", "--mode"].includes(argument)) index += 1;
  }

  options.explicit = argv.some((argument) => ["--target", "--scope", "--project"].includes(argument));
  if (projectSpecified) options.scope = "project";
  options.project = path.resolve(options.project);
  if (!SUPPORTED_TARGETS.has(options.target)) throw new Error(`unsupported target: ${options.target}`);
  if (options.scope !== "user" && options.scope !== "project") throw new Error("scope must be user or project");
  if (options.mode !== "copy" && options.mode !== "link") throw new Error("mode must be copy or link");
  return { command: argv[0], options };
}

function destinations(options: Options): Destination[] {
  const base = options.scope === "user" ? homedir() : options.project;
  const table: Record<Exclude<Target, "all">, string> = options.scope === "user"
    ? {
        shared: ".agents/skills",
        codex: ".agents/skills",
        copilot: ".copilot/skills",
        claude: ".claude/skills",
        cursor: ".cursor/skills",
        antigravity: ".agents/skills",
      }
    : {
        shared: ".agents/skills",
        codex: ".agents/skills",
        copilot: ".github/skills",
        claude: ".claude/skills",
        cursor: ".cursor/skills",
        antigravity: ".agents/skills",
      };
  const targets: Exclude<Target, "all">[] = options.target === "all" ? ["shared", "claude"] : [options.target];
  const unique = new Map<string, Destination>();
  for (const target of targets) {
    const relative = table[target];
    unique.set(relative, { target, directory: path.join(base, relative) });
  }
  return [...unique.values()];
}

async function packagedSkills(): Promise<string[]> {
  const entries = await readdir(SKILLS_ROOT, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function pathKind(target: string): Promise<State["kind"]> {
  try {
    const stat = await lstat(target);
    return stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "directory" : "file";
  } catch (error) {
    if (isMissing(error)) return "missing";
    throw error;
  }
}

async function digestDirectory(directory: string): Promise<string> {
  const hash = createHash("sha256");
  async function visit(current: string, relative = ""): Promise<void> {
    const entries = await readdir(current, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const relativeName = path.posix.join(relative, entry.name);
      const fullName = path.join(current, entry.name);
      hash.update(relativeName);
      if (entry.isDirectory()) await visit(fullName, relativeName);
      else if (entry.isSymbolicLink()) hash.update(`link:${await readlink(fullName)}`);
      else hash.update(await readFile(fullName));
    }
  }
  await visit(directory);
  return hash.digest("hex");
}

async function readManifest(directory: string): Promise<InstallManifest> {
  try {
    const manifest = JSON.parse(await readFile(path.join(directory, MANIFEST_NAME), "utf8")) as InstallManifest;
    if (manifest.schemaVersion !== 1 || !manifest.skills || typeof manifest.skills !== "object" || Array.isArray(manifest.skills)) {
      throw new Error("unsupported or malformed manifest schema");
    }
    for (const name of Object.keys(manifest.skills)) assertSafeSkillName(directory, name);
    return manifest;
  } catch (error) {
    if (isMissing(error)) return { schemaVersion: 1, packageVersion: null, skills: {} };
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`invalid ${path.join(directory, MANIFEST_NAME)}: ${detail}`);
  }
}

function assertSafeSkillName(directory: string, name: string): void {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    throw new Error(`unsafe skill name in ${path.join(directory, MANIFEST_NAME)}: ${JSON.stringify(name)}`);
  }
  const resolvedDirectory = path.resolve(directory);
  const resolvedSkill = path.resolve(directory, name);
  if (path.dirname(resolvedSkill) !== resolvedDirectory) {
    throw new Error(`skill path escapes installation directory: ${JSON.stringify(name)}`);
  }
}

async function writeManifest(directory: string, manifest: InstallManifest, dryRun: boolean): Promise<void> {
  if (dryRun) return;
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

async function currentState(destination: string, name: string, record?: SkillRecord): Promise<State> {
  const installedPath = path.join(destination, name);
  const kind = await pathKind(installedPath);
  if (kind === "missing") return { state: "missing", kind, installedPath };
  if (!record) return { state: "unmanaged", kind, installedPath };
  if (kind === "link") {
    const actual = await realpath(installedPath).catch(() => null);
    return { state: actual === record.source ? "unchanged" : "modified", kind, installedPath };
  }
  if (kind !== "directory") return { state: "modified", kind, installedPath };
  const digest = await digestDirectory(installedPath);
  return { state: digest === record.digest ? "unchanged" : "modified", kind, installedPath };
}

async function confirmForce(conflicts: readonly unknown[], options: Options): Promise<void> {
  if (conflicts.length === 0 || !options.force || options.dryRun || options.yes) return;
  if (!process.stdin.isTTY) throw new Error("--force in a non-interactive shell also requires --yes");
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`Replace or remove ${conflicts.length} conflicting path(s)? [y/N] `);
  prompt.close();
  if (!/^y(es)?$/i.test(answer.trim())) throw new Error("operation cancelled");
}

async function moveToBackup(destination: string, name: string, target: string): Promise<string> {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "");
  const backupDirectory = path.join(path.dirname(destination), ".dotnet-agent-skills-backups", `${stamp}-${randomUUID()}`);
  const backup = path.join(backupDirectory, name);
  await mkdir(backupDirectory, { recursive: true });
  await rename(target, backup);
  return backup;
}

interface InstallPlan {
  destination: Destination;
  manifest: InstallManifest;
  skills: { name: string; state: State; action: "install" | "replace" | "skip" | "conflict"; digest: string }[];
  retirements: { name: string; state: State }[];
}

const includes = (options: Options, ...agents: Target[]): boolean => options.target === "all" || agents.includes(options.target);
const managesCopilotInstructions = (options: Options): boolean => options.scope === "project" && includes(options, "copilot");
const managesUserClaudeSettings = (options: Options): boolean => options.scope === "user" && includes(options, "claude") && !options.keepClaudeAttribution;
const hookOptions = (options: Options): HookOptions => ({ keepClaudeAttribution: options.keepClaudeAttribution === true });
const printAction = (action: string, label: string, dryRun: boolean): void =>
  console.log(`${action === "skip" ? "skip" : dryRun ? `would ${action}` : action} ${label}`);

async function packageVersion(): Promise<string> {
  return (JSON.parse(await readFile(path.join(PACKAGE_ROOT, "package.json"), "utf8")) as { version: string }).version;
}

/** Fail before touching anything if a prerequisite is invalid or an existing config is unreadable. */
async function preflight(options: Options): Promise<void> {
  const validationErrors = await validateCanonical();
  if (validationErrors.length) throw new Error(`invalid packaged skills: ${validationErrors.join("; ")}`);
  if (managesUserClaudeSettings(options)) await configureClaudeAttribution(homedir(), true);
  if (managesCopilotInstructions(options)) {
    const instructions = await inspectInstructions(options.project);
    if (instructions.state === "malformed") throw new Error(`malformed managed Copilot instructions: ${instructions.path}`);
  }
  if (options.scope === "project") {
    const targets = hookTargets(options.target);
    await Promise.all(targets.map((target) => inspectHooks(options.project, PACKAGE_ROOT, target, hookOptions(options))));
    await Promise.all(targets.map((target) => changeHooks(options.project, PACKAGE_ROOT, target, "install", true, hookOptions(options))));
  }
}

async function planInstall(options: Options, command: "install" | "update", skills: string[]): Promise<InstallPlan[]> {
  const packaged = new Set(skills);
  const digests = new Map(await Promise.all(skills.map(async (name) => [name, await digestDirectory(path.join(SKILLS_ROOT, name))] as const)));
  const plans: InstallPlan[] = [];
  for (const destination of destinations(options)) {
    const manifest = await readManifest(destination.directory);
    const planned: InstallPlan["skills"] = [];
    for (const name of skills) {
      const state = await currentState(destination.directory, name, manifest.skills[name]);
      const digest = digests.get(name)!;
      const action = state.state === "missing" ? "install" : state.state === "unchanged"
        ? manifest.skills[name]?.digest === digest && manifest.skills[name]?.mode === options.mode ? "skip" : "replace"
        : "conflict";
      planned.push({ name, state, action, digest });
    }
    const retirements: InstallPlan["retirements"] = [];
    if (command === "update") {
      for (const [name, record] of Object.entries(manifest.skills)) {
        if (!packaged.has(name)) retirements.push({ name, state: await currentState(destination.directory, name, record) });
      }
    }
    plans.push({ destination, manifest, skills: planned, retirements });
  }
  return plans;
}

async function applyPlan(plan: InstallPlan, options: Options, version: string): Promise<void> {
  const { destination, manifest } = plan;
  if (!options.dryRun) await mkdir(destination.directory, { recursive: true });
  for (const skill of plan.skills) {
    if (skill.action === "skip") {
      console.log(`skip       ${skill.state.installedPath}`);
      continue;
    }
    const source = path.join(SKILLS_ROOT, skill.name);
    const target = skill.state.installedPath;
    if (skill.action === "install") console.log(`${options.dryRun ? "would install" : "install"}  ${target}`);
    else {
      console.log(`${options.dryRun ? "would replace" : "replace"}  ${target}`);
      if (!options.dryRun) {
        if (skill.action === "conflict") console.log(`backup     ${await moveToBackup(destination.directory, skill.name, target)}`);
        else await rm(target, { recursive: true, force: true });
      }
    }
    if (!options.dryRun) {
      if (options.mode === "link") await symlink(source, target, process.platform === "win32" ? "junction" : "dir");
      else await cp(source, target, { recursive: true, errorOnExist: true });
    }
    manifest.skills[skill.name] = { digest: skill.digest, mode: options.mode, source: options.mode === "link" ? await realpath(source) : null };
  }
  for (const retirement of plan.retirements) {
    if (retirement.state.state !== "missing") {
      console.log(`${options.dryRun ? "would retire" : "retire"}   ${retirement.state.installedPath}`);
      if (!options.dryRun) {
        if (retirement.state.state === "modified") {
          console.log(`backup     ${await moveToBackup(destination.directory, retirement.name, retirement.state.installedPath)}`);
        } else await rm(retirement.state.installedPath, { recursive: true, force: true });
      }
    }
    delete manifest.skills[retirement.name];
  }
  manifest.packageVersion = version;
  manifest.target = destination.target;
  await writeManifest(destination.directory, manifest, options.dryRun);
}

async function applyExtras(options: Options): Promise<void> {
  if (managesCopilotInstructions(options)) {
    const action = await changeInstructions(options.project, "install", options.dryRun);
    printAction(action, "Copilot production instructions", options.dryRun);
    if (!options.dryRun) console.log("Copilot CLI: /skills list | /skills reload | /skills info <skill-name>");
  }
  if (options.scope === "project") {
    for (const target of hookTargets(options.target)) {
      printAction(await changeHooks(options.project, PACKAGE_ROOT, target, "install", options.dryRun, hookOptions(options)), `${target} project hooks`, options.dryRun);
    }
  }
  if (managesUserClaudeSettings(options)) {
    printAction(await configureClaudeAttribution(homedir(), options.dryRun), "Claude attribution settings", options.dryRun);
  }
}

async function installOrUpdate(options: Options, command: "install" | "update"): Promise<void> {
  await preflight(options);
  const plans = await planInstall(options, command, await packagedSkills());
  const conflicts = plans.flatMap((plan) => [
    ...plan.skills.filter((skill) => skill.action === "conflict"),
    ...plan.retirements.filter((retirement) => retirement.state.state === "modified"),
  ]);
  if (conflicts.length > 0 && !options.force) {
    conflicts.forEach((conflict) => console.error(`conflict   ${conflict.state.installedPath}`));
    throw new Error("existing or locally modified skills were not overwritten; review them or use --force");
  }
  await confirmForce(conflicts, options);
  const version = await packageVersion();
  for (const plan of plans) await applyPlan(plan, options, version);
  await applyExtras(options);
}

async function uninstall(options: Options): Promise<void> {
  if ((options.target === "copilot" || options.target === "all") && options.scope === "project") {
    const instructions = await inspectInstructions(options.project);
    if (instructions.state === "malformed") throw new Error(`malformed managed Copilot instructions: ${instructions.path}`);
  }
  if (options.scope === "project") {
    await Promise.all(hookTargets(options.target).map((target) => inspectHooks(options.project, PACKAGE_ROOT, target)));
  }
  const destinationPlans: {
    destination: Destination;
    manifest: InstallManifest;
    skills: { name: string; state: State }[];
  }[] = [];

  for (const destination of destinations(options)) {
    const manifest = await readManifest(destination.directory);
    const plans: { name: string; state: State }[] = [];
    for (const [name, record] of Object.entries(manifest.skills)) {
      const state = await currentState(destination.directory, name, record);
      if (state.state === "missing") delete manifest.skills[name];
      else plans.push({ name, state });
    }
    destinationPlans.push({ destination, manifest, skills: plans });
  }

  const conflicts = destinationPlans.flatMap((plan) =>
    plan.skills.filter((skill) => skill.state.state === "modified"),
  );
  if (conflicts.length > 0 && !options.force) {
    conflicts.forEach((plan) => console.error(`modified   ${plan.state.installedPath}`));
    throw new Error("locally modified managed skills were not removed; use --force after review");
  }
  await confirmForce(conflicts, options);

  for (const { destination, manifest, skills: plans } of destinationPlans) {
    for (const plan of plans) {
      console.log(`${options.dryRun ? "would remove" : "remove"}   ${plan.state.installedPath}`);
      if (!options.dryRun) {
        if (plan.state.state === "modified") {
          const backup = await moveToBackup(destination.directory, plan.name, plan.state.installedPath);
          console.log(`backup     ${backup}`);
        } else await rm(plan.state.installedPath, { recursive: true, force: true });
      }
      delete manifest.skills[plan.name];
    }
    if (!options.dryRun) {
      const manifestPath = path.join(destination.directory, MANIFEST_NAME);
      if (Object.keys(manifest.skills).length === 0) await rm(manifestPath, { force: true });
      else await writeManifest(destination.directory, manifest, false);
    }
  }
  if ((options.target === "copilot" || options.target === "all") && options.scope === "project") {
    const action = await changeInstructions(options.project, "uninstall", options.dryRun);
    if (action !== "skip") console.log(`${options.dryRun ? "would remove" : "remove"} Copilot production instructions`);
  }
  if (options.scope === "project") {
    const targets = hookTargets(options.target);
    for (const target of targets) {
      const action = await changeHooks(options.project, PACKAGE_ROOT, target, "uninstall", options.dryRun);
      if (action !== "skip") console.log(`${options.dryRun ? "would remove" : "remove"} ${target} project hooks`);
    }
    if (options.target === "all" && targets.length > 0) await removeSharedHookScript(options.project, options.dryRun);
  }
}

async function inspect(options: Options): Promise<{
  packagedSkills: string[];
  currentPackageVersion: string;
  installations: (Destination & { packageVersion: string | null; packageVersionMismatch: boolean; skills: { name: string; state: InspectionState; mode: InstallMode | null; packaged: "current" | "outdated" | null }[] })[];
  copilotInstructions?: Awaited<ReturnType<typeof inspectInstructions>>;
  claudeAttribution?: Awaited<ReturnType<typeof inspectClaudeAttribution>>;
  hooks?: { target: string; state: HookState; config: string; script: string }[];
}> {
  const skills = await packagedSkills();
  const packaged = new Set(skills);
  const packageJson = JSON.parse(await readFile(path.join(PACKAGE_ROOT, "package.json"), "utf8")) as { version: string };
  const installations = [];
  const digests = new Map(await Promise.all(skills.map(async (name) => [name, await digestDirectory(path.join(SKILLS_ROOT, name))] as const)));
  for (const destination of destinations(options)) {
    const manifest = await readManifest(destination.directory);
    const states: { name: string; state: InspectionState; mode: InstallMode | null; packaged: "current" | "outdated" | null }[] = [];
    for (const name of skills) {
      const state = await currentState(destination.directory, name, manifest.skills[name]);
      const record = manifest.skills[name];
      states.push({ name, state: state.state, mode: record?.mode ?? null, packaged: record ? record.digest === digests.get(name) ? "current" : "outdated" : null });
    }
    for (const [name, record] of Object.entries(manifest.skills)) {
      if (!packaged.has(name)) states.push({ name, state: "stale" as const, mode: record.mode, packaged: null });
    }
    installations.push({ ...destination, packageVersion: manifest.packageVersion,
      packageVersionMismatch: manifest.packageVersion !== null && manifest.packageVersion !== packageJson.version,
      skills: states });
  }
  const copilotInstructions = (options.target === "copilot" || options.target === "all") && options.scope === "project"
    ? await inspectInstructions(options.project) : undefined;
  const hooks = options.scope === "project"
    ? await Promise.all(hookTargets(options.target).map((target) => inspectHooks(options.project, PACKAGE_ROOT, target, hookOptions(options))))
    : undefined;
  const claudeAttribution = includes(options, "claude") && !options.keepClaudeAttribution
    ? await inspectClaudeAttribution(options.scope === "user" ? homedir() : options.project) : undefined;
  return { packagedSkills: skills, currentPackageVersion: packageJson.version, installations,
    ...(claudeAttribution ? { claudeAttribution } : {}),
    ...(copilotInstructions ? { copilotInstructions } : {}), ...(hooks ? { hooks } : {}) };
}

async function validateCanonical(): Promise<string[]> {
  return validateSkills(SKILLS_ROOT, await packagedSkills());
}

const AGENTS: { value: Exclude<Target, "all" | "shared">; label: string }[] = [
  { value: "claude", label: "Claude Code" },
  { value: "copilot", label: "GitHub Copilot" },
  { value: "codex", label: "Codex" },
  { value: "cursor", label: "Cursor" },
  { value: "antigravity", label: "Google Antigravity" },
];

/** Ask which agents and which scope to install for. Returns null when the CLI should not prompt. */
async function chooseInteractively(options: Options): Promise<Options[] | null> {
  if (options.explicit || options.yes || options.json || !process.stdin.isTTY || !process.stdout.isTTY) return null;

  await banner(await packageVersion());
  intro("Install setup");
  const relative = (target: Target, scope: Scope): string => {
    const [destination] = destinations({ ...options, target, scope });
    const base = scope === "user" ? homedir() : options.project;
    return destination ? `${scope === "user" ? "~/" : "./"}${path.relative(base, destination.directory)}` : "";
  };

  const agents = await ask("Which agents do you want to install skills for?",
    AGENTS.map((agent) => ({ value: agent.value, label: agent.label, hint: relative(agent.value, "user") })),
    { multiple: true, initial: [] });
  const [scope] = await ask<Scope>("Where should they be installed?", [
    { value: "user", label: "Global", hint: "all your projects (home directory)" },
    { value: "project", label: "This project", hint: options.project },
  ]);

  const selected = AGENTS.map((agent) => agent.value).filter((value) => agents.includes(value));
  // Picking every agent uses the shared layout (.agents/skills + .claude/skills), exactly like --target all.
  const chosen = selected.length === AGENTS.length ? (["all"] as Target[]) : selected;
  const runs = chosen.map((target) => ({ ...options, target, scope: scope! }));

  // List the folders that will really be written, with every agent each folder serves.
  const folders = new Map<string, string[]>();
  for (const run of runs) {
    for (const destination of destinations(run)) {
      const base = run.scope === "user" ? homedir() : run.project;
      const shown = `${run.scope === "user" ? "~/" : "./"}${path.relative(base, destination.directory)}`;
      const names = run.target !== "all"
        ? [AGENTS.find((agent) => agent.value === run.target)!.label]
        : destination.target === "shared" ? ["Codex", "GitHub Copilot", "Cursor", "Google Antigravity"] : ["Claude Code"];
      folders.set(shown, [...(folders.get(shown) ?? []), ...names.filter((name) => !(folders.get(shown) ?? []).includes(name))]);
    }
  }
  const effects: string[] = [`${(await packagedSkills()).length} skills · ${scope === "user" ? "global" : "project"} scope`];
  for (const [folder, names] of folders) effects.push(`${folder} → ${names.join(", ")}`);
  if (scope === "project") effects.push("Also adds command-guard hooks" + (selected.includes("copilot") ? " and Copilot instructions" : ""));
  if (scope === "user" && selected.includes("claude") && !options.keepClaudeAttribution) effects.push("Also disables Claude commit/PR attribution in ~/.claude/settings.json");
  note(effects);
  const [proceed] = await ask("Install now?", [
    { value: true, label: "Yes" },
    { value: false, label: "No, cancel" },
  ]);
  if (!proceed) throw new WizardCancelled();

  return runs;
}

/** Run an install while capturing its per-skill log lines, so the spinner can stay on one row. */
async function installWithProgress(run: Options, label: string): Promise<string[]> {
  const captured: string[] = [];
  const original = console.log;
  const progress = spinner(`Installing for ${label}…`);
  console.log = (...args: unknown[]): void => {
    const line = args.map(String).join(" ");
    captured.push(line);
    const match = /^(install|replace)\s+.*[\\/]([^\\/]+)$/.exec(line);
    if (match) progress.update(`Installing for ${label} ${style.gray("· " + match[2])}`);
  };
  try {
    await installOrUpdate(run, "install");
  } catch (error) {
    console.log = original;
    progress.stop(`${label} failed`, false);
    throw error;
  }
  console.log = original;
  const count = new Set(captured.filter((line) => /^(install|replace)\s+\S*[\\/]/.test(line)).map((line) => line.split(/[\\/]/).pop())).size;
  progress.stop(`${label} ${style.gray(count ? `· ${count} skill${count === 1 ? "" : "s"} written` : "· already up to date")}`);
  return captured;
}

function countStates(skills: readonly { state: InspectionState }[]): Record<string, number> {
  return skills.reduce<Record<string, number>>((counts, entry) => {
    counts[entry.state] = (counts[entry.state] ?? 0) + 1;
    return counts;
  }, {});
}

async function main(): Promise<void> {
  try {
    const argv = process.argv.slice(2);
    if (argv.length === 1 && (argv[0] === "-h" || argv[0] === "--help")) {
      console.log(usage());
      return;
    }
    const interactive = argv.length === 0 && Boolean(process.stdin.isTTY && process.stdout.isTTY);
    const parsed = interactive ? { command: "install", options: parseArgs(["install"]).options } : parseArgs(argv);
    if (parsed.options.help || !parsed.command) {
      console.log(usage());
      return;
    }
    const commands = new Set<Command>(["install", "update", "list", "doctor", "uninstall", "git-hook"]);
    if (!commands.has(parsed.command as Command)) throw new Error(`unknown command: ${parsed.command}`);
    const command = parsed.command as Command;

    if (command === "git-hook") console.log(await installGitHook(parsed.options.project, PACKAGE_ROOT, parsed.options.dryRun));
    else if (command === "install" || command === "update") {
      const runs = command === "install" ? await chooseInteractively(parsed.options) : null;
      if (!runs) await installOrUpdate(parsed.options, command);
      else {
        for (const run of runs) {
          const label = run.target === "all" ? "all agents" : AGENTS.find((agent) => agent.value === run.target)?.label ?? run.target;
          await installWithProgress(run, label);
        }
        console.log(style.gray("│"));
        box("Installed", [
          `${style.green("✓")} ${runs[0]!.scope === "user" ? "Globally, for every project" : `In this project ${style.gray(runs[0]!.project)}`}`,
          `${style.green("✓")} Restart your agent to load the skills`,
          `${style.gray("›")} Verify with ${style.bold("npx dotnet-production-agent-skills doctor")}`,
        ]);
        outro(style.green("Happy shipping."));
      }
    }
    else if (command === "uninstall") await uninstall(parsed.options);
    else {
      const report = await inspect(parsed.options);
      const validationErrors = command === "doctor" ? await validateCanonical() : [];
      const unhealthy = report.installations.flatMap((entry) => entry.skills)
        .filter((entry) => entry.state !== "unchanged" || entry.packaged === "outdated");
      const instructionsUnhealthy = report.copilotInstructions && !["unchanged", "unmanaged"].includes(report.copilotInstructions.state);
      const hooksUnhealthy = report.hooks?.some((hook) => hook.state !== "unchanged") ?? false;
      const attributionUnhealthy = report.claudeAttribution && report.claudeAttribution.state !== "unchanged";
      const output = { ...report, validationErrors, healthy: validationErrors.length === 0 && unhealthy.length === 0 && !instructionsUnhealthy && !hooksUnhealthy && !attributionUnhealthy };
      if (parsed.options.json) console.log(JSON.stringify(output, null, 2));
      else {
        console.log(`Packaged skills (${report.packagedSkills.length}): ${report.packagedSkills.join(", ")}`);
        for (const installation of report.installations) {
          const summary = Object.entries(countStates(installation.skills))
            .map(([key, value]) => `${key}=${value}`).join(" ");
          console.log(`${installation.target.padEnd(7)} ${installation.directory} ${summary}`);
          if (installation.packageVersionMismatch) console.log(`  installed package version: ${installation.packageVersion}; current: ${report.currentPackageVersion}`);
          const outdated = installation.skills.filter((skill) => skill.packaged === "outdated");
          if (outdated.length) console.log(`  packaged updates: ${outdated.map((skill) => skill.name).join(", ")}`);
        }
        if (report.copilotInstructions) console.log(`Copilot instructions: ${report.copilotInstructions.state} ${report.copilotInstructions.path}`);
        if (report.claudeAttribution) console.log(`Claude attribution: ${report.claudeAttribution.state} ${report.claudeAttribution.path}`);
        report.hooks?.forEach((hook) => console.log(`${hook.target} hooks: ${hook.state} ${hook.config}`));
        validationErrors.forEach((error) => console.error(`error: ${error}`));
      }
      if (command === "doctor" && !output.healthy) process.exitCode = 1;
    }
  } catch (error) {
    if (error instanceof WizardCancelled) {
      outro("Cancelled. Nothing was changed.");
      process.exitCode = 130;
      return;
    }
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`error: ${detail}`);
    process.exitCode = 1;
  }
}

await main();
