import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {QueryTypes, Sequelize} from 'sequelize';
import databaseConfig from '../app/modules/database/config.js';

type MigrationModule = 'database' | 'group' | 'staticSiteGenerator' | 'socNetImport';

type CoveredMigration = {
  module: MigrationModule;
  file: string;
  verifies: string[];
};

type Requirement = {
  table: string;
  columns?: string[];
};

type ExpectedColumn = Requirement & {
  type: string;
};

type ExpectedIndex = Requirement & {
  name: string;
  columns: string[];
  unique?: boolean;
  predicateIncludes?: string[];
};

type CountCheck = {
  name: string;
  requirements: Requirement[];
  sql: string;
};

type AuditResult = {
  status: 'pass' | 'fail' | 'skip';
  name: string;
  details?: string;
};

type ColumnInfo = {
  column_name: string;
  data_type: string;
  udt_name: string;
};

type IndexInfo = {
  name: string;
  table_name: string;
  unique: boolean;
  valid: boolean;
  ready: boolean;
  columns: string[];
  definition: string;
  predicate: string | null;
};

type CountRow = {
  count: string | number;
};

export type MigrationCoverageProblem = {
  kind: 'missing-file' | 'uncovered-file';
  file: string;
  module?: MigrationModule;
};

const rootDir = process.cwd();
const recentMigrationFloor = '20260500000000';

const migrationDirs: Record<MigrationModule, string> = {
  database: 'app/modules/database/migrations',
  group: 'app/modules/group/migrations',
  staticSiteGenerator: 'app/modules/staticSiteGenerator/migrations',
  socNetImport: 'app/modules/socNetImport/migrations',
};

const coveredMigrations: CoveredMigration[] = [
  {module: 'staticSiteGenerator', file: '20270101000000-hosting-registry.cjs', verifies: ['registry superseded by single domain migration']},
  {module: 'staticSiteGenerator', file: '20270101010000-single-domain-registry.cjs', verifies: ['single domain registry, zone guard and site references']},
  {module: 'staticSiteGenerator', file: '20261228020000-managed-origin.cjs', verifies: ['managed origin defaults off']},
  {module: 'staticSiteGenerator', file: '20261228010000-owner-site.cjs', verifies: ['owner CID defaults off']},
  {module: 'staticSiteGenerator', file: '20261228000000-independent-origin.cjs', verifies: ['site domain approval defaults off']},
  {module: 'database', file: '20261114000000-publication-destination-shuffle.cjs', verifies: ['destination shuffle defaults on and random delay defaults off', 'persisted per-destination random delay checks']},
  {module: 'database', file: '20261113000000-publication-destination-delay.cjs', verifies: ['nullable destination posting interval']},
  {module: 'database', file: '20261110001000-server-social-publishing.cjs', verifies: ['server publication account binding columns', 'server managed credential storage', 'server destination key uniqueness']},
  {module: 'database', file: '20261111000000-publication-confirmed-at.cjs', verifies: ['first publication acknowledgement time', 'destination confirmation-time index']},
  {module: 'database', file: '20261110003000-publication-content-type.cjs', verifies: ['canonical job content type', 'intent version gate', 'explicit policies']},
  {module: 'database', file: '20261110002000-publication-content-policy.cjs', verifies: ['destination content policy', 'frozen job content policy']},
  {module: 'database', file: '20261110000000-bind-publication-destinations.cjs', verifies: ['publication destination executor snapshot columns']},
  {
    module: 'database',
    file: '20261028000000-scope-payment-addresses-to-resources.cjs',
    verifies: ['resource-scoped HD assignment uniqueness', 'globally unique wallet indexes', 'legacy unassigned indexes retained'],
  },
  {
    module: 'database',
    file: '20260506000001-add-content-and-quota-indexes.cjs',
    verifies: ['content preview indexes', 'content manifest/user indexes', 'quota indexes', 'static-id dynamic lookup index'],
  },
  {
    module: 'database',
    file: '20260506000003-widen-size-columns-bigint.cjs',
    verifies: ['post/group/content-action/preview size columns are bigint'],
  },
  {
    module: 'database',
    file: '20260507000000-add-content-user-manifest-index.cjs',
    verifies: ['actor-scoped content manifest lookup index'],
  },
  {
    module: 'database',
    file: '20260507000001-add-ops-and-feed-indexes.cjs',
    verifies: ['async-operation indexes', 'auto-action indexes', 'category/feed/group-section indexes', 'static-rebind index'],
  },
  {
    module: 'database',
    file: '20260507000002-enforce-content-user-storage-unique.cjs',
    verifies: ['obsolete same-user content storage unique index is absent'],
  },
  {
    module: 'database',
    file: '20260510000000-enforce-user-limit-unique.cjs',
    verifies: ['user-limit user/name uniqueness'],
  },
  {
    module: 'database',
    file: '20260510000001-enforce-file-catalog-active-path-unique.cjs',
    verifies: ['file-catalog active path uniqueness and list index'],
  },
  {
    module: 'database',
    file: '20260510000002-enforce-pin-account-owner-name-unique.cjs',
    verifies: ['pin-account per-owner name uniqueness'],
  },
  {
    module: 'database',
    file: '20260511000000-add-auto-action-user-list-index.cjs',
    verifies: ['auto-action user management list index'],
  },
  {
    module: 'database',
    file: '20260511000001-add-operation-queue-retention-indexes.cjs',
    verifies: ['async-operation queue retention indexes'],
  },
  {
    module: 'database',
    file: '20260511000002-fix-object-cache-resolve-prop-key.cjs',
    verifies: ['object cache storage/resolveProp uniqueness', 'object cache storage-only unique index removal'],
  },
  {
    module: 'database',
    file: '20260511000003-add-auto-action-execution-claims.cjs',
    verifies: ['auto-action execution claim columns and index'],
  },
  {
    module: 'database',
    file: '20260513000000-add-content-bot-user-index.cjs',
    verifies: ['content-bot user list index'],
  },
  {
    module: 'database',
    file: '20260514000000-widen-category-section-size-columns.cjs',
    verifies: ['category/section size columns are bigint'],
  },
  {
    module: 'database',
    file: '20260515000001-widen-async-operation-output-text.cjs',
    verifies: ['async-operation output can store derived-state JSON'],
  },
  {
    module: 'database',
    file: '20260516000000-add-storage-object-pin-state.cjs',
    verifies: ['storage-object canonical pin state column'],
  },
  {
    module: 'database',
    file: '20260517000000-widen-auto-action-log-payloads-text.cjs',
    verifies: ['auto-action log payload columns can store JSON diagnostics'],
  },
  {
    module: 'database',
    file: '20260518000000-soft-delete-content-library-rows.cjs',
    verifies: ['content soft-delete columns', 'same-user content storage duplicates remain tolerated'],
  },
  {
    module: 'database',
    file: '20260623000000-add-storage-object-identity-columns.cjs',
    verifies: ['storage-object ownerless/federated identity columns and partial lookup index'],
  },
  {
    module: 'database',
    file: '20260623000001-drop-content-user-storage-unique.cjs',
    verifies: ['drops reverted same-user content storage unique index'],
  },
  {
    module: 'database',
    file: '20260731000000-add-agent-api-metadata.cjs',
    verifies: ['storage-object SHA-256 metadata', 'API-key integration metadata', 'async-operation request correlation'],
  },
  {module: 'group', file: '20261027000000-add-post-attachment-visibility.cjs', verifies: ['post-content per-attachment visibility column']},
  {
    module: 'group',
    file: '20260506000000-add-post-timeline-indexes.cjs',
    verifies: ['post timeline/manifest/local-id indexes', 'post-content indexes'],
  },
  {
    module: 'group',
    file: '20260506000002-add-permission-and-membership-indexes.cjs',
    verifies: ['group permission/member/admin indexes'],
  },
  {
    module: 'group',
    file: '20260509000000-add-tag-mention-autotag-indexes.cjs',
    verifies: ['tag/mention/auto-tag indexes and references'],
  },
  {
    module: 'group',
    file: '20260509000001-add-group-read-post-cursor.cjs',
    verifies: ['groupReads readPostId column'],
  },
  {
    module: 'group',
    file: '20260510000000-enforce-post-content-position-unique.cjs',
    verifies: ['post-content position uniqueness'],
  },
  {
    module: 'group',
    file: '20260510000001-enforce-post-group-local-unique.cjs',
    verifies: ['group-local post identity uniqueness', 'group high-water localId counters'],
  },
  {
    module: 'group',
    file: '20260510000002-enforce-post-source-identity-unique.cjs',
    verifies: ['social-import post source identity uniqueness'],
  },
  {
    module: 'group',
    file: '20260511000000-add-group-creator-list-index.cjs',
    verifies: ['creator-owned group listing index'],
  },
  {
    module: 'group',
    file: '20260514000001-add-group-manifest-post-cursor.cjs',
    verifies: ['group manifest post cursor columns and consistency checks'],
  },
  {
    module: 'group',
    file: '20260515000000-backfill-post-and-group-size-counters.cjs',
    verifies: ['post attachment size backfill', 'group size and availability counter backfill'],
  },
];

const expectedColumns: ExpectedColumn[] = [
  {table: 'publicationDestinations', columns: ['defaultDelayMinutes'], type: 'integer'},
  {table: 'publicationDestinations', columns: ['shuffleEnabled', 'randomDelayEnabled'], type: 'boolean'},
  {table: 'publicationDestinations', columns: ['randomDelayNextCheckAt'], type: 'timestamp with time zone'},
  {table: 'publicationJobs', columns: ['confirmedAt'], type: 'timestamp with time zone'},
  {table: 'publicationJobs', columns: ['serverAccountId'], type: 'integer'},
  {table: 'publicationJobs', columns: ['accountIdentity'], type: 'character varying'},
  {table: 'publicationDestinations', columns: ['accountIdentity'], type: 'character varying'},
  {table: 'publicationDestinations', columns: ['contentPolicy'], type: 'character varying'},
  {table: 'publicationJobs', columns: ['contentType'], type: 'character varying'},
  // Destination groups are model-sync-only new tables, not an upgrade migration.
  {table: 'publicationDestinationGroups', columns: ['destinationIds'], type: 'jsonb'},
  {table: 'publicationDestinationGroups', columns: ['revision'], type: 'integer'},
  {table: 'publicationJobs', columns: ['intentVersion'], type: 'integer'},
  {table: 'publicationJobs', columns: ['contentPolicy'], type: 'character varying'},
  {table: 'socNetAccounts', columns: ['serverCredentialsEncrypted'], type: 'text'},
  {table: 'publicationJobs', columns: ['destinationId'], type: 'integer'},
  {table: 'publicationJobs', columns: ['clientId'], type: 'character varying'},
  {table: 'publicationJobs', columns: ['executionMode'], type: 'character varying'},
  {table: 'payments_crypto_hd_accounts', columns: ['resourceId'], type: 'character varying'},
  {table: 'postsContents', columns: ['isPrivate'], type: 'boolean'},
  {table: 'posts', columns: ['size'], type: 'bigint'},
  {table: 'groups', columns: ['size'], type: 'bigint'},
  {table: 'userContentActions', columns: ['size'], type: 'bigint'},
  {table: 'contents', columns: ['largePreviewSize'], type: 'bigint'},
  {table: 'contents', columns: ['mediumPreviewSize'], type: 'bigint'},
  {table: 'contents', columns: ['smallPreviewSize'], type: 'bigint'},
  {table: 'contents', columns: ['isDeleted'], type: 'boolean'},
  {table: 'contents', columns: ['deletedAt'], type: 'timestamp with time zone'},
  {table: 'categories', columns: ['size'], type: 'bigint'},
  {table: 'groupSections', columns: ['size'], type: 'bigint'},
  {table: 'groupReads', columns: ['readPostId'], type: 'integer'},
  {table: 'groups', columns: ['manifestPostsCursorUpdatedAt'], type: 'timestamp with time zone'},
  {table: 'groups', columns: ['manifestPostsCursorId'], type: 'integer'},
  {table: 'autoActions', columns: ['executeClaimedAt'], type: 'timestamp with time zone'},
  {table: 'autoActions', columns: ['executeClaimExpiresAt'], type: 'timestamp with time zone'},
  {table: 'autoActionLogs', columns: ['error'], type: 'text'},
  {table: 'autoActionLogs', columns: ['response'], type: 'text'},
  {table: 'userAsyncOperations', columns: ['output'], type: 'text'},
  {table: 'storageObjects', columns: ['isPinned'], type: 'boolean'},
  {table: 'storageObjects', columns: ['identityType'], type: 'character varying'},
  {table: 'storageObjects', columns: ['identityId'], type: 'character varying'},
  {table: 'storageObjects', columns: ['identityUrl'], type: 'text'},
  {table: 'storageObjects', columns: ['identityUpdatedAt'], type: 'timestamp with time zone'},
  {table: 'storageObjects', columns: ['sha256'], type: 'character varying'},
  {table: 'userApiKeys', columns: ['lastUsedAt'], type: 'timestamp with time zone'},
  {table: 'userApiKeys', columns: ['scopes'], type: 'text'},
  {table: 'userAsyncOperations', columns: ['requestId'], type: 'character varying'},
  {table: 'storageObjectReferences', columns: ['sourceStorageId'], type: 'character varying'},
  {table: 'storageObjectReferences', columns: ['targetStorageId'], type: 'character varying'},
  {table: 'storageObjectReferences', columns: ['referenceType'], type: 'character varying'},
  {table: 'storageObjectReferences', columns: ['targetSize'], type: 'bigint'},
  {table: 'chatConversationHeads', columns: ['lastSequence'], type: 'bigint'},
  {table: 'chatEvents', columns: ['sequence'], type: 'bigint'},
  {table: 'chatEvents', columns: ['sourceSequence'], type: 'bigint'},
  {table: 'chatEvents', columns: ['sourceSyncUrl'], type: 'text'},
  {table: 'chatEvents', columns: ['senderBundleJson'], type: 'text'},
  {table: 'chatEventRecipients', columns: ['ownerId'], type: 'character varying'},
  {table: 'chatDeliveries', columns: ['acknowledgedSequence'], type: 'bigint'},
  {table: 'chatDeliveries', columns: ['acknowledgedHeadSequence'], type: 'bigint'},
  {table: 'chatSyncStates', columns: ['verifiedSourceSequence'], type: 'bigint'},
  {table: 'chatSyncStates', columns: ['scanAfterSourceSequence'], type: 'bigint'},
  {table: 'chatSyncStates', columns: ['lastSourceHeadSequence'], type: 'bigint'},
  {table: 'chatSyncJobs', columns: ['nextAttemptAt'], type: 'timestamp with time zone'},
  {table: 'chatSyncJobs', columns: ['failureCount'], type: 'integer'},
  {table: 'chatSyncJobs', columns: ['claimedAt'], type: 'timestamp with time zone'},
  {table: 'chatSyncJobs', columns: ['claimExpiresAt'], type: 'timestamp with time zone'},
  {table: 'chatSyncJobs', columns: ['claimToken'], type: 'character varying'},
  {table: 'privateGroupMembershipSnapshots', columns: ['version'], type: 'bigint'},
  {table: 'privateGroupMembershipDevices', columns: ['bundleJson'], type: 'text'},
  {table: 'privateGroupPostMemberships', columns: ['membershipVersion'], type: 'bigint'},
];

const expectedIndexes: ExpectedIndex[] = [
  {table: 'publicationJobs', name: 'publication_jobs_owner_destination_confirmed_idx', columns: ['userId', 'destinationId', 'confirmedAt'], predicateIncludes: ["'posted'"]},
  {name: 'publication_destination_groups_owner_key_unique', table: 'publicationDestinationGroups', columns: ['userId', 'requestKey'], unique: true},
  {name: 'publication_destination_groups_owner_idx', table: 'publicationDestinationGroups', columns: ['userId', 'id']},
  {name: 'publication_destinations_server_key_unique', table: 'publicationDestinations', columns: ['userId', 'executionMode', 'localKey'], unique: true, predicateIncludes: ["'server'"]},
  {name: 'payments_hd_accounts_resource_unique', table: 'payments_crypto_hd_accounts', columns: ['walletFingerprint', 'readerId', 'resourceId'], unique: true},
  {name: 'payments_crypto_hd_accounts_wallet_fingerprint_index', table: 'payments_crypto_hd_accounts', columns: ['walletFingerprint', 'index'], unique: true},
  {name: 'contents_large_preview_storage_idx', table: 'contents', columns: ['largePreviewStorageId']},
  {name: 'contents_medium_preview_storage_idx', table: 'contents', columns: ['mediumPreviewStorageId']},
  {name: 'contents_small_preview_storage_idx', table: 'contents', columns: ['smallPreviewStorageId']},
  {name: 'contents_user_created_idx', table: 'contents', columns: ['userId', 'createdAt', 'id']},
  {name: 'contents_manifest_storage_idx', table: 'contents', columns: ['manifestStorageId']},
  {name: 'contents_user_manifest_storage_idx', table: 'contents', columns: ['userId', 'manifestStorageId']},
  {name: 'storage_objects_storage_id_unique', table: 'storageObjects', columns: ['storageId'], unique: true},
  {
    name: 'storage_objects_identity_idx',
    table: 'storageObjects',
    columns: ['identityType', 'identityId'],
    predicateIncludes: ['"identityType" IS NOT NULL', '"identityId" IS NOT NULL']
  },
  {name: 'storage_objects_large_preview_storage_idx', table: 'storageObjects', columns: ['largePreviewStorageId']},
  {name: 'storage_objects_medium_preview_storage_idx', table: 'storageObjects', columns: ['mediumPreviewStorageId']},
  {name: 'storage_objects_small_preview_storage_idx', table: 'storageObjects', columns: ['smallPreviewStorageId']},
  {name: 'storage_objects_updated_idx', table: 'storageObjects', columns: ['updatedAt', 'id']},
  {name: 'storage_objects_sha256_idx', table: 'storageObjects', columns: ['sha256', 'id']},
  {name: 'assets_user_storage_unique', table: 'assets', columns: ['userId', 'storageId'], unique: true},
  {name: 'assets_user_sha_idx', table: 'assets', columns: ['userId', 'sha256', 'id']},
  {name: 'asset_idempotency_user_namespace_key_unique', table: 'assetIdempotencyKeys', columns: ['userId', 'namespace', 'key'], unique: true},
  {name: 'asset_batches_user_key_unique', table: 'assetBatches', columns: ['userId', 'idempotencyKey'], unique: true},
  {name: 'asset_batch_items_batch_logical_unique', table: 'assetBatchItems', columns: ['assetBatchId', 'logicalId'], unique: true},
  {name: 'storage_object_refs_source_target_type_unique', table: 'storageObjectReferences', columns: ['sourceStorageId', 'targetStorageId', 'referenceType'], unique: true},
  {name: 'storage_object_refs_target_type_idx', table: 'storageObjectReferences', columns: ['targetStorageId', 'referenceType']},
  {name: 'storage_object_refs_source_idx', table: 'storageObjectReferences', columns: ['sourceStorageId']},
  {name: 'storage_object_refs_updated_idx', table: 'storageObjectReferences', columns: ['updatedAt', 'id']},
  {name: 'objects_storage_resolve_prop_unique', table: 'objects', columns: ['storageId', 'resolveProp'], unique: true},
  {name: 'content_bots_user_id_idx', table: 'contentBots', columns: ['userId']},
  {name: 'file_catalog_items_content_idx', table: 'fileCatalogItems', columns: ['contentId']},
  {name: 'file_catalog_items_user_parent_list_idx', table: 'fileCatalogItems', columns: ['userId', 'parentItemId', 'isDeleted', 'type', 'createdAt', 'id']},
  {name: 'file_catalog_items_child_path_unique', table: 'fileCatalogItems', columns: ['parentItemId', 'userId', 'name'], unique: true},
  {name: 'file_catalog_items_root_path_unique', table: 'fileCatalogItems', columns: ['userId', 'name'], unique: true},
  {name: 'user_content_actions_user_name_created_idx', table: 'userContentActions', columns: ['userId', 'name', 'createdAt']},
  {name: 'user_content_actions_content_idx', table: 'userContentActions', columns: ['contentId']},
  {name: 'static_id_histories_dynamic_bound_idx', table: 'staticIdHistories', columns: ['dynamicId', 'boundAt']},
  {name: 'static_id_bindings_static_unique', table: 'staticIdBindings', columns: ['staticId'], unique: true},
  {name: 'static_id_bindings_dynamic_bound_idx', table: 'staticIdBindings', columns: ['dynamicId', 'boundAt']},
  {name: 'user_async_operations_user_process_name_created_idx', table: 'userAsyncOperations', columns: ['userId', 'inProcess', 'name', 'createdAt']},
  {name: 'user_async_operations_process_updated_idx', table: 'userAsyncOperations', columns: ['inProcess', 'updatedAt']},
  {name: 'user_operation_queues_async_operation_idx', table: 'userOperationQueues', columns: ['asyncOperationId']},
  {name: 'user_operation_queues_waiting_async_updated_idx', table: 'userOperationQueues', columns: ['isWaiting', 'asyncOperationId', 'updatedAt', 'id']},
  {name: 'auto_actions_active_execute_idx', table: 'autoActions', columns: ['isActive', 'executeOn']},
  {name: 'auto_actions_active_execute_claim_idx', table: 'autoActions', columns: ['isActive', 'executeOn', 'executeClaimExpiresAt', 'id']},
  {name: 'auto_actions_user_created_idx', table: 'autoActions', columns: ['userId', 'createdAt', 'id']},
  {name: 'auto_action_dedupe_keys_user_identity_unique', table: 'autoActionDedupeKeys', columns: ['userId', 'identityKey'], unique: true},
  {name: 'auto_action_dedupe_keys_action_idx', table: 'autoActionDedupeKeys', columns: ['autoActionId']},
  {name: 'auto_action_dedupe_keys_updated_idx', table: 'autoActionDedupeKeys', columns: ['updatedAt', 'id']},
  {name: 'groups_creator_type_deleted_created_idx', table: 'groups', columns: ['creatorId', 'type', 'isDeleted', 'createdAt', 'id']},
  {name: 'groups_static_rebind_idx', table: 'groups', columns: ['isDeleted', 'staticStorageUpdatedAt']},
  {name: 'user_limits_user_name_unique', table: 'userLimits', columns: ['userId', 'name'], unique: true},
  {name: 'category_admins_user_category_idx', table: 'categoryAdministrators', columns: ['userId', 'categoryId']},
  {name: 'category_admins_category_user_idx', table: 'categoryAdministrators', columns: ['categoryId', 'userId']},
  {name: 'category_members_user_category_idx', table: 'categoryMembers', columns: ['userId', 'categoryId']},
  {name: 'category_members_category_user_idx', table: 'categoryMembers', columns: ['categoryId', 'userId']},
  {name: 'category_groups_category_group_idx', table: 'categoryGroups', columns: ['categoryId', 'groupId']},
  {name: 'category_groups_group_category_idx', table: 'categoryGroups', columns: ['groupId', 'categoryId']},
  {name: 'category_group_membership_category_group_idx', table: 'categoryGroupsMemberships', columns: ['categoryId', 'groupId']},
  {name: 'category_group_membership_group_category_idx', table: 'categoryGroupsMemberships', columns: ['groupId', 'categoryId']},
  {name: 'group_sections_pivot_section_group_idx', table: 'groupSectionsPivots', columns: ['sectionId', 'groupId']},
  {name: 'group_sections_pivot_group_idx', table: 'groupSectionsPivots', columns: ['groupId']},
  {name: 'pin_accounts_user_name_unique', table: 'pinAccounts', columns: ['userId', 'name'], unique: true},
  {name: 'pin_accounts_group_name_unique', table: 'pinAccounts', columns: ['groupId', 'name'], unique: true},
  {name: 'posts_group_timeline_idx', table: 'posts', columns: ['groupId', 'isDeleted', 'status', 'publishedAt', 'id']},
  {name: 'posts_group_manifest_cursor_idx', table: 'posts', columns: ['groupId', 'status', 'updatedAt', 'id']},
  {name: 'posts_group_id_idx', table: 'posts', columns: ['groupId', 'id']},
  {name: 'posts_group_local_unique', table: 'posts', columns: ['groupId', 'localId'], unique: true},
  {name: 'posts_group_source_post_unique', table: 'posts', columns: ['groupId', 'source', 'sourceChannelId', 'sourcePostId'], unique: true},
  {name: 'posts_manifest_storage_id_idx', table: 'posts', columns: ['manifestStorageId']},
  {name: 'posts_contents_post_position_unique', table: 'postsContents', columns: ['postId', 'position'], unique: true},
  {name: 'posts_contents_content_idx', table: 'postsContents', columns: ['contentId']},
  {name: 'group_permissions_user_group_name_idx', table: 'groupPermissions', columns: ['userId', 'groupId', 'name']},
  {name: 'group_permissions_group_user_idx', table: 'groupPermissions', columns: ['groupId', 'userId']},
  {name: 'group_members_user_group_idx', table: 'groupMembers', columns: ['userId', 'groupId']},
  {name: 'group_members_group_user_idx', table: 'groupMembers', columns: ['groupId', 'userId']},
  {name: 'group_admins_user_group_idx', table: 'groupAdministrators', columns: ['userId', 'groupId']},
  {name: 'group_admins_group_user_idx', table: 'groupAdministrators', columns: ['groupId', 'userId']},
  {name: 'tags_name_idx', table: 'tags', columns: ['name']},
  {name: 'tags_manifest_storage_idx', table: 'tags', columns: ['manifestStorageId']},
  {name: 'tags_manifest_static_storage_idx', table: 'tags', columns: ['manifestStaticStorageId']},
  {name: 'tagged_posts_post_tag_idx', table: 'taggedPosts', columns: ['postId', 'tagId']},
  {name: 'tagged_posts_tag_post_idx', table: 'taggedPosts', columns: ['tagId', 'postId']},
  {name: 'mentions_source_post_idx', table: 'mentions', columns: ['sourcePostId']},
  {name: 'mentions_target_post_idx', table: 'mentions', columns: ['targetPostId']},
  {name: 'mentions_source_group_idx', table: 'mentions', columns: ['sourceGroupId']},
  {name: 'mentions_target_group_idx', table: 'mentions', columns: ['targetGroupId']},
  {name: 'mentions_creator_idx', table: 'mentions', columns: ['creatorId']},
  {name: 'mentions_manifest_storage_idx', table: 'mentions', columns: ['manifestStorageId']},
  {name: 'auto_tags_group_idx', table: 'autoTags', columns: ['groupId']},
  {name: 'auto_tags_result_tag_idx', table: 'autoTags', columns: ['resultTagId']},
  {name: 'auto_tags_required_tag1_idx', table: 'autoTags', columns: ['requiredTag1Id']},
  {name: 'auto_tags_required_tag2_idx', table: 'autoTags', columns: ['requiredTag2Id']},
  {name: 'auto_tags_required_tag3_idx', table: 'autoTags', columns: ['requiredTag3Id']},
  {name: 'auto_tags_required_tag4_idx', table: 'autoTags', columns: ['requiredTag4Id']},
  {name: 'auto_tags_required_tag5_idx', table: 'autoTags', columns: ['requiredTag5Id']},
  {name: 'chat_devices_user_device_unique', table: 'chatDevices', columns: ['userId', 'deviceId'], unique: true},
  {name: 'chat_devices_key_unique', table: 'chatDevices', columns: ['keyId'], unique: true},
  {name: 'chat_conversation_heads_conversation_unique', table: 'chatConversationHeads', columns: ['conversationId'], unique: true},
  {name: 'chat_events_message_unique', table: 'chatEvents', columns: ['messageId'], unique: true},
  {name: 'chat_events_conversation_sequence_unique', table: 'chatEvents', columns: ['conversationId', 'sequence'], unique: true},
  {name: 'chat_event_recipients_event_key_unique', table: 'chatEventRecipients', columns: ['chatEventId', 'keyId'], unique: true},
  {name: 'chat_event_receipts_event_user_unique', table: 'chatEventReceipts', columns: ['chatEventId', 'userId'], unique: true},
  {name: 'chat_deliveries_event_owner_unique', table: 'chatDeliveries', columns: ['chatEventId', 'recipientOwnerId'], unique: true},
  {name: 'chat_deliveries_due_idx', table: 'chatDeliveries', columns: ['state', 'nextAttemptAt']},
  {name: 'chat_deliveries_claim_idx', table: 'chatDeliveries', columns: ['state', 'nextAttemptAt', 'deliveryClaimExpiresAt', 'id']},
  {
    name: 'chat_sync_states_conversation_recipient_source_unique',
    table: 'chatSyncStates',
    columns: ['conversationId', 'recipientOwnerId', 'sourceOwnerId'],
    unique: true
  },
  {
    name: 'chat_sync_states_recipient_updated_idx',
    table: 'chatSyncStates',
    columns: ['recipientOwnerId', 'updatedAt', 'id']
  },
  {
    name: 'chat_sync_jobs_state_unique',
    table: 'chatSyncJobs',
    columns: ['chatSyncStateId'],
    unique: true
  },
  {
    name: 'chat_sync_jobs_due_idx',
    table: 'chatSyncJobs',
    columns: ['nextAttemptAt', 'claimExpiresAt', 'id']
  },
  {
    name: 'chat_sync_jobs_recipient_due_idx',
    table: 'chatSyncJobs',
    columns: ['recipientOwnerId', 'nextAttemptAt', 'id']
  },
  {
    name: 'private_group_membership_group_version_unique',
    table: 'privateGroupMembershipSnapshots',
    columns: ['groupId', 'version'],
    unique: true
  },
  {
    name: 'private_group_membership_group_created_idx',
    table: 'privateGroupMembershipSnapshots',
    columns: ['groupId', 'createdAt', 'id']
  },
  {
    name: 'private_group_membership_devices_snapshot_key_unique',
    table: 'privateGroupMembershipDevices',
    columns: ['privateGroupMembershipSnapshotId', 'keyId'],
    unique: true
  },
  {
    name: 'private_group_membership_devices_user_snapshot_idx',
    table: 'privateGroupMembershipDevices',
    columns: ['userId', 'privateGroupMembershipSnapshotId', 'id']
  },
  {
    name: 'private_group_post_membership_post_unique',
    table: 'privateGroupPostMemberships',
    columns: ['postId'],
    unique: true
  },
  {
    name: 'private_group_post_membership_group_version_idx',
    table: 'privateGroupPostMemberships',
    columns: ['groupId', 'membershipVersion', 'postId']
  },
];

const storageObjectMetadataColumns = [
  'storageType',
  'mimeType',
  'extension',
  'size',
  'largePreviewStorageId',
  'largePreviewSize',
  'mediumPreviewStorageId',
  'mediumPreviewSize',
  'smallPreviewStorageId',
  'smallPreviewSize',
  'previewMimeType',
  'previewExtension',
];

const countChecks: CountCheck[] = [
  {
    name: 'siteDomains.approvedOwnerCid is nullable and defaults to null',
    requirements: [{table: 'siteDomains'}],
    sql: `SELECT count(*) FROM (SELECT 1) AS expected WHERE NOT EXISTS (
      SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
        AND table_name = 'siteDomains' AND column_name = 'approvedOwnerCid'
        AND data_type = 'character varying' AND character_maximum_length = 100
        AND is_nullable = 'YES' AND column_default IS NULL
    )`,
  },
  {
    name: 'siteDomains.managedOrigin is a non-null boolean defaulting to false',
    requirements: [{table: 'siteDomains'}],
    sql: `SELECT count(*) FROM (SELECT 1) AS expected WHERE NOT EXISTS (
      SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
        AND table_name = 'siteDomains' AND column_name = 'managedOrigin'
        AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false'
    )`,
  },
  {
    name: 'siteDomains.independentOrigin is a non-null boolean defaulting to false',
    requirements: [{table: 'siteDomains'}],
    sql: `SELECT count(*) FROM (SELECT 1) AS expected WHERE NOT EXISTS (
      SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
        AND table_name = 'siteDomains' AND column_name = 'independentOrigin'
        AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false'
    )`,
  },
  {
    name: 'publication jobs have canonical classification without old target fields',
    requirements: [{table: 'publicationJobs', columns: ['contentType', 'contentPolicy', 'target', 'network']}],
    sql: `SELECT COUNT(*) AS count FROM "publicationJobs" WHERE "contentType" IS NULL OR "contentType" NOT IN ('sfw','nsfw') OR "contentPolicy" IS NULL OR "contentPolicy" NOT IN ('sfw','nsfw') OR target ? 'sensitive' OR (network='rule34xxx' AND target ? 'rating')`,
  },
  {
    name: 'publication destinations have explicit content policy and one endpoint',
    requirements: [{table: 'publicationDestinations', columns: ['contentPolicy', 'target']}],
    sql: `SELECT COUNT(*) AS count FROM "publicationDestinations" WHERE "contentPolicy" IS NULL OR "contentPolicy" NOT IN ('sfw','nsfw') OR target ? 'sfwChannelId' OR target ? 'sfwChatId'`,
  },
  {
    name: 'managed payment indexes are positive and resource assignments are unique',
    requirements: [{table: 'payments_crypto_hd_accounts', columns: ['walletFingerprint', 'readerId', 'resourceId', 'index']}],
    sql: `SELECT count(*) AS count FROM (
      SELECT id FROM payments_crypto_hd_accounts WHERE index < 1
      UNION ALL
      SELECT MIN(id) FROM payments_crypto_hd_accounts WHERE "resourceId" IS NOT NULL
        GROUP BY "walletFingerprint", "readerId", "resourceId" HAVING count(*) > 1
    ) invalid`,
  },
  {
    name: 'obsolete global reader payment uniqueness is removed',
    requirements: [{table: 'payments_crypto_hd_accounts', columns: ['resourceId']}],
    sql: `SELECT count(*) AS count FROM pg_index i
      WHERE i.indrelid = 'payments_crypto_hd_accounts'::regclass AND i.indisunique
        AND (SELECT array_agg(a.attname::text ORDER BY a.attname)
          FROM unnest(i.indkey) key(attnum) JOIN pg_attribute a
            ON a.attrelid = i.indrelid AND a.attnum = key.attnum)
          = ARRAY['readerId', 'walletFingerprint']::text[]`,
  },
  {
    name: 'reverted content user/storage unique index is absent',
    requirements: [{table: 'contents'}],
    sql: `
      SELECT COUNT(*) AS count
      FROM pg_class
      WHERE relkind = 'i'
        AND relname = 'contents_user_storage_unique'
    `,
  },
  {
    name: 'chat event recipients reference existing events',
    requirements: [
      {table: 'chatEventRecipients', columns: ['chatEventId']},
      {table: 'chatEvents', columns: ['id']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM "chatEventRecipients" recipient
      LEFT JOIN "chatEvents" event
        ON event.id = recipient."chatEventId"
      WHERE event.id IS NULL
    `,
  },
  {
    name: 'chat event receipts reference existing events',
    requirements: [
      {table: 'chatEventReceipts', columns: ['chatEventId']},
      {table: 'chatEvents', columns: ['id']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM "chatEventReceipts" receipt
      LEFT JOIN "chatEvents" event
        ON event.id = receipt."chatEventId"
      WHERE event.id IS NULL
    `,
  },
  {
    name: 'chat deliveries reference existing events',
    requirements: [
      {table: 'chatDeliveries', columns: ['chatEventId']},
      {table: 'chatEvents', columns: ['id']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM "chatDeliveries" delivery
      LEFT JOIN "chatEvents" event
        ON event.id = delivery."chatEventId"
      WHERE event.id IS NULL
    `,
  },
  {
    name: 'delivered chat rows contain acknowledgement state',
    requirements: [{
      table: 'chatDeliveries',
      columns: [
        'state',
        'deliveredAt',
        'acknowledgedSequence',
        'acknowledgedHeadSequence',
        'deliveryClaimedAt',
        'deliveryClaimExpiresAt',
      ],
    }],
    sql: `
      SELECT COUNT(*) AS count
      FROM "chatDeliveries"
      WHERE state = 'delivered'
        AND (
          "deliveredAt" IS NULL
          OR "acknowledgedSequence" IS NULL
          OR "acknowledgedHeadSequence" IS NULL
          OR "deliveryClaimedAt" IS NOT NULL
          OR "deliveryClaimExpiresAt" IS NOT NULL
        )
    `,
  },
  {
    name: 'chat conversation heads cover stored event sequences',
    requirements: [
      {table: 'chatConversationHeads', columns: ['conversationId', 'lastSequence']},
      {table: 'chatEvents', columns: ['conversationId', 'sequence']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM (
        SELECT
          event."conversationId",
          MAX(event.sequence) AS "maxSequence"
        FROM "chatEvents" event
        GROUP BY event."conversationId"
      ) stored
      LEFT JOIN "chatConversationHeads" head
        ON head."conversationId" = stored."conversationId"
      WHERE head.id IS NULL
        OR head."lastSequence" < stored."maxSequence"
    `,
  },
  {
    name: 'chat sync cursors remain monotonic and bounded by observed heads',
    requirements: [{
      table: 'chatSyncStates',
      columns: [
        'verifiedSourceSequence',
        'scanAfterSourceSequence',
        'lastSourceHeadSequence',
      ],
    }],
    sql: `
      SELECT COUNT(*) AS count
      FROM "chatSyncStates"
      WHERE "verifiedSourceSequence" < 0
        OR "scanAfterSourceSequence" < "verifiedSourceSequence"
        OR (
          "lastSourceHeadSequence" IS NOT NULL
          AND "scanAfterSourceSequence" > "lastSourceHeadSequence"
        )
    `,
  },
  {
    name: 'chat sync retry and lease state is valid',
    requirements: [{
      table: 'chatSyncJobs',
      columns: [
        'nextAttemptAt',
        'failureCount',
        'claimedAt',
        'claimExpiresAt',
        'claimToken',
      ],
    }],
    sql: `
      SELECT COUNT(*) AS count
      FROM "chatSyncJobs"
      WHERE "nextAttemptAt" IS NULL
        OR "failureCount" < 0
        OR (
          ("claimedAt" IS NULL) <>
          ("claimExpiresAt" IS NULL)
        )
        OR (
          ("claimedAt" IS NULL) <>
          ("claimToken" IS NULL)
        )
        OR (
          "claimedAt" IS NOT NULL
          AND "claimExpiresAt" <= "claimedAt"
        )
    `,
  },
  {
    name: 'chat sync jobs point to existing sync states',
    requirements: [
      {table: 'chatSyncJobs', columns: ['chatSyncStateId']},
      {table: 'chatSyncStates', columns: ['id']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM "chatSyncJobs" job
      LEFT JOIN "chatSyncStates" state
        ON state.id = job."chatSyncStateId"
      WHERE state.id IS NULL
    `,
  },
  {
    name: 'private group membership snapshot counts match immutable device rows',
    requirements: [
      {
        table: 'privateGroupMembershipSnapshots',
        columns: ['id', 'memberCount', 'deviceCount'],
      },
      {
        table: 'privateGroupMembershipDevices',
        columns: ['privateGroupMembershipSnapshotId', 'userId'],
      },
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM "privateGroupMembershipSnapshots" snapshot
      LEFT JOIN (
        SELECT
          device."privateGroupMembershipSnapshotId" AS "snapshotId",
          COUNT(*) AS "deviceCount",
          COUNT(DISTINCT device."userId") AS "memberCount"
        FROM "privateGroupMembershipDevices" device
        GROUP BY device."privateGroupMembershipSnapshotId"
      ) stored
        ON stored."snapshotId" = snapshot.id
      WHERE COALESCE(stored."deviceCount", 0) <> snapshot."deviceCount"
        OR COALESCE(stored."memberCount", 0) <> snapshot."memberCount"
    `,
  },
  {
    name: 'private group membership devices reference existing snapshots',
    requirements: [
      {
        table: 'privateGroupMembershipDevices',
        columns: ['privateGroupMembershipSnapshotId'],
      },
      {table: 'privateGroupMembershipSnapshots', columns: ['id']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM "privateGroupMembershipDevices" device
      LEFT JOIN "privateGroupMembershipSnapshots" snapshot
        ON snapshot.id = device."privateGroupMembershipSnapshotId"
      WHERE snapshot.id IS NULL
    `,
  },
  {
    name: 'private group membership snapshots reference private groups',
    requirements: [
      {table: 'privateGroupMembershipSnapshots', columns: ['groupId']},
      {table: 'groups', columns: ['id', 'type']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM "privateGroupMembershipSnapshots" snapshot
      LEFT JOIN groups
        ON groups.id = snapshot."groupId"
      WHERE groups.id IS NULL
        OR groups.type <> 'private_group'
    `,
  },
  {
    name: 'every private group post is encrypted and has a membership snapshot binding',
    requirements: [
      {table: 'posts', columns: ['id', 'groupId', 'isEncrypted']},
      {table: 'groups', columns: ['id', 'type']},
      {table: 'privateGroupPostMemberships', columns: ['postId']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM posts
      JOIN groups
        ON groups.id = posts."groupId"
      LEFT JOIN "privateGroupPostMemberships" binding
        ON binding."postId" = posts.id
      WHERE groups.type = 'private_group'
        AND (
          posts."isEncrypted" IS NOT TRUE
          OR binding.id IS NULL
        )
    `,
  },
  {
    name: 'private group post membership bindings match posts and snapshots',
    requirements: [
      {
        table: 'privateGroupPostMemberships',
        columns: [
          'postId',
          'groupId',
          'privateGroupMembershipSnapshotId',
          'membershipVersion',
        ],
      },
      {table: 'privateGroupMembershipDevices', columns: ['privateGroupMembershipSnapshotId', 'userId']},
      {table: 'posts', columns: ['id', 'groupId', 'userId']},
      {table: 'groups', columns: ['id', 'type']},
      {
        table: 'privateGroupMembershipSnapshots',
        columns: ['id', 'groupId', 'version'],
      },
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM "privateGroupPostMemberships" binding
      LEFT JOIN posts
        ON posts.id = binding."postId"
      LEFT JOIN groups
        ON groups.id = posts."groupId"
      LEFT JOIN "privateGroupMembershipSnapshots" snapshot
        ON snapshot.id = binding."privateGroupMembershipSnapshotId"
      WHERE posts.id IS NULL
        OR groups.id IS NULL
        OR groups.type <> 'private_group'
        OR binding."groupId" <> posts."groupId"
        OR snapshot.id IS NULL
        OR snapshot."groupId" <> binding."groupId"
        OR snapshot.version <> binding."membershipVersion"
        OR NOT EXISTS (
          SELECT 1
          FROM "privateGroupMembershipDevices" device
          WHERE device."privateGroupMembershipSnapshotId" = snapshot.id
            AND device."userId" = posts."userId"
        )
    `,
  },
  duplicateCheck('storage object storageId duplicates', 'storageObjects', ['storageId']),
  duplicateCheck('storage object reference duplicates', 'storageObjectReferences', ['sourceStorageId', 'targetStorageId', 'referenceType']),
  duplicateCheck('asset owner storage duplicates', 'assets', ['userId', 'storageId']),
  duplicateCheck('asset idempotency duplicates', 'assetIdempotencyKeys', ['userId', 'namespace', 'key']),
  duplicateCheck('asset batch idempotency duplicates', 'assetBatches', ['userId', 'idempotencyKey']),
  duplicateCheck('asset batch logical item duplicates', 'assetBatchItems', ['assetBatchId', 'logicalId']),
  {
    name: 'storage object identity pairs are complete',
    requirements: [{table: 'storageObjects', columns: ['identityType', 'identityId']}],
    sql: `
      SELECT COUNT(*) AS count
      FROM "storageObjects"
      WHERE ("identityType" IS NULL) IS DISTINCT FROM ("identityId" IS NULL)
    `,
  },
  {
    name: 'content storage IDs have canonical storage object rows',
    requirements: [
      {table: 'contents', columns: ['storageId', 'isDeleted']},
      {table: 'storageObjects', columns: ['storageId']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM (${getCanonicalStorageObjectSql()}) canonical
      LEFT JOIN "storageObjects" storage_object
        ON storage_object."storageId" = canonical."storageId"
      WHERE storage_object.id IS NULL
    `,
  },
  {
    name: 'canonical storage object rows match deterministic content metadata',
    requirements: [
      {table: 'contents', columns: ['storageId', 'isDeleted', 'isPinned', ...storageObjectMetadataColumns]},
      {table: 'storageObjects', columns: ['storageId', 'isPinned', ...storageObjectMetadataColumns]},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM (${getCanonicalStorageObjectSql()}) canonical
      JOIN "storageObjects" storage_object
        ON storage_object."storageId" = canonical."storageId"
      WHERE ${getStorageObjectMismatchPredicate()}
    `,
  },
  duplicateCheck('object cache storage/resolveProp duplicates', 'objects', ['storageId', 'resolveProp']),
  duplicateCheck('static-id current binding duplicates', 'staticIdBindings', ['staticId']),
  {
    name: 'object cache resolveProp values are normalized',
    requirements: [{table: 'objects', columns: ['resolveProp']}],
    sql: `
      SELECT COUNT(*) AS count
      FROM objects
      WHERE "resolveProp" IS NULL
    `,
  },
  {
    name: 'object cache storage-only unique indexes are removed',
    requirements: [{table: 'objects', columns: ['storageId']}],
    sql: `
      SELECT COUNT(*) AS count
      FROM pg_index
      JOIN pg_class table_class ON table_class.oid = pg_index.indrelid
      JOIN pg_namespace namespace ON namespace.oid = table_class.relnamespace
      WHERE namespace.nspname = 'public'
        AND table_class.relname = 'objects'
        AND pg_index.indisunique
        AND ARRAY(
          SELECT pg_attribute.attname::text
          FROM unnest(pg_index.indkey) WITH ORDINALITY AS index_key(attnum, ord)
          JOIN pg_attribute
            ON pg_attribute.attrelid = table_class.oid
            AND pg_attribute.attnum = index_key.attnum
          ORDER BY index_key.ord
        ) = ARRAY['storageId']
    `,
  },
  duplicateCheck('user limit user/name duplicates', 'userLimits', ['userId', 'name']),
  duplicateCheck('pin account user/name duplicates', 'pinAccounts', ['userId', 'name']),
  duplicateCheck('pin account group/name duplicates', 'pinAccounts', ['groupId', 'name']),
  duplicateCheck('post content position duplicates', 'postsContents', ['postId', 'position']),
  duplicateCheck('post group/localId duplicates', 'posts', ['groupId', 'localId']),
  duplicateCheck('post source identity duplicates', 'posts', ['groupId', 'source', 'sourceChannelId', 'sourcePostId']),
  {
    name: 'storage object reference targets have canonical storage object rows',
    requirements: [
      {table: 'storageObjectReferences', columns: ['targetStorageId']},
      {table: 'storageObjects', columns: ['storageId']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM "storageObjectReferences" reference
      LEFT JOIN "storageObjects" storage_object
        ON storage_object."storageId" = reference."targetStorageId"
      WHERE storage_object.id IS NULL
    `,
  },
  duplicateCheck('active file-catalog child path duplicates', 'fileCatalogItems', ['parentItemId', 'userId', 'name'], '"isDeleted" IS FALSE'),
  duplicateCheck('active file-catalog root path duplicates', 'fileCatalogItems', ['userId', 'name'], '"isDeleted" IS FALSE AND "parentItemId" IS NULL'),
  {
    name: 'static-id current bindings have matching history pairs',
    requirements: [
      {table: 'staticIdBindings', columns: ['staticId', 'dynamicId']},
      {table: 'staticIdHistories', columns: ['staticId', 'dynamicId']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM "staticIdBindings" binding
      LEFT JOIN "staticIdHistories" history
        ON history."staticId" = binding."staticId"
        AND history."dynamicId" IS NOT DISTINCT FROM binding."dynamicId"
      WHERE history.id IS NULL
    `,
  },
  {
    name: 'static-id current bindings match latest history dynamic ids',
    requirements: [
      {table: 'staticIdBindings', columns: ['staticId', 'dynamicId']},
      {table: 'staticIdHistories', columns: ['staticId', 'dynamicId', 'boundAt', 'id']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM "staticIdBindings" binding
      JOIN (
        SELECT DISTINCT ON ("staticId")
          "staticId",
          "dynamicId"
        FROM "staticIdHistories"
        WHERE "staticId" IS NOT NULL
        ORDER BY "staticId", "boundAt" DESC NULLS LAST, id DESC
      ) latest
        ON latest."staticId" = binding."staticId"
      WHERE binding."dynamicId" IS DISTINCT FROM latest."dynamicId"
    `,
  },
  relationCheck('post content rows point to posts', 'postsContents', 'postId', 'posts'),
  relationCheck('post content rows point to contents', 'postsContents', 'contentId', 'contents'),
  relationCheck('file catalog content links point to contents', 'fileCatalogItems', 'contentId', 'contents'),
  relationCheck('file catalog users point to users', 'fileCatalogItems', 'userId', 'users'),
  relationCheck('file catalog groups point to groups', 'fileCatalogItems', 'groupId', 'groups'),
  relationCheck('file catalog parents point to file catalog items', 'fileCatalogItems', 'parentItemId', 'fileCatalogItems'),
  relationCheck('file catalog linked items point to file catalog items', 'fileCatalogItems', 'linkOfId', 'fileCatalogItems'),
  relationCheck('user content actions point to contents', 'userContentActions', 'contentId', 'contents'),
  relationCheck('user content actions point to users', 'userContentActions', 'userId', 'users'),
  relationCheck('user content actions point to API keys', 'userContentActions', 'userApiKeyId', 'userApiKeys'),
  relationCheck('async operations point to contents', 'userAsyncOperations', 'contentId', 'contents'),
  relationCheck('async operations point to users', 'userAsyncOperations', 'userId', 'users'),
  relationCheck('operation queues point to async operations', 'userOperationQueues', 'asyncOperationId', 'userAsyncOperations'),
  relationCheck('operation queues point to users', 'userOperationQueues', 'userId', 'users'),
  relationCheck('operation queues point to API keys', 'userOperationQueues', 'userApiKeyId', 'userApiKeys'),
  relationCheck('auto actions point to users', 'autoActions', 'userId', 'users'),
  relationCheck('auto action logs point to users', 'autoActionLogs', 'userId', 'users'),
  relationCheck('auto action logs point to actions', 'autoActionLogs', 'actionId', 'autoActions'),
  relationCheck('auto action logs point to root actions', 'autoActionLogs', 'rootActionId', 'autoActions'),
  relationCheck('auto action next pivots point to base actions', 'nextActionsPivots', 'baseActionId', 'autoActions'),
  relationCheck('auto action next pivots point to next actions', 'nextActionsPivots', 'nextActionId', 'autoActions'),
  relationCheck('soc-net import content messages point to contents', 'socNetImport_contentMessages', 'dbContentId', 'contents'),
  relationCheck('soc-net import content messages point to channels', 'socNetImport_contentMessages', 'dbChannelId', 'socNetImport_channels'),
  relationCheck('soc-net import messages point to channels', 'socNetImport_messages', 'dbChannelId', 'socNetImport_channels'),
  relationCheck('soc-net import messages point to repost channels', 'socNetImport_messages', 'repostOfDbChannelId', 'socNetImport_channels'),
  relationCheck('soc-net import messages point to posts', 'socNetImport_messages', 'postId', 'posts'),
  relationCheck('groups avatar links point to contents', 'groups', 'avatarImageId', 'contents'),
  relationCheck('groups cover links point to contents', 'groups', 'coverImageId', 'contents'),
  relationCheck('groups creators point to users', 'groups', 'creatorId', 'users'),
  {
    name: 'groups manifest post cursors point to same-group posts',
    requirements: [
      {table: 'groups', columns: ['manifestPostsCursorId']},
      {table: 'posts', columns: ['id', 'groupId']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM groups
      LEFT JOIN posts
        ON posts.id = groups."manifestPostsCursorId"
        AND posts."groupId" = groups.id
      WHERE groups."manifestPostsCursorId" IS NOT NULL
        AND posts.id IS NULL
    `,
  },
  relationCheck('users avatar links point to contents', 'users', 'avatarImageId', 'contents'),
  relationCheck('categories avatar links point to contents', 'categories', 'avatarImageId', 'contents'),
  relationCheck('categories cover links point to contents', 'categories', 'coverImageId', 'contents'),
  relationCheck('tags avatar links point to contents', 'tags', 'avatarImageId', 'contents'),
  relationCheck('tags cover links point to contents', 'tags', 'coverImageId', 'contents'),
  relationCheck('mentions avatar links point to contents', 'mentions', 'avatarImageId', 'contents'),
  relationCheck('mentions cover links point to contents', 'mentions', 'coverImageId', 'contents'),
  relationCheck('posts point to groups', 'posts', 'groupId', 'groups'),
  relationCheck('posts point to users', 'posts', 'userId', 'users'),
  relationCheck('post replies point to posts', 'posts', 'replyToId', 'posts'),
  relationCheck('post reposts point to posts', 'posts', 'repostOfId', 'posts'),
  relationCheck('group reads point to groups', 'groupReads', 'groupId', 'groups'),
  relationCheck('group reads point to users', 'groupReads', 'userId', 'users'),
  relationCheck('group reads post cursors point to posts', 'groupReads', 'readPostId', 'posts'),
  relationCheck('group permissions point to groups', 'groupPermissions', 'groupId', 'groups'),
  relationCheck('group permissions point to users', 'groupPermissions', 'userId', 'users'),
  relationCheck('group members point to groups', 'groupMembers', 'groupId', 'groups'),
  relationCheck('group members point to users', 'groupMembers', 'userId', 'users'),
  relationCheck('group administrators point to groups', 'groupAdministrators', 'groupId', 'groups'),
  relationCheck('group administrators point to users', 'groupAdministrators', 'userId', 'users'),
  relationCheck('category admins point to categories', 'categoryAdministrators', 'categoryId', 'categories'),
  relationCheck('category admins point to users', 'categoryAdministrators', 'userId', 'users'),
  relationCheck('category members point to categories', 'categoryMembers', 'categoryId', 'categories'),
  relationCheck('category members point to users', 'categoryMembers', 'userId', 'users'),
  relationCheck('category groups point to categories', 'categoryGroups', 'categoryId', 'categories'),
  relationCheck('category groups point to groups', 'categoryGroups', 'groupId', 'groups'),
  relationCheck('category group memberships point to categories', 'categoryGroupsMemberships', 'categoryId', 'categories'),
  relationCheck('category group memberships point to groups', 'categoryGroupsMemberships', 'groupId', 'groups'),
  relationCheck('group sections point to users', 'groupSections', 'creatorId', 'users'),
  relationCheck('group sections point to categories', 'groupSections', 'categoryId', 'categories'),
  relationCheck('group sections point to parent sections', 'groupSections', 'parentSectionId', 'groupSections'),
  relationCheck('group-section pivots point to sections', 'groupSectionsPivots', 'sectionId', 'groupSections'),
  relationCheck('group-section pivots point to groups', 'groupSectionsPivots', 'groupId', 'groups'),
  relationCheck('tagged posts point to posts', 'taggedPosts', 'postId', 'posts'),
  relationCheck('tagged posts point to tags', 'taggedPosts', 'tagId', 'tags'),
  relationCheck('mentions source posts point to posts', 'mentions', 'sourcePostId', 'posts'),
  relationCheck('mentions target posts point to posts', 'mentions', 'targetPostId', 'posts'),
  relationCheck('mentions source groups point to groups', 'mentions', 'sourceGroupId', 'groups'),
  relationCheck('mentions target groups point to groups', 'mentions', 'targetGroupId', 'groups'),
  relationCheck('mentions creators point to users', 'mentions', 'creatorId', 'users'),
  relationCheck('auto tags point to groups', 'autoTags', 'groupId', 'groups'),
  relationCheck('auto tags result tag points to tags', 'autoTags', 'resultTagId', 'tags'),
  relationCheck('auto tags required tag 1 points to tags', 'autoTags', 'requiredTag1Id', 'tags'),
  relationCheck('auto tags required tag 2 points to tags', 'autoTags', 'requiredTag2Id', 'tags'),
  relationCheck('auto tags required tag 3 points to tags', 'autoTags', 'requiredTag3Id', 'tags'),
  relationCheck('auto tags required tag 4 points to tags', 'autoTags', 'requiredTag4Id', 'tags'),
  relationCheck('auto tags required tag 5 points to tags', 'autoTags', 'requiredTag5Id', 'tags'),
  relationCheck('pin accounts point to users', 'pinAccounts', 'userId', 'users'),
  relationCheck('pin accounts point to groups', 'pinAccounts', 'groupId', 'groups'),
  relationCheck('user limits point to users', 'userLimits', 'userId', 'users'),
  relationCheck('user limits point to admins', 'userLimits', 'adminId', 'users'),
  {
    name: 'group manifest post cursors are stored as complete pairs',
    requirements: [
      {table: 'groups', columns: ['manifestPostsCursorUpdatedAt', 'manifestPostsCursorId']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM groups
      WHERE ("manifestPostsCursorUpdatedAt" IS NULL) != ("manifestPostsCursorId" IS NULL)
    `,
  },
  {
    name: 'group publishedPostsCount keeps the post localId high-water mark',
    requirements: [
      {table: 'groups', columns: ['publishedPostsCount']},
      {table: 'posts', columns: ['groupId', 'localId']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM groups g
      JOIN (
        SELECT "groupId", MAX("localId") AS max_local_id
        FROM posts
        WHERE "groupId" IS NOT NULL
          AND "localId" IS NOT NULL
        GROUP BY "groupId"
      ) post_high_water ON post_high_water."groupId" = g.id
      WHERE COALESCE(g."publishedPostsCount", 0) < post_high_water.max_local_id
    `,
  },
  {
    name: 'post size matches attached content size',
    requirements: [
      {table: 'posts', columns: ['size']},
      {table: 'postsContents', columns: ['postId', 'contentId']},
      {table: 'contents', columns: ['id', 'size']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM posts post
      LEFT JOIN (
        SELECT
          post_content."postId",
          COALESCE(SUM(COALESCE(content.size, 0)), 0)::bigint AS expected_size
        FROM "postsContents" post_content
        LEFT JOIN contents content
          ON content.id = post_content."contentId"
        GROUP BY post_content."postId"
      ) content_size
        ON content_size."postId" = post.id
      WHERE post.size IS DISTINCT FROM COALESCE(content_size.expected_size, 0)::bigint
    `,
  },
  {
    name: 'group size and availability counters match active published posts',
    requirements: [
      {table: 'groups', columns: ['size', 'availablePostsCount']},
      {table: 'posts', columns: ['groupId', 'isDeleted', 'status', 'size']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM groups group_row
      LEFT JOIN (
        SELECT
          "groupId",
          COALESCE(SUM(COALESCE(size, 0)), 0)::bigint AS expected_size,
          COUNT(*)::integer AS expected_available_posts_count
        FROM posts
        WHERE "groupId" IS NOT NULL
          AND "isDeleted" IS FALSE
          AND status = 'published'
        GROUP BY "groupId"
      ) post_counters
        ON post_counters."groupId" = group_row.id
      WHERE COALESCE(group_row.size, 0)::bigint IS DISTINCT FROM COALESCE(post_counters.expected_size, 0)::bigint
        OR COALESCE(group_row."availablePostsCount", 0) IS DISTINCT FROM COALESCE(post_counters.expected_available_posts_count, 0)
    `,
  },
];

class SchemaCache {
  private columns = new Map<string, Map<string, ColumnInfo>>();
  private indexes: Map<string, IndexInfo> | null = null;

  constructor(private sequelize: Sequelize) {}

  async tableExists(table: string): Promise<boolean> {
    const columns = await this.getColumns(table);

    return columns.size > 0;
  }

  async columnExists(table: string, column: string): Promise<boolean> {
    const columns = await this.getColumns(table);

    return columns.has(column);
  }

  async columnInfo(table: string, column: string): Promise<ColumnInfo | null> {
    const columns = await this.getColumns(table);

    return columns.get(column) || null;
  }

  async indexInfo(name: string): Promise<IndexInfo | null> {
    const indexes = await this.getIndexes();

    return indexes.get(name) || null;
  }

  private async getColumns(table: string): Promise<Map<string, ColumnInfo>> {
    const cached = this.columns.get(table);

    if (cached) {
      return cached;
    }

    const rows = await this.sequelize.query<ColumnInfo>(`
      SELECT column_name, data_type, udt_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = :table
    `, {
      replacements: {table},
      type: QueryTypes.SELECT,
    });
    const next = new Map<string, ColumnInfo>();

    for (const row of rows) {
      next.set(row.column_name, row);
    }

    this.columns.set(table, next);

    return next;
  }

  private async getIndexes(): Promise<Map<string, IndexInfo>> {
    if (this.indexes) {
      return this.indexes;
    }

    const rows = await this.sequelize.query<any>(`
      SELECT
        index_class.relname AS name,
        table_class.relname AS table_name,
        pg_index.indisunique AS unique,
        pg_index.indisvalid AS valid,
        pg_index.indisready AS ready,
        pg_get_indexdef(pg_index.indexrelid) AS definition,
        pg_get_expr(pg_index.indpred, pg_index.indrelid) AS predicate,
        ARRAY(
          SELECT pg_attribute.attname
          FROM unnest(pg_index.indkey) WITH ORDINALITY AS index_key(attnum, ord)
          JOIN pg_attribute
            ON pg_attribute.attrelid = table_class.oid
            AND pg_attribute.attnum = index_key.attnum
          ORDER BY index_key.ord
        ) AS columns
      FROM pg_index
      JOIN pg_class table_class ON table_class.oid = pg_index.indrelid
      JOIN pg_class index_class ON index_class.oid = pg_index.indexrelid
      JOIN pg_namespace namespace ON namespace.oid = table_class.relnamespace
      WHERE namespace.nspname = 'public'
    `, {
      type: QueryTypes.SELECT,
    });
    const indexes = new Map<string, IndexInfo>();

    for (const row of rows) {
      indexes.set(row.name, {
        name: row.name,
        table_name: row.table_name,
        unique: Boolean(row.unique),
        valid: Boolean(row.valid),
        ready: Boolean(row.ready),
        columns: normalizeIndexColumns(row.columns),
        definition: row.definition,
        predicate: row.predicate || null,
      });
    }

    this.indexes = indexes;

    return indexes;
  }
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function getCanonicalStorageObjectSql(): string {
  const contentColumns = storageObjectMetadataColumns.map(quoteIdentifier).join(', ');

  return `
    WITH canonical_content AS (
      SELECT DISTINCT ON ("storageId")
        "storageId",
        ${contentColumns}
      FROM contents
      WHERE "storageId" IS NOT NULL
        AND "isDeleted" IS NOT TRUE
      ORDER BY "storageId", id ASC
    ),
    pinned_content AS (
      SELECT
        "storageId",
        BOOL_OR(COALESCE("isPinned", false)) AS "isPinned"
      FROM contents
      WHERE "storageId" IS NOT NULL
        AND "isDeleted" IS NOT TRUE
      GROUP BY "storageId"
    )
    SELECT
      canonical_content.*,
      COALESCE(pinned_content."isPinned", false) AS "isPinned"
    FROM canonical_content
    LEFT JOIN pinned_content
      ON pinned_content."storageId" = canonical_content."storageId"
  `;
}

function getStorageObjectMismatchPredicate(): string {
  const metadataPredicates = storageObjectMetadataColumns.map((column) => {
    const quoted = quoteIdentifier(column);

    return `storage_object.${quoted} IS DISTINCT FROM canonical.${quoted}`;
  });

  return [
    ...metadataPredicates,
    '(canonical."isPinned" IS TRUE AND storage_object."isPinned" IS DISTINCT FROM TRUE)',
  ].join('\n        OR ');
}

function normalizeIndexColumns(columns: unknown): string[] {
  if (Array.isArray(columns)) {
    return columns.map((column) => String(column));
  }

  if (typeof columns !== 'string') {
    return [];
  }

  if (columns.startsWith('{') && columns.endsWith('}')) {
    const body = columns.slice(1, -1);

    if (!body) {
      return [];
    }

    return body.split(',').map((column) => column.replace(/^"|"$/g, ''));
  }

  return columns.split(',').map((column) => column.trim()).filter(Boolean);
}

function duplicateCheck(name: string, table: string, columns: string[], extraWhere?: string): CountCheck {
  const columnPredicates = columns.map((column) => `${quoteIdentifier(column)} IS NOT NULL`);
  const whereParts = [...columnPredicates];

  if (extraWhere) {
    whereParts.push(extraWhere);
  }

  const whereClause = whereParts.join(' AND ');
  const groupBy = columns.map(quoteIdentifier).join(', ');

  return {
    name,
    requirements: [{table, columns}],
    sql: `
      SELECT COUNT(*) AS count
      FROM (
        SELECT 1
        FROM ${quoteIdentifier(table)}
        WHERE ${whereClause}
        GROUP BY ${groupBy}
        HAVING COUNT(*) > 1
      ) duplicate_groups
    `,
  };
}

function relationCheck(name: string, sourceTable: string, sourceColumn: string, targetTable: string): CountCheck {
  return {
    name,
    requirements: [
      {table: sourceTable, columns: [sourceColumn]},
      {table: targetTable, columns: ['id']},
    ],
    sql: `
      SELECT COUNT(*) AS count
      FROM ${quoteIdentifier(sourceTable)} source
      LEFT JOIN ${quoteIdentifier(targetTable)} target
        ON target.id = source.${quoteIdentifier(sourceColumn)}
      WHERE source.${quoteIdentifier(sourceColumn)} IS NOT NULL
        AND target.id IS NULL
    `,
  };
}

export function getMigrationCoverageProblems(baseDir = rootDir): MigrationCoverageProblem[] {
  const problems: MigrationCoverageProblem[] = [];
  const coveredByModule = new Map<MigrationModule, Set<string>>();

  for (const migration of coveredMigrations) {
    const files = coveredByModule.get(migration.module) || new Set<string>();
    files.add(migration.file);
    coveredByModule.set(migration.module, files);
    const migrationPath = path.join(baseDir, migrationDirs[migration.module], migration.file);

    if (!fs.existsSync(migrationPath)) {
      problems.push({
        kind: 'missing-file',
        file: migration.file,
        module: migration.module,
      });
    }
  }

  for (const moduleName of Object.keys(migrationDirs) as MigrationModule[]) {
    const directory = path.join(baseDir, migrationDirs[moduleName]);

    if (!fs.existsSync(directory)) {
      continue;
    }

    const files = fs.readdirSync(directory)
      .filter((file) => file.endsWith('.cjs'))
      .filter((file) => file >= recentMigrationFloor);
    const covered = coveredByModule.get(moduleName) || new Set<string>();

    for (const file of files) {
      if (covered.has(file)) {
        continue;
      }

      problems.push({
        kind: 'uncovered-file',
        file,
        module: moduleName,
      });
    }
  }

  return problems;
}

async function requirementSkipReason(schema: SchemaCache, requirements: Requirement[]): Promise<string | null> {
  for (const requirement of requirements) {
    const tableExists = await schema.tableExists(requirement.table);

    if (!tableExists) {
      return `missing optional table ${requirement.table}`;
    }

    if (!requirement.columns) {
      continue;
    }

    for (const column of requirement.columns) {
      const columnExists = await schema.columnExists(requirement.table, column);

      if (!columnExists) {
        return `missing optional column ${requirement.table}.${column}`;
      }
    }
  }

  return null;
}

async function auditMigrationFiles(schema: SchemaCache, sequelize: Sequelize, requireMigrationMeta: boolean): Promise<AuditResult[]> {
  const results: AuditResult[] = [];
  const coverageProblems = getMigrationCoverageProblems(rootDir);

  if (coverageProblems.length > 0) {
    results.push({
      status: 'fail',
      name: 'recent migration files are represented in the integrity audit',
      details: coverageProblems.map((problem) => `${problem.kind}: ${problem.module || 'unknown'} ${problem.file}`).join('; '),
    });
  }

  if (coverageProblems.length === 0) {
    results.push({
      status: 'pass',
      name: 'recent migration files are represented in the integrity audit',
      details: `${coveredMigrations.length} migration files covered`,
    });
  }

  if (!requireMigrationMeta) {
    results.push({
      status: 'skip',
      name: 'recent migrations are recorded in SequelizeMeta',
      details: '--skip-migration-meta was provided',
    });

    return results;
  }

  const hasMeta = await schema.tableExists('SequelizeMeta');

  if (!hasMeta) {
    results.push({
      status: 'fail',
      name: 'recent migrations are recorded in SequelizeMeta',
      details: 'SequelizeMeta table is missing; run this after applying migrations, or use --skip-migration-meta for model-sync test databases',
    });

    return results;
  }

  const metaRows = await sequelize.query<{name: string}>(`
    SELECT name
    FROM "SequelizeMeta"
  `, {
    type: QueryTypes.SELECT,
  });
  const applied = new Set(metaRows.map((row) => row.name));
  const missing = coveredMigrations
    .map((migration) => migration.file)
    .filter((file) => !applied.has(file));

  if (missing.length > 0) {
    results.push({
      status: 'fail',
      name: 'recent migrations are recorded in SequelizeMeta',
      details: missing.join(', '),
    });

    return results;
  }

  results.push({
    status: 'pass',
    name: 'recent migrations are recorded in SequelizeMeta',
    details: `${coveredMigrations.length} recent migrations applied`,
  });

  return results;
}

async function auditColumns(schema: SchemaCache): Promise<AuditResult[]> {
  const results: AuditResult[] = [];

  for (const expected of expectedColumns) {
    const skipReason = await requirementSkipReason(schema, [{table: expected.table, columns: expected.columns}]);
    const column = expected.columns![0];
    const name = `${expected.table}.${column} has type ${expected.type}`;

    if (skipReason) {
      results.push({
        status: 'skip',
        name,
        details: skipReason,
      });

      continue;
    }

    const columnInfo = await schema.columnInfo(expected.table, column);

    if (!columnInfo) {
      results.push({
        status: 'fail',
        name,
        details: 'column metadata missing after requirement check',
      });

      continue;
    }

    if (columnInfo.data_type !== expected.type) {
      results.push({
        status: 'fail',
        name,
        details: `actual type is ${columnInfo.data_type}`,
      });

      continue;
    }

    results.push({
      status: 'pass',
      name,
    });
  }

  return results;
}

async function auditIndexes(schema: SchemaCache): Promise<AuditResult[]> {
  const results: AuditResult[] = [];

  for (const expected of expectedIndexes) {
    const skipReason = await requirementSkipReason(schema, [{table: expected.table, columns: expected.columns}]);
    const name = `${expected.name} index exists`;

    if (skipReason) {
      results.push({
        status: 'skip',
        name,
        details: skipReason,
      });

      continue;
    }

    const indexInfo = await schema.indexInfo(expected.name);

    if (!indexInfo) {
      results.push({
        status: 'fail',
        name,
        details: `missing index on ${expected.table}(${expected.columns.join(', ')})`,
      });

      continue;
    }

    if (indexInfo.table_name !== expected.table) {
      results.push({
        status: 'fail',
        name,
        details: `index is on ${indexInfo.table_name}, expected ${expected.table}`,
      });

      continue;
    }

    if (!indexInfo.valid || !indexInfo.ready) {
      results.push({
        status: 'fail',
        name,
        details: 'index is not valid/ready',
      });

      continue;
    }

    if (expected.unique && !indexInfo.unique) {
      results.push({
        status: 'fail',
        name,
        details: 'index is not unique',
      });

      continue;
    }

    if (indexInfo.columns.join(',') !== expected.columns.join(',')) {
      results.push({
        status: 'fail',
        name,
        details: `actual columns are ${indexInfo.columns.join(', ')}`,
      });

      continue;
    }

    if (expected.predicateIncludes?.length) {
      const missingPredicateParts = expected.predicateIncludes.filter(part => !indexInfo.predicate?.includes(part));
      if (missingPredicateParts.length) {
        results.push({
          status: 'fail',
          name,
          details: `index predicate is ${indexInfo.predicate || 'empty'}, missing ${missingPredicateParts.join(', ')}`,
        });

        continue;
      }
    }

    results.push({
      status: 'pass',
      name,
    });
  }

  return results;
}

async function auditHostingRegistry(sequelize: Sequelize): Promise<AuditResult> {
  const name = 'hosting single domain registry, zone guard and site references';
  const [schema] = await sequelize.query<{ok: boolean}>(`
    SELECT to_regclass('"hostingBindings"') IS NULL AND EXISTS (SELECT FROM pg_trigger WHERE tgenabled IN ('O','A')
        AND tgrelid=to_regclass('"siteDomains"') AND tgname='hosting_guard' AND tgtype=23)
      AND (SELECT count(*) FROM pg_constraint WHERE convalidated AND (
        (conrelid=to_regclass('"siteDomains"') AND conname IN ('siteDomains_pkey',
          'siteDomains_site_key','siteDomains_zone_key','hosting_mode'))
        OR (conrelid=to_regclass('"hostingSites"') AND conname IN ('hostingSites_pkey','hosting_domain'))
        OR (conrelid=to_regclass('"hostingGrants"') AND conname IN ('hostingGrants_pkey','hostingGrants_site_fkey'))
      )) = 8 AS ok`, {type: QueryTypes.SELECT});
  if (!schema.ok) {
    return {name, status: 'fail', details: 'missing registry trigger or constraint'};
  }
  const [row] = await sequelize.query<CountRow>(`
    SELECT count(*) FROM "siteDomains" d LEFT JOIN "hostingSites" s USING (site)
    WHERE d.site IS NOT NULL AND s.site IS NULL
  `, {type: QueryTypes.SELECT});
  return {name, status: Number(row.count) ? 'fail' : 'pass'};
}

async function auditCounts(schema: SchemaCache, sequelize: Sequelize): Promise<AuditResult[]> {
  const results: AuditResult[] = [];

  for (const check of countChecks) {
    const skipReason = await requirementSkipReason(schema, check.requirements);

    if (skipReason) {
      results.push({
        status: 'skip',
        name: check.name,
        details: skipReason,
      });

      continue;
    }

    const rows = await sequelize.query<CountRow>(check.sql, {
      type: QueryTypes.SELECT,
    });
    const count = Number(rows[0]?.count || 0);

    if (count > 0) {
      results.push({
        status: 'fail',
        name: check.name,
        details: `${count} row/group violation(s)`,
      });

      continue;
    }

    results.push({
      status: 'pass',
      name: check.name,
    });
  }

  return results;
}

export async function runMigrationIntegrityAudit(options: {requireMigrationMeta?: boolean} = {}): Promise<AuditResult[]> {
  const requireMigrationMeta = options.requireMigrationMeta !== false;
  const sequelize = new Sequelize({
    ...(databaseConfig as any),
    logging: false,
  });

  try {
    await sequelize.authenticate();
    const schema = new SchemaCache(sequelize);
    const results = [
      ...(await auditMigrationFiles(schema, sequelize, requireMigrationMeta)),
      ...(requireMigrationMeta ? [await auditHostingRegistry(sequelize)] : []),
      ...(await auditColumns(schema)),
      ...(await auditIndexes(schema)),
      ...(await auditCounts(schema, sequelize)),
    ];

    return results;
  } finally {
    await sequelize.close();
  }
}

function printResults(results: AuditResult[]): void {
  const statusOrder = ['fail', 'skip', 'pass'];
  const sorted = [...results].sort((a, b) => statusOrder.indexOf(a.status) - statusOrder.indexOf(b.status));

  for (const result of sorted) {
    const details = result.details ? ` - ${result.details}` : '';
    console.log(`[${result.status}] ${result.name}${details}`);
  }

  const passed = results.filter((result) => result.status === 'pass').length;
  const failed = results.filter((result) => result.status === 'fail').length;
  const skipped = results.filter((result) => result.status === 'skip').length;

  console.log(`\nMigration integrity audit: ${passed} passed, ${failed} failed, ${skipped} skipped`);
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const requireMigrationMeta = !args.has('--skip-migration-meta');
  const results = await runMigrationIntegrityAudit({requireMigrationMeta});

  printResults(results);

  const hasFailure = results.some((result) => result.status === 'fail');

  if (hasFailure) {
    process.exitCode = 1;
  }
}

const entryPoint = process.argv[1] ? pathToFileURL(process.argv[1]).href : null;

if (import.meta.url === entryPoint) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
