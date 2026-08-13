#!/usr/bin/env node
/**
 * Builds the bookmarklet in index.html from the same converter the extension uses,
 * so the two never drift apart.
 *
 *   node tools/build-bookmarklet.mjs
 *
 * The module sources are ES modules; for the bookmarklet they are concatenated
 * into one IIFE, so the `export` keywords are stripped and the import line dropped.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function stripModuleSyntax(source) {
  return source
    .replace(/^\s*import\s+[^;]+;\s*$/gm, '')
    .replace(/^export\s+(?=(const|function|async function))/gm, '');
}

const convert = stripModuleSyntax(readFileSync(join(root, 'extension/lib/convert.js'), 'utf8'));
const api = stripModuleSyntax(readFileSync(join(root, 'extension/lib/api.js'), 'utf8'));
const runtime = readFileSync(join(root, 'tools/bookmarklet-runtime.js'), 'utf8');

const body = `${convert}\n${api}\n${runtime}`;
const source = `(async function(){\n${body}\n})()`;

// A quick syntax check: this throws if the concatenation produced invalid JS.
// eslint-disable-next-line no-new-func
new Function(source);

const bookmarklet = `javascript:void(${encodeURIComponent(source)})`;

const indexPath = join(root, 'index.html');
const html = readFileSync(indexPath, 'utf8');
const marker = /href="(javascript:void\([^"]*\)|BOOKMARKLET_PLACEHOLDER)"/;
if (!marker.test(html)) {
  console.error('Could not find the bookmarklet href in index.html');
  process.exit(1);
}
writeFileSync(indexPath, html.replace(marker, `href="${bookmarklet.replace(/"/g, '&quot;')}"`));

console.error(`bookmarklet: ${source.length.toLocaleString()} chars source, ${bookmarklet.length.toLocaleString()} chars encoded`);
