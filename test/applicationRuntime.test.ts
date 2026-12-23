import assert from 'node:assert/strict';
import createApplication from '../app/index.js';
import {GeesomeApp} from '../app/application.js';

describe('application runtime', () => {
  it('loads real factories and reports a missing dependency at its consumer', async () => {
    await assert.rejects(createApplication({
      modules: ['socNetPublishing'],
      skipFrontendStorage: true,
      storageConfig: {jsNode: {pass: 'fixture', salt: 'fixture'}}
    }), {message: 'module_not_defined:api', bootstrapModuleName: 'socNetPublishing'});
  });

  it('awaits handlers in configuration order, skips the caller and keeps false results', async () => {
    const calls: string[] = [];
    const app = new GeesomeApp({modules: ['first', 'group', 'absent', 'empty', 'last']}, 'fixture');
    Object.assign(app.ms, {
      first: {
        label: 'first',
        async afterPostManifestUpdate(userId, postId) {
          await Promise.resolve();
          calls.push(this.label);
          return [userId, postId];
        }
      },
      group: {afterPostManifestUpdate: () => assert.fail('called source')},
      empty: {afterPostManifestUpdate: () => { calls.push('empty'); }},
      last: {afterPostManifestUpdate: () => false}
    });
    const results = await app.callHook('group', 'afterPostManifestUpdate', [7, 42]);
    assert.deepEqual(calls, ['first', 'empty']);
    assert.deepEqual(results, [[7, 42], false]);
  });

  it('propagates hook failures before later handlers run', async () => {
    const app = new GeesomeApp({modules: ['first', 'last']}, 'fixture');
    let called = false;
    Object.assign(app.ms, {
      first: {isStorageIdAllowed: async () => { throw new Error('failed'); }},
      last: {isStorageIdAllowed: () => { called = true; }}
    });
    await assert.rejects(app.callHookCheckAllowed('content', 'isStorageIdAllowed', ['id']), /failed/);
    assert.equal(called, false);
  });

  it('preserves the application context across storage, user and peer services', async () => {
    const app = new GeesomeApp({modules: []}, 'fixture');
    const data = {title: 'Stored manifest'};
    Object.assign(app.ms, {
      database: {getObjectByStorageId: async () => ({data: JSON.stringify(data)})},
      communicator: {getPeers: async topic => [topic]}
    });
    assert.deepEqual(await app.getDataStructure('fixture'), data);
    assert.deepEqual(await app.getPeers('news'), {count: 1, list: ['news']});
    assert.equal(await app.checkUserId(1, null), null);
    assert.equal(await app.callHookCheckAllowed('content', 'isStorageIdAllowed', ['id']), false);
  });

  it('keeps both legacy API key lookups and enforces ownership', async () => {
    const app = new GeesomeApp({}, 'fixture');
    const key = {userId: 7, id: 12};
    Object.assign(app.ms, {database: {getApiKey: async () => key, getApiKeyByHash: async () => key}});
    const token = (await import('uuid-apikey')).default['create']().apiKey;
    assert.equal(await app.getApyKeyId(token), 12);
    assert.equal(await app.getApiKeyId(token), 12);
    assert.equal(await app.getUserApyKeyById(7, 12), key);
    assert.equal(await app.getUserApiKeyById(7, 12), key);
    await assert.rejects(app.getUserApyKeyById(8, 12), /not_permitted/);
  });
});
