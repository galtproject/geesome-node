import type {GeesomeApp} from '../application.js';
import debug from 'debug';
import _ from 'lodash';
import pIteration from 'p-iteration';
import commonHelper from 'geesome-libs/src/common.js';
import ipfsHelper from 'geesome-libs/src/ipfsHelper.js';
import helpers from '../helpers.js';
import type {IUserInput} from '../interface.js';
import {CorePermissionName, IListParams, IListParamsOptions, IUser, IUserLimit, UserContentActionName, UserLimitName} from '../modules/database/interface.js';

const log = debug('geesome:app');
const {pick, extend, isUndefined} = _;
const adminUserListParams: IListParamsOptions = {
  sortBy: 'createdAt',
  allowedSortBy: ['createdAt', 'updatedAt', 'id', 'name', 'email', 'storageAccountId'],
  maxLimit: 100
};

function isUserLimitUniqueError(error, limitData: IUserLimit) {
  return error?.name === 'SequelizeUniqueConstraintError'
    && !!limitData?.userId
    && !!limitData?.name;
}

export async function setup(app: GeesomeApp, userData) {
  if ((await app.ms.database.getUsersCount()) > 0) {
    throw new Error('already_setup');
  }
  // Fail fast before creating any user row if storage-dependent modules are
  // not ready yet (e.g. IPFS is still connecting). Otherwise registerUser
  // inserts the user and then throws on app.ms.staticId, leaving a partial
  // admin that makes the node look "already set up" on retry.
  const notReady = ['storage', 'staticId', 'accountStorage'].filter((moduleName) => !app.ms[moduleName]);
  if (notReady.length) {
    throw new Error('modules_not_ready: ' + notReady.join(', '));
  }
  const adminUser = await app.registerUser(userData);
  await app.ms.accountStorage.getOrCreateAccountStaticId('self', adminUser.id);

  await pIteration.forEach(['AdminAll', 'UserAll'], (permissionName) => {
    return app.ms.database.addCorePermission(adminUser.id, CorePermissionName[permissionName])
  });

  // Finish module setup in the background after creating the administrator.
  void app.setupModules().then(() => {
    return app.ms.staticId.bindToStaticId(adminUser.id, adminUser.manifestStorageId, adminUser.manifestStaticStorageId);
  })
  return {user: adminUser, apiKey: await app.generateUserApiKey(adminUser.id, {type: "password_auth"})};
}

export async function checkNameAndEmail(app: GeesomeApp, userId, name, email) {
  userId = parseInt(userId);
  const user = await app.ms.database.getUser(userId);
  if (user && user.name ? false : !name) {
    throw new Error("name_cant_be_null");
  }
  if (email && !helpers.validateEmail(email)) {
    throw new Error("email_invalid");
  }
  if (name && !helpers.validateUsername(name)) {
    throw new Error("forbidden_symbols_in_name");
  } else if (name) {
    const existUserWithName = await app.ms.database.getUserByName(name);
    if (existUserWithName && existUserWithName.id !== userId) {
      throw new Error("username_already_exists");
    }
  }
}

export async function registerUser(app: GeesomeApp, userData: IUserInput): Promise<any> {
  const {email, name, password} = userData;

  await app.checkNameAndEmail(null, name, email);

  const passwordHash: any = await helpers.hashPassword(password);

  let newUser = await app.ms.database.addUser({
    passwordHash,
    name,
    email,
  });

  const storageAccountId = await app.ms.staticId.createStaticAccountId(newUser.id, name);

  newUser = await app.ms.database.updateUser(newUser.id, {
    storageAccountId,
    manifestStaticStorageId: storageAccountId
  }).then(() => app.ms.database.getUser(newUser.id));

  await app.callHook('core', 'afterUserRegistering', [newUser.id, userData]);

  const manifestStorageId = await app.generateAndSaveManifest('user', newUser);
  await app.ms.staticId.bindToStaticId(newUser.id, manifestStorageId, newUser.manifestStaticStorageId);
  await app.ms.database.updateUser(newUser.id, {
    storageAccountId,
    manifestStaticStorageId: storageAccountId,
    manifestStorageId
  });

  if (userData.permissions && userData.permissions.length) {
    await app.ms.database.setCorePermissions(newUser.id, userData.permissions);
  }
  return app.ms.database.getUser(newUser.id);
}

export async function loginPassword(app: GeesomeApp, usernameOrEmail, password): Promise<any> {
  return app.ms.database.getUserByNameOrEmail(usernameOrEmail).then((user) => {
    if (!user) {
      return null;
    }
    return helpers.comparePasswordWithHash(password, user.passwordHash).then(success => success ? user : null);
  });
}

export async function updateUser(app: GeesomeApp, userId, updateData) {
  //TODO: check apiKey UserAccountManagement permission to updateUser
  const {password, email, name} = updateData;
  await app.checkNameAndEmail(userId, name, email);

  let user = await app.ms.database.getUser(userId);
  let passwordHash: any = user.passwordHash;
  if (password) {
    passwordHash = await helpers.hashPassword(password);
  }
  const userData = { passwordHash };
  if (name) {
    userData['name'] = name;
  }
  if (email) {
    userData['email'] = email;
  }
  await app.ms.database.updateUser(userId, userData);

  user = await app.ms.database.getUser(userId);
  if (!user.storageAccountId) {
    const storageAccountId = await app.ms.staticId.createStaticAccountId(userId, user.name);
    await app.ms.database.updateUser(userId, {storageAccountId, manifestStaticStorageId: storageAccountId});
    user = await app.ms.database.getUser(userId);
  }

  const manifestStorageId = await app.generateAndSaveManifest('user', user);
  if (manifestStorageId != user.manifestStorageId) {
    await app.ms.staticId.bindToStaticId(userId, manifestStorageId, user.manifestStaticStorageId);
    await app.ms.database.updateUser(userId, {manifestStorageId});
  }

  return app.ms.database.getUser(userId);
}

export async function checkUserId(app: GeesomeApp, userId, targetId, createIfNotExist = true) {
  if (targetId == 'null' || targetId == 'undefined') {
    return null;
  }
  if (!targetId || isUndefined(targetId)) {
    return null;
  }
  if (!commonHelper.isNumber(targetId)) {
    let user = await app.getUserByManifestId(targetId, targetId);
    if (!user && createIfNotExist) {
      user = await app.createUserByRemoteStorageId(userId, targetId);
      return user.id;
    } else if (user) {
      targetId = user.id;
    }
  }
  return targetId;
}

export async function getUserByManifestId(app: GeesomeApp, userId, staticId) {
  if (!staticId) {
    const historyItem = await app.ms.staticId.getStaticIdItemByDynamicId(userId);
    if (historyItem) {
      staticId = historyItem.staticId;
    }
  }
  return app.ms.database.getUserByManifestId(userId, staticId);
}

export async function createUserByRemoteStorageId(app: GeesomeApp, userId, manifestStorageId) {
  let staticStorageId;
  if (ipfsHelper.isAccountCidHash(manifestStorageId)) {
    staticStorageId = manifestStorageId;
    log('createUserByRemoteStorageId::resolveStaticId', staticStorageId);
    manifestStorageId = await app.ms.staticId.resolveStaticId(staticStorageId);
  }

  let dbUser = await app.getUserByManifestId(manifestStorageId, staticStorageId);
  if (dbUser) {
    //TODO: update user if necessary
    return dbUser;
  }
  log('createUserByRemoteStorageId::manifestIdToDbObject', staticStorageId);
  const userObject: IUser = await app.ms.entityJsonManifest.manifestIdToDbObject(staticStorageId || manifestStorageId, 'user');
  log('createUserByRemoteStorageId::userObject', userObject);
  userObject.isRemote = true;
  return app.createUserByObject(userId, userObject);
}

export async function createUserByObject(app: GeesomeApp, userId, userObject) {
  let dbAvatar;
  if (userObject.avatarImage?.manifestStorageId) {
    dbAvatar = helpers.hasId(userId)
      ? await app.ms.database.getContentByManifestAndUserId(userObject.avatarImage.manifestStorageId, userId)
      : await app.ms.database.getSharedContentByManifestId(userObject.avatarImage.manifestStorageId);
  }
  if (!dbAvatar && userObject.avatarImage) {
    dbAvatar = await app.ms.content.createContentByObject(userId, userObject.avatarImage);
  }
  const userFields = ['manifestStaticStorageId', 'manifestStorageId', 'name', 'title', 'email', 'isRemote', 'description'];
  const dbUser = await app.ms.database.addUser(extend(pick(userObject, userFields), {
    avatarImageId: dbAvatar ? dbAvatar.id : null
  }) as any);

  if (dbUser.isRemote) {
    app.events.emit(app.events.NewRemoteUser, dbUser);
  }
  return dbUser;
}

export async function setUserLimit(app: GeesomeApp, adminId, limitData: IUserLimit) {
  limitData.adminId = adminId;
  await app.checkUserCan(adminId, CorePermissionName.AdminSetUserLimit);

  const existLimit = await app.ms.database.getUserLimit(limitData.userId, limitData.name);
  if (existLimit) {
    await app.ms.database.updateUserLimit(existLimit.id, limitData);
    return app.ms.database.getUserLimit(limitData.userId, limitData.name);
  }

  try {
    return await app.ms.database.addUserLimit(limitData);
  } catch (e) {
    if (!isUserLimitUniqueError(e, limitData)) {
      throw e;
    }
    const newExistLimit = await app.ms.database.getUserLimit(limitData.userId, limitData.name);
    if (!newExistLimit) {
      throw e;
    }
    await app.ms.database.updateUserLimit(newExistLimit.id, limitData);
    return app.ms.database.getUserLimit(limitData.userId, limitData.name);
  }
}

export async function getUserLimitRemained(app: GeesomeApp, userId, limitName: UserLimitName) {
  const limit = await app.ms.database.getUserLimit(userId, limitName);
  if (!limit || !limit.isActive) {
    return null;
  }
  if (limitName === UserLimitName.SaveContentSize) {
    const uploadSize = await app.ms.database.getUserContentActionsSizeSum(userId, UserContentActionName.Upload, limit.periodTimestamp);
    const pinSize = await app.ms.database.getUserContentActionsSizeSum(userId, UserContentActionName.Pin, limit.periodTimestamp);
    helpers.logDebug(log, () => ['userLimitRemained', {userId, limitName, uploadSize, pinSize, limitValue: limit.value}]);
    return limit.value - uploadSize - pinSize;
  } else {
    throw new Error("Unknown limit");
  }
}

export async function getAllUserList(app: GeesomeApp, adminId, searchString?, listParams?: IListParams) {
  listParams = helpers.prepareListParams(listParams, adminUserListParams);
  await app.checkUserCan(adminId, CorePermissionName.AdminRead);
  return {
    list: await app.ms.database.getAllUserList(searchString, listParams),
    total: await app.ms.database.getAllUserCount(searchString)
  }
}

export async function getUserLimit(app: GeesomeApp, adminId, userId, limitName) {
  await app.checkUserCan(adminId, CorePermissionName.AdminRead);
  return app.ms.database.getUserLimit(userId, limitName);
}
