import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {QueryTypes, Sequelize, type Transaction} from 'sequelize';
import config from '../app/modules/database/config.js';
import {HostingRegistry} from '../app/modules/staticSiteGenerator/hostingRegistry.js';
import syncHosting from '../app/modules/staticSiteGenerator/domainModels.cjs';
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
    const options = {enabled: true, reservedHosts: ['admin.test'], lookup: async (name: string) => records.get(name) ?? []};
    const admin = new HostingRegistry(db, options);
    const disabled = new HostingRegistry(db, {...options, enabled: false});
    const rows = (sql: string, bind = {}) => db.query<any>(sql, {type: QueryTypes.SELECT, bind});
    const duplicate = (error: any) => error.original?.constraint === 'siteDomains_pkey';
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
        await db.query('CREATE TABLE "hostingBindings" AS SELECT 1 AS marker');
        await assert.rejects(syncHosting(db), /obsolete_development_registry/);
        await assert.rejects(migration.up(q), /obsolete_development_registry/);
        assert.deepEqual(await rows(`SELECT marker, to_regclass('"siteDomains"') AS created FROM "hostingBindings"`),
            [{marker: 1, created: null}]);
        await db.query('DROP TABLE "hostingBindings"');
        // Migration before model sync, then downgrade to the exact old column set.
        await migration.up(q);
        await legacy('old.alpha.test');
        await migration.down(q);
        await db.query('ALTER TABLE "siteDomains" ADD COLUMN zone text');
        await assert.rejects(syncHosting(db), /obsolete_development_registry/);
        await assert.rejects(migration.up(q), /obsolete_development_registry/);
        await db.query('ALTER TABLE "siteDomains" DROP COLUMN zone');
        const [pin] = await rows('SELECT * FROM "siteDomains"');
        assert.equal(pin.site, undefined);
        assert.equal(pin.domain, 'old.alpha.test');
        await db.query('DROP TABLE "hostingGrants", "hostingSites"');
        await syncHosting(db);
        await assert.rejects(admin.request('before.test', 1), /migration_required/);
        await migration.up(q);
    });

    after(async () => {
        await db.query(`DROP SCHEMA "${schema}" CASCADE`);
        await db.close();
    });

    it('upgrades in place and preserves approval updates, safe downgrade and legacy sibling reuse', async () => {
        await migration.up(q);
        await db.query('UPDATE "siteDomains" SET "managedOrigin"=true');
        await legacy('second.alpha.test');
        await assert.rejects(admin.request('old.alpha.test', 1), duplicate);
        await migration.down(q);
        assert.equal((await rows('SELECT * FROM "siteDomains" WHERE "managedOrigin"')).length, 1);
        await migration.up(q);
        assert.equal((await rows('SELECT * FROM "siteDomains" WHERE site IS NULL')).length, 2);
        await db.query('ALTER TABLE "siteDomains" DISABLE TRIGGER hosting_guard');
        try {
            await assert.rejects(admin.request('missing.test', 1), /migration_required/);
        } finally {
            await db.query('ALTER TABLE "siteDomains" ENABLE TRIGGER hosting_guard');
        }
        await db.transaction({isolationLevel: 'REPEATABLE READ'} as any, tx => legacy('safe.test', tx));
    });

    it('requires explicit enablement, a known owner and a canonical non-reserved hostname', async () => {
        await assert.rejects(disabled.request('fresh.test', 1), /disabled/);
        await assert.rejects(admin.request('fresh.test', 3), /unknown_owner/);
        for (const host of ['ADMIN.test','admin.test','127.0.0.1','host.test.','demo.test:8443',
            'xn--demo.test','*.demo.test','x..test','localhost']) {
            await assert.rejects(admin.request(host, 1), /invalid|reserved/);
        }
    });

    it('uses the domain primary key for concurrent identical claims in both orders', async () => {
        for (const legacyFirst of [true, false]) {
            const domain = legacyFirst ? 'first.test' : 'second.test';
            let result: Promise<void>;
            await db.transaction(async transaction => {
                if (legacyFirst) {
                    await legacy(domain, transaction);
                } else {
                    await db.query(`WITH binding AS (
                        INSERT INTO "siteDomains" (domain,site,"userId") VALUES ($domain,$id,1) RETURNING site
                    ) INSERT INTO "hostingSites" (site,state) SELECT site,'pending' FROM binding`,
                        {transaction, bind: {domain, id: randomUUID()}});
                }
                const [[blocker]] = await db.query('SELECT pg_backend_pid() AS pid', {transaction});
                result = assert.rejects(legacyFirst ? admin.request(domain, 1) : legacy(domain), duplicate);
                for (let attempt = 0; attempt < 100; attempt++) {
                    const waiting = await rows(`SELECT 1 FROM pg_stat_activity
                        WHERE $pid = ANY(pg_blocking_pids(pid))`, blocker);
                    if (waiting.length) {
                        return;
                    }
                    await new Promise(resolve => setTimeout(resolve, 10));
                }
                assert.fail('second writer did not wait for the primary key');
            });
            await result!;
        }
        const results = await Promise.allSettled([1,2].map(owner => admin.request('race.test', owner)));
        assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
        await legacy('notrace.test');
        await assert.rejects(db.query(`UPDATE "siteDomains" SET domain='race.test'
            WHERE domain='notrace.test'`), duplicate);
        await db.query(`DELETE FROM "siteDomains" WHERE domain='notrace.test'`);
        await admin.request('notrace.test', 1);
        await assert.rejects(legacy('notrace.test'), duplicate);
    });

    it('keeps parent, sibling and child claims independent across expiry and revocation', async () => {
        await admin.request('x.admin.test', 1);
        const parent = await admin.request('alpha.test', 2);
        const child = await enroll('new.alpha.test');
        const sibling = await admin.request('shop.alpha.test', 2);
        await legacy('nested.new.alpha.test');
        await db.query('UPDATE "hostingSites" SET deadline=now() WHERE site=$site', {bind: {site: sibling.site}});
        await admin.request('shop.alpha.test', 1);
        await admin.transition(parent.site, 'revoke');
        await assert.rejects(legacy('alpha.test'), duplicate);
        const subject = {site: child, owner: 1, publisher: 'release'};
        const {token} = await admin.issue(subject, ['read'], future());
        assert.ok(await admin.withGrant(subject, 'read', token, async () => true));
        await admin.transition(child, 'revoke');
        await legacy('other.new.alpha.test');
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
        await legacy('other.protected.test');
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
        await assert.rejects(legacy('grants.test'), duplicate);
        await assert.rejects(admin.request('grants.test', 1), duplicate);
        await assert.rejects(migration.down(q), /downgrade_would_release_host/);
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
                    GEESOME_HOSTING_REGISTRY:enabled, GEESOME_HOSTING_RESERVED_HOSTS:'admin.test'}});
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
