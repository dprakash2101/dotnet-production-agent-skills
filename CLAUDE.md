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
