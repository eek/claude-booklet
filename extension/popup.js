import { parseTarget } from './lib/api.js';

const SETTING_IDS = [
  'includeThinking',
  'includeTools',
  'includeToolResults',
  'fullToolOutput',
  'includeTimestamps',
];

const statusEl = document.getElementById('status');
const targetEl = document.getElementById('target');
const downloadBtn = document.getElementById('download');
const copyBtn = document.getElementById('copy');

let activeTab = null;

function setStatus(text, kind = '') {
  statusEl.textContent = text;
  statusEl.className = `status ${kind}`.trim();
}

function setBusy(busy) {
  downloadBtn.disabled = busy;
  copyBtn.disabled = busy;
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'progress') setStatus(message.status);
});

async function init() {
  const settings = await chrome.runtime.sendMessage({ type: 'settings' });
  for (const id of SETTING_IDS) {
    const input = document.getElementById(id);
    input.checked = Boolean(settings?.settings?.[id]);
    input.addEventListener('change', () => chrome.storage.sync.set({ [id]: input.checked }));
  }

  [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const target = activeTab?.url ? parseTarget(activeTab.url) : null;

  if (!target) {
    targetEl.innerHTML = 'Open a <strong>claude.ai</strong> conversation or a <strong>Claude Code</strong> session, then click again.';
    setBusy(true);
    return;
  }

  const label = target.kind === 'chat' ? 'Chat conversation' : 'Claude Code session';
  targetEl.innerHTML = `<strong>${label}</strong><br>${target.id}`;
}

async function run(action) {
  setBusy(true);
  setStatus('Working…');
  try {
    const response = await chrome.runtime.sendMessage({ type: 'export', action, url: activeTab.url });
    if (!response?.ok) throw new Error(response?.error || 'Export failed');

    if (action === 'copy') {
      await navigator.clipboard.writeText(response.markdown);
      setStatus(`Copied ${response.chars.toLocaleString()} characters.`, 'ok');
    } else {
      // Done here rather than in the service worker: a blob URL has no practical
      // size ceiling, while a data: URL grows by roughly 3x when encoded.
      const url = URL.createObjectURL(new Blob([response.markdown], { type: 'text/markdown' }));
      try {
        await chrome.downloads.download({ url, filename: response.filename, saveAs: false });
        setStatus(`Saved ${response.filename} (${response.chars.toLocaleString()} characters).`, 'ok');
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    }
  } catch (error) {
    setStatus(error?.message || String(error), 'err');
  } finally {
    setBusy(false);
  }
}

downloadBtn.addEventListener('click', () => run('download'));
copyBtn.addEventListener('click', () => run('copy'));

init();
