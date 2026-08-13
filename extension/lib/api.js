/**
 * Thin client for the two Claude web APIs that hold a full transcript.
 *
 * Both live on claude.ai and authenticate with the browser's existing session
 * cookie, so the extension only needs host access — no tokens, no login.
 *
 * Going through the API rather than the page is the whole point: the transcript
 * is virtualised, so at any moment the DOM holds only the handful of turns
 * currently on screen.
 */

const ORIGIN = 'https://claude.ai';
const CODE_HEADERS = { accept: 'application/json', 'anthropic-version': '2023-06-01' };
const EVENT_PAGE_LIMIT = 200;
const MAX_EVENT_PAGES = 200;

/** Works out what the active tab is showing. */
export function parseTarget(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.hostname !== 'claude.ai') return null;

  const chat = parsed.pathname.match(/^\/chat\/([0-9a-f-]{36})/i);
  if (chat) return { kind: 'chat', id: chat[1], url: `${ORIGIN}${parsed.pathname}` };

  const code = parsed.pathname.match(/^\/code\/(session_[A-Za-z0-9_-]+)/);
  if (code) return { kind: 'code', id: code[1], url: `${ORIGIN}${parsed.pathname}` };

  return null;
}

async function getJson(path, headers = { accept: 'application/json' }) {
  const response = await fetch(ORIGIN + path, { credentials: 'include', headers });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`${response.status} ${response.statusText} for ${path}${detail ? ` — ${detail.slice(0, 200)}` : ''}`);
  }
  return response.json();
}

export async function getOrganizationId() {
  const orgs = await getJson('/api/organizations');
  if (!Array.isArray(orgs) || !orgs.length) throw new Error('No organizations found — are you signed in to claude.ai?');
  // Prefer an org that can actually hold chats; fall back to the first.
  const chatOrg = orgs.find((o) => (o.capabilities || []).includes('chat'));
  return (chatOrg || orgs[0]).uuid;
}

export async function fetchConversation(conversationId, orgId) {
  const org = orgId || (await getOrganizationId());
  const query = 'tree=True&rendering_mode=messages&render_all_tools=true';
  return getJson(`/api/organizations/${org}/chat_conversations/${conversationId}?${query}`);
}

export async function fetchCodeSession(sessionId) {
  try {
    return await getJson(`/v1/code/sessions/${sessionId}`, CODE_HEADERS);
  } catch {
    return { id: sessionId };
  }
}

/**
 * Pulls every event for a Claude Code session.
 * The feed is paginated newest-first, so pages are collected and then reversed.
 */
export async function fetchCodeEvents(sessionId, onProgress) {
  const events = [];
  let cursor = null;
  let page = 0;

  do {
    const query = new URLSearchParams({ limit: String(EVENT_PAGE_LIMIT) });
    if (cursor) query.set('cursor', cursor);
    const body = await getJson(`/v1/code/sessions/${sessionId}/events?${query}`, CODE_HEADERS);
    const batch = body.data || body.events || [];
    events.push(...batch);
    cursor = body.next_cursor || null;
    page += 1;
    onProgress?.(events.length);
  } while (cursor && page < MAX_EVENT_PAGES);

  events.reverse();
  return events;
}

/** Fetches whatever the target is and returns raw payloads plus a display name. */
export async function fetchTarget(target, onProgress) {
  if (target.kind === 'chat') {
    onProgress?.('Fetching conversation…');
    const conversation = await fetchConversation(target.id);
    return { kind: 'chat', conversation, name: conversation.name };
  }

  onProgress?.('Fetching session…');
  const session = await fetchCodeSession(target.id);
  const events = await fetchCodeEvents(target.id, (n) => onProgress?.(`Fetched ${n} events…`));
  return { kind: 'code', session, events, name: session.name || session.title || target.id };
}
