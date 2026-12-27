import {
  assertHttpPageUrl, extractLocalArticle, localDocument, mergeOverrides, preHandleUrl,
  type ArticlePage, type ExtractedPage, type LocalHtml, type PageChoices,
} from '@minicc/content-handler';
import { copyText } from './clipboard';
import { DEFAULT_API_URL, type SavePageResponse } from './types';

type PageKind = ExtractedPage['kind'];
type PopupChoices = PageChoices | { suggested: 'article'; article: ArticlePage; link: null };
const PAGE_KINDS: PageKind[] = ['article', 'link'];
const SAVE_LABEL = { article: 'Article', link: 'Link' };
const FILE_ACCESS_SETTING = '“Allow access to file URLs” in the MiniCC extension settings, then reopen the popup.';

async function readLocalText(response: Response): Promise<string> {
  const unsupported = new Error('This file is not readable text. Open a text file to save it.');
  const type = response.headers.get('Content-Type') ?? '';
  if (/^(?:application\/pdf|image\/(?!svg\+xml)|audio\/|video\/|font\/)/i.test(type)) throw unsupported;

  const bytes = new Uint8Array(await response.arrayBuffer());
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw unsupported;
  }
  if (text.includes('\0') || text.startsWith('%PDF-')) throw unsupported;
  return text;
}

class PopupManager {
  private statusEl: HTMLElement;
  private saveButtons: Record<PageKind, HTMLButtonElement>;
  private copyMarkdownBtn: HTMLButtonElement;
  private settingsBtn: HTMLButtonElement;
  private settingsPanel: HTMLElement;
  private contentPreview: HTMLElement;
  private previewTitle: HTMLElement;
  private previewAuthor: HTMLElement;
  private previewUrl: HTMLElement;
  private apiUrlInput: HTMLInputElement;
  private apiAkInput: HTMLInputElement;
  private saveSettingsBtn: HTMLButtonElement;

  private apiUrl: string = DEFAULT_API_URL;
  private choices: PopupChoices | null = null;
  private ak: string = '';

  constructor() {
    this.statusEl = document.getElementById('status')!;
    this.saveButtons = {
      article: document.getElementById('save-article-btn') as HTMLButtonElement,
      link: document.getElementById('save-link-btn') as HTMLButtonElement,
    };
    this.copyMarkdownBtn = document.getElementById('copy-md-btn') as HTMLButtonElement;
    this.settingsBtn = document.getElementById('settings-btn') as HTMLButtonElement;
    this.settingsPanel = document.getElementById('settings-panel')!;
    this.contentPreview = document.getElementById('content-preview')!;
    this.previewTitle = document.getElementById('preview-title')!;
    this.previewAuthor = document.getElementById('preview-author')!;
    this.previewUrl = document.getElementById('preview-url')!;
    this.apiUrlInput = document.getElementById('api-url') as HTMLInputElement;
    this.apiAkInput = document.getElementById('api-ak') as HTMLInputElement;
    this.saveSettingsBtn = document.getElementById('save-settings-btn') as HTMLButtonElement;

    this.init();
  }

  private async init() {
    await this.loadSettings();
    this.bindEvents();
    this.updateSaveButtons();
    await this.extractContent();
  }

  private async loadSettings() {
    const result = await chrome.storage.sync.get(['apiUrl', 'ak']);
    if (result.apiUrl) {
      this.apiUrl = result.apiUrl;
    }
    if (result.ak) {
      this.ak = result.ak;
    }
    this.apiUrlInput.value = this.apiUrl;
    this.apiAkInput.value = this.ak;
  }

  private bindEvents() {
    for (const kind of PAGE_KINDS) {
      this.saveButtons[kind].addEventListener('click', () => this.savePage(kind));
    }
    this.copyMarkdownBtn.addEventListener('click', () => this.copyMarkdown());
    this.settingsBtn.addEventListener('click', () => this.toggleSettings());
    this.saveSettingsBtn.addEventListener('click', () => this.saveSettings());
  }

  private toggleSettings() {
    this.settingsPanel.classList.toggle('hidden');
  }

  private async saveSettings() {
    const newApiUrl = this.apiUrlInput.value.trim();
    const newAk = this.apiAkInput.value.trim();
    
    if (newApiUrl && newAk) {
      this.apiUrl = newApiUrl;
      await chrome.storage.sync.set({ apiUrl: newApiUrl, ak: newAk });
      this.showStatus('Settings saved', 'success');
      this.settingsPanel.classList.add('hidden');
    }
  }

  private showStatus(message: string, type: 'success' | 'error' | 'loading' = 'loading') {
    this.statusEl.textContent = message;
    this.statusEl.className = `status ${type}`;
    this.statusEl.classList.remove('hidden');
  }

  private hideStatus() {
    this.statusEl.classList.add('hidden');
  }

  private async getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab found');
    return { id: tab.id, url: tab.url };
  }

  private async extractContent() {
    try {
      this.showStatus('Extracting content...', 'loading');
      
      const tab = await this.getActiveTab();
      if (tab.url?.startsWith('file:')) {
        this.saveButtons.link.classList.add('hidden');
        await this.extractLocalContent(tab.id, tab.url);
        this.hideStatus();
        return;
      }
      if (!tab.url && !(await chrome.extension.isAllowedFileSchemeAccess())) {
        throw new Error(`If this is a local file, enable ${FILE_ACCESS_SETTING}`);
      }
      assertHttpPageUrl(tab.url);

      const response = await chrome.tabs.sendMessage(tab.id, { action: 'extractContent' });
      if (response.success) {
        const choices: PageChoices = response.content;
        const overrides = await preHandleUrl(choices.link.url, { fetch: (...args) => fetch(...args) });
        this.choices = overrides ? mergeOverrides(choices, overrides) : choices;
        this.displayPreview(this.choices);
        this.hideStatus();
      } else {
        throw new Error(response.error || 'Failed to extract content');
      }
    } catch (error) {
      this.showStatus(`Error: ${error instanceof Error ? error.message : 'Unknown error'}`, 'error');
    }
  }

  private async extractLocalContent(tabId: number, url: string) {
    if (!(await chrome.extension.isAllowedFileSchemeAccess())) throw new Error(`Enable ${FILE_ACCESS_SETTING}`);
    const file = localDocument(url);
    let source: LocalHtml | string;
    if (file.format !== 'html') {
      const response = await fetch(file.url.href).catch(() => undefined);
      if (!response?.ok) throw new Error(`Could not read local file ${file.name}.`);
      source = await readLocalText(response);
    } else {
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          const body = document.body.cloneNode(true) as HTMLElement;
          const copies = body.querySelectorAll('img');
          document.body.querySelectorAll('img').forEach((image, index) => {
            const srcset = image.getAttribute('srcset') || image.closest('picture')?.querySelector('source[srcset]')?.getAttribute('srcset');
            const firstCandidate = srcset?.trim().split(/\s+/, 1)[0].replace(/,+$/, '');
            const src = image.currentSrc || image.getAttribute('src') || firstCandidate;
            if (src) copies[index].setAttribute('src', src);
          });
          return { url: document.URL, body: body.innerHTML, title: document.title, baseUrl: document.baseURI };
        },
      });
      const html = frame?.result;
      if (!html || localDocument(html.url).url.href !== file.url.href) throw new Error('The local HTML tab has changed.');
      source = html;
    }
    const article = await extractLocalArticle(document, file, source, (...args) => fetch(...args));
    this.choices = { suggested: 'article', article, link: null };
    this.displayPreview(this.choices, file.name);
  }

  private displayPreview(choices: PopupChoices, fileName?: string) {
    const preview = choices.suggested === 'article' ? choices.article : choices.link;
    this.previewTitle.textContent = preview.title;
    this.previewAuthor.textContent = preview.author || 'Unknown author';
    this.previewUrl.textContent = fileName ?? preview.url;
    this.contentPreview.classList.remove('hidden');
    for (const kind of PAGE_KINDS) {
      this.saveButtons[kind].classList.toggle('btn-primary', kind === choices.suggested);
      this.saveButtons[kind].classList.toggle('btn-secondary', kind !== choices.suggested);
    }
    this.updateSaveButtons();
  }

  private updateSaveButtons() {
    this.saveButtons.article.disabled = !this.choices?.article;
    this.saveButtons.link.disabled = !this.choices?.link;
  }

  private async savePage(kind: PageKind) {
    const content = this.choices?.[kind];
    if (!content) return;

    const label = SAVE_LABEL[kind];
    const name = label.toLowerCase();
    try {
      this.showStatus(`Saving ${name}...`, 'loading');
      for (const button of Object.values(this.saveButtons)) button.disabled = true;

      const response: SavePageResponse = await chrome.runtime.sendMessage({
        action: 'savePage',
        content,
      });
      if (!response.success) throw new Error(response.error);

      this.showStatus(`${label} saved successfully!`, 'success');
      setTimeout(() => {
        window.close();
      }, 2000);
    } catch (error) {
      this.showStatus(`Error saving ${name}: ${error instanceof Error ? error.message : 'Unknown error'}`, 'error');
      this.updateSaveButtons();
    }
  }

  private async copyMarkdown() {
    try {
      const tab = await this.getActiveTab();

      const response = await chrome.tabs.sendMessage(tab.id, { action: 'extractMarkdown' });
      if (!response.success) throw new Error(response.error || 'Failed to extract Markdown');
      await copyText(response.markdown);
      this.showStatus('Markdown copied', 'success');
    } catch (error) {
      this.showStatus(`Error copying Markdown: ${error instanceof Error ? error.message : 'Unknown error'}`, 'error');
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new PopupManager();
});
