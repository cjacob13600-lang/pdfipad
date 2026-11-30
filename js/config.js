// Configuration de la connexion Google.
// L'ID client OAuth n'est pas un secret : il est lié aux adresses autorisées dans la console Google Cloud.
// Ne jamais mettre ici le « code secret du client » : l'application n'en a pas besoin.
export const CONFIG = {
  googleClientId: '799030728529-p25r3fnv0l6gsbl3docf74csl6oejh64.apps.googleusercontent.com',
  // Autorisations demandées : uniquement les fichiers créés par PDFipad (drive.file)
  // et son dossier caché de données internes (drive.appdata). PDFipad ne voit pas le reste du Drive.
  scopes: [
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/drive.appdata',
  ],
  // Restriction facultative : adresses (ou domaines « @exemple.fr ») autorisées.
  // La vraie barrière est la liste des « utilisateurs test » de la console Google.
  allowed: [],
  driveFolderName: 'PDFipad',
};
