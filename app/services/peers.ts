import type {GeesomeApp} from '../application.js';
import {CorePermissionName} from '../modules/database/interface.js';

export async function getPeers(app: GeesomeApp, topic) {
  const peers = await app.ms.communicator.getPeers(topic);
  return {
    count: peers.length,
    list: peers
  }
}

export async function getBootNodes(app: GeesomeApp, userId, type = 'ipfs') {
  await app.checkUserCan(userId, CorePermissionName.AdminRead);
  if (type === 'ipfs') {
    return app.ms.storage.getBootNodeList();
  } else {
    return app.ms.communicator.getBootNodeList();
  }
}

export async function addBootNode(app: GeesomeApp, userId, address, type = 'ipfs') {
  await app.checkUserCan(userId, CorePermissionName.AdminAddBootNode);
  if (type === 'ipfs') {
    return app.ms.storage.addBootNode(address).catch(e => console.error('storage.addBootNode', e));
  } else {
    return app.ms.communicator.addBootNode(address).catch(e => console.error('communicator.addBootNode', e));
  }
}

export async function removeBootNode(app: GeesomeApp, userId, address, type = 'ipfs') {
  await app.checkUserCan(userId, CorePermissionName.AdminRemoveBootNode);
  if (type === 'ipfs') {
    return app.ms.storage.removeBootNode(address).catch(e => console.error('storage.removeBootNode', e));
  } else {
    return app.ms.communicator.removeBootNode(address).catch(e => console.error('communicator.removeBootNode', e));
  }
}
