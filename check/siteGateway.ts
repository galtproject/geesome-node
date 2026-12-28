import {writeFileSync} from 'node:fs';
import {Sequelize, DataTypes} from 'sequelize';
import {callHook, callHookCheckAllowed} from '../app/runtime/hooks.js';
import api from '../app/modules/api/index.js';
import content from '../app/modules/content/index.js';
import storage from '../app/modules/storage/ipfs-http-client.js';
import {getModule} from '../app/modules/staticSiteGenerator/index.js';
import contents from '../app/modules/database/models/content.js';
import groups from '../app/modules/group/models/group.js';
import sites from '../app/modules/staticSiteGenerator/models.js';
import accounts from '../app/modules/accountStorage/models.js';
import bindings from '../app/modules/staticId/models.js';

const [one, two, ready] = process.argv.slice(2);
const db = new Sequelize('postgres', 'postgres', 'disposable', {
    host:'127.0.0.1', port:Number(process.env.DATABASE_PORT), dialect:'postgres', logging:false
});
const User = await db.define('user', {avatarImageId:DataTypes.INTEGER}).sync();
const Content = await contents(db, {User});
const Group = await groups(db, {User, Content});
const models = await sites(db);
const {Account} = await accounts(db);
const {StaticIdBinding} = await bindings(db);
for (const [id, storageId] of [[1, one], [2, two]] as const) {
    const groupId = id * 11;
    const staticId = 'k51fixture' + id;
    await User.create({id});
    await Group.create({id:groupId, creatorId:id, isPublic:true});
    await Account.create({staticId, userId:id, groupId, isRemote:false});
    await models.StaticSite.create({id, staticId, storageId, userId:id, entityType:'group', entityId:String(groupId),
        options:JSON.stringify({composition:{feedPath:'feed',directoryContentId:9},seo:{domain:'other.test'}})});
    await StaticIdBinding.create({staticId, dynamicId:storageId, isActive:true});
    await models.EditorDraft.create({staticSiteId:id, userId:id, revision:1, directoryContentId:10,
        document:{routes:{'/draft':'index.html'}}});
}

const app:any = {
    checkModules() {}, msSupportHookList:{},
    config:{modules:['content','staticSiteGenerator'], storageConfig:{goNode:process.env.STORAGE_URL}},
    ms:{database:{sequelize:db, getSharedStorageMetadataByStorageId:async()=>null}}
};
app.callHook = callHook.bind(null, app);
app.callHookCheckAllowed = callHookCheckAllowed.bind(null, app);
app.ms.storage = await storage(app);
app.ms.staticSiteGenerator = await getModule(app, models);
app.ms.api = await api(app, {host:'127.0.0.1', port:Number(process.env.PORT), registerRoutes() {}});
app.ms.content = await content(app);
for (const name of ['getContentHead','getFileStreamForApiRequest']) {
    const handler = app.ms.content[name].bind(app.ms.content);
    app.ms.content[name] = (req, res, ...args) => {
        if ((name === 'getContentHead') !== (req.stream.method === 'HEAD') || req.route.includes('?')
            || ['x-geesome-site-kind','cookie','authorization','proxy-authorization','forwarded','x-forwarded-host','x-forwarded-for']
                .some(header => req.headers[header])) {
            throw Error('Unexpected proxy input or method dispatch');
        }
        // Exercise the proxy fallback even with the former CSP/cache markers.
        if (!process.env.SITES_EXPORT && req.route === '/_sites/isolated.test/unexpected-redirect/') {
            res.writeHead(418, {Location:'https://other.test/'});
            return res.stream.end();
        }
        const fixture = /^\/_sites\/isolated\.test\/(missing-kind|unknown-kind|wrong-type)\/$/.exec(req.route)?.[1];
        if (!process.env.SITES_EXPORT && fixture) {
            if (fixture !== 'missing-kind') {
                res.setHeader('X-Geesome-Site-Kind', fixture === 'wrong-type' ? 'independent-page' : 'unknown');
            }
            res.writeHead(200, {
                'Content-Type': fixture === 'wrong-type' ? 'text/plain' : 'text/html',
                'Cache-Control': 'no-cache',
                'Content-Security-Policy': 'sandbox allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox'
            });
            return res.stream.end();
        }
        return handler(req, res, ...args);
    };
}
writeFileSync(ready, 'ready');
