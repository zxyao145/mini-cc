import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM, type DOMWindow } from 'jsdom';
import { extractLocalArticle, localDocument } from '../src/index';

const root = 'file:///private/notes/';
const image = (window: DOMWindow, bytes: string) => ({
  ok: true,
  blob: async () => new window.Blob([bytes], { type: 'image/png' }),
} as Response);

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

test('reports unreadable local images and unsupported file types', async () => {
  const { window } = new JSDOM();
  try {
    assert.throws(() => localDocument(`${root}article.pdf`), /Only local HTML and Markdown/);
    const file = localDocument(`${root}article.markdown`);
    await assert.rejects(extractLocalArticle(window.document, file, '![Missing](missing.png)', async () =>
      new Response(null, { status: 404 })), /Could not read local image missing\.png/);
  } finally {
    window.close();
  }
});
