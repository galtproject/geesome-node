// Runs in web with its existing Postgres and Kubo connections, never in nginx.
export async function publications(ids) {
    const rows = new Map();
    if (!ids.length) {
        return rows;
    }
    const {DATABASE_HOST: host, DATABASE_PORT: port, DATABASE_USER: user,
        DATABASE_PASSWORD: password, DATABASE_NAME: database} = process.env;
    if (!host || !user || !database) {
        throw new Error('Expected web DATABASE_HOST, DATABASE_USER and DATABASE_NAME');
    }
    const {default: pg} = await import('pg');
    const client = new pg.Client({host, port, user, password, database, connectionTimeoutMillis: 5000, statement_timeout: 10000});
    await client.connect();
    try {
        // Publication updates the composition, CID and active binding in one transaction.
        const result = await client.query(`
            SELECT s.id, s."staticId" AS key, s."storageId", s."userId", s.options,
                   g.id AS "groupId", g."creatorId"
            FROM "staticSites" s
            JOIN "staticIdBindings" b ON b."staticId" = s."staticId" AND b."dynamicId" = s."storageId" AND b."isActive"
            JOIN accounts a ON a."staticId" = s."staticId" AND NOT a."isRemote"
            JOIN groups g ON g.id = a."groupId" AND g."creatorId" = a."userId" AND g.id::text = s."entityId"
            WHERE s.id = ANY($1::int[]) AND s."entityType" = 'group'
              AND g."isPublic" AND g."isRemote" IS NOT TRUE AND NOT g."isDeleted" AND g."isEncrypted" IS NOT TRUE
        `, [ids]);
        for (const row of result.rows) {
            const composition = JSON.parse(row.options)?.composition;
            if (composition?.feedPath === 'feed' && Number.isSafeInteger(composition.directoryContentId)
                && composition.directoryContentId > 0) {
                rows.set(row.id, row);
            }
        }
        return rows;
    } finally {
        await client.end();
    }
}

export async function publishedRoutes(storageId) {
    const routes = Object.create(null);
    const signal = AbortSignal.timeout(60000);
    let remaining = 4097;
    async function visit(cid, path, depth) {
        if (typeof cid !== 'string' || !/^[a-zA-Z0-9]{1,128}$/.test(cid) || --remaining < 0 || depth > 4) {
            throw new Error('Invalid publication CID or directory limits exceeded');
        }
        const url = new URL('/api/v0/ls', process.env.STORAGE_URL || 'http://ipfs:5001');
        url.searchParams.set('arg', cid);
        const response = await fetch(url, {method: 'POST', signal, redirect: 'error'});
        if (!response.ok) {
            throw new Error('Kubo ls failed: ' + response.status);
        }
        const links = (await response.json()).Objects[0].Links;
        for (const {Name: name, Type: type, Hash: hash} of links) {
            if (name === 'index.html' && type === 2) {
                routes[path || '/'] = true;
            }
            if (type !== 1 || (!path && ['feed','media'].includes(name))) {
                continue;
            }
            if (!name || /[%/]/.test(name)) {
                throw new Error('Invalid published directory name');
            }
            await visit(hash, path + '/' + name, depth + 1);
        }
    }
    await visit(storageId, '', 0);
    return routes;
}
