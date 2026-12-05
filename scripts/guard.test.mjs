import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const guard = fileURLToPath(new URL('../hooks/guard.mjs', import.meta.url));
function decide(command) {
  const result = spawnSync(process.execPath, [guard, 'copilot'], {
    input: JSON.stringify({toolName: 'bash', toolArgs: {command}}), encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout).permissionDecision;
}
test('guard catches common destructive command variants', () => {
  for (const command of ['git -C /repo push --force origin main', 'git reset HEAD --hard', 'rm -fr /', 'rm -rf "$HOME"', 'head .env']) {
    assert.equal(decide(command), 'deny', command);
  }
});
test('guard blocks PowerShell broad paths with reordered flags and quoting', () => {
  for (const target of ['$HOME', '~', '/', '$env:USERPROFILE']) {
    for (const command of [`Remove-Item -Recurse -Force ${target}`, `Remove-Item '${target}' -Force -Recurse`]) {
      assert.equal(decide(command), 'deny', command);
    }
  }
  assert.equal(decide('Remove-Item -Recurse -Force ./build'), 'allow');
});
test('guard permits ordinary commands and example environment files', () => {
  for (const command of ['git -C /repo status', 'dotnet test', 'cat .env.example']) assert.equal(decide(command), 'allow', command);
});
test('guard decodes JSON string tool arguments', () => {
  const result = spawnSync(process.execPath, [guard, 'copilot'], {input: JSON.stringify({toolName:'bash', toolArgs: JSON.stringify({command:'git reset --hard'})}), encoding:'utf8'});
  assert.equal(JSON.parse(result.stdout).permissionDecision, 'deny');
});

test('Claude guard rejects co-author attribution in commit and PR commands', () => {
  for (const command of [
    'git commit -m "Fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>"',
    'git -C "/work/repo" commit --trailer "co-authored-by: Claude <noreply@anthropic.com>"',
    "git commit -F - <<'EOF'\nFix\n\nCO-AUTHORED-BY: Claude <noreply@anthropic.com>\nEOF",
    'gh pr create --body "Fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>"',
    'gh pr edit 1 --body "Co-authored-by: Claude <noreply@anthropic.com>"',
  ]) {
    const result = spawnSync(process.execPath, [guard, 'claude'], {
      input: JSON.stringify({tool_name: 'Bash', tool_input: {command}}), encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout).hookSpecificOutput;
    assert.equal(output.permissionDecision, 'deny', command);
    assert.match(output.permissionDecisionReason, /co-author/i);
  }
  for (const command of ['git commit -m "Fix"', 'gh pr create --body "Fix"', 'rg "Co-authored-by:" .', 'git log --grep="Co-authored-by:"']) {
    assert.equal(decide(command), 'allow', command);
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
  // Human authors must be allowed
  for (const command of [
    'git commit -m "Fix" --author="Dev Prakash <dev@example.com>"',
    'git commit -m "Fix" --author "John Doe <john@example.com>"',
  ]) {
    assert.equal(decide(command), 'allow', command);
  }
});

import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

function verdict(host, command, cwd) {
  const payload = host === 'claude' ? {tool_name: 'Bash', tool_input: {command}, cwd}
    : host === 'cursor' ? {tool_name: 'Shell', tool_input: {command}, cwd} : {toolName: 'bash', toolArgs: {command}, cwd};
  const result = spawnSync(process.execPath, [guard, host], {input: JSON.stringify(payload), encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout);
  return out.hookSpecificOutput?.permissionDecision ?? out.permissionDecision ?? out.permission ?? 'allow';
}

test('force push: protected branches are denied, lease on feature branches is allowed, plain force asks', () => {
  for (const command of ['git push --force origin main', 'git push origin +main', 'git push -f origin master', 'git push origin HEAD:refs/heads/main --force-with-lease', 'git push origin --delete main', 'git push origin :release/1.0', 'git push --mirror']) {
    assert.equal(verdict('claude', command), 'deny', command);
  }
  for (const command of ['git push --force-with-lease origin feature/x', 'git push origin feature/x --force-with-lease=feature/x:abc', 'git push origin feature/x', 'git push -u origin my-f']) {
    assert.equal(verdict('claude', command), 'allow', command);
  }
  for (const command of ['git push --force origin feature/x', 'git push -fu origin feature/x', 'git push origin +feature/x']) {
    assert.equal(verdict('claude', command), 'ask', command);
    assert.equal(verdict('cursor', command), 'ask', command);
    assert.equal(verdict('copilot', command), 'deny', command);
  }
});

test('force push policy file lets a human allow specific branches', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'guard-policy-'));
  mkdirSync(path.join(root, '.agent-guardrails'));
  writeFileSync(path.join(root, '.agent-guardrails/policy.json'), JSON.stringify({allowForcePush: ['feature/*', 'main'], protectedBranches: ['staging']}));
  assert.equal(verdict('copilot', 'git push --force origin feature/x', root), 'allow');
  assert.equal(verdict('copilot', 'git push --force origin main', root), 'allow');
  assert.equal(verdict('copilot', 'git push --force origin staging', root), 'deny');
});

test('guard understands quoting, separators, wrappers and nested shells', () => {
  for (const command of [
    'echo hi && git push origin +main', 'sudo git push -f origin main', "bash -c 'git push --force origin master'", 'env FOO=1 git push --force origin main',
    'git commit -m ok; git push -f origin main', 'echo $(git push -f origin main)', 'eval "git push -f origin main"', '/usr/bin/git push -f origin main',
    'rm -rf ~/', 'rm -rf /*', 'rm -r --force "$HOME"', 'sh -c "rm -rf /"', 'cat < .env', 'grep KEY .env.production', 'cat "./secrets/id_rsa"',
  ]) assert.equal(verdict('copilot', command), 'deny', command);
  for (const command of [
    'git commit -m "docs: explain git reset --hard and git push --force"', 'echo "git push -f origin main"', "git commit -F - <<'EOF'\nnotes: git reset --hard\nEOF",
    'rm -rf ./bin ./obj', 'rm -rf /tmp/build', 'cat .env.example', 'git push origin feature-f', 'git clean -nd', 'git branch -d topic',
  ]) assert.equal(verdict('copilot', command), 'allow', command);
});

test('destructive git operations ask on hosts with prompts and deny elsewhere', () => {
  for (const command of ['git reset --hard HEAD~1', 'git clean -fd', 'git branch -D topic', 'git -C /repo reset --hard']) {
    assert.equal(verdict('claude', command), 'ask', command);
    assert.equal(verdict('copilot', command), 'deny', command);
  }
});

test('AI generated-by footers are rejected in commits and pull requests', () => {
  for (const command of [
    'git commit -m "Fix\n\nGenerated with Claude Code"', 'gh pr create --body "Done\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)"',
    'git commit -m "Fix" -m "Assisted-by: Copilot"', 'git commit -m "Fix\n\nCo-Authored-By: Claude Sonnet <noreply@anthropic.com>"',
  ]) assert.equal(verdict('claude', command), 'deny', command);
  for (const command of ['git commit -m "Use generated code from the OpenAPI spec"', 'git commit -m "Document how cursor pagination works"']) {
    assert.equal(verdict('claude', command), 'allow', command);
  }
});

test('guard fails closed on invalid input', () => {
  const result = spawnSync(process.execPath, [guard, 'claude'], {input: 'not json', encoding: 'utf8'});
  assert.equal(result.status, 2);
});
