// Page de retour de la connexion Google (oauth.html).
// Transmet le jeton à l'application puis efface l'adresse, pour que le jeton ne reste pas dans l'historique.
(function () {
  var frag = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  var msg = { type: 'pdfipad-oauth', frag: frag };
  try {
    if (window.opener && window.opener !== window) {
      window.opener.postMessage(msg, location.origin);
      window.close();
      return;
    }
  } catch (e) { /* fenêtre d'origine inaccessible : on passe au mode redirection */ }
  // Mode redirection (fenêtre surgissante impossible) : l'application relira le jeton au démarrage.
  try { sessionStorage.setItem('pdfipad-oauth', frag); } catch (e) { }
  // Si l'onglet d'origine est encore ouvert (iPad), on le prévient aussi.
  try { localStorage.setItem('pdfipad-oauth-relay', JSON.stringify({ frag: frag, t: Date.now() })); } catch (e) { }
  location.replace('./');
})();
