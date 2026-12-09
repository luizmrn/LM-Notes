<script lang="ts">
  import { readText, writeText, noteTitle, type DriveItem } from '../lib/drive';
  import { vault } from '../lib/vault.svelte';

  let { note }: { note: DriveItem } = $props();

  type Status = 'carregando' | 'salvo' | 'alterado' | 'salvando' | 'erro';
  let content = $state('');
  let saved = '';
  let status = $state<Status>('carregando');
  let errorMsg = $state('');
  let title = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loadSeq = 0;

  // Recarrega quando outra nota é aberta.
  $effect(() => {
    const id = note.id;
    title = noteTitle(note);
    void load(id);
    return () => {
      // Salva o que estava pendente antes de trocar de nota.
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
        if (content !== saved) void writeText(id, content);
      }
    };
  });

  async function load(id: string) {
    const seq = ++loadSeq;
    status = 'carregando';
    try {
      const text = await readText(id);
      if (seq !== loadSeq) return;
      content = saved = text;
      status = 'salvo';
    } catch (e) {
      if (seq !== loadSeq) return;
      status = 'erro';
      errorMsg = (e as Error).message;
    }
  }

  function onInput() {
    status = 'alterado';
    clearTimeout(timer);
    timer = setTimeout(save, 1500); // salvamento automático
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
      await writeText(note.id, snapshot);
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
      {status === 'erro' ? 'erro ao salvar' : status}
    </span>
    <button class="ghost" onclick={save} disabled={status === 'salvo'}>Salvar</button>
    <button class="ghost danger" onclick={remove} title="Mover para a lixeira">🗑</button>
  </header>
  {#if status === 'erro'}<p class="error">{errorMsg}</p>{/if}
  <textarea
    bind:value={content}
    oninput={onInput}
    disabled={status === 'carregando'}
    placeholder="Escreva em Markdown…"
    spellcheck="true"
  ></textarea>
</div>
