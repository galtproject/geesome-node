import assert from 'node:assert/strict';
import {
	type EditorDocument, editorImageIds, renderEditorPages, validateEditorDocument
} from '../app/modules/staticSiteGenerator/editorPages.js';

function draft(): EditorDocument {
	return {
		sections: [{slug: 'art', title: 'Art'}, {slug: 'photo', title: 'Photo'}],
		pages: [{
			slug: 'first-page', title: 'Seas & skies', section: 'art', include: true,
			blocks: [
				{type: 'text', text: 'Before\n<script>bad()</script>'},
				{type: 'image', contentId: 7, alt: '" onerror="bad()'},
				{type: 'text', text: 'After'}
			],
			gallery: [{contentId: 4, alt: 'First'}, {contentId: 7, alt: 'Second'}]
		}, {
			slug: 'private', title: 'Hidden', section: 'photo', include: false,
			blocks: [], gallery: [{contentId: 11, alt: 'Unpublished'}]
		}]
	};
}

describe('site editor pages', () => {
	it('preserves ordered inline and gallery occurrences, copying only selected images once', () => {
		const doc = validateEditorDocument(JSON.parse(JSON.stringify(draft())));
		assert.deepEqual(editorImageIds(doc, false), [7, 4, 11]);
		assert.deepEqual(editorImageIds(doc, true), [7, 4]);
		const files = renderEditorPages(doc, '<Studio>', {4: 'webp', 7: 'jpg'});
		assert.deepEqual(Object.keys(files), ['index.html', 'section-art.html', 'first-page.html']);
		assert.match(files['index.html'], /&lt;Studio&gt;/);
		assert.match(files['index.html'], /href="blog\/"/);
		assert.match(files['section-art.html'], /href="first-page.html">Seas &amp; skies/);
		assert.doesNotMatch(Object.values(files).join(''), /Hidden|Photo|private|Unpublished|<script>| onerror="/);
		const page = files['first-page.html'];
		assert.match(page, /Before\n&lt;script&gt;.*src="media\/7.jpg".*After.*class="gallery".*media\/4.webp.*media\/7.jpg/);
		assert.match(page, /alt="&quot; onerror=&quot;bad\(\)"/);
		assert.equal(page.match(/<img /g)?.length, 3);
	});

	it('preserves standalone and moved page routes and suppresses abandoned sections', () => {
		const doc = draft();
		doc.pages[0].section = 'photo';
		const moved = renderEditorPages(doc, 'Studio', {4: 'png', 7: 'avif'});
		assert.match(moved['section-photo.html'], /href="first-page.html"/);
		assert.match(moved['first-page.html'], /href="section-photo.html"/);
		assert.ok(!moved['section-art.html']);
		doc.pages[0].section = '';
		assert.match(renderEditorPages(doc, 'Studio', {4: 'png', 7: 'avif'})['index.html'], /href="first-page.html"/);
		doc.pages[0].include = false;
		assert.deepEqual(Object.keys(renderEditorPages(doc, 'Studio', {})), ['index.html']);
	});

	it('rejects unsafe routes, dangling sections, duplicates and invalid shapes', () => {
		const doc = draft();
		const [page] = doc.pages;
		for (const change of [
			...['index', 'section-art', 'A', 'a--b', '../file', 'a'.repeat(81)].map(slug => ({slug})),
			{title: '  '}, {title: 'a'.repeat(161)}, {include: 1}, {section: 'missing'}, {html: ''},
			{blocks: Array(101).fill(page.blocks[0])}, {blocks: [null]}, {blocks: [{type: 'text', text: 'a'.repeat(20001)}]},
			{blocks: [{type: 'text', text: '', extra: 0}]}, {gallery: [{}]}, {gallery: [{contentId: 0, alt: ''}]}
		]) {
			assert.throws(() => validateEditorDocument({...doc, pages: [{...page, ...change}]}), /invalid_editor_document/);
		}
		for (const value of [null, {}, {...doc, sections: [doc.sections[0], ...doc.sections]}, {...doc, pages: [page, page]}]) {
			assert.throws(() => validateEditorDocument(value), /invalid_editor_document/);
		}
		assert.throws(() => renderEditorPages(doc, '', {4: 'png', 7: 'svg'}), /invalid_editor_image_extension/);
		assert.throws(() => renderEditorPages(doc, '', {}), /invalid_editor_image_extension/);
	});
});
