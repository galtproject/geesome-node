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

test('each historical TODO marker returns its own complete context', () => {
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

const auditBase = 'd313f6f00ed5250bb10b5bd35b35950aacb328f5';
const source = execFileSync('git', ['show', auditBase + ':docs/todo.md'], {encoding: 'utf8'}).split('\n');
const index = readFileSync('docs/todo.md', 'utf8').replace(/\r\n/g, '\n');

// Freeze provenance, not later task status or additions to the graph.
const transfers = {
  'browser-first-chat-e2ee': 'chat-attachments chat-recovery chat-retention chat-legacy mls-readiness',
  'api-security-remaining': 'route-ownership public-routes credential-boundaries',
  'static-site-settings-delivery': 'site-settings site-distribution',
  'runtime-dependency-followups': 'runner-baseline publication-fixtures retention-fixtures offline-hydration node24 dependency-review',
  'media-content-views-uploads': 'sticker-import preview-types gif-svg composition-proof content-views upload-resume',
  'group-thread-feed-evolution': 'thread-contract thread-fixtures',
  'social-backup-import': 'import-fixtures import-recovery import-context',
  'production-storage-database-tuning': 'storage-compatibility storage-workers gc-fairness producer-trust',
  'open-issue-reconciliation': 'issue-evidence'
};
const migrated = Object.values(transfers).flatMap(ids => ids.split(' '));

function checkAudit(markdown, graph) {
  const items = new Map(graph.items.map(item => [item.id, item]));
  assert.equal(items.get('backlog-audit')?.plan, 'plans/backlog-audit.json');
  assert.ok(markdown.includes(auditBase + '/docs/todo.md#L1-L39'));
  for (const id of sections) {
    const marker = `<!-- todo-section: ${id} -->`;
    const start = source.indexOf(marker);
    const end = source.indexOf('<!-- /todo-section -->', start);
    assert.ok(start >= 0 && end > start);
    const context = markdown.split(marker)[1].split('<!-- /todo-section -->')[0];
    assert.ok(context.includes(`${auditBase}/docs/todo.md#L${start + 1}-L${end + 1})`), id);
    assert.match(context, /Evidence — /);
    const refs = [...context.matchAll(/^- Roadmap `([a-z0-9-]+)`/gm)].map(match => match[1]);
    assert.deepEqual(refs, transfers[id]?.split(' ') ?? [], 'source mapping ' + id);
  }

  // validateRoadmap already rejects cycles and unknown dependencies.
  function waitsForAudit(id) {
    return id === 'backlog-audit' || items.get(id).dependsOn.some(waitsForAudit);
  }
  for (const id of migrated) {
    assert.ok(items.has(id), 'missing transfer ' + id);
    assert.ok(waitsForAudit(id), 'missing audit dependency ' + id);
  }
}

test('all original ranges survive and every transfer waits for audit landing', () => {
  const graph = validateRoadmap();
  checkAudit(index, graph);
  assert.throws(() => checkAudit(index.replace('Roadmap `chat-attachments`', ''), graph), /source mapping/);
  const first = graph.items.find(item => item.id === 'chat-attachments');
  first.dependsOn = ['planning-core'];
  assert.throws(() => checkAudit(index, graph), /missing audit dependency/);
  graph.items = graph.items.filter(item => item !== first);
  assert.throws(() => checkAudit(index, graph), /missing transfer/);
});

test('next and parallel respect the audit report and unresolved predecessors', () => {
  const query = (command, base = 'origin/dev') => JSON.parse(execFileSync(process.execPath, [
    'planning/node_modules/@microwavedev/app-master/planning/cli.js',
    'roadmap', command, '--base', base, '--json'
  ], {encoding: 'utf8'}));
  const {items} = query('status');
  const design = items.find(item => item.id === 'static-hosting-design');
  const implementation = items.find(item => item.id === 'universal-static-hosting');
  const next = query('next');
  const parallel = query('parallel');
  const ids = rows => rows.map(item => item.id);
  if (design.status !== 'landed') {
    assert.ok(implementation.blockedBy.includes(design.id));
    assert.ok(!ids(next).includes(implementation.id));
    assert.ok(!ids(parallel).includes(implementation.id));
  }
  if (design.status === 'reviewed' && !implementation.plan) {
    const simulated = query('status', 'HEAD').items.find(item => item.id === implementation.id);
    assert.equal(simulated.status, 'unplanned');
    assert.deepEqual(simulated.blockedBy, []);
    assert.ok(ids(query('next', 'HEAD')).includes(implementation.id));
  }
  if (items.find(item => item.id === 'backlog-audit').status !== 'landed') {
    for (const rows of [next, parallel]) {
      assert.ok(ids(rows).every(id => !migrated.includes(id)));
    }
  }
  // On the audit report itself HEAD simulates a preserving merge. Later
  // development may legitimately plan or finish individual transferred items.
  const audit = items.find(item => item.id === 'backlog-audit');
  if (audit.status === 'reviewed' && items.every(item => !migrated.includes(item.id) || !item.plan)) {
    const roots = items.filter(item => migrated.includes(item.id) && item.dependsOn.every(id => id === audit.id));
    const firstByModule = roots.filter((item, i) => roots.findIndex(other => other.module === item.module) === i);
    const transferred = item => migrated.includes(item.id);
    assert.deepEqual(ids(query('next', 'HEAD').filter(transferred)), ids(roots));
    assert.deepEqual(ids(query('parallel', 'HEAD').filter(transferred)), ids(firstByModule));
  }
  const eligible = items.filter(item => !item.blockedBy.length && !['landed', 'reviewed'].includes(item.status));
  assert.deepEqual(ids(next), ids(eligible));
  assert.ok(ids(parallel).every(id => ids(next).includes(id)));
  assert.equal(new Set(parallel.map(item => item.module)).size, parallel.length);
});

test('hosting design preserves the audited backlog and gates a separate implementation', () => {
  const base = '26d2d6fcf9ed67923cb93508d07573f6973e1f63';
  const original = JSON.parse(execFileSync('git', ['show', base + ':planning/roadmap.json'], {encoding: 'utf8'}));
  const graph = validateRoadmap();
  const byId = new Map(graph.items.map(item => [item.id, item]));
  for (const {id} of original.items) {
    assert.ok(byId.has(id), 'lost roadmap item ' + id);
  }
  const design = byId.get('static-hosting-design');
  const implementation = byId.get('universal-static-hosting');
  assert.equal(design.plan, 'plans/static-hosting-design.json');
  assert.deepEqual(design.dependsOn, ['backlog-audit']);
  assert.ok(implementation.dependsOn.includes(design.id));

  // Freeze the comparison only for this proposal. Future work can adopt plans.
  const proposal = JSON.parse(readFileSync('planning/' + design.plan, 'utf8'));
  const head = execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim();
  const report = execFileSync('git', ['log', '-1', '--format=%H', '--', 'planning/' + design.plan], {encoding: 'utf8'}).trim();
  if (!proposal.postReview || head === report) {
    assert.equal(implementation.plan, null);
    assert.equal(implementation.milestone, 'p2');
    assert.deepEqual(implementation.dependsOn, [design.id]);
    const prior = graph.items.filter(item => item !== design && item !== implementation);
    assert.deepEqual({...graph, items: prior}, original);
    for (const file of ['docs/todo.md', 'planning/plans/backlog-audit.json']) {
      assert.deepEqual(readFileSync(file), execFileSync('git', ['show', base + ':' + file]));
    }
  }
});
