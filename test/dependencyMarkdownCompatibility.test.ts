import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';

const require = createRequire(import.meta.url);
const apidocRequire = createRequire(require.resolve('apidoc'));
const {getMarkdownParser} = require('apidoc/lib/defaults.js');
const fixture = JSON.parse(readFileSync(new URL('./fixtures/dependencyMarkdownCompatibility.json', import.meta.url), 'utf8'));

describe('dependency Markdown compatibility', function () {
	this.timeout(15000);

	for (const sample of fixture.samples) {
		it(`preserves apiDoc rendering: ${sample.name}`, () => {
			const parser = getMarkdownParser({markdown: true});
			assert.equal(parser.render(sample.input), sample.html);
		});
	}

	it('retains fuzzy URL/email matching and typographic quotes when explicitly enabled', () => {
		const Markdown = apidocRequire('markdown-it');
		const parser = new Markdown({linkify: true, typographer: true});
		assert.deepEqual(parser.linkify.match('example.com dev@example.com').map(match => match.url), [
			'http://example.com', 'mailto:dev@example.com'
		]);
		assert.equal(parser.render('He said "hello".'), '<p>He said “hello”.</p>\n');
	});

	it('finishes pathological link, quote and inline-HTML inputs in a bounded child process', () => {
		// A separate process makes synchronous parser regressions killable.
		const script = `
			const Markdown = require(${JSON.stringify(apidocRequire.resolve('markdown-it'))});
			const patterns = [
				'a@b.com\\n'.repeat(16000),
				'example.com '.repeat(16000),
				('mailto:' + 'a'.repeat(512) + ' ').repeat(512),
				'“a\\\''.repeat(20000),
				'a'.repeat(100000) + ':http://example.com',
				'a<!--'.repeat(20000)
			];
			const lengths = patterns.map(input => new Markdown({html: true, linkify: true, typographer: true}).render(input).length);
			process.stdout.write(JSON.stringify(lengths));
		`;
		const result = spawnSync(process.execPath, ['-e', script], {encoding: 'utf8', timeout: 8000, maxBuffer: 1024 * 1024});
		assert.equal(result.error, undefined, result.error?.message);
		assert.equal(result.status, 0, result.stderr);
		const lengths = JSON.parse(result.stdout);
		assert.equal(lengths.length, 6);
		assert.ok(lengths.every(length => length > 0));
	});
});
