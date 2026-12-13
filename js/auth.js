// Connexion Google (OAuth 2.0, flux « jeton » pour application sans serveur).
// Le jeton d'accès vit une heure, en mémoire et dans sessionStorage (jamais dans l'adresse ni dans IndexedDB).
import { CONFIG } from './config.js';

const ACCOUNT_KEY = 'pdfipad-account';
const TOKEN_KEY = 'pdfipad-token';
const STATE_KEY = 'pdfipad-oauth-state';

let token = null; // { access, exp, scope }
const listeners = new Set();
export function onAuthChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { for (const fn of listeners) try { fn(isSignedIn()); } catch (e) { console.error(e); } }

export const configured = () => !!CONFIG.googleClientId;
const redirectUri = () => new URL('oauth.html', location.href.split('#')[0].split('?')[0].replace(/[^/]*$/, '')).href;

// ---------- Compte mémorisé sur cet appareil ----------
export function knownAccount() {
  try { return JSON.parse(localStorage.getItem(ACCOUNT_KEY) || 'null'); } catch { return null; }
}
export function rememberAccount(a) { localStorage.setItem(ACCOUNT_KEY, JSON.stringify(a)); }
export function forgetAccount() { localStorage.removeItem(ACCOUNT_KEY); }

// ---------- Jeton ----------
function loadToken() {
  try {
    const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
    if (t && t.exp > Date.now() + 60_000) token = t;
  } catch { }
}
loadToken();

export function isSignedIn() { return !!token && token.exp > Date.now() + 60_000; }
export function hasScope(s) { return isSignedIn() && (token.scope || '').split(/\s+/).includes(s); }
// Autorisations supplémentaires déjà demandées par l'utilisateur (ex. accès à tout le Drive) : redemandées à chaque reconnexion
const EXTRA_KEY = 'pdfipad-extra-scopes';
const extraScopes = () => { try { return JSON.parse(localStorage.getItem(EXTRA_KEY) || '[]'); } catch { return []; } };
export function accessToken() { return isSignedIn() ? token.access : null; }
export function expire() { token = null; try { sessionStorage.removeItem(TOKEN_KEY); } catch { } emit(); }

function hasScopes(scope) {
  const got = new Set((scope || '').split(/\s+/));
  return CONFIG.scopes.every(s => got.has(s));
}

// Traite le fragment « #access_token=… » renvoyé par Google
function acceptFragment(frag) {
  const p = new URLSearchParams(frag || '');
  const expected = sessionStorage.getItem(STATE_KEY) || localStorage.getItem(STATE_KEY);
  if (p.get('error')) throw new Error(p.get('error') === 'access_denied' ? 'Connexion refusée.' : 'Erreur Google : ' + p.get('error'));
  if (!p.get('access_token')) throw new Error('Réponse de connexion incomplète.');
  if (!expected || p.get('state') !== expected) throw new Error('Réponse de connexion invalide (contrôle de sécurité).');
  if (!hasScopes(p.get('scope'))) throw new Error('Les autorisations Google Drive n’ont pas toutes été accordées. Reconnectez-vous et cochez toutes les cases.');
  sessionStorage.removeItem(STATE_KEY); localStorage.removeItem(STATE_KEY);
  token = { access: p.get('access_token'), exp: Date.now() + (+p.get('expires_in') || 3600) * 1000, scope: p.get('scope') };
  sessionStorage.setItem(TOKEN_KEY, JSON.stringify(token));
  emit();
  return token;
}

// Au démarrage : jeton revenu par redirection (cas où la fenêtre surgissante n'a pas pu s'ouvrir)
export function consumeRedirect() {
  let frag = null;
  try { frag = sessionStorage.getItem('pdfipad-oauth'); sessionStorage.removeItem('pdfipad-oauth'); } catch { }
  try {
    const relay = JSON.parse(localStorage.getItem('pdfipad-oauth-relay') || 'null');
    localStorage.removeItem('pdfipad-oauth-relay');
    if (!frag && relay && Date.now() - relay.t < 120_000) frag = relay.frag;
  } catch { }
  if (!frag) return false;
  acceptFragment(frag);
  return true;
}

function authUrl({ hint, select, extra = [] } = {}) {
  const state = crypto.getRandomValues(new Uint32Array(4)).join('-');
  sessionStorage.setItem(STATE_KEY, state);
  localStorage.setItem(STATE_KEY, state); // relais possible entre contextes sur iPad
  const q = new URLSearchParams({
    client_id: CONFIG.googleClientId,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: [...new Set([...CONFIG.scopes, ...extraScopes(), ...extra])].join(' '),
    include_granted_scopes: 'true',
    state,
  });
  if (hint) q.set('login_hint', hint);
  if (select) q.set('prompt', 'select_account consent');
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + q;
}

const isStandalone = () => navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);

// Connexion : fenêtre surgissante, sinon redirection de la page entière. Doit être appelée depuis un geste (toucher, clic).
export function signIn({ select = false, extra = [] } = {}) {
  if (!configured()) return Promise.reject(new Error('Connexion Google non configurée (js/config.js).'));
  if (extra.length) localStorage.setItem(EXTRA_KEY, JSON.stringify([...new Set([...extraScopes(), ...extra])]));
  const acct = knownAccount();
  const url = authUrl({ hint: acct?.email, select: select || !acct || extra.length > 0, extra });
  // Application installée (icône sur l'écran d'accueil) : la connexion se fait dans la fenêtre même de l'application.
  // Sur iPad, une fenêtre séparée ne partage pas toujours son stockage avec l'application : le retour de Google s'y perdait.
  if (isStandalone()) { location.assign(url); return new Promise(() => { }); }
  const w = 480, hgt = 640;
  const pop = window.open(url, 'pdfipad-oauth', `width=${w},height=${hgt},left=${(screen.width - w) / 2},top=${(screen.height - hgt) / 2}`);
  if (!pop) { location.assign(url); return new Promise(() => { }); }
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (frag) => {
      if (done) return; done = true;
      cleanup();
      try { resolve(acceptFragment(frag)); } catch (e) { reject(e); }
    };
    const onMsg = (e) => { if (e.origin === location.origin && e.data?.type === 'pdfipad-oauth') finish(e.data.frag); };
    const onStorage = (e) => {
      if (e.key !== 'pdfipad-oauth-relay' || !e.newValue) return;
      try { const r = JSON.parse(e.newValue); localStorage.removeItem('pdfipad-oauth-relay'); finish(r.frag); } catch { }
    };
    const timer = setInterval(() => {
      let closed = false;
      try { closed = pop.closed; } catch { }
      if (closed && !done) setTimeout(() => { if (!done) { done = true; cleanup(); reject(new Error('Connexion annulée.')); } }, 800);
    }, 500);
    const cleanup = () => { clearInterval(timer); window.removeEventListener('message', onMsg); window.removeEventListener('storage', onStorage); };
    window.addEventListener('message', onMsg);
    window.addEventListener('storage', onStorage);
  });
}

// Déconnexion : révoque le jeton chez Google
export async function signOut() {
  const t = token?.access;
  expire();
  if (t) {
    try { await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=' + encodeURIComponent(t) }); } catch { }
  }
}

export function isAllowed(email) {
  const list = CONFIG.allowed || [];
  if (!list.length) return true;
  const e = (email || '').toLowerCase();
  return list.some(a => { a = a.toLowerCase(); return a.startsWith('@') ? e.endsWith(a) : e === a; });
}
