import {Sequelize, QueryTypes} from 'sequelize';
import {publishedSite, validDomain} from '../app/modules/staticSiteGenerator/domains.js';

const [command, domain, id, ...extra] = process.argv.slice(2);
const bind = command === 'bind' && validDomain(domain) && /^[1-9]\d*$/.test(id) && Number(id) <= 2147483647;
const revoke = command === 'revoke' && validDomain(domain) && id === undefined;
if (extra.length || !(bind || revoke || (command === 'list' && domain === undefined))) {
    throw Error('Usage: node --import tsx bash/sites.ts bind DOMAIN SITE_ID | revoke DOMAIN | list');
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
        const identity = {domain, staticSiteId, staticId, userId, groupId, creatorId};
        await db.query(`INSERT INTO "siteDomains" (domain, "staticSiteId", "staticId", "userId", "groupId", "creatorId")
            VALUES ($domain, $staticSiteId, $staticId, $userId, $groupId, $creatorId)`, {bind: identity});
        console.log(identity);
    } else if (revoke) {
        const [deleted] = await db.query('DELETE FROM "siteDomains" WHERE domain = $domain RETURNING domain', {bind: {domain}});
        if (!deleted.length) {
            throw Error('Unknown domain');
        }
        console.log(deleted);
    } else {
        console.table(await db.query('SELECT * FROM "siteDomains" ORDER BY domain', {type: QueryTypes.SELECT}));
    }
} finally {
    await db.close();
}
