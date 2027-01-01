'use strict';

const syncHosting = require('../hostingModels.cjs');

module.exports = {
    async up(q) {
        const db = q.sequelize;
        await syncHosting(db);
        // Pause writers while validating and importing every existing binding.
        await db.transaction(async transaction => {
            await db.query(`
                LOCK TABLE "siteDomains", "hostingBindings" IN ACCESS EXCLUSIVE MODE;
                CREATE OR REPLACE FUNCTION hosting_guard() RETURNS trigger
                LANGUAGE plpgsql VOLATILE SET search_path FROM CURRENT AS $fn$
                BEGIN
                    IF TG_OP = 'DELETE' THEN
                        IF OLD.legacy IS NULL AND (OLD.state <> 'pending' OR OLD.deadline IS NULL
                            OR OLD.deadline > clock_timestamp()) THEN
                            RAISE EXCEPTION 'hosting_binding_protected';
                        END IF;
                        RETURN OLD;
                    END IF;
                    IF TG_OP = 'UPDATE' THEN
                        IF (OLD.domain, OLD.zone, OLD.site, OLD.owner, OLD.legacy)
                            IS DISTINCT FROM (NEW.domain, NEW.zone, NEW.site, NEW.owner, NEW.legacy)
                            OR OLD.state = 'revoked' OR OLD.legacy IS NOT NULL
                            OR (NEW.state = 'pending' AND OLD.state <> 'pending') THEN
                            RAISE EXCEPTION 'hosting_identity_immutable';
                        END IF;
                        RETURN NEW;
                    END IF;
                    IF NEW.domain !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
                        OR (NEW.zone IS NOT NULL AND NEW.domain <> NEW.zone
                            AND NEW.domain NOT LIKE '%.' || NEW.zone) THEN
                        RAISE EXCEPTION 'hosting_invalid_domain';
                    END IF;
                    -- All hosts sharing a registrable domain share at least the last
                    -- two labels. Coarser locks on multi-label suffixes only serialize
                    -- enrollment. A volatile query after the wait needs a fresh snapshot.
                    IF current_setting('transaction_isolation') <> 'read committed' THEN
                        RAISE EXCEPTION 'hosting_requires_read_committed';
                    END IF;
                    PERFORM pg_advisory_xact_lock(1831, hashtext(substring(NEW.domain from '[^.]+[.][^.]+$')));
                    IF EXISTS (SELECT 1 FROM "hostingBindings" b WHERE
                        (b.zone IS NOT NULL AND (NEW.domain = b.zone OR NEW.domain LIKE '%.' || b.zone))
                        OR (NEW.zone IS NOT NULL AND (b.domain = NEW.zone OR b.domain LIKE '%.' || NEW.zone))
                        OR (NEW.zone IS NOT NULL AND b.zone IS NOT NULL AND
                            (NEW.zone LIKE '%.' || b.zone OR b.zone LIKE '%.' || NEW.zone))) THEN
                        RAISE EXCEPTION 'hosting_zone_reserved';
                    END IF;
                    RETURN NEW;
                END $fn$;

                ALTER TABLE "hostingBindings" DROP CONSTRAINT IF EXISTS hosting_mode;
                ALTER TABLE "hostingBindings" ADD CONSTRAINT hosting_mode CHECK (
                    (legacy IS NOT NULL AND site IS NULL AND zone IS NULL AND state = 'legacy')
                    OR (legacy IS NULL AND site IS NOT NULL AND zone IS NOT NULL AND owner > 0
                        AND state IN ('pending','verified','suspended','revoked'))
                );
                DROP TRIGGER IF EXISTS hosting_guard ON "hostingBindings";
                CREATE TRIGGER hosting_guard BEFORE INSERT OR UPDATE OR DELETE ON "hostingBindings"
                    FOR EACH ROW EXECUTE FUNCTION hosting_guard();

                CREATE OR REPLACE FUNCTION hosting_legacy() RETURNS trigger
                LANGUAGE plpgsql SET search_path FROM CURRENT AS $fn$
                BEGIN
                    IF TG_OP <> 'INSERT' THEN
                        DELETE FROM "hostingBindings" WHERE domain = OLD.domain AND legacy = OLD."staticSiteId";
                        IF NOT FOUND THEN
                            RAISE EXCEPTION 'hosting_legacy_mismatch';
                        END IF;
                    END IF;
                    IF TG_OP <> 'DELETE' THEN
                        INSERT INTO "hostingBindings" (domain, owner, legacy, state)
                            VALUES (NEW.domain, NEW."userId", NEW."staticSiteId", 'legacy');
                    END IF;
                    RETURN NULL;
                END $fn$;
                DROP TRIGGER IF EXISTS hosting_legacy ON "siteDomains";
                CREATE TRIGGER hosting_legacy AFTER INSERT OR DELETE OR UPDATE OF domain, "staticSiteId", "userId"
                    ON "siteDomains" FOR EACH ROW EXECUTE FUNCTION hosting_legacy();
                DELETE FROM "hostingBindings" WHERE legacy IS NOT NULL;
                INSERT INTO "hostingBindings" (domain, owner, legacy, state)
                    SELECT domain, "userId", "staticSiteId", 'legacy' FROM "siteDomains";
            `, {transaction});
        });
    },

    async down(q) {
        await q.sequelize.transaction(async transaction => {
            await q.sequelize.query(`
                LOCK TABLE "siteDomains", "hostingBindings" IN ACCESS EXCLUSIVE MODE;
                DO $fn$ BEGIN
                    IF EXISTS (SELECT 1 FROM "hostingBindings" WHERE site IS NOT NULL) THEN
                        RAISE EXCEPTION 'hosting_downgrade_would_release_zone';
                    END IF;
                END $fn$;
                DROP TRIGGER hosting_legacy ON "siteDomains";
                DROP TRIGGER hosting_guard ON "hostingBindings";
                DROP FUNCTION hosting_legacy(), hosting_guard();
                DELETE FROM "hostingBindings" WHERE legacy IS NOT NULL;
                ALTER TABLE "hostingBindings" DROP CONSTRAINT hosting_mode;
            `, {transaction});
        });
    }
};
