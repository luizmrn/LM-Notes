// Busca por texto em título e conteúdo das notas (sem acentos, com prefixo e tolerância a erros).
import MiniSearch from 'minisearch';

export interface IndexedNote {
  id: string;
  title: string;
  text: string;
}

export function normalize(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function createIndex() {
  return new MiniSearch<IndexedNote>({
    fields: ['title', 'text'],
    storeFields: ['title'],
    processTerm: (term) => normalize(term),
    searchOptions: {
      boost: { title: 3 },
      prefix: true,
      fuzzy: (term) => (term.length > 4 ? 0.2 : false),
      combineWith: 'AND'
    }
  });
}

/** Trecho do texto em volta da primeira ocorrência de algum termo. */
export function snippet(text: string, terms: string[], size = 140): string {
  const flat = text
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/[*_`>]+|^#+\s/gm, '')
    .replace(/\s+/g, ' ');
  const norm = normalize(flat);
  let at = -1;
  for (const t of terms) {
    const i = norm.indexOf(normalize(t));
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return flat.slice(0, size);
  const start = Math.max(0, at - 40);
  return (start > 0 ? '…' : '') + flat.slice(start, start + size) + (start + size < flat.length ? '…' : '');
}
