# Claude Conversation Exporter

Export a whole Claude conversation — a **claude.ai chat** or a **Claude Code session** — as one
markdown file, with citation links, thinking, tool calls and attachments intact.

Ships as a bookmarklet (one click, nothing to install) and as a Chrome extension
(adds a download button and export options).

## The problem

Two things were broken:

1. **The transcript is virtualised.** claude.ai and Claude Code only keep the handful of turns
   currently on screen in the DOM — on a 24-message conversation the page holds about five of them,
   and the indices jump straight from `3` to `21`. Anything that walks the DOM therefore copies a
   fraction of the conversation and silently looks like it worked.
2. **The built-in "Download markdown" strips citations.** Web-search sources render as pills in the
   UI and vanish from the export, so `[label](url)` references are lost.

## The fix

Read the conversation from Claude's own API instead of the page, so virtualisation is irrelevant:

| Surface | Endpoint |
| --- | --- |
| claude.ai chat | `/api/organizations/{org}/chat_conversations/{uuid}?tree=True&rendering_mode=messages` |
| Claude Code | `/v1/code/sessions/{id}` and `/v1/code/sessions/{id}/events` (paginated, `anthropic-version` header required) |

Both are same-origin on `claude.ai` and authenticate with the session cookie you already have, so
there is no token to configure. Citations carry `start_index`/`end_index` offsets into the message
text, which is what makes it possible to splice the links back exactly where they belong.

## Install

**Bookmarklet** — open the [hosted page](https://claude-booklet.pages.dev) (or `index.html` locally),
drag the green button to your bookmarks bar, then click it on any conversation.

**Chrome extension** — open `chrome://extensions`, enable Developer mode, click *Load unpacked* and
choose the `extension/` folder. Click the toolbar icon, or press <kbd>Cmd/Ctrl+Shift+E</kbd>.

## What you get

- Every turn, as `## 👤 User` / `## 🤖 Claude`
- Thinking blocks, collapsed in `<details>`
- Tool calls rendered by kind: files as code blocks with the right language, edits as diffs,
  commands as bash, search results as link lists
- Tool results, collapsed, with errors marked and truncation reported
- Web-search citations spliced back in as real `[title](url)` links
- Attachments and generated files listed
- Fences widened automatically so embedded code blocks don't break the output

The extension can toggle thinking, tool calls, tool results, timestamps and truncation.

## Development

```bash
node tools/test.mjs                     # converter unit tests
node tools/build-bookmarklet.mjs        # rebuild the bookmarklet in index.html
node tools/test-bookmarklet.mjs dump.json   # run the built bundle against a real dump
node tools/convert-cli.mjs dump.json out.md [--full] [--no-thinking] [--no-tools]
```

`extension/lib/convert.js` and `extension/lib/api.js` are the single source of truth — the
bookmarklet is generated from them by the build script, so the two paths cannot drift.

To grab a dump for offline work, run this in the console on a conversation:

```js
const org = (await (await fetch('/api/organizations')).json())[0].uuid;
const id = location.pathname.split('/').pop();
await (await fetch(`/api/organizations/${org}/chat_conversations/${id}?tree=True&rendering_mode=messages&render_all_tools=true`)).json();
```

## License

MIT
