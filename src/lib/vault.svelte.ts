// Estado do "cofre" de notas: pasta raiz, conteúdo das pastas e nota aberta.
import * as drive from './drive';
import type { DriveItem } from './drive';

class Vault {
  root = $state<DriveItem | null>(null);
  /** Filhos de cada pasta já carregada, por id da pasta. */
  children = $state<Record<string, DriveItem[]>>({});
  expanded = $state<Record<string, boolean>>({});
  loading = $state<Record<string, boolean>>({});
  /** Pasta onde novas notas/pastas serão criadas. */
  currentFolderId = $state<string | null>(null);
  openNote = $state<DriveItem | null>(null);
  error = $state<string | null>(null);

  async init() {
    this.error = null;
    const root = await drive.ensureRoot();
    this.root = root;
    this.currentFolderId = root.id;
    this.expanded[root.id] = true;
    await this.load(root.id);
  }

  async load(folderId: string) {
    this.loading[folderId] = true;
    try {
      const items = await drive.listChildren(folderId);
      // Pastas de anexos ficam escondidas na árvore (aparecem dentro da nota).
      this.children[folderId] = items.filter(
        (i) => (drive.isFolder(i) && !drive.isAttachmentsFolder(i)) || drive.isNote(i)
      );
    } catch (e) {
      this.error = (e as Error).message;
    } finally {
      this.loading[folderId] = false;
    }
  }

  async toggle(folder: DriveItem) {
    this.currentFolderId = folder.id;
    const open = !this.expanded[folder.id];
    this.expanded[folder.id] = open;
    if (open && !this.children[folder.id]) await this.load(folder.id);
  }

  parentOf(item: DriveItem): string {
    return item.parents?.[0] ?? this.root!.id;
  }

  private uniqueName(folderId: string, base: string, ext: string): string {
    const taken = new Set((this.children[folderId] ?? []).map((i) => i.name.toLowerCase()));
    let name = base;
    for (let n = 2; taken.has((name + ext).toLowerCase()); n++) name = `${base} ${n}`;
    return name;
  }

  async newNote(title?: string): Promise<DriveItem> {
    const folderId = this.currentFolderId ?? this.root!.id;
    if (!this.children[folderId]) await this.load(folderId);
    const name = this.uniqueName(folderId, sanitize(title || 'Sem título'), drive.NOTE_EXT);
    const note = await drive.createNote(name, folderId, `# ${name}\n\n`);
    this.expanded[folderId] = true;
    await this.load(folderId);
    this.openNote = note;
    return note;
  }

  async newFolder(name: string) {
    const parentId = this.currentFolderId ?? this.root!.id;
    if (!this.children[parentId]) await this.load(parentId);
    const folder = await drive.createFolder(this.uniqueName(parentId, sanitize(name), ''), parentId);
    this.expanded[parentId] = true;
    await this.load(parentId);
    this.currentFolderId = folder.id;
    this.expanded[folder.id] = true;
    this.children[folder.id] = [];
  }

  async renameNote(note: DriveItem, title: string) {
    const updated = await drive.rename(note.id, sanitize(title) + drive.NOTE_EXT);
    await this.load(this.parentOf(note));
    if (this.openNote?.id === note.id) this.openNote = updated;
  }

  async trashItem(item: DriveItem) {
    await drive.trash(item.id);
    if (this.openNote?.id === item.id) this.openNote = null;
    await this.load(this.parentOf(item));
  }
}

/** Remove caracteres que atrapalham nomes de arquivo e links [[...]]. */
export function sanitize(name: string): string {
  return name.replace(/[\\/:*?"<>|#^[\]]/g, '').trim() || 'Sem título';
}

export const vault = new Vault();
