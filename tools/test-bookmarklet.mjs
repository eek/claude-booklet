#!/usr/bin/env node
/**
 * Runs the built bookmarklet in a stubbed DOM against a saved conversation dump,
 * so the concatenated bundle (convert + api + runtime) is exercised end to end.
 *
 *   node tools/test-bookmarklet.mjs <dump.json>
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dumpPath = process.argv[2];
if (!dumpPath) {
  console.error('usage: test-bookmarklet.mjs <conversation-dump.json>');
  process.exit(1);
}
const dump = JSON.parse(readFileSync(dumpPath, 'utf8'));

// Pull the bookmarklet back out of index.html exactly as a browser would run it.
const html = readFileSync(join(root, 'index.html'), 'utf8');
const href = html.match(/href="javascript:void\(([^"]*)\)"/);
if (!href) {
  console.error('No built bookmarklet found in index.html — run tools/build-bookmarklet.mjs first.');
  process.exit(1);
}
const source = decodeURIComponent(href[1].replace(/&quot;/g, '"'));

// --- Minimal DOM/browser stubs -------------------------------------------------
const problems = [];

/** Runs the bundle with a stubbed browser. `clipboardWorks: false` blocks every copy path. */
async function run({ clipboardWorks }) {
  let clipboard = null;
  const nodes = [];
  const makeNode = () => {
    const node = {
      style: { cssText: '' }, children: [], id: '', textContent: '', value: '',
      append(...kids) { this.children.push(...kids); },
      appendChild(kid) { this.children.push(kid); return kid; },
      addEventListener() {}, remove() {}, focus() {}, select() {},
      get lastChild() { return this.children[this.children.length - 1]; },
    };
    nodes.push(node);
    return node;
  };

  const requests = [];
  globalThis.window = globalThis;
  globalThis.location = { href: 'https://claude.ai/chat/83467c6c-5b4f-4352-b89a-92c7b14483b9' };
  globalThis.document = {
    body: makeNode(),
    createElement: makeNode,
    getElementById: () => null,
    execCommand: () => clipboardWorks,
  };
  globalThis.requestAnimationFrame = (fn) => fn();
  globalThis.ClipboardItem = undefined;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        writeText: async (t) => {
          if (!clipboardWorks) throw new DOMException('blocked', 'NotAllowedError');
          clipboard = t;
        },
      },
    },
  });
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    const path = String(url).replace('https://claude.ai', '');
    if (path.includes('/chat_conversations/')) {
      return { ok: true, status: 200, json: async () => dump };
    }
    if (path.startsWith('/api/organizations')) {
      return { ok: true, status: 200, json: async () => [{ uuid: 'org-1', capabilities: ['chat'] }] };
    }
    return { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
  };

  await eval(source);
  await new Promise((r) => setTimeout(r, 50));
  return { clipboard, nodes, requests };
}

function checkMarkdown(markdown, label) {
  const turns = (markdown.match(/^## (👤 User|🤖 Claude)$/gm) || []).length;
  const expected = (dump.chat_messages || []).length;
  if (turns !== expected) problems.push(`${label}: ${turns} turns, expected ${expected}`);
  if (!markdown.startsWith('# ')) problems.push(`${label}: missing title heading`);

  const cited = (dump.chat_messages || []).flatMap((m) => m.content || []).flatMap((c) => c.citations || []);
  for (const c of cited) {
    if (c.url && !markdown.includes(c.url)) problems.push(`${label}: citation dropped ${c.url}`);
  }
  return { turns, citations: cited.length };
}

// 1. Happy path: the clipboard accepts the write.
const ok = await run({ clipboardWorks: true });
if (!ok.clipboard) {
  problems.push('clipboard path: nothing copied');
} else {
  const stats = checkMarkdown(ok.clipboard, 'clipboard path');
  console.log(`clipboard path: ${ok.clipboard.length.toLocaleString()} chars, ${stats.turns} turns, ${stats.citations} citations, ${ok.requests.length} requests`);
}

// 2. Blocked clipboard: the panel must still hand over the full markdown.
const blocked = await run({ clipboardWorks: false });
if (blocked.clipboard) problems.push('blocked path: clipboard should not have been written');
const textarea = blocked.nodes.find((n) => typeof n.value === 'string' && n.value.startsWith('# '));
if (!textarea) {
  problems.push('blocked path: no fallback panel with the markdown');
} else {
  const stats = checkMarkdown(textarea.value, 'blocked path');
  console.log(`blocked path: fallback panel with ${textarea.value.length.toLocaleString()} chars, ${stats.turns} turns`);
}

if (problems.length) {
  for (const p of problems) console.error('  ✗ ' + p);
  process.exit(1);
}
console.log('bookmarklet end-to-end: OK');
