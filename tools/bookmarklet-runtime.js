/* Bookmarklet entry point. Appended after convert.js and api.js by build-bookmarklet.mjs. */

function el(tag, css, text) {
  const node = document.createElement(tag);
  if (css) node.style.cssText = css;
  if (text != null) node.textContent = text;
  return node;
}

const FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif';

function showToast(success, title, subtitle) {
  document.getElementById('__claude_md_toast')?.remove();

  const toast = el('div', 'position:fixed;bottom:2rem;left:50%;transform:translateX(-50%) translateY(calc(100% + 2rem));'
    + 'z-index:2147483647;display:flex;align-items:center;gap:.6rem;padding:.85rem 1.25rem;border-radius:12px;'
    + `font-family:${FONT};background:#171717;box-shadow:0 8px 32px rgba(0,0,0,.5);`
    + 'transition:transform .4s cubic-bezier(.16,1,.3,1),opacity .4s;opacity:0;pointer-events:none;'
    + `border:1px solid ${success ? 'rgba(52,211,153,.3)' : 'rgba(248,113,113,.3)'};`);
  toast.id = '__claude_md_toast';

  const colour = success ? 'linear-gradient(135deg,#34d399,#059669)' : 'linear-gradient(135deg,#f87171,#dc2626)';
  const badge = el('div', `width:22px;height:22px;border-radius:50%;background:${colour};flex-shrink:0`);

  const text = el('div');
  text.append(
    el('div', 'font-size:.875rem;font-weight:500;color:#e5e5e5', title),
    el('div', 'font-size:.75rem;color:#737373;margin-top:1px', subtitle),
  );
  toast.append(badge, text);
  document.body.appendChild(toast);

  requestAnimationFrame(() => requestAnimationFrame(() => {
    toast.style.transform = 'translateX(-50%) translateY(0)';
    toast.style.opacity = '1';
  }));
  return toast;
}

function dismiss(toast, delay = 3200) {
  setTimeout(() => {
    toast.style.transform = 'translateX(-50%) translateY(calc(100% + 2rem))';
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 500);
  }, delay);
}

/**
 * Last-resort UI when the browser refuses a scripted clipboard write.
 *
 * Fetching a long conversation takes seconds, and the click's user activation
 * can expire in that time — so this panel gives the person a fresh click to
 * copy or save with.
 */
function showPanel(markdown, filename, summary) {
  document.getElementById('__claude_md_panel')?.remove();

  const overlay = el('div', 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.6);'
    + `display:flex;align-items:center;justify-content:center;font-family:${FONT}`);
  overlay.id = '__claude_md_panel';

  const panel = el('div', 'width:min(720px,92vw);max-height:82vh;display:flex;flex-direction:column;gap:12px;'
    + 'padding:20px;border-radius:16px;background:#0f0f0f;border:1px solid #2a2a2a;box-shadow:0 24px 64px rgba(0,0,0,.6)');

  const heading = el('div', 'font-size:14px;font-weight:600;color:#34d399', 'Conversation ready');
  const note = el('div', 'font-size:12px;color:#737373', `${summary} — the browser blocked the automatic copy, so use a button below.`);

  const area = el('textarea', 'flex:1;min-height:220px;width:100%;padding:10px;border-radius:10px;resize:vertical;'
    + 'background:#000;color:#d4d4d4;border:1px solid #2a2a2a;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace');
  area.value = markdown;

  const row = el('div', 'display:flex;gap:8px;justify-content:flex-end');
  const button = (label, primary) => el('button', 'padding:8px 14px;border:0;border-radius:9px;cursor:pointer;'
    + `font:600 12.5px ${FONT};`
    + (primary ? 'background:linear-gradient(135deg,#059669,#047857);color:#fff'
      : 'background:#1a1a1a;color:#d4d4d4;box-shadow:inset 0 0 0 1px #2a2a2a'), label);

  const copyBtn = button('Copy', true);
  copyBtn.addEventListener('click', async () => {
    area.select();
    let ok = false;
    try {
      await navigator.clipboard.writeText(markdown);
      ok = true;
    } catch {
      ok = document.execCommand('copy');
    }
    copyBtn.textContent = ok ? 'Copied' : 'Press ⌘/Ctrl+C';
  });

  const saveBtn = button('Download .md');
  saveBtn.addEventListener('click', () => {
    const link = el('a');
    link.href = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown' }));
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  });

  const closeBtn = button('Close');
  closeBtn.addEventListener('click', () => overlay.remove());

  row.append(copyBtn, saveBtn, closeBtn);
  panel.append(heading, note, area, row);
  overlay.append(panel);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
  document.body.appendChild(overlay);
  area.focus();
  area.select();
}

const target = parseTarget(location.href);

if (!target) {
  dismiss(showToast(false, 'Nothing to copy', 'Open a claude.ai chat or a Claude Code session'));
} else {
  const progress = showToast(true, 'Exporting…', 'Fetching the full conversation');
  const setStatus = (status) => { progress.lastChild.lastChild.textContent = String(status || ''); };

  const build = (async () => {
    const data = await fetchTarget(target, setStatus);
    const options = { sourceUrl: target.url };
    return data.kind === 'chat'
      ? { markdown: conversationToMarkdown(data.conversation, options), name: data.name }
      : { markdown: sessionToMarkdown(data.session, data.events, options), name: data.name };
  })();

  // Started synchronously so the click's user activation still covers the write;
  // Chrome and Safari accept a pending promise inside a ClipboardItem.
  let eagerCopy = null;
  try {
    eagerCopy = navigator.clipboard.write([
      new ClipboardItem({ 'text/plain': build.then((r) => new Blob([r.markdown], { type: 'text/plain' })) }),
    ]);
  } catch {
    eagerCopy = null;
  }

  try {
    const { markdown, name } = await build;
    const turns = (markdown.match(/^## (👤 User|🤖 Claude)$/gm) || []).length;
    const summary = `${turns} turns, ${markdown.length.toLocaleString()} characters`;

    let copied = false;
    if (eagerCopy) copied = await eagerCopy.then(() => true, () => false);
    if (!copied) copied = await navigator.clipboard.writeText(markdown).then(() => true, () => false);

    progress.remove();
    if (copied) {
      dismiss(showToast(true, 'Conversation copied!', summary));
    } else {
      showPanel(markdown, `${slugify(name)}.md`, summary);
    }
  } catch (error) {
    eagerCopy?.catch(() => {});
    progress.remove();
    dismiss(showToast(false, 'Export failed', error?.message || String(error)), 6000);
  }
}
