import {QueryTypes, type Sequelize, type Transaction} from 'sequelize';
import type {IStaticSiteOptions} from './interface.js';
import ipfsHelper from 'geesome-libs/src/ipfsHelper.js';

export function validDomain(domain: string) {
    return typeof domain === 'string' && domain.length <= 253
        && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain);
}

type Publication = {
    staticSiteId: number, staticId: string, userId: number, groupId: number, creatorId: number,
    storageId: string, options: string, independentOrigin: boolean, managedOrigin: boolean,
    editorDirectoryId: number | null, approvedOwnerCid: string | null
};

// Enrollment and reads use the same eligibility predicate. Never resolve a
// mutable key again after selecting the current publication.
export async function publishedSite(db: Sequelize, lookup: {domain: string} | {staticSiteId: number}, transaction?: Transaction) {
    const approved = 'domain' in lookup;
    const identity = approved ? `JOIN "siteDomains" d ON d."staticSiteId" = s.id AND d."staticId" = s."staticId"
            AND d."userId" = s."userId" AND d."groupId" = g.id AND d."creatorId" = g."creatorId"
        WHERE d.domain = $domain` : 'WHERE s.id = $staticSiteId';
    const rows = await db.query<Publication>(`
        SELECT s.id AS "staticSiteId", s."staticId", s."storageId", s."userId", s.options,
               g.id AS "groupId", g."creatorId", ${approved ? 'd."independentOrigin"' : 'false'} AS "independentOrigin",
               ${approved ? 'd."managedOrigin"' : 'false'} AS "managedOrigin",
               ${approved ? 'd."approvedOwnerCid"' : 'NULL'} AS "approvedOwnerCid",
               (SELECT e."directoryContentId" FROM "staticSiteEditorDrafts" e
                WHERE e."staticSiteId" = s.id AND e."userId" = s."userId") AS "editorDirectoryId"
        FROM "staticSites" s
        JOIN "staticIdBindings" b ON b."staticId" = s."staticId" AND b."dynamicId" = s."storageId" AND b."isActive"
        JOIN accounts a ON a."staticId" = s."staticId" AND NOT a."isRemote"
        JOIN groups g ON g.id = a."groupId" AND g."creatorId" = a."userId" AND g.id::text = s."entityId"
        ${identity}
          AND s."entityType" = 'group' AND s."userId" > 0 AND g."creatorId" > 0
          AND g."isPublic" AND g."isRemote" IS NOT TRUE AND NOT g."isDeleted" AND g."isEncrypted" IS NOT TRUE
        ${transaction && approved ? 'FOR UPDATE' : ''}
    `, {bind: lookup, transaction, type: QueryTypes.SELECT});
    const site = rows[0];
    if (rows.length !== 1 || !/^[a-zA-Z0-9]+$/.test(site.staticId) || !site.storageId) {
        return;
    }
    const options: Partial<IStaticSiteOptions> = JSON.parse(site.options);
    const composition = options?.composition;
    if (composition?.feedPath === 'feed' && Number.isSafeInteger(composition.directoryContentId)
        && composition.directoryContentId > 0 && ipfsHelper.ipfsHashToCid(site.storageId).code === 0x70) {
        // The draft subquery is scoped to the pinned site and publisher. A
        // directory upload alone cannot opt into editor delivery or caching.
        const editorPublication = approved && composition.latestPosts === undefined
            && site.editorDirectoryId === composition.directoryContentId;
        return {...site, options, editorPublication};
    }
}
