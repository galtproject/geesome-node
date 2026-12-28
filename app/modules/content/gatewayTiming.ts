import debug from 'debug';

export const gatewayTiming = debug('geesome:gateway:timing');
const noop = () => {};

export function startGatewayTimer(phase: 'name' | 'metadata' | 'access' | 'stat' | 'fileMetadata' | 'firstByte') {
    if (!gatewayTiming.enabled) {
        return noop;
    }
    const start = performance.now();
    return () => gatewayTiming('%s %s ms', phase, (performance.now() - start).toFixed(2));
}
