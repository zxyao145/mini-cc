# MiniCC Chrome Extension

A Chrome extension for saving articles and links to your MiniCC read-later application.

## Features

- Extract the loaded page with `@minicc/content-handler`, which applies site-specific rules to a cloned DOM before Readability
- Sanitize readable HTML with DOMPurify and preserve the original HTML archive
- Save articles to MiniCC via REST API
- Save video pages and other pages without a readable article as links with available metadata
- Copy Markdown with YAML front matter to the clipboard
- Configurable API endpoint
- Clean, modern interface
- TypeScript + SCSS + pnpm workflow

## Installation

1. Install the workspace dependencies from the repository root.

   ```bash
   pnpm install --frozen-lockfile
   ```

2. Build the extension from the repository root.

   ```bash
   pnpm build:ext
   ```

   The build fetches the Chrome manifest schema. With a Node.js version that supports it, set `NODE_USE_ENV_PROXY=1` when HTTPS requests use a proxy.

3. Load the extension in Chrome:
   - Open Chrome and go to `chrome://extensions/`
   - Enable "Developer mode"
   - Click "Load unpacked"
   - Select the `src/web-extension/dist` folder
   - After rebuilding, reload the extension and the article tab

## Development

After installing the workspace dependencies, run these commands from `src/web-extension`.

- `pnpm dev` - Watch mode for development
- `pnpm build` - Build for production
- `pnpm lint` - Run ESLint
- `pnpm typecheck` - Check TypeScript
- `pnpm test` - Run popup, background and clipboard tests

Run the extraction tests in [the SDK package](../content-handler/README.md).

## Usage

1. Open the MiniCC extension on a webpage.
2. Click **Save Article** or **Save Link**. The detected page type is highlighted as the suggestion; **Save Article** is unavailable when the page has no readable content. Use the gear icon in the top-right corner to configure the API URL and a key from the MiniCC account page.
3. Click **Copy Markdown** to copy the page to your clipboard. Markdown extraction runs synchronously on the loaded page.

The YouTube preview uses oEmbed to fill in the title, channel and thumbnail when available. Re-saving an existing article refreshes its metadata and replaces a changed body while preserving tags, notes and library state.

### Local files

Open MiniCC's details at `chrome://extensions/` and turn on **Allow access to file URLs**. Open the file in Chrome and choose **Save Article**. MiniCC sends the file contents, file name and a hash of the path to your configured API. Re-saving the same path updates the existing article.

MiniCC renders HTML (`.html`, `.htm`) and Markdown (`.md`, `.markdown`) as articles and embeds local images in the readable body. For responsive HTML images, MiniCC saves the version Chrome displays. Missing or unreadable images are reported by file name so you can fix the reference and retry.

Other text files, including source code, logs and files without an extension, are saved as preformatted text. The reader highlights JSON and JSONC while preserving comments and indentation. Use UTF-8 or UTF-16 with a byte order mark. Binary files and directories are unsupported.

The extension needs an open file tab. If Chrome downloads a CSV or YAML file automatically, open a copy with a `.txt` extension.

For Markdown, a YAML front matter block between `---` lines supplies the title (`title` or `name`), author, summary (`summary`, `description`, or `excerpt`), creation time (`created` or `date`), and tags. A date without a time uses midnight in the browser's time zone. Re-saving applies a valid imported creation time and merges the YAML tag list with existing tags and `LocalFile`.

## Configuration

The default API URL is `http://localhost:5000` (Compose/nginx). For the current manual local setup, use `http://localhost:5001`. Do not append `/api`.

The background worker reads the API key from extension storage and sends it in `X-Api-Key`; the content script only extracts the page. Image proxy signing stays on the server. The website provides reading and management, with no URL collection form.

## API Endpoints

The extension sends POST requests to `/api/articles/content` with the following payload:

```json
{
  "url": "https://example.com",
  "title": "Article Title",
  "originalContent": "<html>Original page HTML...</html>",
  "readableContent": "<article>Sanitized article HTML...</article>",
  "author": "Author Name",
  "summary": "Article summary",
  "imageUrl": "https://example.com/cover.jpg"
}
```

For links, `POST /api/articles/link` requires `url` and `title` and accepts `author`, `summary`, and `imageUrl`.
