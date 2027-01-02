'use strict';

const {DataTypes: T} = require('sequelize');

// The migration also runs on restored databases before application model sync.
module.exports = async function syncHosting(db) {
    // Never mix this schema with the withdrawn development-only layouts.
    const [[{obsolete}]] = await db.query(`SELECT to_regclass('"hostingBindings"') IS NOT NULL
        OR EXISTS (SELECT FROM pg_attribute WHERE attrelid=to_regclass('"siteDomains"')
            AND attname='zone' AND NOT attisdropped) AS obsolete`);
    if (obsolete) {
        throw new Error('obsolete_development_registry');
    }
    const SiteDomain = db.models.siteDomain || db.define('siteDomain', {
        domain: {type: T.STRING(253), primaryKey: true},
        approvedOwnerCid: T.STRING(100),
        managedOrigin: {type: T.BOOLEAN, allowNull: false, defaultValue: false},
        independentOrigin: {type: T.BOOLEAN, allowNull: false, defaultValue: false},
        staticSiteId: {type: T.INTEGER, unique: true},
        staticId: {type: T.STRING(100), unique: true},
        userId: {type: T.INTEGER, allowNull: false},
        groupId: T.INTEGER,
        creatorId: T.INTEGER,
        // A null site UUID identifies the original group publication.
        site: {type: T.UUID, unique: true}
    }, {timestamps: false});
    await SiteDomain.sync({});

    // The migration adds the reference after upgrading existing siteDomains.
    const HostingSite = db.models.hostingSite || db.define('hostingSite', {
        site: {type: T.UUID, primaryKey: true},
        state: {type: T.STRING(16), allowNull: false},
        policy: T.STRING(32),
        challenge: T.STRING(64),
        deadline: T.DATE,
        proof: T.STRING(64),
        verified: T.DATE,
        validUntil: T.DATE,
        epoch: {type: T.INTEGER, allowNull: false, defaultValue: 0}
    }, {timestamps: false});
    await HostingSite.sync({});
    const HostingGrant = db.models.hostingGrant || db.define('hostingGrant', {
        site: {type: T.UUID, primaryKey: true, references: {model: HostingSite, key: 'site'}, onDelete: 'RESTRICT'},
        publisher: {type: T.STRING(100), primaryKey: true},
        owner: {type: T.INTEGER, allowNull: false},
        epoch: {type: T.INTEGER, allowNull: false},
        version: {type: T.UUID, allowNull: false},
        scopes: {type: T.ARRAY(T.TEXT), allowNull: false},
        expires: {type: T.DATE, allowNull: false},
        verifier: {type: T.STRING(64), allowNull: false}
    }, {timestamps: false});
    await HostingGrant.sync({});
    return {SiteDomain, HostingSite, HostingGrant};
};
