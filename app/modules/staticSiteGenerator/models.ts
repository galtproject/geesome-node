/*
 * Copyright ©️ 2018-2021 Galt•Project Society Construction and Terraforming Company
 * (Founded by [Nikolai Popeka](https://github.com/npopeka)
 *
 * Copyright ©️ 2018-2021 Galt•Core Blockchain Company
 * (Founded by [Nikolai Popeka](https://github.com/npopeka) by
 * [Basic Agreement](ipfs/QmaCiXUmSrP16Gz8Jdzq6AJESY1EAANmmwha15uR3c1bsS)).
 */
import {Sequelize, DataTypes} from 'sequelize';

export default async function (sequelize: Sequelize) {

	const StaticSite = sequelize.define('staticSite', {
		// http://docs.sequelizejs.com/manual/tutorial/models-definition.html#data-types
		name: {
			type: DataTypes.STRING(100)
		},
		title: {
			type: DataTypes.TEXT
		},
		options: {
			type: DataTypes.TEXT
		},
		userId: {
			type: DataTypes.INTEGER
		},
		entityType: {
			type: DataTypes.STRING(100)
		},
		entityId: {
			type: DataTypes.STRING(100)
		},
		lastEntityManifestStorageId: {
			type: DataTypes.STRING(100)
		},
		storageId: {
			type: DataTypes.STRING(100)
		},
		staticId: {
			type: DataTypes.STRING(100)
		},
	} as any, {
		indexes: [
			// http://docs.sequelizejs.com/manual/tutorial/models-definition.html#indexes
			{ fields: ['name'], unique: true },
			{ fields: ['entityType', 'entityId'] },
			{ fields: ['storageId'] },
		]
	} as any);

    const SiteDomain = sequelize.define('siteDomain', {
        domain: {type: DataTypes.STRING(253), primaryKey: true},
        approvedOwnerCid: DataTypes.STRING(100),
        managedOrigin: {type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false},
        independentOrigin: {type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false},
        staticSiteId: {type: DataTypes.INTEGER, allowNull: false, unique: true},
        staticId: {type: DataTypes.STRING(100), allowNull: false, unique: true},
        userId: {type: DataTypes.INTEGER, allowNull: false},
        groupId: {type: DataTypes.INTEGER, allowNull: false},
        creatorId: {type: DataTypes.INTEGER, allowNull: false},
    }, {timestamps: false});
    await SiteDomain.sync({});

    const EditorDraft = sequelize.define('staticSiteEditorDraft', {
        staticSiteId: {type: DataTypes.INTEGER, primaryKey: true},
        userId: {type: DataTypes.INTEGER, allowNull: false},
        revision: {type: DataTypes.INTEGER, allowNull: false},
        document: {type: DataTypes.JSONB, allowNull: false},
        directoryContentId: DataTypes.INTEGER,
    });
    await EditorDraft.sync({});

    const Revision = sequelize.define('staticSiteRevision', {
        id: {type: DataTypes.UUID, primaryKey: true}, userId: {type: DataTypes.INTEGER, allowNull: false},
        staticSiteId: {type: DataTypes.INTEGER, allowNull: false}, replacementId: DataTypes.INTEGER,
        storageId: DataTypes.STRING(100), workPath: {type: DataTypes.STRING(200), allowNull: false}, retiredAt: DataTypes.DATE,
    }, {indexes: [{fields: ['storageId']}, {fields: ['workPath'], unique: true}, {fields: ['replacementId']}]});
    await Revision.sync({});

    const Publication = sequelize.define('staticSitePublication', {
        revisionId: {type: DataTypes.UUID, primaryKey: true},
        staticSiteId: {type: DataTypes.INTEGER, allowNull: false},
        userId: {type: DataTypes.INTEGER, allowNull: false},
        storageId: {type: DataTypes.STRING(100), allowNull: false},
        options: {type: DataTypes.TEXT, allowNull: false},
    });
    await Publication.sync({});

    const RenderRecovery = sequelize.define('staticSiteRenderRecovery', {
        queueId: {type: DataTypes.INTEGER, allowNull: false},
        userId: {type: DataTypes.INTEGER, allowNull: false},
        interruptedOperationId: {type: DataTypes.INTEGER, allowNull: false},
        asyncOperationId: {type: DataTypes.INTEGER, allowNull: false},
        interruptedReceipt: {type: DataTypes.TEXT, allowNull: false},
        state: {type: DataTypes.STRING(30), allowNull: false},
    }, {indexes: [
        {fields: ['queueId', 'interruptedOperationId'], unique: true},
        {fields: ['asyncOperationId'], unique: true},
        {fields: ['state', 'id']},
    ]});
    await RenderRecovery.sync({});

    const RenderReceipt = sequelize.define('staticSiteRenderReceipt', {
        queueId: {type: DataTypes.INTEGER, allowNull: false, unique: true},
        userId: {type: DataTypes.INTEGER, allowNull: false},
        inputHash: {type: DataTypes.STRING(200), allowNull: false},
        sources: {type: DataTypes.TEXT, allowNull: false},
        renderOperationId: DataTypes.INTEGER,
        result: DataTypes.TEXT,
    });
    await RenderReceipt.sync({});
	return {
        SiteDomain,
        EditorDraft,
        RenderReceipt,
        RenderRecovery,
        Revision, Publication,
		StaticSite: await StaticSite.sync({})
	};
};
