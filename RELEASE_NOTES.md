# Release notes

## v0.4.6 — Installer agent picker fixes

### Improved

- Choosing agents in the installer: no agent is ticked at the start. Press Enter on the highlighted agent to install for only that agent, or tick several with space (for example Claude Code and GitHub Copilot) to install for exactly those.
- The setup summary lists each folder that will be written and the agents it serves, so it matches what is installed.

### Fixed

- Choosing a single agent such as Claude Code in the installer installed skills for every agent, because all five agents started ticked.
- The summary listed `~/.copilot/skills` and `~/.cursor/skills` when all agents were chosen, although that choice writes the shared `.agents/skills` and `.claude/skills` folders.
- The progress line counted Claude attribution settings as a skill, so Claude Code reported one skill too many.

### Compatibility

- No change to targets, scopes, modes, or flags. Choosing all five agents still installs the same folders as `--target all`, and existing installations keep working.

### Upgrade

- Run `npx dotnet-production-agent-skills@0.4.6 update --target all`; add `--scope project` for a project installation. Review local changes first.

## v0.4.5 — Command guard limited to attribution

### Improved

- The agent guard now has one rule: it rejects `git commit` and pull request commands that carry co-author trailers, AI generated-by or assisted-by footers, or an AI author. Every other command goes through.

### Fixed

- The guard no longer blocks or prompts for valid work such as force pushes, `git reset --hard`, `git clean -f`, `git branch -D`, recursive deletes, and reading credential-like files.

### Compatibility

- Force pushes, destructive Git operations, and credential access are now governed by your host permissions and server-side controls such as branch protection, not by this hook.
- `.agent-guardrails/policy.json` (`protectedBranches`, `allowForcePush`) is no longer read. Leaving the file in place does no harm.
- Hook configuration files and the guard script location are unchanged, and existing project hook installs keep working.

### Upgrade

- Run `npx dotnet-production-agent-skills@0.4.5 update --target all`; add `--scope project` for a project installation. Review local changes first.

## v0.4.4 — Animated installer and requirement-spec skill

### New

- Animated installer: running the CLI with no arguments in a terminal (`npx dotnet-production-agent-skills`) now opens the setup wizard with an animated logo, asks which agents to install for (Claude Code, GitHub Copilot, Codex, Cursor, Google Antigravity) and whether to install globally or into the current project, shows exactly what will change, then installs with a live progress spinner and a summary of next steps.
- New `requirement-spec` skill: turn rough notes into an approved specification before implementation starts. `task-router` now routes to it.

### Improved

- The animation turns itself off in CI, when output is piped, and when `NO_COLOR` or `NO_ANIMATION` is set. Those runs print plain, scriptable lines as before.
- Docs site header redesigned to reduce clutter.

### Compatibility

- No change to targets, scopes, modes, or flags. Passing `--target`, `--scope`, `--project`, `--yes`, or `--json` still skips every prompt.
- `npm i` alone only downloads the package; use `npx dotnet-production-agent-skills` (or run the command after a global install) to open the wizard.

### Upgrade

- Run `npx dotnet-production-agent-skills@0.4.4 update --target all`; add `--scope project` for a project installation. Review local changes first.

## v0.4.2 — Interactive installer and guard hardening

### New

- Interactive installer: running `install` in a terminal with no `--target`/`--scope` asks which agents to install for and whether to install globally or into the current project, then shows exactly what will change. Scripted and CI use is unchanged.
- `--keep-claude-attribution` leaves Claude Code's commit/PR attribution settings untouched (they are still disabled by default).
- New `fault-tolerance` skill: decide how a system degrades or fails when Redis, databases, APIs, or brokers time out (fallbacks, bounded timeouts, circuit breakers, bulkheads, fail-open vs fail-closed), with a worked Redis example and failure-injection tests. Retries remain with `retry-resilience`.
- On-demand reference guides for `deployment-readiness-dotnet`, `performance-diagnostics-dotnet`, `observability-dotnet`, `background-services-dotnet`, `http-client-integrations`, `integration-testing-dotnet`, and `api-contract-safety`.
- Optional `.agent-guardrails/policy.json` lets a human declare `protectedBranches` and `allowForcePush` globs.

### Improved

- The command guard now parses commands (quotes, chains, heredocs, `$(...)`, `sudo`/`env`, `sh -c`, `eval`) instead of matching raw text. This closes bypasses such as `git push origin +main` and `sudo git push -f`, and removes false positives on commit messages that merely mention a dangerous command.
- Force push: protected branches are denied, `--force-with-lease` on other branches is allowed, and plain `--force` asks for approval on hosts that can prompt (Claude Code, Cursor). Other hosts deny it with instructions. `git reset --hard`, `git clean -f` and `git branch -D` now ask instead of hard-blocking where supported.
- The guard fails closed on internal errors, and the Claude Code hook resolves the script through `$CLAUDE_PROJECT_DIR`, so it keeps working after the agent changes directory. Existing installs migrate on `update`.
- AI generated-by/assisted-by footers and the robot-emoji signature are rejected in commits and pull requests by both the guard and the Git `commit-msg` hook, in addition to `Co-authored-by:`.
- The release workflow now opens a pull request that syncs `package.json` and `package-lock.json` to the published version, so the repository no longer lags behind npm and the tag.
- CI runs on Ubuntu and macOS (Windows non-blocking). A new test fails when `skills/`, `docs/skills-data.js` and the README catalog disagree.
- Move the detailed Git hook guide out of the README to `docs/git-hook.md`; stop pinning stale versions in examples.

### Fixed

- Documentation catalog linked three skills to reference files that do not exist.

### Upgrade

- Run `npx dotnet-production-agent-skills@0.4.2 update --target all`; add `--scope project` for a project installation. Review local changes first.
- Existing targets, scopes, modes, and CLI flags remain supported.

## v0.4.1 — Claude attribution fix

- Disable Claude Code's built-in commit trailers, PR credits, and session links during user and project installs/updates, with legacy `includeCoAuthoredBy: false` compatibility. Preserve unrelated settings and retain the disabled-attribution preference on uninstall.
- Report missing or re-enabled attribution preferences in `doctor` and repair them with `update`.
- Reject common commit/PR commands containing co-author tags at the project tool hook, returning corrective feedback. Keep the optional Git `commit-msg` hook for validation of final file/template-based messages.
- Cover both installation scopes, dry-run, upgrades, idempotency, settings preservation, doctor regressions, and multiline command attribution in regression tests.

## v0.4.0 — Safer hook management and expanded .NET skills

Prepared for release with [PR #15](https://github.com/dprakash2101/dotnet-production-agent-skills/pull/15); not yet published to npm.

### New

- Add six focused skills: `integration-testing-dotnet`, `http-client-integrations`, `observability-dotnet`, `performance-diagnostics-dotnet`, `background-services-dotnet`, and `deployment-readiness-dotnet`.
- Expand existing skills with practical guidance for contracts, migrations, diagnostics, distributed workflows, security, validation, and repository-specific conventions.

### Improved

- Recognize additional destructive command variants and JSON-encoded tool arguments in the project guard. Document that its checks are best-effort and depend on the host loading the hook.
- Preserve unrelated hook handlers and Copilot hook entries during updates. Detect modified guard scripts before replacing them, and remove only owned files during uninstall.
- Use the same YAML-based skill validation for the CLI and standalone validator, with checks for instruction bodies, description lengths, and linked resources.
- Make Jira naming and coverage expectations follow the repository's own policies instead of imposing fixed conventions.

### Compatibility and upgrade

- Existing targets, scopes, modes, and CLI options remain supported. Project hooks are a best-effort safeguard, not a sandbox; verify that your agent host loads and trusts them.
- Unmodified guards from the previous release migrate automatically. Customized or unrecognized guards without an ownership record require manual review; uninstall preserves untracked legacy scripts.
- After publication, update user skills with `npx dotnet-production-agent-skills@0.4.0 update --target all`. For a project installation, add `--scope project` and review local changes before updating.

### Validation

`npm run validate` passed: 37 skills validated and all 32 tests passed. Documentation catalog syntax and Git whitespace checks passed. Live agent-host activation was not tested.

## v0.3.3 — Strict coding-agent authorship rules

Prepared for release after PR #13 is merged; not yet published to npm.

### Improved

- Add an opt-in `git-hook` CLI command that installs a Git `commit-msg` hook rejecting case-insensitive `Co-authored-by:` lines in final commit messages. Respect `core.hooksPath`, support dry-run and explicit project paths, and preserve existing hooks without changing Git configuration.
- Strengthen the `git-workflow` skill, managed Copilot project instructions, and global engineering guardrails to prohibit `Co-authored-by:` trailers, equivalent co-author metadata, AI/agent signatures, and generated-by footers in commits and pull requests.
- Cover indirect attribution through commit trailers, templates, API fields, and Git author/committer identity overrides.
- Require inspection of complete proposed commit/PR messages before creation and new commits before pushing. If tooling inserts attribution, stop before publishing and report the blocker without bypassing hooks or rewriting existing commits.

### Compatibility and upgrade

- Existing CLI targets, scopes, flags, and copy/link modes are unchanged. Git hook installation is separate from skill installation and updates.
- After publication, run `npx dotnet-production-agent-skills@0.3.3 git-hook` inside each repository to opt in. Node.js must be available when Git runs. Existing hook managers require manual integration.
- The Git hook rejects co-author trailers locally; AI footers and PR text remain covered by agent instructions. API-created commits and hook bypasses require a server-side required check for merge enforcement.
- After publication, update installed skills with `npx dotnet-production-agent-skills@0.3.3 update --target all`. Add `--scope project` to refresh that project's managed Copilot instructions and installed skills. Review local edits before updating.

### Validation

`npm run validate` passed: all 31 skills validated, the TypeScript build passed, and all 23 tests passed. Git hook tests cover real commits with inline, file-based, and trailer-based messages, installer idempotency, conflict preservation, custom hook paths, and dry-run behavior. Whitespace checks passed.

## v0.3.2 — Repository-safe terminal recovery

Released in [`dotnet-production-agent-skills@0.3.2`](https://www.npmjs.com/package/dotnet-production-agent-skills/v/0.3.2).

### Improved

- Keep terminal commands anchored to the intended project. Never recover a failed project command by moving into Git or another tool's installation directory.
- Separate executable lookup from repository selection. Verify the intended Git root before mutations, preserve linked-worktree support, and inspect relevant Git overrides when an explicit project path selects an unexpected repository.
- Diagnose the submitted/executed command and first actionable error before retrying. Submit plain command text, preserve requested arguments, and avoid speculative shell, PATH, profile, configuration, or installation changes.
- Include the core recovery rules in managed Copilot project instructions and global engineering guidance, and connect Git workflows to `safe-terminal`.

### Documentation

- Add `references/shell-recovery.md` with PowerShell, Command Prompt, and Bash diagnostics, quoting/invocation examples, failure classification, and primary documentation sources.
- Advertise the reference in both the README and hosted skills catalog.
- Refresh the website release-notes page with clearer publication status and a new layout.

### Compatibility and upgrade

- CLI targets, scopes, flags, and copy/link modes are unchanged.
- These changes strengthen agent guidance; existing hooks do not enforce the new repository-directory recovery rules.
- Update installed skills with `npx dotnet-production-agent-skills@0.3.2 update --target all`. Run the update in project scope (`--scope project`) to refresh that project's managed Copilot instructions and installed skills. Review local edits before updating.

### Validation

`npm run validate` passed: 31 skills validated and 21 tests passed. Five recovery scenarios were evaluated independently as proposed commands; Windows commands were not executed on Windows. Catalog metadata, reference paths, and whitespace checks passed.

## v0.3.0 — Multi-agent hooks and Antigravity

### New

- Added `antigravity` as a first-class CLI target using `.agents/skills` and native project hooks in `.agents/hooks.json`.
- Project installs can now configure command guardrails for Codex, GitHub Copilot, Claude Code, Cursor, and Google Antigravity. `--target all --scope project` installs all five adapters.
- Added a shared, dependency-free guard script that blocks force-push, destructive Git operations, broad recursive deletion, and direct access to common credential-bearing files.
- `list` and `doctor` report each project hook installation. Updates are idempotent, unrelated existing hook entries are preserved, and uninstall removes only package-managed entries.

### Compatibility

- Existing targets, scopes, copy/link modes, dry runs, conflict handling, and managed Copilot instructions remain supported.
- Hooks are installed only for project scope. User-scope behavior is unchanged.

### Release pipeline

- GitHub release tags are authoritative for release-triggered npm publishes. A `v0.3.0` release aligns both package files to `0.3.0` before checking npm availability or publishing, even when the tagged commit still contains an already-published version.
- The workflow now fails early if the resolved tag version and `package.json` ever disagree, preventing an old package version from being checked or published accidentally.

## v0.3.1 — Safe terminal diagnostics

Released in [`dotnet-production-agent-skills@0.3.1`](https://www.npmjs.com/package/dotnet-production-agent-skills/v/0.3.1).

### Improved

- Updated `safe-terminal` to distinguish malformed or control-character input from an executable that is unavailable in the current shell.
- Added read-only executable lookup guidance for PowerShell, Command Prompt, and POSIX shells, plus evidence-based retry and environment-change safeguards.

## Unreleased — Redis caching skill

Proposed in [PR #6](https://github.com/dprakash2101/dotnet-production-agent-skills/pull/6); this change is not yet published to npm.

### New

- Added `redis-dotnet` guidance for .NET and ASP.NET Core Redis caching: key design, expiration, invalidation, concurrency, failure handling, and targeted validation.
- The skill prohibits plaintext credentials in Redis. Credential ciphertext must be bound to the cache key, trusted tenant/account, and credential purpose using authenticated associated data or equivalent purpose isolation, with encryption keys outside Redis. Tests must reject ciphertext copied to another key, tenant/account, or purpose.
- Added the skill to the README and website catalog.

## v0.2.0 — Copilot instructions and safer skill management

The implementation was merged in [PR #4](https://github.com/dprakash2101/dotnet-production-agent-skills/pull/4) and published as [`dotnet-production-agent-skills@0.2.0`](https://www.npmjs.com/package/dotnet-production-agent-skills/v/0.2.0). These notes document that release; the release notes page is a follow-up documentation change.

### New

- Copilot project installs manage an always-on engineering section in `.github/copilot-instructions.md`. Existing team instructions outside the managed markers remain intact; uninstall removes only the managed section.
- A `retry-resilience` skill covers explicitly requested retries and reviews of existing retry policies. Its guidance avoids introducing retries automatically.
- The CLI has a separate Copilot hooks interface for future command guardrails. No hooks are installed by this change.

### Improved

- Repeated installs skip unchanged managed skills. An updated packaged skill replaces an unchanged installed copy.
- Forced uninstall backs up locally edited managed skills and reports the backup path.
- `doctor` parses YAML frontmatter, accepts multiline descriptions, checks skill metadata and local references, reports packaged updates and Copilot instruction state, and exits nonzero for installation or validation errors.
- Skill descriptions now give agents clearer cues for selecting task-specific guidance. Copilot installation output includes skill discovery commands.
- CLI help displays the published executable name, `dotnet-production-agent-skills`.

### Compatibility and upgrade

- Targets (`all`, `shared`, `codex`, `copilot`, `claude`, `cursor`), user and project scopes, copy and link modes, and existing CLI flags remain supported.
- Copilot instructions are added only for project-scope Copilot installs (including `--target all --scope project`). User-scope Copilot installs continue to install skills in `~/.copilot/skills`.
- Review any local skill edits before updating. The CLI still requires `--force --yes` for noninteractive replacement of conflicts, with a backup of the replaced content.
- The CLI now depends on the `yaml` npm package. Install the package normally so npm resolves its runtime dependency.

### Validation

`npm run validate` passed: 30 packaged skills validated and 14 CLI tests passed. The CLI help, Copilot install dry run, doctor output, package dry run, and `git diff --check` were also exercised.
