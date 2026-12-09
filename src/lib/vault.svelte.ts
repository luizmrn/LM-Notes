// Estado do "cofre" de notas: arquivos do Drive, conteúdo das notas, tags,
// links entre notas e índice de busca.
import * as drive from './drive';
import type { DriveItem } from './drive';
import { extractLinks, extractTags } from './markdown';
import { createIndex } from './search';

export interface NoteMeta {
  tags: string[];
  links: string[];
}

class Vault {
  root = $state<DriveItem | null>(null);
  /** Todos os arquivos e pastas do cofre, por id. */
  items = $state<Record<string, DriveItem>>({});
  /** Conteúdo das notas já baixadas, por id. */
  contents = $state<Record<string, string>>({});
  expanded = $state<Record<string, boolean>>({});
  /** Pasta onde novas notas/pastas serão criadas. */
  currentFolderId = $state<string | null>(null);
  openNote = $state<DriveItem | null>(null);
  error = $state<string | null>(null);
  /** Notas ainda sendo baixadas para busca/tags/links. */
  pendingContent = $state(0);
  /** Muda sempre que o índice de busca muda (para reatividade). */
  indexVersion = $state(0);

  readonly index = createIndex();

  /** Filhos visíveis de cada pasta (pastas primeiro, depois notas). */
  childrenMap = $derived.by(() => {
    const map: Record<string, DriveItem[]> = {};
    for (const item of Object.values(this.items)) {
      if (item.id === this.root?.id) continue;
      if (drive.isAttachmentsFolder(item)) continue; // aparecem dentro da nota
      if (!drive.isFolder(item) && !drive.isNote(item)) continue;
      const parent = item.parents?.[0];
      if (!parent) continue;
      (map[parent] ??= []).push(item);
    }
    const coll = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
    for (const list of Object.values(map)) {
      list.sort((a, b) => {
        const fa = drive.isFolder(a) ? 0 : 1;
        const fb = drive.isFolder(b) ? 0 : 1;
        return fa - fb || coll.compare(a.name, b.name);
      });
    }
    return map;
  });

  notes = $derived(Object.values(this.items).filter((i) => drive.isNote(i)));

  /** Nota por título (minúsculas), para resolver [[links]]. */
  byTitle = $derived.by(() => {
    const map = new Map<string, DriveItem>();
    for (const n of this.notes) map.set(drive.noteTitle(n).toLowerCase(), n);
    return map;
  });

  meta = $derived.by(() => {
    const map: Record<string, NoteMeta> = {};
    for (const [id, text] of Object.entries(this.contents)) {
      map[id] = { tags: extractTags(text), links: extractLinks(text) };
    }
    return map;
  });

  /** Todas as tags com a quantidade de notas. */
  tagCounts = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const [id, m] of Object.entries(this.meta)) {
      if (!this.items[id]) continue;
      for (const t of m.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
  });

  children(folderId: string): DriveItem[] {
    return this.childrenMap[folderId] ?? [];
  }

  async init() {
    this.error = null;
    const root = await drive.ensureRoot();
    const all = await drive.listAll();
    const items: Record<string, DriveItem> = { [root.id]: root };
    for (const i of all) items[i.id] = i;
    // Mantém só o que está dentro da pasta LM-Notes.
    const inside = (i: DriveItem, depth = 0): boolean => {
      const p = i.parents?.[0];
      if (!p || depth > 50) return false;
      if (p === root.id) return true;
      return !!items[p] && inside(items[p], depth + 1);
    };
    for (const id of Object.keys(items)) if (id !== root.id && !inside(items[id])) delete items[id];
    this.root = root;
    this.items = items;
    this.currentFolderId = root.id;
    this.expanded[root.id] = true;
    void this.loadAllContents();
  }

  /** Baixa o conteúdo de todas as notas (6 por vez) para busca, tags e links. */
  private async loadAllContents() {
    const queue = this.notes.filter((n) => this.contents[n.id] === undefined);
    this.pendingContent = queue.length;
    const worker = async () => {
      for (let n = queue.shift(); n; n = queue.shift()) {
        try {
          this.setContent(n, await drive.readText(n.id));
        } catch {
          /* tenta de novo na próxima vez que abrir a nota */
        }
        this.pendingContent--;
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
  }

  /** Atualiza conteúdo e índice de busca de uma nota. */
  setContent(note: DriveItem, text: string) {
    this.contents[note.id] = text;
    const doc = { id: note.id, title: drive.noteTitle(note), text };
    if (this.index.has(note.id)) this.index.replace(doc);
    else this.index.add(doc);
    this.indexVersion++;
  }

  /** Atualiza metadados de um item (ex.: depois de salvar ou renomear). */
  upsert(item: DriveItem) {
    this.items[item.id] = item;
    if (this.openNote?.id === item.id) this.openNote = item;
    if (drive.isNote(item) && this.contents[item.id] !== undefined) {
      this.setContent(item, this.contents[item.id]);
    }
  }

  toggle(folder: DriveItem) {
    this.currentFolderId = folder.id;
    this.expanded[folder.id] = !this.expanded[folder.id];
  }

  open(note: DriveItem) {
    this.openNote = note;
    this.currentFolderId = note.parents?.[0] ?? this.root!.id;
    // Abre as pastas até a nota.
    for (let p = note.parents?.[0]; p && this.items[p]; p = this.items[p].parents?.[0]) {
      this.expanded[p] = true;
    }
  }

  private uniqueName(folderId: string, base: string, ext: string): string {
    const taken = new Set(this.children(folderId).map((i) => i.name.toLowerCase()));
    let name = base;
    for (let n = 2; taken.has((name + ext).toLowerCase()); n++) name = `${base} ${n}`;
    return name;
  }

  async newNote(title?: string): Promise<DriveItem> {
    const folderId = this.currentFolderId ?? this.root!.id;
    const name = this.uniqueName(folderId, sanitize(title || 'Sem título'), drive.NOTE_EXT);
    const text = `# ${name}\n\n`;
    const note = await drive.createNote(name, folderId, text);
    this.items[note.id] = note;
    this.setContent(note, text);
    this.expanded[folderId] = true;
    this.open(note);
    return note;
  }

  /** Abre a nota de um [[link]]; se não existir, cria na pasta atual. */
  async openByTitle(title: string) {
    const found = this.byTitle.get(title.trim().toLowerCase());
    if (found) this.open(found);
    else await this.newNote(title);
  }

  async newFolder(name: string) {
    const parentId = this.currentFolderId ?? this.root!.id;
    const folder = await drive.createFolder(this.uniqueName(parentId, sanitize(name), ''), parentId);
    this.items[folder.id] = folder;
    this.expanded[parentId] = true;
    this.expanded[folder.id] = true;
    this.currentFolderId = folder.id;
  }

  async renameNote(note: DriveItem, title: string) {
    this.upsert(await drive.rename(note.id, sanitize(title) + drive.NOTE_EXT));
  }

  async trashItem(item: DriveItem) {
    await drive.trash(item.id);
    const gone = new Set([item.id]);
    // Remove também o que estava dentro (se for pasta).
    let changed = true;
    while (changed) {
      changed = false;
      for (const i of Object.values(this.items)) {
        const p = i.parents?.[0];
        if (p && gone.has(p) && !gone.has(i.id)) {
          gone.add(i.id);
          changed = true;
        }
      }
    }
    for (const id of gone) {
      delete this.items[id];
      delete this.contents[id];
      if (this.index.has(id)) this.index.discard(id);
    }
    this.indexVersion++;
    if (this.openNote && gone.has(this.openNote.id)) this.openNote = null;
    if (this.currentFolderId && gone.has(this.currentFolderId)) this.currentFolderId = this.root!.id;
  }

  reset() {
    this.root = null;
    this.items = {};
    this.contents = {};
    this.openNote = null;
    this.index.removeAll();
    this.indexVersion++;
  }
}

/** Remove caracteres que atrapalham nomes de arquivo e links [[...]]. */
export function sanitize(name: string): string {
  return name.replace(/[\\/:*?"<>|#^[\]]/g, '').trim() || 'Sem título';
}

export const vault = new Vault();
