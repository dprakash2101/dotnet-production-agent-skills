import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const guard = fileURLToPath(new URL('../hooks/guard.mjs', import.meta.url));

function run(host, payload) {
  const result = spawnSync(process.execPath, [guard, host], { input: JSON.stringify(payload), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function decide(command) {
  const out = run('copilot', { toolName: 'bash', toolArgs: { command } });
  return out.permissionDecision ?? 'allow';
}

function claudeDecision(command) {
  const out = run('claude', { tool_name: 'Bash', tool_input: { command } });
  return out.hookSpecificOutput?.permissionDecision ?? 'allow';
}

test('Claude guard rejects co-author attribution in commit and PR commands', () => {
  for (const command of [
    'git commit -m "Fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>"',
    'git -C "/work/repo" commit --trailer "co-authored-by: Claude <noreply@anthropic.com>"',
    "git commit -F - <<'EOF'\nFix\n\nCO-AUTHORED-BY: Claude <noreply@anthropic.com>\nEOF",
    'gh pr create --body "Fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>"',
    'gh pr edit 1 --body "Co-authored-by: Claude <noreply@anthropic.com>"',
  ]) {
    const out = run('claude', { tool_name: 'Bash', tool_input: { command } });
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny', command);
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /co-author/i);
  }
});

test('guard blocks --author with AI agent identities', () => {
  for (const command of [
    'git commit -m "Fix" --author="Claude <noreply@anthropic.com>"',
    'git commit -m "Fix" --author "Copilot <copilot@github.com>"',
    'git commit -m "Fix" --author="Codex <codex@openai.com>"',
    'git commit -m "Fix" --author "Cursor <cursor@cursor.sh>"',
    'git commit -m "Fix" --author="GPT <gpt@openai.com>"',
    'git commit -m "Fix" --author="Gemini <gemini@google.com>"',
    'git commit -m "Fix" --author "Anthropic <agent@anthropic.com>"',
    'git commit -m "Fix" --author="OpenAI <agent@openai.com>"',
    'git commit -m "Fix" --author "AI Agent <agent@example.com>"',
  ]) {
    assert.equal(decide(command), 'deny', command);
  }
  for (const command of [
    'git commit -m "Fix" --author="Dev Prakash <dev@example.com>"',
    'git commit -m "Fix" --author "John Doe <john@example.com>"',
  ]) {
    assert.equal(decide(command), 'allow', command);
  }
});

test('AI generated-by footers are rejected in commits and pull requests', () => {
  for (const command of [
    'git commit -m "Fix\n\nGenerated with Claude Code"',
    'gh pr create --body "Done\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)"',
    'git commit -m "Fix" -m "Assisted-by: Copilot"',
    'git commit -m "Fix\n\nCo-Authored-By: Claude Sonnet <noreply@anthropic.com>"',
  ]) assert.equal(claudeDecision(command), 'deny', command);
  for (const command of ['git commit -m "Use generated code from the OpenAPI spec"', 'git commit -m "Document how cursor pagination works"']) {
    assert.equal(claudeDecision(command), 'allow', command);
  }
});

test('attribution is only checked on commit and PR commands', () => {
  for (const command of ['git log --grep="Co-authored-by:"', 'rg "Co-authored-by:" .', 'echo "Co-Authored-By: Claude"']) {
    assert.equal(decide(command), 'allow', command);
  }
});

test('guard no longer blocks ordinary commands, including replace operations and force pushes', () => {
  for (const command of [
    'git -C /repo status',
    'dotnet test',
    'git commit -m "Fix"',
    'gh pr create --body "Fix"',
    'git push --force origin main',
    'git reset --hard HEAD~1',
    'git clean -fd',
    'rm -rf build',
    'rm -rf "$HOME"',
    'sed -i "s/old/new/" file.txt',
    'grep -rn "replace" src',
    'cat .env',
    'git commit -m "Replace the helper and rename the file"',
  ]) {
    assert.equal(decide(command), 'allow', command);
    assert.equal(claudeDecision(command), 'allow', command);
  }
});

test('deny responses use the host-specific shape', () => {
  const command = 'git commit -m "Fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>"';
  assert.equal(run('cursor', { tool_name: 'Shell', tool_input: { command } }).permission, 'deny');
  assert.equal(run('antigravity', { toolCall: { name: 'run_command', args: { CommandLine: command } } }).decision, 'deny');
  assert.equal(run('copilot', { toolName: 'bash', toolArgs: { command } }).permissionDecision, 'deny');
  assert.equal(run('cursor', { tool_name: 'Shell', tool_input: { command: 'git commit -m "Fix"' } }).permission, 'allow');
});

test('guard decodes JSON string tool arguments', () => {
  const out = run('copilot', { toolName: 'bash', toolArgs: JSON.stringify({ command: 'git commit -m "Fix\n\nCo-Authored-By: Claude"' }) });
  assert.equal(out.permissionDecision, 'deny');
});

test('guard fails closed on invalid input', () => {
  const result = spawnSync(process.execPath, [guard, 'claude'], { input: 'not json', encoding: 'utf8' });
  assert.equal(result.status, 2);
});
