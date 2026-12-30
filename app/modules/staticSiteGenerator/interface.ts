import {IUserOperationQueue} from "../asyncOperation/interface.js";
import {IListParams} from "../database/interface.js";

export interface IStaticSiteRenderArgs {
	entityType: string;
	entityId?: string | number;
	entityIds?: any[];
    editor?: {siteId: number, revision: number, preserveSearchIndexing?: boolean};
}
export interface IStaticSiteOptions {
    presentation?: import('./site/presentation.js').SitePresentation;
    composition?: import('./composition.js').SiteComposition;
	allowSearchIndexing?: boolean;
	archive?: boolean;
	baseStorageUri?;
	lang;
	dateFormat;
	post: { titleLength, descriptionLength };
	postList: { postsPerPage };
	site: { title, name, username, description, avatarUrl?, postsCount?, base };
}

export default interface IGeesomeStaticSiteGeneratorModule {
	moduleName: string;
    contentListProof(userId: number, storageId: string, nonce: string): Promise<any>;
    editor: import('./editor.js').SiteEditor;

	getDefaultOptionsByGroupId(userId: number, groupId: number): Promise<IStaticSiteOptions>;

	getDefaultOptionsByRenderArgs(userId: number, renderArgs: IStaticSiteRenderArgs): Promise<IStaticSiteOptions>;

	addRenderToQueueAndProcess(userId: number, apiKeyId: number, renderArgs: IStaticSiteRenderArgs, options: any): Promise<IUserOperationQueue>;

    recoverRenderQueue(userId: number, queueId: number, expectedOperationId: number, apiKeyId?: number,
        options?: {retainOriginalForExternalLinks?: boolean}): Promise<any>;

	getStaticSiteInfo(userId: number, renderArgs: IStaticSiteRenderArgs): Promise<IStaticSite>;

	getStaticSiteList(userId: number, entityType?: string, listParams?: IListParams): Promise<IStaticSite[]>;

	getStaticSiteResponse(userId: number, entityType?: string, listParams?: IListParams): Promise<{list: IStaticSite[], total: number}>;

	bindSiteToStaticId(userId: number, staticSiteId: number): Promise<any>;

	updateStaticSiteInfo(userId: number, staticSiteId: number, updateData: any): Promise<any>;

	generateGroupSite(userId: number, renderArgs: IStaticSiteRenderArgs, options?: any): Promise<string>;

	generateContentListSite(userId: number, renderArgs: IStaticSiteRenderArgs, options?: any): Promise<{storageId, staticSiteId}>;

	isStorageIdAllowed(storageId: string): Promise<boolean>;

	managedDirectoryPath?(storageId: string, path: string): Promise<string | undefined>;
	hasDirectoryIndex(storageId: string, path: string): Promise<boolean>;
	isComposedDirectoryPath(storageId: string, path: string): Promise<boolean>;

	getStaticSiteByStorageId(storageId: string): Promise<IStaticSite>;

	getStorageResponseHeaders(storageId: string): Promise<Record<string, string>>;
}

export interface IStaticSite {
	id?: number;
	name: string;
	title: string;
	options: string;
	entityType: string;
	entityId: number;
	storageId: string;
	staticId: string;
}
