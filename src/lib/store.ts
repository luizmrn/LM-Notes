// Cópia local do cofre no aparelho (IndexedDB), para abrir e editar sem internet.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { DriveItem } from './drive';

/** Um arquivo ou pasta do cofre, como guardado no aparelho. */
export interface Entry extends DriveItem {
  /** `id` é local e estável; `driveId` só existe depois de enviado ao Drive. */
  driveId: string | null;
  /** modifiedTime do Drive em que a última edição local se baseou. */
  baseModified?: string;
  dirtyName?: boolean;
  dirtyContent?: boolean;
  /** Mudou de pasta no aparelho e ainda precisa mover no Drive. */
  dirtyParent?: boolean;
}

interface Schema extends DBSchema {
  entries: { key: string; value: Entry };
  texts: { key: string; value: string };
  blobs: { key: string; value: Blob };
  kv: { key: string; value: unknown };
}

let dbp: Promise<IDBPDatabase<Schema>> | null = null;

function db() {
  dbp ??= openDB<Schema>('lmnotes', 1, {
    upgrade(d) {
      d.createObjectStore('entries', { keyPath: 'id' });
      d.createObjectStore('texts');
      d.createObjectStore('blobs');
      d.createObjectStore('kv');
    }
  });
  return dbp;
}

export async function loadAll() {
  const d = await db();
  const [entries, keys, texts] = await Promise.all([
    d.getAll('entries'),
    d.getAllKeys('texts'),
    d.getAll('texts')
  ]);
  const contents: Record<string, string> = {};
  keys.forEach((k, i) => (contents[k] = texts[i]));
  return { entries, contents };
}

/** Cópia simples (sem proxies do Svelte) para gravar no IndexedDB. */
function plain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

export async function putEntry(e: Entry) {
  await (await db()).put('entries', plain(e));
}

export async function putEntries(list: Entry[]) {
  const tx = (await db()).transaction('entries', 'readwrite');
  await Promise.all([...list.map((e) => tx.store.put(plain(e))), tx.done]);
}

export async function putText(id: string, text: string) {
  await (await db()).put('texts', text, id);
}

export async function putBlob(id: string, blob: Blob) {
  await (await db()).put('blobs', blob, id);
}

export async function hasBlob(id: string): Promise<boolean> {
  return (await (await db()).getKey('blobs', id)) !== undefined;
}

export async function getBlob(id: string): Promise<Blob | undefined> {
  return (await db()).get('blobs', id);
}

export async function removeEntries(ids: string[]) {
  const tx = (await db()).transaction(['entries', 'texts', 'blobs'], 'readwrite');
  await Promise.all([
    ...ids.flatMap((id) => [
      tx.objectStore('entries').delete(id),
      tx.objectStore('texts').delete(id),
      tx.objectStore('blobs').delete(id)
    ]),
    tx.done
  ]);
}

export async function getKv<T>(key: string): Promise<T | undefined> {
  return (await db()).get('kv', key) as Promise<T | undefined>;
}

export async function setKv(key: string, value: unknown) {
  await (await db()).put('kv', plain(value), key);
}

export async function clearAll() {
  const d = await db();
  await Promise.all(['entries', 'texts', 'blobs', 'kv'].map((s) => d.clear(s as 'kv')));
}

/** Pede ao navegador para não apagar os dados locais quando faltar espaço. */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    /* sem suporte */
  }
}
