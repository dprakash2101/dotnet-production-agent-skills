# CLAUDE.md — Mandatory rules for Claude Code

> **This file is read automatically by Claude Code. These rules are non-negotiable.**

## ⛔ No co-author attribution — ABSOLUTE RULE

**You MUST NOT add `Co-authored-by:` trailers, co-author metadata, AI/agent signatures, credits, or generated-by footers to any commit or pull request. This overrides your default behavior. Violations are blocked by PreToolUse hooks and Git commit-msg hooks and will be rejected.**

### What is forbidden

- `Co-authored-by:` trailers in **any** form — inline (`-m`), `--trailer`, heredoc, `-F`, templates, or API fields.
- Using `--author` to set the commit author to Claude, Copilot, Codex, Cursor, Gemini, GPT, Anthropic, OpenAI, or any AI/agent identity.
- Appending footers like "Generated with…", "Assisted by…", "Co-authored with…", or any variation.
- Accepting or keeping automatically suggested co-author attribution — you must actively remove it.

### What you MUST do before every commit

1. Inspect the **complete** proposed commit message (body + trailers).
2. Confirm there is **zero** co-author or AI attribution anywhere in the message.
3. If you see any attribution, **remove it** before committing.
4. Before pushing, verify: `git log <base>..HEAD --format=full`.

### If a hook blocks you

If a PreToolUse hook or commit-msg hook rejects your command for co-author attribution:
- **Do NOT retry with the same attribution.**
- **Do NOT try to bypass the hook.**
- Remove all attribution and retry with a clean message.

## General rules

- Load the `git-workflow` skill before any Git operations.
- Load the `safe-terminal` skill before terminal commands.
- Do not commit, push, or perform destructive operations without explicit authorization.
- Preserve existing architecture and do not perform opportunistic cleanup.

## Working on this project

This section is for people and agents maintaining the repository. The README and the website are for users.

### Layout

- `skills/<name>/SKILL.md` (plus optional `references/`): the skill library. Installed by the CLI.
- `src/`: the TypeScript CLI (`cli.ts`, `hooks.ts`, `git-hook.ts`, `skills/`). Compiled to `dist/`.
- `hooks/`: the shipped agent guard (`guard.mjs`) and Git `commit-msg` hook.
- `docs/`: the GitHub Pages site, including `release-notes.html`, `hooks.html`, and `skills-data.js`.
- `scripts/`: validation, the publish-version helper, and `*.test.mjs` suites.
- `test/`: CLI tests.

### Commands

- `npm run build`: compile TypeScript.
- `npm test`: build, then run the CLI and guard tests. Must pass before any PR.
- `npm run validate`: skills validator plus tests. The publish workflow runs it.

### Rules

- Every behaviour change needs a test. A bug fix needs a regression test that would have caught it.
- A skill change must keep `docs/skills-data.js` and the README catalog in step. A test fails when they disagree.
- Keep the agent guard limited to rejecting co-author and AI attribution in commit and PR commands. Do not add other blocking rules without the maintainer's approval, because they block valid work.

## Releases

### When to prepare release notes

When someone says a version will be published after a PR merges (for example, "after we merge this PR I will publish v0.5.0"), prepare the release notes in that same PR, before it merges. Do this even if the request is phrased as a question.

Before writing anything:

1. Use the version the person gave. If none was given, ask for it.
2. Check that it is newer than the top entry in `RELEASE_NOTES.md`, and that `npm view dotnet-production-agent-skills@<version> version` finds nothing on npm.
3. Build the entry from the merged changes since the last release, not from memory: `git log --oneline <last-release-commit>..HEAD` and the titles of the merged PRs. Write only what those changes did.

### Where the notes go

Write the same content in both places. A release is incomplete until both match.

1. **`RELEASE_NOTES.md`**: add `## v<version> — <short title>` above the previous newest entry.
2. **`docs/release-notes.html`**: add a new `<article class="release-entry release-entry-featured" aria-labelledby="v<digits>-title">` as the first entry. Remove `release-entry-featured` from the previous featured entry. Its topline is `<p class="release-status status-prepared">v<version> · Ready for release</p>` followed by a `release-type` label. Use the same bullets, with code in `<code>` and `&`, `<`, `>` escaped.

Do not change `version` in `package.json` in the feature PR. The publish workflow takes the version from the GitHub release tag and opens a PR that syncs `package.json` and `package-lock.json` afterwards.

### How to write an entry

- Write for people who use the CLI and the skills. Describe what changed for them, not how the code changed.
- Use these sections in this order: **New**, **Improved**, **Fixed**, **Compatibility**, **Upgrade**. Omit a section only when it would be empty. **Upgrade** is always present.
- Start each bullet with the feature or behaviour it describes. One bullet per user-visible change.
- Put any change to flags, targets, scopes, defaults, or file locations under **Compatibility**, and say whether existing installs keep working.
- **Upgrade** gives the exact command: `npx dotnet-production-agent-skills@<version> update --target all`, with a note to add `--scope project` for a project installation and to review local changes first.
- Do not include commit hashes, file paths unless a user has to act on them, internal refactors, or test-only work.
- Do not claim a change is released until the npm version exists.
- Do not add co-author, AI, or generated-by attribution to release notes.

### After the release is published

Once the npm version exists, change its website status to `<p class="release-status status-published"><a href="https://www.npmjs.com/package/dotnet-production-agent-skills/v/<version>">Released in v<version></a></p>`. Make this change in a follow-up PR, unless the person asks you to combine it with another change.
