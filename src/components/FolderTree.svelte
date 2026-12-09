<script lang="ts">
  import FolderTree from './FolderTree.svelte';
  import { vault } from '../lib/vault.svelte';
  import { isFolder, noteTitle } from '../lib/drive';

  let { folderId, depth = 0, onopen }: { folderId: string; depth?: number; onopen: () => void } = $props();

  const items = $derived(vault.children[folderId] ?? []);
</script>

<ul class="tree" role="group">
  {#each items as item (item.id)}
    <li>
      {#if isFolder(item)}
        <button
          class="row folder"
          class:current={vault.currentFolderId === item.id}
          style:padding-left="{0.5 + depth * 0.9}rem"
          onclick={() => vault.toggle(item)}
          aria-expanded={!!vault.expanded[item.id]}
        >
          <span class="chev">{vault.expanded[item.id] ? '▾' : '▸'}</span>
          <span class="name">{item.name}</span>
          {#if vault.loading[item.id]}<span class="muted">…</span>{/if}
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
            vault.openNote = item;
            vault.currentFolderId = folderId;
            onopen();
          }}
        >
          <span class="name">{noteTitle(item)}</span>
        </button>
      {/if}
    </li>
  {:else}
    {#if !vault.loading[folderId]}
      <li class="muted empty" style:padding-left="{1.6 + depth * 0.9}rem">Pasta vazia</li>
    {/if}
  {/each}
</ul>
