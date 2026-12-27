/*
 * Copyright ©️ 2018-2020 Galt•Project Society Construction and Terraforming Company
 * (Founded by [Nikolai Popeka](https://github.com/npopeka)
 *
 * Copyright ©️ 2018-2020 Galt•Core Blockchain Company
 * (Founded by [Nikolai Popeka](https://github.com/npopeka) by
 * [Basic Agreement](ipfs/QmaCiXUmSrP16Gz8Jdzq6AJESY1EAANmmwha15uR3c1bsS)).
 */

import type {DatabaseConnectionDiagnosticsSnapshot} from './connectionDiagnostics.js';
import type {DatabaseConnectionBudget} from './connectionBudget.js';

export interface IGeesomeDatabaseModule {
  sequelize: any;
  models: any;
  config: any;

  getDriver():  Promise<any>;

  getSessionStore(): any;

  stop(): Promise<void>;

  getConnectionDiagnostics(): Promise<DatabaseConnectionDiagnosticsSnapshot>;

  getConnectionBudget(): DatabaseConnectionBudget | null;

  flushDatabase(): Promise<void>;

  addApiKey(apiKey): Promise<IUserApiKey>;

  getApiKey(id): Promise<IUserApiKey>;

  getApiKeyByHash(valueHash: string): Promise<IUserApiKey>;

  getApiKeysByUser(userId: number, isDisabled?: boolean, search?: string, listParams?: IListParams): Promise<IUserApiKey[]>;

  getApiKeysCountByUser(userId: number, isDisabled?: boolean, search?: string): Promise<number>;

  updateApiKey(id, updateData): Promise<void>;

  addContent(content: IContent): Promise<IContent>;

  updateContent(id, updateData: any): Promise<void>;

  deleteContent(id): Promise<void>;

  restoreContent(id): Promise<IContent>;

  purgeDeletedContent(id): Promise<number>;

  getStorageObjectByStorageId(storageId): Promise<IStorageObjectRecord>;

  setStorageObjectSha256(storageId: string, sha256: string): Promise<void>;

  getStorageObjectByIdentity(identityType: string, identityId: string): Promise<IStorageObjectRecord | null>;

  syncStorageObject(storageObjectData: Partial<IStorageObjectRecord>, options?): Promise<IStorageObjectRecord | null>;

  syncStorageObjectIdentity(storageId: string, identityData: IStorageObjectIdentityData, options?): Promise<IStorageObjectRecord | null>;

  syncStorageObjectForContent(content: Partial<IContent>, options?): Promise<IStorageObjectRecord | null>;

  syncStorageObjectReference(referenceData: Partial<IStorageObjectReferenceRecord>, options?): Promise<IStorageObjectReferenceRecord | null>;

  replaceStorageObjectReferences(sourceStorageId: string, referenceType: StorageObjectReferenceType, references: Partial<IStorageObjectReferenceRecord>[], options?): Promise<IStorageObjectReferenceRecord[]>;

  syncContentDependencies(parentContentId: number, dependencies: Partial<IContentDependencyRecord>[], options?): Promise<IContentDependencyRecord[]>;

  getContentDependencies(parentContentId: number, options?): Promise<IContentDependencyRecord[]>;

  markStorageObjectPinnedByContent(content: IContent, options?): Promise<IStorageObjectRecord>;

  getSharedStorageMetadataByStorageId(storageId, opts?: {includePreviews?: boolean}): Promise<IStorageObjectRecord | IContent>;

  getContentList(accountAddress, listParams?: IListParams): Promise<IContent[]>;

  getUserContentListByIds(userId, contentIds, options?: {transaction?: any}): Promise<IContent[]>;

  getContent(id, options?: {includeDeleted?: boolean}): Promise<IContent>;

  getContentByStorageId(storageId, findByPreviews?): Promise<IContent>;

  getSharedContentByStorageId(storageId, opts?: {includePreviews?: boolean}): Promise<IContent>;

  getSharedContentByManifestId(manifestId): Promise<IContent>;

  countStorageIdReferences(storageId, excludeContentId?, options?: IStorageIdReferenceOptions): Promise<IStorageIdReferenceCounts>;

  registerStorageIdReferenceSource?(source: IStorageIdReferenceSource): void;

  getStorageObjectPinProvenance(storageId: string): Promise<IStorageObjectPinProvenance>;

  countContentReferences(contentId): Promise<IContentReferenceCounts>;

  getContentDeleteSafety(content: IContent | number, options?: IContentDeleteSafetyOptions): Promise<IContentDeleteSafety>;

  getStorageObjectDeleteSafety(storageId: string, options?: IStorageIdReferenceOptions): Promise<IStorageObjectDeleteSafety>;

  getContentByStorageAndUserId(storageId, userId): Promise<IContent>;

  getContentByStorageIdListAndUserId(storageIdList, userId): Promise<IContent[]>;

  getContentByManifestId(manifestId): Promise<IContent>;

  getContentByManifestAndUserId(manifestId, userId): Promise<IContent>;

  getObjectByStorageId(storageId, resolveProp?): Promise<IObject>;

  addObject(objectData): Promise<IObject>;

  getUsersCount(): Promise<number>;

  addUser(user: IUser): Promise<IUser>;

  updateUser(id, updateData: any): Promise<void>;

  getUserByName(name): Promise<IUser>;

  getUserByNameOrEmail(nameOrEmail): Promise<IUser>;

  getUser(id): Promise<IUser>;

  getUserByManifestId(manifestId, staticManifestId): Promise<IUser>;

  addUserFriend(userId, friendId): Promise<void>;

  removeUserFriend(userId, friendId): Promise<void>;

  getUserFriends(userId, search?, limitParams?: IListParams): Promise<IUser[]>;

  getUserFriendsCount(userId, search?): Promise<number>;

  addCorePermission(userId, permissionName): Promise<void>;

  removeCorePermission(userId, permissionName): Promise<void>;

  setCorePermissions(userId, permissionNames: string[]): Promise<void>;

  getCorePermissions(userId): Promise<ICorePermission[]>;

  isHaveCorePermission(userId, permissionName): Promise<boolean>;

  getAllUserList(searchString?, listParams?: IListParams): Promise<IUser[]>;

  getAllUserCount(searchString): Promise<number>;

  getAllContentList(searchString, listParams?: IListParams): Promise<IContent[]>;

  getAllContentCount(searchString): Promise<number>;

  getDeletedContentList(searchString, listParams?: IListParams): Promise<IContent[]>;

  getDeletedContentCount(searchString): Promise<number>;

  getDeletedContentPurgeCandidateList(cutoff: Date, listParams?: IListParams): Promise<IContent[]>;

  getDeletedContentPurgeCandidateCount(cutoff: Date): Promise<number>;

  addUserContentAction(userContentActionData): Promise<IUserContentAction>;

  addContentWithUserContentAction(content: IContent, userContentActionData: IUserContentAction, limitName?: UserLimitName): Promise<IContent>;

  getUserContentActionsSizeSum(userId, name, periodTimestamp?, options?): Promise<number>;

  addUserLimit(limitData): Promise<IUserLimit>;

  updateUserLimit(limitId, limitData): Promise<void>;

  getUserLimit(userId, name): Promise<IUserLimit>;

  getValue(key: string): Promise<string>;

  setValue(key: string, content: string): Promise<void>;

  clearValue(key: string): Promise<void>;

  setDefaultListParamsValues(listParams: IListParams, defaultParams?: IListParamsOptions);
}

export interface IInvite {
  id?: number;
  title?: string;
  code?: string;
  limits?: string;
  permissions?: string;
  groupsToJoin?: string;
  maxCount?: number;
  isActive?: boolean;
  createdById?: number;
}

export interface IListParams {
  limit?: number;
  offset?: number;
  sortBy?: string;
  sortDir?: string;
  includeTotal?: boolean;
}

export interface IListParamsOptions extends IListParams {
  allowedSortBy?: string[];
  maxLimit?: number;
}

export interface IUserApiKey {
  id?: number;
  title?: string;
  userId: number;
  valueHash: string;
  type?: string;
  permissions?: string;
  scopes?: string;
  expiredOn?: Date;
  lastUsedAt?: Date;
  isDisabled: boolean;
}

export interface IContent {
  id?: number;
  storageType: ContentStorageType;
  mimeType: ContentMimeType;
  isRemote?: boolean;
  extension?: string;
  view?: ContentView;
  name?: string;
  description?: string;
  size?: number;
  server?: string;
  isPublic?: boolean;
  isPinned?: boolean;
  isDeleted?: boolean;
  deletedAt?: Date;
  peersCount?: number;
  userId: number;
  groupId?: number;
  localId?: number;
  largePreviewSize?: number;
  largePreviewStorageId?: string;
  mediumPreviewSize?: number;
  mediumPreviewStorageId?: string;
  smallPreviewSize?: number;
  smallPreviewStorageId?: string;
  previewMimeType?: ContentMimeType;
  previewExtension?: string;
  storageId?: string;
  staticStorageId?: string;
  manifestStorageId?: string;
  manifestStaticStorageId?: string;
  postsContents?: {position?, view?, isPrivate?: boolean};
  /** Visibility of this attachment in a public post projection, not file ownership. */
  isPrivate?: boolean;

  encryptedManifestStorageId?: string;
  propertiesJson?: string;
  toJSON?(): string;
}

export interface IStorageObjectRecord {
  id?: number;
  storageId: string;
  storageType?: ContentStorageType;
  mimeType?: ContentMimeType;
  extension?: string;
  size?: number;
  sha256?: string;
  largePreviewSize?: number;
  largePreviewStorageId?: string;
  mediumPreviewSize?: number;
  mediumPreviewStorageId?: string;
  smallPreviewSize?: number;
  smallPreviewStorageId?: string;
  previewMimeType?: ContentMimeType;
  previewExtension?: string;
  isPinned?: boolean;
  identityType?: string;
  identityId?: string;
  identityUrl?: string;
  identityUpdatedAt?: Date;
  toJSON?(): any;
}

export interface IStorageObjectIdentityData {
  identityType: string;
  identityId: string;
  identityUrl?: string;
  identityUpdatedAt?: Date;
}

export interface IStorageObjectReferenceRecord {
  id?: number;
  sourceStorageId: string;
  targetStorageId: string;
  referenceType: StorageObjectReferenceType;
  source?: string;
  name?: string;
  targetType?: string;
  targetSize?: number;
  toJSON?(): any;
}

export interface IStorageIdReferenceCounts {
  otherContents: number;
  previewRefs: number;
  pinnedStorageObjects: number;
  remotePinRefs: number;
  derivedStorageRefs: number;
  storageObjectChildRefs: number;
  pinProvenance: IStorageObjectPinProvenance;
}

export interface IStorageIdReferenceSource {
  model?: any;
  columns?: string[];
  name?: string;
  count?: (storageId: string) => Promise<number>;
}

export interface IStorageObjectPinProvenance {
  // Current writes use StorageObject for local intent, but historical rows may
  // contain remote-derived state and remain explicitly ambiguous until audited.
  storageObjectPinRefs: number;
  contentPinRefs: number;
  // Confirmed claims prove remote availability; protected claims additionally
  // include uncertain nonterminal attempts that must fail closed for deletion.
  confirmedRemotePinRefs: number;
  protectedRemotePinRefs: number;
  hasLocalOrLegacyPin: boolean;
  hasConfirmedRemotePin: boolean;
  isConfirmedPinned: boolean;
  isDeletionProtected: boolean;
}

export interface IStorageIdReferenceOptions {
  ignoreDeletedContentSources?: boolean;
  excludeFileCatalogItemId?: number;
  excludeContentId?: number;
}

export interface IContentReferenceCounts {
  siteEditorDrafts: number;
  posts: number;
  contentDependencies: number;
  imageCompositionOperations: number;
  imageCompositionIdentities: number;
  fileCatalogItems: number;
  groupAvatars: number;
  groupCovers: number;
  userAvatars: number;
  pinnedContents: number;
}

export interface IContentDeleteSafetyOptions {
  allowedFileCatalogItems?: number;
  excludeFileCatalogItemId?: number;
}

export type ContentDeleteSafetyBlockerScope = 'content' | 'storage';

export interface IContentDeleteSafetyBlocker {
  scope: ContentDeleteSafetyBlockerScope;
  key: string;
  count: number;
  allowedCount?: number;
}

export interface IContentDeleteSafety {
  contentRefs: IContentReferenceCounts;
  storageRefs: IStorageIdReferenceCounts;
  contentBlockers: IContentDeleteSafetyBlocker[];
  storageBlockers: IContentDeleteSafetyBlocker[];
  blockers: IContentDeleteSafetyBlocker[];
  safeToDestroyContent: boolean;
  safeToRemovePhysical: boolean;
}

export interface IStorageObjectDeleteSafety {
  storageId: string;
  storageRefs: IStorageIdReferenceCounts;
  storageBlockers: IContentDeleteSafetyBlocker[];
  blockers: IContentDeleteSafetyBlocker[];
  safeToRemovePhysical: boolean;
}

export interface IContentData {
  id;
  type;
  name?;
  description?;
  text?;
  json?;
  storageId;
  previewStorageId;
  previewExtension;
  extension;
  mimeType;
  size?;
  view;
  manifestId;
  url?;
  previewUrl?;
}

export interface IContentDataProjectionOptions {
  includeText?: boolean;
  includeJson?: boolean;
  bodyTextCache?: Map<string, string>;
  bodyTextCacheMaxEntries?: number;
}

export interface IObject {
  id?: number;

  storageId: string;
  data: string;
}

export enum ContentStorageType {
  IPFS = 'ipfs',
  IPLD = 'ipld'
}

export enum StorageObjectReferenceType {
  GeneratedOutputChild = 'generated-output-child',
  Preview = 'preview'
}

export enum ContentDependencyRole {
  ImageCompositionOriginal = 'image-composition-original',
  ImageCompositionSticker = 'image-composition-sticker'
}

export interface IContentDependencyRecord {
  id?: number;
  parentContentId: number;
  childContentId: number;
  role: ContentDependencyRole;
  position: number;
  toJSON?(): any;
}

export enum ContentMimeType {
  Unknown = 'unknown',
  Directory = 'directory',
  Text = 'text',
  TextHtml = 'text/html',
  TextMarkdown = 'text/md',
  ImagePng = 'image/png',
  ImageJpg = 'image/jpg'
}

export enum ContentView {
  Attachment = 'attachment',
  Media = 'media',
  Contents = 'contents',
  Link = 'link'
}

export interface IUser {
  id?: number;
  name: string;
  description?: string;
  email: string;
  passwordHash: string;
  title?: string;
  storageAccountId?: string;
  isRemote?: boolean;
  avatarImageId?: number;
  avatarImage?: IContent;
  manifestStorageId?: string;
  manifestStaticStorageId?: string;

  joinedByInviteId?: number;

  addFriends?(users: IUser[]);
  removeFriends?(users: IUser[]);
  getFriends?(options): IUser[];
  countFriends?(options?): number;
}

export interface IUserContentAction {
  id?: number;
  name: UserContentActionName;
  size: number;
  userId: number;
  userApiKeyId?: number;
  contentId?: number;
}

export enum UserContentActionName {
  Upload = 'upload',
  Pin = 'pin'
}

export interface IUserLimit {
  id?: number;
  name: UserLimitName;
  value: number;
  userId: number;
  adminId: number;
  periodTimestamp: number;
  isActive: boolean;
}

export enum UserLimitName {
  SaveContentSize = 'save_content:size'
}

export interface ICorePermission {
  id?: number;
  name: string;
  title?: string;
  isActive: boolean;
  userId: number;
}

export enum CorePermissionName {
  UserAll = 'user:all',
  UserSaveData = 'user:save_data',
  UserApiKeyManagement = 'user:api_key_management',
  UserFileCatalogManagement = 'user:fileCatalog:all',
  UserGroupManagement = 'user:group:all',
  UserFriendsManagement = 'user:friends_management',
  UserAccountManagement = 'user:account_management',

  AdminAll = 'admin:all',
  AdminRead = 'admin:read',
  AdminMembershipSites = 'admin:membership:sites',
  AdminMembershipSiteBodyEnd = 'admin:membership:site_body_end',
  AdminAddUser = 'admin:add_user',
  AdminSetPermissions = 'admin:set_permissions',
  AdminSetUserLimit = 'admin:set_user_limit',
  AdminAddUserApiKey = 'admin:add_user_api_key',
  AdminAddBootNode = 'admin:add_boot_node',
  AdminRemoveBootNode = 'admin:remove_boot_node'
}

export enum GroupPermissionName {
  EditGeneralData = 'group:edit_general'
}
