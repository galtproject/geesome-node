import {requestHash as durableRequestHash} from '../asyncOperation/requests.js';
import {normalizeSourceImageSet, validateSourceImageSet} from './sourceImageSet.js';
import {normalizeContentType} from './contentPolicy.js';
import {createHash} from 'node:crypto';
import {Op, literal} from 'sequelize';
import {GroupType, PostStatus} from '../group/interface.js';
import {IGeesomeApp} from '../../interface.js';
import {getPublicApiContext} from '../api/publicUrls.js';
import {publicationIntentDigest} from './producer.js';
import {isOwnedQueueGroup} from './sources.js';
import {createImagePreparation, socialImagePolicy, imageLimit, validatePreparedPublication, preparedMediaDigest} from './imagePreparation.js';

const marker = 'local-publications-v1';
export function outboxName(userId) {
	return `local-publications-${userId}`;
}
export function isManagedOutbox(group, userId) {
	if (!group || group.name !== outboxName(userId) || Number(group.creatorId) !== Number(userId) || group.isPublic !== false || group.isOpen !== false || group.isEncrypted || group.isRemote || group.isDeleted || group.type !== GroupType.Channel) {
		return false;
	}
	try {
		return JSON.parse(group.propertiesJson || '{}').localPublishingOutbox === marker;
	} catch {
		return false;
	}
}

export function getOutboxMethods(app: IGeesomeApp, Job: any, helpers) {
	const {normalizeRequest, snapshot, plain, problem, boundedInteger, groupIds, jobViews, resolveDestination, PublicationDestination} = helpers;
	const sequelize = Job.sequelize;
	const prepareImages = createImagePreparation(app);
	const groupInitializations = new Map<number, Promise<any>>();
	const getGroup = userId => app.ms.group.getGroupByParams({name: outboxName(userId), isCollateral: false});
	const groupView = group => ({id: group.id, name: group.name, title: group.title});
	async function ensureGroup(userId) {
		if (groupInitializations.has(userId)) {
			return groupInitializations.get(userId);
		}
		const pending = (async () => {
			let group = await getGroup(userId);
			if (!group) {
				try {
					group = await app.ms.group.createGroup(userId, {
						name: outboxName(userId), title: 'Local publications', type: GroupType.Channel,
						isPublic: false, isOpen: false, isEncrypted: false, isRemote: false, isCollateral: false,
						propertiesJson: JSON.stringify({localPublishingOutbox: marker})
					}, {reuseOwnedStaticAccount: true});
				} catch (error) {
					if (error.name !== 'SequelizeUniqueConstraintError' && error.message !== 'name_already_exists') {
						throw error;
					}
					group = await getGroup(userId);
					if (!group) {
						throw problem(409, 'local_publication_outbox_initializing');
					}
				}
			}
			if (!isManagedOutbox(group, userId)) {
				throw problem(409, 'local_publication_outbox_conflict');
			}
			// Recover a native createGroup interrupted after its owned row was saved.
			if (!await app.ms.group.isAdminInGroup(userId, group.id)) {
				await app.ms.staticId.setStaticAccountGroupId(userId, group.name, group.id);
				await (app.ms.group as any).addAdminToGroupPure(userId, group.id);
			}
			return group;
		})();
		groupInitializations.set(userId, pending);
		try {
			return await pending;
		} finally {
			groupInitializations.delete(userId);
		}
	}
	async function replay(userId, request, hash) {
		const jobs = await Job.findAll({where: {userId, composeKey: request.requestKey}, order: [['composeIndex', 'ASC']]});
		if (!jobs.length) {
			return null;
		}
		if (jobs.some(job => job.intentVersion !== 6)) {
			throw problem(409, 'publication_upgrade_required');
		}
		if (jobs.length !== request.destinations.length || jobs.some(job => job.composeHash !== hash)) {
			throw problem(409, 'local_publication_request_conflict');
		}
		const post = await app.ms.group.getPostPure(jobs[0].postId);
		if (!post?.group || Number(post.group.creatorId) !== Number(userId)) {
			throw problem(409, 'local_publication_source_missing');
		}
		return {group: groupView(post.group), postId: post.id, jobs: await jobViews(jobs)};
	}
	async function images(userId, ids) {
		const records = [];
		for (const storageId of ids) {
			const asset = await sequelize.models.asset.findOne({where: {userId, storageId}});
			const content = asset ? await app.ms.database.getContent(asset.contentId) : await app.ms.database.getContentByStorageAndUserId(storageId, userId);
			if (!content || Number(content.userId) !== Number(userId) || content.storageId !== storageId || !String(content.mimeType).startsWith('image/') || (content as any).isEncrypted || content.isDeleted || content.isRemote) {
				throw problem(403, 'local_publication_image_forbidden');
			}
			records.push(content);
		}
		return records;
	}
	function normalize(input) {
		if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['contentType', 'requestKey', 'text', 'imageStorageIds', 'destinations', 'scheduledAt', 'postId', 'producer', 'groupId', 'mediaPolicy', 'sourceImageSet'].includes(key))) {
			throw problem(400, 'local_publication_input_invalid');
		}
		if (input.mediaPolicy !== undefined && input.mediaPolicy !== socialImagePolicy) {
			throw problem(400, 'local_publication_media_policy_invalid');
		}
		if (typeof input.text !== 'string' || input.text.length > 40000 || /\u0000/.test(input.text) || !Array.isArray(input.imageStorageIds) || input.imageStorageIds.length > 20 || input.imageStorageIds.some(id => typeof id !== 'string' || !/^[A-Za-z0-9]+$/.test(id)) || new Set(input.imageStorageIds).size !== input.imageStorageIds.length) {
			throw problem(400, 'local_publication_payload_invalid');
		}
		if (!input.text.trim() && !input.imageStorageIds.length) {
			throw problem(400, 'local_publication_payload_invalid');
		}
		if (!Array.isArray(input.destinations) || !input.destinations.length || input.destinations.length > 20) {
			throw problem(400, 'local_publication_destinations_required');
		}
		let producer;
		if (input.producer !== undefined) {
			if (!input.producer || typeof input.producer !== 'object' || Array.isArray(input.producer) || Object.keys(input.producer).some(key => !['type', 'postId', ...(input.destinations.some(item => item?.destinationId !== undefined) ? ['digest'] : [])].includes(key)) || input.producer.type !== 'microwave-girls' || input.destinations.length !== 1) {
				throw problem(400, 'local_publication_producer_invalid');
			}
			producer = {type: 'microwave-girls', postId: boundedInteger(input.producer.postId, 1, Number.MAX_SAFE_INTEGER), ...(input.producer.digest === undefined ? {} : {digest: input.producer.digest})};
		}
		const destinations = input.destinations.map(destination => {
			if (destination?.destinationId !== undefined) {
				if (Object.keys(destination).some(key => !['destinationId', 'network', 'target'].includes(key))) {
					throw problem(400, 'local_publication_input_invalid');
				}
				const normalized = normalizeRequest({contentType: input.contentType, requestKey: input.requestKey, postId: 1, network: destination.network, target: destination.target,
					scheduledAt: input.scheduledAt ?? '2000-01-01T00:00:00Z'}, true);
				return {destinationId: boundedInteger(destination.destinationId, 1, Number.MAX_SAFE_INTEGER), network: normalized.network, target: normalized.target};
			}
			if (!destination || Object.keys(destination).some(key => !['network', 'localAccountId', 'target'].includes(key))) {
				throw problem(400, 'local_publication_input_invalid');
			}
			const normalized = normalizeRequest({contentType: input.contentType, requestKey: input.requestKey, postId: 1, ...destination, scheduledAt: input.scheduledAt === undefined ? '2000-01-01T00:00:00Z' : input.scheduledAt}, input.groupId !== undefined);
			return {network: normalized.network, localAccountId: normalized.localAccountId, target: normalized.target};
		});
		const sourceImageSet = input.sourceImageSet === undefined ? undefined : normalizeSourceImageSet(input.sourceImageSet);
		if (sourceImageSet && destinations.some(destination => destination.network !== 'geesome')) {
			throw problem(400, 'publication_image_set_destination_invalid');
		}
		if (destinations.some(destination => ['geesome', 'deviantart'].includes(destination.network) && destination.destinationId === undefined)) {
			throw problem(400, 'local_publication_destination_required');
		}
		if (destinations.some(destination => destination.network === 'deviantart')) {
			if (input.imageStorageIds.length !== 1) {
				throw problem(400, 'local_publication_image_count_invalid');
			}
			if (input.text.length > 50000) {
				throw problem(400, 'local_publication_text_too_long');
			}
		}
		if (destinations.some(destination => destination.network === 'patreon' && (!input.imageStorageIds.length ||
			!input.text.startsWith(destination.target.teaserText) || input.text.length <= destination.target.teaserText.length))) {
			throw problem(400, 'local_publication_target_invalid');
		}
		if (destinations.some(item => item.destinationId !== undefined) && !destinations.every(item => item.destinationId !== undefined)) {
			throw problem(400, 'local_publication_input_invalid');
		}
		if (new Set(destinations.map(destination => destination.destinationId || `${destination.network}:${destination.localAccountId}`)).size !== destinations.length) {
			throw problem(400, 'local_publication_destination_duplicate');
		}
		const normalized = normalizeRequest({contentType: input.contentType, requestKey: input.requestKey, postId: input.postId ?? 1, ...Object.fromEntries(Object.entries(destinations[0]).filter(([key]) => key !== 'destinationId')), scheduledAt: input.scheduledAt === undefined ? '2000-01-01T00:00:00Z' : input.scheduledAt}, input.groupId !== undefined || destinations[0].destinationId !== undefined);
		return {contentType: normalizeContentType(input.contentType), requestKey: normalized.requestKey, text: input.text, imageStorageIds: input.imageStorageIds, destinations,
			...(sourceImageSet ? {sourceImageSet} : {}), scheduledAt: input.scheduledAt === undefined ? null : normalized.scheduledAt, postId: input.postId === undefined ? null : normalized.postId, ...(producer ? {producer} : {}), ...(input.groupId === undefined ? {} : {groupId: boundedInteger(input.groupId, 1, Number.MAX_SAFE_INTEGER)}), ...(input.mediaPolicy === undefined ? {} : {mediaPolicy: input.mediaPolicy})};
	}
	return {
		async recoverManual(userId, jobId, input, clientId) {
			const {claimToken, confirmedUnsent, ...edit} = input || {};
			if (confirmedUnsent !== true || typeof claimToken !== 'string' || !claimToken || !clientId) {
				throw problem(400, 'local_publication_input_invalid');
			}
			return this.editJob(userId, jobId, {...edit, prepareManual: true}, {claimToken, clientId});
		},
		async editJob(userId, jobId, input, recovery = undefined) {
			if (!input || (input.prepareManual !== undefined && input.prepareManual !== true) ||
				Object.keys(input).some(key => !['expected', 'text', 'imageStorageIds', 'tags', 'prepareManual'].includes(key)) ||
				!input.expected || Object.keys(input.expected).some(key => !['payload', 'target'].includes(key)) || !input.expected.payload || !input.expected.target ||
				!Array.isArray(input.tags) || input.tags.length > 100 || input.tags.some(tag => typeof tag !== 'string' || !tag.trim() || tag.length > 100 || /[\x00-\x1f]/.test(tag))) {
				throw problem(400, 'local_publication_input_invalid');
			}
			const where = {id: boundedInteger(jobId, 1, Number.MAX_SAFE_INTEGER), userId};
			const original = await Job.findOne({where});
			if (!original) {
				throw problem(404, 'local_publication_not_found');
			}
			const identity = job => durableRequestHash({payload: job.payload, target: job.target});
			const expected = durableRequestHash(input.expected);
			const preparing = input.prepareManual === true;
			const editableStatus = recovery ? 'processing' : !preparing && original.status === 'manual_ready' ? 'manual_ready' : 'queued';
			function assertEditable(job) {
				if (!job || job.status !== editableStatus || job.intentVersion !== 6 || identity(job) !== expected) {
					throw problem(409, 'local_publication_edit_conflict');
				}
				if (recovery && (job.claimToken !== recovery.claimToken || (job.destinationId && job.clientId !== recovery.clientId)
					|| !job.processingAt || !(job.processingAt.getTime() <= Date.now() - 15 * 60000)
					|| job.remoteId || job.remoteUrl || job.confirmedAt || job.error)) {
					throw problem(409, 'local_publication_recovery_conflict');
				}
			}
			assertEditable(original);
			const post = await app.ms.group.getPost(userId, original.postId);
			if (!post || Number(post.userId) !== Number(userId) || post.isDeleted || post.isEncrypted || post.isRemote || !isOwnedQueueGroup(post.group, userId)) {
				throw problem(403, 'local_publication_source_forbidden');
			}
			const target = {...original.target};
			if (original.network === 'deviantart') {
				target.tags = input.tags;
			} else if (original.network === 'rule34xxx') {
				target.tags = input.tags.join(' ');
			} else if (input.tags.length) {
				throw problem(400, 'local_publication_tags_unsupported');
			}
			if (original.network === 'reddit' && target.kind !== 'link' && Array.isArray(input.imageStorageIds)) {
				target.kind = input.imageStorageIds.length ? 'image' : 'self';
				target.title = input.text?.trim().replace(/\s+/g, ' ');
			}
			const destination = {network: original.network, target, ...(original.destinationId ? {destinationId: original.destinationId} : {localAccountId: original.localAccountId})};
			const request = normalize({contentType: original.contentType, requestKey: 'edit-validation', groupId: post.groupId,
				text: input.text, imageStorageIds: input.imageStorageIds, destinations: [destination], mediaPolicy: socialImagePolicy});
			validatePreparedPublication(request);
			const sameImages = JSON.stringify(input.imageStorageIds) === JSON.stringify((original.payload.attachments || []).map(item => item.storageId));
			let payload = {...original.payload, text: input.text};
			if (preparing && (original.network !== 'twitter' || (original.executionMode && original.executionMode !== 'client')
				|| !sameImages || !input.imageStorageIds.length || !input.text.trim())) {
				throw problem(400, 'local_publication_input_invalid');
			}
			if (!sameImages) {
				const contents = await images(userId, input.imageStorageIds);
				const prepared = await prepareImages(userId, contents, [destination]);
				const sourceAttachments = contents.map(content => imageAttachment(app, content));
				const attachments = prepared.get(imageLimit(original.network)).map(content => imageAttachment(app, content));
				payload = {text: input.text, attachments, mediaPreparation: {policy: socialImagePolicy, sourceAttachments,
					digest: preparedMediaDigest(original.network, sourceAttachments, attachments)}};
			}
			return sequelize.transaction(async transaction => {
				const job = await Job.findOne({where, transaction, lock: transaction.LOCK.UPDATE});
				assertEditable(job);
				await job.update({payload, target: request.destinations[0].target, ...(preparing ? {status: 'manual_ready'} : {}),
					...(recovery ? {claimToken: null, processingAt: null} : {})}, {transaction});
				return (await jobViews([job]))[0];
			});
		},
		validateComposeRequest(input) { return normalize(input); },
		async prepareAsyncCompose(userId, input) {
			const request=normalize(input);
			return request.destinations[0].destinationId === undefined ? request.destinations.map(item=>({...item,contentType:request.contentType})) : Promise.all(request.destinations.map(item=>resolveDestination(userId,{...item,contentType:request.contentType})));
		},
		async compose(userId, input, expectedDestinations = undefined) {
			const request = normalize(input);
			const hash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
			const previous = await replay(userId, request, hash);
			if (previous) {
				return previous;
			}
			if (request.mediaPolicy) {
				validatePreparedPublication(request);
			}
			const resolved = request.destinations[0].destinationId === undefined ? request.destinations.map(item => ({...item, contentType: request.contentType})) : await Promise.all(request.destinations.map(item => resolveDestination(userId, {...item, contentType: request.contentType})));
			if (expectedDestinations && durableRequestHash(resolved)!==durableRequestHash(expectedDestinations)) {
				throw problem(409,'local_publication_destination_changed');
			}
			if (resolved.some(item => item.sourceGroupId != null && Number(item.sourceGroupId) !== Number(request.groupId))) {
				throw problem(403, 'local_publication_source_forbidden');
			}
			if (request.sourceImageSet) {
				await validateSourceImageSet(app, userId, request.sourceImageSet);
			}
			const imageContents = await images(userId, request.imageStorageIds);
			if (request.producer && resolved[0].destinationId !== undefined) {
				const destination = resolved[0];
				const digest = publicationIntentDigest(destination, {text: request.text, attachments: imageContents, ...(request.sourceImageSet ? {sourceImageSet: request.sourceImageSet} : {})});
				if (request.producer.digest !== digest) {
					throw problem(409, 'local_publication_destination_changed');
				}
			}
			const group = request.groupId ? await app.ms.group.getGroup(request.groupId) : await ensureGroup(userId);
			if (!isOwnedQueueGroup(group, userId) || resolved.some(item => item.sourceGroupId != null && Number(item.sourceGroupId) !== Number(group.id))) {
				throw problem(403, 'local_publication_source_forbidden');
			}
			let existingPost;
			let originalPayload = {text: request.text, attachments: imageContents.map(content => imageAttachment(app, content))};
			if (request.postId) {
				existingPost = await app.ms.group.getPost(userId, request.postId);
				if (existingPost.groupId !== group.id || Number(existingPost.userId) !== Number(userId) || !isOwnedQueueGroup(existingPost.group, userId) || existingPost.isDeleted || existingPost.isEncrypted || existingPost.isRemote || existingPost.source) {
					throw problem(403, 'local_publication_source_forbidden');
				}
				if (request.mediaPolicy && await Job.count({where: {postId: existingPost.id}})) {
					throw problem(409, 'local_publication_draft_already_assigned');
				}
				originalPayload = await snapshot(app, existingPost);
				if (originalPayload.text !== request.text || JSON.stringify(originalPayload.attachments.map(item => item.storageId)) !== JSON.stringify(request.imageStorageIds)) {
					throw problem(409, 'local_publication_draft_changed');
				}
			}
			// Every destination and rendition must be ready before a source or job transaction starts.
			const prepared = request.mediaPolicy ? await prepareImages(userId, imageContents, resolved) : null;
			const scheduledAt = request.scheduledAt || new Date().toISOString();
			let jobs;
			async function assertPrivateGroup(transaction) {
				if (request.mediaPolicy) {
					const current = await app.ms.database.models.Group.findByPk(group.id, {transaction, lock: transaction.LOCK.UPDATE});
					if (!isOwnedQueueGroup(current, userId)) {
						throw problem(403, 'local_publication_source_forbidden');
					}
				}
			}
			async function insertJobs(post, transaction, payload) {
				await assertPrivateGroup(transaction);
				for (const destination of resolved.filter(item => item.destinationId !== undefined)) {
					const current = await PublicationDestination.findOne({where: {id: destination.destinationId, userId, enabled: true, executionMode: destination.executionMode}, transaction, lock: transaction.LOCK.SHARE});
					if (!current || JSON.stringify(await resolveDestination(userId, {...request.destinations.find(item => item.destinationId === destination.destinationId), contentType: request.contentType}, transaction)) !== JSON.stringify(destination)) {
						throw problem(409, 'local_publication_destination_changed');
					}
				}
				jobs = await Job.bulkCreate(resolved.map((destination, index) => {
					const attachments = prepared ? prepared.get(imageLimit(destination.network)).map(content => imageAttachment(app, content)) : payload.attachments;
					const sourcePayload = {...payload, ...(request.sourceImageSet ? {sourceImageSet: request.sourceImageSet} : {})};
					const preparedPayload = prepared ? {...sourcePayload, attachments, mediaPreparation: {policy: socialImagePolicy,
						sourceAttachments: payload.attachments, digest: preparedMediaDigest(destination.network, payload.attachments, attachments)}} : sourcePayload;
					return {userId, postId: post.id, ...destination, intentVersion: 6, contentType: request.contentType, payload: preparedPayload, scheduledAt, status: 'queued',
						requestKey: `compose:${createHash('sha256').update(request.requestKey).digest('hex')}:${index}`,
						requestHash: hash, composeKey: request.requestKey, composeHash: hash, composeIndex: index,
						...(request.producer ? {producer: {...request.producer, digest: publicationIntentDigest(destination, sourcePayload)}} : {})};
				}), {transaction, returning: true});
			}
			try {
				let post;
				if (request.postId) {
					post = existingPost;
					const payload = originalPayload;
					await sequelize.transaction(async transaction => {
						await assertPrivateGroup(transaction);
						const locked = await app.ms.database.models.Post.findByPk(post.id, {transaction, lock: transaction.LOCK.UPDATE});
						if (!locked || locked.isDeleted || Number(locked.userId) !== Number(userId) || locked.groupId !== group.id || Number(new Date(locked.updatedAt)) !== Number(new Date(post.updatedAt))) {
							throw problem(409, 'local_publication_draft_changed');
						}
						const currentContents = await locked.getContents({transaction});
						if (contentIdentity(currentContents) !== contentIdentity(post.contents)) {
							throw problem(409, 'local_publication_draft_changed');
						}
						if (await Job.count({where: {postId: post.id}, transaction})) {
							throw problem(409, 'local_publication_draft_already_assigned');
						}
						await insertJobs(post, transaction, payload);
					});
				} else {
					const textContent = request.text ? await app.ms.content.saveData(userId, request.text, 'publication.txt', {mimeType: 'text/plain', skipFileCatalog: true, driver: {raw: true}}) : null;
					// Build from owned immutable Content records without storage calls in the transaction.
					const payload = originalPayload;
					post = await app.ms.group.createPost(userId, {groupId: group.id, status: PostStatus.Published,
						contents: [...(textContent ? [{id: textContent.id}] : []), ...imageContents.map(content => ({id: content.id}))]}, {
						afterPersist: (created, transaction) => insertJobs(created, transaction, payload)
					});
				}
				return {group: groupView(group), postId: post.id, jobs: await jobViews(jobs)};
			} catch (error) {
				if (error.name === 'SequelizeUniqueConstraintError' || error.code === 'local_publication_draft_already_assigned') {
					const completed = await replay(userId, request, hash);
					if (completed) {
						return completed;
					}
					if (error.name === 'SequelizeUniqueConstraintError') {
						throw problem(409, 'local_publication_request_conflict');
					}
				}
				throw error;
			}
		},
		async getOutbox(userId, query: any = {}) {
			const limit = boundedInteger(query.limit ?? 20, 1, 100);
			const offset = boundedInteger(query.offset ?? 0, 0, 1000000);
			const selected = query.groupIds === undefined ? null : groupIds(query.groupIds);
			const groups = selected ? await app.ms.database.models.Group.findAll({where: {id: {[Op.in]: selected}, creatorId: userId}}) : [];
			const eligible = groups.filter(group => isOwnedQueueGroup(group, userId));
			const group = selected ? (eligible.length === 1 ? eligible[0] : null) : await getGroup(userId);
			if (selected && !eligible.length) {
				return {ownerId: Number(userId), capabilities: {asyncPublicationComposition: true, asyncImageComposition: !!app.ms.imageComposition?.asyncRequests, ownedImageReferences: true, patreonPublishing: true, networkQueues: true, queueShuffle: true, publicationDestinations: true, destinationScheduleDefaults: true, destinationShuffleSettings: true, destinationRandomDelay: true, socialPublishingApi: true, serverPublishing: true, contentTypePublishing: true, publicationDestinationGroups: true, nativeGroupPublishing: true, sourceImageSetLinks: true, deviantartPublishing: true, deviantartOAuth: true, deviantartOAuthReconnect: true, deviantartOAuthCustomCallback: true}, group: null, groups: [], drafts: []};
			}
			if (!selected && !group) {
				return {ownerId: Number(userId), capabilities: {asyncPublicationComposition: true, asyncImageComposition: !!app.ms.imageComposition?.asyncRequests, ownedImageReferences: true, patreonPublishing: true, networkQueues: true, queueShuffle: true, publicationDestinations: true, destinationScheduleDefaults: true, destinationShuffleSettings: true, destinationRandomDelay: true, socialPublishingApi: true, serverPublishing: true, contentTypePublishing: true, publicationDestinationGroups: true, nativeGroupPublishing: true, sourceImageSetLinks: true, deviantartPublishing: true, deviantartOAuth: true, deviantartOAuthReconnect: true, deviantartOAuthCustomCallback: true}, group: null, drafts: []};
			}
			if (!selected && !isManagedOutbox(group, userId)) {
				throw problem(409, 'local_publication_outbox_conflict');
			}
			const posts = await app.ms.database.models.Post.findAll({where: {
				userId, groupId: selected ? {[Op.in]: eligible.map(group => group.id)} : group.id, isDeleted: false, isRemote: {[Op.not]: true}, isEncrypted: {[Op.not]: true},
				[Op.or]: [{source: null}, {source: ''}], status: {[Op.in]: [PostStatus.Published, PostStatus.Draft]},
				[Op.and]: literal(`NOT EXISTS (SELECT 1 FROM ${sequelize.getQueryInterface().queryGenerator.quoteTable(Job.getTableName())} AS jobs WHERE jobs."postId" = "post"."id")`)
			}, include: [{association: 'contents'}, {association: 'group'}], limit, offset, order: [['createdAt', 'DESC'], ['id', 'DESC']]});
			const drafts = [];
			for (const post of posts) {
				try {
					const payload = await snapshot(app, post);
					if (payload.attachments.some(item => !item.mimeType.startsWith('image/'))) {
						throw problem(400, 'local_publication_attachment_unsupported');
					}
					drafts.push({postId: post.id, groupId: post.groupId, text: payload.text, attachments: payload.attachments, createdAt: post.createdAt});
				} catch (error) {
					if (error.status !== 400) {
						throw error;
					}
					drafts.push({postId: post.id, groupId: post.groupId, text: '', attachments: [], createdAt: post.createdAt, unavailable: true, error: 'This draft contains unsupported content. Edit it in GeeSome before scheduling.'});
				}
			}
			return {ownerId: Number(userId), capabilities: {asyncPublicationComposition: true, asyncImageComposition: !!app.ms.imageComposition?.asyncRequests, ownedImageReferences: true, patreonPublishing: true, networkQueues: true, queueShuffle: true, publicationDestinations: true, destinationScheduleDefaults: true, destinationShuffleSettings: true, destinationRandomDelay: true, socialPublishingApi: true, serverPublishing: true, contentTypePublishing: true, publicationDestinationGroups: true, nativeGroupPublishing: true, sourceImageSetLinks: true, deviantartPublishing: true, deviantartOAuth: true, deviantartOAuthReconnect: true, deviantartOAuthCustomCallback: true}, group: group ? groupView(group) : null, ...(selected ? {groups: eligible.map(groupView)} : {}), drafts};
		}
	};
}

function imageAttachment(app, content) {
	const {publicUrl: base} = getPublicApiContext(app);
	return {storageId: content.storageId, size: Number(content.size || 0), url: `${base}/ipfs/${content.storageId}`,
		mimeType: content.mimeType, name: String(content.name || '').slice(0, 200)};
}

function contentIdentity(contents) {
	return JSON.stringify([...contents].sort((a, b) => Number(a.postsContents?.position || 0) - Number(b.postsContents?.position || 0)).map(content => [content.id, content.storageId, content.postsContents?.position, Boolean(content.postsContents?.isPrivate)]));
}
