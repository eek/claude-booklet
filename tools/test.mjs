#!/usr/bin/env node
/** Tests for the markdown converter. Run: node tools/test.mjs */
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  conversationToMarkdown,
  sessionToMarkdown,
  normaliseEvents,
  slugify,
} from '../extension/lib/convert.js';

let passed = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
}

const chat = (content, extra = {}) => ({
  name: 'T',
  chat_messages: [{ sender: 'assistant', index: 0, content, ...extra }],
});

test('citations are spliced back in as real links', () => {
  const md = conversationToMarkdown(chat([{
    type: 'text',
    text: 'The WS6210 has 4G. It also has solar.',
    citations: [{ url: 'https://example.com/a', title: 'Spec sheet', start_index: 0, end_index: 18 }],
  }]));
  assert.match(md, /\[Spec sheet\]\(https:\/\/example\.com\/a\)/);
  assert.match(md, /4G\. \(\[Spec sheet\]/, 'link should land at end_index');
});

test('multiple citations at one offset are grouped and deduped', () => {
  const md = conversationToMarkdown(chat([{
    type: 'text',
    text: 'Two sources agree.',
    citations: [
      { url: 'https://a.test', title: 'A', start_index: 0, end_index: 18 },
      { url: 'https://b.test', title: 'B', start_index: 0, end_index: 18 },
      { url: 'https://a.test', title: 'A again', start_index: 0, end_index: 18 },
    ],
  }]));
  assert.match(md, /\(\[A\]\(https:\/\/a\.test\), \[B\]\(https:\/\/b\.test\)\)/);
  assert.equal(md.match(/a\.test/g).length, 1, 'duplicate URL should appear once');
});

test('descending splice keeps earlier offsets correct', () => {
  const md = conversationToMarkdown(chat([{
    type: 'text',
    text: 'First claim. Second claim.',
    citations: [
      { url: 'https://one.test', title: 'One', start_index: 0, end_index: 12 },
      { url: 'https://two.test', title: 'Two', start_index: 13, end_index: 26 },
    ],
  }]));
  assert.match(md, /First claim\. \(\[One\]\(https:\/\/one\.test\)\)/);
  assert.match(md, /Second claim\. \(\[Two\]\(https:\/\/two\.test\)\)/);
});

test('code fences survive backticks in the content', () => {
  const md = conversationToMarkdown(chat([{
    type: 'tool_use',
    name: 'create_file',
    input: { path: 'a.md', file_text: 'Here is a fence:\n```js\nconst x = 1;\n```\ndone' },
  }]));
  const openings = md.match(/^````+/gm) || [];
  assert.ok(openings.length >= 2, 'should widen the fence past the inner ```');
  assert.match(md, /const x = 1;/);
});

test('tool result truncation reports how much was cut', () => {
  const md = conversationToMarkdown(chat([
    { type: 'tool_result', name: 'bash', content: [{ type: 'text', text: 'x'.repeat(5000) }] },
  ]), { maxToolResultChars: 100 });
  assert.match(md, /4,900 more characters truncated/);
});

test('maxToolResultChars 0 disables truncation', () => {
  const md = conversationToMarkdown(chat([
    { type: 'tool_result', name: 'bash', content: [{ type: 'text', text: 'y'.repeat(5000) }] },
  ]), { maxToolResultChars: 0 });
  assert.ok(!md.includes('truncated'));
  assert.ok(md.includes('y'.repeat(5000)));
});

test('thinking can be excluded', () => {
  const blocks = [{ type: 'thinking', thinking: 'secret reasoning' }, { type: 'text', text: 'answer' }];
  assert.match(conversationToMarkdown(chat(blocks)), /secret reasoning/);
  assert.ok(!conversationToMarkdown(chat(blocks), { includeThinking: false }).includes('secret reasoning'));
});

test('hidden thinking is always skipped', () => {
  const md = conversationToMarkdown(chat([{ type: 'thinking', thinking: 'nope', thinking_hidden: true }]));
  assert.ok(!md.includes('nope'));
});

test('tools can be excluded entirely', () => {
  const md = conversationToMarkdown(chat([
    { type: 'tool_use', name: 'bash_tool', input: { command: 'rm -rf /' } },
    { type: 'tool_result', name: 'bash_tool', content: [{ type: 'text', text: 'output' }] },
    { type: 'text', text: 'done' },
  ]), { includeTools: false });
  assert.ok(!md.includes('rm -rf'));
  assert.ok(!md.includes('output'));
  assert.match(md, /done/);
});

test('search results stay as clickable links, not fenced text', () => {
  const md = conversationToMarkdown(chat([{
    type: 'tool_result',
    name: 'web_search',
    content: [{ type: 'knowledge', title: 'A page', url: 'https://found.test/x' }],
  }]));
  assert.match(md, /- \[A page\]\(https:\/\/found\.test\/x\)/);
  assert.ok(!/```\n- \[A page\]/.test(md), 'link list should not be fenced');
});

test('falls back to the flat text field when content is empty', () => {
  const md = conversationToMarkdown({
    name: 'T',
    chat_messages: [{ sender: 'human', content: [], text: 'legacy body' }],
  });
  assert.match(md, /legacy body/);
});

test('attachments and files are listed', () => {
  const md = conversationToMarkdown({
    name: 'T',
    chat_messages: [{ sender: 'human', content: [{ type: 'text', text: 'see this' }], files: [{ file_name: 'casa.glb', size_bytes: 2048 }] }],
  });
  assert.match(md, /📎 `casa\.glb`/);
  assert.match(md, /2,048 bytes/);
});

test('multi-paragraph summary is fully quoted', () => {
  const md = conversationToMarkdown({ name: 'T', summary: 'Line one\n\nLine two', chat_messages: [] });
  assert.match(md, /> Line one/);
  assert.match(md, /> Line two/);
});

test('code events: tool results fold into the assistant turn', () => {
  const turns = normaliseEvents([
    { payload: { message: { role: 'user', content: 'do it' } } },
    { payload: { message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] } } },
    { payload: { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a.txt' }] } } },
  ]);
  assert.deepEqual(turns.map((t) => t.role), ['user', 'assistant', 'assistant']);
});

test('code events: non-message events are ignored', () => {
  const turns = normaliseEvents([
    { event_type: 'control_request', payload: { type: 'control_request' } },
    { event_type: 'result', payload: { type: 'result', duration_ms: 5 } },
    { payload: { message: { role: 'user', content: 'hi' } } },
  ]);
  assert.equal(turns.length, 1);
});

test('code session fixture converts to the expected turns', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/code-session.json', import.meta.url), 'utf8'));
  const md = sessionToMarkdown(fixture.session, fixture.events);
  assert.equal((md.match(/^## 👤 User$/gm) || []).length, 2);
  assert.equal((md.match(/^## 🤖 Claude$/gm) || []).length, 2);
  assert.match(md, /⚠️ Result \(error\)/);
  assert.match(md, /```diff/);
  assert.ok(!md.includes('control_request'));
});

test('slugify handles accents and punctuation', () => {
  assert.equal(slugify('Generare electricitate din izvoraș mic'), 'generare-electricitate-din-izvoras-mic');
  assert.equal(slugify(''), 'claude-conversation');
});

console.log(`${passed} passed, ${failures.length} failed`);
for (const f of failures) console.error('  ✗ ' + f);
process.exit(failures.length ? 1 : 0);
