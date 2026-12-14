# PDFipad

Gestionnaire de documents et éditeur PDF pour iPad Pro, sous forme de web app installable (PWA). Son ergonomie reprend celle de « Documents » de Readdle, sans en reprendre la marque. Chaque utilisateur se connecte avec **son** compte Google : ses fichiers sont enregistrés dans **son** Google Drive et synchronisés entre ses appareils (PC, iPad), avec une copie locale pour travailler hors ligne.

## Fonctions

**Gestionnaire de fichiers**
- Dossiers, vue grille ou liste, tri, recherche dans tous les fichiers.
- Récents, favoris, tags de couleur, corbeille avec restauration.
- Import depuis l'app Fichiers (iCloud, OneDrive…), les photos ou l'appareil photo, et par glisser-déposer.
- Renommer, dupliquer, déplacer, copier, partager (AirDrop, Enregistrer dans Fichiers…), infos.
- Sélection multiple.
- ZIP : compresser et extraire.
- Conversions en PDF : images, texte, Word (texte), Excel. Fusion de PDF, scanner, PDF vierge.
- Sauvegarde complète en ZIP.

**Visionneuses** : images (zoom, balayage), vidéo, audio, texte (modifiable), Word (.docx) et Excel (.xlsx, .csv).

**Navigateur intégré** : signets et téléchargement de fichiers vers le dossier « Téléchargements », dans la limite de ce que les sites autorisent.

**Éditeur PDF**, organisé comme Documents :
- Onglets d'outils : Favoris, Annoter, Dessiner, Mesure, Insérer, Remplir et signer, Modifier le PDF.
- Toucher un outil déjà actif ouvre ses réglages : forme, couleur, épaisseur, style de bord, remplissage, opacité, police. L'étoile ☆ ajoute l'outil réglé aux Favoris.
- Les PDF ouverts restent disponibles en onglets.
- Police par défaut : Arial.

Fonctions :
- Stylo sensible à la pression de l'Apple Pencil, surligneur, gomme. Mode « Pencil uniquement » (automatique dès que le Pencil a servi sur l'iPad) :
  - la main posée sur l'écran est ignorée ;
  - deux doigts déplacent et zooment ;
  - le Pencil a toujours la priorité : dès qu'il touche l'écran, aucun pincement ni défilement n'est possible ;
  - avec l'outil Main, un doigt fait défiler.
- Texte enrichi : police, taille, gras, italique, souligné, barré, alignement, couleur, fond et bordure. Bulles d'annotation, notes (exportées comme vrais commentaires PDF).
- Formes : ligne, flèche, rectangle, ellipse, polygone, polyligne, nuage de révision. Trait plein ou pointillé, remplissage, opacité.
- Surligner, souligner, barrer ou onduler le texte du document.
- Remplir et signer : date du jour, coche, croix, signature.
- Liens (adresse web ou page du document), exportés comme vrais liens cliquables.
- Commentaires audio : enregistrés au micro et joints au PDF exporté comme pièces jointes.
- Biffer : les zones biffées sont réellement supprimées. La page concernée est convertie en image dans le PDF exporté, donc le texte masqué n'y est plus.
- Compresser un PDF (copie allégée en images JPEG), toutes les pages en images (ZIP).
- Tampons prédéfinis (Approuvé, Visa, Bon pour exécution, Non conforme…) et personnalisables, avec date et auteur automatiques. Signatures manuscrites enregistrées. Images.
- Mesures : distance, périmètre, surface. Échelle par page ou pour tout le document (1:50, 1:100…) ou étalonnage sur une cote connue.
- Accrochage aux objets (façon AutoCAD), bouton à côté des Calques : extrémité, milieu, centre, centre géométrique, quadrant, intersection, perpendiculaire, tangente, proche (au choix avec la flèche). Il s'accroche au dessin vectoriel du plan PDF en sous-face et aux annotations de tous les calques visibles. Il fonctionne pour les lignes, flèches, rectangles, ellipses, polygones, polylignes, nuages (polygone ou rectangle), mesures, étalonnage et le déplacement des sommets. Un plan scanné ou exporté en image n'offre pas de points accrochables.
- Sélection par rectangle ou lasso en pointillés : déplacer, redimensionner, dupliquer, copier-coller, premier plan / arrière-plan, verrouiller.
- Calques : affichage, verrouillage, ordre, déplacement d'objets d'un calque à l'autre.
  - La corbeille de chaque calque le supprime avec ses dessins ; supprimer le dernier calque le remplace par un calque vide. Annuler ↶ restaure tout.
  - Le menu « … » d'un calque permet de le renommer, de sélectionner ses dessins de la page (pour les déplacer, changer leur style ou les supprimer) et d'effacer tous ses dessins en gardant le calque.
  - Les dessins de n'importe quel calque visible et non verrouillé se sélectionnent d'un toucher. La zone de toucher est plus large au doigt qu'au stylet ou à la souris.
  - Toucher un dessin d'un calque verrouillé affiche un message qui explique comment le déverrouiller.
- Bibliothèque d'outils : styles enregistrés, tampons, signatures, éléments réutilisables.
- Pages : miniatures, rotation, duplication, suppression, réorganisation par glisser, insertion (page vierge, PDF, images, photo), extraction.
- Recherche dans le texte, sommaire, signets, liste des annotations exportable en CSV.
- Annuler / rétablir.
- Partage du PDF annoté ou d'origine, export de page en image, impression.

À la fermeture, les annotations sont intégrées au fichier PDF. L'original est conservé à part, ce qui permet de continuer à modifier les annotations par la suite.

## Tester sur ce PC

```powershell
powershell -ExecutionPolicy Bypass -File "C:\Outils Claude\PDFipad\serve.ps1"
```
Puis ouvrir http://localhost:8080 dans Chrome ou Edge.

## Compte Google, synchronisation et sécurité

- **Connexion obligatoire** : sans compte Google autorisé, l'application n'affiche que l'écran de connexion.
- **Un compte = un espace** : chaque utilisateur ne voit que les fichiers de son propre Google Drive. Sur un même appareil, chaque compte a sa propre base locale ; rien n'est jamais mélangé.
- **Accès minimal par défaut** : PDFipad demande deux autorisations, `drive.file` (les fichiers qu'il a créés) et `drive.appdata` (son dossier caché). L'accès à tout le Drive n'est demandé que si vous utilisez la connexion « Google Drive » (voir plus bas).
- **Où sont les fichiers** : dans Google Drive, dossier **PDFipad** (vrais dossiers et fichiers, avec leurs noms). Les annotations modifiables, les PDF d'origine et les réglages partagés (tampons, signatures, styles) sont dans le dossier caché de l'application.
- **Hors ligne** : une copie reste sur l'appareil. Les modifications sont envoyées dès le retour de la connexion. Réglages → « Hors ligne » permet de télécharger tous les fichiers ou seulement ceux qu'on ouvre.
- **Conflits** : si un même fichier est modifié sur deux appareils avant synchronisation, la version de l'appareil est conservée en copie « (conflit) ».
- **Suppression définitive** : le fichier part dans la corbeille de Google Drive, récupérable 30 jours.
- **Déconnexion** (touchez votre nom en bas de la barre latérale) : efface les documents de l'appareil. Ils restent dans Google Drive.
- La connexion Google dure une heure. Ensuite, un bandeau propose de se reconnecter, en une touche. Le travail continue en attendant.
- Aucun mot de passe ni « code secret » n'est stocké dans l'application ou sur GitHub. L'ID client Google de `js/config.js` est public par nature.

### Connexion « Google Drive » (comme dans Documents de Readdle)

Barre latérale → **Connexions → Google Drive** : on parcourt tout son Drive (Mon Drive, Partagé avec moi, Drives partagés) et on recherche par nom.

- **La première fois**, touchez **Autoriser l'accès** : Google demande l'accès complet au Drive (autorisation `drive`). Cet accès est optionnel ; sans lui, la bibliothèque PDFipad fonctionne comme avant.
- **Ouvrir un fichier** : il est téléchargé sur l'appareil et s'ouvre dans l'éditeur. On annote comme d'habitude.
- **Enregistrement automatique** : pendant l'annotation, le PDF annoté **remplace le contenu du fichier d'origine** dans le Drive, au même endroit et sous le même nom.
  - L'envoi part 20 s après le dernier changement, et au plus tard toutes les 2 min si l'on annote sans pause.
  - Il part aussi dès que l'app passe en arrière-plan, et à la fermeture du document.
  - Un envoi interrompu (app fermée, hors ligne) reprend à la réouverture ou au retour du réseau.
  - La barre du bas indique l'état : « Google Drive : envoi… » puis « à jour (heure) ». Google Drive garde l'historique des versions, ce qui permet de revenir en arrière. Les annotations restent modifiables dans PDFipad, sur tous vos appareils.
- **Fichier en lecture seule** (partagé sans droit de modification) ou **Google Docs/Sheets/Slides** (convertis en PDF) : les annotations restent dans PDFipad. Le fichier d'origine n'est pas modifié.
- **Fichier modifié ailleurs** (nouvel indice déposé dans le Drive) : PDFipad le détecte et recharge la nouvelle version. Les annotations non envoyées sont gardées dans une copie « (conflit) ».
- **Envoyer dans le Drive** : dans un dossier du Drive, touchez **+** pour y déposer des fichiers de l'iPad.
- **Menu d'un fichier** (appui long) : « Importer une copie dans Mes fichiers » crée une copie indépendante dans la bibliothèque PDFipad.
- Les fichiers ouverts depuis le Drive apparaissent dans **Récents**, avec le logo Google Drive. Les supprimer de PDFipad ne les supprime jamais du Drive.

### Configuration Google (une seule fois, par l'administrateur de l'app)

1. Sur console.cloud.google.com, créer un projet **PDFipad**.
2. Dans **API et services → Bibliothèque**, activer **Google Drive API**.
3. Dans **Google Auth Platform**, déclarer l'application : nom PDFipad, audience **Externe**.
4. Dans **Audience**, laisser le statut sur **Test** et ajouter les adresses autorisées dans **Utilisateurs test** (100 au maximum). Seules ces adresses peuvent se connecter.
5. Dans **Accès aux données**, ajouter les autorisations `.../auth/drive.file`, `.../auth/drive.appdata` et, pour la connexion « Google Drive », `.../auth/drive` (classée « restreinte » : sans conséquence tant que l'application reste en mode Test).
6. Dans **Clients**, créer un client **Application Web** :
   - origines JavaScript autorisées : `https://cjacob13600-lang.github.io` et `http://localhost:8080` ;
   - URI de redirection autorisés : `https://cjacob13600-lang.github.io/pdfipad/oauth.html` et `http://localhost:8080/oauth.html`.
7. Copier l'ID client dans `js/config.js` (`googleClientId`), puis publier.

### Donner accès à un collaborateur

1. Ajouter son adresse Google dans **Utilisateurs test** (console Google, Google Auth Platform → Audience).
2. Lui envoyer l'adresse de l'application. Il se connecte avec son propre compte : ses documents vont dans son propre Drive, séparés des vôtres.

## Installer sur l'iPad

Safari n'installe une web app que si elle est servie en **HTTPS**. L'application est publiée sur https://cjacob13600-lang.github.io/pdfipad/. Ensuite, sur l'iPad :

1. Ouvrir l'adresse dans **Safari**.
2. Bouton Partager → **Sur l'écran d'accueil**.
3. Lancer PDFipad depuis l'icône et se connecter avec son compte Google.

Pour publier une mise à jour, changer `VERSION` dans `sw.js`.

## Limites connues

- Il n'y a pas de modification simultanée à plusieurs : si le même PDF est annoté sur deux appareils avant synchronisation, ce sont les dernières annotations envoyées qui sont gardées.
- Les fichiers déposés directement dans le dossier Drive « PDFipad » depuis le site Google Drive n'apparaissent pas dans « Mes fichiers ». On les ouvre par **Connexions → Google Drive**.
- Les polices des textes exportés sont les polices standard PDF : Helvetica, Times et Courier. Les caractères hors alphabet latin sont remplacés.
- Les annotations sont intégrées (« aplaties ») dans le PDF exporté, sauf les notes, qui restent de vrais commentaires.
- Les fichiers PowerPoint ne sont pas prévisualisés. La conversion Word ou Excel vers PDF ne garde que le texte et les tableaux.
- Navigateur intégré : beaucoup de sites refusent l'affichage intégré ou le téléchargement direct. Dans ce cas, il faut passer par Safari.

## Bibliothèques (dossier `vendor/`, versions figées)

| Bibliothèque | Version | Usage | Licence |
|---|---|---|---|
| PDF.js (Mozilla) | 4.10.38 | affichage des PDF | Apache-2.0 |
| pdf-lib | 1.17.1 | écriture des PDF | MIT |
| JSZip | 3.10.1 | ZIP | MIT |
| mammoth | 1.8.0 | aperçu Word | BSD-2 |
| SheetJS CE | 0.20.3 | aperçu Excel | Apache-2.0 |
