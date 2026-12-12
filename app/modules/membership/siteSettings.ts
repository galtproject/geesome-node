import {normalizeCreatorSeo} from '../staticSiteGenerator/site/creatorSeo.js';
import {HtmlShellValidationError} from '../staticSiteGenerator/site/htmlShell.js';
import {ApiProblemError} from '../api/problem.js';
import {normalizeSitePresentation} from '../staticSiteGenerator/site/presentation.js';
import { randomUUID } from 'node:crypto';
import { CorePermissionName } from '../database/interface.js';
import { siteProblem } from '../api/browserSession.js';

export default function siteSettings(app, M, group, owner, publicBrand, invalidateGroup) {
	const sequelize = app.ms.database.sequelize;
	function validate(body) {
        if (body?.seo !== undefined) {
            try {
                body.seo = normalizeCreatorSeo(body.seo);
            } catch {
                siteProblem(400, 'membership_seo_invalid');
            }
        }
        if (body?.presentation !== undefined) {
            try { body.presentation = normalizeSitePresentation(body.presentation); }
            catch (error) {
                if (error instanceof HtmlShellValidationError) {
                    throw new ApiProblemError(400,'membership_presentation_invalid','Invalid HTML shell',`Invalid HTML shell: ${error.reason}`,{field:'presentation.template.html',reason:error.reason});
                }
                siteProblem(400, 'membership_presentation_invalid');
            }
        }
		if (body?.bodyEndHtml !== undefined && (typeof body.bodyEndHtml !== 'string' || Buffer.byteLength(body.bodyEndHtml) > 32768)) {
			siteProblem(400, 'membership_site_body_end_invalid');
		}
		if (!body || !Number.isSafeInteger(body.version) || body.version < 0
			|| typeof body.enabled !== 'boolean' || typeof body.registrationEnabled !== 'boolean'
			|| typeof body.postsEnabled !== 'boolean' || typeof body.googleClientId !== 'string'
			|| (body.displayTitle !== undefined && (typeof body.displayTitle !== 'string' || !body.displayTitle.trim() || body.displayTitle.length > 200))
			|| (body.displayDescription !== undefined && (typeof body.displayDescription !== 'string' || body.displayDescription.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(body.displayDescription)))
			|| body.googleClientId.length > 200 || (body.googleClientId && !/^[A-Za-z0-9._-]+$/.test(body.googleClientId))) {
			siteProblem(400, 'membership_site_invalid');
		}
	}
	function view(row, settings) {
		return { id: row.id, origin: `https://${row.domain}`, groupId: row.groupId, ownerId: row.ownerId,
			postsEnabled: row.postsEnabled, ...publicBrand(row.data), enabled: settings?.enabled === true,
			googleClientId: settings?.googleClientId || '', registrationEnabled: settings?.registrationEnabled === true,
			version: settings?.version || 0 };
	}
	function canEditBodyEnd(userId) {
		return app.isAdminCan(userId, CorePermissionName.AdminMembershipSiteBodyEnd);
	}
	function ownerView(row, settings, canEditBodyEndHtml) {
		return {...view(row, settings), bodyEndHtml: row.data?.bodyEndHtml || '', canEditBodyEndHtml};
	}
	async function write(row, body, canEditBodyEndHtml, transaction) {
		const current = await M.site_settings.findByPk(row.id, { transaction, lock: transaction.LOCK.UPDATE });
		if (body.version !== (current?.version || 0)) {
			siteProblem(409, 'membership_site_version_conflict');
		}
		for (const field of ['displayTitle','displayDescription','presentation','seo']) {
            if (body[field]===undefined && row.data?.[field]!==undefined) {
                body={...body,[field]:row.data[field]};
            }
        }
		if (body.displayDescription !== undefined) {
			body = {...body, displayDescription: body.displayDescription.trim()};
		}
		const previousBodyEnd = row.data?.bodyEndHtml || '';
		const bodyEndHtml = body.bodyEndHtml?.trim() ?? previousBodyEnd;
		if (bodyEndHtml !== previousBodyEnd && !canEditBodyEndHtml) {
			siteProblem(403, 'not_permitted');
		}
		const brandingChanged = JSON.stringify(publicBrand(row.data)) !== JSON.stringify(publicBrand(body));
		await row.update({ postsEnabled: body.postsEnabled, data: {...publicBrand(body), ...(bodyEndHtml ? {bodyEndHtml} : {}), ...(row.data?.publication ? {publication: row.data.publication} : {})} }, { transaction });
		const values = { googleClientId: body.googleClientId, enabled: body.enabled,
			registrationEnabled: body.registrationEnabled, version: body.version + 1 };
		const settings = current ? await current.update(values, { transaction })
			: await M.site_settings.create({ resourceId: row.id, ...values }, { transaction });
		if (brandingChanged || bodyEndHtml !== previousBodyEnd) {
			await invalidateGroup(row.groupId, transaction);
		}
		return ownerView(row, settings, canEditBodyEndHtml);
	}
	return {
		async resolveSite(host) {
			const row = await M.resources.findOne({ where: { domain: host } });
			if (!row) {
				return null;
			}
			const settings = await M.site_settings.findByPk(row.id);
			return settings?.enabled ? view(row, settings) : null;
		},
		async siteSettings(userId, id) {
			const row = await owner(userId, id);
			return ownerView(row, await M.site_settings.findByPk(id), await canEditBodyEnd(userId));
		},
		async saveSiteSettings(userId, id, body) {
			await owner(userId, id);
			validate(body);
			if (Object.keys(body).some(key => !['version', 'enabled', 'googleClientId', 'registrationEnabled', 'postsEnabled', 'displayTitle', 'displayDescription', 'presentation', 'seo', 'bodyEndHtml', 'canEditBodyEndHtml', 'coverUrl', 'avatarUrl', 'links', 'patreonUrl', 'legalLinks'].includes(key))) {
				siteProblem(400, 'membership_site_invalid');
			}
			const canEditBodyEndHtml = await canEditBodyEnd(userId);
			return sequelize.transaction(async transaction => {
				const row = await M.resources.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
				if (!row || row.ownerId !== userId) {
					siteProblem(403, 'owner_required');
				}
				await group(row);
				return write(row, body, canEditBodyEndHtml, transaction);
			});
		},
		async provisionSite(userId, body) {
			// This administrative capability is explicitly delegated by the node operator.
			await app.checkUserCan(userId, CorePermissionName.AdminMembershipSites);
			validate(body);
			let url;
			try {
				url = new URL(body.origin);
			} catch {
				siteProblem(400, 'membership_site_invalid');
			}
			if (url.host.length > 200 || url.protocol !== 'https:' || url.origin !== body.origin || !/^[a-z][a-z0-9-]{0,29}$/.test(body.id)
				|| !Number.isSafeInteger(body.ownerId) || body.ownerId <= 0 || !/^[1-9][0-9]*$/.test(String(body.groupId))) {
				siteProblem(400, 'membership_site_invalid');
			}
			if (!await app.isAdminCan(userId, CorePermissionName.AdminAll)) {
				await app.checkUserCan(userId, CorePermissionName.UserGroupManagement);
				if (body.ownerId !== userId) {
					siteProblem(403, 'owner_required');
				}
			}
			await group({ ownerId: body.ownerId, groupId: String(body.groupId) });
			const canEditBodyEndHtml = await canEditBodyEnd(userId);
			return sequelize.transaction(async transaction => {
				// Provisioning is rare; serialize uniqueness checks including previously unseen IDs.
				await sequelize.query("SELECT pg_advisory_xact_lock(hashtextextended('membership:sites', 0))", { transaction });
				let row = await M.resources.findByPk(body.id, { transaction, lock: transaction.LOCK.UPDATE });
				if (row && (row.domain !== url.host || row.ownerId !== body.ownerId || row.groupId !== String(body.groupId))) {
					siteProblem(409, 'membership_site_binding_changed');
				}
				if (!row) {
					if (body.version !== 0 || await M.resources.findOne({ where: { domain: url.host }, transaction })
						|| await M.resources.findOne({ where: { groupId: String(body.groupId) }, transaction })) {
						siteProblem(409, 'membership_site_binding_conflict');
					}
					row = await M.resources.create({ id: body.id, domain: url.host, ownerId: body.ownerId,
						groupId: String(body.groupId), postsEnabled: false, data: {} }, { transaction });
					await M.options.bulkCreate(['month', 'halfyear'].map((period, i) => ({ id: randomUUID(), resourceId: row.id,
						period, label: i ? '6 months' : '1 month', amountCents: i ? 2000 : 400, currency: 'USD', enabled: true, version: 1 })), { transaction });
				}
				return write(row, body, canEditBodyEndHtml, transaction);
			});
		}
	};
}
