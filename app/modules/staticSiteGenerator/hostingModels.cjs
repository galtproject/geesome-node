'use strict';

const {DataTypes: T} = require('sequelize');

// The migration also runs on restored databases before application model sync.
module.exports = async function syncHosting(db) {
    const SiteDomain = db.models.siteDomain || db.define('siteDomain', {
        domain: {type: T.STRING(253), primaryKey: true},
        approvedOwnerCid: T.STRING(100),
        managedOrigin: {type: T.BOOLEAN, allowNull: false, defaultValue: false},
        independentOrigin: {type: T.BOOLEAN, allowNull: false, defaultValue: false},
        staticSiteId: {type: T.INTEGER, allowNull: false, unique: true},
        staticId: {type: T.STRING(100), allowNull: false, unique: true},
        userId: {type: T.INTEGER, allowNull: false},
        groupId: {type: T.INTEGER, allowNull: false},
        creatorId: {type: T.INTEGER, allowNull: false},
    }, {timestamps: false});
    await SiteDomain.sync({});

    const HostingBinding = db.models.hostingBinding || db.define('hostingBinding', {
        domain: {type: T.STRING(253), primaryKey: true},
        owner: {type: T.INTEGER, allowNull: false},
        legacy: {type: T.INTEGER, unique: true},
        site: {type: T.UUID, unique: true},
        zone: {type: T.STRING(253), unique: true},
        state: {type: T.STRING(16), allowNull: false},
        policy: T.STRING(32),
        challenge: T.STRING(64),
        deadline: T.DATE,
        proof: T.STRING(64),
        verified: T.DATE,
        validUntil: T.DATE,
        epoch: {type: T.INTEGER, allowNull: false, defaultValue: 0}
    }, {timestamps: false});
    await HostingBinding.sync({});
    const HostingGrant = db.models.hostingGrant || db.define('hostingGrant', {
        site: {type: T.UUID, primaryKey: true, references: {model: HostingBinding, key: 'site'}, onDelete: 'RESTRICT'},
        publisher: {type: T.STRING(100), primaryKey: true},
        owner: {type: T.INTEGER, allowNull: false},
        epoch: {type: T.INTEGER, allowNull: false},
        version: {type: T.UUID, allowNull: false},
        scopes: {type: T.ARRAY(T.TEXT), allowNull: false},
        expires: {type: T.DATE, allowNull: false},
        verifier: {type: T.STRING(64), allowNull: false}
    }, {timestamps: false});
    await HostingGrant.sync({});
    return {SiteDomain, HostingBinding, HostingGrant};
};
