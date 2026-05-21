# Claude Markdown Copier

A bookmarklet that copies Claude markdown — either an open artifact, or a full conversation — with all link references preserved.

## The problem

Claude's built-in "Download markdown" button strips the citation link references (the `[Source](url)` pills) from the exported file. If your artifact has web search citations, you lose all of them. There's also no one-click way to export an entire conversation.

## The solution

This bookmarklet walks the rendered DOM and converts it back to proper markdown:

- If a markdown artifact panel is open, it copies the artifact (with every `[label](url)` link intact).
- Otherwise, it walks every **User** / **Claude** turn in the conversation and stitches them together as a markdown document, prefixed with the chat title.

## Usage

1. Visit the [hosted page](https://claude-booklet.pages.dev) (or open `index.html` locally)
2. Drag the **Copy Claude MD** button to your bookmarks bar
3. Open a Claude markdown artifact *or* any conversation
4. Click the bookmarklet — markdown is copied to your clipboard

## What it handles

- Headings, bold, italic, inline code
- Code blocks with language hints
- Ordered and unordered lists
- Tables
- Blockquotes, horizontal rules
- Images
- Claude's citation pill links → `[label](url)`
- Full conversations: chat title as `# Title`, then alternating `## User` / `## Claude` sections

## Run locally

Just open `index.html` in a browser — it's a single self-contained file.

## License

MIT
