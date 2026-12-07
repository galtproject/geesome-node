// Provider retry policy: default to one minute, bounded between one second and
// seven days. Accept both delta seconds (including fractions) and HTTP dates.
export function parseRetryAfterMs(value: string | null, now = Date.now()): number {
	const delay = value && /^\d+(?:\.\d+)?$/.test(value)
		? Number(value) * 1000 : Date.parse(value || '') - now;
	if (!Number.isFinite(delay) || delay <= 0) {
		return 60000;
	}
	return Math.max(1000, Math.min(7 * 86400000, delay));
}
