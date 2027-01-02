import {Sequelize, QueryTypes, type Transaction} from 'sequelize';
import {publishedSite, validDomain} from '../app/modules/staticSiteGenerator/domains.js';
import {verifyOwnerSite} from './verifyOwnerSite.js';

const [command, domain, id, cid, ...extra] = process.argv.slice(2);
const validSite = validDomain(domain) && /^[1-9]\d*$/.test(id) && Number(id) <= 2147483647;
const bind = validSite && command === 'bind';
const managedBind = bind && cid === '--managed';
const manage = validSite && command === 'manage-origin';
const enable = validSite && command === 'enable-origin';
const origin = manage || enable || (validSite && command === 'disable-origin');
const approve = validSite && command === 'approve-owner' && !!cid;
const withdraw = validSite && command === 'withdraw-owner';
const revoke = command === 'revoke' && validDomain(domain) && id === undefined;
if (extra.length || (!approve && !managedBind && cid !== undefined) || !(approve || withdraw || bind || origin || revoke || (command === 'list' && domain === undefined))) {
    throw Error('Usage: node --import tsx bash/sites.ts bind DOMAIN SITE_ID [--managed] | manage-origin DOMAIN SITE_ID | enable-origin DOMAIN SITE_ID | disable-origin DOMAIN SITE_ID | approve-owner DOMAIN SITE_ID CID | withdraw-owner DOMAIN SITE_ID | revoke DOMAIN | list');
}
const {DATABASE_HOST: host, DATABASE_PORT: port, DATABASE_USER: user,
    DATABASE_PASSWORD: password, DATABASE_NAME: database} = process.env;
if (!host || !user || !database) {
    throw Error('Expected web DATABASE_HOST, DATABASE_USER and DATABASE_NAME');
}
const db = new Sequelize(database, user, password, {host, port: Number(port || 5432), dialect: 'postgres',
    logging: false, dialectOptions: {connectionTimeoutMillis: 5000, statement_timeout: 10000}});
try {
    if (bind) {
        const site = await publishedSite(db, {staticSiteId: Number(id)});
        if (!site) {
            throw Error('Unavailable publication');
        }
        const {staticSiteId, staticId, userId, groupId, creatorId} = site;
        const identity = {domain, staticSiteId, staticId, userId, groupId, creatorId, managedOrigin: managedBind};
        await db.query(`INSERT INTO "siteDomains" (domain, "staticSiteId", "staticId", "userId", "groupId", "creatorId", "managedOrigin")
            VALUES ($domain, $staticSiteId, $staticId, $userId, $groupId, $creatorId, $managedOrigin)`, {bind: identity});
        console.log(identity);
    } else if (approve || withdraw || origin) {
        async function ownerSource(transaction?: Transaction) {
            const site = await publishedSite(db, {domain}, transaction);
            const composition = site?.options.composition;
            if (!site?.independentOrigin || site.managedOrigin || site.staticSiteId !== Number(id) || site.storageId !== cid
                || site.userId !== site.creatorId || !composition || composition.latestPosts) {
                throw Error('Expected an independent owner publication with the reviewed CID');
            }
            const [source] = await db.query<{storageId: string}>(`
                SELECT "storageId" FROM contents WHERE id = $id AND "userId" = $user
                    AND "mimeType" = 'directory' AND NOT "isDeleted" AND "isRemote" IS NOT TRUE
                    AND "isEncrypted" IS NOT TRUE AND "encryptedManifestStorageId" IS NULL
                    ${transaction ? 'FOR UPDATE' : ''}`, {
                bind: {id: composition.directoryContentId, user: site.userId}, type: QueryTypes.SELECT, transaction
            });
            if (!source?.storageId) {
                throw Error('Unavailable owner directory');
            }
            return {source: source.storageId, user: site.userId, key: site.staticId, group: site.groupId};
        }
        // Keep storage I/O outside the transaction. Recheck the identity and
        // immutable roots under lock before granting the capability.
        const reviewed = approve && await ownerSource();
        if (reviewed) {
            await verifyOwnerSite(cid, reviewed.source);
        }
        const updated = await db.transaction(async transaction => {
            // Lock the checked binding and publication until approval commits.
            // Withdrawal remains possible even for an unavailable publication.
            if (reviewed) {
                const current = await ownerSource(transaction);
                if (current.source !== reviewed.source || current.user !== reviewed.user
                    || current.key !== reviewed.key || current.group !== reviewed.group) {
                    throw Error('Owner publication changed');
                }
            } else if (enable || manage) {
                const current = await publishedSite(db, {domain}, transaction);
                if (current?.staticSiteId !== Number(id)) {
                    throw Error('Unavailable publication or unexpected site ID');
                }
                if ((manage && current.independentOrigin) || (enable && current.managedOrigin)) {
                    throw Error('Disable the current origin mode before switching');
                }
            }
            const change = enable ? '"independentOrigin" = true'
                : origin ? '"independentOrigin" = false, "managedOrigin" = $managed, "approvedOwnerCid" = NULL'
                : '"approvedOwnerCid" = $approved';
            const [rows] = await db.query(`UPDATE "siteDomains" SET ${change}
                WHERE domain = $domain AND "staticSiteId" = $id RETURNING domain, "staticSiteId", "staticId", "userId", "groupId", "creatorId",
                    "managedOrigin", "independentOrigin", "approvedOwnerCid"`,
                {bind: {domain, id: Number(id), managed: manage, approved: approve ? cid : null}, transaction});
            if (!rows.length) {
                throw Error('Unknown domain or unexpected site ID');
            }
            return rows;
        });
        console.table(updated);
    } else if (revoke) {
        const [deleted] = await db.query('DELETE FROM "siteDomains" WHERE domain = $domain AND "staticSiteId" IS NOT NULL RETURNING domain', {bind: {domain}});
        if (!deleted.length) {
            throw Error('Unknown domain');
        }
        console.log(deleted);
    } else {
        console.table(await db.query(`SELECT domain, "staticSiteId", "staticId", "userId", "groupId", "creatorId",
            "managedOrigin", "independentOrigin", "approvedOwnerCid" FROM "siteDomains"
            WHERE "staticSiteId" IS NOT NULL ORDER BY domain`, {type: QueryTypes.SELECT}));
    }
} finally {
    await db.close();
}
