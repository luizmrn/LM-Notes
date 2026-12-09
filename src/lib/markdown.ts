// Markdown: renderização, tags (#tag) e links entre notas ([[Nome]]).
import { Marked } from 'marked';
import DOMPurify from 'dompurify';

const TAG_RE = /(^|[\s(])#([\p{L}\p{N}_][\p{L}\p{N}_\/-]*)/gu;
const LINK_RE = /\[\[([^\[\]|#]+?)(?:#[^\[\]|]*)?(?:\|([^\[\]]+))?\]\]/g;

/** Remove blocos e trechos de código, para não achar tags/links dentro deles. */
function stripCode(md: string): string {
  return md.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');
}

export function extractTags(md: string): string[] {
  const out = new Set<string>();
  for (const m of stripCode(md).matchAll(TAG_RE)) {
    // Só números (#1, #2024) não conta como tag, igual ao Obsidian.
    if (!/^\d+$/.test(m[2])) out.add(m[2].toLowerCase());
  }
  return [...out].sort();
}

/** Títulos das notas citadas com [[...]], em minúsculas. */
export function extractLinks(md: string): string[] {
  const out = new Set<string>();
  for (const m of stripCode(md).matchAll(LINK_RE)) out.add(m[1].trim().toLowerCase());
  return [...out];
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const marked = new Marked({ gfm: true, breaks: true });
marked.use({
  extensions: [
    {
      // ![[arquivo.png]] ou ![[documento.pdf]]: anexo embutido (sintaxe do Obsidian)
      name: 'embed',
      level: 'inline',
      start: (src) => src.indexOf('![['),
      tokenizer(src) {
        const m = /^!\[\[([^\[\]|]+?)(?:\|([^\[\]]+))?\]\]/.exec(src);
        if (m) return { type: 'embed', raw: m[0], target: m[1].trim(), label: (m[2] ?? m[1]).trim() };
      },
      renderer(token) {
        return `<span class="embed" data-file="${escapeHtml(token.target)}" data-label="${escapeHtml(token.label)}">📎 ${escapeHtml(token.label)}</span>`;
      }
    },
    {
      name: 'wikilink',
      level: 'inline',
      start: (src) => src.indexOf('[['),
      tokenizer(src) {
        const m = /^\[\[([^\[\]|#]+?)(?:#[^\[\]|]*)?(?:\|([^\[\]]+))?\]\]/.exec(src);
        if (m) return { type: 'wikilink', raw: m[0], target: m[1].trim(), label: (m[2] ?? m[1]).trim() };
      },
      renderer(token) {
        return `<a href="#" class="wikilink" data-note="${escapeHtml(token.target)}">${escapeHtml(token.label)}</a>`;
      }
    },
    {
      name: 'tag',
      level: 'inline',
      start: (src) => {
        const m = /(^|[\s(])#[\p{L}\p{N}_]/u.exec(src);
        return m ? m.index + m[1].length : undefined;
      },
      tokenizer(src) {
        const m = /^#([\p{L}\p{N}_][\p{L}\p{N}_\/-]*)/u.exec(src);
        if (m && !/^\d+$/.test(m[1])) return { type: 'tag', raw: m[0], tag: m[1] };
      },
      renderer(token) {
        return `<a href="#" class="tag" data-tag="${escapeHtml(token.tag.toLowerCase())}">#${escapeHtml(token.tag)}</a>`;
      }
    }
  ]
});

/**
 * Converte Markdown em HTML seguro. `exists(titulo)` marca links para notas
 * que ainda não existem (clicar neles cria a nota).
 */
export function render(md: string, exists: (title: string) => boolean): string {
  const html = marked.parse(md, { async: false }) as string;
  const clean = DOMPurify.sanitize(html, { ADD_ATTR: ['data-note', 'data-tag', 'data-file', 'data-label', 'target'] });
  const div = document.createElement('div');
  div.innerHTML = clean;
  for (const a of div.querySelectorAll<HTMLAnchorElement>('a.wikilink')) {
    // [[arquivo.pdf]] sem "!" também aponta para um anexo.
    if (/\.[a-z0-9]{1,5}$/i.test(a.dataset.note ?? '') && !/\.md$/i.test(a.dataset.note ?? '')) {
      const span = document.createElement('span');
      span.className = 'embed as-link';
      span.dataset.file = a.dataset.note;
      span.dataset.label = a.textContent ?? '';
      span.textContent = '📎 ' + (a.textContent ?? '');
      a.replaceWith(span);
    } else if (!exists(a.dataset.note ?? '')) a.classList.add('missing');
  }
  for (const a of div.querySelectorAll<HTMLAnchorElement>('a[href]:not(.wikilink):not(.tag)')) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  return div.innerHTML;
}
