/*
 * Copyright ©️ 2018-2020 Galt•Project Society Construction and Terraforming Company
 * (Founded by [Nikolai Popeka](https://github.com/npopeka)
 *
 * Copyright ©️ 2018-2020 Galt•Core Blockchain Company
 * (Founded by [Nikolai Popeka](https://github.com/npopeka) by
 * [Basic Agreement](ipfs/QmaCiXUmSrP16Gz8Jdzq6AJESY1EAANmmwha15uR3c1bsS)).
 */

import {AsyncLocalStorage} from 'node:async_hooks';
import type {GeesomeEmitter} from './events.js';
import helpers from './helpers.js';
import type {HookArguments, IGeesomeApp, IUserInput} from './interface.js';
import type {MemoryProfilerHandle} from './memoryProfiler.js';
import type {IListParams, IUserLimit, UserLimitName} from './modules/database/interface.js';
import * as hooks from './runtime/hooks.js';
import * as lifecycle from './runtime/moduleLifecycle.js';
import * as users from './services/users.js';
import * as apiKeys from './services/apiKeys.js';
import * as permissions from './services/permissions.js';
import * as manifests from './services/manifests.js';
import * as peers from './services/peers.js';

export class GeesomeApp implements IGeesomeApp {
  readonly #appPass: string;
  ms = {} as IGeesomeApp['ms'];
  msSupportHookList: Record<string, string[]> = {};
  events: GeesomeEmitter;
  frontendStorageId;
  docsStorageId;
  apiKeyContext = new AsyncLocalStorage<any>();
  stopPromise: Promise<void> | null = null;
  memoryProfilerHandle: MemoryProfilerHandle | null = null;

  constructor(public config, appPass: string) {
    this.#appPass = appPass;
  }

  checkModules(modulesList: string[]) {
    modulesList.forEach(module => {
      if (!this.ms[module]) {
        throw Error("module_not_defined:" + module);
      }
    });
  }

  stopModules() {
    return lifecycle.stopModules(this);
  }

  flushDatabase() {
    return lifecycle.flushDatabase(this);
  }

  setupModules() {
    return lifecycle.setupModules(this);
  }

  async stop() {
    if (!this.stopPromise) {
      this.stopPromise = this.stopModules();
    }
    return this.stopPromise;
  }

  callHook<K extends keyof HookArguments>(callFromModule: string, name: K, args: HookArguments[K]) {
    return hooks.callHook(this, callFromModule, name, args);
  }

  callHookCheckAllowed<K extends keyof HookArguments>(callFromModule: string, name: K, args: HookArguments[K]) {
    return hooks.callHookCheckAllowed(this, callFromModule, name, args);
  }

  setup(userData) {
    return users.setup(this, userData);
  }

  checkNameAndEmail(userId, name, email) {
    return users.checkNameAndEmail(this, userId, name, email);
  }

  registerUser(userData: IUserInput) {
    return users.registerUser(this, userData);
  }

  loginPassword(usernameOrEmail, password) {
    return users.loginPassword(this, usernameOrEmail, password);
  }

  updateUser(userId, updateData) {
    return users.updateUser(this, userId, updateData);
  }

  checkUserId(userId, targetId, createIfNotExist?) {
    return users.checkUserId(this, userId, targetId, createIfNotExist);
  }

  getUserByManifestId(userId, staticId) {
    return users.getUserByManifestId(this, userId, staticId);
  }

  createUserByRemoteStorageId(userId, manifestStorageId) {
    return users.createUserByRemoteStorageId(this, userId, manifestStorageId);
  }

  createUserByObject(userId, userObject) {
    return users.createUserByObject(this, userId, userObject);
  }

  setUserLimit(adminId, limitData: IUserLimit) {
    return users.setUserLimit(this, adminId, limitData);
  }

  getUserLimitRemained(userId, limitName: UserLimitName) {
    return users.getUserLimitRemained(this, userId, limitName);
  }

  getAllUserList(adminId, searchString?, listParams?: IListParams) {
    return users.getAllUserList(this, adminId, searchString, listParams);
  }

  getUserLimit(adminId, userId, limitName) {
    return users.getUserLimit(this, adminId, userId, limitName);
  }

  generateUserApiKey(userId, data, skipPermissionCheck?) {
    return apiKeys.generateUserApiKey(this, userId, data, skipPermissionCheck);
  }

  getApiKeyPermissionList(apiKey) {
    return apiKeys.getApiKeyPermissionList(apiKey);
  }

  isApiKeyExpired(apiKey, now = new Date()) {
    return apiKeys.isApiKeyExpired(apiKey, now);
  }

  isApiKeyActive(apiKey, now = new Date()) {
    return apiKeys.isApiKeyActive(this, apiKey, now);
  }

  getUserByApiToken(token) {
    return apiKeys.getUserByApiToken(this, token);
  }

  /** @deprecated Use getUserApiKeyById instead. */
  getUserApyKeyById(userId, apiKeyId) {
    return this.getUserApiKeyById(userId, apiKeyId);
  }

  getUserApiKeyById(userId, apiKeyId) {
    return apiKeys.getUserApiKeyById(this, userId, apiKeyId);
  }

  getUserApiKeys(userId, isDisabled?, search?, listParams?: IListParams) {
    return apiKeys.getUserApiKeys(this, userId, isDisabled, search, listParams);
  }

  updateApiKey(userId, apiKeyId, updateData) {
    return apiKeys.updateApiKey(this, userId, apiKeyId, updateData);
  }

  /** @deprecated Use getApiKeyId instead. */
  getApyKeyId(apiKey) {
    return this.getApiKeyId(apiKey);
  }

  getApiKeyId(apiKey) {
    return apiKeys.getApiKeyId(this, apiKey);
  }

  runWithApiKey(apiKey, callback: () => any) {
    return permissions.runWithApiKey(this, apiKey, callback);
  }

  isApiKeyCan(apiKey, permission) {
    return permissions.isApiKeyCan(this, apiKey, permission);
  }

  isUserCan(userId, permission, apiKey?) {
    return permissions.isUserCan(this, userId, permission, apiKey);
  }

  isAdminCan(userId, permission, apiKey?) {
    return permissions.isAdminCan(this, userId, permission, apiKey);
  }

  checkUserCan(userId, permission, apiKey?) {
    return permissions.checkUserCan(this, userId, permission, apiKey);
  }

  isUserCanByUserPermissionOnly(userId, permission) {
    return permissions.isUserCanByUserPermissionOnly(this, userId, permission);
  }

  isAdminCanByUserPermissionOnly(userId, permission) {
    return permissions.isAdminCanByUserPermissionOnly(this, userId, permission);
  }

  generateAndSaveManifest(entityName, entityObj) {
    return manifests.generateAndSaveManifest(this, entityName, entityObj);
  }

  getDataStructure(storageId, isResolve?) {
    return manifests.getDataStructure(this, storageId, isResolve);
  }

  saveDataStructure(data, options?: any) {
    return manifests.saveDataStructure(this, data, options);
  }

  getPeers(topic) {
    return peers.getPeers(this, topic);
  }

  getBootNodes(userId, type?) {
    return peers.getBootNodes(this, userId, type);
  }

  addBootNode(userId, address, type?) {
    return peers.addBootNode(this, userId, address, type);
  }

  removeBootNode(userId, address, type?) {
    return peers.removeBootNode(this, userId, address, type);
  }

  async encryptTextWithAppPass(text) {
    return helpers.encryptText(text, this.#appPass);
  }

  async decryptTextWithAppPass(text) {
    return helpers.decryptText(text, this.#appPass);
  }
}
