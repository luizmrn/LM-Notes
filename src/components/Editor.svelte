<script lang="ts">
  import { noteTitle } from '../lib/drive';
  import type { Entry as EntryT } from '../lib/store';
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

  // ------------------------------------------------------------ anexos
  let textarea: HTMLTextAreaElement | undefined = $state();
  let preview: HTMLElement | undefined = $state();
  let fileInput: HTMLInputElement | undefined = $state();
  let cameraInput: HTMLInputElement | undefined = $state();
  let attaching = $state(false);

  const attachments = $derived(vault.attachments(note.id));

  function insertAtCursor(text: string) {
    const ta = textarea;
    const start = ta ? ta.selectionStart : content.length;
    const end = ta ? ta.selectionEnd : content.length;
    const before = content.slice(0, start);
    const sep = before && !before.endsWith('\n') ? '\n' : '';
    content = before + sep + text + '\n' + content.slice(end);
    onInput();
    queueMicrotask(() => {
      if (!ta) return;
      const pos = start + sep.length + text.length + 1;
      ta.focus();
      ta.setSelectionRange(pos, pos);
    });
  }

  async function addFiles(files: FileList | File[] | null) {
    if (!files || !files.length) return;
    attaching = true;
    try {
      const folder = await vault.ensureAttachmentsFolder(noteId);
      const lines: string[] = [];
      for (const f of Array.from(files)) {
        let name = f.name;
        // Foto da câmera/área de transferência costuma vir como "image.png".
        if (!name || /^image\.(png|jpe?g)$/i.test(name)) {
          const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
          name = `Foto ${new Date().toLocaleString('pt-BR').replace(/[/:]/g, '-').replace(',', '')}.${ext}`;
        }
        const e = await vault.addFile(f, name, folder.id);
        lines.push(`![[${e.name}]]`);
      }
      insertAtCursor(lines.join('\n'));
      if (mode === 'editar' && files.length) {
        /* continua editando; a imagem aparece na visualização */
      }
    } catch (e) {
      status = 'erro';
      errorMsg = (e as Error).message;
    } finally {
      attaching = false;
      if (fileInput) fileInput.value = '';
      if (cameraInput) cameraInput.value = '';
    }
  }

  function onPaste(e: ClipboardEvent) {
    const files = e.clipboardData?.files;
    if (files && files.length) {
      e.preventDefault();
      void addFiles(files);
    }
  }

  function onDrop(e: DragEvent) {
    if (e.dataTransfer?.files.length) {
      e.preventDefault();
      void addFiles(e.dataTransfer.files);
    }
  }

  const urls = new Map<string, string>();
  async function blobUrl(id: string): Promise<string | null> {
    if (urls.has(id)) return urls.get(id)!;
    const blob = await vault.fileBlob(id);
    if (!blob) return null;
    const u = URL.createObjectURL(blob);
    urls.set(id, u);
    return u;
  }
  $effect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)));

  async function openFile(id: string) {
    // Abre a aba já no clique (o navegador bloqueia popups abertos depois de esperar).
    const w = window.open('', '_blank');
    try {
      const u = await blobUrl(id);
      if (!u) throw new Error('Arquivo ainda não baixado. Conecte-se à internet.');
      if (w) w.location.href = u;
      else window.location.href = u;
    } catch (e) {
      w?.close();
      alert((e as Error).message);
    }
  }

  async function removeAttachment(a: EntryT) {
    if (!confirm(`Mover o anexo "${a.name}" para a lixeira do Drive?`)) return;
    await vault.trashItem(a);
  }

  // Troca os marcadores ![[arquivo]] da visualização pela imagem/PDF de verdade.
  $effect(() => {
    void html;
    const root = preview;
    if (!root) return;
    for (const el of root.querySelectorAll<HTMLElement>('.embed')) {
      const name = el.dataset.file ?? '';
      const file = vault.findFile(name, noteId);
      if (!file) {
        el.classList.add('missing');
        el.title = 'Anexo não encontrado';
        continue;
      }
      const isImage = file.mimeType.startsWith('image/') && !el.classList.contains('as-link');
      el.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        void openFile(file.id);
      };
      if (isImage) {
        void blobUrl(file.id).then((u) => {
          if (!u || !el.isConnected) return;
          const img = document.createElement('img');
          img.src = u;
          img.alt = el.dataset.label ?? name;
          img.loading = 'lazy';
          el.replaceChildren(img);
          el.classList.add('image');
        }).catch(() => (el.title = 'Imagem disponível só com internet'));
      } else {
        el.classList.add('file');
        el.textContent = (file.mimeType === 'application/pdf' ? '📄 ' : '📎 ') + (el.dataset.label ?? name);
      }
    }
  });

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
    <button class="ghost icon" onclick={() => fileInput?.click()} title="Anexar arquivo" disabled={attaching}>📎</button>
    <button class="ghost icon" onclick={() => cameraInput?.click()} title="Tirar foto" disabled={attaching}>📷</button>
    <input bind:this={fileInput} type="file" multiple hidden onchange={(e) => addFiles((e.currentTarget as HTMLInputElement).files)} />
    <input bind:this={cameraInput} type="file" accept="image/*" capture="environment" hidden onchange={(e) => addFiles((e.currentTarget as HTMLInputElement).files)} />
    <div class="modes" role="group" aria-label="Modo de exibição">
      <button class:on={mode === 'editar'} onclick={() => setMode('editar')} title="Editar">✏️</button>
      <button class:on={mode === 'ver'} onclick={() => setMode('ver')} title="Visualizar">👁</button>
      <button class="wide-only" class:on={mode === 'dividir'} onclick={() => setMode('dividir')} title="Lado a lado">◫</button>
    </div>
    <button class="ghost icon" onclick={() => (vault.moving = note)} title="Mover para…" aria-label="Mover para outra pasta">📁</button>
    <button class="ghost danger" onclick={remove} title="Mover para a lixeira">🗑</button>
  </header>
  {#if status === 'erro'}<p class="error">{errorMsg}</p>{/if}
  <div class="panes mode-{mode}">
    {#if mode !== 'ver'}
      <textarea
        bind:this={textarea}
        onpaste={onPaste}
        ondrop={onDrop}
        bind:value={content}
        oninput={onInput}
        disabled={status === 'carregando'}
        placeholder="Escreva em Markdown… Use #tags e [[Nome da nota]] para ligar notas."
        spellcheck="true"
      ></textarea>
    {/if}
    {#if mode !== 'editar'}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
      <article class="preview" bind:this={preview} onclick={onPreviewClick}>
        {@html html}
        {#if tags.length || backlinks.length || attachments.length}
          <footer class="note-foot">
            {#if tags.length}
              <div class="tags">
                {#each tags as t (t)}<button class="tag" onclick={() => ontag(t)}>#{t}</button>{/each}
              </div>
            {/if}
            {#if attachments.length}
              <h4>Anexos ({attachments.length})</h4>
              <ul class="attachments">
                {#each attachments as a (a.id)}
                  <li>
                    <button class="link" onclick={() => openFile(a.id)}>{a.mimeType === 'application/pdf' ? '📄' : a.mimeType.startsWith('image/') ? '🖼' : '📎'} {a.name}</button>
                    {#if !a.driveId}<span class="muted"> (a enviar)</span>{/if}
                    <button class="link danger" onclick={() => removeAttachment(a)} title="Remover anexo">remover</button>
                  </li>
                {/each}
              </ul>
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
