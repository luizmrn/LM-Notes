// Login com Google pelo navegador (Google Identity Services, fluxo de token).
// Não há servidor: o token de acesso fica só na sessão do navegador.

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;

// drive.file: o app só enxerga os arquivos e pastas que ele mesmo criou.
// É o escopo mais restrito e não exige verificação do app pelo Google.
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const STORAGE_KEY = 'lmnotes.token';

interface StoredToken {
  accessToken: string;
  expiresAt: number;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void;
}

declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient(config: {
            client_id: string;
            scope: string;
            callback: (resp: TokenResponse) => void;
            error_callback?: (err: { type: string; message?: string }) => void;
          }): TokenClient;
          revoke(token: string, done?: () => void): void;
        };
      };
    };
  }
}

let gisLoaded: Promise<void> | null = null;

function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  gisLoaded ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisLoaded = null;
      reject(new Error('Não foi possível carregar o login do Google. Verifique a conexão.'));
    };
    document.head.appendChild(s);
  });
  return gisLoaded;
}

export function isConfigured(): boolean {
  return !!CLIENT_ID && !CLIENT_ID.startsWith('000000000000');
}

function readStored(): StoredToken | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const t = JSON.parse(raw) as StoredToken;
    // Margem de 1 minuto antes de expirar.
    return t.expiresAt - 60_000 > Date.now() ? t : null;
  } catch {
    return null;
  }
}

export function hasValidToken(): boolean {
  return readStored() !== null;
}

let pending: Promise<string> | null = null;

/**
 * Pede um token ao Google. Abre um popup rápido (que fecha sozinho se você já
 * autorizou o app). `selectAccount` força a escolha de conta.
 */
export function requestToken(selectAccount = false): Promise<string> {
  if (!isConfigured()) {
    return Promise.reject(new Error('Falta configurar VITE_GOOGLE_CLIENT_ID (veja o README).'));
  }
  pending ??= loadGis()
    .then(
      () =>
        new Promise<string>((resolve, reject) => {
          const client = window.google!.accounts.oauth2.initTokenClient({
            client_id: CLIENT_ID!,
            scope: SCOPE,
            callback: (resp) => {
              if (resp.error || !resp.access_token) {
                reject(new Error(resp.error_description || resp.error || 'Login cancelado.'));
                return;
              }
              const t: StoredToken = {
                accessToken: resp.access_token,
                expiresAt: Date.now() + (resp.expires_in ?? 3600) * 1000
              };
              sessionStorage.setItem(STORAGE_KEY, JSON.stringify(t));
              localStorage.setItem('lmnotes.signedInBefore', '1');
              resolve(t.accessToken);
            },
            error_callback: (err) => reject(new Error(err.message || 'Login cancelado.'))
          });
          client.requestAccessToken({ prompt: selectAccount ? 'select_account' : '' });
        })
    )
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** Token válido, renovando sem interação quando possível. */
export async function getToken(): Promise<string> {
  const t = readStored();
  if (t) return t.accessToken;
  return requestToken();
}

export function forgetToken(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}

export function signedInBefore(): boolean {
  return localStorage.getItem('lmnotes.signedInBefore') === '1';
}

export async function signOut(): Promise<void> {
  const t = readStored();
  sessionStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem('lmnotes.signedInBefore');
  if (t && window.google?.accounts?.oauth2) {
    await new Promise<void>((r) => window.google!.accounts.oauth2.revoke(t.accessToken, r));
  }
}
