import type {GeesomeApp} from '../application.js';
import uuidAPIKey from 'uuid-apikey';
import helpers from '../helpers.js';
import {CorePermissionName, IListParams, IListParamsOptions} from '../modules/database/interface.js';
import {getApiKeyScopes, getScopePermissions, normalizeIntegrationScopes, serializeApiKey} from '../modules/api/integrationScopes.js';

const apiKeyListParams: IListParamsOptions = {
  sortBy: 'createdAt',
  allowedSortBy: ['createdAt', 'updatedAt', 'id', 'title', 'expiredOn', 'isDisabled'],
  maxLimit: 100
};

export async function generateUserApiKey(app: GeesomeApp, userId, data, skipPermissionCheck = false) {
  if (!skipPermissionCheck) {
    await app.checkUserCan(userId, CorePermissionName.UserApiKeyManagement);
  }
  const generated = uuidAPIKey['create']();

  data.userId = userId;
  data.valueHash = generated.uuid;

  if (data.scopes) {
    const scopes = normalizeIntegrationScopes(data.scopes);
    const permissions = getScopePermissions(scopes);
    for (const permission of permissions) {
      if (!await app.isUserCan(userId, permission)) {
        throw new Error('not_permitted');
      }
    }
    data.scopes = JSON.stringify(scopes);
    data.permissions = JSON.stringify(permissions);
  }

  if (!data.permissions) {
    const permissions = await app.ms.database.getCorePermissions(userId).then(list => list.map(i => i.name));
    data.permissions = JSON.stringify(permissions);
    if (data.type === 'user_manual' && data.scopes === undefined) {
      const scopes = getApiKeyScopes(data);
      if (permissions.includes(CorePermissionName.UserGroupManagement) || permissions.includes(CorePermissionName.UserAll)) {
        scopes.push('publishing:all');
      }
      data.scopes = JSON.stringify(normalizeIntegrationScopes(scopes));
    }
  } else if (Array.isArray(data.permissions)) {
    data.permissions = JSON.stringify(data.permissions);
  }

  await app.ms.database.addApiKey(data);

  return generated.apiKey;
}

export function getApiKeyPermissionList(apiKey) {
  if (!apiKey || !apiKey.permissions) {
    return [];
  }
  if (Array.isArray(apiKey.permissions)) {
    return apiKey.permissions;
  }
  try {
    const permissions = JSON.parse(apiKey.permissions);
    return Array.isArray(permissions) ? permissions : [];
  } catch (e) {
    return [];
  }
}

export function isApiKeyExpired(apiKey, now = new Date()) {
  return !!apiKey?.expiredOn && new Date(apiKey.expiredOn).getTime() <= now.getTime();
}

export function isApiKeyActive(app: GeesomeApp, apiKey, now = new Date()) {
  return !!apiKey && !apiKey.isDisabled && !app.isApiKeyExpired(apiKey, now);
}

export async function getUserByApiToken(app: GeesomeApp, token) {
  if (!token || token === 'null') {
    return {user: null, apiKey: null};
  }
  const valueHash = uuidAPIKey['toUUID'](token);
  const keyObj = await app.ms.database.getApiKeyByHash(valueHash);
  if (!app.isApiKeyActive(keyObj)) {
    return {user: null, apiKey: null};
  }
  const now = new Date();
  const lastUsedAt = keyObj.lastUsedAt ? new Date(keyObj.lastUsedAt).getTime() : 0;
  if (!lastUsedAt || now.getTime() - lastUsedAt >= 5 * 60 * 1000) {
    await app.ms.database.updateApiKey(keyObj.id, {lastUsedAt: now});
    keyObj.lastUsedAt = now;
  }
  return {
    user: await app.ms.database.getUser(keyObj.userId),
    apiKey: keyObj,
  };
}

export async function getUserApiKeyById(app: GeesomeApp, userId, apiKeyId) {
  const keyObj = await app.ms.database.getApiKey(apiKeyId);
  if (keyObj.userId !== userId) {
    throw new Error("not_permitted");
  }
  return keyObj;
}

export async function getUserApiKeys(app: GeesomeApp, userId, isDisabled?, search?, listParams?: IListParams) {
  listParams = helpers.prepareListParams(listParams, apiKeyListParams);
  await app.checkUserCan(userId, CorePermissionName.UserApiKeyManagement);
  return {
    list: (await app.ms.database.getApiKeysByUser(userId, isDisabled, search, listParams)).map(serializeApiKey),
    total: await app.ms.database.getApiKeysCountByUser(userId, isDisabled, search)
  };
}

export async function updateApiKey(app: GeesomeApp, userId, apiKeyId, updateData) {
  await app.checkUserCan(userId, CorePermissionName.UserApiKeyManagement);
  const keyObj = await app.ms.database.getApiKey(apiKeyId);

  if (keyObj.userId !== userId) {
    throw new Error("not_permitted");
  }

  delete updateData.id;

  return app.ms.database.updateApiKey(keyObj.id, updateData);
}

export async function getApiKeyId(app: GeesomeApp, apiKey) {
  const apiKeyDb = await app.ms.database.getApiKeyByHash(uuidAPIKey['toUUID'](apiKey));
  if (!apiKeyDb) {
    throw new Error("not_authorized");
  }
  return apiKeyDb.id;
}
