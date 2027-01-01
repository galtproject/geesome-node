import {createHash, randomBytes, randomUUID, timingSafeEqual} from 'node:crypto';
import {Resolver} from 'node:dns/promises';
import {isIP} from 'node:net';
import {QueryTypes, type Sequelize, Transaction} from 'sequelize';
import {parse} from 'tldts';
import {validDomain} from './domains.js';

type Scope = 'read' | 'stage' | 'activate';
type Lookup = (name: string) => Promise<string[][]>;
type Subject = {site: string, owner: number, publisher: string};
type Binding = {
    domain: string, site: string, zone: string, owner: number, state: string, epoch: number,
    policy: string, challenge: string | null, validUntil: Date | null
};
type Options = {enabled: boolean, reservedZones: string[], lookup: Lookup};
const scopes = new Set(['read', 'stage', 'activate']);
const policy = 'registry-v1';
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');

function requireState(ok: unknown, code: string): asserts ok {
    if (!ok) {
        throw new Error(code);
    }
}

export function registryOptions(env: NodeJS.ProcessEnv): Options {
    return {
        enabled: env.GEESOME_HOSTING_REGISTRY === '1',
        reservedZones: env.GEESOME_HOSTING_RESERVED_ZONES?.split(',') ?? [],
        async lookup(name) {
            const server = env.GEESOME_HOSTING_DNS_SERVER;
            requireState(server && isIP(server), 'trusted_resolver_required');
            const resolver = new Resolver({timeout: 3000, tries: 2});
            resolver.setServers([server]);
            return resolver.resolveTxt(name + '.');
        }
    };
}

function registrable(domain: string) {
    requireState(validDomain(domain) && !domain.split('.').some(label => label.startsWith('xn--')), 'invalid_domain');
    const info = parse(domain, {allowPrivateDomains: true});
    requireState(info.domain && !info.isPrivate && (info.isIcann || info.publicSuffix === 'test'), 'invalid_zone');
    return info.domain;
}

function proofName(host: string) {
    const name = '_geesome-site.' + host;
    requireState(name.length <= 253, 'proof_name_too_long');
    return name;
}

// Operator methods are only exposed to the local database administrator.
// A publication token is never an input to an administrative command.
export class HostingRegistry {
    constructor(private db: Sequelize, private options: Options = registryOptions(process.env)) {}

    private checkZone(host: string) {
        const zone = registrable(host);
        requireState(this.options.reservedZones.length &&
            !this.options.reservedZones.some(name => registrable(name) === zone), 'reserved_zone');
        return zone;
    }

    private async guarded<T>(work: (tx: Transaction) => Promise<T>, disabling = false) {
        requireState(disabling || this.options.enabled, 'registry_disabled');
        requireState(this.db.getDialect() === 'postgres', 'postgres_required');
        return this.db.transaction({isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED}, async tx => {
            // Hold DDL out until commit. Model sync alone must never authorize enrollment.
            await this.db.query('LOCK TABLE "siteDomains", "hostingSites" IN ROW EXCLUSIVE MODE', {transaction: tx});
            const [guards] = await this.db.query<{ok: boolean}>(`
                SELECT current_setting('session_replication_role') = 'origin'
                    AND EXISTS (SELECT FROM pg_trigger WHERE tgrelid='"siteDomains"'::regclass
                        AND tgname='hosting_guard' AND tgtype=23 AND tgenabled IN ('O','A'))
                    AND EXISTS (SELECT FROM pg_constraint WHERE conrelid='"hostingSites"'::regclass
                        AND conname='hosting_domain' AND convalidated) AS ok`,
                {type: QueryTypes.SELECT, transaction: tx});
            requireState(guards.ok, 'registry_migration_required');
            return work(tx);
        });
    }

    private async lock(tx: Transaction, site: string, active = false) {
        const [row] = await this.db.query<Binding>(
            'SELECT s.*, domain, zone, "userId" AS owner FROM "hostingSites" s JOIN "siteDomains" USING(site) WHERE site=$site FOR UPDATE',
            {bind: {site}, transaction: tx, type: QueryTypes.SELECT});
        requireState(row && row.state !== 'revoked', 'site_unavailable');
        if (active) {
            requireState(row.state === 'verified' && row.policy === policy &&
                row.zone === this.checkZone(row.domain), 'site_unavailable');
            await this.requireOwner(tx, row.owner);
        }
        return row;
    }

    private async requireOwner(tx: Transaction, owner: number) {
        requireState(Number.isSafeInteger(owner) && owner > 0, 'invalid_owner');
        const rows = await this.db.query('SELECT id FROM users WHERE id=$owner FOR KEY SHARE',
            {transaction: tx, bind: {owner}, type: QueryTypes.SELECT});
        requireState(rows.length === 1, 'unknown_owner');
    }

    async request(domain: string, owner: number) {
        return this.guarded(async tx => {
            const zone = this.checkZone(domain);
            const name = proofName(domain);
            await this.requireOwner(tx, owner);
            const site = randomUUID();
            const value = 'geesome-site=' + secret();
            // Only never-verified, expired reservations may be released.
            const [expired] = await this.db.query(`DELETE FROM "hostingSites" s USING "siteDomains" d
                WHERE s.site=d.site AND d.zone=$zone AND state='pending' AND deadline <= clock_timestamp()
                RETURNING s.site`, {bind: {zone}, transaction: tx});
            if (expired.length) {
                await this.db.query('DELETE FROM "siteDomains" WHERE site=$site',
                    {bind: {site: (expired[0] as {site: string}).site}, transaction: tx});
            }
            await this.db.query(`INSERT INTO "siteDomains" (domain, "userId", site, zone)
                VALUES ($domain,$owner,$site,$zone)`, {bind: {domain, owner, site, zone}, transaction: tx});
            await this.db.query(`INSERT INTO "hostingSites" (site, state, policy, challenge, deadline)
                VALUES ($site,'pending',$policy,$challenge,clock_timestamp()+interval '15 minutes')`,
                {bind: {site, policy, challenge: digest(value)}, transaction: tx});
            return {site, name, value};
        });
    }

    async verify(site: string, evidence: {fresh: boolean, cloudflare: boolean, closedOrigin: boolean}, validUntil: Date) {
        requireState(evidence.fresh === true && evidence.cloudflare === true && evidence.closedOrigin === true,
            'operator_checks_required');
        const pending = await this.guarded(tx => this.lock(tx, site));
        requireState(pending.challenge && ['pending','suspended'].includes(pending.state), 'challenge_unavailable');
        const answers = await this.options.lookup(proofName(pending.domain));
        requireState(answers.length === 1 && digest(answers[0].join('')) === pending.challenge, 'invalid_proof');
        return this.guarded(async tx => {
            const row = await this.lock(tx, site);
            await this.requireOwner(tx, row.owner);
            requireState(row.zone === this.checkZone(row.domain) && row.policy === policy, 'site_changed');
            const [updated] = await this.db.query(`UPDATE "hostingSites"
                SET state='verified', verified=clock_timestamp(), "validUntil"=$validUntil,
                    proof=challenge, challenge=NULL, deadline=NULL
                WHERE site=$site AND challenge=$challenge AND deadline > clock_timestamp()
                    AND $validUntil::timestamptz > clock_timestamp() AND state IN ('pending','suspended')
                RETURNING site, state, verified, "validUntil"`,
                {transaction: tx, bind: {site, validUntil, challenge: pending.challenge}});
            requireState(updated.length === 1, 'challenge_expired_or_changed');
            return {domain: row.domain, ...updated[0] as object};
        });
    }

    // Reverification invalidates earlier credentials before issuing a new challenge.
    async transition(site: string, command: 'renew' | 'suspend' | 'revoke') {
        requireState(['renew','suspend','revoke'].includes(command), 'invalid_transition');
        return this.guarded(async tx => {
            const row = await this.lock(tx, site);
            requireState(row.state !== 'pending' || command === 'revoke', 'not_verified');
            const value = command === 'renew' ? 'geesome-site=' + secret() : null;
            const state = command === 'revoke' ? 'revoked' : 'suspended';
            await this.db.query(`UPDATE "hostingSites" SET state=$state, epoch=epoch+1, policy=$policy,
                challenge=$challenge::text, deadline=CASE WHEN $challenge::text IS NULL THEN NULL
                    ELSE clock_timestamp()+interval '15 minutes' END WHERE site=$site`,
                {transaction: tx, bind: {site, policy, state, challenge: value && digest(value)}});
            await this.db.query('DELETE FROM "hostingGrants" WHERE site=$site', {transaction: tx, bind: {site}});
            return value ? {site, name: proofName(row.domain), value} : {site, state};
        }, command !== 'renew');
    }

    async issue(subject: Subject, requested: Scope[], expires: Date, rotate = false) {
        const {site, owner, publisher} = subject;
        requireState(typeof publisher === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(publisher) &&
            Array.isArray(requested) && requested.length && requested.every(s => scopes.has(s)) &&
            new Set(requested).size === requested.length, 'invalid_grant');
        return this.guarded(async tx => {
            const row = await this.lock(tx, site, true);
            requireState(row.owner === owner, 'wrong_owner');
            const version = randomUUID();
            const token = 'gs1.' + version + '.' + secret();
            const bind = {site, owner, publisher, version, requested, expires, verifier: digest(token)};
            if (rotate) {
                const [previous] = await this.db.query(`DELETE FROM "hostingGrants"
                    WHERE site=$site AND publisher=$publisher RETURNING version`, {transaction: tx, bind});
                requireState(previous.length === 1, 'unknown_grant');
            }
            const [made] = await this.db.query(`INSERT INTO "hostingGrants"
                (site, publisher, owner, epoch, version, scopes, expires, verifier)
                SELECT site, $publisher, $owner, epoch, $version, $requested, $expires, $verifier
                FROM "hostingSites" WHERE site=$site AND $expires::timestamptz > clock_timestamp()
                    AND $expires::timestamptz <= "validUntil"
                RETURNING version`, {transaction: tx, bind});
            requireState(made.length === 1, 'invalid_expiry');
            return {site, publisher, version, token};
        });
    }

    async revokeGrant(site: string, publisher: string) {
        return this.guarded(async tx => {
            await this.lock(tx, site);
            const [rows] = await this.db.query(`DELETE FROM "hostingGrants"
                WHERE site=$site AND publisher=$publisher RETURNING version`,
                {bind: {site, publisher}, transaction: tx});
            requireState(rows.length === 1, 'unknown_grant');
            return {site, publisher, revoked: true};
        }, true);
    }

    // Future workers must supply the original epoch/version again at the write.
    // The operation is local SQL only. Never hold the lock over a network call.
    async withGrant<T>(subject: Subject, scope: Scope, token: string,
        work: (tx: Transaction, identity: {epoch: number, version: string}) => Promise<T>) {
        requireState(scopes.has(scope) && typeof token === 'string' && /^gs1\.[a-f0-9-]{36}\.[\w-]{43}$/.test(token), 'denied');
        return this.guarded(async tx => {
            const row = await this.lock(tx, subject.site, true);
            const [grant] = await this.db.query<{epoch: number, version: string, verifier: string}>(`
                SELECT g.epoch, g.version, g.verifier FROM "hostingGrants" g
                JOIN "hostingSites" b ON b.site=g.site AND b.epoch=g.epoch
                WHERE g.site=$site AND g.owner=$owner AND g.publisher=$publisher AND $scope=ANY(g.scopes)
                    AND g.expires > clock_timestamp() AND b."validUntil" > clock_timestamp()`,
                {transaction: tx, type: QueryTypes.SELECT,
                    bind: {site: row.site, owner: subject.owner, publisher: subject.publisher, scope}});
            requireState(row.owner === subject.owner && grant && timingSafeEqual(Buffer.from(grant.verifier), Buffer.from(digest(token))), 'denied');
            const result = await work(tx, {epoch: grant.epoch, version: grant.version});
            // Another SQL lock may have delayed the write past its authority.
            const live = await this.db.query(`SELECT 1 FROM "hostingGrants" g
                JOIN "hostingSites" b ON b.site=g.site AND b.epoch=g.epoch
                WHERE g.site=$site AND g.version=$version AND b.state='verified'
                  AND g.expires > clock_timestamp() AND b."validUntil" > clock_timestamp()`,
                {type: QueryTypes.SELECT, transaction: tx, bind: {site: row.site, version: grant.version}});
            requireState(live.length === 1, 'denied');
            return result;
        });
    }

    async status(site: string) {
        const [row] = await this.db.query(`SELECT site, domain, zone, "userId" AS owner, state, epoch, policy, deadline,
            verified, "validUntil", "validUntil" <= clock_timestamp() AS expired
            FROM "hostingSites" JOIN "siteDomains" USING(site) WHERE site=$site`, {bind: {site}, type: QueryTypes.SELECT});
        requireState(row, 'site_unavailable');
        return row;
    }
}
