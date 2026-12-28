import {ownerRoute} from '../app/modules/staticSiteGenerator/ownerSite.js';
import ipfsHelper from 'geesome-libs/src/ipfsHelper.js';

type Link = {Name: string, Hash: string, Size: number, Type: number};

// Kubo's JS ls wrapper flattens UnixFS symlinks into files. Preserve the RPC
// types (1 directory, 2 regular file, 4 symlink) and bound the listing itself.
async function links(cid: string, signal: AbortSignal): Promise<Link[]> {
    if (!/^[a-zA-Z0-9]+$/.test(cid) || ipfsHelper.ipfsHashToCid(cid).code !== 0x70) {
        throw Error('Expected directory CID');
    }
    const url = new URL('/api/v0/ls', process.env.STORAGE_URL);
    url.searchParams.set('arg', cid);
    const response = await fetch(url, {method: 'POST', signal, redirect: 'error'});
    if (!response.ok || !response.body) {
        throw Error('Directory listing failed');
    }
    const chunks = [];
    let remaining = 1024 * 1024;
    const reader = response.body.getReader();
    while (true) {
        const {done, value: chunk} = await reader.read();
        if (done) {
            break;
        }
        remaining -= chunk.length;
        if (remaining < 0) {
            await reader.cancel();
            throw Error('Directory listing too large');
        }
        chunks.push(chunk);
    }
    const entries = JSON.parse(Buffer.concat(chunks).toString()).Objects[0].Links;
    if (!Array.isArray(entries) || !entries.length || new Set(entries.map(link => link.Name)).size !== entries.length) {
        throw Error('Invalid directory');
    }
    return entries;
}

export async function verifyOwnerSite(cid: string, source: string) {
    const signal = AbortSignal.timeout(60000);
    const published = await links(cid, signal);
    const original = await links(source, signal);
    const byName = new Map(published.map(link => [link.Name, link]));
    if (byName.get('feed')?.Type !== 1 || byName.get('index.html')?.Type !== 2
        || byName.get('index.html').Size > 1024 * 1024
        || published.length !== original.length + 1
        || original.some(link => link.Name === 'feed' || byName.get(link.Name)?.Hash !== link.Hash)) {
        throw Error('Expected unchanged owner directory plus generated feed');
    }
    let remaining = 4096;
    let bytes = 128 * 1024 * 1024;
    async function walk(entries: Link[], parent: string) {
        for (const {Name, Hash, Size, Type} of entries) {
            const path = parent + '/' + Name;
            const route = ownerRoute(path);
            if (--remaining < 0 || !Name || Name.includes('/') || !route || route.path !== path) {
                throw Error('Invalid owner site path or too many entries');
            }
            if (route.directory && Type === 1) {
                await walk(await links(Hash, signal), path);
            } else if (route.directory || Type !== 2 || !Number.isSafeInteger(Size) || Size < 0
                || Size > 8 * 1024 * 1024 || (bytes -= Size) < 0) {
                throw Error('Invalid owner file type or size');
            }
        }
    }
    await walk(original, '');
}
