/*
 * Copyright ©️ 2018-2020 Galt•Project Society Construction and Terraforming Company
 * (Founded by [Nikolai Popeka](https://github.com/npopeka)
 *
 * Copyright ©️ 2018-2020 Galt•Core Blockchain Company
 * (Founded by [Nikolai Popeka](https://github.com/npopeka) by
 * [Basic Agreement](ipfs/QmaCiXUmSrP16Gz8Jdzq6AJESY1EAANmmwha15uR3c1bsS)).
 */

import fs from 'node:fs';
import _ from 'lodash';
import {GeesomeApp} from './application.js';
import config from './config.js';
import appEvents from './events.js';
import helpers from './helpers.js';
import {startMemoryProfiler} from './memoryProfiler.js';
import {cleanupAndRethrow} from './resourceCleanup.js';
import {initializeModules, type AppBootstrapOptions} from './runtime/moduleLoader.js';

export type {AppBootstrapOptions} from './runtime/moduleLoader.js';
export {getModuleStopOrder} from './runtime/moduleLifecycle.js';

export default async function createApplication(extendConfig, options: AppBootstrapOptions = {}) {
  const resolved = _.merge({}, config, extendConfig || {});
  const names = resolved.modules.map(name => name === 'localClient' ? 'socNetPublishing' : name);
  resolved.modules = Array.from(new Set(names));

  const app = new GeesomeApp(resolved, await helpers.getSecretKey('app-pass', 'words'));
  const storage = app.config.storageConfig.jsNode;
  storage.pass ||= await helpers.getSecretKey('accounts-pass', 'words');
  storage.salt ||= await helpers.getSecretKey('accounts-salt', 'hash');
  app.events = appEvents(app);

  try {
    await initializeModules(app, options);
    await publishFrontend(app);
    app.memoryProfilerHandle = startMemoryProfiler();
    return app;
  } catch (error) {
    return cleanupAndRethrow(error, 'app_bootstrap', () => app.stop());
  }
}

async function publishFrontend(app: GeesomeApp) {
  const frontendPackagePath = helpers.getCurDir() + '/../node_modules/@geesome/ui';
  const frontendDistPath = frontendPackagePath + '/dist';
  const frontendPath = fs.existsSync(frontendDistPath + '/index.html') ? frontendDistPath : frontendPackagePath;
  if (!app.config.skipFrontendStorage && fs.existsSync(frontendPath)) {
    const directory = await app.ms.storage.saveDirectory(frontendPath);
    app.frontendStorageId = directory.id;
  }
}
