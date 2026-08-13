#!/usr/bin/env node
/**
 * Converts a saved Claude conversation JSON dump to markdown.
 *
 *   node tools/convert-cli.mjs dump.json [out.md] [--no-thinking] [--no-tools]
 *
 * The dump is whatever /api/organizations/{org}/chat_conversations/{uuid} returns,
 * or a {session, events} pair for a Claude Code session.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { conversationToMarkdown, sessionToMarkdown, slugify } from '../extension/lib/convert.js';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const positional = args.filter((a) => !a.startsWith('--'));

if (!positional.length) {
  console.error('usage: convert-cli.mjs <dump.json> [out.md] [--no-thinking] [--no-tools] [--no-tool-results] [--full]');
  process.exit(1);
}

const data = JSON.parse(readFileSync(positional[0], 'utf8'));
const options = {
  includeThinking: !flags.has('--no-thinking'),
  includeTools: !flags.has('--no-tools'),
  includeToolResults: !flags.has('--no-tool-results'),
  ...(flags.has('--full') ? { maxToolResultChars: 0, maxToolInputChars: 0 } : {}),
};

let markdown;
let name;
if (data.chat_messages) {
  markdown = conversationToMarkdown(data, options);
  name = data.name;
} else if (data.events || data.session) {
  markdown = sessionToMarkdown(data.session || {}, data.events || [], options);
  name = data.session?.name;
} else {
  console.error('Unrecognised dump: expected chat_messages, or session/events.');
  process.exit(1);
}

const out = positional[1] || `${slugify(name)}.md`;
writeFileSync(out, markdown);
console.error(`wrote ${out} — ${markdown.length.toLocaleString()} chars`);
