// Démarrage : l'application ne s'ouvre qu'avec un compte Google connecté (ou déjà connecté sur cet appareil).
import * as A from './auth.js';
import * as S from './store.js';
import * as D from './drive.js';
import { icon } from './icons.js';

const host = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function loginScreen(error = '') {
  host.innerHTML = `
    <div class="login">
      <div class="login-card">
        <div class="login-logo">${icon('pdf', 40)}</div>
        <h1>PDFipad</h1>
        <p>Connectez-vous avec votre compte Google pour accéder à vos documents.</p>
        <p class="login-small">Vos fichiers sont enregistrés dans <b>votre</b> Google Drive, dans un dossier « PDFipad ».
        Ils sont synchronisés entre vos appareils et personne d’autre n’y a accès.
        PDFipad ne voit que les fichiers qu’il a lui-même créés, pas le reste de votre Drive.</p>
        ${A.configured() ? `<button class="login-btn" id="go">Se connecter avec Google</button>`
          : `<p class="login-err">La connexion Google n’est pas encore configurée (ID client manquant dans js/config.js).</p>`}
        ${error ? `<p class="login-err">${esc(error)}</p>` : ''}
      </div>
    </div>`;
  const go = document.getElementById('go');
  if (go) go.onclick = async () => {
    go.disabled = true; go.textContent = 'Connexion…';
    try { await A.signIn({ select: true }); await afterToken(); }
    catch (e) { loginScreen(e.message); }
  };
}

async function afterToken() {
  const u = await D.about();
  if (!A.isAllowed(u.emailAddress)) {
    await A.signOut();
    return loginScreen(`Le compte ${u.emailAddress} n’est pas autorisé à utiliser PDFipad.`);
  }
  const acct = { key: u.permissionId, email: u.emailAddress, name: u.displayName };
  A.rememberAccount(acct);
  await enter(acct, { fresh: true });
}

async function enter(acct, { fresh = false } = {}) {
  S.useAccount(acct.key);
  window.PDFIPAD_ACCOUNT = acct;
  await import('./app.js');
  const Y = await import('./sync.js');
  Y.start();
  if (fresh) {
    const n = await S.legacyFileCount();
    if (n) {
      await Y.syncNow();
      const { confirmDlg, toast } = await import('./ui.js');
      const ok = await confirmDlg(`${n} fichier${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''} sur cet appareil avant la connexion ${n > 1 ? 'ont été trouvés' : 'a été trouvé'}. Les ajouter à votre compte (et donc à votre Google Drive) ?`,
        { title: 'Fichiers existants', ok: 'Ajouter', cancel: 'Les effacer' });
      if (ok) { await S.importLegacy(); toast('Fichiers ajoutés, envoi vers Google Drive…'); Y.syncNow(); }
      else await S.dropLegacy();
    }
  }
}

(async () => {
  let redirected = false;
  try { redirected = A.consumeRedirect(); }
  catch (e) { return loginScreen(e.message); }
  const acct = A.knownAccount();
  try {
    if (redirected) {
      // retour de redirection : vérifier que c'est le même compte que celui de l'appareil
      const u = await D.about();
      if (acct && acct.key !== u.permissionId) {
        await A.signOut();
        if (acct) return enter(acct).then(async () => (await import('./ui.js')).toast(`Compte différent : reconnectez-vous avec ${acct.email}`, 5000));
      }
      if (!acct) return afterToken();
    }
    if (acct) return enter(acct);
    loginScreen();
  } catch (e) {
    loginScreen(e.message);
  }
})();
