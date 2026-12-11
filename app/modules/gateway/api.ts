import _ from 'lodash';
import debug from 'debug';
import IGeesomeApiModule from "./interface.js";
import {IGeesomeApp} from "../../interface.js";
import {sendBadRequestOnContentRouteError} from "../api/routeErrorHelpers.js";
const {trim} = _;
const log = debug('geesome:gateway:api');

export default (app: IGeesomeApp, module: IGeesomeApiModule) => {

	async function getGatewayContentId(req) {
		const dnsLinkPath = trim(await module.getDnsLinkPathFromRequest(req), '/');
		const type = dnsLinkPath.split('/')[0];
		let cid = dnsLinkPath.split('/')[1];
		if(type === 'ipns') {
			cid = await app.ms.staticId.resolveStaticId(cid);
		}
		return cid;
	}

	function serve(head: boolean) {
		return async (req, res) => {
			let contentPath;
			try {
				const cid = await getGatewayContentId(req);
				const path = req.route.split('?')[0];
				const query = req.route.slice(path.length);
				contentPath = cid + path;
				if (await app.ms.staticSiteGenerator?.isComposedDirectoryPath(cid, path)) {
					res.writeHead(308, {Location: path + '/' + query, 'Cache-Control': 'no-cache'});
					return res.stream.end();
				}
				if (head) {
					await app.ms.content.getContentHead(req, res, contentPath);
				} else {
					await app.ms.content.getFileStreamForApiRequest(req, res, contentPath);
				}
			} catch (error) {
				sendBadRequestOnContentRouteError(log, res, () => ({route: head ? 'gateway:head' : 'gateway', dataPath: contentPath}))(error);
			}
		};
	}

	module.onGetRequest(serve(false));
	module.onHeadRequest(serve(true));
}
