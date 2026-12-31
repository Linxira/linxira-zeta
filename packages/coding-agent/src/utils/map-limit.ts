/**
 * Run an async function over a list with a concurrency cap, keeping the input
 * order in the results. Git reads fan out over repository-sized lists
 * (branches, refs), where one unbounded `Promise.all` turns a page load into
 * hundreds of simultaneous reads of one checkout; this keeps at most `limit`
 * of them in flight. A rejection stops the remaining work and rejects the
 * batch.
 */
export async function mapLimit<T, R>(
	items: readonly T[],
	limit: number,
	run: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
	const results = new Map<number, R>();
	const workers = Math.max(1, Math.min(limit, items.length));
	let next = 0;
	let failed = false;
	const worker = async (): Promise<void> => {
		while (!failed && next < items.length) {
			const index = next;
			next += 1;
			try {
				results.set(index, await run(items[index] as T, index));
			} catch (error) {
				failed = true;
				throw error;
			}
		}
	};
	await Promise.all(Array.from({ length: workers }, worker));
	return items.map((_, index) => results.get(index) as R);
}
