'use strict';

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.query(`ALTER TABLE IF EXISTS "siteDomains"
            ADD COLUMN IF NOT EXISTS "approvedOwnerCid" varchar(100)`);
    },

    async down(queryInterface) {
        await queryInterface.sequelize.query(`ALTER TABLE IF EXISTS "siteDomains"
            DROP COLUMN IF EXISTS "approvedOwnerCid"`);
    },
};
