'use strict';

const syncHosting = require('../domainModels.cjs');

module.exports = {
    async up(q) {
        const db = q.sequelize;
        await syncHosting(db);
        await db.transaction(async transaction => {
            await db.query(`
                LOCK TABLE "siteDomains", "hostingBindings", "hostingSites", "hostingGrants"
                    IN ACCESS EXCLUSIVE MODE;
                -- Refuse to pick a winner when the previous records disagree.
                DO $fn$ BEGIN
                    IF EXISTS (SELECT FROM "siteDomains" d FULL JOIN
                        (SELECT * FROM "hostingBindings" WHERE legacy IS NOT NULL) b USING (domain)
                        WHERE d."staticSiteId" IS DISTINCT FROM b.legacy OR d."userId" IS DISTINCT FROM b.owner)
                    THEN RAISE EXCEPTION 'hosting_legacy_mismatch';
                    END IF;
                    IF EXISTS (SELECT FROM "hostingGrants" g LEFT JOIN "hostingBindings" b USING (site)
                        WHERE b.owner IS DISTINCT FROM g.owner OR b.epoch IS DISTINCT FROM g.epoch
                            OR b.state <> 'verified')
                    THEN RAISE EXCEPTION 'hosting_grant_mismatch';
                    END IF;
                END $fn$;
                DROP TRIGGER hosting_legacy ON "siteDomains";
                DROP FUNCTION hosting_legacy();
                DROP TRIGGER hosting_guard ON "hostingBindings";
                ALTER TABLE "siteDomains"
                    ADD COLUMN IF NOT EXISTS site uuid UNIQUE,
                    ADD COLUMN IF NOT EXISTS zone varchar(253) UNIQUE,
                    ALTER COLUMN "staticSiteId" DROP NOT NULL, ALTER COLUMN "staticId" DROP NOT NULL,
                    ALTER COLUMN "groupId" DROP NOT NULL, ALTER COLUMN "creatorId" DROP NOT NULL,
                    DROP CONSTRAINT IF EXISTS hosting_mode;
                ALTER TABLE "siteDomains" ADD CONSTRAINT hosting_mode CHECK (
                    domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
                    AND ((site IS NULL AND zone IS NULL
                        AND num_nonnulls("staticSiteId","staticId","groupId","creatorId") = 4)
                    OR (site IS NOT NULL AND zone IS NOT NULL AND "userId" > 0
                        AND (domain = zone OR domain LIKE '%.' || zone)
                        AND num_nonnulls("staticSiteId","staticId","groupId","creatorId","approvedOwnerCid") = 0
                        AND NOT "managedOrigin" AND NOT "independentOrigin"))
                );
                -- A legacy DELETE by name must never release a hosting reservation.
                ALTER TABLE "hostingSites" DROP CONSTRAINT IF EXISTS hosting_domain;
                ALTER TABLE "hostingSites" ADD CONSTRAINT hosting_domain
                    FOREIGN KEY (site) REFERENCES "siteDomains"(site) ON DELETE RESTRICT;

                CREATE OR REPLACE FUNCTION hosting_guard() RETURNS trigger
                LANGUAGE plpgsql VOLATILE SET search_path FROM CURRENT AS $fn$
                BEGIN
                    IF TG_OP = 'UPDATE' THEN
                        IF OLD.site IS NOT NULL OR NEW.site IS NOT NULL THEN
                            RAISE EXCEPTION 'hosting_identity_immutable';
                        END IF;
                    END IF;
                    -- All hosts sharing a registrable domain share at least the last
                    -- two labels. The volatile query after a wait needs a fresh snapshot.
                    IF current_setting('transaction_isolation') <> 'read committed' THEN
                        RAISE EXCEPTION 'hosting_requires_read_committed';
                    END IF;
                    PERFORM pg_advisory_xact_lock(1831, hashtext(substring(NEW.domain from '[^.]+[.][^.]+$')));
                    IF EXISTS (SELECT 1 FROM "siteDomains" b WHERE
                        (b.zone IS NOT NULL AND (NEW.domain = b.zone OR NEW.domain LIKE '%.' || b.zone))
                        OR (NEW.zone IS NOT NULL AND (b.domain = NEW.zone OR b.domain LIKE '%.' || NEW.zone))
                        OR (NEW.zone IS NOT NULL AND b.zone IS NOT NULL AND
                            (NEW.zone LIKE '%.' || b.zone OR b.zone LIKE '%.' || NEW.zone))) THEN
                        RAISE EXCEPTION 'hosting_zone_reserved';
                    END IF;
                    RETURN NEW;
                END $fn$;
                DROP TRIGGER IF EXISTS hosting_guard ON "siteDomains";
                CREATE TRIGGER hosting_guard BEFORE INSERT OR UPDATE OF domain, site, zone, "userId"
                    ON "siteDomains" FOR EACH ROW EXECUTE FUNCTION hosting_guard();

                -- Use the same zone guard as a live enrollment. A conflict rolls
                -- back every DDL and data change, including the original triggers.
                INSERT INTO "siteDomains" (site, domain, zone, "userId")
                    SELECT site, domain, zone, owner FROM "hostingBindings" WHERE site IS NOT NULL;
                INSERT INTO "hostingSites" (site, state, policy, challenge, deadline, proof, verified, "validUntil", epoch)
                    SELECT site, state, policy, challenge, deadline, proof, verified, "validUntil", epoch
                    FROM "hostingBindings" WHERE site IS NOT NULL;
                -- Sync can run before the historical migration on a fresh install.
                ALTER TABLE "hostingGrants" DROP CONSTRAINT "hostingGrants_site_fkey";
                ALTER TABLE "hostingGrants" ADD CONSTRAINT "hostingGrants_site_fkey"
                    FOREIGN KEY (site) REFERENCES "hostingSites"(site) ON DELETE RESTRICT;
                DROP TABLE "hostingBindings";
            `, {transaction});
        });
    },

    async down() {
        // Reconstructing the retired mirror could release a newer reservation.
        throw new Error('hosting_restore_requires_offline_backup');
    }
};
