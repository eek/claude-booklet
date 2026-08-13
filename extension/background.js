import { parseTarget, fetchTarget } from './lib/api.js';
import { conversationToMarkdown, sessionToMarkdown, slugify } from './lib/convert.js';

const DEFAULT_SETTINGS = {
  includeThinking: true,
  includeTools: true,
  includeToolResults: true,
  fullToolOutput: false,
  includeTimestamps: false,
};

export async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...stored };
}

function toOptions(settings, sourceUrl) {
  return {
    includeThinking: settings.includeThinking,
    includeTools: settings.includeTools,
    includeToolResults: settings.includeToolResults,
    includeTimestamps: settings.includeTimestamps,
    maxToolResultChars: settings.fullToolOutput ? 0 : 2000,
    maxToolInputChars: settings.fullToolOutput ? 0 : 4000,
    sourceUrl,
  };
}

/** Fetches the active conversation and renders it to markdown. */
async function buildMarkdown(tabUrl, onProgress) {
  const target = parseTarget(tabUrl);
  if (!target) throw new Error('Open a claude.ai conversation or a Claude Code session first.');

  const settings = await getSettings();
  const data = await fetchTarget(target, onProgress);
  const options = toOptions(settings, target.url);

  onProgress?.('Converting…');
  const markdown = data.kind === 'chat'
    ? conversationToMarkdown(data.conversation, options)
    : sessionToMarkdown(data.session, data.events, options);

  return { markdown, filename: `${slugify(data.name)}.md`, name: data.name };
}

/**
 * chrome.downloads is used rather than an in-page anchor because claude.ai
 * blocks page-initiated downloads on some routes.
 *
 * Service workers have no URL.createObjectURL, so this encodes a data: URL.
 * Percent-encoding roughly triples the size, so the popup does its own
 * blob-based download for anything large — see popup.js.
 */
async function download(markdown, filename) {
  const url = `data:text/markdown;charset=utf-8,${encodeURIComponent(markdown)}`;
  return chrome.downloads.download({ url, filename, saveAs: false });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      if (message.type === 'export') {
        const notify = (status) => chrome.runtime.sendMessage({ type: 'progress', status }).catch(() => {});
        const { markdown, filename, name } = await buildMarkdown(message.url, notify);
        // The popup saves the file itself so it can use a blob URL; only the
        // keyboard shortcut (no popup open) downloads from here.
        sendResponse({ ok: true, markdown, filename, name, chars: markdown.length });
        return;
      }
      if (message.type === 'settings') {
        sendResponse({ ok: true, settings: await getSettings() });
        return;
      }
      sendResponse({ ok: false, error: `Unknown message: ${message.type}` });
    } catch (error) {
      sendResponse({ ok: false, error: error?.message || String(error) });
    }
  })();
  return true; // keep the channel open for the async reply
});

chrome.commands?.onCommand.addListener(async (command) => {
  if (command !== 'export-markdown') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) return;
  try {
    const { markdown, filename } = await buildMarkdown(tab.url);
    await download(markdown, filename);
  } catch (error) {
    console.error('[claude-exporter]', error);
  }
});
