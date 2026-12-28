/*
 * Copyright ©️ 2018-2020 Galt•Project Society Construction and Terraforming Company
 * (Founded by [Nikolai Popeka](https://github.com/npopeka)
 *
 * Copyright ©️ 2018-2020 Galt•Core Blockchain Company
 * (Founded by [Nikolai Popeka](https://github.com/npopeka) by
 * [Basic Agreement](ipfs/QmaCiXUmSrP16Gz8Jdzq6AJESY1EAANmmwha15uR3c1bsS)).
 */

import type {IStaticSite, IStaticSiteOptions} from "./modules/staticSiteGenerator/interface.js";
import type {ManagedRouteKind} from "./modules/staticSiteGenerator/editorRoutes.js";
import type IGeesomeGoogleAuthorizationModule from './modules/googleAuthorization/interface.js';
import type IGeesomePaymentsModule from './modules/payments/interface.js';
import type IGeesomeMembershipModule from './modules/membership/interface.js';
import IGeesomeEntityJsonManifestModule from "./modules/entityJsonManifest/interface.js";
import IGeesomeAccountStorageModule from "./modules/accountStorage/interface.js";
import IGeesomeAsyncOperationModule from "./modules/asyncOperation/interface.js";
import IGeesomeCommunicatorModule from "./modules/communicator/interface.js";
import IGeesomeStaticIdModule from "./modules/staticId/interface.js";
import IGeesomeStorageModule from "./modules/storage/interface.js";
import IGeesomeStorageSpaceModule from "./modules/storageSpace/interface.js";
import IGeesomeActivityPubModule from "./modules/activityPub/interface.js";
import ISocNetPublishingModule from './modules/socNetPublishing/interface.js';
import IGeesomeTelegramClient from './modules/telegramClient/interface.js';
import IGeesomeBlueskyModule from "./modules/bluesky/interface.js";
import IGeesomeDriversModule from "./modules/drivers/interface.js";
import IGeesomeContentModule from "./modules/content/interface.js";
import IGeesomeInviteModule from "./modules/invite/interface.js";
import IGeesomeGroupModule from "./modules/group/interface.js";
import IGeesomePrivateGroupModule from "./modules/privateGroup/interface.js";
import IGeesomeChatModule from "./modules/chat/interface.js";
import IGeesomeImageCompositionModule from "./modules/imageComposition/interface.js";
import IGeesomeApiModule from "./modules/api/interface.js";
import IGeesomeArchiveModule from './modules/archive/interface.js';
import IGeesomeAssetModule from "./modules/asset/interface.js";
import {GeesomeEmitter} from "./events.js";
import {
  CorePermissionName,
  IContent,
  IGeesomeDatabaseModule,
  IInvite,IListParams,
  IUser, IUserApiKey,
  IUserLimit, UserLimitName
} from "./modules/database/interface.js";

type ContentHookArguments = [userId: number, content: IContent, options: object];
type PostHookArguments = [userId: number, postId: number];

// Created for a single storage authorization and the corresponding header hooks.
export type StorageReadContext = {
  publication?: {storageId: string; options: Partial<IStaticSiteOptions>; imageSha256?: string; kind: ManagedRouteKind | 'independent-page' | 'independent-image' | 'owner-page' | 'owner-resource'};
  siteHeaders?: {storageId: string; site?: IStaticSite; headers: Record<string, string>};
};

/** Extend this interface when adding a new hook to a feature module. */
export interface HookArguments {
  beforeUserRegistering: [userId: null, user: IUserInput, options: {checkMessage: string}];
  afterUserRegistering: [userId: number, user: IUserInput];
  beforeEntityManifestStore: [userId: number, entity: string, record: object, manifest: object];
  beforeContentAdding: ContentHookArguments;
  afterContentAdding: ContentHookArguments;
  existsContentAdding: ContentHookArguments;
  getStorageResponseHeaders: [storageId: string, context?: StorageReadContext];
  isStorageIdAllowed: [storageId: string, context?: StorageReadContext];
  canCreatePostInGroup: [userId: number, groupId: number];
  afterPostManifestUpdate: PostHookArguments;
  afterPrivatePostManifestUpdate: PostHookArguments;
  getForeignAccountAuthorizationProvider: [];
}

export interface IGeesomeApp {
  config: any;
  events: GeesomeEmitter;

  frontendStorageId;

  docsStorageId;

  //modules
  ms: {
    api: IGeesomeApiModule;
    content: IGeesomeContentModule,
    asyncOperation: IGeesomeAsyncOperationModule;
    archive: IGeesomeArchiveModule;
    googleAuthorization?: IGeesomeGoogleAuthorizationModule;
    payments?: IGeesomePaymentsModule;
    membership?: IGeesomeMembershipModule;
    staticSiteGenerator?: any;
    asset: IGeesomeAssetModule;
    staticId: IGeesomeStaticIdModule;
    invite: IGeesomeInviteModule;
    group: IGeesomeGroupModule;
    privateGroup?: IGeesomePrivateGroupModule;
    chat: IGeesomeChatModule;
    imageComposition: IGeesomeImageCompositionModule;
    accountStorage: IGeesomeAccountStorageModule;
    storage: IGeesomeStorageModule;
    storageSpace: IGeesomeStorageSpaceModule;
    activityPub: IGeesomeActivityPubModule;
    bluesky: IGeesomeBlueskyModule;
    telegramClient: IGeesomeTelegramClient;
    socNetPublishing: ISocNetPublishingModule;
    socNetStatistics: ReturnType<typeof import('./modules/socNetStatistics/index.js').getModule>;
    clientReleases?: ReturnType<typeof import('./modules/clientReleases/index.js').getModule> | {enabled: false};
    /** @deprecated Use socNetPublishing. */
    localClient: ISocNetPublishingModule;
    communicator: IGeesomeCommunicatorModule;
    entityJsonManifest: IGeesomeEntityJsonManifestModule;
    database: IGeesomeDatabaseModule;
    drivers: IGeesomeDriversModule;
  };

  checkModules(modulesList: string[]);

  setup(userData: IUserInput): Promise<{user: IUser, apiKey: string}>;

  registerUser(userData: IUserInput): Promise<IUser>;

  loginPassword(usernameOrEmail, password): Promise<IUser>;

  updateUser(userId, updateData): Promise<IUser>;

  checkUserId(userId, targetId, createIfNotExist?): Promise<number>;

  generateUserApiKey(userId, apiKeyData, skipPermissionCheck?): Promise<string>;

  updateApiKey(userId, id, updateData): Promise<void>;

  getApiKeyId(apiKey): Promise<number>;

  /** @deprecated Use getApiKeyId instead. */
  getApyKeyId(apiKey): Promise<number>;

  getUserApiKeyById(userId, apiKeyId): Promise<IUserApiKey>;

  /** @deprecated Use getUserApiKeyById instead. */
  getUserApyKeyById(userId, apiKeyId): Promise<IUserApiKey>;

  getUserByApiToken(apiKey): Promise<{user: IUser | null, apiKey: IUserApiKey | null}>;

  runWithApiKey(apiKey: IUserApiKey, callback): Promise<any>;

  getUserApiKeys(userId, isDisabled?, search?, listParams?: IListParams): Promise<IUserApiKeysListResponse>;

  setUserLimit(adminId, limitData: IUserLimit): Promise<IUserLimit>;

  checkUserCan(userId, permission, apiKey?: IUserApiKey): Promise<void>;

  isUserCan(userId, permission, apiKey?: IUserApiKey): Promise<boolean>;

  isAdminCan(userId, permission, apiKey?: IUserApiKey): Promise<boolean>;

  getDataStructure(dataId, isResolve?);

  saveDataStructure(data);

  getAllUserList(adminId, searchString, listParams?: IListParams): Promise<IUserListResponse>;

  getUserLimit(adminId, userId, limitName): Promise<IUserLimit>;

  getUserLimitRemained(userId, limitName: UserLimitName): Promise<number>;

  generateAndSaveManifest(entityName, entityObj): Promise<string>; //returns hash

  encryptTextWithAppPass(text): Promise<string>;

  decryptTextWithAppPass(text): Promise<string>;

  callHook<K extends keyof HookArguments>(callFromModule: string, name: K, args: HookArguments[K]): Promise<any[]>;

  callHookCheckAllowed<K extends keyof HookArguments>(callFromModule: string, name: K, args: HookArguments[K]): Promise<boolean>;

  getPeers(topic): Promise<any>;

  getBootNodes(userId, type?): Promise<string[]>;

  addBootNode(userId, address, type?): Promise<any>;

  removeBootNode(userId, address, type?): Promise<any>;

  stop(): Promise<void>;

  flushDatabase(): Promise<void>;
}

export interface IUserInput extends Record<string, any> {
  name: string;
  email?: string;
  password?: string;

  permissions?: CorePermissionName[];

  joinedByInviteId?: number;
}

export interface IUserAuthResponse {
  apiKey: string;
  user: IUser;
}

export interface IUserAuthMessageResponse {
  id: number;
  provider: string;
  address: string;
  message: string;
}

export interface IContentInput {
  /**
   * Bind content to specific group
   */
  groupId?: any;
  /**
   * Save in specific folder in user file catalog. Not working with "path" field.
   */
  folderId?: number;
  /**
   * Save by specific path in user file catalog. /var/www/my-site/index.html for example
   */
  path?: string;
  /**
   * Enable async operation (File will be saved in background, response will contain "asyncOperationId" property, that can be used in get-async-operation)
   */
  async?: boolean;
}

export interface IFileContentInput extends IContentInput {
  /**
   * Multipart form-data file field.
   */
  file: any;
  /**
   * Opaque encrypted-chat attachment reservation to bind after persistence.
   */
  chatAttachmentReservationId?: string;
  /**
   * Source/processing driver. A string (e.g. "youtubeVideo") selects an upload driver from geesome-node/drivers/upload, or an object for more control: `{ name?, params?, raw? }`. Set `raw: true` to store the original bytes unchanged — skips video transcoding and preview generation, so the stored content CID matches the uploaded file (useful for archival/hash-binding and to avoid transcode timeouts on large media). Combine with a source name, e.g. `{ "name": "youtubeVideo", "raw": true }`. In multipart form-data, pass the object as a JSON string.
   */
  driver?: string | { name?: string, module?: string, params?: any, raw?: boolean };
}

export interface IDataContentInput extends IContentInput {
  /**
   * Raw content to store.
   */
  content?: any;
  /**
   * File name used for stored content metadata.
   */
  fileName?: string;
  name?: string;
  /**
   * Content MIME type override.
   */
  mimeType?: string;
  /**
   * Source/processing driver. A string (e.g. "youtubeVideo") selects an upload driver from geesome-node/drivers/upload, or an object for more control: `{ name?, params?, raw? }`. Set `raw: true` to store the original bytes unchanged — skips video transcoding and preview generation, so the stored content CID matches the uploaded file (useful for archival/hash-binding and to avoid transcode timeouts on large media). Combine with a source name, e.g. `{ "name": "youtubeVideo", "raw": true }`. In multipart form-data, pass the object as a JSON string.
   */
  driver?: string | { name?: string, module?: string, params?: any, raw?: boolean };
}

export interface IUrlContentInput extends IContentInput {
  url: string;
  /**
   * Source/processing driver. A string (e.g. "youtubeVideo") selects an upload driver from geesome-node/drivers/upload, or an object for more control: `{ name?, params?, raw? }`. Set `raw: true` to store the original bytes unchanged — skips video transcoding and preview generation, so the stored content CID matches the uploaded file (useful for archival/hash-binding and to avoid transcode timeouts on large media). Combine with a source name, e.g. `{ "name": "youtubeVideo", "raw": true }`. In multipart form-data, pass the object as a JSON string.
   */
  driver?: string | { name?: string, module?: string, params?: any, raw?: boolean };
  mimeType?: string;
}

export interface ManifestToSave {
  manifestStorageId;
  path?;
}

export interface IInvitesListResponse {
  list: IInvite[];
  total: number;
}

export interface IUserApiKeySummary {
  id: number;
  title: string | null;
  type: string | null;
  scopes: string[];
  createdAt: Date | null;
  updatedAt: Date | null;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revoked: boolean;
}

export interface IUserApiKeysListResponse {
  list: IUserApiKeySummary[];
  total: number;
}

export interface IUserListResponse {
  list: IUser[];
  total: number;
}

export interface IContentListResponse {
  list: IContent[];
  total: number;
}

export interface IBooleanResultResponse {
  result: boolean;
}

export interface IValidResponse {
  valid: boolean;
}

export interface IStringResultResponse {
  result: string;
}

export interface IListQueryInput {
  search?: string;
  limit?: number;
  offset?: number;
  sortBy?: string;
  sortDir?: string;
}

export interface IPostListQueryInput extends IListQueryInput {
  cursorPublishedAt?: string | Date;
  cursorId?: number | string;
  includeTotal?: boolean;
}

export interface IUserUpdateInput {
  title?: string;
  description?: string;
  email?: string;
  avatarImageId?: number;
}

export interface IUserApiKeyInput {
  title?: string;
  type?: string;
  permissions?: string;
  scopes?: string[] | string;
  expiredOn?: Date | string;
  isDisabled?: boolean;
}

export interface ITokenInput {
  token: string;
}

export interface IUserIdInput {
  userId: number;
}

export interface ICorePermissionInput {
  userId: number;
  permissionName: string;
}

export interface ICorePermissionListInput {
  userId: number;
  permissionNameList: string[];
}

export interface IUserLimitInput {
  userId: number;
  name: string;
  value?: number;
  period?: string;
}

export interface IBootNodeInput {
  address: string;
  type?: string;
}

export interface IStorageObjectInput {
  [key: string]: any;
}

export interface IStorageObjectResponse {
  storageId: string;
  data?: any;
}

export interface INodeAddressListResponse {
  result: string[];
}

export interface IStorageIdListInput {
  idList: string[];
}

export interface IContentStatResponse {
  size?: number;
  type?: string;
  mimeType?: string;
}

export interface IPinOptionsInput {
  [key: string]: string | number | boolean | null;
}

export interface IPinAccountListResponse {
  list: any[];
}

export interface IPinServiceResponse {
  data?: any;
  status?: number;
  statusText?: string;
}

export interface IForeignAccountLookupInput {
  provider: string;
  address: string;
}
