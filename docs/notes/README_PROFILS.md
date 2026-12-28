# Gestion des Profils MyGCFlow

## Vue d'ensemble

La gestion des profils permet aux utilisateurs de sauvegarder, charger et gérer différentes configurations de leur carte geocaching. Chaque profil contient :

- **Paramètres de carte** : fournisseur de tuiles, centre par défaut, zoom
- **Paramètres d'animation** : activation/désactivation, vitesse
- **Paramètres des points** : taille, couleur, forme, halo

## Utilisation

### Interface utilisateur

La section **Profils** est accessible dans l'onglet **Style** de l'application.

#### Créer un profil
1. Cliquez sur **Nouveau**
2. Saisissez un nom pour votre profil
3. Cliquez sur **Créer** — le profil est créé **avec les réglages actuellement affichés** et devient le profil actif

#### Sauvegarder un profil
1. Modifiez les paramètres de votre carte (points, animations, etc.)
2. Cliquez sur **Sauvegarder** pour enregistrer les changements dans le profil actif

Pour enregistrer dans un **autre profil**, la flèche du bouton **Sauvegarder**
ouvre **Enregistrer sous…** : choisissez un profil existant (l'écrasement est
confirmé avant d'écrire) ou saisissez un nouveau nom pour créer un profil.
La destination devient le profil actif ; la source garde ses réglages
enregistrés.

Sans profil actif, **Sauvegarder** propose d'enregistrer les réglages dans un nouveau profil.

#### Charger un profil
- Cliquez sur le nom du profil dans la liste pour l'activer

#### Au redémarrage
MyGCFlow rouvre le **dernier profil utilisé**. L'onglet **Paramètres** propose
un interrupteur **« Toujours démarrer sur ce thème »** qui inverse la règle :
le profil choisi dans le sélecteur « Profil visuel par défaut au démarrage »
est alors restauré à chaque ouverture. Coché sans profil choisi, c'est le
profil actif qui devient le choix ; un choix déjà enregistré est conservé
(même décoché, il resservira au recochage).

#### Actions sur les profils
Chaque profil dispose d'un menu (⋮) avec les options :
- **Dupliquer** : créer une copie du profil ; une modale propose un nom (`<profil>_copy`, complété d'un `(n)` s'il est déjà pris) que l'on peut remplacer avant de valider
- **Renommer** : changer le nom du profil
- **Réinitialiser** : remettre le profil à ses valeurs par défaut
- **Supprimer** : supprimer définitivement le profil

### Stockage

Les profils sont sauvegardés localement dans :
- **Windows** : `%APPDATA%\MyGCFlow\profiles\`
- Chaque profil est un fichier JSON nommé d'après son nom (caractères alphanumériques uniquement)

### API REST

L'application expose une API REST pour la gestion des profils :

#### Endpoints

- `GET /api/profiles` : liste tous les profils
- `GET /api/profiles/<nom>` : récupère un profil spécifique
- `POST /api/profiles` : crée un nouveau profil
- `PUT /api/profiles/<nom>` : sauvegarde un profil
- `POST /api/profiles/<nom>/duplicate` : duplique un profil
- `DELETE /api/profiles/<nom>` : supprime un profil (404 si le profil n'existe pas)
- `POST /api/profiles/<nom>/reset` : réinitialise un profil

#### Exemple d'utilisation

```javascript
// Créer un profil
fetch('/api/profiles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
        name: 'Mon Profil',
        base: null // ou nom d'un profil existant
    })
});

// Sauvegarder un profil
fetch('/api/profiles/Mon Profil', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
        name: 'Mon Profil',
        map: {
            tile_provider: 'OpenStreetMap',
            default_center: [2.3522, 48.8566], // [longitude, latitude]
            default_zoom: 6
        },
        animation: { enabled: true, speed: 1.0 },
        points: { size: 8, color: '#ff5722', shape: 'circle', halo: false }
    })
});
```

### Format JSON des profils

```json
{
  "version": 2,
  "name": "Default",
  "uid": "uuid-unique",
  "map": {
    "tile_provider": "OpenStreetMap",
    "default_center": [2.3522, 48.8566],
    "default_zoom": 6
  },
  "animation": {
    "enabled": true,
    "speed": 1.0
  },
  "points": {
    "size": 8,
    "color": "#ff5722",
    "shape": "circle",
    "halo": false
  }
}
```

## Développement

### Architecture

- **Backend** : `settings_manager.py` (dataclasses + coercition)
- **API** : Endpoints Flask dans `app.py`
- **Frontend** : `static/js/profiles.js` (gestionnaire JavaScript)
- **UI** : Section dans `templates/menu_style.html`

## Profils d'exemple inclus

Au premier lancement, MyGCFlow crée automatiquement 17 profils d'exemple (13 pour le mode principal, 4 pour le mode Évolution). Les
collections ajoutées après coup sont versionnées : une installation existante ne
reçoit que les collections qu'elle n'a pas encore vues, sans faire revenir les
anciens exemples qu'elle a supprimés (voir `EXAMPLE_PROFILE_BATCHES` dans
`settings_manager.py`).

Treize thèmes pour le mode principal, choisis pour ne pas se ressembler : chacun
montre une possibilité que les autres ne montrent pas, sur la page principale
comme sur la page Parcours. Les anciens exemples retirés de la liste (Bonbon
Pop, Océan Bubble, Arcade 80, Coucher Tropical, Forêt Émeraude, Cuivre &
Ardoise, Épure, Aurore Polaire, Signal Technique, Fête Confetti, puis Sakura
Pastel le 2026-12-05 — doublons d'un thème conservé) restent chez ceux qui les avaient déjà reçus.

Tous les thèmes du mode principal sauf « Default » emportent un habillage
Parcours assorti (`parcours_style`, `parcours_info`, `parcours_cards`) :
pastilles, trait de lecture, palette des journées, fiche des caches et, pour
plusieurs, des cartons de lecture propres.

### 🏠 **Default** (Par défaut)
- **Carte** : OpenStreetMap centrée sur Paris (zoom 6)
- **Points** : Cercle avec couleurs GC, halo blanc et flash circulaire par type
- **Animation** : Activée, vitesse normale
- **Usage** : Configuration générale équilibrée et immédiatement lisible

### 🌃 **Nocturne Neon**
- **Carte** : Stamen Toner sombre centrée sur Paris (zoom 7)
- **Points** : Triangles cyan avec halo sombre
- **Trajet** : Activé — trait rose courbe avec lueur et tête pulsée
- **Parcours** : Trait rose fluo, étapes passées atténuées ; fiche « bandeau »
  monochrome magenta en bas de l'image ; cartons en capitales, titre rose
- **Animation** : Activée, légèrement accélérée
- **Usage** : Rendu nocturne fort pour captures, vidéos et démos

### 🎨 **Carnet Aquarelle**
- **Carte** : Watercolor centrée sur la France (zoom 6)
- **Points** : Icônes geocaching avec encarts style carnet, apparition animée
- **Flash** : Aucun — seule l'apparition des icônes donne le mouvement
- **Trajet** : Activé — trait fin en pointillés sépia, comme un tracé d'encre
- **Parcours** : Pastilles colorées par journée en teintes d'encre ; fiche
  manuscrite à côté de la cache ; cartons manuscrits agrandis
- **Usage** : Ambiance voyage, douce et illustrative

### 🗺️ **Atlas Vintage**
- **Carte** : Carte vectorielle en palette papier ancien, centrée sur Lyon (zoom 6)
- **Points** : Triangles terracotta avec bordure crème, apparition animée et
  persistance sur 30 jours
- **Flash** : Implosion terracotta (800 ms, 38 px), comme un tampon qui se pose
- **Parcours** : Pastilles et trait brique, ligne du plan pleine ; fiche serif
  en cartouche de carte ancienne dans le coin inférieur droit (avec la date de
  pose). La carte vectorielle n'a que les contours des pays : à l'échelle d'un
  parcours, le fond est un aplat papier — c'est le cartouche qui situe l'étape
- **Usage** : Rendu cartographique rétro

### 📣 **Présentation Impact**
- **Carte** : OpenStreetMap vue large sur la France (zoom 5)
- **Points** : Cercles de 7 px aux couleurs GC, cernés de sombre
- **Flash** : Carré jaune (50 px) ; titre en 22 px
- **Parcours** : Grosses pastilles colorées par type de cache, trait orange
  épais ; fiche « carte » détaillée (type, poseur) à côté de la cache
- **Usage** : Profil conçu pour présentation, projection ou vidéo

### 🎬 **Cinématique**
- **Carte** : Carte vectorielle sombre centrée sur Paris (zoom 6). C'est le seul
  fond réellement sombre ; il ne montre que les contours des pays, donc il est
  fait pour une vue à l'échelle d'un pays, pas pour un zoom sur une ville.
- **Points** : Couleurs GC avec apparition animée (léger rebond à chaque arrivée)
  et persistance des 30 derniers jours (les caches récentes restent plus claires)
- **Flash** : Impulsion (750 ms, 60 px) — halo et onde ressortent sur le fond sombre
- **Parcours** : Trait blanc fin, étapes passées atténuées ; fiche coupée —
  la lecture avant tout ; cartons de générique (texte seul, capitales, au
  tiers bas). Fond uni à l'échelle d'un parcours (mêmes contours de pays)
- **Usage** : Vidéos et présentations

### 🖋️ **Encre & Papier**
- **Carte** : Stamen Toner clair, vue large sur la France
- **Points** : Cercles noirs minimalistes de 3 px, sans halo ni flash
- **Parcours** : Pastilles noires, trait fin noir ; légendes permanentes —
  le nom de chaque étape atteinte reste écrit, en serif, comme sur une carte
  imprimée
- **Animation** : Désactivée pour privilégier la composition statique
- **Usage** : Exports sobres, impressions et présentations éditoriales

### 🥾 **Randonnée Topo**
- **Carte** : Stadia Outdoors (sentiers, sommets, courbes de niveau) centrée sur les Alpes
- **Points** : Icônes geocaching compactes de 18 px, apparition animée,
  persistance sur 90 jours
- **Trajet** : Activé — sentier en tirets rouille (4 px), courbes douces, arcs
  pour les grands sauts, tête pulsée ; tout le parcours reste affiché
- **Flash** : Cible aux couleurs GC (900 ms, 46 px)
- **Parcours** : Trait coloré par mode de transport (marche, vélo, voiture,
  train, ferry, avion), étapes passées atténuées et aperçu de la suite ; fiche « étiquette »
  à côté de la cache
- **Usage** : Le thème vitrine — parcours régionaux et récits d'itinérance

### 🚗 **Road Trip**
- **Carte** : OpenStreetMap, palette jaune soleil
- **Points** : Cercles orange de 7 px, apparition animée
- **Parcours** : Pastilles et trait aux couleurs de chaque journée (8 teintes),
  numérotation par journée, journées passées atténuées ; fiche « carte » dans
  le coin inférieur gauche ; cartons en bande orange pleine largeur
- **Usage** : Longs itinéraires en journées bien marquées

### Collection geocaching (lot 6)

Quatre thèmes tirés d'objets du jeu, chacun avec un mécanisme du rendu
Parcours que les autres exemples n'utilisent pas.

### 😊 **Found it!**
- **Carte** : OpenStreetMap
- **Points** : Smileys « Found it » des logs (jeu d'icônes `smiley`, 22 px),
  apparition animée, flash étoile jaune
- **Parcours** : Seul exemple en « points du thème » : chaque étape apparaît en
  smiley, numéro à côté ; trait ambre ; étiquette avec le code GC à côté de la
  cache ; carton final signé « TFTC ! »
- **Usage** : Le plus « geocaching » de la liste, joyeux

### 🪖 **Ammo Box**
- **Carte** : Stamen Terrain (relief)
- **Points** : Triangles kaki, flash triangle laiton
- **Parcours** : Pastilles olive numérotées par journée, trait laiton ; fiche
  en bandeau fixe en haut (code GC, contenant, D/T) ; cartons en bande kaki
  pleine largeur au tiers bas, en capitales
- **Usage** : Ambiance boîte militaire, contenant emblématique

### 📟 **GPSr**
- **Carte** : Stamen Toner clair (gris)
- **Points** : Petits points vert sombre, flash « écho » (le signal)
- **Parcours** : Trace seule — ni numéros ni ligne du plan, petites pastilles
  vert LCD, aperçu de la suite ; cadran de données fixe en haut à droite
  (police mono, code GC) ; cartons mono en capitales
- **Usage** : Écran de GPS de randonnée, rendu épuré

### 💗 **Coups de cœur**
- **Carte** : OpenStreetMap
- **Points** : Couleurs GC, persistance sur 30 jours, flash scintillement rose
- **Parcours** : Étapes grises et discrètes ; seules celles où un point
  favori a été donné portent le cœur, lancent l'envol de cœurs et ouvrent la
  fiche (filtre « favoris », avec le nombre de trouvailles de la cache)
- **Usage** : Vidéo des meilleurs moments d'un parcours

### Extension

Pour ajouter un profil d'exemple à une version existante :
1. L'ajouter au dictionnaire de `_create_example_profiles()`
2. Ajouter son nom dans un nouveau lot de `EXAMPLE_PROFILE_BATCHES`
3. Le documenter ici (voir `tests/test_example_profiles.py`)

Pour ajouter de nouveaux paramètres aux profils :
1. Étendre les dataclasses dans `settings_manager.py`
2. Mettre à jour les fonctions de coercition
3. Adapter l'interface utilisateur
4. Mettre à jour les traductions si nécessaire

### Internationalisation

Les textes sont gérés via Flask-Babel. Pour ajouter de nouvelles langues :
1. Ajouter les traductions dans `translations/<lang>/LC_MESSAGES/messages.po`
2. Compiler avec `pybabel compile -d translations`
