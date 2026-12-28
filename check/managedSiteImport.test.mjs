import test from 'node:test';
import assert from 'node:assert/strict';
import {ownerApi, checkpoint, digest, remap, uploadMedia, uploadTheme, createSite, publish, waitForRender} from './managedSiteImport.mjs';

test('cover, gallery and inline references share an immutable mapping', () => {
  const page = {coverContentId: 1, gallery: [{contentId: 2}], blocks: [{contentId: 1}]};
  const mapped = remap(page, {1: {id: 2}, 2: {id: 3}});
  assert.deepEqual(mapped, {coverContentId: 2, gallery: [{contentId: 3}], blocks: [{contentId: 2}]});
  assert.equal(page.coverContentId, 1);
  assert.throws(() => remap(page, {}), /Unmapped/);
});

test('lost response leaves a durable intent and prevents replay', async () => {
  const state = {};
  let disk;
  const once = checkpoint(state, () => { disk = structuredClone(state); });
  await assert.rejects(once('write', 'a', () => {
    assert.equal(disk.write.fingerprint, 'a');
    throw Error('timeout');
  }), /timeout/);
  const resumed = checkpoint(disk, assert.fail);
  await assert.rejects(resumed('write', 'a', assert.fail), /Unresolved/);
  await assert.rejects(resumed('write', 'b', assert.fail), /Input changed/);
});

test('preflight checksum, raw upload, duplicate reuse and restart', async () => {
  const entry = {file: 'media/a.jpg', sha256: digest('bytes')};
  const recorded = [];
  let calls = 0;
  const config = {
    media: {1: entry, 2: entry}, read: () => 'bytes', once: checkpoint({}, () => {}),
    api(path, body) {
      calls++;
      assert.equal(path, 'user/save-file');
      assert.equal(body.get('file').name, 'a.jpg');
      assert.deepEqual(JSON.parse(body.get('driver')), {raw: true});
      return {id: 8, storageId: 'cid'};
    },
    record(ids, receipt) {
      recorded.push([ids, receipt.id]);
    }
  };
  await assert.rejects(uploadMedia({...config, read: () => 'wrong'}), /Invalid source/);
  await uploadMedia(config);
  await uploadMedia(config);
  assert.equal(calls, 1);
  assert.deepEqual(recorded, [[['1', '2'], 8], [['1', '2'], 8]]);
});

test('only directory receipts are accepted for themes', async () => {
  await assert.rejects(uploadTheme(() => ({id: 4, storageId: 'file'}), checkpoint({}, () => {}), 'data'), /Invalid theme/);
});

test('refuse existing group site and nonempty draft', async () => {
  const once = checkpoint({}, () => {});
  const api = async path => {
    if (path === 'user/create-group') {
      return {id: 1, isPublic: true, name: 'group'};
    }
    if (path.endsWith('get-list')) {
      return {total: 1, list: [{entityType: 'group', entityId: '1'}]};
    }
    assert(path.endsWith('/load'));
    return {revision: 2};
  };
  const shared = {api, once, report() {}};
  await assert.rejects(createSite({...shared, group: {name: 'group'}, site: {name: 'site'}}), /Site conflict/);
  await assert.rejects(publish({...shared, siteId: 1, document: {}}), /Existing draft/);
});

test('resume an accepted publication after a failed poll without sending another job', async () => {
  let revision = 0;
  let polls = 0;
  const document = {sections: [], pages: []};
  const api = async (path, body) => {
    if (path.endsWith('/load')) {
      return {revision, document};
    }
    if (path.endsWith('/save')) {
      assert.equal(body.revision, 0);
      return {revision: ++revision};
    }
    if (path.endsWith('/publish')) {
      assert.equal(polls, 0);
      assert.equal(body.revision, 1);
      return {id: 9};
    }
    assert.equal(path, 'user/get-operation-queue/9');
    if (!polls++) {
      throw Error('offline');
    }
    return {asyncOperation: {output: JSON.stringify({storageId: 'cid', staticSiteId: 3})}};
  };
  const config = {api, once: checkpoint({}, () => {}), report() {}, document, siteId: 3};
  await assert.rejects(publish(config), /offline/);
  assert.equal(await publish(config), 'cid');
  await assert.rejects(waitForRender(api, 9, 0), /pending/);
});


test('credentials are restricted to the configured HTTPS API and never follow redirects', async t => {
  assert.throws(() => ownerApi('http://example.test', 'test'));
  const api = ownerApi('https://example.test', 'test');
  const http = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url.href, 'https://example.test/api/v1/user');
    assert.equal(init.redirect, 'error');
    return Response.json({id: 1});
  });
  await assert.rejects(api('../../outside'));
  assert.equal(http.mock.calls.length, 0);
  assert.deepEqual(await api('user'), {id: 1});
});
