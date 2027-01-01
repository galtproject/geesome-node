import {checkCoverage, roadmapStatus} from '@microwavedev/app-master/planning';

export function checkHistory(items, event) {
  if (!['pull_request', 'push'].includes(event)) {
    throw new Error('Expected pull_request or push');
  }
  const bootstrap = items.find(item => item.id === 'planning-core');
  if (bootstrap?.plan !== 'plans/planning-core.json') {
    throw new Error('Missing planning-core plan');
  }
  for (const item of items) {
    if (!item.plan || item.status === 'landed') {
      continue;
    }
    if (event === 'pull_request' && item.status === 'reviewed' && !item.blockedBy.length) {
      continue;
    }
    throw new Error(`${item.id} is ${item.status}: ${item.reason ?? item.blockedBy.join(', ')}`);
  }
}

if (import.meta.main) {
  const result = roadmapStatus(undefined, {base: 'origin/dev'});
  const event = process.argv[2];
  checkHistory(result.items, event);
  if (event === 'pull_request') {
    console.log(checkCoverage(undefined, {base: 'origin/dev'}));
  }
  console.log(result.items.filter(item => item.plan).map(({id, status}) => ({id, status})));
}
