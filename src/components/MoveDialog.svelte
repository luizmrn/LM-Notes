<script lang="ts">
  import { onMount } from 'svelte';
  import { vault, type Entry } from '../lib/vault.svelte';
  import { isNote, noteTitle } from '../lib/drive';

  let { item, onclose }: { item: Entry; onclose: () => void } = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  let filter = $state('');
  let error = $state('');

  const targets = $derived(vault.moveTargets(item));
  const shown = $derived.by(() => {
    const f = filter.trim().toLowerCase();
    return f ? targets.filter((t) => t.folder.name.toLowerCase().includes(f)) : targets;
  });

  onMount(() => dialog?.showModal());

  function label(folder: Entry) {
    return folder.id === vault.root?.id ? '📒 LM-Notes' : '📁 ' + folder.name;
  }

  async function choose(folder: Entry) {
    error = '';
    try {
      await vault.moveItem(item, folder.id);
      dialog?.close();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function newFolderHere() {
    const name = prompt('Nome da nova pasta (criada dentro de LM-Notes):');
    if (!name) return;
    try {
      const f = await vault.newFolder(name, vault.root!.id, false);
      await choose(f);
    } catch (e) {
      error = (e as Error).message;
    }
  }
</script>

<dialog bind:this={dialog} class="move-dialog" onclose={onclose}>
  <header>
    <strong>Mover "{isNote(item) ? noteTitle(item) : item.name}" para…</strong>
    <button class="ghost icon" onclick={() => dialog?.close()} aria-label="Fechar">✕</button>
  </header>
  {#if targets.length > 8}
    <input type="search" placeholder="Filtrar pastas" bind:value={filter} aria-label="Filtrar pastas" />
  {/if}
  {#if error}<p class="error">{error}</p>{/if}
  <ul>
    {#each shown as { folder, depth } (folder.id)}
      {@const here = item.parents?.[0] === folder.id}
      <li>
        <button
          class="row"
          style:padding-left="{0.6 + (filter.trim() ? 0 : depth) * 1}rem"
          disabled={here}
          onclick={() => choose(folder)}
        >
          <span class="name">{label(folder)}</span>
          {#if here}<span class="muted">(atual)</span>{/if}
        </button>
      </li>
    {:else}
      <li class="muted empty-msg">Nenhuma pasta encontrada.</li>
    {/each}
  </ul>
  <footer>
    <button class="ghost small" onclick={newFolderHere}>+ Nova pasta</button>
  </footer>
</dialog>
