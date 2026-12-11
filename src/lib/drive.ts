// Acesso ao Google Drive via API REST v3, direto do navegador.
//
// Estrutura no Drive:
//   LM-Notes/                 pasta raiz do cofre (criada pelo app)
//     Ideias.md               uma nota
//     Ideias.anexos/          anexos da nota "Ideias" (etapa 4)
//     Trabalho/               subpastas livres
//       Reunião.md

import { forgetToken, getToken } from './auth';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const ROOT_NAME = 'LM-Notes';
export const NOTE_EXT = '.md';
export const ATTACHMENTS_SUFFIX = '.anexos';

const FIELDS = 'id,name,mimeType,modifiedTime,parents,size';

export interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  parents?: string[];
  size?: string;
}

export class DriveError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

async function request(url: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const token = await getToken();
  const res = await fetch(url, {
    ...init,
    headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` }
  });
  if (res.status === 401 && retry) {
    forgetToken();
    return request(url, init, false);
  }
  if (!res.ok) {
    let msg = `Erro do Google Drive (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error?.message) msg += `: ${body.error.message}`;
    } catch {
      /* corpo não é JSON */
    }
    throw new DriveError(msg, res.status);
  }
  return res;
}

function q(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function list(query: string): Promise<DriveItem[]> {
  const out: DriveItem[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      q: query,
      fields: `nextPageToken,files(${FIELDS})`,
      pageSize: '1000',
      orderBy: 'folder,name_natural'
    });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await request(`${API}/files?${params}`);
    const body = (await res.json()) as { files: DriveItem[]; nextPageToken?: string };
    out.push(...body.files);
    pageToken = body.nextPageToken;
  } while (pageToken);
  return out;
}

export function isFolder(item: DriveItem): boolean {
  return item.mimeType === FOLDER_MIME;
}

export function isNote(item: DriveItem): boolean {
  return !isFolder(item) && item.name.toLowerCase().endsWith(NOTE_EXT);
}

export function isAttachmentsFolder(item: DriveItem): boolean {
  return isFolder(item) && item.name.endsWith(ATTACHMENTS_SUFFIX);
}

export function noteTitle(item: DriveItem): string {
  return isNote(item) ? item.name.slice(0, -NOTE_EXT.length) : item.name;
}

/** Encontra (ou cria) a pasta raiz LM-Notes no "Meu Drive". */
export async function ensureRoot(): Promise<DriveItem> {
  const found = await list(
    `name = '${q(ROOT_NAME)}' and mimeType = '${FOLDER_MIME}' and 'root' in parents and trashed = false`
  );
  if (found.length > 0) return found[0];
  return createFolder(ROOT_NAME, 'root');
}

/**
 * Todos os arquivos e pastas que o app enxerga (com o escopo drive.file, só os
 * que ele criou). Uma única listagem paginada, em vez de uma por pasta.
 */
export function listAll(): Promise<DriveItem[]> {
  return list('trashed = false');
}

/** Itens diretamente dentro de uma pasta. */
export function listChildren(folderId: string): Promise<DriveItem[]> {
  return list(`'${q(folderId)}' in parents and trashed = false`);
}

export async function createFolder(name: string, parentId: string): Promise<DriveItem> {
  const res = await request(`${API}/files?fields=${FIELDS}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] })
  });
  return res.json();
}

export async function readText(fileId: string): Promise<string> {
  const res = await request(`${API}/files/${encodeURIComponent(fileId)}?alt=media`);
  return res.text();
}

/** Cria um arquivo com conteúdo (upload multipart). */
export async function createFile(
  name: string,
  parentId: string,
  content: Blob | string,
  mimeType = 'text/markdown'
): Promise<DriveItem> {
  const meta = { name, parents: [parentId], mimeType };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json; charset=UTF-8' }));
  form.append(
    'file',
    typeof content === 'string' ? new Blob([content], { type: `${mimeType}; charset=UTF-8` }) : content
  );
  const res = await request(`${UPLOAD}/files?uploadType=multipart&fields=${FIELDS}`, {
    method: 'POST',
    body: form
  });
  return res.json();
}

export function createNote(title: string, parentId: string, content = ''): Promise<DriveItem> {
  return createFile(title + NOTE_EXT, parentId, content, 'text/markdown');
}

export async function getMeta(fileId: string): Promise<DriveItem & { trashed?: boolean }> {
  const res = await request(`${API}/files/${encodeURIComponent(fileId)}?fields=${FIELDS},trashed`);
  return res.json();
}

export async function readBlob(fileId: string): Promise<Blob> {
  const res = await request(`${API}/files/${encodeURIComponent(fileId)}?alt=media`);
  return res.blob();
}

/** Substitui o conteúdo de uma nota existente. */
export async function writeText(fileId: string, content: string): Promise<DriveItem> {
  const res = await request(
    `${UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=${FIELDS}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'text/markdown; charset=UTF-8' },
      body: content
    }
  );
  return res.json();
}

export async function rename(fileId: string, newName: string): Promise<DriveItem> {
  const res = await request(`${API}/files/${encodeURIComponent(fileId)}?fields=${FIELDS}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: newName })
  });
  return res.json();
}

/** Tira o item das pastas `from` e coloca na pasta `to`. */
export async function move(fileId: string, to: string, from: string[]): Promise<DriveItem> {
  const params = new URLSearchParams({ addParents: to, fields: FIELDS });
  const remove = from.filter((p) => p !== to);
  if (remove.length) params.set('removeParents', remove.join(','));
  const res = await request(`${API}/files/${encodeURIComponent(fileId)}?${params}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  });
  return res.json();
}

/** Move para a lixeira do Drive (recuperável por 30 dias). */
export async function trash(fileId: string): Promise<void> {
  await request(`${API}/files/${encodeURIComponent(fileId)}?fields=id`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true })
  });
}
