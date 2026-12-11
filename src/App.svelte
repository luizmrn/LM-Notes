<script lang="ts">
  import { onMount } from 'svelte';
  import FolderTree from './components/FolderTree.svelte';
  import Editor from './components/Editor.svelte';
  import SearchResults from './components/SearchResults.svelte';
  import MoveDialog from './components/MoveDialog.svelte';
  import { dragLeave, dragOver, drop } from './lib/dnd';
  import { vault } from './lib/vault.svelte';
  import { hasValidToken, isConfigured, requestToken, signOut, signedInBefore } from './lib/auth';

  let phase = $state<'login' | 'loading' | 'ready'>('login');
  let loginError = $state('');
  let sidebarOpen = $state(true);
  let query = $state('');
  let tab = $state<'pastas' | 'tags'>('pastas');
  let searchInput: HTMLInputElement | undefined = $state();

  const isMobile = () => window.matchMedia('(max-width: 760px)').matches;
  const closeOnMobile = () => {
    if (isMobile()) sidebarOpen = false;
  };

  function showTag(tag: string) {
    query = '#' + tag;
    sidebarOpen = true;
  }

  function onGlobalKey(e: KeyboardEvent) {
    // Ctrl+K ou Ctrl+Shift+F: buscar
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || (e.shiftKey && e.key.toLowerCase() === 'f'))) {
      e.preventDefault();
      sidebarOpen = true;
      searchInput?.focus();
      searchInput?.select();
    }
  }

  async function start(selectAccount = false) {
    loginError = '';
    phase = 'loading';
    try {
      if (!hasValidToken()) await requestToken(selectAccount);
      await vault.sync();
      if (!vault.root) throw new Error(vault.syncError || 'Não foi possível acessar o Google Drive.');
      phase = 'ready';
    } catch (e) {
      loginError = (e as Error).message;
      phase = 'login';
    }
  }

  /** Botão de sincronizar: pede login de novo se o acesso expirou. */
  async function syncNow() {
    try {
      if (!hasValidToken()) await requestToken();
      await vault.sync();
    } catch (e) {
      vault.error = (e as Error).message;
    }
  }

  // Botão "Instalar app" (Chrome/Android oferece o evento beforeinstallprompt).
  let installPrompt = $state<(Event & { prompt: () => Promise<void> }) | null>(null);
  async function install() {
    const p = installPrompt;
    installPrompt = null;
    await p?.prompt();
  }

  onMount(() => {
    const onBip = (e: Event) => {
      e.preventDefault();
      installPrompt = e as Event & { prompt: () => Promise<void> };
    };
    window.addEventListener('beforeinstallprompt', onBip);
    window.addEventListener('appinstalled', () => (installPrompt = null));
    // Abre direto com a cópia do aparelho, mesmo sem internet.
    void vault.loadLocal().then((ok) => {
      if (ok) {
        phase = 'ready';
        void vault.sync();
      } else if (hasValidToken()) void start();
    });
    const onOnline = () => void vault.sync();
    const onOffline = () => (vault.syncState = 'offline');
    const onVisible = () => document.visibilityState === 'visible' && void vault.sync();
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);
    const every = setInterval(() => void vault.sync(), 5 * 60_000);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBip);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(every);
    };
  });

  async function logout() {
    const pend = vault.pendingChanges;
    const msg = pend
      ? `Há ${pend} alteração(ões) ainda não enviadas ao Drive, que serão perdidas. Sair mesmo assim?`
      : 'Sair e apagar a cópia das notas guardada neste aparelho? (No Drive nada é apagado.)';
    if (!confirm(msg)) return;
    await signOut();
    await vault.reset();
    phase = 'login';
  }

  const syncLabel = $derived.by(() => {
    switch (vault.syncState) {
      case 'syncing':
        return vault.pendingContent > 0 ? `Baixando ${vault.pendingContent}…` : 'Sincronizando…';
      case 'pending':
        return 'Alterações a enviar';
      case 'offline':
        return vault.pendingChanges ? `Offline · ${vault.pendingChanges} a enviar` : 'Offline';
      case 'needs-login':
        return 'Toque para sincronizar';
      case 'error':
        return 'Erro ao sincronizar';
      default:
        return 'Sincronizado';
    }
  });

  async function newNote() {
    try {
      query = '';
      await vault.newNote();
      closeOnMobile();
    } catch (e) {
      vault.error = (e as Error).message;
    }
  }

  async function newFolder() {
    const name = prompt('Nome da nova pasta:');
    if (!name) return;
    try {
      await vault.newFolder(name);
    } catch (e) {
      vault.error = (e as Error).message;
    }
  }

  function selectRoot() {
    if (vault.root) vault.currentFolderId = vault.root.id;
  }

  const currentFolderName = $derived.by(() => {
    const id = vault.currentFolderId;
    if (!id || id === vault.root?.id) return 'LM-Notes';
    return vault.items[id]?.name ?? 'LM-Notes';
  });
</script>

<svelte:window onkeydown={onGlobalKey} />

{#if phase !== 'ready'}
  <main class="login">
    <img src="icon.svg" alt="" width="72" height="72" />
    <h1>LM Notes</h1>
    <p>Suas notas em Markdown, guardadas no seu Google Drive.</p>
    {#if !isConfigured()}
      <p class="error">
        O app ainda não tem um ID de cliente do Google. Siga o passo a passo do README para criar
        e colocar em <code>.env.local</code>.
      </p>
    {:else}
      <button class="primary" onclick={() => start()} disabled={phase === 'loading'}>
        {phase === 'loading' ? 'Conectando…' : signedInBefore() ? 'Continuar' : 'Entrar com Google'}
      </button>
      {#if signedInBefore()}
        <button class="link" onclick={() => start(true)}>Usar outra conta</button>
      {/if}
    {/if}
    {#if loginError}<p class="error">{loginError}</p>{/if}
  </main>
{:else}
  <div class="layout" class:sidebar-open={sidebarOpen}>
    <aside class="sidebar">
      <div class="sidebar-head">
        <button
          class="vault-name"
          class:current={vault.currentFolderId === vault.root?.id}
          class:drop-target={!!vault.root && vault.dropTarget === vault.root.id}
          onclick={selectRoot}
          ondragover={(e) => vault.root && dragOver(e, vault.root.id)}
          ondragleave={(e) => vault.root && dragLeave(e, vault.root.id)}
          ondrop={(e) => vault.root && drop(e, vault.root.id)}
        >
          📒 LM-Notes
        </button>
        <button class="ghost" onclick={logout} title="Sair">Sair</button>
      </div>
      <button
        class="sync sync-{vault.syncState}"
        onclick={syncNow}
        title={vault.syncError || (vault.lastSync ? 'Última sincronização: ' + new Date(vault.lastSync).toLocaleString('pt-BR') : '')}
      >
        <span class="dot"></span>{syncLabel}
      </button>
      {#if vault.conflicts.length}
        <p class="warn">
          {vault.conflicts.length} nota(s) foram alteradas aqui e em outro aparelho. A versão deste aparelho
          foi salva como cópia "(conflito …)".
          <button class="link" onclick={() => (vault.conflicts = [])}>ok</button>
        </p>
      {/if}
      <div class="actions">
        <button class="primary small" onclick={newNote}>+ Nota</button>
        <button class="ghost small" onclick={newFolder}>+ Pasta</button>
      </div>
      {#if installPrompt}
        <button class="install" onclick={install}>⬇ Instalar app neste aparelho</button>
      {/if}
      <div class="search">
        <input
          type="search"
          placeholder="Buscar notas (Ctrl+K)"
          bind:value={query}
          bind:this={searchInput}
          aria-label="Buscar notas por texto ou #tag"
        />
      </div>
      {#if vault.error}
        <p class="error">{vault.error} <button class="link" onclick={() => (vault.error = null)}>ok</button></p>
      {/if}
      {#if query.trim()}
        <nav class="tree-wrap">
          <SearchResults {query} onopen={closeOnMobile} />
        </nav>
      {:else}
        <div class="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'pastas'} class:on={tab === 'pastas'} onclick={() => (tab = 'pastas')}>Pastas</button>
          <button role="tab" aria-selected={tab === 'tags'} class:on={tab === 'tags'} onclick={() => (tab = 'tags')}>Tags</button>
        </div>
        <nav class="tree-wrap">
          {#if tab === 'pastas'}
            <p class="muted where">Criando em: <strong>{currentFolderName}</strong></p>
            <p class="muted where hint">Arraste para mudar de pasta, ou clique com o botão direito.</p>
            {#if vault.root}
              <FolderTree folderId={vault.root.id} onopen={closeOnMobile} />
            {/if}
          {:else}
            <ul class="taglist">
              {#each vault.tagCounts as [tag, count] (tag)}
                <li><button class="row" onclick={() => showTag(tag)}><span class="name">#{tag}</span><span class="muted">{count}</span></button></li>
              {:else}
                <li class="muted small-note">
                  {vault.pendingContent > 0 ? 'Carregando tags…' : 'Nenhuma tag ainda. Escreva #algo numa nota.'}
                </li>
              {/each}
            </ul>
          {/if}
        </nav>
      {/if}
    </aside>
    <button class="backdrop" aria-label="Fechar pastas" onclick={() => (sidebarOpen = false)}></button>
    <section class="content">
      <button class="menu ghost" onclick={() => (sidebarOpen = !sidebarOpen)} aria-label="Mostrar pastas">☰</button>
      {#if vault.openNote}
        {#key vault.openNote.id}
          <Editor note={vault.openNote} ontag={showTag} />
        {/key}
      {:else}
        <div class="placeholder muted">
          <p>Escolha uma nota à esquerda ou crie uma nova.</p>
          <button class="primary" onclick={newNote}>+ Nova nota</button>
        </div>
      {/if}
    </section>
  </div>
{/if}

{#if vault.moving}
  <MoveDialog item={vault.moving} onclose={() => (vault.moving = null)} />
{/if}
