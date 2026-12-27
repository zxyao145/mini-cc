import createDOMPurify from 'dompurify';
import { marked } from 'marked';
import { readMarkdownFrontMatter, type MarkdownDocument } from './markdown-front-matter';
import { ARTICLE_LIMITS, type ArticlePage } from './types';

export interface LocalDocument {
  url: URL;
  name: string;
  format: 'html' | 'markdown' | 'text';
}

export interface LocalHtml {
  body: string;
  title: string;
  baseUrl: string;
}

export function localDocument(rawUrl: string): LocalDocument {
  const url = new URL(rawUrl);
  const name = decodeURIComponent(url.pathname.split('/').at(-1) ?? '');
  if (url.protocol !== 'file:' || !name || name.includes('/') || name.includes('\\')) {
    throw new Error('Open a local file to save it.');
  }

  url.hash = '';
  url.search = '';
  const format = /\.html?$/i.test(name) ? 'html' : /\.(md|markdown)$/i.test(name) ? 'markdown' : 'text';
  return { url, name, format };
}

function resolveUrl(value: string, baseUrl: string): URL | undefined {
  try {
    return value.trim() ? new URL(value, baseUrl) : undefined;
  } catch {
    return undefined;
  }
}

async function imageDataUrl(url: string, fetchFile: typeof fetch, view: Window & typeof globalThis): Promise<string> {
  const fileName = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? '');
  const response = await fetchFile(url).catch(() => undefined);
  if (!response?.ok) throw new Error(`Could not read local image ${fileName}.`);
  const blob = await response.blob();
  if (!blob.type.startsWith('image/')) throw new Error(`Unsupported local image ${fileName}.`);

  return new Promise<string>((resolve, reject) => {
    const reader = new view.FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error(`Could not read local image ${fileName}.`));
    reader.readAsDataURL(blob);
  });
}

export async function extractLocalArticle(
  document: Document,
  file: LocalDocument,
  source: LocalHtml | string,
  fetchFile: typeof fetch,
): Promise<ArticlePage> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(file.url.href));
  const hex = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  const url = `minicc-local:${hex}/${encodeURIComponent(file.name)}`;
  if (url.length > ARTICLE_LIMITS.url) throw new Error('This file name is too long to save.');

  if (file.format === 'text' && typeof source === 'string') {
    if (!source.trim()) throw new Error('This local file has no readable content.');
    const code = document.createElement('code');
    if (/\.jsonc?$/i.test(file.name)) code.className = 'language-json';
    code.textContent = source;
    const body = `<article><pre>${code.outerHTML}</pre></article>`;
    return {
      kind: 'article', url, title: file.name.slice(0, ARTICLE_LIMITS.title),
      originalContent: body, readableContent: body,
    };
  }

  const markdown = typeof source === 'string';
  const content: MarkdownDocument = markdown ? readMarkdownFrontMatter(source) : source;
  const html = markdown ? marked.parse(content.body, { async: false }) : content.body;
  const baseUrl = markdown ? file.url.href : source.baseUrl;
  const view = document.defaultView!;
  const purifier = createDOMPurify(view);
  const localImages = new Map<string, string>();
  const marker = `https://minicc.invalid/${crypto.randomUUID()}/`;

  function imageUrl(raw: string): string {
    const resolved = resolveUrl(raw, baseUrl);
    if (resolved?.protocol === 'file:') {
      const placeholder = `${marker}${localImages.size}`;
      localImages.set(placeholder, resolved.href);
      return placeholder;
    }
    return resolved && (resolved.protocol === 'http:' || resolved.protocol === 'https:' || /^data:image\//i.test(resolved.href))
      ? resolved.href : '';
  }

  purifier.addHook('uponSanitizeAttribute', (node, attribute) => {
    const { attrName, attrValue } = attribute;
    if (node.nodeName === 'IMG' && attrName === 'src') {
      attribute.attrValue = imageUrl(attrValue);
      attribute.keepAttr = !!attribute.attrValue;
    } else if (['href', 'src', 'poster', 'cite', 'xlink:href', 'action', 'formaction'].includes(attrName)) {
      if (attrValue.startsWith('#')) return;
      const resolved = resolveUrl(attrValue, baseUrl);
      if (!resolved || resolved.protocol === 'file:') attribute.keepAttr = false;
      else attribute.attrValue = resolved.href;
    }
  });

  const body = document.createElement('template');
  body.content.append(purifier.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ['style', 'form', 'template'],
    FORBID_ATTR: ['style', 'ping', 'srcset'],
    ALLOW_DATA_ATTR: false,
  }));

  const title = content.title?.trim() ||
    body.content.querySelector('h1')?.textContent?.trim() || file.name;
  if (!body.content.textContent?.trim() && !body.content.querySelector('img[src]')) {
    throw new Error('This local file has no readable content.');
  }

  const images = Array.from(body.content.querySelectorAll('img[src]')).flatMap(image => {
    const resource = localImages.get(image.getAttribute('src') ?? '');
    if (!resource) return [];
    image.removeAttribute('src');
    return [{ image, resource }];
  });
  // Keep paths private and store local image bytes only in the readable body.
  const originalContent = `<article>${body.innerHTML}</article>`;
  const embedded = new Map<string, string>();
  for (const { image, resource } of images) {
    const dataUrl = embedded.get(resource) ?? await imageDataUrl(resource, fetchFile, view);
    embedded.set(resource, dataUrl);
    image.setAttribute('src', dataUrl);
  }

  return {
    kind: 'article', url, title: title.slice(0, ARTICLE_LIMITS.title), originalContent,
    readableContent: `<article>${body.innerHTML}</article>`,
    author: content.author?.slice(0, ARTICLE_LIMITS.author),
    summary: content.summary?.slice(0, ARTICLE_LIMITS.summary),
    createdAt: content.createdAt,
    tagNames: content.tagNames,
  };
}
