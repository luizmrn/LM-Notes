<script lang="ts">
  import { noteTitle } from '../lib/drive';
  import { vault, type Entry } from '../lib/vault.svelte';
  import { render } from '../lib/markdown';
  import { untrack } from 'svelte';

  let { note, ontag }: { note: Entry; ontag: (tag: string) => void } = $props();

  type Status = 'carregando' | 'salvo' | 'alterado' | 'salvando' | 'erro';
  type Mode = 'editar' | 'ver' | 'dividir';

  const wide = () => window.matchMedia('(min-width: 1000px)').matches;
  const storedMode = localStorage.getItem('lmnotes.mode') as Mode | null;
  let mode = $state<Mode>(storedMode && (storedMode !== 'dividir' || wide()) ? storedMode : wide() ? 'dividir' : 'editar');

  let content = $state('');
  let saved = '';
  let status = $state<Status>('carregando');
  let errorMsg = $state('');
  let title = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loadSeq = 0;
  // Id da nota carregada no editor (o componente é recriado a cada nota).
  const noteId = untrack(() => note.id);

  void load();

  $effect(() => {
    // Mantém o título em dia se a nota for renomeada.
    title = noteTitle(note);
  });

  $effect(() => () => {
    // Ao trocar de nota, salva o que estava pendente.
    if (timer) {
      clearTimeout(timer);
      if (content !== saved) void persist(content);
    }
  });

  async function load() {
    const seq = ++loadSeq;
    const local = vault.contents[noteId];
    if (local !== undefined) {
      content = saved = local;
      status = 'salvo';
      return;
    }
    // Ainda não está no aparelho: baixa do Drive.
    try {
      const text = await vault.ensureContent(noteId);
      if (seq !== loadSeq) return;
      content = saved = text ?? '';
      status = 'salvo';
    } catch (e) {
      if (seq !== loadSeq) return;
      status = 'erro';
      errorMsg = navigator.onLine
        ? (e as Error).message
        : 'Esta nota ainda não foi baixada para o aparelho. Conecte-se à internet para abri-la.';
    }
  }

  // Se a nota mudou em outro aparelho e chegou pela sincronização, mostra a versão nova
  // (desde que não haja edição pendente aqui).
  $effect(() => {
    const remote = vault.contents[noteId];
    if (remote !== undefined && remote !== saved && content === saved && !timer) {
      content = saved = remote;
    }
  });

  function onInput() {
    status = 'alterado';
    clearTimeout(timer);
    timer = setTimeout(save, 800); // salvamento automático no aparelho
  }

  async function persist(text: string) {
    await vault.saveContent(noteId, text);
  }

  async function save() {
    clearTimeout(timer);
    timer = undefined;
    if (content === saved) {
      status = 'salvo';
      return;
    }
    const snapshot = content;
    status = 'salvando';
    try {
      await persist(snapshot);
      saved = snapshot;
      status = content === saved ? 'salvo' : 'alterado';
    } catch (e) {
      status = 'erro';
      errorMsg = (e as Error).message;
    }
  }

  function onKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      void save();
    }
  }

  async function commitTitle() {
    const t = title.trim();
    if (!t || t === noteTitle(note)) {
      title = noteTitle(note);
      return;
    }
    try {
      await vault.renameNote(note, t);
    } catch (e) {
      errorMsg = (e as Error).message;
      status = 'erro';
    }
  }

  async function remove() {
    if (!confirm(`Mover "${noteTitle(note)}" para a lixeira do Drive?`)) return;
    clearTimeout(timer);
    timer = undefined;
    await vault.trashItem(note);
  }

  function setMode(m: Mode) {
    mode = m;
    localStorage.setItem('lmnotes.mode', m);
  }

  const html = $derived(mode === 'editar' ? '' : render(content, (t) => vault.byTitle.has(t.toLowerCase())));

  const backlinks = $derived.by(() => {
    const me = noteTitle(note).toLowerCase();
    return vault.notes.filter((n) => n.id !== note.id && vault.meta[n.id]?.links.includes(me));
  });

  const tags = $derived(vault.meta[note.id]?.tags ?? []);

  function onPreviewClick(e: MouseEvent) {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    if (a.classList.contains('wikilink')) {
      e.preventDefault();
      void save().then(() => vault.openByTitle(a.dataset.note ?? ''));
    } else if (a.classList.contains('tag')) {
      e.preventDefault();
      ontag(a.dataset.tag ?? '');
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="editor">
  <header class="editor-head">
    <input
      class="title"
      bind:value={title}
      onblur={commitTitle}
      onkeydown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
      aria-label="Título da nota"
    />
    <span class="status status-{status}" title={status === 'erro' ? errorMsg : ''}>
      {status === 'erro' ? 'erro' : status}
    </span>
    <div class="modes" role="group" aria-label="Modo de exibição">
      <button class:on={mode === 'editar'} onclick={() => setMode('editar')} title="Editar">✏️</button>
      <button class:on={mode === 'ver'} onclick={() => setMode('ver')} title="Visualizar">👁</button>
      <button class="wide-only" class:on={mode === 'dividir'} onclick={() => setMode('dividir')} title="Lado a lado">◫</button>
    </div>
    <button class="ghost danger" onclick={remove} title="Mover para a lixeira">🗑</button>
  </header>
  {#if status === 'erro'}<p class="error">{errorMsg}</p>{/if}
  <div class="panes mode-{mode}">
    {#if mode !== 'ver'}
      <textarea
        bind:value={content}
        oninput={onInput}
        disabled={status === 'carregando'}
        placeholder="Escreva em Markdown… Use #tags e [[Nome da nota]] para ligar notas."
        spellcheck="true"
      ></textarea>
    {/if}
    {#if mode !== 'editar'}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
      <article class="preview" onclick={onPreviewClick}>
        {@html html}
        {#if tags.length || backlinks.length}
          <footer class="note-foot">
            {#if tags.length}
              <div class="tags">
                {#each tags as t (t)}<button class="tag" onclick={() => ontag(t)}>#{t}</button>{/each}
              </div>
            {/if}
            {#if backlinks.length}
              <h4>Notas que apontam para esta ({backlinks.length})</h4>
              <ul>
                {#each backlinks as b (b.id)}
                  <li><button class="link" onclick={() => vault.open(b)}>{noteTitle(b)}</button></li>
                {/each}
              </ul>
            {/if}
          </footer>
        {/if}
      </article>
    {/if}
  </div>
</div>
