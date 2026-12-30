import {retainedRequestModules} from './requests.js';
import {startIntervalWorker} from '../../backgroundWorker.js';
import {countStorageHolds} from './storageHolds.js';
import _ from 'lodash';
import debug from 'debug';
import {Op, literal} from "sequelize";
import commonHelper from "geesome-libs/src/common.js";
import IGeesomeAsyncOperationModule, {IModuleOperationQueueProcessorOptions, IUserAsyncOperation, IUserOperationQueue} from "./interface.js";
import {CorePermissionName, IListParams, IListParamsOptions} from "../database/interface.js";
import {IGeesomeApp} from "../../interface.js";
import helpers from "../../helpers.js";
import {ApiProblemError} from '../api/problem.js';
import {getApiProblem} from '../api/problem.js';
const {isObject, last} = _;
const log = debug('geesome:app:asyncOperation');
const operationQueueListParams: IListParamsOptions = {
	sortBy: 'createdAt',
	allowedSortBy: ['createdAt', 'updatedAt', 'id'],
	maxLimit: 100
};
const finishedOperationRetentionDays = 30;
const finishedOperationCleanupBatchLimit = 1000;

export default async (app: IGeesomeApp) => {
	// app.checkModules([]);
	const module = getModule(app, await (await import('./models.js')).default(app.ms.database.sequelize));
	await module.closeAllAsyncOperation();
	await app.ms.content?.['durableUploads']?.recover();
	await module.cleanupFinishedAsyncOperations();
	app.ms.database.registerStorageIdReferenceSource({name: 'active-storage-jobs', count: cid => countStorageHolds(app, cid)});
	const worker = startIntervalWorker(async () => {
		await app.ms.content?.['durableUploads']?.processQueue();
		await app.ms.content?.['processResaveQueue']?.();
		await app.ms.imageComposition?.asyncRequests?.process();
		await app.ms.socNetPublishing?.asyncRequests?.process();
		await app.ms.content?.['processVideoWatermarkQueue']?.();
		await app.ms.staticSiteGenerator?.['processPendingRenderRecoveries']?.();
		await app.ms.staticSiteGenerator?.['processPendingEditorPublication']?.();
		await app.ms.staticSiteGenerator?.['processSiteReplacementQueue']?.();
	}, {intervalMs: 2000, onError: error => console.error('storage_job_worker_error', error)});
	const stop = module.stop.bind(module);
	module.stop = async () => {
		await worker.stop();
		await stop();
	};
	(await import('./api.js')).default(app, module);
	return module;
}

export function getModule(app: IGeesomeApp, models) {
	const moduleOperationQueuePromises = new Map<string, Promise<{processed: number}>>();
	let stopped = false;
	let finishCallbacks = {

	};

	class AsyncOperationModule implements IGeesomeAsyncOperationModule {
		async stop() {
			stopped = true;
			await Promise.all(moduleOperationQueuePromises.values());
		}

		async asyncOperationWrapper(moduleName, funcName, args, options) {
			await app.checkUserCan(options.userId, CorePermissionName.UserSaveData);

			if (!options.async) {
				return this.executeOperation(moduleName, funcName, args);
			}

			const asyncOperation = await this.addUserAsyncOperation({
				userId: options.userId,
				userApiKeyId: options.userApiKeyId,
				name: 'save-data',
				inProcess: true,
				channel: await commonHelper.random(),
				requestId: options.requestId || null
			});

			// TODO: fix hotfix
			if (isObject(last(args))) {
				(last(args) as any).onProgress = (progress) => {
					log('onProgress', progress);
					this.updateUserAsyncOperation(asyncOperation.id, {
						percent: progress.percent
					});
				}
			}

			let dataSendingPromise = new Promise((resolve, reject) => {
				if (args[0].on) {
					//TODO: close that stream on limit reached error
					args[0].on('end', () => resolve(true));
					args[0].on('error', (e) => reject(e));
					args[0].on('limit', () => reject("limit_reached"));
				} else {
					resolve(true);
				}
			});
			const methodPromise = this.executeOperation(moduleName, funcName, args);

			helpers.logDebug(log, () => ['asyncOperationWrapper executeOperation', {
				asyncOperationId: asyncOperation.id,
				moduleName,
				funcName,
				argsCount: Array.isArray(args) ? args.length : 0
			}]);
			methodPromise
				.then((res: any) => {
					helpers.logDebug(log, () => ['asyncOperationWrapper result', {
						asyncOperationId: asyncOperation.id,
						contentId: res?.id
					}]);
					this.updateUserAsyncOperation(asyncOperation.id, {
						inProcess: false,
						finishedAt: new Date(),
						contentId: res?.contentId || res?.id || null,
						output: JSON.stringify(res || null)
					});
					return app.ms.communicator ? app.ms.communicator.publishEvent(asyncOperation.channel, res) : null;
				})
				.catch((e) => {
					helpers.logDebug(log, () => ['asyncOperationWrapper error', {
						asyncOperationId: asyncOperation.id,
						error: getErrorMessage(e)
					}]);
					const problem = getApiProblem(e, options.requestId);
					return this.updateUserAsyncOperation(asyncOperation.id, {
						inProcess: false,
						finishedAt: new Date(),
						errorType: problem.code,
						errorMessage: problem.detail,
						output: JSON.stringify({problem})
					});
				});

			try {
				await dataSendingPromise;
			} catch(e) {
				await this.updateUserAsyncOperation(asyncOperation.id, {
					inProcess: false,
					errorType: 'unknown',
					errorMessage: e && e.message ? e.message : e
				});
			}

			return {asyncOperationId: asyncOperation.id, channel: asyncOperation.channel};
		}

		async executeOperation(moduleName, funcName, args) {
			return app.ms[moduleName][funcName].apply(app.ms[moduleName], args);
		}

		async getAsyncOperation(userId, operationId) {
			const asyncOperation = await this.getUserAsyncOperation(operationId);
			if (!asyncOperation) {
				return null;
			}
			if (asyncOperation.userId != userId) {
				throw new Error("not_permitted");
			}
			return asyncOperation;
		}

		async getAsyncOperations(userId, ids) {
			if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100
				|| ids.some(id => !Number.isSafeInteger(id) || id <= 0)) {
				throw new ApiProblemError(400, 'invalid_operation_ids', 'Expected 1–100 positive integer operation IDs');
			}
			return models.UserAsyncOperation.findAll({
				where: {userId, id: {[Op.in]: [...new Set(ids)]}},
				order: [['id', 'ASC']],
				limit: 100
			});
		}

		async findAsyncOperations(userId, name, channelLike, inProcess) {
			return this.getUserAsyncOperationList(userId, name, channelLike, inProcess);
		}

		async addAsyncOperation(userId, asyncOperationData) {
			return this.addUserAsyncOperation({
				...asyncOperationData,
				userId,
				inProcess: true,
			});
		}

		async updateAsyncOperation(userId, asyncOperationId, percent) {
			await this.getAsyncOperation(userId, asyncOperationId);
			return this.updateUserAsyncOperation(asyncOperationId, { percent });
		}

		async cancelAsyncOperation(userId, asyncOperationId) {
			await this.getAsyncOperation(userId, asyncOperationId);
			return this.updateUserAsyncOperation(asyncOperationId, { cancel: true });
		}

		async finishAsyncOperation(userId, asyncOperationId, contentId = null, output = null) {
			await this.getAsyncOperation(userId, asyncOperationId);
			return this.updateUserAsyncOperation(asyncOperationId, {
				output,
				contentId,
				percent: 100,
				inProcess: false,
				finishedAt: new Date()
			});
		}

		async errorAsyncOperation(userId, asyncOperationId, errorMessage) {
			await this.getAsyncOperation(userId, asyncOperationId);
			return this.updateUserAsyncOperation(asyncOperationId, { inProcess: false, errorMessage });
		}

		async handleOperationCancel(userId, asyncOperationId) {
			const asyncOperation = await this.getAsyncOperation(userId, asyncOperationId);
			if (asyncOperation.cancel) {
				await this.errorAsyncOperation(userId, asyncOperation.id, "canceled");
				throw new Error("import_canceled");
			}
		}

		async closeImportAsyncOperation(userId, asyncOperation, error) {
			if (finishCallbacks[asyncOperation.id]) {
				finishCallbacks[asyncOperation.id](await this.getAsyncOperation(userId, asyncOperation.id));
			}
			if (error) {
				return this.errorAsyncOperation(userId, asyncOperation.id, error.message);
			} else {
				return this.finishAsyncOperation(userId, asyncOperation.id);
			}
		}

		async waitForImportAsyncOperation(asyncOperation) {
			const finishedOperation = await new Promise((resolve) => {
				finishCallbacks[asyncOperation.id] = resolve;
			});
			delete finishCallbacks[asyncOperation.id];
			return finishedOperation;
		}

		addUserOperationQueue(userId, module, userApiKeyId, input, options: any = {}) {
			const {inputJson, inputHash} = getOperationQueueInputData(input);
			return models.UserOperationQueue.create({
				userId,
				module,
				inputJson,
				userApiKeyId,
				inputHash,
				isWaiting: true,
			}, {transaction: options.transaction});
		}

		async addUniqueUserOperationQueue(userId, module, userApiKeyId, input, options: any = {}) {
			const {inputJson, inputHash} = getOperationQueueInputData(input);
			const existingQueue = await models.UserOperationQueue.findOne({
				transaction: options.transaction,
				where: {module, inputHash, isWaiting: true},
				order: [['createdAt', 'ASC'], ['id', 'ASC']],
				include: [ {association: 'asyncOperation'} ]
			});

			if (existingQueue) {
				return existingQueue;
			}

			return models.UserOperationQueue.create({
				userId,
				module,
				inputJson,
				userApiKeyId,
				inputHash,
				isWaiting: true,
			}, {transaction: options.transaction});
		}

		getWaitingOperationByModule(module) {
			return this.getWaitingOperationQueueByModule(module);
		}

		processModuleOperationQueue(moduleName: string, options: IModuleOperationQueueProcessorOptions) {
			if (stopped || moduleOperationQueuePromises.has(moduleName)) {
				return Promise.resolve({processed: 0});
			}

			const processPromise = this.runModuleOperationQueue(moduleName, options);
			moduleOperationQueuePromises.set(moduleName, processPromise);
			return processPromise.finally(() => {
				moduleOperationQueuePromises.delete(moduleName);
			});
		}

		async runModuleOperationQueue(moduleName: string, options: IModuleOperationQueueProcessorOptions) {
			let processed = 0;
			const limit = helpers.parsePositiveInteger(options.limit, Number.MAX_SAFE_INTEGER);

			while (processed < limit) {
				const waitingQueue = await this.getNextProcessableOperationQueue(moduleName, options.resumeInterrupted, options.isPendingOperation);
				if (!waitingQueue) {
					return {processed};
				}

				await this.processModuleOperationQueueItem(waitingQueue, options);
				processed += 1;
			}
			return {processed};
		}

		async getNextProcessableOperationQueue(moduleName: string, resumeInterrupted = false, isPendingOperation?: (queue) => boolean) {
			while (true) {
				const waitingQueue = await this.getWaitingOperationQueueByModule(moduleName);
				if (!waitingQueue) {
					return null;
				}
				if (!waitingQueue.asyncOperation) {
					return waitingQueue;
				}
				if (waitingQueue.asyncOperation.inProcess && !isPendingOperation?.(waitingQueue)) {
					return null;
				}

				if (resumeInterrupted && !waitingQueue.asyncOperation.finishedAt) {
					return waitingQueue;
				}
				await this.closeUserOperationQueue(waitingQueue.id);
			}
		}

		async processModuleOperationQueueItem(waitingQueue: IUserOperationQueue, options: IModuleOperationQueueProcessorOptions) {
			let payload;
			try {
				payload = options.getPayload ? await options.getPayload(waitingQueue) : null;
			} catch (e) {
				await this.closeUserOperationQueue(waitingQueue.id);
				return null;
			}

			await this.updateUserOperationQueue(waitingQueue.id, {startedAt: new Date()});
			let asyncOperation = options.resumeInterrupted ? waitingQueue.asyncOperation : null;
			if (!asyncOperation) {
				const asyncOperationData = await options.getAsyncOperationData(waitingQueue, payload);
				asyncOperation = await this.addAsyncOperation(waitingQueue.userId, {
					userApiKeyId: waitingQueue.userApiKeyId, module: waitingQueue.module, ...asyncOperationData});
				await this.setAsyncOperationToUserOperationQueue(waitingQueue.id, asyncOperation.id);
			} else {
				await this.updateUserAsyncOperation(asyncOperation.id, {inProcess: true, errorType: null, errorMessage: null});
			}

			try {
				if (options.resumeInterrupted) {
					await this.handleOperationCancel(waitingQueue.userId, asyncOperation.id);
				}
				const result = await options.run(waitingQueue, asyncOperation, payload);
				if (!options.resumeInterrupted) {
					await this.closeUserOperationQueueByAsyncOperationId(asyncOperation.id);
				}
				await this.finishAsyncOperation(waitingQueue.userId, asyncOperation.id, options.resumeInterrupted ? result?.content?.id : null, getOperationQueueOutput(result));
				if (options.resumeInterrupted) {
					await this.closeUserOperationQueueByAsyncOperationId(asyncOperation.id);
				}
				return result;
			} catch (e) {
				if (options.shouldRetry?.(e, waitingQueue, asyncOperation)) {
					await this.updateUserAsyncOperation(asyncOperation.id, {inProcess: false, errorType: 'pending', errorMessage: null});
					return null;
				}
				await options.onError?.(e, waitingQueue, asyncOperation);
				await this.closeUserOperationQueueByAsyncOperationId(asyncOperation.id);
				await this.errorAsyncOperation(waitingQueue.userId, asyncOperation.id, getErrorMessage(e));
				return null;
			}
		}

		async getUserOperationQueue(userId, userOperationQueueId) {
			const userOperationQueue = await models.UserOperationQueue.findOne({where: {id: userOperationQueueId}, include: [ {association: 'asyncOperation'} ]}) as IUserOperationQueue;
			if (!userOperationQueue) {
				throw new Error("operation_queue_not_found");
			}
			if (userOperationQueue.userId != userId) {
				throw new Error("not_permitted");
			}
			if (userOperationQueue.module === 'static-site-generator' && app.ms.staticSiteGenerator?.['renderRecoveryPolicy']) {
				const policy = await app.ms.staticSiteGenerator['renderRecoveryPolicy'](userOperationQueue);
				userOperationQueue.renderRecoveryPolicy = policy;
				userOperationQueue['setDataValue']('renderRecoveryPolicy', policy);
			}
			return userOperationQueue;
		}

		setAsyncOperationToUserOperationQueue(userOperationQueueId, asyncOperationId) {
			return this.updateUserOperationQueue(userOperationQueueId, { asyncOperationId });
		}

		closeUserOperationQueue(id: number) {
			return models.UserOperationQueue.update({ isWaiting: false }, {where: {id}});
		}

		closeUserOperationQueueByAsyncOperationId(userAsyncOperationId: number) {
			return models.UserOperationQueue.update({ isWaiting: false }, {where: {asyncOperationId: userAsyncOperationId}});
		}

		async addUserAsyncOperation(asyncOperationData) {
			return models.UserAsyncOperation.create(asyncOperationData);
		}

		async updateUserAsyncOperation(id, updateData) {
			return models.UserAsyncOperation.update(updateData, {where: {id}});
		}

		async closeAllAsyncOperation() {
			return models.UserAsyncOperation.update({inProcess: false, errorType: 'node-restart'}, {where: {inProcess: true, [Op.or]: [{module: {[Op.notIn]: ['durable-upload', 'prepared-image-upload']}}, {module: null}]}});
		}

		async cleanupFinishedAsyncOperations(options: any = {}) {
			const cutoff = options.cutoff ?? getFinishedOperationCleanupCutoff(options.retentionDays);
			const limit = options.limit ?? finishedOperationCleanupBatchLimit;
			let deletedOperations = 0;
			let deletedQueues = 0;
			const oldOperations = await models.UserAsyncOperation.findAll({
				attributes: ['id'],
				where: {
					inProcess: false,
					module: {[Op.or]: [{[Op.notIn]: ['site-replacement', ...retainedRequestModules]}, {[Op.is]: null}]},
					[Op.and]: literal(`NOT EXISTS (SELECT 1 FROM "userOperationQueues" AS waiting
						WHERE waiting."asyncOperationId" = "userAsyncOperation"."id" AND (waiting."isWaiting" = true OR
                            (waiting.module IN ('durable-upload', 'prepared-image-upload') AND
                                (waiting."inputJson"::jsonb->>'reservedBytes')::bigint > 0)))`),
					updatedAt: {[Op.lt]: cutoff}
				},
				order: [['updatedAt', 'ASC'], ['id', 'ASC']],
				limit
			});
			const operationIds = oldOperations.map(operation => operation.id);

			if (operationIds.length) {
				deletedQueues += await models.UserOperationQueue.destroy({where: {asyncOperationId: {[Op.in]: operationIds}}});
				deletedOperations += await models.UserAsyncOperation.destroy({where: {id: {[Op.in]: operationIds}}});
			}

			const oldOrphanQueues = await models.UserOperationQueue.findAll({
				attributes: ['id'],
				where: {
					isWaiting: false,
					module: {[Op.or]: [{[Op.notIn]: retainedRequestModules}, {[Op.is]: null}]},
					asyncOperationId: null,
					updatedAt: {[Op.lt]: cutoff}
				},
				order: [['updatedAt', 'ASC'], ['id', 'ASC']],
				limit
			});
			const orphanQueueIds = oldOrphanQueues.map(operationQueue => operationQueue.id);

			if (orphanQueueIds.length) {
				deletedQueues += await models.UserOperationQueue.destroy({where: {id: {[Op.in]: orphanQueueIds}}});
			}

			return {deletedOperations, deletedQueues, cutoff};
		}

		async flushDatabase() {
			await models.UserOperationQueue.destroy({where: {}});
			await models.UserAsyncOperation.destroy({where: {}});
		}

		async getUserAsyncOperation(id) {
			return models.UserAsyncOperation.findOne({where: {id}}) as IUserAsyncOperation;
		}

		async getUserAsyncOperationList(userId, name = null, channelLike = null, inProcess = true) {
			const where = {userId};
			if (inProcess !== null && inProcess !== undefined) {
				where['inProcess'] = inProcess;
			}
			if (name) {
				where['name'] = name;
			}
			if (channelLike) {
				where['channel'] = {[Op.like]: channelLike};
			}
			return models.UserAsyncOperation.findAll({where, order: [['createdAt', 'DESC']], limit: 10});
		}

		async updateUserOperationQueue(id, updateData) {
			return models.UserOperationQueue.update(updateData, {where: {id}});
		}

		async getWaitingOperationQueueByModule(module) {
			return models.UserOperationQueue.findOne({where: {module, isWaiting: true}, order: [['createdAt', 'ASC']], include: [ {association: 'asyncOperation'} ]}) as IUserOperationQueue;
		}

		async getWaitingOperationQueueListByModule(userId, module, listParams: IListParams) {
			listParams = helpers.prepareListParams(listParams, operationQueueListParams);
			app.ms.database.setDefaultListParamsValues(listParams, operationQueueListParams);

			const {limit, offset, sortBy, sortDir} = listParams;
			const where = {userId, module, isWaiting: true};
			return {
				list: await models.UserOperationQueue.findAll({where, order: [[sortBy, sortDir.toUpperCase()]], limit, offset, include: [ {association: 'asyncOperation'} ]}),
				total: await models.UserOperationQueue.count({where})
			};
		}

	}

	return new AsyncOperationModule();
}

function getFinishedOperationCleanupCutoff(retentionDays = finishedOperationRetentionDays) {
	return new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
}

function getOperationQueueInputData(input) {
	const inputJson = JSON.stringify(input);
	return {
		inputJson,
		inputHash: commonHelper.hash(inputJson)
	};
}

function getOperationQueueOutput(result) {
	if (result === null || result === undefined) {
		return null;
	}
	if (typeof result === 'string') {
		return result;
	}
	return JSON.stringify(result);
}

function getErrorMessage(error) {
	return error?.message || String(error);
}
