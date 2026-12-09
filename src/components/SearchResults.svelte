<script lang="ts">
  import { vault } from '../lib/vault.svelte';
  import { snippet } from '../lib/search';
  import { noteTitle } from '../lib/drive';
  import type { Entry } from '../lib/vault.svelte';

  let { query, onopen }: { query: string; onopen: () => void } = $props();

  interface Result {
    note: Entry;
    snippet: string;
  }

  // "#tag" filtra por tag; o resto é busca por texto. Dá para combinar: "#trabalho reunião".
  const results = $derived.by((): Result[] => {
    void vault.indexVersion;
    const words = query.trim().split(/\s+/).filter(Boolean);
    const tags = words.filter((w) => w.startsWith('#') && w.length > 1).map((w) => w.slice(1).toLowerCase());
    const text = words.filter((w) => !w.startsWith('#')).join(' ');
    const hasTags = (id: string) =>
      tags.every((t) => vault.meta[id]?.tags.some((nt) => nt === t || nt.startsWith(t + '/')));

    let ids: { id: string; terms: string[] }[];
    if (text) {
      ids = vault.index.search(text).map((r) => ({ id: r.id as string, terms: r.terms }));
    } else {
      ids = vault.notes
        .map((n) => ({ id: n.id, terms: [] as string[] }))
        .sort((a, b) => (vault.items[b.id].modifiedTime ?? '').localeCompare(vault.items[a.id].modifiedTime ?? ''));
    }
    return ids
      .filter((r) => vault.items[r.id] && hasTags(r.id))
      .slice(0, 100)
      .map((r) => ({
        note: vault.items[r.id],
        snippet: snippet((vault.contents[r.id] ?? '').replace(/^#\s.*\n?/, ''), r.terms.length ? r.terms : text.split(/\s+/))
      }));
  });
</script>

<div class="results">
  {#if vault.pendingContent > 0}
    <p class="muted small-note">Indexando notas… faltam {vault.pendingContent}</p>
  {/if}
  {#each results as r (r.note.id)}
    <button
      class="result"
      class:active={vault.openNote?.id === r.note.id}
      onclick={() => {
        vault.open(r.note);
        onopen();
      }}
    >
      <strong>{noteTitle(r.note)}</strong>
      {#if r.snippet}<span class="muted">{r.snippet}</span>{/if}
    </button>
  {:else}
    <p class="muted small-note">Nenhuma nota encontrada.</p>
  {/each}
</div>
