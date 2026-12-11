// Arrastar e soltar notas/pastas sobre pastas da árvore (mouse no computador).
import { vault, type Entry } from './vault.svelte';

const TYPE = 'application/x-lmnotes-id';
let dragging: string | null = null;
let hoverTimer: ReturnType<typeof setTimeout> | undefined;

export function dragStart(e: DragEvent, item: Entry) {
  dragging = item.id;
  e.dataTransfer?.setData(TYPE, item.id);
  e.dataTransfer?.setData('text/plain', item.name);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
}

export function dragEnd() {
  dragging = null;
  clearTimeout(hoverTimer);
  vault.dropTarget = null;
}

/** Retorna true se o que está sendo arrastado pode ir para a pasta. */
function canDrop(folderId: string): boolean {
  const item = dragging ? vault.items[dragging] : undefined;
  return !!item && vault.moveProblem(item, folderId) === null;
}

export function dragOver(e: DragEvent, folderId: string) {
  if (!dragging || !canDrop(folderId)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  if (vault.dropTarget !== folderId) {
    vault.dropTarget = folderId;
    // Parado em cima de uma pasta fechada: abre para poder soltar numa subpasta.
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      if (vault.dropTarget === folderId) vault.expanded[folderId] = true;
    }, 700);
  }
}

export function dragLeave(e: DragEvent, folderId: string) {
  const to = e.relatedTarget as Node | null;
  if (to && (e.currentTarget as Node).contains(to)) return;
  if (vault.dropTarget === folderId) vault.dropTarget = null;
}

export async function drop(e: DragEvent, folderId: string) {
  e.preventDefault();
  const id = dragging ?? e.dataTransfer?.getData(TYPE);
  dragEnd();
  const item = id ? vault.items[id] : undefined;
  if (!item) return;
  try {
    await vault.moveItem(item, folderId);
  } catch (err) {
    vault.error = (err as Error).message;
  }
}
