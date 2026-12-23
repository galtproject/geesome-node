import debug from 'debug';
import type {IGeesomeApp} from '../interface.js';
import {fenceStorageMethods} from '../storageLifecycle.js';

const log = debug('geesome:app');
const storageProducers: Record<string, string[]> = {
  database: ['addContent', 'updateContent', 'restoreContent'],
  content: ['saveData', 'saveDataByUrl', 'createContentByObject', 'createContentByRemoteStorageId', 'regenerateUserContentPreviews'],
  group: ['createPost', 'updatePost', 'createGroup', 'updateGroup'],
  staticId: ['bindToStaticId'],
  staticSiteGenerator: ['generateContentListSite', 'generateGroupSite'],
  archive: ['processQueue'],
  asyncOperation: ['processModuleOperationQueueItem'],
  pin: ['processQueue'],
  storage: ['saveFile', 'saveFileByData', 'saveFileByPath', 'saveDirectory', 'saveObject', 'addPin', 'copyFileFromId'],
};

export type AppBootstrapOptions = {
  loadModule?: (moduleName: string, app: IGeesomeApp) => Promise<any>;
};

export async function initializeModules(app: IGeesomeApp, options: AppBootstrapOptions) {
  for (const name of app.config.modules) {
    log(`Start ${name} module...`);
    try {
      const instance = await loadConfiguredModule(name, app, options);
      app.ms[name] = instance;
      if (name === 'socNetPublishing') {
        Object.defineProperty(app.ms, 'localClient', {value: instance, enumerable: false});
      }
      fenceStorageMethods(app, instance, storageProducers[name] || []);
    } catch (error) {
      throw annotateModuleInitializationError(error, name);
    }
  }
}

async function loadConfiguredModule(moduleName: string, app: IGeesomeApp, options: AppBootstrapOptions) {
  if (options.loadModule) {
    return options.loadModule(moduleName, app);
  }
  return (await import(`../modules/${moduleName}/index.js`)).default(app);
}

function annotateModuleInitializationError(error, moduleName: string) {
  if (!error || (typeof error !== 'object' && typeof error !== 'function')) {
    return error;
  }
  try {
    if (!error.bootstrapStage) {
      error.bootstrapStage = 'module_initialization';
    }
    if (!error.bootstrapModuleName) {
      error.bootstrapModuleName = moduleName;
    }
  } catch (_annotationError) {
    return error;
  }
  return error;
}
