'use strict';

const syncHosting = require('../domainModels.cjs');

module.exports = {
    async up(q) {
        const db = q.sequelize;
        await syncHosting(db);
        await db.transaction(async transaction => {
            await db.query(`
                ALTER TABLE "siteDomains"
                    ADD COLUMN IF NOT EXISTS site uuid UNIQUE,
                    ALTER COLUMN "staticSiteId" DROP NOT NULL, ALTER COLUMN "staticId" DROP NOT NULL,
                    ALTER COLUMN "groupId" DROP NOT NULL, ALTER COLUMN "creatorId" DROP NOT NULL,
                    DROP CONSTRAINT IF EXISTS hosting_mode;
                ALTER TABLE "siteDomains" ADD CONSTRAINT hosting_mode CHECK (
                    domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
                    AND ((site IS NULL
                        AND num_nonnulls("staticSiteId","staticId","groupId","creatorId") = 4)
                    OR (site IS NOT NULL AND "userId" > 0
                        AND num_nonnulls("staticSiteId","staticId","groupId","creatorId","approvedOwnerCid") = 0
                        AND NOT "managedOrigin" AND NOT "independentOrigin"))
                );
                -- A legacy DELETE by name must never release a hosting reservation.
                ALTER TABLE "hostingSites" DROP CONSTRAINT IF EXISTS hosting_domain;
                ALTER TABLE "hostingSites" ADD CONSTRAINT hosting_domain
                    FOREIGN KEY (site) REFERENCES "siteDomains"(site) ON DELETE RESTRICT;

                -- The existing domain primary key handles competing inserts.
                CREATE OR REPLACE FUNCTION hosting_guard() RETURNS trigger
                LANGUAGE plpgsql AS $fn$
                BEGIN
                    RAISE EXCEPTION 'hosting_identity_immutable';
                END $fn$;
                DROP TRIGGER IF EXISTS hosting_guard ON "siteDomains";
                CREATE TRIGGER hosting_guard BEFORE UPDATE OF domain, site, "userId" ON "siteDomains"
                    FOR EACH ROW WHEN (OLD.site IS NOT NULL OR NEW.site IS NOT NULL)
                    EXECUTE FUNCTION hosting_guard();
            `, {transaction});
        });
    },

    async down(q) {
        await q.sequelize.transaction(async transaction => {
            await q.sequelize.query(`
                LOCK TABLE "siteDomains" IN ACCESS EXCLUSIVE MODE;
                DO $fn$ BEGIN
                    IF EXISTS (SELECT 1 FROM "siteDomains" WHERE site IS NOT NULL) THEN
                        RAISE EXCEPTION 'hosting_downgrade_would_release_host';
                    END IF;
                END $fn$;
                DROP TRIGGER hosting_guard ON "siteDomains";
                DROP FUNCTION hosting_guard();
                ALTER TABLE "hostingSites" DROP CONSTRAINT hosting_domain;
                ALTER TABLE "siteDomains" DROP CONSTRAINT hosting_mode, DROP COLUMN site,
                    ALTER COLUMN "staticSiteId" SET NOT NULL, ALTER COLUMN "staticId" SET NOT NULL,
                    ALTER COLUMN "groupId" SET NOT NULL, ALTER COLUMN "creatorId" SET NOT NULL;
            `, {transaction});
        });
    }
};
