import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM, type DOMWindow } from 'jsdom';
import { extractLocalArticle, localDocument } from '../src/index';

const root = 'file:///private/notes/';
const image = (window: DOMWindow, bytes: string) => ({
  ok: true,
  blob: async () => new window.Blob([bytes], { type: 'image/png' }),
} as Response);

test('saves local JSON as literal code, including comments, indentation and HTML-like strings', async () => {
  const { window } = new JSDOM();
  try {
    const file = localDocument(`${root}物模型-v1.JSON?view=1#top`);
    const source = '{\n  // 坐标点\n  "urn": "<设备> & </code><img src=private.png>",\n  "id": 9007199254740993\n}\n';
    const article = await extractLocalArticle(window.document, file, source, async () => {
      throw new Error('Unexpected file read');
    });
    assert.equal(article.title, '物模型-v1.JSON');
    assert.equal(article.originalContent, article.readableContent);
    assert.doesNotMatch(JSON.stringify(article), /file:\/\/|\/private\/notes\//);
    const body = JSDOM.fragment(article.readableContent);
    assert.equal(body.querySelector('article > pre > code.language-json')?.textContent, source);
    assert.equal(body.querySelector('img'), null);
  } finally {
    window.close();
  }
});

test('treats other file names as plain text without interpreting markup or front matter', async () => {
  const { window } = new JSDOM();
  try {
    const source = '---\ntitle: Ignored\n---\n\t<script>alert(1)</script>\n**literal**';
    for (const name of ['main.ts', 'events.log', '报表.csv', 'config.yaml', 'README', '.env', 'a.custom']) {
      const file = localDocument(`${root}${name}`);
      const article = await extractLocalArticle(window.document, file, source, fetch);
      assert.equal(article.title, name);
      const body = JSDOM.fragment(article.readableContent);
      assert.equal(body.querySelector('pre > code')?.textContent, source);
      assert.equal(body.querySelector('script, strong'), null);
    }
    await assert.rejects(extractLocalArticle(window.document, localDocument(`${root}empty.txt`), '  \n', fetch), /no readable content/);
  } finally {
    window.close();
  }
});

test('renders local Markdown with its images and identifies re-saves by path', async () => {
  const { window } = new JSDOM();
  try {
    const file = localDocument(`${root}%E7%AC%94%E8%AE%B0.md?view=1#heading`);
    const markdown = '# 笔记\n\nA **local** article.\n\n![Photo](./images/photo.png)\n\n[Other](private.html)';
    const article = await extractLocalArticle(window.document, file, markdown, async url => {
      assert.equal(url, `${root}images/photo.png`);
      return image(window, 'local bytes');
    });
    assert.match(article.url, /^minicc-local:[a-f0-9]{64}\/%E7%AC%94%E8%AE%B0\.md$/);
    assert.equal(article.title, '笔记');
    assert.match(article.readableContent, /<strong>local<\/strong>/);
    assert.match(article.readableContent, /src="data:image\/png;base64,bG9jYWwgYnl0ZXM="/);
    assert.doesNotMatch(JSON.stringify(article), /file:\/\/|\/private\/notes\/|private\.html/);
    const updated = await extractLocalArticle(window.document, localDocument(file.url.href), '# Updated', async () => {
      throw new Error('Unexpected file read');
    });
    assert.equal(updated.url, article.url);
    assert.equal(updated.title, 'Updated');
  } finally {
    window.close();
  }
});

test('imports Markdown front matter using the preferred fields and keeps it out of the HTML', async () => {
  const { window } = new JSDOM();
  try {
    const source = [
      '\uFEFF---', 'name: Alias', 'title: "Imported: title"', 'author: Mei', 'created: 2025-04-12 09:30:00+08:00',
      'date: 2025-04-13', 'summary: Preferred summary', 'description: Description', 'excerpt: Excerpt',
      'url: file:///private/notes/source.md', 'tags:', '  - " 阅读 "', '  - 技术', '  - 阅读',
      '---', '# Body heading', '', 'Readable **body**.',
    ].join('\r\n');
    const article = await extractLocalArticle(window.document, localDocument(`${root}article.md`), source, fetch);
    assert.equal(article.title, 'Imported: title');
    assert.equal(article.author, 'Mei');
    assert.equal(article.createdAt, '2025-04-12T01:30:00.000Z');
    assert.equal(article.summary, 'Preferred summary');
    assert.deepEqual(article.tagNames, ['阅读', '技术']);
    assert.match(article.readableContent, /<h1>Body heading<\/h1>/);
    assert.doesNotMatch(article.originalContent + article.readableContent, /Preferred summary|source\.md|<hr>/);
    assert.match(article.url, /^minicc-local:[a-f0-9]{64}\/article\.md$/);
  } finally {
    window.close();
  }
});

test('uses fallback front matter fields and interprets a date-only value in local time', async () => {
  const { window } = new JSDOM();
  try {
    const source = '---\nname: Fallback title\ncreated: 2025-02-30\ndate: 2025-04-12\nsummary: " "\n' +
      'description: Fallback summary\nexcerpt: Other excerpt\ntags: [notes, notes, ""]\n---\nBody';
    const file = localDocument(`${root}article.markdown`);
    const article = await extractLocalArticle(window.document, file, source, fetch);
    assert.equal(article.title, 'Fallback title');
    assert.equal(article.summary, 'Fallback summary');
    assert.equal(article.createdAt, new Date(2025, 3, 12).toISOString());
    assert.deepEqual(article.tagNames, ['notes']);
    const excerpt = await extractLocalArticle(window.document, file, '---\nexcerpt: Only excerpt\n---\n# Heading', fetch);
    assert.equal(excerpt.summary, 'Only excerpt');
    assert.equal(excerpt.title, 'Heading');
    assert.equal(excerpt.createdAt, undefined);
  } finally {
    window.close();
  }
});

test('reports malformed front matter and keeps horizontal rules in ordinary Markdown', async () => {
  const { window } = new JSDOM();
  try {
    const file = localDocument(`${root}article.md`);
    const article = await extractLocalArticle(window.document, file, '---\n\n# Heading\n\nParagraph.\n\n---\n\nEnd.', fetch);
    assert.match(article.readableContent, /<hr>/);
    assert.match(article.readableContent, /Paragraph/);
    await assert.rejects(extractLocalArticle(window.document, file, '---\ntags: [unfinished\n---\nBody', fetch), /Invalid YAML front matter/);
  } finally {
    window.close();
  }
});

test('archives HTML images and reads each local image only once', async () => {
  const { window } = new JSDOM();
  try {
    const file = localDocument(`${root}article.html`);
    const body = `<picture><source srcset="private.png 1x"><img src="one.png" alt="Photo" onerror="alert(1)"></picture>
      <img src="one.png"><img src="two.png"><img src="https://example.com/photo.png">
      <script>example()</script><a href="file:///private/other.html">Link</a>`;
    const reads: string[] = [];
    const article = await extractLocalArticle(window.document, file, { body, title: '', baseUrl: file.url.href }, async url => {
      reads.push(String(url));
      return image(window, String(url).endsWith('one.png') ? 'one' : 'two');
    });
    assert.deepEqual(reads, [`${root}one.png`, `${root}two.png`]);
    assert.equal(article.title, 'article.html');
    assert.match(article.readableContent, /data:image\/png;base64,b25l/);
    assert.match(article.readableContent, /data:image\/png;base64,dHdv/);
    assert.match(article.readableContent, /https:\/\/example\.com\/photo\.png/);
    assert.doesNotMatch(JSON.stringify(article), /file:\/\/|\/private\/|onerror|example\(\)|minicc\.invalid|srcset/);
  } finally {
    window.close();
  }
});

test('reports unreadable local images and rejects non-file URLs and directories', async () => {
  const { window } = new JSDOM();
  try {
    for (const url of [root, `${root}a%2Fb.txt`, 'https://example.com/file.txt']) {
      assert.throws(() => localDocument(url), /Open a local file/);
    }
    const file = localDocument(`${root}article.markdown`);
    await assert.rejects(extractLocalArticle(window.document, file, '![Missing](missing.png)', async () =>
      new Response(null, { status: 404 })), /Could not read local image missing\.png/);
  } finally {
    window.close();
  }
});
