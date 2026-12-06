import {Op, col, where} from 'sequelize';

type CandidateOptions = {
	cursor?: {scheduledAt: Date | string; id: number};
	dueAt?: Date;
	cooldownAt?: Date;
	randomDelayAt?: Date;
};

const equalColumns = (left: string, right: string) => where(col(left), {[Op.eq]: col(right)});

// All joins are singular: destination/account IDs and the composite cooldown key
// are unique. Filter in the database before LIMIT, without fetching account secrets.
export function findServerCandidate({PublicationJob, PublicationDestination, PublicationAccountCooldown, Account}: any, options: CandidateOptions = {}) {
	// The account module can initialize after publishing, so bind these query
	// associations lazily once its model is available. No database constraints change.
	if (!PublicationJob.associations.claimDestination) {
		PublicationJob.belongsTo(PublicationDestination, {as: 'claimDestination', foreignKey: 'destinationId', constraints: false});
	}
	if (!PublicationDestination.associations.claimAccount) {
		PublicationDestination.belongsTo(Account, {as: 'claimAccount', foreignKey: 'socNetAccountId', constraints: false});
	}
	if (!PublicationDestination.associations.claimCooldown) {
		PublicationDestination.hasOne(PublicationAccountCooldown, {as: 'claimCooldown', sourceKey: 'accountIdentity', foreignKey: 'accountIdentity', constraints: false});
	}
	const dueAt = options.dueAt || new Date();
	const cooldownAt = options.cooldownAt || dueAt;
	const randomDelayAt = options.randomDelayAt || dueAt;
	const cursor = options.cursor;
	return PublicationJob.findOne({
		where: {
			executionMode: 'server', intentVersion: 6, status: 'queued', scheduledAt: {[Op.lte]: dueAt},
			'$claimDestination.claimCooldown.id$': {[Op.is]: null},
			[Op.and]: [{[Op.or]: [
				{'$claimDestination.randomDelayEnabled$': false},
				{'$claimDestination.randomDelayNextCheckAt$': {[Op.is]: null}},
				{'$claimDestination.randomDelayNextCheckAt$': {[Op.lte]: randomDelayAt}}
			]}],
			...(cursor ? {[Op.or]: [{scheduledAt: {[Op.gt]: cursor.scheduledAt}}, {scheduledAt: cursor.scheduledAt, id: {[Op.gt]: cursor.id}}]} : {})
		},
		include: [{
			association: 'claimDestination', attributes: [], required: true,
			where: {enabled: true, executionMode: 'server'},
			include: [{
				association: 'claimAccount', attributes: [], required: true,
				on: {[Op.and]: [
					equalColumns('claimDestination.claimAccount.id', 'claimDestination.socNetAccountId'),
					equalColumns('claimDestination.claimAccount.userId', 'claimDestination.userId'),
					equalColumns('claimDestination.claimAccount.socNet', 'claimDestination.network'),
					equalColumns('claimDestination.claimAccount.accountId', 'claimDestination.accountIdentity')
				]},
				where: {serverCredentialsEncrypted: {[Op.ne]: null}}
			}, {
				association: 'claimCooldown', attributes: [], required: false,
				on: {[Op.and]: [
					equalColumns('claimDestination.claimCooldown.userId', 'claimDestination.userId'),
					equalColumns('claimDestination.claimCooldown.network', 'claimDestination.network'),
					equalColumns('claimDestination.claimCooldown.accountIdentity', 'claimDestination.accountIdentity')
				]},
				where: {until: {[Op.gt]: cooldownAt}}
			}]
		}],
		subQuery: false,
		order: [['scheduledAt', 'ASC'], ['id', 'ASC']]
	});
}
