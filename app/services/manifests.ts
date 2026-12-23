import type {GeesomeApp} from '../application.js';
import debug from 'debug';
import _ from 'lodash';
import ipfsHelper from 'geesome-libs/src/ipfsHelper.js';
import helpers from '../helpers.js';

const log = debug('geesome:app');
const {pick, startsWith, isString} = _;

export async function generateAndSaveManifest(app: GeesomeApp, entityName, entityObj) {
  const manifestContent = await app.ms.entityJsonManifest.generateManifest(entityName, entityObj);
  return app.saveDataStructure(manifestContent, {waitForStorage: true});
}

export async function getDataStructure(app: GeesomeApp, storageId, isResolve = true) {
  const dataPathSplit = storageId.split('/');
  const isAccountCidHash = ipfsHelper.isAccountCidHash(dataPathSplit[0]);
  helpers.logDebug(log, () => ['getDataStructureStaticIdCheck', {storageId: dataPathSplit[0], isAccountCidHash}]);
  if (isAccountCidHash) {
    try {
      const dynamicIdByStaticId = await app.ms.staticId.resolveStaticId(dataPathSplit[0]);
      if (dynamicIdByStaticId) {
        dataPathSplit[0] = dynamicIdByStaticId;
        storageId = dataPathSplit.join('/');
      }
    } catch (e) {}
  }

  const isPath = dataPathSplit.length > 1;
  const resolveProp = isPath ? isResolve : false;

  const dbObject = await app.ms.database.getObjectByStorageId(storageId, resolveProp);
  if (dbObject) {
    const { data } = dbObject;
    return startsWith(data, '{') || startsWith(data, '[') ? JSON.parse(data) : data;
  }
  return app.ms.storage.getObject(storageId, resolveProp).then((result) => {
    app.ms.database.addObject({storageId, resolveProp, data: isString(result) ? result : JSON.stringify(result)}).catch(() => {/* already saved */});
    return result;
  }).catch(e => {
    console.error('getObject error', e)
  });
}

export async function saveDataStructure(app: GeesomeApp, data, options: any = {}) {
  const storageId = await ipfsHelper.getIpldHashFromObject(data);

  await app.ms.database.addObject({ data: JSON.stringify(data), storageId }).catch(() => {/* already saved */});

  const storagePromise = app.ms.storage.saveObject(data, pick(options, ['waitForPin']));
  if (options.waitForStorage) {
    await storagePromise;
  }

  return storageId;
}
