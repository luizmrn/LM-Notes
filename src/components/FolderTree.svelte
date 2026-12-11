<script lang="ts">
  import FolderTree from './FolderTree.svelte';
  import { vault, type Entry } from '../lib/vault.svelte';
  import { isFolder, noteTitle } from '../lib/drive';
  import { dragEnd, dragLeave, dragOver, dragStart, drop } from '../lib/dnd';

  let { folderId, depth = 0, onopen }: { folderId: string; depth?: number; onopen: () => void } = $props();

  const items = $derived(vault.children(folderId));

  /** Clique direito (ou toque longo no celular) abre "Mover para…". */
  function menu(e: MouseEvent, item: Entry) {
    e.preventDefault();
    vault.moving = item;
  }
</script>

<ul class="tree" role="group">
  {#each items as item (item.id)}
    <li>
      {#if isFolder(item)}
        <button
          class="row folder"
          class:current={vault.currentFolderId === item.id}
          class:drop-target={vault.dropTarget === item.id}
          style:padding-left="{0.5 + depth * 0.9}rem"
          onclick={() => vault.toggle(item)}
          oncontextmenu={(e) => menu(e, item)}
          draggable="true"
          ondragstart={(e) => dragStart(e, item)}
          ondragend={dragEnd}
          ondragover={(e) => dragOver(e, item.id)}
          ondragleave={(e) => dragLeave(e, item.id)}
          ondrop={(e) => drop(e, item.id)}
          aria-expanded={!!vault.expanded[item.id]}
        >
          <span class="chev">{vault.expanded[item.id] ? '▾' : '▸'}</span>
          <span class="name">{item.name}</span>
        </button>
        {#if vault.expanded[item.id]}
          <FolderTree folderId={item.id} depth={depth + 1} {onopen} />
        {/if}
      {:else}
        <button
          class="row note"
          class:active={vault.openNote?.id === item.id}
          style:padding-left="{1.6 + depth * 0.9}rem"
          onclick={() => {
            vault.open(item);
            onopen();
          }}
          oncontextmenu={(e) => menu(e, item)}
          draggable="true"
          ondragstart={(e) => dragStart(e, item)}
          ondragend={dragEnd}
        >
          <span class="name">{noteTitle(item)}</span>
        </button>
      {/if}
    </li>
  {:else}
    <li class="muted empty" style:padding-left="{1.6 + depth * 0.9}rem">Pasta vazia</li>
  {/each}
</ul>
