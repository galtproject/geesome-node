import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {validateGraph, validateRoadmap} from '@microwavedev/app-master/planning';
import {checkHistory} from './history.mjs';

const sections = [
  'client-release-production-validation',
  'activitypub-bluesky-live-interop-smoke',
  'browser-first-chat-e2ee',
  'api-security-remaining',
  'static-site-settings-delivery',
  'content-serving-cpu-attribution',
  'runtime-dependency-followups',
  'media-content-views-uploads',
  'group-thread-feed-evolution',
  'social-backup-import',
  'local-social-publishing',
  'production-storage-database-tuning',
  'open-issue-reconciliation',
  'deferred-protocol-epics',
  'creator-membership-cutover',
  'site-presentation-editor'
];

function todo(...args) {
  return execFileSync(process.execPath, ['check/todoSectionContext.ts', ...args], {encoding: 'utf8', stdio: 'pipe'});
}

test('each active TODO marker returns its own complete context', () => {
  const ids = [...todo('--list').matchAll(/^- (\S+) /gm)].map(match => match[1]);
  assert.deepEqual(ids, sections);
  const markdown = readFileSync('docs/todo.md', 'utf8').replace(/\r\n/g, '\n');
  for (const id of ids) {
    const content = markdown.split(`<!-- todo-section: ${id} -->`)[1].split('<!-- /todo-section -->')[0].trim();
    assert.match(content, /^## /m);
    assert.ok(todo(id).trimEnd().endsWith('\n\n' + content));
  }
  assert.doesNotMatch(todo(sections[0]), /^## Current Priority$/m);
});

test('missing first closing marker reproduces nested section failure', t => {
  const directory = mkdtempSync(join(tmpdir(), 'todo-'));
  t.after(() => rmSync(directory, {recursive: true}));
  const file = join(directory, 'broken.md');
  writeFileSync(file, readFileSync('docs/todo.md', 'utf8').replace('<!-- /todo-section -->', ''));
  assert.throws(() => todo('--file', file, '--list'), /Nested todo-section marker/);
});

test('backlog audit waits for bootstrap and each committed plan has one link', () => {
  const {items} = validateRoadmap();
  assert.equal(items.find(item => item.id === 'planning-core')?.plan, 'plans/planning-core.json');
  assert.deepEqual(items.find(item => item.id === 'backlog-audit')?.dependsOn, ['planning-core']);
  const files = readdirSync('planning/plans').filter(name => name.endsWith('.json'));
  assert.deepEqual(items.map(item => item.plan).filter(Boolean).sort(), files.map(name => 'plans/' + name).sort());
});

test('cycles and duplicate plan links fail validation', () => {
  const graph = validateRoadmap();
  const bootstrap = graph.items.find(item => item.id === 'planning-core');
  bootstrap.dependsOn.push('backlog-audit');
  assert.throws(() => validateGraph(graph), /cycle/i);
  bootstrap.dependsOn.pop();
  graph.items.find(item => item.id === 'backlog-audit').plan = bootstrap.plan;
  assert.throws(() => validateGraph(graph), /duplicate plan/);
});

test('CI requires review on PR heads and landing on dev', () => {
  const item = {id: 'planning-core', plan: 'plans/planning-core.json', blockedBy: [], status: 'reviewed'};
  checkHistory([item], 'pull_request');
  assert.throws(() => checkHistory([item], 'push'), /reviewed/);
  assert.throws(() => checkHistory([], 'push'), /Missing/);
  assert.throws(() => checkHistory([{...item, plan: null}], 'pull_request'), /Missing/);
  assert.throws(() => checkHistory([{...item, blockedBy: ['other']}], 'pull_request'), /reviewed/);
  for (const status of ['planned', 'approved', 'changes_requested', 'stale']) {
    assert.throws(() => checkHistory([{...item, status}], 'pull_request'), new RegExp(status));
  }
  checkHistory([{...item, status: 'landed'}], 'push');
});
