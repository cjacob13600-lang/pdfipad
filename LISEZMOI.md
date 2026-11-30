# PDFipad

Gestionnaire de documents et éditeur PDF pour iPad Pro, sous forme de web app installable (PWA). Son ergonomie reprend celle de « Documents » de Readdle, sans en reprendre la marque. Les fichiers restent stockés **sur l'iPad**, dans le stockage de l'application ; rien n'est envoyé sur un serveur.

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
- Stylo sensible à la pression de l'Apple Pencil, surligneur, gomme. Mode « Pencil uniquement » : le doigt fait défiler.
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
- Sélection par rectangle ou lasso en pointillés : déplacer, redimensionner, dupliquer, copier-coller, premier plan / arrière-plan, verrouiller.
- Calques : affichage, verrouillage, ordre, déplacement d'objets d'un calque à l'autre.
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

## Installer sur l'iPad

Safari n'installe une web app que si elle est servie en **HTTPS**. Il faut donc héberger le dossier (sauf `serve.ps1` et ce fichier) sur un serveur HTTPS. Il peut s'agir d'un serveur interne de l'entreprise, de GitHub Pages ou de Netlify, par exemple. Ensuite, sur l'iPad :

1. Ouvrir l'adresse dans **Safari**.
2. Bouton Partager → **Sur l'écran d'accueil**.
3. Lancer PDFipad depuis l'icône : l'app s'ouvre en plein écran et fonctionne hors ligne.

Pour publier une mise à jour, changer `VERSION` dans `sw.js`.

## Limites connues

- Les données vivent dans le stockage de l'app sur l'iPad. Si l'app est supprimée de l'écran d'accueil, ses fichiers le sont aussi : faites des sauvegardes (menu « Sauvegarde complète »).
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
