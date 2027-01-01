'use strict';

const syncHosting = require('../hostingModels.cjs');

module.exports = {
    async up(q) {
        const db = q.sequelize;
        await syncHosting(db);
        await db.transaction(async transaction => {
            await db.query(`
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
            `, {transaction});
        });
    },

    async down(q) {
        await q.sequelize.transaction(async transaction => {
            await q.sequelize.query(`
                LOCK TABLE "siteDomains" IN ACCESS EXCLUSIVE MODE;
                DO $fn$ BEGIN
                    IF EXISTS (SELECT 1 FROM "siteDomains" WHERE site IS NOT NULL) THEN
                        RAISE EXCEPTION 'hosting_downgrade_would_release_zone';
                    END IF;
                END $fn$;
                DROP TRIGGER hosting_guard ON "siteDomains";
                DROP FUNCTION hosting_guard();
                ALTER TABLE "hostingSites" DROP CONSTRAINT hosting_domain;
                ALTER TABLE "siteDomains" DROP CONSTRAINT hosting_mode, DROP COLUMN site, DROP COLUMN zone,
                    ALTER COLUMN "staticSiteId" SET NOT NULL, ALTER COLUMN "staticId" SET NOT NULL,
                    ALTER COLUMN "groupId" SET NOT NULL, ALTER COLUMN "creatorId" SET NOT NULL;
            `, {transaction});
        });
    }
};
