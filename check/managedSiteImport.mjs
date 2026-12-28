import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {basename} from 'node:path';

export function digest(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function uploadForm(name, bytes, directory = false) {
  const form = new FormData();
  form.set('driver', JSON.stringify(directory ? {name: 'archive'} : {raw: true}));
  form.set('file', new Blob([bytes]), basename(name));
  return form;
}

export function remap(document, assets) {
  return JSON.parse(JSON.stringify(document, (key, value) => {
    if (['coverContentId', 'contentId'].includes(key) && value != null) {
      const id = assets[value]?.id;
      assert(Number.isSafeInteger(id) && id > 0, 'Unmapped media reference');
      return id;
    }
    return value;
  }));
}

// Persist intent before sending. A lost response requires reconciliation by the operator.
export function checkpoint(state, persist) {
  return async (key, fingerprint, write) => {
    const previous = state[key];
    if (previous) {
      assert.equal(previous.fingerprint, fingerprint, 'Input changed');
      assert(previous.result, 'Unresolved write ' + key);
      return previous.result;
    }
    state[key] = {fingerprint};
    persist(key);
    const result = await write();
    assert(result, 'Missing write receipt');
    state[key].result = result;
    persist(key);
    return result;
  };
}

export async function uploadMedia({media, read, api, once, record, concurrency = 3}) {
  assert(Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= 6);
  const queue = new Map();
  for (const [id, entry] of Object.entries(media)) {
    assert.equal(digest(read(entry.file)), entry.sha256, 'Invalid source');
    const group = queue.get(entry.sha256) || [];
    group.push(id);
    queue.set(entry.sha256, group);
  }
  const pending = queue.entries();
  let stopped = false;
  async function worker() {
    try {
      for (const [hash, ids] of pending) {
        if (stopped) {
          break;
        }
        const file = media[ids[0]].file;
        const receipt = await once('media-' + hash, hash, async () => {
          const bytes = read(file);
          assert.equal(digest(bytes), hash);
          const content = await api('user/save-file', uploadForm(file, bytes));
          assert(content.id && content.storageId, 'Missing Content receipt');
          return {id: content.id, cid: content.storageId, size: bytes.length, hash};
        });
        await record(ids, receipt);
      }
    } catch (error) {
      stopped = true;
      throw error;
    }
  }
  const results = await Promise.allSettled(Array.from({length: concurrency}, worker));
  const failed = results.find(item => item.status === 'rejected');
  if (failed) {
    throw failed.reason;
  }
}

const generator = 'render/static-site-generator/';

export async function waitForRender(api, id, attempts = 900) {
  assert(Number.isSafeInteger(id) && id > 0);
  for (let attempt = 0; attempt < attempts; attempt++) {
    const {asyncOperation} = await api('user/get-operation-queue/' + id, {});
    if (asyncOperation && !asyncOperation.inProcess) {
      assert(!asyncOperation.errorMessage && asyncOperation.output, 'Render failed in queue ' + id);
      const output = JSON.parse(asyncOperation.output);
      assert(output.storageId, 'Missing render CID');
      return output;
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw Error('Render pending in queue ' + id);
}

export async function uploadTheme(api, once, archive) {
  return once('theme', digest(archive), async () => {
    const content = await api('user/save-file', uploadForm('theme.zip', archive, true));
    assert(content.id && content.storageId && content.mimeType === 'directory', 'Invalid theme receipt');
    return {directoryContentId: content.id, storageId: content.storageId};
  });
}

// Use separate names for the group manifest and the site binding.
export async function createSite({api, once, group, site, report}) {
  assert(group.name && site.name && group.name !== site.name);
  const input = {name: group.name, title: group.title, type: 'channel', view: 'telegram-like',
    theme: 'default', isPublic: true};
  const {groupId} = await once('group', digest(JSON.stringify(input)), async () => {
    const created = await api('user/create-group', input);
    assert(created.id && created.isPublic && created.name === group.name);
    return {groupId: created.id};
  });
  report({groupId});
  const args = {entityType: 'group', entityId: String(groupId)};
  const options = {site: {name: site.name, title: site.title}, allowSearchIndexing: false};
  const request = {...args, options};
  const {queueId} = await once('site', digest(JSON.stringify(request)), async () => {
    const sites = await api(generator + 'get-list', {limit: 100});
    assert.equal(sites.list.length, sites.total, 'Incomplete site inventory');
    assert(!sites.list.some(s => s.name === site.name ||
      (s.entityType === 'group' && String(s.entityId) === args.entityId)), 'Site conflict');
    const job = await api(generator + 'run', request);
    assert(job.id);
    return {queueId: job.id};
  });
  report({queueId});
  await waitForRender(api, queueId);
  const current = await api(generator + 'get-info', args);
  assert(current.id && current.name === site.name && String(current.entityId) === args.entityId);
  assert(!JSON.parse(current.options).allowSearchIndexing);
  report({siteId: current.id, staticId: current.staticId});
  return current.id;
}

export async function publish({api, once, siteId, document, report}) {
  assert(Number.isSafeInteger(siteId) && siteId > 0);
  const editor = generator + 'editor/' + siteId + '/';
  const fingerprint = digest(JSON.stringify({siteId, document}));
  const {revision} = await once('draft', fingerprint, async () => {
    const current = await api(editor + 'load', {});
    assert.equal(current.revision, 0, 'Existing draft');
    const saved = await api(editor + 'save', {revision: 0, document});
    assert.equal(saved.revision, 1);
    return {revision: saved.revision};
  });
  const loaded = await api(editor + 'load', {});
  assert.equal(loaded.revision, revision);
  assert.deepEqual(loaded.document, document);
  report({revision});
  const {queueId} = await once('publication', fingerprint, async () => {
    const job = await api(editor + 'publish', {revision});
    assert(job.id);
    return {queueId: job.id};
  });
  report({queueId});
  const result = await waitForRender(api, queueId);
  assert.equal(result.staticSiteId, siteId);
  report({cid: result.storageId});
  return result.storageId;
}

// Construct with a trusted origin and credentials read from a private file.
// Never follow a redirect, log a response body or authenticate a gateway request.
export function ownerApi(origin, token) {
  assert(new URL(origin).origin === origin && origin.startsWith('https://') && token);
  return async (path, data) => {
    const url = new URL(origin + '/api/v1/' + path);
    assert(url.origin === origin && url.pathname.startsWith('/api/v1/'));
    const form = data instanceof FormData;
    const headers = {authorization: 'Bearer ' + token};
    if (!form && data !== undefined) {
      headers['content-type'] = 'application/json';
    }
    const response = await fetch(url, {
      method: data === undefined ? 'GET' : 'POST',
      headers,
      redirect: 'error',
      body: form ? data : JSON.stringify(data)
    });
    if (!response.ok) {
      throw Error('Owner API returned HTTP ' + response.status);
    }
    return response.json();
  };
}
