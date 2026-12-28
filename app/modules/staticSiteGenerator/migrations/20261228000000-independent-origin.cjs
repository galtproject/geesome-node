'use strict';

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.query(`ALTER TABLE IF EXISTS "siteDomains"
            ADD COLUMN IF NOT EXISTS "independentOrigin" boolean NOT NULL DEFAULT false`);
    },

    async down(queryInterface) {
        await queryInterface.sequelize.query(`ALTER TABLE IF EXISTS "siteDomains"
            DROP COLUMN IF EXISTS "independentOrigin"`);
    },
};
