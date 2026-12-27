import Prism from 'prismjs';
import 'prismjs/components/prism-json';

Prism.manual = true;

/** Decorations must never introduce/remove article text: offsets are persisted by highlights/progress. */
export function decorateReaderContent(content: HTMLElement) {
  content.querySelectorAll('pre > code.language-json').forEach(code => {
    if (code.childElementCount) return;
    const source = code.textContent ?? '';
    const highlighted = document.createElement('template');
    highlighted.innerHTML = Prism.highlight(source, Prism.languages.json, 'json');
    if (highlighted.content.textContent === source) code.replaceChildren(highlighted.content);
  });
  content.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((heading, index) => {
    if (heading.id) return;
    let suffix = index;
    while (content.querySelector(`[id="toc-${suffix}"]`)) suffix++;
    heading.id = `toc-${suffix}`;
  });
  content.querySelectorAll('table').forEach(table => {
    if (table.parentElement?.classList.contains('reader-table')) return;
    const wrapper = document.createElement('div'); wrapper.className = 'reader-table';
    table.before(wrapper); wrapper.append(table);
  });
  content.querySelectorAll('img').forEach(image => { image.loading = 'lazy'; image.decoding = 'async'; });
}
