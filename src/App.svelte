<script lang="ts">
  import { onMount } from 'svelte';
  import FolderTree from './components/FolderTree.svelte';
  import Editor from './components/Editor.svelte';
  import { vault } from './lib/vault.svelte';
  import { hasValidToken, isConfigured, requestToken, signOut, signedInBefore } from './lib/auth';

  let phase = $state<'login' | 'loading' | 'ready'>('login');
  let loginError = $state('');
  let sidebarOpen = $state(true);

  async function start(selectAccount = false) {
    loginError = '';
    phase = 'loading';
    try {
      if (!hasValidToken()) await requestToken(selectAccount);
      await vault.init();
      phase = 'ready';
    } catch (e) {
      loginError = (e as Error).message;
      phase = 'login';
    }
  }

  onMount(() => {
    // Se já há um token desta sessão, entra direto.
    if (hasValidToken()) void start();
  });

  async function logout() {
    await signOut();
    vault.root = null;
    vault.children = {};
    vault.openNote = null;
    phase = 'login';
  }

  async function newNote() {
    try {
      await vault.newNote();
      if (window.matchMedia('(max-width: 760px)').matches) sidebarOpen = false;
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
    for (const list of Object.values(vault.children)) {
      const f = list.find((i) => i.id === id);
      if (f) return f.name;
    }
    return 'LM-Notes';
  });
</script>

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
        <button class="vault-name" class:current={vault.currentFolderId === vault.root?.id} onclick={selectRoot}>
          📒 LM-Notes
        </button>
        <button class="ghost" onclick={logout} title="Sair">Sair</button>
      </div>
      <div class="actions">
        <button class="primary small" onclick={newNote}>+ Nota</button>
        <button class="ghost small" onclick={newFolder}>+ Pasta</button>
      </div>
      <p class="muted where">Criando em: <strong>{currentFolderName}</strong></p>
      {#if vault.error}
        <p class="error">{vault.error} <button class="link" onclick={() => (vault.error = null)}>ok</button></p>
      {/if}
      <nav class="tree-wrap">
        {#if vault.root}
          <FolderTree folderId={vault.root.id} onopen={() => {
            if (window.matchMedia('(max-width: 760px)').matches) sidebarOpen = false;
          }} />
        {/if}
      </nav>
    </aside>
    <button class="backdrop" aria-label="Fechar pastas" onclick={() => (sidebarOpen = false)}></button>
    <section class="content">
      <button class="menu ghost" onclick={() => (sidebarOpen = !sidebarOpen)} aria-label="Mostrar pastas">☰</button>
      {#if vault.openNote}
        {#key vault.openNote.id}
          <Editor note={vault.openNote} />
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
