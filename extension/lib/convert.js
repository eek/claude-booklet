/**
 * Converts Claude conversation JSON into markdown.
 *
 * Two input shapes are supported:
 *   - claude.ai chat: /api/organizations/{org}/chat_conversations/{uuid}
 *   - Claude Code:    /v1/sessions/{id} + /v1/sessions/{id}/events
 *
 * Both normalise to the same internal turn list, so the markdown writer is shared.
 */

export const DEFAULT_OPTIONS = {
  includeThinking: true,
  includeTools: true,
  includeToolResults: true,
  maxToolResultChars: 2000,
  maxToolInputChars: 4000,
  includeTimestamps: false,
  citationStyle: 'inline', // 'inline' | 'footnote' | 'none'
};

const EXT_LANG = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
  ts: 'typescript', tsx: 'tsx', py: 'python', rb: 'ruby', go: 'go',
  rs: 'rust', java: 'java', c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp',
  cs: 'csharp', php: 'php', swift: 'swift', kt: 'kotlin', scala: 'scala',
  sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash', ps1: 'powershell',
  sql: 'sql', html: 'html', htm: 'html', css: 'css', scss: 'scss',
  json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml', xml: 'xml',
  md: 'markdown', markdown: 'markdown', csv: 'csv', tsv: 'tsv',
  dockerfile: 'dockerfile', makefile: 'makefile', r: 'r', lua: 'lua',
  vim: 'vim', diff: 'diff', patch: 'diff', ini: 'ini', env: 'bash',
};

function langForPath(path) {
  if (!path) return '';
  const base = String(path).split('/').pop().toLowerCase();
  if (base === 'dockerfile') return 'dockerfile';
  if (base === 'makefile') return 'makefile';
  const ext = base.includes('.') ? base.split('.').pop() : '';
  return EXT_LANG[ext] || '';
}

/**
 * Wraps content in a fence long enough to survive backticks inside it,
 * so embedded markdown/code blocks do not terminate the fence early.
 */
function fence(content, lang = '') {
  const text = String(content ?? '');
  let longest = 0;
  for (const run of text.match(/`+/g) || []) longest = Math.max(longest, run.length);
  const ticks = '`'.repeat(Math.max(3, longest + 1));
  return `${ticks}${lang}\n${text}\n${ticks}`;
}

function truncate(text, limit) {
  const s = String(text ?? '');
  if (!limit || s.length <= limit) return s;
  const omitted = s.length - limit;
  return `${s.slice(0, limit)}\n… [${omitted.toLocaleString()} more characters truncated]`;
}

function stringifyToolContent(content) {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return JSON.stringify(content, null, 2);

  const parts = [];
  for (const block of content) {
    if (block == null) continue;
    if (typeof block === 'string') { parts.push(block); continue; }
    switch (block.type) {
      case 'text':
        parts.push(block.text ?? '');
        break;
      case 'knowledge': {
        // A web_search hit.
        const title = block.title || block.url || 'result';
        parts.push(block.url ? `- [${title}](${block.url})` : `- ${title}`);
        break;
      }
      case 'image':
        parts.push(`_[image${block.file_uuid ? ` ${block.file_uuid}` : ''}]_`);
        break;
      case 'local_resource':
        parts.push(`- \`${block.file_path || block.name || 'file'}\`${block.mime_type ? ` (${block.mime_type})` : ''}`);
        break;
      default:
        parts.push(JSON.stringify(block, null, 2));
    }
  }
  return parts.join('\n');
}

/**
 * Splices citation links back into the body text.
 *
 * Claude's own markdown export drops these, which is the reason this tool exists.
 * Citations carry [start_index, end_index) offsets into the block text; inserting
 * from the end backwards keeps the earlier offsets valid.
 */
function applyCitations(text, citations, style) {
  if (!citations?.length || style === 'none') return text;

  const byEnd = new Map();
  for (const c of citations) {
    if (!c?.url) continue;
    const end = Math.min(Math.max(Number(c.end_index) || 0, 0), text.length);
    if (!byEnd.has(end)) byEnd.set(end, []);
    byEnd.get(end).push(c);
  }
  if (!byEnd.size) return text;

  let out = text;
  const ends = [...byEnd.keys()].sort((a, b) => b - a);
  for (const end of ends) {
    const seen = new Set();
    const links = [];
    for (const c of byEnd.get(end)) {
      if (seen.has(c.url)) continue;
      seen.add(c.url);
      const label = (c.title || c.metadata?.site_name || c.metadata?.site_domain || c.url)
        .replace(/\s+/g, ' ')
        .replace(/[[\]]/g, '')
        .trim()
        .slice(0, 60);
      links.push(`[${label}](${c.url})`);
    }
    if (!links.length) continue;
    out = `${out.slice(0, end)} (${links.join(', ')})${out.slice(end)}`;
  }
  return out;
}

function formatThinking(text) {
  const body = String(text ?? '').trim();
  if (!body) return '';
  return [
    '<details>',
    '<summary>💭 Thinking</summary>',
    '',
    body.split('\n').map((l) => (l.trim() ? `> ${l}` : '>')).join('\n'),
    '',
    '</details>',
  ].join('\n');
}

function formatToolUse(block, opts) {
  const name = block.name || 'tool';
  const input = block.input || {};
  const lines = [`**🔧 ${name}**`];
  if (input.description) lines.push(`_${String(input.description).trim()}_`);

  // Tools whose payload is really a file or a command read far better as code
  // than as a JSON blob.
  if (typeof input.file_text === 'string') {
    if (input.path) lines.push(`\`${input.path}\``);
    lines.push(fence(truncate(input.file_text, opts.maxToolInputChars), langForPath(input.path)));
  } else if (typeof input.command === 'string') {
    lines.push(fence(truncate(input.command, opts.maxToolInputChars), 'bash'));
  } else if (typeof input.old_str === 'string' || typeof input.new_str === 'string') {
    if (input.path) lines.push(`\`${input.path}\``);
    const diff = [
      ...String(input.old_str ?? '').split('\n').map((l) => `- ${l}`),
      ...String(input.new_str ?? '').split('\n').map((l) => `+ ${l}`),
    ].join('\n');
    lines.push(fence(truncate(diff, opts.maxToolInputChars), 'diff'));
  } else if (typeof input.query === 'string') {
    lines.push(fence(input.query, ''));
  } else {
    const rest = { ...input };
    delete rest.description;
    if (Object.keys(rest).length) {
      lines.push(fence(truncate(JSON.stringify(rest, null, 2), opts.maxToolInputChars), 'json'));
    }
  }
  return lines.join('\n\n');
}

function formatToolResult(block, opts) {
  const body = stringifyToolContent(block.content).trim();
  if (!body) return '';
  const label = block.is_error ? '⚠️ Result (error)' : 'Result';
  // Search results are already markdown links; keep them unfenced so they stay clickable.
  const isLinkList = Array.isArray(block.content)
    && block.content.length > 0
    && block.content.every((b) => b?.type === 'knowledge' || b?.type === 'local_resource');
  const rendered = isLinkList
    ? truncate(body, opts.maxToolResultChars)
    : fence(truncate(body, opts.maxToolResultChars));
  return `<details>\n<summary>${label}</summary>\n\n${rendered}\n\n</details>`;
}

/** Renders one normalised turn's content blocks. */
function renderBlocks(blocks, opts) {
  const out = [];
  for (const block of blocks || []) {
    if (!block) continue;
    switch (block.type) {
      case 'text': {
        const text = applyCitations(String(block.text ?? ''), block.citations, opts.citationStyle);
        if (text.trim()) out.push(text.trim());
        break;
      }
      case 'thinking': {
        if (!opts.includeThinking) break;
        if (block.thinking_hidden || block.hidden) break;
        const t = formatThinking(block.thinking);
        if (t) out.push(t);
        break;
      }
      case 'tool_use': {
        if (!opts.includeTools) break;
        out.push(formatToolUse(block, opts));
        break;
      }
      case 'tool_result': {
        if (!opts.includeTools || !opts.includeToolResults) break;
        const r = formatToolResult(block, opts);
        if (r) out.push(r);
        break;
      }
      case 'image':
        out.push('_[image]_');
        break;
      default:
        break;
    }
  }
  return out.join('\n\n');
}

function renderAttachments(message) {
  const lines = [];
  for (const f of message.files || []) {
    lines.push(`- 📎 \`${f.file_name || f.path || f.uuid || 'file'}\``
      + (f.size_bytes ? ` (${Number(f.size_bytes).toLocaleString()} bytes)` : ''));
  }
  for (const a of message.attachments || []) {
    lines.push(`- 📎 \`${a.file_name || 'attachment'}\``
      + (a.file_size ? ` (${Number(a.file_size).toLocaleString()} bytes)` : ''));
    if (a.extracted_content) {
      lines.push('', fence(truncate(a.extracted_content, 4000), langForPath(a.file_name)));
    }
  }
  return lines.join('\n');
}

/** claude.ai chat conversation JSON -> markdown */
export function conversationToMarkdown(conv, options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const parts = [];

  const title = conv.name?.trim() || 'Claude conversation';
  parts.push(`# ${title}`);

  const meta = [];
  if (conv.uuid) meta.push(`**Conversation:** \`${conv.uuid}\``);
  if (options.sourceUrl) meta.push(`**URL:** ${options.sourceUrl}`);
  if (conv.model) meta.push(`**Model:** ${conv.model}`);
  if (conv.created_at) meta.push(`**Created:** ${conv.created_at}`);
  if (conv.updated_at) meta.push(`**Updated:** ${conv.updated_at}`);
  const messages = conv.chat_messages || [];
  meta.push(`**Messages:** ${messages.length}`);
  if (meta.length) parts.push(meta.join('  \n'));

  if (conv.summary?.trim()) {
    parts.push(conv.summary.trim().split('\n')
      .map((l) => (l.trim() ? `> ${l}` : '>'))
      .join('\n'));
  }

  parts.push('---');

  for (const message of messages) {
    const isUser = message.sender === 'human';
    const heading = isUser ? '## 👤 User' : '## 🤖 Claude';
    const stamp = opts.includeTimestamps && message.created_at ? ` _(${message.created_at})_` : '';
    parts.push(heading + stamp);

    let body = renderBlocks(message.content, opts);
    // Older messages may carry only the flat `text` field.
    if (!body.trim() && message.text?.trim()) body = message.text.trim();
    if (body.trim()) parts.push(body);

    const attach = renderAttachments(message);
    if (attach) parts.push(attach);
  }

  return `${parts.join('\n\n')}\n`;
}

/**
 * Claude Code session -> markdown.
 *
 * The events feed is a flat stream, so consecutive blocks from the same speaker
 * are merged into one turn to match the chat rendering.
 */
export function sessionToMarkdown(session, events, options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const turns = [];

  for (const event of normaliseEvents(events)) {
    const role = event.role;
    if (!role) continue;
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.content.push(...event.content);
    else turns.push({ role, content: [...event.content] });
  }

  const parts = [];
  const title = session?.name || session?.title || session?.summary || 'Claude Code session';
  parts.push(`# ${title}`);

  const meta = [];
  const sid = session?.id || session?.uuid || session?.session_id;
  if (sid) meta.push(`**Session:** \`${sid}\``);
  if (options.sourceUrl) meta.push(`**URL:** ${options.sourceUrl}`);
  if (session?.model) meta.push(`**Model:** ${session.model}`);
  const repo = session?.repository || session?.repo || session?.git_repo;
  if (repo) meta.push(`**Repo:** ${typeof repo === 'string' ? repo : (repo.full_name || repo.name || '')}`);
  if (session?.created_at) meta.push(`**Created:** ${session.created_at}`);
  meta.push(`**Turns:** ${turns.length}`);
  parts.push(meta.join('  \n'));
  parts.push('---');

  for (const turn of turns) {
    parts.push(turn.role === 'user' ? '## 👤 User' : '## 🤖 Claude');
    const body = renderBlocks(turn.content, opts);
    if (body.trim()) parts.push(body);
  }

  return `${parts.join('\n\n')}\n`;
}

/**
 * Normalises the Claude Code event feed into {role, content[]} records.
 * The feed nests Anthropic-style messages under a few different keys depending
 * on event type, so probe the known shapes rather than assuming one.
 */
export function normaliseEvents(events) {
  const list = Array.isArray(events)
    ? events
    : (events?.events || events?.data || events?.items || []);
  const out = [];

  for (const event of list) {
    if (!event || typeof event !== 'object') continue;
    const message = event.payload?.message || event.message || event.data?.message;
    if (!message || typeof message !== 'object') continue;

    const role = message.role;
    if (role !== 'user' && role !== 'assistant') continue;

    let content = message.content;
    if (typeof content === 'string') content = [{ type: 'text', text: content }];
    if (!Array.isArray(content) || !content.length) continue;

    const blocks = content.map((b) => {
      if (typeof b === 'string') return { type: 'text', text: b };
      if (b?.type === 'thinking' && typeof b.thinking !== 'string') {
        return { ...b, thinking: b.text ?? '' };
      }
      return b;
    });

    // The transcript sends tool results back as "user" events. Those are the
    // assistant's tool output, not something the person typed, so they belong
    // to the assistant turn.
    const onlyToolResults = blocks.every((b) => b?.type === 'tool_result');
    out.push({ role: role === 'user' && onlyToolResults ? 'assistant' : role, content: blocks });
  }
  return out;
}

export function slugify(text, fallback = 'claude-conversation') {
  const slug = String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || fallback;
}
