// Run explicitly with node --import tsx --test test/composedLocalDag.test.mjs.
// Two test-profile peers share loopback inside a disposable container.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {setTimeout as pause} from 'node:timers/promises';
import {create} from 'kubo-rpc-client';
import {proveLocalDag} from '../app/modules/staticSiteGenerator/composedProof.ts';

test('offline DAG proof cannot repair a missing child from a connected peer', async () => {
    const docker = (...args) => execFileSync('docker', args, {timeout: 30000, encoding: 'utf8'}).trim();
    const id = docker('run', '-d', '--rm', '-p', '127.0.0.1::5001', '-e', 'IPFS_TELEMETRY=off',
        '--entrypoint', 'sh', 'ipfs/kubo:v0.42.0', '-ec', `
        ipfs init --profile=test
        ipfs config Addresses.API /ip4/0.0.0.0/tcp/5001
        ipfs daemon &
        export IPFS_PATH=/tmp/peer
        ipfs init --profile=test
        ipfs config Addresses.API /ip4/127.0.0.1/tcp/5002
        ipfs config Addresses.Gateway /ip4/127.0.0.1/tcp/8082
        exec ipfs daemon`);
    try {
        const url = 'http://' + docker('port', id, '5001/tcp');
        const node = create({url});
        const app = {ms: {storage: {node}}};
        const peer = (...args) => docker('exec', id, 'ipfs', '--api=/ip4/127.0.0.1/tcp/5002', ...args);
        for (let i = 0; i < 100 && docker('logs', id).split('Daemon is ready').length < 3; i++) {
            await pause(100);
        }
        docker('exec', id, 'ipfs', 'swarm', 'connect', peer('id', '-f=<addrs>').split('\n')[0]);
        peer('files', 'mkdir', '/site');
        docker('exec', id, 'sh', '-ec', 'echo child | IPFS_PATH=/tmp/peer ipfs files write --create /site/index.html');
        const root = peer('files', 'stat', '--hash', '/site');
        docker('exec', id, 'sh', '-ec', 'IPFS_PATH=/tmp/peer ipfs block get "$1" | ipfs block put --cid-codec=dag-pb', 'sh', root);
        docker('exec', id, 'ipfs', 'block', 'stat', '--offline', root);
        await assert.rejects(proveLocalDag(app, root), /composed_dag_unavailable/);
        await assert.rejects(proveLocalDag(app, root), /composed_dag_unavailable/);
        const online = await fetch(url + '/api/v0/dag/stat?progress=false&arg=' + root,
            {method: 'POST', signal: AbortSignal.timeout(10000)});
        assert.equal(online.status, 200);
        assert.ok((await online.json()).UniqueBlocks > 1);
        await proveLocalDag(app, root);
    } finally {
        docker('rm', '-f', id);
    }
});
