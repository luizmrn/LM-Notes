// Estado do "cofre" de notas. Tudo é gravado primeiro no aparelho (IndexedDB)
// e depois sincronizado com o Google Drive quando houver internet.
import * as drive from './drive';
import { DriveError, type DriveItem } from './drive';
import * as store from './store';
import type { Entry } from './store';
import { hasValidToken } from './auth';
import { extractLinks, extractTags } from './markdown';
import { createIndex } from './search';

export type { Entry };

export interface NoteMeta {
  tags: string[];
  links: string[];
}

export type SyncState = 'ok' | 'syncing' | 'pending' | 'offline' | 'needs-login' | 'error';

const ROOT_KEY = 'root';
const TRASH_KEY = 'pendingTrash';
const LAST_SYNC_KEY = 'lastSync';

function newId() {
  return 'local-' + crypto.randomUUID();
}

class Vault {
  root = $state<Entry | null>(null);
  /** Todos os arquivos e pastas do cofre, por id local. */
  items = $state<Record<string, Entry>>({});
  /** Conteúdo das notas guardado no aparelho, por id local. */
  contents = $state<Record<string, string>>({});
  expanded = $state<Record<string, boolean>>({});
  /** Pasta onde novas notas/pastas serão criadas. */
  currentFolderId = $state<string | null>(null);
  /** Id da nota aberta; a nota em si vem sempre de `items` (nunca fica desatualizada). */
  openNoteId = $state<string | null>(null);
  openNote = $derived(this.openNoteId ? (this.items[this.openNoteId] ?? null) : null);
  error = $state<string | null>(null);
  /** Item aberto na janela "Mover para…". */
  moving = $state<Entry | null>(null);
  /** Pasta sob o item sendo arrastado. */
  dropTarget = $state<string | null>(null);
  /** Muda sempre que o índice de busca muda (para reatividade). */
  indexVersion = $state(0);

  syncState = $state<SyncState>('ok');
  syncError = $state('');
  lastSync = $state<string | null>(null);
  /** Notas ainda sendo baixadas do Drive. */
  pendingContent = $state(0);

  /** Ids do Drive a mandar para a lixeira na próxima sincronização. */
  private pendingTrash: string[] = [];
  private syncing: Promise<void> | null = null;
  private syncAgain = false;
  private syncTimer: ReturnType<typeof setTimeout> | undefined;

  readonly index = createIndex();

  /** Filhos visíveis de cada pasta (pastas primeiro, depois notas). */
  childrenMap = $derived.by(() => {
    const map: Record<string, Entry[]> = {};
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
    const map = new Map<string, Entry>();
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

  /** Quantas mudanças locais ainda não foram para o Drive. */
  pendingChanges = $derived(
    Object.values(this.items).filter((e) => !e.driveId || e.dirtyName || e.dirtyContent || e.dirtyParent).length
  );

  children(folderId: string): Entry[] {
    return this.childrenMap[folderId] ?? [];
  }

  // ---------------------------------------------------------------- local

  /** Carrega a cópia do aparelho. Retorna false se ainda não há nada guardado. */
  async loadLocal(): Promise<boolean> {
    void store.requestPersistence();
    const rootId = await store.getKv<string>(ROOT_KEY);
    if (!rootId) return false;
    const { entries, contents } = await store.loadAll();
    const items: Record<string, Entry> = {};
    for (const e of entries) items[e.id] = e;
    if (!items[rootId]) return false;
    this.items = items;
    this.root = items[rootId];
    this.pendingTrash = (await store.getKv<string[]>(TRASH_KEY)) ?? [];
    this.lastSync = (await store.getKv<string>(LAST_SYNC_KEY)) ?? null;
    this.contents = contents;
    this.rebuildIndex();
    this.currentFolderId = rootId;
    this.expanded[rootId] = true;
    return true;
  }

  private rebuildIndex() {
    this.index.removeAll();
    this.index.addAll(
      Object.entries(this.contents)
        .filter(([id]) => this.items[id] && drive.isNote(this.items[id]))
        .map(([id, text]) => ({ id, title: drive.noteTitle(this.items[id]), text }))
    );
    this.indexVersion++;
  }

  private indexNote(id: string) {
    const e = this.items[id];
    const text = this.contents[id];
    if (this.index.has(id)) this.index.discard(id);
    if (e && text !== undefined && drive.isNote(e)) this.index.add({ id, title: drive.noteTitle(e), text });
    this.indexVersion++;
  }

  private async saveEntry(e: Entry) {
    this.items[e.id] = e;
    await store.putEntry(e);
  }

  private setText(id: string, text: string) {
    this.contents[id] = text;
    this.indexNote(id);
    void store.putText(id, text);
  }

  /** Grava o texto de uma nota no aparelho e agenda o envio ao Drive. */
  async saveContent(id: string, text: string) {
    const e = this.items[id];
    if (!e) return;
    this.setText(id, text);
    if (e.driveId && !e.dirtyContent) await this.saveEntry({ ...e, dirtyContent: true });
    this.scheduleSync();
  }

  /** Garante que o conteúdo de uma nota está no aparelho (baixa se preciso). */
  async ensureContent(id: string): Promise<string | undefined> {
    if (this.contents[id] !== undefined) return this.contents[id];
    const e = this.items[id];
    if (!e?.driveId) return undefined;
    const text = await drive.readText(e.driveId);
    if (this.contents[id] === undefined) {
      this.setText(id, text);
      await this.saveEntry({ ...this.items[id], baseModified: e.modifiedTime });
    }
    return this.contents[id];
  }

  toggle(folder: Entry) {
    this.currentFolderId = folder.id;
    this.expanded[folder.id] = !this.expanded[folder.id];
  }

  open(note: Entry) {
    this.openNoteId = note.id;
    this.currentFolderId = note.parents?.[0] ?? this.root!.id;
    for (let p = note.parents?.[0]; p && this.items[p]; p = this.items[p].parents?.[0]) {
      this.expanded[p] = true;
    }
  }

  private uniqueName(folderId: string, base: string, ext: string): string {
    const taken = new Set(
      Object.values(this.items)
        .filter((i) => i.parents?.[0] === folderId)
        .map((i) => i.name.toLowerCase())
    );
    let name = base;
    for (let n = 2; taken.has((name + ext).toLowerCase()); n++) name = `${base} ${n}`;
    return name;
  }

  private newEntry(name: string, parentId: string, mimeType: string): Entry {
    return {
      id: newId(),
      driveId: null,
      name,
      mimeType,
      parents: [parentId],
      modifiedTime: new Date().toISOString()
    };
  }

  async newNote(title?: string, folderId?: string): Promise<Entry> {
    folderId ??= this.currentFolderId ?? this.root!.id;
    const name = this.uniqueName(folderId, sanitize(title || 'Sem título'), drive.NOTE_EXT);
    const note = this.newEntry(name + drive.NOTE_EXT, folderId, 'text/markdown');
    await this.saveEntry(note);
    this.setText(note.id, `# ${name}\n\n`);
    this.expanded[folderId] = true;
    this.open(note);
    this.scheduleSync();
    return note;
  }

  /** Abre a nota de um [[link]]; se não existir, cria na pasta atual. */
  async openByTitle(title: string) {
    const found = this.byTitle.get(title.trim().toLowerCase());
    if (found) this.open(found);
    else await this.newNote(title);
  }

  async newFolder(name: string, parentId?: string, select = true): Promise<Entry> {
    parentId ??= this.currentFolderId ?? this.root!.id;
    const folder = this.newEntry(this.uniqueName(parentId, sanitize(name), ''), parentId, drive.FOLDER_MIME);
    await this.saveEntry(folder);
    this.expanded[parentId] = true;
    if (select) {
      this.expanded[folder.id] = true;
      this.currentFolderId = folder.id;
    }
    this.scheduleSync();
    return folder;
  }

  async renameNote(note: Entry, title: string) {
    const e = this.items[note.id];
    const name = this.uniqueName(e.parents![0], sanitize(title), drive.NOTE_EXT) + drive.NOTE_EXT;
    const oldTitle = drive.noteTitle(e);
    await this.saveEntry({ ...e, name, dirtyName: !!e.driveId || undefined });
    this.indexNote(e.id);
    // A pasta de anexos acompanha o nome da nota.
    const att = this.attachmentsFolder(e.id, oldTitle);
    if (att) {
      await this.saveEntry({ ...att, name: drive.noteTitle({ ...e, name }) + drive.ATTACHMENTS_SUFFIX, dirtyName: !!att.driveId || undefined });
    }
    this.scheduleSync();
  }

  /** Pastas para onde o item pode ser movido (sem pastas de anexos, sem ele mesmo e subpastas). */
  moveTargets(item: Entry): { folder: Entry; depth: number }[] {
    const out: { folder: Entry; depth: number }[] = [];
    const walk = (id: string, depth: number) => {
      for (const c of this.children(id)) {
        if (!drive.isFolder(c) || c.id === item.id) continue;
        out.push({ folder: c, depth });
        walk(c.id, depth + 1);
      }
    };
    if (this.root) {
      out.push({ folder: this.root, depth: 0 });
      walk(this.root.id, 1);
    }
    return out;
  }

  /** Motivo pelo qual não dá para mover o item para a pasta, ou null se der. */
  moveProblem(item: Entry, folderId: string): string | null {
    const e = this.items[item.id];
    const dest = this.items[folderId];
    if (!e || !dest || !drive.isFolder(dest)) return 'Pasta de destino não encontrada.';
    if (e.id === this.root?.id) return 'A pasta principal não pode ser movida.';
    if (e.parents?.[0] === folderId) return 'Já está nessa pasta.';
    for (let p: string | undefined = folderId; p; p = this.items[p]?.parents?.[0]) {
      if (p === e.id) return 'Não dá para mover uma pasta para dentro dela mesma.';
    }
    const names = [e.name];
    const att = drive.isNote(e) ? this.attachmentsFolder(e.id) : undefined;
    if (att) names.push(att.name);
    for (const n of names) {
      const clash = Object.values(this.items).some(
        (i) => i.parents?.[0] === folderId && i.name.toLowerCase() === n.toLowerCase()
      );
      if (clash) return `Já existe "${drive.noteTitle({ ...e, name: n })}" na pasta de destino.`;
    }
    return null;
  }

  /**
   * Move uma nota (com sua pasta de anexos) ou uma pasta (com tudo dentro) para outra pasta.
   * Os [[links]] continuam funcionando porque usam só o título da nota, que não muda.
   */
  async moveItem(item: Entry, folderId: string) {
    const problem = this.moveProblem(item, folderId);
    if (problem) throw new Error(problem);
    const e = this.items[item.id];
    const targets = [e];
    if (drive.isNote(e)) {
      const att = this.attachmentsFolder(e.id);
      if (att) targets.push(att);
    }
    for (const t of targets) {
      await this.saveEntry({ ...t, parents: [folderId], dirtyParent: !!t.driveId || undefined });
    }
    this.expanded[folderId] = true;
    if (this.openNoteId === e.id) this.currentFolderId = folderId;
    this.scheduleSync(500);
  }

  /** Pasta "<Nota>.anexos" ao lado da nota, se existir. */
  attachmentsFolder(noteId: string, title?: string): Entry | undefined {
    const n = this.items[noteId];
    if (!n) return undefined;
    const name = (title ?? drive.noteTitle(n)) + drive.ATTACHMENTS_SUFFIX;
    return Object.values(this.items).find(
      (i) => drive.isFolder(i) && i.parents?.[0] === n.parents?.[0] && i.name === name
    );
  }

  /** Remove do aparelho e manda para a lixeira do Drive na próxima sincronização. */
  async trashItem(item: Entry) {
    const targets = [item];
    if (drive.isNote(item)) {
      const att = this.attachmentsFolder(item.id);
      if (att) targets.push(att);
    }
    const gone = new Set(targets.map((t) => t.id));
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
    for (const t of targets) if (t.driveId) this.pendingTrash.push(t.driveId);
    await store.setKv(TRASH_KEY, this.pendingTrash);
    for (const id of gone) {
      delete this.items[id];
      delete this.contents[id];
      if (this.index.has(id)) this.index.discard(id);
    }
    await store.removeEntries([...gone]);
    this.indexVersion++;
    if (this.openNote && gone.has(this.openNote.id)) this.openNoteId = null;
    if (this.currentFolderId && gone.has(this.currentFolderId)) this.currentFolderId = this.root!.id;
    this.scheduleSync();
  }

  // ---------------------------------------------------------------- arquivos (anexos)

  /** Cria um arquivo (anexo) no aparelho; ele sobe ao Drive na sincronização. */
  async addFile(file: Blob, name: string, folderId: string): Promise<Entry> {
    const base = name.replace(/(\.[^.]*)?$/, '');
    const ext = name.slice(base.length);
    const e = this.newEntry(this.uniqueName(folderId, sanitizeFile(base), ext) + ext, folderId, file.type || 'application/octet-stream');
    e.size = String(file.size);
    await store.putBlob(e.id, file);
    await this.saveEntry(e);
    this.scheduleSync();
    return e;
  }

  /** Pasta de anexos da nota, criando se ainda não existir. */
  async ensureAttachmentsFolder(noteId: string): Promise<Entry> {
    const found = this.attachmentsFolder(noteId);
    if (found) return found;
    const n = this.items[noteId];
    const folder = this.newEntry(drive.noteTitle(n) + drive.ATTACHMENTS_SUFFIX, n.parents![0], drive.FOLDER_MIME);
    await this.saveEntry(folder);
    return folder;
  }

  /** Arquivos na pasta de anexos de uma nota. */
  attachments(noteId: string): Entry[] {
    const f = this.attachmentsFolder(noteId);
    if (!f) return [];
    return Object.values(this.items)
      .filter((i) => i.parents?.[0] === f.id && !drive.isFolder(i))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  /** Acha um anexo pelo nome: primeiro nos anexos da nota, depois no cofre todo. */
  findFile(name: string, noteId?: string): Entry | undefined {
    const lower = name.toLowerCase();
    if (noteId) {
      const own = this.attachments(noteId).find((a) => a.name.toLowerCase() === lower);
      if (own) return own;
    }
    return Object.values(this.items).find(
      (i) => !drive.isFolder(i) && !drive.isNote(i) && i.name.toLowerCase() === lower
    );
  }

  /** Conteúdo de um arquivo: do aparelho ou baixado do Drive (e guardado). */
  async fileBlob(id: string): Promise<Blob | undefined> {
    const local = await store.getBlob(id);
    if (local) return local;
    const e = this.items[id];
    if (!e?.driveId) return undefined;
    const blob = await drive.readBlob(e.driveId);
    await store.putBlob(id, blob);
    return blob;
  }

  // ---------------------------------------------------------------- sincronização

  scheduleSync(delay = 2500) {
    if (this.syncState === 'ok') this.syncState = 'pending';
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => void this.sync(), delay);
  }

  /** Envia mudanças locais ao Drive e traz as mudanças de lá. */
  sync(): Promise<void> {
    clearTimeout(this.syncTimer);
    if (this.syncing) {
      this.syncAgain = true;
      return this.syncing;
    }
    this.syncing = this.runSync().finally(() => {
      this.syncing = null;
      if (this.syncAgain) {
        this.syncAgain = false;
        void this.sync();
      }
    });
    return this.syncing;
  }

  private async runSync() {
    if (!navigator.onLine) {
      this.syncState = 'offline';
      return;
    }
    if (!hasValidToken()) {
      this.syncState = 'needs-login';
      return;
    }
    this.syncState = 'syncing';
    this.syncError = '';
    try {
      if (!this.root) {
        const r = await drive.ensureRoot();
        const root: Entry = { ...r, driveId: r.id, parents: [] };
        await store.setKv(ROOT_KEY, root.id);
        await this.saveEntry(root);
        this.root = root;
        this.currentFolderId = root.id;
        this.expanded[root.id] = true;
      }
      await this.push();
      await this.pull();
      this.lastSync = new Date().toISOString();
      await store.setKv(LAST_SYNC_KEY, this.lastSync);
      this.syncState = this.pendingChanges > 0 ? 'pending' : 'ok';
    } catch (e) {
      if (e instanceof DriveError && e.status === 401) this.syncState = 'needs-login';
      else if (e instanceof TypeError || !navigator.onLine) this.syncState = 'offline';
      else {
        this.syncState = 'error';
        this.syncError = (e as Error).message;
      }
    }
  }

  private driveIdOf(localId: string | undefined): string | null {
    return localId ? (this.items[localId]?.driveId ?? null) : null;
  }

  private async push() {
    // 1. Lixeira
    while (this.pendingTrash.length) {
      const id = this.pendingTrash[0];
      try {
        await drive.trash(id);
      } catch (e) {
        if (!(e instanceof DriveError && e.status === 404)) throw e;
      }
      this.pendingTrash.shift();
      await store.setKv(TRASH_KEY, this.pendingTrash);
    }

    // 2. Itens criados no aparelho
    await this.pushCreated();

    // 3. Conteúdo editado
    for (const e of Object.values(this.items)) {
      if (!e.dirtyContent || !e.driveId || !drive.isNote(e)) continue;
      const text = this.contents[e.id] ?? '';
      let remote: Awaited<ReturnType<typeof drive.getMeta>> | null = null;
      try {
        remote = await drive.getMeta(e.driveId);
      } catch (err) {
        if (!(err instanceof DriveError && err.status === 404)) throw err;
      }
      if (!remote || remote.trashed) {
        // Apagada no Drive por outro aparelho: recria com o texto local.
        await this.saveEntry({ ...this.items[e.id], driveId: null, dirtyContent: undefined, dirtyName: undefined });
        continue;
      }
      if (e.baseModified && remote.modifiedTime !== e.baseModified) {
        // Conflito: a nota mudou no Drive depois da última sincronização deste aparelho.
        // Guarda a versão deste aparelho como uma cópia e fica com a do Drive.
        const parent = e.parents![0];
        const stamp = new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).replace(/[/:]/g, '-');
        const copy = this.newEntry(
          this.uniqueName(parent, `${drive.noteTitle(e)} (conflito ${stamp})`, drive.NOTE_EXT) + drive.NOTE_EXT,
          parent,
          'text/markdown'
        );
        await this.saveEntry(copy);
        this.setText(copy.id, text);
        // Força baixar a versão do Drive no pull.
        await this.saveEntry({ ...this.items[e.id], dirtyContent: undefined, modifiedTime: '' });
        this.conflicts = [...this.conflicts, copy.id];
        continue;
      }
      const r = await drive.writeText(e.driveId, text);
      const cur = this.items[e.id];
      const changed = (this.contents[e.id] ?? '') !== text;
      await this.saveEntry({ ...cur, modifiedTime: r.modifiedTime, baseModified: r.modifiedTime, dirtyContent: changed || undefined });
    }
    // Cópias de conflito criadas acima ainda precisam subir.
    await this.pushCreated();

    // 4. Renomeados
    for (const e of Object.values(this.items)) {
      if (!e.dirtyName || !e.driveId) continue;
      const r = await drive.rename(e.driveId, e.name);
      const cur = this.items[e.id];
      await this.saveEntry({
        ...cur,
        modifiedTime: r.modifiedTime,
        baseModified: cur.dirtyContent ? cur.baseModified : r.modifiedTime,
        dirtyName: cur.name !== e.name || undefined
      });
    }

    // 5. Movidos de pasta
    await this.pushMoves();
  }

  /** Move no Drive o que mudou de pasta no aparelho. */
  private async pushMoves() {
    for (const e of Object.values(this.items)) {
      if (!e.dirtyParent || !e.driveId) continue;
      const to = this.driveIdOf(e.parents?.[0]);
      if (!to) continue; // pasta de destino ainda não foi criada no Drive
      let r: DriveItem;
      try {
        const remote = await drive.getMeta(e.driveId);
        r = await drive.move(e.driveId, to, remote.parents ?? []);
      } catch (err) {
        if (!(err instanceof DriveError && err.status === 404)) throw err;
        // Sumiu do Drive: o pull decide o que fazer.
        await this.saveEntry({ ...this.items[e.id], dirtyParent: undefined });
        continue;
      }
      const cur = this.items[e.id];
      if (!cur) continue;
      await this.saveEntry({
        ...cur,
        modifiedTime: r.modifiedTime,
        baseModified: cur.dirtyContent ? cur.baseModified : r.modifiedTime,
        dirtyParent: cur.parents?.[0] !== e.parents?.[0] || undefined
      });
    }
  }

  /** Envia ao Drive o que foi criado no aparelho (pais antes dos filhos). */
  private async pushCreated() {
    let progress = true;
    while (progress) {
      progress = false;
      for (const e of Object.values(this.items)) {
        if (e.driveId) continue;
        const parentDrive = this.driveIdOf(e.parents?.[0]);
        if (!parentDrive) continue;
        const sent = this.contents[e.id] ?? '';
        let r: DriveItem;
        if (drive.isFolder(e)) r = await drive.createFolder(e.name, parentDrive);
        else if (drive.isNote(e)) r = await drive.createFile(e.name, parentDrive, sent, 'text/markdown');
        else {
          const blob = await store.getBlob(e.id);
          if (!blob) continue;
          r = await drive.createFile(e.name, parentDrive, blob, e.mimeType);
        }
        const cur = this.items[e.id];
        if (!cur) {
          // Foi apagado no aparelho durante o envio.
          this.pendingTrash.push(r.id);
          await store.setKv(TRASH_KEY, this.pendingTrash);
          continue;
        }
        // Se o texto mudou durante o envio, continua marcado para enviar de novo.
        const changed = drive.isNote(e) && (this.contents[e.id] ?? '') !== sent;
        await this.saveEntry({
          ...cur,
          driveId: r.id,
          modifiedTime: r.modifiedTime,
          baseModified: r.modifiedTime,
          dirtyName: cur.name !== r.name || undefined,
          dirtyContent: changed || undefined,
          dirtyParent: cur.parents?.[0] !== e.parents?.[0] || undefined
        });
        progress = true;
      }
    }
  }

  private async pull() {
    const rootDrive = this.root!.driveId!;
    const remote = await drive.listAll();
    const byDrive = new Map<string, DriveItem>(remote.map((r) => [r.id, r]));
    const inside = (r: DriveItem, depth = 0): boolean => {
      const p = r.parents?.[0];
      if (!p || depth > 50) return false;
      if (p === rootDrive) return true;
      const parent = byDrive.get(p);
      return !!parent && inside(parent, depth + 1);
    };
    const localByDrive = new Map<string, string>();
    for (const e of Object.values(this.items)) if (e.driveId) localByDrive.set(e.driveId, e.id);
    const localId = (driveId: string) => localByDrive.get(driveId) ?? driveId;

    const toFetch: string[] = [];
    const seen = new Set<string>([rootDrive]);
    for (const r of remote) {
      if (r.id === rootDrive || !inside(r)) continue;
      seen.add(r.id);
      const id = localId(r.id);
      const parent = localId(r.parents![0]);
      const cur = this.items[id];
      if (!cur) {
        await this.saveEntry({ ...r, id, driveId: r.id, parents: [parent], baseModified: undefined });
        if (drive.isNote(r)) toFetch.push(id);
        continue;
      }
      if (cur.dirtyContent || cur.dirtyName || cur.dirtyParent) continue; // mudou de novo aqui durante a sincronização
      const changed = cur.modifiedTime !== r.modifiedTime;
      if (changed || cur.name !== r.name || cur.parents?.[0] !== parent) {
        await this.saveEntry({ ...cur, name: r.name, parents: [parent], modifiedTime: r.modifiedTime, size: r.size });
        if (cur.name !== r.name) this.indexNote(id);
      }
      if (drive.isNote(r) && (changed || this.contents[id] === undefined || cur.baseModified !== r.modifiedTime)) {
        toFetch.push(id);
      }
    }

    // Apagados ou movidos para fora do cofre em outro aparelho.
    const removed = Object.values(this.items).filter(
      (e) => e.driveId && !seen.has(e.driveId) && !e.dirtyContent && !e.dirtyName && !e.dirtyParent
    );
    if (removed.length) {
      for (const e of removed) {
        delete this.items[e.id];
        delete this.contents[e.id];
        if (this.index.has(e.id)) this.index.discard(e.id);
        if (this.openNote?.id === e.id) this.openNoteId = null;
      }
      await store.removeEntries(removed.map((e) => e.id));
      this.indexVersion++;
    }

    // Baixa o texto das notas novas ou alteradas (6 por vez).
    this.pendingContent = toFetch.length;
    const worker = async () => {
      for (let id = toFetch.shift(); id; id = toFetch.shift()) {
        const e = this.items[id];
        try {
          if (e?.driveId && !e.dirtyContent) {
            const r = byDrive.get(e.driveId)!;
            const text = await drive.readText(e.driveId);
            if (!this.items[id]?.dirtyContent) {
              this.setText(id, text);
              await this.saveEntry({ ...this.items[id], modifiedTime: r.modifiedTime, baseModified: r.modifiedTime });
            }
          }
        } finally {
          this.pendingContent--;
        }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));

    // Guarda no aparelho os anexos de até 15 MB, para abrir offline.
    for (const e of Object.values(this.items)) {
      if (!e.driveId || drive.isFolder(e) || drive.isNote(e)) continue;
      if (Number(e.size ?? 0) > 15 * 1024 * 1024) continue;
      if (await store.hasBlob(e.id)) continue;
      try {
        await store.putBlob(e.id, await drive.readBlob(e.driveId));
      } catch {
        /* tenta na próxima sincronização */
      }
    }
  }

  /** Cópias criadas por conflito nesta sessão (para avisar o usuário). */
  conflicts = $state<string[]>([]);

  async reset() {
    clearTimeout(this.syncTimer);
    await store.clearAll();
    this.root = null;
    this.items = {};
    this.contents = {};
    this.openNoteId = null;
    this.pendingTrash = [];
    this.lastSync = null;
    this.conflicts = [];
    this.index.removeAll();
    this.indexVersion++;
  }
}

/** Remove caracteres que atrapalham nomes de arquivo e links [[...]]. */
export function sanitize(name: string): string {
  return name.replace(/[\\/:*?"<>|#^[\]]/g, '').trim() || 'Sem título';
}

function sanitizeFile(name: string): string {
  return name.replace(/[\\/:*?"<>|[\]]/g, '').trim() || 'arquivo';
}

export const vault = new Vault();
