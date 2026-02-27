# Claude Markdown Copier

A bookmarklet that copies the markdown from Claude's markdown artifacts — with all link references preserved.

## The problem

Claude's built-in "Download markdown" button strips the citation link references (the `[Source](url)` pills) from the exported file. If your artifact has web search citations, you lose all of them.

## The solution

This bookmarklet walks the rendered DOM of a Claude markdown artifact and converts it back to proper markdown, keeping every `[label](url)` link intact.

## Usage

1. Visit the [hosted page](https://claude-booklet.pages.dev) (or open `index.html` locally)
2. Drag the **Copy Claude MD** button to your bookmarks bar
3. Open a Claude conversation that has a markdown artifact
4. Click the bookmarklet — the markdown is copied to your clipboard with all links

## What it handles

- Headings, bold, italic, inline code
- Code blocks with language hints
- Ordered and unordered lists
- Tables
- Blockquotes, horizontal rules
- Images
- Claude's citation pill links → `[label](url)`

## Run locally

Just open `index.html` in a browser — it's a single self-contained file.

## License

MIT
