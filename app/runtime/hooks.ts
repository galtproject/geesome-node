import debug from 'debug';
import type {GeesomeApp} from '../application.js';
import helpers from '../helpers.js';
import type {HookArguments} from '../interface.js';

const log = debug('geesome:app');

// Handlers run in module order. A rejection propagates to the caller.
export async function callHook<K extends keyof HookArguments>(
  app: GeesomeApp, source: string, name: K, args: HookArguments[K]
) {
  const providers = (app.msSupportHookList[name] ??= []);
  const responses: any[] = [];
  for (const moduleName of app.config.modules) {
    const instance = app.ms[moduleName];
    const handler = instance?.[name];
    if (!handler) {
      continue;
    }
    if (!providers.includes(moduleName)) {
      providers.push(moduleName);
    }
    if (moduleName === source) {
      continue;
    }
    log(`Call hook ${name} on ${moduleName} module...`);
    const result = await handler.apply(instance, args);
    if (result !== undefined) {
      responses.push(result);
    }
  }
  return responses;
}

export async function callHookCheckAllowed<K extends keyof HookArguments>(
  app: GeesomeApp, callFromModule: string, name: K, args: HookArguments[K]
) {
  const responses = await app.callHook(callFromModule, name, args);
  const isAllowed = responses.some(Boolean);
  helpers.logDebug(log, () => ['callHookCheckAllowed', {
    callFromModule, name, responseCount: responses.length, isAllowed
  }]);
  return isAllowed;
}
