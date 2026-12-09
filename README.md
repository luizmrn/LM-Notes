# LM Notes

Aplicativo pessoal de notas em Markdown, inspirado no Evernote e no Obsidian. Roda no navegador e
pode ser instalado no Android como app (PWA). As notas ficam no **seu Google Drive** como arquivos
`.md` comuns, que você pode abrir com qualquer editor.

Tudo é gratuito: não há servidor, o app conversa direto com o Google Drive a partir do navegador.

## Como as notas ficam no Drive

```
Meu Drive/
  LM-Notes/                  pasta criada pelo app
    Ideias.md                uma nota
    Ideias.anexos/           anexos da nota "Ideias" (PDFs, imagens)
    Trabalho/                pastas que você criar
      Reunião.md
```

O app usa a permissão `drive.file`: ele só enxerga os arquivos e pastas que ele mesmo criou, e não
tem acesso ao resto do seu Drive. Por isso, notas criadas fora do app (por exemplo, enviando um
`.md` pelo site do Drive) não aparecem nele.

## Configuração única: credencial do Google (grátis, ~5 minutos)

1. Abra o [Google Cloud Console](https://console.cloud.google.com/) com a sua conta Google e crie
   um projeto (por exemplo, `LM Notes`). Não é preciso ativar cobrança.
2. Em **APIs e serviços > Biblioteca**, procure **Google Drive API** e clique em **Ativar**.
3. Abra **Google Auth Platform** (menu > APIs e serviços > Tela de consentimento OAuth) e clique em
   **Começar**:
   - Nome do app: `LM Notes`; e-mail de suporte: o seu.
   - Público-alvo: **Externo**.
   - Conclua o assistente.
4. Em **Público-alvo**, deixe o status em **Teste** e adicione o seu e-mail em **Usuários de teste**.
   (No modo teste só os e-mails listados conseguem entrar, o que é perfeito para uso pessoal.)
5. Em **Clientes**, clique em **Criar cliente**:
   - Tipo: **Aplicativo da Web**.
   - **Origens JavaScript autorizadas**: adicione `http://localhost:5173` (para testar no
     computador) e, quando publicarmos na etapa 4, `https://luizmrn.github.io`.
   - Não precisa de URI de redirecionamento.
6. Copie o **ID do cliente** (termina em `.apps.googleusercontent.com`).
7. Na pasta do projeto, copie `.env.example` para `.env.local` e cole o ID:
   ```
   VITE_GOOGLE_CLIENT_ID=SEU-ID.apps.googleusercontent.com
   ```

O ID do cliente não é segredo (ele aparece no navegador de qualquer forma), mas o `.env.local` fica
fora do Git para facilitar trocar de credencial.

## Versão publicada

O app é publicado automaticamente em **https://luizmrn.github.io/LM-Notes/** a cada mudança na
branch `main` (workflow `.github/workflows/deploy.yml`, que já contém o ID do cliente).

Configuração única no GitHub: **Settings > Pages > Build and deployment > Source: GitHub Actions**.

No Google Cloud, a origem `https://luizmrn.github.io` precisa estar em **Origens JavaScript
autorizadas** do cliente OAuth.

## Instalar no Android

1. Abra https://luizmrn.github.io/LM-Notes/ no Chrome do celular e entre com o Google.
2. Toque em **Instalar app neste aparelho** na barra lateral (ou, no menu ⋮ do Chrome,
   **Adicionar à tela inicial > Instalar**).
3. O LM Notes ganha ícone próprio e abre em tela cheia, inclusive sem internet.

## Anexos

- Na nota, toque em 📎 para escolher arquivos (PDF, imagens, qualquer tipo) ou em 📷 para tirar
  uma foto. No computador também dá para colar (Ctrl+V) ou arrastar imagens para o texto.
- Os arquivos vão para a pasta `<Nome da nota>.anexos` ao lado da nota, no Drive, e o texto ganha
  `![[arquivo]]`, que mostra a imagem (ou um link para o PDF) na visualização.
- Anexos de até 15 MB ficam guardados no aparelho para abrir offline.

## Offline e sincronização

- O indicador abaixo de "LM-Notes" mostra o estado: **Sincronizado**, **Alterações a enviar**,
  **Offline** ou **Toque para sincronizar**.
- O acesso ao Google dura cerca de 1 hora. Depois disso o app continua funcionando normalmente
  com as notas do aparelho; para enviar ao Drive, toque no indicador (abre e fecha um popup
  rápido do Google).
- **Sair** apaga a cópia do aparelho (o Drive não é afetado).

## Rodando no computador (opcional)

Precisa do [Node.js](https://nodejs.org/) 20 ou mais novo.

```bash
npm install
npm run dev        # abre em http://localhost:5173
```

Na primeira vez, o Google mostra o aviso "O Google não verificou este app". Isso é normal para
apps em modo teste: clique em **Continuar**.

Outros comandos: `npm run build` (gera a versão final em `dist/`), `npm run check` (verifica tipos).

## Roteiro

- [x] **Etapa 1:** login com Google, pasta `LM-Notes` no Drive, pastas, criar/editar/renomear notas
  com salvamento automático.
- [x] **Etapa 2:** editor Markdown com visualização (editar, visualizar ou lado a lado), `#tags`
  com aba própria, links `[[Nome da nota]]` (clicar num link para nota inexistente cria a nota),
  "notas que apontam para esta" e busca por texto (Ctrl+K), sem diferenciar acentos. Na busca,
  `#tag` filtra por tag e pode ser combinado com texto: `#trabalho orçamento`.
- [x] **Etapa 3:** tudo fica guardado no aparelho (IndexedDB) e o app abre e edita sem internet.
  As mudanças sobem para o Drive sozinhas quando a conexão volta (e a cada 5 minutos, ao voltar
  para o app e logo depois de cada edição). Se a mesma nota mudou aqui e em outro aparelho, a
  versão do Drive é mantida e a deste aparelho é salva como "Nota (conflito …)".
- [x] **Etapa 4:** anexos (📎 arquivo, 📷 câmera, colar ou arrastar imagens) guardados em
  `<Nota>.anexos/` e embutidos na nota com `![[arquivo]]`, visíveis também offline; app instalável
  no Android e publicação no GitHub Pages.
