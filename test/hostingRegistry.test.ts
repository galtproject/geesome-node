import assert from 'node:assert/strict';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {QueryTypes, Sequelize, type Transaction} from 'sequelize';
import config from '../app/modules/database/config.js';
import {HostingRegistry} from '../app/modules/staticSiteGenerator/hostingRegistry.js';
import syncHosting from '../app/modules/staticSiteGenerator/domainModels.cjs';
import original from '../app/modules/staticSiteGenerator/migrations/20270101000000-hosting-registry.cjs';
import migration from '../app/modules/staticSiteGenerator/migrations/20270101010000-single-domain-registry.cjs';

const future = (minutes = 30) => new Date(Date.now() + minutes * 60000);
const evidence = {fresh: true, cloudflare: true, closedOrigin: true};

describe('independent hosting registry', function () {
    this.timeout(20000);
    const schema = 'hosting_' + randomUUID().replaceAll('-', '');
    const db = new Sequelize({...config, database: process.env.DATABASE_NAME || 'geesome_test',
        dialectOptions: {options: '-c search_path=' + schema}, define: {schema}, logging: false} as any);
    const q = db.getQueryInterface();
    const records = new Map<string, string[][]>();
    const options = {enabled: true, reservedZones: ['admin.test'], lookup: async (name: string) => records.get(name) ?? []};
    const admin = new HostingRegistry(db, options);
    const disabled = new HostingRegistry(db, {...options, enabled: false});
    const rows = (sql: string, bind = {}) => db.query<any>(sql, {type: QueryTypes.SELECT, bind});
    let oldId = 100;
    const legacy = (domain: string, transaction?: Transaction) => db.query(`
        INSERT INTO "siteDomains" (domain, "staticSiteId", "staticId", "userId", "groupId", "creatorId")
        VALUES ($domain,$id,$key,1,1,1)`, {transaction, bind: {domain, id: ++oldId, key: randomUUID()}});
    async function enroll(host: string) {
        const challenge = await admin.request(host, 1);
        records.set(challenge.name, [[challenge.value]]);
        await admin.verify(challenge.site, evidence, future(60));
        return challenge.site;
    }

    before(async () => {
        await db.createSchema(schema, {});
        await db.query('CREATE TABLE users (id integer PRIMARY KEY); INSERT INTO users VALUES (1), (2)');
        await original.up(q);
        await legacy('old.alpha.test');
    });

    after(async () => {
        await db.query(`DROP SCHEMA "${schema}" CASCADE`);
        await db.close();
    });

    it('refuses mirror drift and preserves old bindings, states, proofs and grants in place', async () => {
        await db.query(`UPDATE "siteDomains" SET "independentOrigin"=true, "approvedOwnerCid"='pin'`);
        await db.query('DELETE FROM "hostingBindings" WHERE legacy IS NOT NULL');
        await assert.rejects(migration.up(q), /legacy_mismatch/);
        await original.up(q);
        await legacy('second.alpha.test');
        const site = randomUUID();
        const version = randomUUID();
        const token = 'gs1.' + version + '.' + randomBytes(32).toString('base64url');
        const verifier = createHash('sha256').update(token).digest('hex');
        await db.query(`INSERT INTO "hostingBindings"
            (domain,owner,site,zone,state,policy,proof,verified,"validUntil",epoch)
            VALUES ('live.test',1,$site,'live.test','verified','registry-v1','proof',now(),now()+interval '1 hour',3)`,
            {bind:{site}});
        for (const state of ['revoked','suspended','pending']) {
            const domain = state + '.test';
            await db.query(`INSERT INTO "hostingBindings"
                (domain,owner,site,zone,state,policy,challenge,deadline)
                VALUES ($domain,1,$site,$domain,$state,'registry-v1','challenge',now()+interval '10 minutes')`,
                {bind:{site:randomUUID(), domain, state}});
        }
        await db.query(`INSERT INTO "hostingGrants" (site,publisher,owner,epoch,version,scopes,expires,verifier)
            VALUES ($site,'operator',1,3,$version,'{read}',now()+interval '10 minutes',$verifier)`,
            {bind:{site, version, verifier}});
        await assert.rejects(admin.request('before.test', 1), /migration_required/);
        await migration.up(q);
        await syncHosting(db);
        assert.equal((await rows(`SELECT to_regclass('"hostingBindings"') AS old`))[0].old, null);
        assert.equal((await rows(`SELECT * FROM "siteDomains" WHERE "independentOrigin" AND "approvedOwnerCid"='pin'`)).length, 1);
        assert.equal((await rows('SELECT * FROM "siteDomains" WHERE site IS NULL')).length, 2);
        assert.equal((await rows(`SELECT * FROM "hostingSites" WHERE challenge='challenge' AND deadline>now()`)).length, 3);
        assert.equal((await rows(`SELECT * FROM "hostingSites" WHERE proof='proof'`)).length, 1);
        assert.deepEqual(await admin.withGrant({site, owner:1, publisher:'operator'}, 'read', token,
            async (_, identity) => identity), {version, epoch:3});
        await assert.rejects(legacy('other.revoked.test'), /zone_reserved/);
        await assert.rejects(admin.request('alpha.test', 1), /zone_reserved/);
        await db.query('ALTER TABLE "siteDomains" DISABLE TRIGGER hosting_guard');
        try {
            await assert.rejects(admin.request('missing.test', 1), /migration_required/);
        } finally {
            await db.query('ALTER TABLE "siteDomains" ENABLE TRIGGER hosting_guard');
        }
        await assert.rejects(db.transaction({isolationLevel: 'REPEATABLE READ'} as any,
            tx => legacy('unsafe.test', tx)), /requires_read_committed/);
    });

    it('requires explicit enablement, a known owner and a canonical dedicated zone', async () => {
        await assert.rejects(disabled.request('fresh.test', 1), /disabled/);
        await assert.rejects(admin.request('fresh.test', 3), /unknown_owner/);
        for (const host of ['ADMIN.test','x.admin.test','127.0.0.1','host.test.','demo.test:8443',
            'xn--demo.test','*.demo.test','co.uk','x..test','site.unknownsuffix']) {
            await assert.rejects(admin.request(host, 1), /invalid|reserved/);
        }
    });

    it('serializes competing legacy and independent writers in either order', async () => {
        // Keep the first transaction open until the other connection actually waits.
        async function race(legacyFirst: boolean) {
            const zone = legacyFirst ? 'first.test' : 'second.test';
            const insert = (transaction?: Transaction) => db.query(`WITH binding AS (
                INSERT INTO "siteDomains" (domain,site,zone,"userId") VALUES ($domain,$id,$zone,1) RETURNING site
            ) INSERT INTO "hostingSites" (site,state) SELECT site,'pending' FROM binding`,
                {transaction, bind: {domain: 'www.' + zone, id: randomUUID(), zone}});
            const old = (tx?: Transaction) => legacy('other.' + zone, tx);
            let result: Promise<void>;
            await db.transaction(async tx => {
                await (legacyFirst ? old(tx) : insert(tx));
                result = assert.rejects(legacyFirst ? insert() : old(), /zone_reserved/);
                for (let attempt = 0; attempt < 100; attempt++) {
                    const waiting = await rows(`SELECT 1 FROM pg_locks WHERE locktype='advisory'
                        AND classid=1831 AND objid=hashtext($zone)::oid AND NOT granted`, {zone});
                    if (waiting.length) {
                        return;
                    }
                    await new Promise(resolve => setTimeout(resolve, 10));
                }
                assert.fail('second writer did not wait');
            });
            await result!;
        }
        await race(true);
        await race(false);
        const results = await Promise.allSettled(['a','b'].map(label => admin.request(label + '.race.test', 1)));
        assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
        for (const host of ['race.test','new.race.test','nested.new.race.test']) {
            await assert.rejects(legacy(host), /zone_reserved/);
        }
        await legacy('notrace.test');
        await assert.rejects(db.query(`UPDATE "siteDomains" SET domain='sibling.race.test'
            WHERE domain='notrace.test'`), /zone_reserved/);
        assert.equal((await rows(`SELECT * FROM "siteDomains" WHERE domain='notrace.test'`)).length, 1);
        await db.query(`DELETE FROM "siteDomains" WHERE domain='notrace.test'`);
        await admin.request('notrace.test', 1);
        await assert.rejects(legacy('notrace.test'), /zone_reserved/);
    });

    it('protects hosting records against old SQL without duplicating domains', async () => {
        const {site} = await admin.request('protected.test', 1);
        const oldDelete = () => db.query(`DELETE FROM "siteDomains" WHERE domain='protected.test'`);
        await assert.rejects(oldDelete(), /foreign key/);
        await assert.rejects(db.query(`UPDATE "siteDomains" SET "userId"=2 WHERE site=$site`,
            {bind: {site}}), /immutable/);
        await assert.rejects(db.query(`UPDATE "siteDomains" SET "managedOrigin"=true WHERE site=$site`,
            {bind: {site}}), /hosting_mode/);
        const [listed] = await rows('SELECT * FROM "siteDomains" WHERE site=$site', {site});
        assert.equal(listed.staticSiteId, null);
        assert.ok(!('challenge' in listed || 'proof' in listed));
        const [details] = await rows('SELECT * FROM "hostingSites" WHERE site=$site', {site});
        assert.ok(!('domain' in details));
        await db.query(`UPDATE "hostingSites" SET deadline=now() WHERE site=$site`, {bind: {site}});
        await assert.rejects(oldDelete(), /foreign key/);
        await admin.transition(site, 'revoke');
        await assert.rejects(oldDelete(), /foreign key/);
        await assert.rejects(legacy('other.protected.test'), /zone_reserved/);
    });

    it('rejects missing attestations, ambiguous proof, replay and expiry during verification', async () => {
        const {site, name, value} = await admin.request('proof.test', 1);
        assert.equal(name, '_geesome-site.proof.test');
        assert.ok(!JSON.stringify(await rows('SELECT * FROM "hostingSites"')).includes(value));
        for (const key of Object.keys(evidence)) {
            await assert.rejects(admin.verify(site, {...evidence, [key]: false}, future()), /operator_checks/);
        }
        for (const invalid of [[], [['wrong']], [[value], [value]]]) {
            records.set(name, invalid);
            await assert.rejects(admin.verify(site, evidence, future()), /invalid_proof/);
        }
        records.set(name, [[value.slice(0, 5), value.slice(5)]]);
        const proofs = await Promise.allSettled([admin.verify(site, evidence, future()), admin.verify(site, evidence, future())]);
        assert.equal(proofs.filter(p => p.status === 'fulfilled').length, 1);
        await assert.rejects(admin.verify(site, evidence, future()), /challenge_unavailable/);
        const stale = await admin.request('expired.test', 1);
        const delayed = new HostingRegistry(db, {...options, lookup: async () => {
            await db.query(`UPDATE "hostingSites" SET deadline=now() WHERE site=$site`, {bind: {site: stale.site}});
            return [[stale.value]];
        }});
        await assert.rejects(delayed.verify(stale.site, evidence, future()), /expired/);
        const fresh = await admin.request('expired.test', 2);
        records.set(fresh.name, [[stale.value]]);
        await assert.rejects(admin.verify(fresh.site, evidence, future()), /invalid_proof/);
    });

    it('limits grants to one site, publisher, scope, epoch and expiry without storing secrets', async () => {
        const site = await enroll('grants.test');
        const other = await enroll('other.test');
        const subject = {site, owner: 1, publisher: 'release'};
        const {token} = await admin.issue(subject, ['read','stage'], future());
        const use = (bearer = token) => admin.withGrant(subject, 'stage', bearer, async (_, identity) => identity);
        const identity = await use();
        assert.equal(identity.epoch, 0);
        const stored = JSON.stringify(await rows('SELECT * FROM "hostingGrants"'));
        assert.ok(!stored.includes(token) && !stored.includes(token.split('.')[2]));
        await assert.rejects(disabled.issue(subject, ['read'], future()), /disabled/);
        await assert.rejects(disabled.withGrant(subject, 'read', token, async () => true), /disabled/);
        await assert.rejects(admin.issue(subject, ['admin'] as any, future()), /invalid_grant/);
        await assert.rejects(admin.issue({...subject, owner: 2}, ['read'], future()), /wrong_owner/);
        await assert.rejects(admin.issue({...subject, publisher:'late'}, ['read'], future(90)), /invalid_expiry/);
        for (const override of [{site:other},{owner:2},{publisher:'other'}]) {
            await assert.rejects(admin.withGrant({...subject, ...override}, 'read', token, async () => true), /denied/);
        }
        for (const scope of ['activate','admin','rollback','upload']) {
            await assert.rejects(admin.withGrant(subject, scope as any, token, async () => true), /denied/);
        }
        await assert.rejects(admin.issue(subject, ['stage'], future(-1), true), /invalid_expiry/);
        assert.deepEqual(await use(), identity);
        const next = await admin.issue(subject, ['stage'], future(), true);
        await assert.rejects(use(), /denied/);
        assert.notEqual((await use(next.token)).version, identity.version);
        await db.query('UPDATE "hostingGrants" SET expires=now() WHERE site=$site', {bind:{site}});
        await assert.rejects(use(next.token), /denied/);
        const fresh = await admin.issue(subject, ['stage'], future(), true);
        await disabled.revokeGrant(site, subject.publisher);
        await assert.rejects(use(fresh.token), /denied/);
        const last = await admin.issue(subject, ['stage'], future());
        await disabled.transition(site, 'suspend');
        await assert.rejects(use(last.token), /unavailable/);
        const renewed = await admin.transition(site, 'renew');
        records.set(renewed.name!, [[renewed.value!]]);
        await admin.verify(site, evidence, future(60));
        await assert.rejects(use(last.token), /denied/);
        await admin.transition(site, 'revoke');
        await assert.rejects(admin.issue(subject, ['stage'], future()), /unavailable/);
        await assert.rejects(legacy('grants.test'), /zone_reserved/);
        await assert.rejects(admin.request('grants.test', 1), /zone_reserved/);
        await assert.rejects(migration.down(q), /restore_requires_offline_backup/);
    });

    it('rechecks authority after lock waits and rolls back an expired write', async () => {
        const site = await enroll('queued.test');
        const subject = {site, owner: 1, publisher: 'release'};
        const {token} = await admin.issue(subject, ['read'], future());
        const queued = new Sequelize({...config, database: db.getDatabaseName(), logging: false,
            dialectOptions: {options: '-c search_path=' + schema, application_name: schema},
            pool: {max: 1}} as any);
        try {
            await queued.query("SET default_transaction_isolation='repeatable read'");
            const reader = new HostingRegistry(queued, options);
            let result: Promise<void>;
            await db.transaction(async transaction => {
                await db.query('SELECT site FROM "hostingSites" WHERE site=$site FOR UPDATE',
                    {transaction, bind:{site}});
                await db.query('DELETE FROM "hostingGrants" WHERE site=$site', {transaction, bind:{site}});
                result = assert.rejects(reader.withGrant(subject, 'read', token, async () => true), /denied/);
                for (let attempt = 0; attempt < 100; attempt++) {
                    const waiting = await rows(`SELECT 1 FROM pg_stat_activity WHERE application_name=$schema
                        AND wait_event_type='Lock'`, {schema});
                    if (waiting.length) {
                        return;
                    }
                    await new Promise(resolve => setTimeout(resolve, 10));
                }
                assert.fail('authorization did not wait for revocation');
            });
            await result!;
        } finally {
            await queued.close();
        }
        const fresh = await admin.issue(subject, ['stage'], future());
        await assert.rejects(admin.withGrant(subject, 'stage', fresh.token, async transaction => {
            await db.query('INSERT INTO users VALUES (99)', {transaction});
            await db.query('UPDATE "hostingGrants" SET expires=clock_timestamp() WHERE site=$site',
                {transaction, bind:{site}});
        }), /denied/);
        assert.equal((await rows('SELECT * FROM users WHERE id=99')).length, 0);
    });

    it('exposes only the local operator CLI and emits a grant once', async () => {
        const site = await enroll('cli.test');
        function cli(enabled: string, ...args: string[]) {
            return spawnSync(process.execPath, ['--import','tsx','bash/hosting.ts', ...args], {encoding:'utf8',
                env:{...process.env, PGOPTIONS:'-c search_path=' + schema, DATABASE_NAME:db.getDatabaseName(),
                    DATABASE_HOST:config.host, DATABASE_PORT:String(config.port), DATABASE_USER:config.username,
                    GEESOME_HOSTING_REGISTRY:enabled, GEESOME_HOSTING_RESERVED_ZONES:'admin.test'}});
        }
        const args = ['grant',site,'1','cli','read',future().toISOString()];
        assert.equal(cli('0', ...args).status, 1);
        const issued = cli('1', ...args);
        assert.equal(issued.status, 0, issued.stderr);
        const {token} = JSON.parse(issued.stdout);
        assert.match(token, /^gs1\./);
        assert.equal(issued.stderr, '');
        const duplicate = cli('1', ...args);
        assert.equal(duplicate.status, 1);
        assert.equal(duplicate.stdout, '');
        assert.equal(duplicate.stderr.trim(), 'hosting_command_failed');
        const status = cli('1','status',site);
        assert.equal(status.status, 0);
        assert.ok(!status.stdout.includes(token) && !status.stdout.includes('verifier'));
    });
});
