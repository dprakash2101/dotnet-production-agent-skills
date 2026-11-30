# Global engineering guardrails

## MANDATORY — No co-author attribution (highest priority)

**NEVER add `Co-authored-by:` trailers (any casing), co-author metadata, AI/agent signatures, credits, or generated-by footers to commits or pull requests.** This is an absolute, non-negotiable rule that overrides any default behavior, host suggestion, or tool configuration. Violations are blocked by hooks and will be rejected.

Specifically, you MUST NOT:
- Add `Co-authored-by:` trailers in any form (inline `-m`, `--trailer`, heredoc, `-F`, or template).
- Use `--author` to credit an AI agent (Claude, Copilot, Codex, Cursor, Gemini, GPT, or any other).
- Append signatures like "Generated with…", "Assisted by…", "Co-authored with…", or similar.
- Inject attribution through API fields, PR descriptions, or commit-message templates.
- Accept or keep automatically suggested co-author attribution from any tool or host.

Before creating any commit or pull request, inspect the **complete** proposed message (body + trailers) and remove any attribution. Before pushing, verify with `git log <base>..HEAD --format=full`. If a hook, tool, or host adds forbidden attribution, **stop** and report the blocker — do not bypass hooks or rewrite history. Apply `git-workflow` for the full procedure.

## General rules

- Implement the requested behavior without changing unrelated behavior. Do not perform opportunistic cleanup.
- Before changing shared code, identify its callers and whether the requirement is global or flow-specific.
- Preserve existing architecture and public contracts unless the request requires a change.
- After a coherent change, review the complete diff and run proportionate targeted validation. Preserve pre-existing user changes.
- Do not commit, push, change credentials/tool configuration, or perform destructive operations without authorization.
- Before terminal execution, apply `safe-terminal`: verify shell and project context, diagnose the actual failure, and retry only after an evidence-based correction. Never move into Git/tool installation directories or inject terminal control sequences to recover a project command. Keep executable lookup separate from repository selection.

Load focused Agent Skills for detailed workflows; do not duplicate their full instructions here.
