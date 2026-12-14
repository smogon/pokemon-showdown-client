/**
 * Tiny wrapper around babel/core to do most of the things babel-cli does,
 * plus incremental compilation
 *
 * Adds one option in addition to babel's built-in options: `incremental`
 *
 * Heavily copied from `babel-cli`: https://github.com/babel/babel/tree/main/packages/babel-cli
 *
 * @author Guangcong Luo <guangcongluo@gmail.com>
 * @license MIT
 */

import * as babel from '@babel/core';
import fs from 'node:fs';
import path from 'node:path';
import sourceMap from 'source-map';

const VERBOSE = false;

function outputFileSync(filePath, res, opts) {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });

	// we've requested explicit sourcemaps to be written to disk
	if (
		res.map &&
		opts.sourceMaps &&
		opts.sourceMaps !== "inline"
	) {
		const mapLoc = filePath + ".map";
		res.code += "\n//# sourceMappingURL=" + path.basename(mapLoc);
		res.map.file = path.basename(filePath);
		fs.writeFileSync(mapLoc, JSON.stringify(res.map));
	}

	fs.writeFileSync(filePath, res.code);
}

function slash(filePath) {
	const isExtendedLengthPath = /^\\\\\?\\/.test(filePath);
	const hasNonAscii = /[^\u0000-\u0080]+/.test(filePath);

	if (isExtendedLengthPath || hasNonAscii) {
		return filePath;
	}

	return filePath.replace(/\\/g, '/');
}

async function combineResults(fileResults, sourceMapOptions, opts) {
	let map = null;
	if (fileResults.some(result => result?.map)) {
		map = new sourceMap.SourceMapGenerator(sourceMapOptions);
	}

	let code = "";
	let offset = 0;

	for (const result of fileResults) {
		if (!result) continue;

		code += result.code + "\n";

		if (result.map) {
			const consumer = await new sourceMap.SourceMapConsumer(result.map);
			const sources = new Set();

			consumer.eachMapping(mapping => {
				if (mapping.source != null) sources.add(mapping.source);

				map.addMapping({
					generated: {
						line: mapping.generatedLine + offset,
						column: mapping.generatedColumn,
					},
					source: mapping.source,
					original:
						mapping.source == null ?
							null : {
								line: mapping.originalLine,
								column: mapping.originalColumn,
							},
				});
			});

			for (const source of sources) {
				const content = consumer.sourceContentFor(source, true);
				if (content !== null) {
					map.setSourceContent(source, content);
				}
			}

			offset = code.split("\n").length - 1;
		}
	}

	if (opts.sourceMaps === "inline") {
		const json = JSON.stringify(map);
		const base64 = Buffer.from(json, 'utf8').toString('base64');
		code += "\n//# sourceMappingURL=data:application/json;charset=utf-8;base64," + base64;
	}

	return { map, code };
}

function noRebuildNeeded(src, dest) {
	try {
		return fs.statSync(src).ctimeMs < fs.statSync(dest).ctimeMs;
	} catch {
		return false;
	}
}

// Only imports with a trailing `// @bundle` contribute code. Other imports describe globals.
function getBundleInputs(src, source, opts) {
	if (!source.includes('@bundle')) return [];
	const ast = babel.parseSync(source, { ...opts, filename: src });
	if (!ast) return [];

	const inputs = [];
	for (const node of ast.program.body) {
		if (node.type !== 'ImportDeclaration') continue;
		const comment = node.trailingComments?.[0];
		if (comment?.type !== 'CommentLine' || comment.loc.start.line !== node.loc.end.line) continue;
		if (comment.value.trim() !== '@bundle') continue;
		let file = path.join(path.dirname(src), node.source.value);
		if (!path.extname(file)) file += '.ts';
		if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
			throw new Error(`${src}:${node.loc.start.line} could not find @bundle input ${file}`);
		}
		inputs.push(file);
	}
	// A file containing only imports doesn't need its own "use strict" and source map.
	if (inputs.length && ast.program.body.some(node => node.type !== 'ImportDeclaration')) inputs.push(src);
	return inputs;
}

async function compileToDir(srcDir, destDir, { incremental, ...opts } = {}) {
	async function handleFile(src, base) {
		let relative = path.relative(base, src);

		if (!relative.endsWith('.ts') && !relative.endsWith('.tsx')) {
			return 0;
		}
		if (relative.endsWith('.d.ts')) return 0;

		relative = relative.slice(0, relative.endsWith('.tsx') ? -4 : -3) + '.js';

		const dest = path.join(destDir, relative);

		const source = fs.readFileSync(src, 'utf8');
		const inputs = getBundleInputs(src, source, opts);
		if (incremental && noRebuildNeeded(src, dest) && inputs.every(file => noRebuildNeeded(file, dest))) return 0;
		if (inputs.length) return compileToFile(inputs, dest, opts);

		const res = babel.transformSync(source, {
			...opts,
			filename: src,
			sourceFileName: slash(path.relative(dest + "/..", src)),
		});

		if (!res) return 0;

		outputFileSync(dest, res, opts);
		fs.chmodSync(dest, fs.statSync(src).mode);

		if (VERBOSE) {
			console.log(src + " -> " + dest);
		}

		return 1;
	}

	async function handle(src, base) {
		const stat = fs.statSync(src, { throwIfNoEntry: false });

		if (!stat) return 0;

		if (stat.isDirectory()) {
			if (!base) base = src;

			let count = 0;

			const files = fs.readdirSync(src);
			for (const filename of files) {
				if (filename.startsWith('.')) continue;

				const srcFile = path.join(src, filename);

				count += await handle(srcFile, base);
			}

			return count;
		} else {
			if (!base) base = path.dirname(src);
			return handleFile(src, base);
		}
	}

	let total = 0;
	fs.mkdirSync(destDir, { recursive: true });
	const srcDirs = typeof srcDir === 'string' ? [srcDir] : srcDir;
	for (const dir of srcDirs) total += await handle(dir);
	return total;
}

async function compileToFile(srcFile, destFile, opts) {
	const incremental = opts.incremental;
	delete opts.incremental;

	const srcFiles = typeof srcFile === 'string' ? [srcFile] : srcFile;

	if (incremental && srcFiles.every(src => noRebuildNeeded(src, destFile))) {
		opts.incremental = true; // incredibly dumb hack to preserve the option
		return 0;
	}

	const results = [];

	for (const src of srcFiles) {
		const res = babel.transformFileSync(src, opts);

		if (res) results.push(res);

		if (VERBOSE) console.log(src + " ->");
	}

	const combined = await combineResults(results, {
		file: path.basename(destFile),
		sourceRoot: opts.sourceRoot,
	}, opts);
	outputFileSync(destFile, combined, opts);

	if (VERBOSE) console.log("-> " + destFile);
	if (incremental) opts.incremental = true; // incredibly dumb hack to preserve the option
	return results.length;
}

export { compileToDir, compileToFile };
