import type {GeesomeApp} from '../application.js';
import debug from 'debug';
import _ from 'lodash';
import pIteration from 'p-iteration';
import {cleanupResource} from '../resourceCleanup.js';
import {stopStorageFence} from '../storageLifecycle.js';

const log = debug('geesome:app');
const {reverse, clone} = _;

export async function stopModules(app: GeesomeApp) {
  await pIteration.forEachSeries(getModuleStopOrder(app.config.modules), async (moduleName: string) => {
    if (moduleName === 'database') {
      await cleanupResource('storage_fence', () => stopStorageFence(app));
      await cleanupResource('memory_profiler', () => app.memoryProfilerHandle?.stop());
    }
    if (app.ms[moduleName] && app.ms[moduleName].stop) {
      log(`Stop ${moduleName} module...`);
      await cleanupResource(`module:${moduleName}`, () => app.ms[moduleName].stop());
    }
  });
  await cleanupResource('memory_profiler', () => app.memoryProfilerHandle?.stop());
}

export async function flushDatabase(app: GeesomeApp) {
  await pIteration.forEachSeries(reverse(clone(app.config.modules)), (moduleName: string) => {
    if (app.ms[moduleName] && app.ms[moduleName].flushDatabase) {
      log(`Flush Database ${moduleName} module...`);
      return app.ms[moduleName].flushDatabase();
    }
  });
}

export async function setupModules(app: GeesomeApp) {
  await pIteration.forEachSeries(app.config.modules, (moduleName: string) => {
    if (app.ms[moduleName] && app.ms[moduleName].setup) {
      log(`Setup ${moduleName} module...`);
      return app.ms[moduleName].setup();
    }
  });
}

export function getModuleStopOrder(moduleNames: string[]): string[] {
  const reversedModuleNames = reverse(clone(moduleNames));
  const ingressModuleNames = ['gateway', 'api'];
  const databaseModuleName = 'database';
  return ingressModuleNames
    .filter(moduleName => reversedModuleNames.includes(moduleName))
    .concat(reversedModuleNames.filter(moduleName => {
      return !ingressModuleNames.includes(moduleName) && moduleName !== databaseModuleName;
    }))
    .concat(reversedModuleNames.filter(moduleName => moduleName === databaseModuleName));
}
