import type {GeesomeApp} from '../application.js';
import debug from 'debug';
import _ from 'lodash';
import {CorePermissionName} from '../modules/database/interface.js';

const log = debug('geesome:app');
const {startsWith} = _;

export function runWithApiKey(app: GeesomeApp, apiKey, callback: () => any) {
  return app.apiKeyContext.run(apiKey, callback);
}

export function isApiKeyCan(app: GeesomeApp, apiKey, permission) {
  if (!apiKey) {
    return true;
  }
  if (!app.isApiKeyActive(apiKey)) {
    return false;
  }
  const permissions = app.getApiKeyPermissionList(apiKey);
  if (startsWith(permission, 'admin:')) {
    return permissions.includes(CorePermissionName.AdminAll) || permissions.includes(permission);
  }
  return permissions.includes(CorePermissionName.UserAll) || permissions.includes(permission);
}

export async function isUserCan(app: GeesomeApp, userId, permission, apiKey = app.apiKeyContext.getStore()) {
  const userCanAll = await app.ms.database.isHaveCorePermission(userId, CorePermissionName.UserAll);
  const userCan = userCanAll || await app.ms.database.isHaveCorePermission(userId, permission);
  if (!userCan) {
    return false;
  }
  if (apiKey && apiKey.userId !== userId) {
    return false;
  }
  return app.isApiKeyCan(apiKey, permission);
}

export async function isAdminCan(app: GeesomeApp, userId, permission, apiKey = app.apiKeyContext.getStore()) {
  const adminCanAll = await app.ms.database.isHaveCorePermission(userId, CorePermissionName.AdminAll);
  const adminCan = adminCanAll || await app.ms.database.isHaveCorePermission(userId, permission);
  if (!adminCan) {
    return false;
  }
  if (apiKey && apiKey.userId !== userId) {
    return false;
  }
  return app.isApiKeyCan(apiKey, permission);
}

export async function checkUserCan(app: GeesomeApp, userId, permission, apiKey = app.apiKeyContext.getStore()) {
  log('checkUserCan start', userId, permission);
  if (startsWith(permission, 'admin:')) {
    if (await app.isAdminCan(userId, permission, apiKey).then(can => !can)) {
      throw new Error("not_permitted");
    }
  } else if (await app.isUserCan(userId, permission, apiKey).then(can => !can)) {
    throw new Error("not_permitted");
  }
  log('checkUserCan finish', userId, permission);
}

export async function isUserCanByUserPermissionOnly(app: GeesomeApp, userId, permission) {
  const userCanAll = await app.ms.database.isHaveCorePermission(userId, CorePermissionName.UserAll);
  if (userCanAll) {
    return true;
  }
  return app.ms.database.isHaveCorePermission(userId, permission);
}

export async function isAdminCanByUserPermissionOnly(app: GeesomeApp, userId, permission) {
  const adminCanAll = await app.ms.database.isHaveCorePermission(userId, CorePermissionName.AdminAll);
  if (adminCanAll) {
    return true;
  }
  return app.ms.database.isHaveCorePermission(userId, permission);
}
