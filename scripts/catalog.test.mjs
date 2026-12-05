import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import YAML from 'yaml';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillNames = readdirSync(path.join(root, 'skills'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();

function catalog() {
  const sandbox = { window: {} };
  vm.runInNewContext(readFileSync(path.join(root, 'docs/skills-data.js'), 'utf8'), sandbox);
  return JSON.parse(JSON.stringify(sandbox.window.SKILLS_DATA));
}

function frontmatterDescription(name) {
  const text = readFileSync(path.join(root, 'skills', name, 'SKILL.md'), 'utf8');
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  return String(YAML.parse(match?.[1] ?? '')?.description ?? '').trim();
}

test('docs catalog lists exactly the packaged skills', () => {
  const ids = catalog().map((skill) => skill.id).sort();
  assert.deepEqual(ids, skillNames, 'docs/skills-data.js is out of sync with skills/');
  for (const skill of catalog()) assert.equal(skill.name, skill.id);
});

test('docs catalog references match the files on disk', () => {
  for (const skill of catalog()) {
    const directory = path.join(root, 'skills', skill.id, 'references');
    const actual = existsSync(directory) ? readdirSync(directory).sort() : [];
    const declared = (skill.references ?? []).map((reference) => path.basename(typeof reference === 'string' ? reference : reference.file ?? reference.path ?? reference.name ?? '')).sort();
    assert.equal(Boolean(skill.hasReferences), actual.length > 0, `${skill.id}: hasReferences`);
    if (declared.length) assert.deepEqual(declared, actual, `${skill.id}: references`);
  }
});

test('README catalog links every packaged skill', () => {
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  for (const name of skillNames) assert.match(readme, new RegExp(`\\(skills/${name}/SKILL\\.md\\)`), `${name} missing from README`);
});

test('skills declare a description so hosts can select them', () => {
  for (const name of skillNames) assert.ok(frontmatterDescription(name).length >= 20, `${name}: description too short`);
});
