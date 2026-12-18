# Carroyage-JMT — Documentation technique

**Version applicative** : 23.39
**Public visé** : développeurs et mainteneurs du projet
**Date de mise à jour** : 2026-10-14
**Dépôt** : https://github.com/BaDjams/Carroyage-JMT — miroir GitLab : https://gitlab.example.com/org/Carroyage-JMT

---

## Table des matières

1. [Vue d'ensemble](#1-vue-densemble)
2. [Stack technique](#2-stack-technique)
3. [Architecture générale](#3-architecture-générale)
4. [Modes opérationnels](#4-modes-opérationnels)
5. [Référence des fichiers](#5-référence-des-fichiers)
6. [Systèmes de carroyage](#6-systèmes-de-carroyage)
7. [Couches cartographiques](#7-couches-cartographiques-map-layersjs)
8. [Pipelines d'export](#8-pipelines-dexport)
9. [Street View & DualMaps](#9-street-view--dualmaps)
10. [Service Worker / PWA](#10-service-worker--pwa)
11. [Configuration & secrets](#11-configuration--secrets)
12. [Build & déploiement](#12-build--déploiement)
13. [CI/CD GitLab](#13-cicd-gitlab)
14. [Conventions de code et patterns](#14-conventions-de-code-et-patterns)
15. [Maintenance & évolutions](#15-maintenance--évolutions)
16. [Troubleshooting](#16-troubleshooting)

---

## 1. Vue d'ensemble

**Carroyage-JMT** (alias **CADO**) est une application web monopage (PWA) écrite en HTML/CSS/JavaScript pur, sans étape de bundling. Elle permet de générer des carroyages tactiques (grilles de référence) sur fond cartographique selon cinq systèmes de coordonnées (CADO, UTM, MGRS, CFSI, DFCI), de les exporter dans plusieurs formats (KML, KMZ, GeoJSON, GPX, CSV, MBTiles, PNG haute résolution), de prévisualiser en temps réel sur carte Leaflet et de fonctionner hors-ligne grâce à un service worker.

**Domaine d'usage** : opérations de terrain (sécurité civile, gendarmerie, drones DJI, recherches en zones étendues).

**URL de production** : https://app.example.com (déploiement Docker derrière nginx-proxy).

---

## 2. Stack technique

| Couche | Technologie |
|---|---|
| Front-end | HTML5, CSS3, JavaScript ES2017+ vanilla (pas de framework) |
| UI | Tailwind CSS (précompilé) + Flowbite + style.css |
| Cartographie | Leaflet 1.x + Leaflet.draw |
| SQLite navigateur | sql.js (WASM) — `sql-wasm.js` + `sql-wasm.wasm` |
| Compression | JSZip + FileSaver.js |
| Encodage géo | Open Location Code (Plus Codes) |
| PWA | Service Worker natif + manifest.json |
| Stockage local | localStorage (icônes POI) + OPFS (Origin Private File System) pour gros MBTiles |
| Build (icônes) | Python 3 + Pillow |
| Conteneurisation | nginx:alpine-slim (Docker) |
| CI/CD | GitLab CI (`docker:dind` + auto-deploy via push de tag) |

**Aucun gestionnaire de paquets JS** (pas de `package.json`). Toutes les libs tierces sont vendorées dans le repo.

---

## 3. Architecture générale

### 3.1 Structure SPA monolithique

`index.html` (~150 KB) contient toute l'UI dans un unique document. Les trois modes opérationnels sont des `<div>` cachés/affichés via JS :

```
#cado-mode-container       → Mode 1 (Carroyage rapide CADO)
#zone-mode-container       → Mode 2 (Export de zone)
#creator-mode-container    → Mode 3 (Créer MBTiles)
```

Le bouton de bascule porte un attribut `data-mode` lu par le routeur JS dans `index.html`.

### 3.2 Ordre de chargement des scripts

L'ordre dans `index.html` est important — plusieurs fichiers exposent des variables globales utilisées par les suivants :

```
1. version.js          → APP_VERSION
2. JSZip / FileSaver   → libs tierces
3. utilities.js        → fonctions partagées (rotation, conversions)
4. map-layers.js       → MAP_LAYERS (fonds), MAP_OVERLAYS (surcouches), clés API
   wmtsCapabilities.js → lecture d'un GetCapabilities WMTS (copie conforme de CadoTour)
   wmtsFlux.js         → flux WMTS saisis, proposés comme fonds (§7.11)
   fonds.js            → choix du fond et des surcouches, menu de la carte
5. icons.js / icons-catalog.js → ICON_LIBRARY, ICON_CATALOG
6. carroyageCado.js    → générateur CADO + init Leaflet mode 1
7. carroyageCFSI.js    → CFSI_UTILS
7b. carroyageDFCI.js   → DFCI_UTILS, drawDfciGrid (s'appuie sur CFSI_UTILS pour la projection)
7b'. carroyageNautique.js → NAUTIC_UTILS, drawNauticGridOnCanvas, drawNauticGridDigital (export de zone)
7c. adaptiveInk.js     → createGridInk, resolveStaticGridColor (couleur adaptative)
8. carroyageUTM.js     → WGS84_to_UTM, WGS84_to_MGRS
9. zoneDownloader.js   → orchestrateur mode 2
10. carroyageToMbtiles.js / carroyageToCSV.js → exports
11. seedManager.js     → code de recréation (§8.6)
11b. jobSteps.js       → JobSteps : étapes des tâches du mode 3 (§5.4)
12. tileSource.js      → abstraction MBTiles/online
13. mbtilesCreator.js  → mode 3
14. settingsManager.js → gestion icônes utilisateur
15. imagetoprint.js    → export PNG haute résolution
16. isobathes.js       → lignes de profondeur (chargé à la demande, cf. §7.9)
17. fileToMbtilesCore.js / fileToMbtiles.js → « Générer depuis un fichier » (chargés à la demande,
    puis vendor/pdfjs, vendor/geotiff, vendor/proj4 selon le fichier ouvert, cf. §5.4)
```

### 3.3 État global (variables `window`)

| Variable | Rôle |
|---|---|
| `window.cadoMap`, `window.zoneMap`, `window.creatorMap` | instances Leaflet par mode |
| `window.userPOIs` | tableau des points d'intérêt utilisateur |
| `loadedCadoKmlFeatures`, `loadedZoneKmlFeatures` | features KML importées |
| `cadoKmlResources`, `kmlResources` | images embarquées dans KMZ importés |
| `currentIconLibrary` | bibliothèque d'icônes courante (modifiable) |
| `MAP_LAYERS`, `MAP_OVERLAYS`, `ICON_LIBRARY`, `ICON_CATALOG` | catalogues statiques |
| `CFSI_UTILS`, `DFCI_UTILS`, `WGS84_to_UTM`, `WGS84_to_MGRS` | namespaces de conversion |

### 3.4 Contrats inter-modules via le DOM

Plutôt que des imports/exports, les modules communiquent via des IDs DOM stables. Modifier ces IDs casse le couplage :

| ID / classe | Lecteur principal | Écrivain principal |
|---|---|---|
| `#decimal-coords`, `#dms-coords`, `#utm-coords`, `#mercator-coords` | carroyageCado.js | UI utilisateur |
| `#cado-interactive-map` | carroyageCado.js (init) | — |
| `#zone-interactive-map` | zoneDownloader.js | — |
| `#creator-interactive-map` | mbtilesCreator.js | — |
| `.grid-parameter` (classe) | carroyageCado.js (debounce 400ms) | UI |
| `.color-option[data-color][data-name]` | carroyageCado.js, zoneDownloader.js | — |
| `#settings-modal` | settingsManager.js | — |
| `.mbtiles-status-badge`, `.mbtiles-info-bar` | tileSource.js | — |
| `#cado-mbtiles-input`, `#zone-mbtiles-input` | tileSource.js | — |

---

## 4. Modes opérationnels

### Mode 1 — Carroyage rapide (CADO)

Génère un quadrillage CADO **centré sur un point unique** (lat/lon en décimal, DMS, DM, UTM, MGRS ou Mercator). Aperçu temps réel sur carte Leaflet, exports KML/KMZ/GeoJSON/GPX/CSV/PNG/MBTiles.

**Fichier pivot** : `carroyageCado.js` (~43 KB).

**Code de recréation** : champ `#cado-recreation-code` en tête du bloc 2, cf. §8.6.

**Zoom forcé** (options avancées du carroyage, `#cado-forced-zoom`) : en « Automatique », l'image est assemblée au zoom de `calculateOptimalZoom` (≈ 4000 px de large, plafonné au zoom du fond). Un zoom choisi est appliqué tel quel par `checkForcedZoom` (`imagetoprint.js`) pour refaire une image identique à une précédente, le zoom étant lu dans son cartouche. Il est refusé, jamais substitué, s'il dépasse le `maxZoom` du fond, s'il manque au MBTiles chargé, ou si la carte dépasserait 16 384 px de côté ou 16 384 × 8 192 px ; le message donne alors le zoom maximal utilisable. Le rappel `#cado-forced-zoom-note` reste affiché sous « Générer l'image » tant qu'un zoom est forcé. Exports image seulement : KML, MBTiles et CSV n'ont pas de fond.

**Transparence, taille du texte et des icônes** (options avancées, `#transparency`, `#label-size`, `#icon-size`) : valent pour l'image comme pour le KML et l'aperçu (`drawCadoElementsOnCanvas`, `utilities.js`). La transparence s'applique aux traits, tracés d'un seul trait en couleur fixe pour que les croisements ne foncent pas ; les étiquettes restent opaques. La taille du texte multiplie la police par défaut (1,2 → 75 % de la case) ; `cadoLabelFontSize` la réduit s'il le faut pour que l'étiquette la plus large (AA… au-delà de Z, numéros à plusieurs chiffres), halo compris, tienne dans 0,9 case, une seule police pour les deux axes. La taille des icônes multiplie la boussole (0,4 case de rayon à 1,5), agrandie depuis l'angle nord-est de la grille, et la croix du point de référence. L'export de zone garde les valeurs par défaut. Test : `node tools/test_cado_image_options_browser.mjs`.

### Mode 2 — Export de zone

L'utilisateur dessine un rectangle (Leaflet.draw) ou importe un KML/KMZ existant. Génère plusieurs grilles superposées (UTM, MGRS, CFSI, DFCI, nautique 1'/3' ou CADO, au choix) sur la zone, gère les POI utilisateur.

**Fichier pivot** : `zoneDownloader.js`.

### Mode 3 — Créer MBTiles

Interface dédiée pour générer une base MBTiles (fond de carte tuilé hors-ligne) sur une zone et plage de zoom choisies. Utilise OPFS pour stocker > 100 000 tuiles sans saturer la RAM.

**Fichier pivot** : `mbtilesCreator.js`.

Le bouton discret **« 📄 Générer depuis un fichier… »** (en-tête de « 1. Définir la zone ») ouvre une fenêtre qui fabrique un MBTiles ou un GeoTIFF à partir d'un **plan PDF à l'échelle** ou d'une **image ordinaire** (JPEG, PNG, WebP — recalés par des points d'appui, au besoin en transformation « Déformable »), d'un **GeoTIFF** (géoréférencement lu dans le fichier) ou d'un **JP2 accompagné de son J2W et éventuellement de son XML** (traitement dans le navigateur) — cf. §5.4, `fileToMbtiles.js`.

---

## 5. Référence des fichiers

### 5.1 Scripts métier

#### `index.html` (~150 KB)

Shell SPA. Contient :
- la balise `<head>` avec les imports CSS
- les trois conteneurs `*-mode-container` cachés
- les modales (paramètres, aide, Street View, DualMaps)
- les boutons de mode et le routeur JS qui bascule l'affichage
- la logique Street View / DualMaps (clic droit → menu contextuel) — voir §9

> **Maintenance** : ce fichier est gros et monolithique. Toute modification structurelle nécessite une recherche sur `id=` ou `data-*` avant édition pour vérifier le couplage avec les autres scripts.

#### `utilities.js`

Fonctions transverses :
- **Numérotation cellules** : `letterToNumber(c)`, `numberToLetter(n)` — supporte indices négatifs (Z, Y, ..., A, B, ..., Y, Z) avec un saut au-dessus de 0
- **Indices de grille** : `generateIndices(start, end)` (saute 0), `getOffsetInCells(n)`, `getNextIndex(n)`
- **Géométrie cœur** : `calculateAndRotatePoint(colNumber, rowNumber, config, a1Lat, a1Lon)` — convertit coords cellule → lat/lon avec correction cosinus de latitude et rotation via matrice autour d'un pivot. La correction utilise `config.latitude` (centre) et **non** `a1Lat` pour éviter une asymétrie en bord de zone
- **Rendu canvas** : `drawLabelWithOutline()`, `drawSubdivisionKey()` — étiquettes avec contour et barre d'échelle
- **UI** : `downloadFile()`, `showError()`, `hideError()`
- **Ligne 2 du cartouche** : `cartoucheScaleLine({ gridKind, gridDetail, scale, layerShort, zoom })` — `gridDetail` porte la maille étiquetée des carroyages emboîtés, d'où « Carroyage CFSI 100 m »
- **Couleur des étiquettes de carroyage** : `gridLabelColors(hex)` → `{ fill, halo }` — texte de la couleur des traits, liseré noir ou blanc choisi par rapport de contraste WCAG 2 ; épaisseur du liseré `GRID_LABEL_HALO_RATIO` (25 % de la police). Utilisé par le CFSI et le DFCI
- **Épaisseur des traits** : `gridLineWidthPx(level, width, height, exportScale)` et `exportUpscaleFactor(height, upscaleEnabled)` — cf. § 8.4

> Toutes les rotations passent par cette fonction. Modifier les axes ou la convention demande beaucoup de précautions : les exports KML, l'aperçu Leaflet et le PNG haute résolution doivent rester cohérents.

#### `version.js`

```js
const APP_VERSION = '22.12';
```

**Source unique** de la version. Le `CACHE_NAME` du Service Worker (`cado-cache-vXX`) est en revanche **manuellement** synchronisé.

### 5.2 Systèmes de carroyage

#### `carroyageCado.js` (~43 KB)

Module le plus important. Génère le quadrillage CADO (cellules à origine A1, taille fixe).

**Fonctions principales** :
- `generateGrid()` — orchestrateur d'export (lit l'UI, dispatche selon format choisi)
- `getGridConfiguration(lat, lon)` — extrait config depuis l'UI
- `calculateGridData(config)` — géométrie : lignes, points, rotations, avec **cache** pour éviter les recomputations
- `updateCadoGridPreview()` — rendu Leaflet temps réel, **debounce 400 ms** via `schedulePreviewUpdate`
- `generateKML()`, `generateKMZ()` — exports avec génération inline d'icônes (lettres dessinées sur canvas pour KMZ)
- `generateGeoJSON()`, `generateGPX()`
- `handleCadoKmzFile()` — import KML/KMZ via JSZip, extrait images embarquées dans `cadoKmlResources.images`

**Algorithmes notables** :
- **Lettrage** : supporte sens ascendant/descendant, indices négatifs, double saisie (étiquettes en haut **et** à droite)
- **Choix de référence** : pivot à l'origine A1 ou au centre — recalcule symétriquement les coins
- **Rotation** : appliquée comme matrice finale après projection Mercator

#### `carroyageCFSI.js` (~14 KB)

Système CFSI français (Lambert II étendu / NTF, mailles 100 m). Le DFCI a son propre module, `carroyageDFCI.js`.

**Exports** :
- `CFSI_UTILS` (IIFE) avec : conversions WGS84 ↔ Lambert II-E, parsing de codes
- `drawCfsiGridOnCanvas(ctx, bbox, latLonToPixels, margin, fontSize, lineWidth)` — rasterise, dans l'ordre, les quadrants colorés des cases repères (polygones Lambert, sous les traits), les traits, puis les étiquettes. Le cartouche est le cartouche commun de l'export de zone, auquel la fonction rend la maille étiquetée (`"100 m"` ou `"2 km"`) pour sa ligne 2
- `drawTextWithOutline(ctx, text, x, y, outlineWidth, colors)` — étiquette avec liseré ; `colors` vient de `gridLabelColors`

**Algorithmes** :
- Helmert WGS84 → NTF : `DX=168, DY=60, DZ=-320`
- Lambert II-E : 6 itérations de raffinement de latitude (précision sub-métrique)
- Décodage : Lambert → carré 100 km (alphabet 13×20) → 20 km → 2 km → 100 m

#### `adaptiveInk.js`

Couleur adaptative du carroyage : le trait et les étiquettes prennent la couleur qui contraste le mieux avec le fond qu'ils recouvrent. Deux pastilles la proposent dans chaque palette, qui mettent une clé dans `grid-color` / `utm-grid-color` à la place d'un code hexadécimal :

| Pastille | Valeur | Encre claire (fond sombre) | Encre sombre (fond clair) | Seuil de bascule | Contraste au pire cas |
|---|---|---|---|---|---|
| adaptative | `adaptive` | `#FFFFFF` | `#0F0F0F` | 0,190 | 4,4:1 |
| adaptative teintée | `adaptive-color` | `#FFE800` | `#5B1478` | 0,226 | 3,0:1 |

La paire teintée contraste moins, mais ses deux teintes sont étrangères aux verts et aux bruns d'une vue aérienne. Les paires se règlent dans `ADAPTIVE_INKS` ; en ajouter une suffit à créer une pastille de plus.

**Exports** :
- `createGridInk(ctx, colorValue, alpha)` → encre commune aux deux cas (couleur fixe ou adaptative) : `strokeFor(points)`, `strokeWithAlpha(alpha, points)`, `colorAt(x, y)`, `labelColorsAt(x, y)`
- `isAdaptiveGridColor(value)`, `resolveStaticGridColor(value, fallback)` — repli pour les sorties sans fond

**Fonctionnement** :
- le fond **déjà dessiné** est réduit par `drawImage` vers un petit canvas (une case ≈ 1 % du grand côté, plafond 400 × 400), puis converti en luminance relative et lissé en 3 × 3 — un `getImageData` sur l'image pleine demanderait des centaines de Mo
- chaque trait reçoit un dégradé le long de son tracé, échantillonné à cette maille : la couleur se fond au lieu de sauter
- bascule au point d'équi-contraste WCAG 2 de la paire, calculé par `adaptiveLuminancePivot` : `√((Lclair + 0,05)(Lsombre + 0,05)) − 0,05`, et non 0,5 — dès le milieu de l'échelle des gris, un trait sombre contraste déjà mieux qu'un trait clair
- `createGridInk` doit être appelé **après** le fond et **avant** les grilles
- canvas « teinté » (tuile sans CORS) : `getImageData` échoue, l'encre retombe sur une couleur fixe avec un avertissement console
- sans pixels de fond — KML/KMZ, MBTiles, aperçu Leaflet — `resolveStaticGridColor` impose l'encre claire de la paire (blanc ou jaune)

**Ce que l'encre couvre** : traits et étiquettes des cinq carroyages (CADO, UTM/MGRS, CFSI, DFCI), désignateurs MGRS de 100 km, et coordonnées de bordure UTM/MGRS — celles-ci sont posées sur la marge blanche, où l'encre choisit son ton sombre ; en couleur fixe elles restent en noir, sans quoi une grille blanche les rendrait invisibles. Restent en couleurs fixes, car indépendants de la grille : cartouche, boussole, barre d'échelle, croix de référence, quadrants de la clé de subdivision CADO et des cases repères CFSI, tracés KML importés et points d'intérêt.

#### `carroyageNautique.js`

Carroyage nautique de l'export de zone : mailles de 1' ou 3' de degré, calées sur les minutes entières (multiples de 3' à partir de 0°), comme le carroyage régulier en mer CNIG-GIMeL (Cerema / OFB, diffusé sur Géolittoral). Coordonnées géographiques : ETRS89 et WGS84 diffèrent d'environ 1 m, aucune reprojection. Le module ne dépend d'aucun autre.

- `NAUTIC_UTILS` (IIFE, pur, testé sous Node) : `lattice(bbox, step)` (calcul en minutes entières, refus au-delà de 40 000 mailles), `cellId`, `cellBounds`, `cells`, `lines` (un sommet par méridien sur chaque parallèle), `kmlFolder`, `geoJSON`. Libellés de mailles omis au-delà de 3 000 mailles.
- `drawNauticGridOnCanvas(...)` : image (encre adaptative, trait double toutes les 10 mailles, graduations en degrés-minutes sur la marge) ; rend « 1' » ou « 3' » pour le cartouche.
- `drawNauticGridDigital(...)` : overlay MBTiles, trait net sans halo.

Identifiants, règle observée sur les 15 433 mailles officielles de la Manche : 3' = `3_<lat du bord nord ×100, 5 chiffres>_N_<lon du bord ouest ×100, 5 chiffres>_<E|W>` ; 1' = `1_<lat du bord sud DDMM>_N_<lon du bord ouest DDMM>_<E|W>`, sans suffixe E/W sur le méridien de Greenwich. Non vérifiée hors de cette zone (hémisphère sud notamment). La grille générée couvre aussi la terre, les mailles officielles non. Tests : `node tools/test_nautique.mjs` (fixture : `tools/fixtures/nautique-official-cells.json`).

#### `carroyageDFCI.js`

Carroyage DFCI de la sécurité civile (Lambert II étendu, mailles 2 km et subdivision .1 à .5). Réutilise la projection de `CFSI_UTILS`, qui doit donc être chargé avant l'appel.

**Exports** :
- `DFCI_UTILS` (IIFE) : `codeFromLambert(x, y)`, `fromLatLon(lat, lon)` (ex. `KD40D7.1`), `buildGrid(bbox, {step, quarters})` — géométrie commune (lignes classées `100k`/`20k`/`2k`/`quarter`, étiquettes), `count2kCells(bbox)`, `pixelsPer2k(bbox, project)`
- `drawDfciGrid(ctx, bbox, project, style)` — rendu canvas commun à l'image et aux MBTiles ; le niveau de détail (subdivision / 2 km / 20 km) suit la taille à l'écran d'une maille de 2 km
- `drawDfciGridOnCanvas(ctx, bbox, latLonToPixels, margin, fontSize, lineWidth)` — même signature que la version CFSI ; rend comme elle la maille étiquetée (`"2 km + quarts"`, `"2 km"` ou `"20 km"`)
- **Rendu adaptatif** selon zoom : pleins codes (< 700 m), 100 m avec coloration (< 3500 m), 2 km au-delà

#### `carroyageUTM.js` (~27 KB)

Systèmes UTM (Universal Transverse Mercator) et MGRS, mailles 1 km, multi-zones.

**Exports** :
- `WGS84_to_UTM` (IIFE) avec `fromLatLon(lat, lon, forceZone)`, `toLatLon(...)`, `getUTMZoneLetter(lat)`
- `WGS84_to_MGRS` (IIFE) avec `fromLatLon(lat, lon, digits, spaced)`, `toLatLon(mgrsStr)`, `get100kID(...)`
- `generateUTMGrid()` — export KMZ avec POI
- `calculateGridForZoneStrip(..., labelMode)` — génère lignes par zone avec clipping ; `labelMode` vaut `'utm'` ou `'mgrs'` et ne change que l'étiquetage (+ `squareLabels` en MGRS)
- `createUTM_KML()` — organise lignes par zone et type (Easting/Northing)

**Algorithmes** :
- **Clipping multi-zones** : pour chaque zone dans la plage, lignes tronquées via Cohen-Sutherland (`clipLineToRect()`, `clipAxis()`)
- Limites de zones : tous les 6° de longitude, **avec exceptions Norvège/Svalbard** (zones 31V, 32V, 31X, 33X, 35X, 37X)
- False easting : 500 000 m ; false northing : 10 000 000 m (hémisphère sud)

### 5.3 Modules d'export

#### `carroyageToCSV.js` (~7.5 KB)

Export WKT (compatible Google Earth Pro, QGIS, ArcGIS).

```js
generateGridCSV(filename, useUtm, useCfsi, useCado, userPOIs, optionalCadoData)
```

- Mode 1 : reçoit `optionalCadoData = {config, gridData}` directement
- Mode 2 : lit l'UI via `getZoneCadoConfigAndBounds()`
- Sortie : WKT `LINESTRING` (lignes) + `POINT` (étiquettes/POIs)

#### `carroyageToMbtiles.js` (~16 KB)

Génère MBTiles (SQLite + tuiles PNG) pour drones DJI, zoom 17-19.

**Fonctions clés** :
- `generateMbtilesProcess(filename, useUtm, useCfsi, useCado, bbox, baseZoom, userPOIs, optionalCadoData, gridMode, useDfci)`
- `processZoomLevel(...)` — pour chaque niveau de zoom : trace tout sur canvas global puis découpe
- `sliceAndStore(db, sourceCanvas, zoom, globalNwPx, globalSePx)` — découpe canvas en tuiles 256×256, insertion SQL

**Conventions** :
- TMS : Y inversé (`tmsY = (1 << z) - 1 - y`)
- Limite : `maxCanvasSize = 8192 px` — alerte au-delà
- Pré-cache des images POI avant la boucle de zoom
- Fonctions de rendu **digitales** (sans halo) : `drawDigitalUtm()`, `drawDigitalCfsiStrict()`, `drawDfciGrid()` (module DFCI, `halo: false`), `drawDigitalCado()`, `drawDigitalKml()`, `drawDigitalPois()`

#### `imagetoprint.js` (~28 KB)

Export PNG haute résolution (impression).

- `generateImageToPrint()` — télécharge tuiles, dessine grille CADO, exporte PNG
- En mode "centre", recalcule un BBox **symétrique** autour du centre de la grille (gère les colonnes négatives correctement)
- `iterativeFetchTiles()` — fetch quadtree depth-first
- `drawSubdivisionKey()` — barre d'échelle, flèche nord, sous-grille tous les 50 px
- Deux chemins de tuiles : MBTiles (`tileSourceIsActive()`) ou provider en ligne

### 5.4 Mode 3 — création MBTiles

#### `mbtilesCreator.js` (~32 KB)

Interface Mode 3 (carte Leaflet + contrôles + barre de progression).

- `initCreatorMode()` — initialise la carte avec toutes les couches disponibles
- `updateCreatorUI()` — barre de progression + alertes (seuil **8000 tuiles** RAM, **100 000** avec OPFS)
- `checkOPFS()` — détecte le support du stockage privé navigateur
- `seedTiles(selectedBbox, selectedZoom)` — téléchargement des tuiles
- Case « Inclure le relief 3D hors-ligne (MNT) » : ajoute les tuiles PNG Terrarium/AWS
  du MNT (passthrough sans recompression) dans le MÊME fichier que le fond de carte,
  mais dans une table SÉPARÉE `terrain_tiles` (même structure `zoom_level`,
  `tile_column`, `tile_row`, `tile_data`, même index unique), avec toute la pyramide
  du niveau 0 au niveau 12. Aucun niveau de zoom n'est donc réservé : le fond garde
  tous les siens, y compris le 12, une même clé z/x/y pouvant exister dans les deux
  tables sans collision. Métadonnées écrites : `mnt_storage=terrain_tiles`,
  `mnt_minzoom=0`, `mnt_maxzoom=12`, `mnt_encoding=terrarium` — lues par CadoTour,
  qui en fait sa source `raster-dem` en vue 3D.
  L'ancien format (`mnt_zoom=12`, MNT rangé dans `tiles` à la place du fond) n'est
  plus écrit, mais reste lu par CadoTour ; il n'est délibérément plus annoncé pour
  qu'une version ancienne ne prenne pas une tuile de fond du niveau 12 pour une
  carte d'altitude.
- Zone : rectangle, carré autour d'un point, **polygone** (Leaflet Draw) ou **couloir le
  long d'une trace** (bouton « 📍 Trace GPX / KML / KMZ… », `#creator-track-file`, largeur de
  part et d'autre `#creator-track-width`). Une zone qui n'est pas un rectangle est un jeu de
  polygones Mercator (`currentCreatorZone`) : le couloir d'une ligne réunit un quadrilatère
  par segment et un disque circonscrit par sommet (`ftmCorridorPolygons`), les surfaces
  KML/GeoJSON sont prises telles quelles (`ftmParseTrackText`). KMZ : tous ses `.kml` sont
  lus (JSZip). Traces `gx:Track` reconnues. Flèches de CadoTour : son export KMZ
  (`kmzExport.js`) les écrit en un trait arrêté à la base de la pointe, plus un triangle
  plein ; `ftmJoinArrowHeads` reconnaît le triangle dont le milieu de la base touche un bout
  de trait, prolonge le trait jusqu'au sommet et ne garde pas le triangle comme surface.
  Fixture : `tools/fixtures/cadotour/traces-cadotour.kmz`, régénérée par
  `node tools/fixtures/cadotour/genere-traces-kmz.mjs <dossier CadoTour>` avec le code
  d'export de CadoTour lui-même. Seules les tuiles qui le
  recoupent sont comptées et téléchargées (`ftmTilesForZone`, chaque polygone n'examinant que
  sa propre emprise), fond et MNT ; `bounds` des métadonnées = emprise de la zone. Calculs
  dans `fileToMbtilesCore.js`, chargé avec le créateur. Tests : `node
  tools/test_file_to_mbtiles.mjs`, `node tools/test_mbtiles_zone_browser.mjs <module-playwright>`.
- Format des tuiles : **aucun choix**, le meilleur selon la source (mêmes règles que
  CadoTiles ; lu par CadoTour et AlpineQuest 2.2.8). Couche simple : une tuile JPEG ou
  WebP gardée octet pour octet (recompresser une photo l'alourdit et la dégrade : 499 Mo
  au lieu de 339 pour une zone Google Satellite), une tuile PNG en WebP sans perte.
  Couches composées (plusieurs sources, Yandex, cache ArcGIS) : WebP avec perte
  (qualité 0,92) si une photo y entre (JPEG, WebP avec perte : `isPhotoBytes`,
  `utilities.js`), sans perte sinon. Sans WebP dans le navigateur : PNG gardé,
  composées en JPEG. Le relief (`terrain_tiles`) reste en PNG.
- Plans (« Générer un MBTiles depuis un fichier ») : WebP selon la qualité de chaque
  feuille (`ftmImageLossy`, `ftmJp2Lossy`, `ftmPdfScanned`, `FTM_TIFF_LOSSY` dans
  `fileToMbtilesCore.js`, mêmes règles que `source::lossy_file` de CadoTiles) : avec
  perte là où apparaît un scan déjà compressé avec perte (JPEG, GeoTIFF JPEG, JPEG 2000
  irréversible, PDF d'un scan), sans perte ailleurs (PDF vectoriel, PNG). Le choix de
  compression ne reste que pour la sortie GeoTIFF.
  Test : `node tools/test_mbtiles_webp_browser.mjs <module-playwright>`.
- Case « Ajouter les lignes de profondeur aquatiques » : isobathes cuites dans les
  tuiles du fond aux zooms 11 et plus, demandées en même temps que chaque tuile
  (`isobathTile`, cf. §7.9). Seules les tuiles qui portent une ligne sont
  ré-encodées, dans leur propre format ; les autres restent en passthrough.
- Cadre « Adresses et guidage hors ligne » (`#creator-offline-addr`, `-places`, `-roads`) :
  tables ajoutées au MÊME fichier, que CadoTour lit pour chercher une adresse ou un lieu et
  tracer un itinéraire sans connexion. Format et écriture : `offlineIndex.js`, **copie
  conforme** de celui de CadoTour (script classique ici, module ES là-bas), régénérée par
  `node tools/test_offline_index.mjs --regenerer`, jamais à la main :
  - adresses `addresses` + index de mots `address_words`, lieux `places` + `place_words`,
    métadonnées `addr_index=1`, `addr_source`, `addr_date`, `addr_count`, `place_count` ;
  - réseau routier `road_nodes` (carrefours et bouts de voie) et `road_edges` (tronçon de `a`
    à `b` : longueur, classe `highway`, accès par mode et par sens, vitesse limite, nom,
    tracé en polyline précision 6), métadonnées `road_graph=1`, `road_source`, `road_date` ;
  - `offline_attribution` : les sources à citer (BAN, Licence Ouverte ; © contributeurs
    OpenStreetMap, ODbL).
  Données réunies par `offlineData.js` pendant le téléchargement des tuiles, écrites à
  l'assemblage : adresses de la **Base Adresse Nationale** (départements de la zone lus dans
  OpenStreetMap, export `adresses-XX.csv.gz` lu au fil de l'eau et réduit à la zone), d'un
  export BAN choisi sur le poste, ou d'OpenStreetMap (hors de France, et en repli si la BAN ne
  répond pas) ; lieux nommés et voies par l'API Overpass. Le réseau routier est refusé au-delà
  de 2 500 km² (`OFFLINE_ROADS_MAX_KM2`). Un échec de ces données n'arrête pas le fichier :
  l'étape passe en erreur et le bilan le dit. Test : `node tools/test_offline_index.mjs`.
  Les requêtes Overpass passent **l'une après l'autre** (file commune, `OVERPASS_RETRY_MS`) : lancées ensemble, elles
  dépassaient la limite d'un serveur (429, souvent sans en-tête CORS, vu comme « injoignable »). Une requête refusée est
  reprise sur l'autre serveur, puis après 15 et 45 s. Un échec des lieux n'emporte pas les adresses (dit au bilan) ; une BAN
  indisponible renvoie à « Fichier BAN déjà téléchargé ». Test : `node tools/test_offline_index_browser.mjs`.

**Spécifique** : gestion projection EPSG:3395 pour Yandex (correction nécessaire), gestion QuadKey pour Bing.

#### `jobSteps.js` — étapes du gestionnaire de tâches

`JobSteps` affiche une tâche du mode 3 comme une liste d'étapes annoncées dès le
départ, chacune avec sa barre : icône (attente, cercle tournant, coche verte, croix
rouge, tiret si annulée ou non faite), compte `fait / total` et temps restant estimé
pendant l'étape, durée une fois finie, puis durée totale. Les pauses ne comptent pas.
Rendu groupé toutes les 150 ms, horloge à la seconde tant qu'une étape tourne.

- Téléchargement (`MbtilesJob`) : une étape par zoom, relief (MNT) s'il est
  demandé, assemblage. Les tuiles étant téléchargées en parallèle, deux zooms
  voisins peuvent tourner un instant ensemble.
- Fichier (`FtmJob`) : rendu au zoom maximal, chaque niveau réduit, relief, assemblage.
- `advance(id)` termine l'étape à son total ; `auto: false` (assemblage) attend `finish(id)`,
  appelé après l'écriture du fichier, avec sa taille en note.

#### `fileToMbtilesCore.js` / `fileToMbtiles.js` — « Générer depuis un fichier »

PDF à l'échelle, image ordinaire (JPEG, PNG, WebP…), GeoTIFF ou JP2/J2W/XML → `.mbtiles` lisible par
CadoTour, ou GeoTIFF Web Mercator. Chargés au premier clic
(`ensureFileToMbtilesModule`, utilities.js) ; pdf.js (`vendor/pdfjs`, module ES chargé par
`import()`), geotiff.js et proj4 ne le sont qu'à l'ouverture d'un fichier qui en a besoin.

- **Coordonnées « source »** : points PDF d'une page vue à l'échelle 1 (origine en haut à
  gauche, y vers le bas), ou pixels de l'image ou du GeoTIFF. Tout le reste est en Web Mercator (EPSG:3857).
- **Image ordinaire** (`ftmOpenImage`, `ftmIsPlainImage`) : JPEG, PNG, WebP, GIF, BMP, AVIF, décodée
  une fois (`createImageBitmap`, orientation EXIF appliquée) ; chaque rendu n'en dessine que la
  partie utile. Sans position : recalée par points d'appui comme un PDF, unité le pixel (le
  `.points` de QGIS a la même convention, `sourceY` négatif). Le navigateur borne la taille
  décodable (de l'ordre de 16 000 px de côté selon les navigateurs).
- **Points d'appui (PDF, image)** : `.points` du Géoréférenceur QGIS, tel qu'exporté par CadoTour
  (panneau Coordonnées) — `mapX` longitude, `mapY` latitude, `sourceX`/`sourceY` position sur
  le plan, `sourceY` négatif ; une source (0, 0) = point à pointer sur le plan. Points aussi
  posables à la souris (plan puis carte), désactivables, exportables complétés.
- **Fond de repérage hors ligne** (`ftmSyncMbtilesBase`) : « 📦 Fond .mbtiles… » au-dessus de la
  carte ouvre un MBTiles par `tileSourceOpenFile` (tileSource.js), le même que celui des autres
  cartes ; index.html le signale par l'événement `cado-tilesource-change` et expose
  `MbtilesLeafletLayer`. Il devient le fond affiché, entre au sélecteur de fonds, et cadre la
  carte tant qu'aucun repère n'est placé. Hors ligne (`navigator.onLine`) sans ce fond, un
  bandeau invite à le charger. Test : `tools/test_file_mbtiles_base_browser.mjs`.
- **Transformation** (`ftmFitTransform`, moindres carrés) : similitude (2 points, plan à
  l'échelle ; le retournement y bas → Mercator haut est inclus) ou affine (3 points et plus).
  Écart de chaque point au sol (`ftmResiduals`), échelle d'impression (1 pt = 0,3528 mm) et
  rotation affichées ; pour une image, taille du pixel au sol.
- **Déformable** (`ftmFitWarp`, spline de plaque mince, « Thin Plate Spline » de QGIS/GDAL) : pour
  une image déformée — assemblage de captures de vidéo de drone (Microsoft ICE…), scan gondolé.
  La transformation passe exactement par chaque point et se plie en douceur entre eux ; loin des
  points, elle tend vers l'affine. Deux splines sur les mêmes points (3 au moins) : source →
  Mercator (emprise, marqueurs, zooms) et Mercator → source (rendu). Système (n + 3) résolu par
  Gauss à pivot partiel en coordonnées centrées réduites ; points confondus ou tous alignés :
  refus. Écart affiché = **validation croisée** (`ftmWarpResiduals`) : chaque point prédit par
  les autres, sans lui (4 points au moins) — un point mal pointé se détache. Rendu
  (`ftmRenderWarped`) : la partie utile du fichier est rendue sur un canevas intermédiaire
  (4 096 px au plus, finesse d'un pixel de sortie, jamais au-delà du pixel d'une image), puis
  chaque pixel de sortie y est lu à la position que donne la spline inverse, calculée tous les
  16 px et interpolée entre les nœuds (`ftmWarpGrid`), lecture bilinéaire pondérée par l'alpha
  (`ftmWarpSample`). Zones découpées dans leur tracé Mercator densifié (24 points par côté).
  Aperçu sur la carte : l'aperçu du fichier redressé dans un canevas Mercator de 2 048 px
  (`ftmWarpedPreview`), recalculé seulement quand les points changent.
- **GeoTIFF** : `ModelTransformation` ou `ModelTiepoint` + `ModelPixelScale` (PixelIsPoint
  décalé d'un demi-pixel), système `ProjectedCSTypeGeoKey` / `GeographicTypeGeoKey` ;
  définitions proj4 intégrées (`ftmProjDefinition`) : 4326, 4171, 4258, 3857, 3395, 2154,
  27572, CC42–CC50, UTM WGS84 et ETRS89, quelques UTM d'outre-mer. Valeur NoData rendue
  transparente ; aperçus (overviews) utilisés pour l'affichage.
- **Zones gardées** : rectangle ou polygone point par point. Terminer par le bouton,
  Entrée, double-clic ou clic sur le premier sommet. En mode **Modifier**, glisser
  un sommet ou l'intérieur de la zone ; saisir une petite poignée intermédiaire
  pour insérer un sommet, y compris sur le côté qui ferme le polygone. Clic droit,
  double-clic, appui long tactile ou bouton pour supprimer un sommet (3 minimum).
  Suppression d'une zone, annulation des 50 derniers gestes et Ctrl+Z ; pendant
  un tracé, Retour arrière retire le dernier point et Échap abandonne le tracé.
  Le rendu conserve l'union des zones, même tracées dans des sens opposés ; hors
  zones et hors couverture des fichiers, les pixels restent transparents.
- **Feuilles (plan en plusieurs fichiers)** : un plan découpé en secteurs (nord, nord-est…) qui
  se recouvrent, assemblé en un seul fichier.
  - *Ouverture* : plusieurs PDF ou images choisis ensemble font chacun une feuille
    (`ftmSplitSheetFiles`). « Choisir les fichiers… » repart d'un document neuf ;
    « ＋ Ajouter une feuille… » ajoute sans rien retirer ; « ＋ Autre page en nouvelle
    feuille » ouvre une autre page du même PDF (la première qu'aucune feuille n'utilise).
  - *Feuille active* : chaque feuille a son fichier, sa page, ses points, sa transformation
    et ses zones gardées. `st.source`, `st.points`, `st.T`, `st.warp`, `st.kind`… sont des
    accesseurs vers la feuille active (`FTM_SHEET_KEYS`) : le recalage s'écrit comme pour un
    fichier seul. Changer de feuille (`ftmActivateSheet`) range la sélection, l'historique et
    le cadrage de la visionneuse dans la feuille quittée (`ftmStashActive`), puis rend le
    fichier de l'autre. Une feuille inactive ne garde qu'un aperçu réduit (1 600 px, `ftmThumb`).
  - *Liste* : affichée dès la deuxième feuille. Elle montre l'état de chaque feuille
    (calée, nombre de points et de zones, ou « à caler ») et la case d'affichage. ↑ ↓ règlent
    l'ordre : la feuille du haut passe devant dans les recouvrements. ✕ retire la feuille.
  - *Carte* : toutes les feuilles calées et affichées y sont posées, découpées à leurs zones
    gardées (`ftmSheetPreview`, clip de `FtmPreviewLayer`), empilées dans l'ordre de la liste.
    La feuille active a son emprise en trait plein, les autres en tirets. Les repères des autres
    feuilles apparaissent en ronds gris : quand un point attend sa position sur la carte, un clic
    sur l'un d'eux la reprend exactement. C'est le repère commun à deux feuilles qui se recouvrent.
  - *Génération* : toutes les feuilles affichées doivent être calées (`ftmJobReadiness`, qui
    nomme celles qui manquent). `FtmJob` reçoit une couche par feuille, de celle du dessous à celle
    du dessus. Pour chaque bloc, `drawRegion` rend chaque couche dont les zones touchent le bloc
    (`ftmBoundsOverlap` ; les autres ne coûtent rien) sur un canevas de travail, la découpe à ses
    zones (`drawLayer`), puis la pose sur le bloc. Zooms proposés (`ftmCombineZoomSuggestions`) :
    le maximal de la feuille la plus fine, le minimal où tout l'assemblage tient en 512 px.
    Description du fichier : « N feuilles assemblées : nom (recalage) ; … », du dessus vers le dessous.
  - Tests : `node tools/test_file_sheets_browser.mjs <playwright>`. Deux feuilles se recouvrent,
    l'une tournée de 4°, chacune avec cadre et légende. Le parcours vérifie :
    - repères à leur place, cadre et légende absents ;
    - feuille du haut devant, puis l'autre une fois l'ordre inversé ;
    - feuille masquée absente ;
    - sortie GeoTIFF ;
    - PDF de deux pages (autre page en nouvelle feuille), retrait d'une feuille, document neuf.
- **Zooms proposés** (`ftmSuggestZooms`) : maximal = plus fin des deux critères — pixel de la
  plus grande image du PDF (matrice courante suivie dans la liste d'opérateurs pdf.js) ou du
  GeoTIFF, et texte vectoriel lisible (10e centile des hauteurs, pondéré par les caractères,
  à 8 px) ; minimal = dernier zoom où la zone fait encore 512 px. Modifiables.
- **Rendu** : au zoom maximal, par **blocs de 8 × 8 tuiles** (2 048 px) — un rendu pdf.js coûte
  surtout un temps fixe (mesuré : 5 à 10 s pour un plan de 25 Mo et 335 000 tracés, quelle que
  soit la taille du bloc). Matrice bloc = Mercator→bloc ∘ transformation ; pour un GeoTIFF
  projeté, approximation affine locale sur l'emprise du bloc (`ftmLocalAffine`). Tuiles
  entièrement transparentes omises ; niveaux inférieurs tirés des quatre tuiles filles.
  Blocs parcourus par **bandes verticales de 3 blocs**, chacune de haut en bas, et lecture du
  fichier limitée aux tuiles demandées du bloc (`region`) : un JP2 Pléiades (blocs de 2 048 px,
  ~2 s de décodage chacun) n'est ainsi décodé qu'environ une fois par bloc, contre 3 à 4 fois
  par lignes entières (mesuré : 223 s → 69 s au zoom 18 sur 8 192 × 6 144 px, tuiles identiques).
  Tuiles rangées en OPFS (mémoire à défaut), assemblées en SQLite (sql.js) à la fin.
- **GeoTIFF** (sortie) : raster EPSG:3857 nord en haut, calé sur la grille des pixels du zoom
  choisi (`ftmGeoTiffGrid`, mêmes pixels que les tuiles de ce zoom), écrit par bandes
  (`createGeoTiffStream`, geotiffExport.js : JPEG dans le TIFF ou sans compression, BigTIFF
  au-delà de 4 Go). Bandes de 1 024 lignes au plus (48 Mo), blocs de 2 048 px de large ; blocs
  hors zone non rendus. Fond blanc hors des zones gardées. Plafonds : 1,2 milliard de pixels en
  JPEG, 250 millions sans compression (fichier gardé en mémoire jusqu'à la fin). Pas de MNT.
- **MBTiles** : WebP (si le navigateur l'encode), PNG ou JPEG (fond blanc) ; métadonnées
  `name`, `format` (lu dans les octets), `type=baselayer`, `bounds`, `center`, `minzoom`,
  `maxzoom`, `description`. Plafond : 400 000 tuiles estimées.
- **MNT optionnel** : case « Inclure le MNT » pour les trois types de sources.
  Téléchargement Terrarium de la zone sélectionnée, niveaux 0 à 12, en conservant
  les PNG originaux. Connexion nécessaire, sans envoi des images. Le relief utilise
  sa résolution propre, indépendante du zoom de la photo. Même convention V2 que
  `mbtilesCreator.js` : table `terrain_tiles`, lignes TMS, métadonnées `mnt_storage`,
  `mnt_encoding=terrarium`, `mnt_minzoom=0`, `mnt_maxzoom=12`, jamais `mnt_zoom`.
  Le fond reste dans `tiles` et reste lisible par les lecteurs MBTiles classiques ;
  l'altitude est exploitée par CadoTour. Une erreur réseau après trois essais
  interrompt l'export avec un message, sans livrer un relief incomplet. Annulation
  du téléchargement et nettoyage des deux espaces temporaires OPFS.
- Tests : `node tools/test_file_to_mbtiles.mjs` (calculs purs de `fileToMbtilesCore.js`).

**Images satellite JP2 (JPEG 2000)**

Le JP2 contient l'image. Le J2W contient six nombres : taille et rotation des pixels,
puis coordonnées du **centre** du pixel supérieur gauche. Il ne contient ni projection
ni référence au nom du JP2. L'association se fait par le nom commun (`image.JP2`,
`image.J2W`). Le navigateur ne peut pas lire un fichier voisin sans qu'il soit choisi :
sélectionner **les JP2 et leurs J2W ensemble**, avec les XML s'ils existent (Ctrl+clic).
Un XML DIMAP est une fiche de métadonnées, même s'il s'affiche comme une page grâce à
une feuille de style. Il peut préciser la projection et les valeurs sans données.

Dans **Créer MBTiles → Générer depuis un fichier…**, choisir les fichiers ensemble ;
sélectionner la zone à garder, vérifier les zooms proposés puis cliquer sur
**Générer le .mbtiles**. Le traitement a lieu entièrement dans le navigateur,
sur un hébergement statique comme en local : aucun serveur Python, aucune installation.

- `jpeg2000Source.js` associe les métadonnées et adapte la source au convertisseur.
  `jpeg2000Worker.js` décode les blocs avec **OpenJPEG WebAssembly**, fourni par
  Mozilla PDF.js (`vendor/jpeg2000`, version 5.4.296 et licences incluses). Ces
  composants sont chargés automatiquement et mis en cache pour la PWA.
- `jpeg2000Core.js` indexe les boîtes JP2 et les parties SOT par petites lectures du
  `File`. Chaque bloc est extrait avec son en-tête SIZ adapté en conservant les
  coordonnées absolues de la grille (phase des ondelettes), puis décodé isolément.
  Ni lecture intégrale du fichier, ni décompression complète de l'image en mémoire.
  Les niveaux réduits du codestream servent pour l'aperçu. Cache de blocs décodés :
  10 blocs nominaux, entre 32 et 256 Mo par fichier (160 Mo pour des blocs de 2 048 px).
- **Position** : J2W prioritaire, XML PAM `GeoTransform` à défaut, puis GeoJP2/GMLJP2
  interne. Le décalage du centre vers le bord du pixel est appliqué, même en rotation.
- **Projection** : code EPSG saisi dans les options JP2, puis CRS projeté du XML
  DIMAP (ou géodésique en son absence), SRS PAM, puis CRS interne du JP2. Une
  projection manquante est signalée ; elle n'est jamais devinée à partir du J2W.
  Même liste de projections reconnues que le GeoTIFF.
- **Couleurs** : canaux RVB déclarés dans le JP2, ou les trois premiers à défaut ;
  une bande pour une image grise. Le champ « Bandes RVB » permet de les choisir.
  Une quatrième bande indéfinie n'est pas traitée comme alpha (elle peut être
  infrarouge). Les valeurs NoData DIMAP deviennent transparentes.
- **Mosaïque** : jusqu'à 16 JP2. Chaque J2W est associé par le nom commun ; un
  DIMAP peut décrire plusieurs images via ses `DATA_FILE_PATH`. Les XML individuels
  sans référence sont associés par nom (`image.xml` ou `image.jp2.aux.xml`). Les
  fichiers sans correspondance et les associations ambiguës sont refusés.
  `ftmMosaicLayout` vérifie le même EPSG, les mêmes axes et la même résolution
  (tolérance relative 1e-7), puis des origines sur une grille commune à 0,05 pixel
  près. Les positions acceptées sont alignées sur cette grille. Les emprises doivent
  former un ensemble connecté par un bord ou un recouvrement ; un coin seul ou
  un espace entre deux groupes est refusé. Ces contrôles portent sur les emprises
  géoréférencées, pas sur une reconnaissance visuelle du contenu. Des acquisitions
  de grilles différentes doivent être recalées avant import.
  En recouvrement, le dernier nom de fichier dans l'ordre de tri l'emporte, sauf
  pixels transparents. Les images restent décodées séparément par blocs, sans
  création d'un immense canevas intermédiaire. Cache de 32 Mo par image.
- **Noir pur** : option activée par défaut pour les JP2, modifiable après ouverture.
  Les pixels dont les trois bandes affichées valent exactement zéro deviennent
  transparents avant composition de la mosaïque ; aucune tolérance aux couleurs
  voisines. Aperçu et export utilisent ce masque, en plus du NoData déclaré.
  Les tuiles entièrement transparentes sont omises. Cette exclusion ne redessine
  pas les contours vectoriels de la sélection. Désactiver si le noir appartient
  à l'image utile. Choisir PNG ou WebP pour conserver la transparence : le JPEG
  remplace les pixels transparents par du blanc.
- **Formats pris en charge** : JP2 tuilé ou mono-bloc, une, trois ou quatre bandes
  non signées de 1 à 8 bits, sans sous-échantillonnage, espace RVB ou gris. Paquets
  globaux PPM/PLM et plusieurs codestreams refusés avec un message explicite.
  Limites par bloc : 128 Mo compressés, 16 millions de pixels décodés ; les blocs
  plus grands nécessitent un niveau de zoom réduit. L'échantillon Pléiades local
  de 18 864 × 12 128 px comporte 60 blocs de 2 048 px (bordures plus petites).
- **MBTiles** : même sélection de zones, pyramide Web Mercator et choix PNG, JPEG
  ou WebP que les autres sources. Les tuiles intermédiaires sont rangées en OPFS ;
  l'assemblage final SQLite reste en mémoire. Le plafond des 400 000 tuiles et la
  réduction de zone restent utiles pour les sorties volumineuses.
- Les images ne sont pas envoyées à un service distant. `IMAGE_SAT/` et
  `IMAGES_SAT/` sont ignorés par Git.
- Tests : `node tools/test_file_to_mbtiles.mjs` ; décodeur et index JP2 :
  `node tools/test_jpeg2000.mjs`, avec l'échantillon local :
  `node tools/test_jpeg2000.mjs IMAGES_SAT`.
  L'option `--gdal` compare les pixels décodés à GDAL/rasterio (Python requis pour
  ce contrôle de développement seulement). Parcours complet dans un Chromium de test :
  `node tools/test_jpeg2000_browser.mjs <module-playwright> [dossier-JP2] [--native]`.
  Mosaïque, contrôle des métadonnées, noir pur, édition souris/tactile, export MNT
  (fournisseur simulé, vérification des octets et des lignes TMS), panne et annulation :
  `node tools/test_file_import_browser.mjs <module-playwright>`. Image PNG gondolée recalée en
  « Déformable », exports GeoTIFF (brut et JPEG) et MBTiles relus, chaque point et un repère
  hors points à leur vraie place : `node tools/test_file_image_warp_browser.mjs <module-playwright>`.

#### `seedManager.js`

Code de recréation : encodage, décodage et application dans les deux modes (cf. §8.6).

- `encodeRecreationCode(params, alphabet)` / `decodeRecreationCode(texte)` — codec pur, sans DOM
- `cadoRecreationCode(config, { deviation, zoom })` — code d'une grille CADO (`getGridConfiguration`, ou `getZoneCadoConfigAndBounds`)
- `zoneRecreationCode(rectangle, { deviation, zoom })` — code d'un rectangle d'export de zone
- `quickGridFromCode`, `applyQuickGridSettings` — carroyage rapide ; `zoneFrameFromCode` — export de zone
- `getRecreationCodeAlphabet` / `setRecreationCodeAlphabet` — préférence `localStorage.recreationCodeAlphabet`

#### `tileSource.js`

Abstraction unifiée pour les tuiles : MBTiles vs en ligne.

- `tileSourceLoad(file)` — parse MBTiles (sql.js), extrait métadonnées + niveaux de zoom
  réellement présents : `minzoom`/`maxzoom` taisent les niveaux sautés (atlas MOBAC en 10,
  13, 16), chacun est donc vérifié par une lecture directe dans l'index, sans parcours
- `tileSourceReadTile(x, y, z)` — query SQL → blob URL
- `tileSourceIsActive()`, `tileSourceGetZooms()`, `tileSourceGetBestZoom(targetZoom)`

Fichiers MOBAC 2.4 (Mobile Atlas Creator) : un niveau absent entre deux niveaux du fichier
est affiché par le niveau inférieur agrandi (`_clampZoom` de la couche, `index.html`) ; une
tuile de 512 px couvre la même zone qu'une tuile de 256 px au même zoom, l'impression et
l'export de zone la ramènent donc à 256 px. Test : `node tools/test_mbtiles_mobac_browser.mjs
<module-playwright>` (atlas écrit comme MOBAC, sans réseau).

Cache la base SQLite en variable de module `_tsDB`. Met à jour `.mbtiles-status-badge` et masque le sélecteur de provider en ligne quand un MBTiles est actif.

### 5.5 Orchestrateurs et helpers

#### `zoneDownloader.js`

Orchestrateur Mode 2 + utilitaires de tuiles partagés.

- `handleZoneVectorExport()` — lit la zone, dispatche selon le choix de grille (UTM/MGRS/CFSI/DFCI/CADO) et le format (KML/KMZ/GeoJSON/GPX/MBTILES/DEM)
- `generateZonePNG()` — rasterisation PNG
- POI : `addPointMode()`, `removePoint()`, `getUserPOIs()`
- KML : `handleZoneKmlFile()`, parsing
- Icônes : `getIconsSync()`, cache `cachedIconLibrary`
- Projections Yandex : `_yMerc3395()`, `_inverseMerc3395()`, `_latLonToTile3395()`

#### `settingsManager.js`

Gestion bibliothèque d'icônes utilisateur (modal #settings-modal).

- `initSettingsManager()` — init modal + persistance `localStorage['userIcons']`
- `renderSettingsTable()`, `saveSettingsFromTable()`
- Import/export JSON + drag-drop

### 5.6 Couches cartographiques

#### `map-layers.js`

Catalogue statique. Voir §7 pour la structure détaillée.

**Pattern de clés privées** — il porte aussi bien une clé d'accès réservée (IGN) que l'adresse d'un service local sous licence (i-Boating) :
1. `config.private.js` (gitignored) déclare `var IGN_PRIVATE_API_KEY`, `var MAPY_API_KEY`, `var GOOGLE_MAPS_API_KEY`, `var IBOATING_WMTS_URL`, `var SHOM_API_KEY`
2. `map-layers.js` a des **fallbacks** `if (typeof X === 'undefined') var X = '';`
3. Les fonds et surcouches avec `"requiresKey": "VAR_NAME"` sont **filtrés** (`mapLayerAvailable`) si la variable est vide : ni proposés dans le menu, ni construits

> **Pourquoi `var` et non `const`** : `var` autorise la redéclaration entre `config.private.js` et `map-layers.js`. Avec `const`, redéclaration = erreur fatale.

### 5.7 Bibliothèques d'icônes

#### `icons.js`

Bibliothèque par défaut compacte (`ICON_LIBRARY` : 7 entrées : start, end, danger, info, camp, camera, star).

#### `icons-catalog.js` (~213 KB, généré)

Catalogue professionnel (ADVERSAIRE, JUDICIAIRE, etc.) **généré automatiquement** par `build_library.py`. Ne pas éditer à la main.

Format :
```js
ICON_CATALOG = [{ id, label, path: [...], category, url, scale, order }, ...]
```

#### `build_library.py`

Script Python (Pillow). Workflow :
1. Parcourt `icons/sticker/` récursivement
2. Optimise les PNG → `icons/sticks/` (64×64, RGBA)
3. Index chaque icône avec métadonnées
4. Écrit `icons-catalog.js`

**Exécution** : `python build_library.py` après ajout/modification d'icônes.

### 5.8 PWA

#### `manifest.json`

```json
{
  "start_url": "./index.html",
  "display": "standalone",
  "theme_color": "#3b82f6",
  "icons": [192×192, 512×512]
}
```

#### `sw.js` — Service Worker

Voir §10 pour la stratégie complète.

---

## 6. Systèmes de carroyage

### 6.1 CADO (système maison)

- **Origine** : cellule A1 placée par l'utilisateur (mode "origine") ou autour d'un point central (mode "centre")
- **Taille de maille** : configurable (défaut 10 m)
- **Numérotation** : lettres en X (A, B, ..., Z, AA, AB, ...), nombres en Y. Sens et axes interchangeables
- **Indices négatifs** : possibles, on saute 0 (..., -B, -A, A, B, ...)
- **Rotation** : libre, en degrés
- **Sortie** : KML, KMZ, GeoJSON, GPX, CSV, PNG, MBTiles

### 6.2 UTM

- **Maille fixe** : 1 km
- **Zones** : 6° de longitude, gestion multi-zones (clipping aux limites)
- **Étiquettes** : easting/northing en kilomètres
- **Exceptions** : Norvège (32V), Svalbard (31X, 33X, 35X, 37X)

### 6.3 MGRS

- **Géométrie** : strictement identique à la grille UTM (mailles 1 km, mêmes lignes)
- **Désignation** : zone + bande de latitude + carré de 100 km (2 lettres) + easting/northing tronqués, ex. `31U DQ 48251 11942`
- **Étiquettes de lignes** : deux derniers chiffres du kilomètre (00 à 99) ; le carré de 100 km lève l'ambiguïté — sur la carte. En **bordure** d'un export image, l'inscription donne la référence MGRS complète du niveau kilométrique : `31T BN 80`, soit zone, bande, carré de 100 km et kilomètre dans ce carré (le `80` de `31T BN 80546 27571`). Le carré est lu au bout de la ligne, là où l'inscription se pose, car une ligne assez longue traverse deux carrés. Helper `mgrsSquareDesignatorAt(lat, lon)` ; en UTM la bordure emploie le champ `fullName` des lignes (`31T 280`). La marge blanche est élargie de 45 % en MGRS pour loger ces inscriptions
- **Carrés de 100 km** : leurs limites sont tracées plus épaisses, et leur désignateur est écrit **au centre du carré**, entre ces lignes de force. Si ce centre sort de l'emprise exportée, il se replie sur le centre de la portion visible — sinon un carré entrevu porterait des lignes de force sans nom
- **Conversion** : `WGS84_to_MGRS.toLatLon()` renvoie le **coin sud-ouest** du carré désigné, avec sa taille (`precision`) — une référence tronquée désigne un carré, pas un point
- **Limites** : hors zones polaires (84° N à 80° S) ; le système UPS n'est pas géré

### 6.4 CFSI

- **Maille** : 100 m, nichée dans des carrés 2 km, 20 km, 100 km
- **Projection** : Lambert II étendu (NTF Helmert)
- **Code** : ex. `KH18A2` (carré 100 km + 20 km + 2 km + 100 m)
- **Usage typique** : forces de l'ordre (libellé de l'interface). Ne pas le confondre avec le DFCI (§ 6.5) : mêmes mailles, mais pas les mêmes alphabets de 100 km

### 6.5 DFCI (sécurité civile)

- **Usage** : référentiel de localisation des SDIS / CODIS, notamment pour les feux de forêt
- **Projection** : Lambert II étendu (EPSG:27572), origine de la grille X = 0, Y = 1 500 000
- **Carré de 100 km** : deux lettres (X puis Y) dans `ABCDEFGHKLMN` — I **et** J exclus, ce qui le distingue du CFSI
- **Carré de 20 km** : deux chiffres pairs (0, 2, 4, 6, 8), X puis Y
- **Carré de 2 km** : une lettre X dans `ABCDEFGHKL` puis un chiffre Y, ex. `KD42F7`
- **Subdivision** : `.5` pour le carré central de 1 km × 1 km ; `.1` à `.4` pour le reste de chaque quart, en sens horaire depuis le nord-ouest (`.1` NO, `.2` NE, `.3` SE, `.4` SO). Un quart est donc un carré de 1 km amputé du coin de 500 m que lui prend le carré central : une pièce en L de 0,75 km², et non un carré de 1 km. La maille **nommée** reste celle de 2 km, que la subdivision découpe
- **Affichage** : subdivision si une maille de 2 km mesure au moins 14 fois la taille de police à l'écran, codes 2 km s'ils tiennent dans leur maille, sinon codes 20 km
- **KML/KMZ** : dossiers séparés (lignes 100 km / 20 km / 2 km / subdivisions, étiquettes) ; la subdivision est omise au-delà de 2 500 mailles de 2 km
- **Référence** : définition IGN reprise par ol-ext ; codes vérifiés sur 40 centroïdes du fichier officiel data.gouv.fr « Carroyage DFCI (2 km) »

---

## 7. Couches cartographiques (`map-layers.js`, `fonds.js`)

Fonds et surcouches se gèrent **comme dans CadoTour** (`fondsModel.js` et `baseSelect.js` là-bas) : un **fond** est UNE image, satellite ou plan ; les routes, les noms, les amers… sont des **surcouches** cumulables sur n'importe quel fond. Les anciens fonds composites (« Ortho IGN + Routes Google », « Google Hybrid »…) sont devenus un fond et ses surcouches.

**Empilement**, du bas vers le haut : le fond, puis les surcouches cochées, dans l'ordre du catalogue (option `zIndex` des couches, `FONDS_STACK_Z`). Un `.mbtiles` chargé remplace l'un et les autres, à l'écran comme à l'export ; le menu le dit et rend le choix à sa fermeture (`control.setOffline`).

**Un choix pour toute l'application** (`fondsState()` / `fondsSet()`) : les trois cartes Leaflet — carroyage rapide, export de zone, Créer MBTiles — le partagent, et il est retenu dans `localStorage` (`cjmt.fonds`). Premier lancement, comme CadoTour : Google Satellite, avec d'office « Routes Google + POI ». Deux surcouches d'un même `group` s'excluent (les deux variantes des routes Google).

**Surcouche de routes** (comme CadoTour 1.53.404 et 1.53.438) : deux réseaux de routes superposés se brouillent, d'où **une seule surcouche de routes** (`roads: true`) à la fois.
- Sur un fond **satellite**, sa surcouche de routes (champ `roads` du fond) s'affiche d'office : Ortho IGN → Routes IGN, Google Satellite → Routes Google + POI, Yandex → Routes Yandex ; Bing Maps Hybride, dont les routes sont dans l'image, aucune (`roads: null`).
- Une surcouche de routes cochée ou décochée **à la main** devient le choix, sur ce fond seulement (« aucune » aussi) ; il est retenu d'une visite à l'autre.
- **Choisir un fond** efface ce choix : un satellite reprend toujours sa propre surcouche (`fondsAfterBaseChosen`).
- Sur une **carte**, qui a déjà ses routes, aucune surcouche de routes.
- Les autres surcouches (amers, profondeurs, atlas IGC…) ne sont pas concernées.

L'état retenu est `{ base, overlays, roads }` : `roads` vaut `null` (automatique), `''` (aucune, choisie) ou l'identifiant choisi. Un choix enregistré avant la règle se relit sans changement sur un satellite (une autre route que la sienne devient le choix manuel) ; sur une carte, la route part. La carte de repérage de « Générer depuis un fichier » part du même choix, dans le sélecteur de Leaflet.

**Menu** (`fondsAttach(map)`) : un bouton au nom du fond, en haut à droite de chaque carte, ouvre le panneau *Fond* (familles Satellite et Cartes) / *Surcouches*. Dans les panneaux d'export, « Fond de carte : » rappelle le choix complet et ouvre ce menu.

**Exports** : impression, export de zone, MBTiles de zone et Créer MBTiles lisent `fondsConfig()` — une entrée de la forme du catalogue dont les `layers` sont ceux du fond puis ceux des surcouches, peints dans cet ordre. Son `maxZoom` est celui du FOND : une surcouche cochée qui s'arrête plus bas (Routes Yandex au z18 sur Google Satellite) ne fait pas baisser l'image, elle y est agrandie — impression et export de zone passent chaque couche par `paintExportLayer` (`utilities.js`), qui demande ses tuiles à son dernier niveau (`fondsLayerInfo`, `fonds.js` : celui de la couche, sinon de son entrée) puis les pose agrandies, comme `maxNativeZoom` à l'écran ; une tuile de surcouche absente (204, 404 : service qui s'arrête plus bas qu'annoncé) cède la place à sa parente agrandie, jusqu'à trois niveaux plus bas (`EXPORT_OVERZOOM_FALLBACK`), une seule demande par parente. Le fond n'est jamais agrandi. `stackMaxZoom`, le plus bas des étages, borne les niveaux de Créer MBTiles, dont chaque tuile doit exister à son niveau ; son `shortName` (cartouche, nom de fichier) les enchaîne : « Google Sat + Google POI ».

**Anciens identifiants** (`FONDS_LEGACY_BASES`) : `fondsSet({ base: 'igc_carrieres' })` donne OpenStreetMap sous l'atlas IGC, etc. (table ci-dessous).

**Tests** : `node tools/test_fonds.mjs` (règles du modèle, mêmes que CadoTour), `node tools/test_fonds_browser.mjs <playwright>` (menu, choix partagé et retenu, image exportée avec ses surcouches).

### 7.1 Structure

```js
{
  id: "google_satellite",       // identifiant interne
  kind: "sat",                  // fonds seulement : 'sat' ou 'carto', famille du menu
  group: "google_routes",       // surcouches seulement, facultatif : variantes exclusives
  roads: "google_routes_poi",   // fond satellite : sa surcouche de routes d'office (null : aucune) ;
                                // surcouche : true = surcouche de routes, une seule à la fois
  name: "Google Satellite",     // libellé du menu
  shortName: "Google Sat",      // cartouche des images exportées
  maxZoom: 21,
  requiresKey: "IGN_PRIVATE_API_KEY",  // optionnel
  layers: [                     // un fond : UNE couche ; une surcouche : une ou plusieurs
    { url: "...", type: "xyz" | "quadkey" | "yandex" | "wms" | "arcgis-cache" }
    // wms : + layers (obligatoire), styles, format, transparent, version
    // arcgis-cache : url du MapServer ; + crs, origin, resolution0, levels (§7.10)
  ]
}
```

`createMapLayer(cfg, { zIndex })` (map-layers.js) construit la couche Leaflet d'une entrée — un seul code pour toutes les cartes (Yandex reprojeté, Bing en quadkey, WMS, cache ArcGIS).

### 7.2 Couches disponibles

**Fonds** (`MAP_LAYERS`)

| ID | Famille | Nom | Source | maxZoom | Clé requise |
|---|---|---|---|---|---|
| `ign_ortho` | Satellite | Ortho IGN | data.geopf.fr (public) | 19 | non |
| `google_satellite` | Satellite | Google Satellite | mt0.google.com (lyrs=s) | 21 | non |
| `yandex_satellite` | Satellite | Yandex Satellite | maps.yandex.net | 18 | non |
| `bing_hybrid` | Satellite | Bing Maps Hybride (routes incrustées) | virtualearth.net | 19 | non |
| `ign_public_hybrid` | Cartes | Plan IGN | data.geopf.fr | 19 | non |
| `ign_scan_composite` | Cartes | IGN Cartes (privé) | data.geopf.fr/private | 18 | `IGN_PRIVATE_API_KEY` |
| `google_roadmap` | Cartes | Google Maps (plan) | mt0.google.com | 21 | non |
| `osm_standard` | Cartes | OpenStreetMap | tile.openstreetmap.org | 19 | non |
| `mapy_outdoor` | Cartes | Mapy.CZ Outdoor | api.mapy.com | 19 | `MAPY_API_KEY` |
| `inland_waters` | Cartes | Eaux intérieures (i-Boating, privé) | WMTS i-Boating local | 17 (réglable) | `IBOATING_WMTS_URL` |
| `shom_raster` | Cartes | Cartes marines SHOM (privé) | services.data.shom.fr (abonnement) | 18 | `SHOM_API_KEY` |
| `shom_inspire` | Cartes | SHOM INSPIRE (libre) | services.data.shom.fr/INSPIRE | 18 | `SHOM_INSPIRE_LAYER` |

**Surcouches** (`MAP_OVERLAYS`)

| ID | Nom | Source | maxZoom |
|---|---|---|---|
| `ign_routes` | Routes IGN (routes et noms) | data.geopf.fr | 19 |
| `google_routes` | Routes Google (sans POI) — groupe `google_routes` | mt0.google.com (lyrs=h, apistyle) | 21 |
| `google_routes_poi` | Routes Google + POI — groupe `google_routes` | mt0.google.com (lyrs=h) | 21 |
| `yandex_routes` | Routes Yandex | maps.yandex.net | 18 |
| `openseamap` | Amers OpenSeaMap | tiles.openseamap.org | 18 |
| `emodnet_contours` | Lignes de profondeur (EMODnet) | WMS EMODnet | 19 |
| `igc_atlas` | Carrières souterraines de Paris (atlas IGC) | MapServer IGC (Ville de Paris, §7.10) | 19 |

**Anciens fonds composites** (jusqu'à la v23.50)

| Ancien ID | Fond | Surcouches |
|---|---|---|
| `ign_ign_hybrid` | `ign_ortho` | `ign_routes` |
| `ign_google_hybrid` | `ign_ortho` | `google_routes` |
| `google_hybrid` | `google_satellite` | `google_routes_poi` |
| `google_hybrid_NOPOI` | `google_satellite` | `google_routes` |
| `yandex_hybrid` | `yandex_satellite` | `yandex_routes` |
| `emodnet_bathy` | `osm_standard` | `emodnet_contours` |
| `igc_carrieres` | `osm_standard` | `igc_atlas` |
| `inland_waters` sans licence | `ign_public_hybrid` | `openseamap` |

### 7.3 Ajout d'une couche

1. Ajouter une entrée à `MAP_LAYERS` (fond : une seule image, avec son `kind`) ou à `MAP_OVERLAYS` (surcouche transparente) dans `map-layers.js`
2. Si privée : ajouter un fallback `if (typeof X === 'undefined') var X = '';` en haut du fichier, et `requiresKey: "X"` dans l'entrée
3. Documenter la clé dans `config.private.js` (template à demander au mainteneur)
4. Garder le catalogue de CadoTour (`map-layers.js` là-bas) en phase quand l'entrée vaut pour les deux outils

### 7.4 HERE Maps (différé)

Tâche en attente : ajout des couches HERE Maps dès qu'une clé sera obtenue sur platform.here.com.

```js
// Ajout futur :
// var HERE_API_KEY = '';
// Carto : https://maps.hereapi.com/v3/base/mc/{z}/{x}/{y}/png8?style=explore.day&apiKey=${HERE_API_KEY}
// Hybrid : https://maps.hereapi.com/v3/base/mc/{z}/{x}/{y}/png8?style=explore.satellite.day&apiKey=${HERE_API_KEY}
```

### 7.5 Eaux intérieures : i-Boating (privé) ou flux libre

Les eaux intérieures restent **toujours servies**, selon que le poste dispose ou non d'une licence i-Boating.

| État du poste | Dans le menu | Source | Export |
|---|---|---|---|
| `IBOATING_WMTS_URL` renseignée | fond « Eaux intérieures (i-Boating, privé) » (`inland_waters`) | WMTS i-Boating local | interne seulement |
| variable absente ou vide | fond « Plan IGN » sous la surcouche « Amers OpenSeaMap » (l'ancien `inland_waters` y mène) | Plan IGN + amers OpenSeaMap | sans restriction |

#### Avec licence — WMTS i-Boating local

**Même motif que la clé IGN privée** (`IGN_PRIVATE_API_KEY`, couche `ign_scan_composite`) : un accès réservé au poste qui en dispose — clé pour l'IGN, licence de service local pour i-Boating —, déclaré dans `config.private.js` et jamais dans le dépôt.

Le WMTS i-Boating (Windows/macOS) tourne **sur le poste** : l'application i-Boating télécharge au préalable les cellules couvrant la zone utile, puis le service expose un point d'entrée WMTS en local. L'application n'embarque **aucune tuile ni donnée i-Boating** : elle interroge ce service comme elle interroge l'IGN ou Google.

```js
// config.private.js
var IBOATING_WMTS_URL = 'http://127.0.0.1:8080/wmts/.../{z}/{x}/{y}.png';
var IBOATING_WMTS_MAXZOOM = 17;   // facultatif, 17 par défaut
```

Le gabarit accepte les deux formes d'URL que sert un WMTS :

- **RESTful** : `.../{TileMatrix}/{TileCol}/{TileRow}.png` → `.../{z}/{x}/{y}.png`
- **KVP** (comme l'IGN) : `...&TileMatrix={z}&TileCol={x}&TileRow={y}`

Relever la forme exacte, le `TileMatrixSet` et la plage de zooms dans le `GetCapabilities` du service local. Si la carte sort inversée verticalement, le service numérote ses lignes en TMS : écrire `{-y}` au lieu de `{y}`, Leaflet le gère nativement.

#### Sans licence — flux libre de droits

Aucune configuration : la couche sert le **Plan IGN v2** surmonté des **amers OpenSeaMap** (écluses, balisage, ouvrages), empilement à deux couches comme `ign_ign_hybrid`. Le Plan IGN rend canaux, écluses et cours d'eau bien plus lisiblement que l'OSM standard, au prix d'une emprise limitée à la France : ailleurs, les tuiles reviennent vides. Les images et MBTiles qui en sortent sont rediffusables en conservant les mentions affichées — IGN et OpenSeaMap (CC-BY-SA). C'est aussi ce que voit un poste dont le service i-Boating est simplement arrêté au démarrage de l'application : la bascule se joue sur la présence de la variable, pas sur la santé du service.

**Limites connues**

| Point | Conséquence |
|---|---|
| CORS (i-Boating) | Les exports (PNG, MBTiles, GeoTIFF) lisent les tuiles en `crossOrigin="Anonymous"`. Si le service local ne renvoie pas `Access-Control-Allow-Origin`, le fond s'affiche mais le canvas devient *tainted* et l'export échoue. Aucun relais n'est ajouté dans `sw.js` (contrairement aux tuiles Yandex, cf. §10.3) : la licence i-Boating exclut la rediffusion par cache ou par proxy. |
| CORS (OpenSeaMap) | Même mécanisme : si le serveur d'amers ne répond pas en CORS, l'export échoue alors que l'affichage fonctionne. À vérifier au premier export ; le fond Plan IGN, lui, est déjà éprouvé par les couches `ign_public_hybrid` et `ign_ign_hybrid`. |
| Couverture | i-Boating : hors des cellules téléchargées, tuiles vides. Plan IGN : France seulement. OpenSeaMap : amers jusqu'à z18, agrandis au-delà. |
| Contenu mixte | `http://127.0.0.1` est traité comme origine sûre par les navigateurs : une page servie en HTTPS peut l'appeler. Le même service en `http://` sur une autre machine du réseau serait bloqué. |
| Service arrêté en cours de session | Tuiles i-Boating manquantes sans message d'erreur : la bascule ne se rejoue pas à chaud, il faut recharger la page. |

**Conditions d'emploi**

La licence du WMTS i-Boating couvre un **usage privé interne**, exclut les sites et applications publics, et exclut la rediffusion du contenu cartographique — y compris depuis un cache ou via un proxy. L'état « privé » de la couche est donc réservé aux postes disposant de leur propre licence, et les images ou MBTiles qui en sont tirés restent internes ; l'état « libre » n'a aucune de ces restrictions. Pour un emploi diffusé à partir de cartes officielles, les IENC des autorités fluviales — [EuRIS](https://www.eurisportal.eu/enc) pour treize pays européens, VNF pour la France, ELWIS pour l'Allemagne — se téléchargent librement et se convertissent en MBTiles, que `tileSource.js` lit directement.

### 7.6 Cartes marines SHOM

Deux services distincts, sur le même hôte `services.data.shom.fr`, en Web Mercator uniquement :

| Couche | Service | Accès | Contenu |
|---|---|---|---|
| `shom_raster` | `https://services.data.shom.fr/<clé>/wmts` | abonnement ou convention | cartes marines scannées (`RASTER_MARINE`) |
| `shom_inspire` | `https://services.data.shom.fr/INSPIRE/wmts` | libre, sans clé | couches thématiques INSPIRE — liste réelle à relever, cf. ci-dessous |

**Même motif que la clé IGN privée** : la clé vit dans `config.private.js`, jamais dans le dépôt, et la couche reste masquée sans elle. Pour un service de l'État, l'accès aux cartes scannées se demande au SHOM ; le service INSPIRE, lui, ne sert pas ces cartes — seulement les données thématiques.

> **Ne pas attendre d'isobathes du service libre.** Le contenu exact du flux INSPIRE se relève avec `tools/ogc_layers.py` et n'a rien d'acquis : les lignes de profondeur relèvent selon toute vraisemblance des produits sous abonnement. Pour des isobathes libres de droits, voir la couche EMODnet en §7.7.

```js
// config.private.js
var SHOM_API_KEY = 'xxx';                              // service sous abonnement
var SHOM_RASTER_LAYER = 'RASTER_MARINE_3857_WMTS';     // facultatif, valeur par défaut
var SHOM_INSPIRE_LAYER = 'TCHR_3857_WMTS';             // couche INSPIRE voulue
```

**Relever les identifiants de couches**

Ils ne se devinent pas et changent d'un service à l'autre. `tools/ogc_layers.py` les imprime depuis le `GetCapabilities`, avec leur `TileMatrixSet` et leur plage de zooms :

```bash
python3 tools/ogc_layers.py                      # service INSPIRE, libre
python3 tools/ogc_layers.py --cle MA_CLE         # service sous abonnement
python3 tools/ogc_layers.py --filtre raster      # ne garde que ces couches
python3 tools/ogc_layers.py --fichier capa.xml   # parse un GetCapabilities déjà téléchargé
python3 tools/ogc_layers.py --url <service>      # n'importe quel WMTS ou WMS
python3 tools/ogc_layers.py --version 1.1.1      # force la version du service
python3 tools/ogc_layers.py --brut reponse.xml   # enregistre la réponse telle quelle
```

**Quand le service ne répond pas ce qu'on attend**

L'outil ne se contente pas de parser : il classe ce qu'il a reçu, car une page HTML bien formée et une exception OGC se parsent l'une comme l'autre sans erreur. Selon le cas, il annonce une exception du service avec son message, une réponse qui n'est pas un `GetCapabilities` (portail d'authentification, proxy d'entreprise, URL inexacte), un corps vide, ou du contenu non XML — et il imprime à chaque fois le statut HTTP, le type MIME et le début du corps. Il décompresse au passage les réponses gzip non annoncées et retire un éventuel BOM, deux causes classiques d'un « illisible » sur du XML pourtant valide. En WMS, une version refusée déclenche un second essai en 1.1.1.

```
Reponse illisible : exception OGC — Layer not defined
  Statut  : 400   Type : text/xml   Taille : 157 octets
  Debut   : <?xml version="1.0"?><ServiceExceptionReport>…
  Cause probable : le service a rejete la requete : lire le message ci-dessus.
```

C'est pourquoi `SHOM_INSPIRE_LAYER` est **vide par défaut** : une couche absente du sélecteur vaut mieux qu'une couche qui ne renverrait que des tuiles vides. `SHOM_RASTER_LAYER` porte, lui, une valeur par défaut à confirmer au premier branchement.

**Conditions d'emploi**

Les contenus diffusés par le SHOM sont protégés : la consultation par ces services est prévue, l'extraction massive et la rediffusion ne le sont pas. Un export MBTiles d'une zone entière relève de l'extraction — à cadrer avec le SHOM, comme pour i-Boating (§7.5). La mention « © SHOM » s'affiche sur la carte et part dans le cartouche des images exportées.

**Portée**

Le SHOM couvre la mer, les estuaires et les approches, pas les canaux ni les rivières intérieures : ces couches complètent le fond « Eaux intérieures » (§7.5), elles ne le remplacent pas.

### 7.7 Lignes de profondeur EMODnet, et le type `wms`

Surcouche `emodnet_contours` (l'ancien fond `emodnet_bathy` : OpenStreetMap sous elle) : les **isobathes EMODnet**, sur n'importe quel fond, l'infrastructure bathymétrique européenne. Ces isobathes sont espacées de 50 m : pour des isobathes métriques, voir la case « lignes de profondeur » des trois modes (§7.9), ou l'outil hors ligne du §7.8 pour d'autres sources. Services OGC libres d'accès, donc exportables et rediffusables — contrairement au SHOM et à i-Boating. Couverture : mers européennes.

Les isobathes ne sont pas servies en tuiles pré-calculées mais en **WMS**, d'où un quatrième type de couche.

```js
{ url: "https://ows.emodnet-bathymetry.eu/wms", type: "wms",
  layers: "emodnet:contours", transparent: true }
```

| Champ | Rôle |
|---|---|
| `layers` | identifiant de couche du service (obligatoire) |
| `transparent` | `true` par défaut — une surcouche ne doit pas masquer le fond |
| `format` | `image/png` par défaut |
| `styles` | vide par défaut |
| `version` | `1.3.0` par défaut ; les versions 1.1.x disent `SRS` là où 1.3.0 dit `CRS`, `wmsTileUrl()` s'en charge |

**Un WMS ne se substitue pas comme un gabarit XYZ** : chaque tuile réclame l'emprise qu'elle couvre. C'est `tileUrlFor(layer, z, x, y)` dans `map-layers.js` qui la calcule (`tileBBox3857`) et compose le `GetMap`. Cette fonction est le **point de passage unique** de l'affichage et des **trois** chemins d'export (image, zone, MBTiles), qui refaisaient chacun la substitution `{z}/{x}/{y}` de leur côté : une couche WMS y serait sortie avec ses accolades intactes, donc affichable mais pas exportable. Le cas Yandex reste à part, sa reprojection EPSG:3395 demandant 1 à 2 tuiles source par tuile rendue.

L'identifiant `emodnet:contours` est surchargeable par `EMODNET_CONTOURS_LAYER`, et le service par `EMODNET_WMS`. S'il ne convenait pas, la couche dégrade proprement : le fond OSM reste, seules les isobathes manquent. Relever les identifiants réels :

```bash
python3 tools/ogc_layers.py --url https://ows.emodnet-bathymetry.eu/wms --filtre contour
```


### 7.8 Bathymétrie fine hors ligne : `tools/bathy_mbtiles.py`

> Pour la bande côtière française, **l'application trace elle-même les isobathes du RGE ALTI** : c'est la case « Ajouter les lignes de profondeur aquatiques » des trois modes (§7.9), sans préparation. Cet outil reste utile pour ce que le navigateur ne peut pas aller chercher : levés au sondeur des équipes, MNT HOMONIM, lacs suisses, cartes S-57, fichiers reçus sur disque.

Les isobathes EMODnet (§7.7) sont espacées de 50 m : trop lâche pour une embarcation ou un plongeur. Aucune source unique ne donne des isobathes métriques partout ; elles existent par morceaux — Litto3D au mètre sur la bande côtière, HOMONIM au large, levés au sondeur dans les ports — chacune dans son format et sa référence verticale. `tools/bathy_mbtiles.py` les assemble en **une seule carte d'isobathes**, écrite en MBTiles : lisible par l'application (mode MBTiles), par les drones DJI et par QGIS.

**Principe**

1. **Préparation**, une fois par source et mise en cache : lecture quel que soit le format, conversion dans la référence verticale de la carte, maillage des sondes éparses, rangement dans un GeoTIFF tuilé avec aperçus.
2. **Composition** de chaque tuile en Web Mercator : la source la plus fine l'emporte là où elle a des données, les autres comblent autour.
3. **Tracé honnête** : une isobathe n'est tracée qu'au pas que sa source sait porter — pas d'isobathe métrique inventée dans une grille de 100 m.

**Sources et formats**

| Source | Couverture | Résolution | Format | Système | Référence verticale |
|---|---|---|---|---|---|
| Litto3D (SHOM/IGN, licence ouverte) | bande côtière terre-mer, jusqu'à -10 m au moins | 1 m et 5 m | ESRI ASCII, dalles de 1 km² | Lambert-93 en métropole, sans `.prj` | IGN69 en métropole |
| MNT HOMONIM (SHOM, licence ouverte) | façades maritimes | ~100 m, ~20 m sur certains secteurs | ESRI ASCII, BAG, grille Surfer | WGS84 | NM ou ZH, selon le fichier |
| EMODnet DTM | mers européennes | ~115 m | NetCDF, ESRI ASCII | WGS84 | à lire dans sa fiche de métadonnées |
| GEBCO | monde | ~450 m | NetCDF, GeoTIFF | WGS84 | niveau moyen |
| swissBATHY3D (swisstopo) | lacs suisses, dont le Léman | grille fine | GeoTIFF | LV95 (EPSG:2056) | altitude du fond |
| Levés de sondes | ports, chenaux, lacs | selon le levé | texte x y z | à déclarer | à déclarer |
| Cartes S-57 (ENC, IENC) | selon la carte | sondes et isobathes | `.000` | WGS84 | ZH (marine), niveau local (fluvial) |

Tous les rasters passent par GDAL, embarqué dans `rasterio` : ESRI ASCII, GeoTIFF, NetCDF (la variable `elevation` est choisie seule, `variable = "..."` sinon), BAG, grilles Surfer. Deux formats demandent davantage, et l'outil les prend en charge lui-même :

- **Semis de sondes** : lecture tolérante (séparateur `;`, tabulation, espaces ou virgule détecté par essai, virgule décimale admise, en-têtes ignorés), puis **maillage par triangulation** : l'interpolation est linéaire dans chaque triangle, et un triangle dont une arête dépasse `arete_max` est écarté — on n'invente rien entre deux levés distants.
- **Cartes S-57** : les sondes (`SOUNDG`) et les isobathes cartographiées (`DEPCNT`, cote `VALDCO`) entrent comme points dans la même triangulation, ce que font les hydrographes pour contraindre une surface entre des sondes éparses. Les ENC du SHOM sont chiffrées (S-63) : inutilisables ici.

**Eaux intérieures.** Pour les rivières et canaux français, il n'existe pas de bathymétrie publique comparable : VNF publie le mouillage — le tirant d'eau admis par section —, pas un relevé du fond. Restent les lacs (swissBATHY3D pour le Léman), les cartes fluviales IENC qui portent des sondes, et surtout les levés au sondeur des équipes elles-mêmes, que l'outil lit directement en XYZ. Pour un lac, la profondeur se compte depuis le plan d'eau : `surface = 372.0` retranche cette cote aux altitudes du fond.

**Référence verticale**

Chaque source a son zéro, la carte a le sien (`reference`, ZH par défaut — celui des cartes marines, où les profondeurs sont les plus faibles qu'on rencontrera). Chaque valeur est ramenée à la carte par :

```
altitude carte = altitude source (ou - profondeur) - surface (lacs) + decalage + correction
```

| Référence | Où la rencontrer |
|---|---|
| ZH, zéro hydrographique | cartes marines, ENC, MNT HOMONIM « ZH » |
| NM, niveau moyen | MNT HOMONIM « NM », GEBCO |
| IGN69 | Litto3D et altitudes terrestres en métropole |
| LN02 | swissBATHY3D |
| plan d'eau | lacs, par `surface` |

Entre IGN69 ou le niveau moyen et le ZH, l'écart atteint **plusieurs mètres en zone de marée** — bien plus que le pas des isobathes. La valeur de `decalage` se relève pour le port le plus proche dans les Références Altimétriques Maritimes (RAM) du SHOM ; quand l'écart varie trop sur la zone, `correction` pointe une grille de décalages, ajoutée pixel à pixel (là où elle manque, la valeur devient absente plutôt que fausse). L'outil **avertit** pour toute source dont la référence diffère de celle de la carte sans décalage ni grille, ou n'est pas déclarée.

**Pas des isobathes**

- **Par zoom** — `intervalle` au zoom de détail, puis de plus en plus large en dézoomant. Pour `intervalle = 1` et un détail à z16 : z10 100 m · z11 50 · z12 20 · z13 10 · z14 5 · z15 2 · z16 et au-delà 1 m.
- **Par source** — pas minimal d'environ un cinquième de la résolution, jamais moins d'un mètre : 1 m pour Litto3D, 20 m pour une grille de 100 m, 100 m pour GEBCO. Un niveau n'est tracé que là où la source qui couvre le pixel sait le porter ; `pas_min` force une autre valeur.
- **Maîtresses** — 5 m pour un pas de 1 m, 10 m pour 2 ou 2,5 m… : épaissies et cotées à la française (« 2,5 »), sur un halo qui interrompt le trait, espacées et jamais en débord de tuile. Le zéro de la carte a un trait sombre et pas de cote.
- **Généralisation** — sous le zoom de détail, une boucle fermée de moins de 16 px (un écueil de quelques mètres) n'est qu'un point illisible et disparaît ; au zoom de détail elle reste, car une tête de roche est ce qu'un bateau doit voir.
- **Précision du tracé** — une isobathe tombe à 1/8 de pixel de sa place, soit une dizaine de centimètres au sol à z17 en Bretagne. Deux défauts de Pillow y sont neutralisés : il tronque les coordonnées et décentre les traits de largeur paire.

**Configuration**

Fichier TOML (ou JSON). Exemple commenté complet : `tools/exemples/bathy.toml`.

```toml
sortie = "bathy_zone.mbtiles"
reference = "ZH"
intervalle = 1
emprise = [-4.80, 48.25, -4.30, 48.45]

[rendu]
fond = "plan-ign"            # « aucun » : tuiles transparentes (drone, QGIS)
format = "png"               # ou « webp » : sans perte, plus léger, lu par CadoTour

[[source]]
nom = "Litto3D"
fichiers = "litto3d/**/*.asc"
crs = "EPSG:2154"
reference = "IGN69"
decalage = 0.0               # IGN69 -> ZH, a relever dans les RAM du SHOM

[[source]]
nom = "Leve du port"
fichiers = "leves/*.xyz"
type = "sondes"
crs = "EPSG:4326"
valeurs = "profondeur"
reference = "ZH"
```

| Clé | Rôle |
|---|---|
| `sortie`, `nom` | fichier produit, nom affiché |
| `reference` | zéro des profondeurs de la carte |
| `intervalle` | pas au zoom de détail : 0,5 · 1 · 2 · 2,5 · 5 · 10… |
| `zoom_min`, `zoom_max`, `zoom_detail` | zooms produits ; défauts déduits de la source la plus fine |
| `emprise` | `[lon_min, lat_min, lon_max, lat_max]` — conseillée dès qu'une source couvre une façade |
| `surzoom` | limite les sources grossières à N zooms au-delà de leur résolution ; par défaut chaque source va jusqu'au zoom maximal, sans trou au large |
| `processus`, `max_tuiles`, `travail` | parallélisme, garde-fou de volume, dossier de cache |
| `[rendu]` `fond` | `aucun`, `plan-ign`, `ortho-ign`, ou un gabarit `{z}/{x}/{y}` |
| `[rendu]` `teintes`, `etiquettes` | bandes teintées (m), cotes des maîtresses |
| `[rendu]` `format` | `png` (défaut, drones DJI) ou `webp` : sans perte, mêmes pixels, fichier plus léger (Pillow) |
| `[[source]]` `fichiers` | motif, `**` récursif accepté |
| `type` | `grille` (défaut), `sondes`, `s57` |
| `crs` | système imposé aux fichiers qui ne le portent pas |
| `valeurs` | `altitude` (défaut) ou `profondeur` |
| `reference`, `decalage`, `correction`, `surface` | conversion verticale, cf. ci-dessus |
| `pas_min`, `priorite`, `attribution` | pas minimal, ordre de superposition, mention |
| `variable`, `nodata` | NetCDF à plusieurs variables, valeur absente non déclarée |
| `colonnes`, `separateur`, `resolution`, `arete_max` | semis de sondes et S-57 |

Une clé inconnue est une erreur, pour qu'une faute de frappe (`decallage`) ne passe pas en silence.

**Utilisation**

```bash
pip install -r tools/requirements-bathy.txt
python3 tools/bathy_mbtiles.py bathy.toml --inventaire   # sources, pas, zooms, volumes : rien n'est produit
python3 tools/bathy_mbtiles.py bathy.toml                # produit le MBTiles
python3 tools/bathy_mbtiles.py bathy.toml --zoom-max 16 --processus 4 --emprise -4.8,48.25,-4.3,48.45
```

La préparation est gardée dans `<sortie>.travail/` et réutilisée tant que ni les fichiers ni les options de la source ne changent : on peut retoucher le rendu sans relire les sources. Le recensement s'interrompt dès que `max_tuiles` est dépassé, sans énumérer les zooms suivants.

**Dans l'application**

Le MBTiles se charge comme tout MBTiles (Carroyage rapide, Export de zone) : les exports carroyés se font par-dessus. Ses métadonnées reprennent celles de `carroyageToMbtiles.js` — `type = baselayer`, `version = 1.0`, `scheme = tms` — car les drones DJI refusent le type `overlay`. Avec `fond = "aucun"` les tuiles sont transparentes et la terre reste vide dans l'application : pour une carte autonome, cuire `plan-ign` ou `ortho-ign` dessous. La référence, le pas et la liste des sources sont inscrits dans les métadonnées (`bathy_reference`, `bathy_intervalle`, `bathy_sources`).

**Limites connues**

- **Raccords entre sources** : pas de fondu. Si deux sources divergent au raccord — dates de levé, références mal ajustées —, les isobathes s'y resserrent en une marche.
- **S-57** : la lecture passe par GDAL ; faute de pouvoir écrire un vrai `.000` depuis Python, elle est testée sur une GeoPackage aux mêmes classes d'objets.
- **Réseau** : aucun, sauf pour cuire un fond.

**Tests** : `python3 tools/test_bathy_mbtiles.py` — jeux synthétiques fidèles aux formats réels (ESRI ASCII Lambert-93 sans `.prj`, NetCDF, semis à virgule décimale, S-57), sans réseau.

### 7.9 Lignes de profondeur dans les trois modes : `isobathes.js`

**Pour l'utilisateur**

Une case **« Ajouter les lignes de profondeur aquatiques »** dans chacun des trois modes :

| Mode | Emplacement | Ce qui est produit |
|---|---|---|
| Carroyage rapide | carte « 4. Générer l'image » | lignes sur l'image (PNG, JPEG, GeoTIFF), sous le carroyage ; ligne ajoutée au cartouche |
| Export de zone | carte « 6. Générer l'image » | idem, rotation du fond comprise |
| Créer MBTiles | sous la case du relief 3D | lignes cuites dans les tuiles du fond, aux zooms 11 et plus |

L'application va chercher elle-même, pour la zone voulue, les altitudes du RGE ALTI® de l'IGN, puis trace les courbes de niveau situées sous le zéro. Deux réglages suivent la case, partagés entre les modes et retenus par le navigateur (`localStorage`, simple confort) :

- **Équidistance la plus fine** : 1 m (défaut), 2,5, 5 ou 10 m. Elle s'élargit d'office quand les lignes deviendraient illisibles, selon la taille du pixel au sol (`ISOBATH_LEGIBLE`) : sur toute la métropole, 1 m aux zooms 16 et plus, 2,5 m au 15, 5 m au 14, 10 m au 13, 25 m au 12, 50 m au 11. Une isobathe maîtresse — 5 m pour un pas de 1 m, 10 m pour 2,5 m — est épaissie et cotée à la française (« 2,5 ») ; le zéro est en trait fort, sans cote.
- **Zéro hydrographique local**, facultatif : de combien de mètres il est sous le zéro NGF-IGN69 (virgule admise, signe indifférent). Une saisie illisible arrête l'export plutôt que de compter depuis un autre zéro que celui voulu.

Un bilan s'affiche après l'export : sources lues, volume, ou raison de l'absence de lignes. Un échec complet des services passe aussi par la zone d'erreur, l'image étant produite sans lignes.

**Ce qu'on peut en attendre**

| Zone | Résultat |
|---|---|
| Bande côtière levée au lidar bathymétrique Litto3D, métropole et outre-mer | isobathes au mètre jusqu'à la limite du levé : en général 10 à 20 m de fond, davantage en eau très claire |
| Au large, au-delà du levé | rien, le MNT n'y a pas de valeur ; pour les grands fonds, couche EMODnet (§7.7) |
| Lacs, rivières, canaux | rien : le MNT ne porte que la surface de l'eau, à plat. Sources : i-Boating (§7.5), levés propres via §7.8 |
| Hors de France | rien, et aucune requête n'est faite |
| Terres sous le zéro (polders, marais, estran) | lignes tracées aussi : le MNT ne distingue pas la terre de l'eau |

**Référence verticale**

Les altitudes IGN partent du zéro NGF-IGN69 en métropole, proche du niveau moyen de la mer ; outre-mer, de la référence locale (IGN 1988 en Guadeloupe, IGN 1987 en Martinique, NGG 1977 en Guyane, IGN 1989 à La Réunion…), et c'est depuis elle que l'écart se saisit. Les cartes marines comptent leurs sondes depuis le **zéro hydrographique** (ZH), voisin des plus basses mers : plusieurs mètres plus bas en Manche et en Atlantique, quelques décimètres en Méditerranée. Sans saisie, une zone cotée 2 m sous le zéro NGF peut être **à sec** à marée basse. Avec la saisie (tables RAM du SHOM, port le plus proche), la profondeur `d` d'une isobathe est comptée sous le ZH : elle est tracée à l'altitude IGN `-(écart) - d`. Le zéro employé est toujours écrit : ligne de cartouche des images (`Isobathes IGN (m) : sous zéro NGF, équid. 1 m`), métadonnées MBTiles `bathy_reference` (`IGN69` ou `ZH`), `bathy_zh_sous_ign69`, `bathy_intervalle`, `bathy_sources`, `description`, `attribution`. Aucune de ces clés n'est écrite si aucune ligne n'a pu être tracée.

**Sources interrogées**

Relevées dans la configuration officielle du Géoportail (dépôt IGNF/geoportal-configuration, `fullConfig.json`) :

| Service | Couche | Grille | Rôle |
|---|---|---|---|
| WMS raster `data.geopf.fr/wms-r/wms` | `RGEALTI-MNT_PYR-ZIP_<FXX, GLP, MTQ, GUF, REU, MYT, SPM>_…_WMS` | RGE ALTI natif, pas de 1 m | principal |
| WMTS `data.geopf.fr/wmts` | `ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES` | WGS84G, niveaux 6 à 14 (~4,8 m au 14) | secours, couche d'altitude de la vue 3D iTowns de l'IGN |

Les deux servent des altitudes brutes : `image/x-bil;bits=32`, flottants petit-boutistes, `-99999` hors donnée. Le WMS est demandé **en EPSG:3857, sur l'emprise exacte de la tuile ou du bloc** : la grille reçue tombe sur les pixels de la sortie, sans reprojection dans le navigateur. Le territoire est choisi d'après l'emprise ; celle de la Guadeloupe est corrigée dans le code, la configuration IGN en publiant une fausse. Après trois échecs de suite (CORS, exception XML, taille inattendue), le WMS est abandonné pour le reste de l'export au profit du WMTS, rééchantillonné en bilinéaire aux centres des pixels Mercator ; le nom de grille `WGS84G_6_14` n'est essayé que si `WGS84G` est refusé.

Ce qui n'a pas pu être vérifié depuis l'environnement de développement, faute d'accès à la Géoplateforme : la réponse réelle des deux services (en-têtes CORS, présence de la partie marine dans les pyramides). Le module a été éprouvé contre un faux service qui imite leurs réponses ; en cas de panne réelle, l'export se fait sans lignes et le bilan dit pourquoi.

**Résolution et volume**

Les couches WMS refusent les échelles plus fines que 1:3571, soit 1 m par pixel Mercator (`ISOBATH_WMS_MIN_RES`, 2 % de marge). Au sol, on s'arrête à 1,2 m (`ISOBATH_GROUND_MIN_RES`) pour ne pas suréchantillonner un MNT au pas de 1 m : en métropole, la grille la plus fine est celle du zoom 16 (1,6 m au sol). Une tuile de zoom 17 ou plus demande donc une grille plus petite (128 px au 17, 64 au 18), agrandie puis lissée (Chaikin, une ou deux passes). Chaque grille déborde de 8 px (`ISOBATH_MARGIN`) : deux tuiles voisines calculent les mêmes lignes sur la même grille, sans couture.

Les altitudes voyagent en flottants non compressés : environ **1,5 Mo par km²** au zoom 16 en métropole, un tiers de plus pour l'ensemble des zooms inférieurs, et autant qu'au 16 pour chaque zoom au-delà. L'estimation du mode MBTiles en affiche un majorant. Pour l'alléger, une tuile dont la parente n'avait aucune donnée, ou n'était que terre à plus de 30 m au-dessus du zéro, n'est pas demandée.

**Tracé**

- `isobathContours` : marching squares ; les cols sont tranchés par la moyenne des quatre coins ; une maille dont un coin manque est ignorée, pour qu'aucune ligne ne longe le bord des données ; les segments sont recollés en polylignes par identifiant d'arête.
- Une boucle fermée de moins de 4 px est du bruit ; aux équidistances élargies, le seuil passe à 12 px — un écueil de quelques mètres ne serait qu'un point illisible. Au pas le plus fin, il reste : une tête de roche est ce qu'un bateau doit voir.
- Styles et cotes repris de `tools/bathy_mbtiles.py` : cote dans l'axe de la maîtresse, sur un halo blanc qui interrompt le trait, sans chevauchement ni débord. Sur une image, trait fin d'environ 0,18 mm une fois imprimée en A3, cotes de 2,3 mm (`isobathLineScale`) ; l'image est lue par blocs de 480 px, chacun ne peignant que son cœur, les cotes posées en dernier.

**Points d'entrée** : `isobathTile(z, x, y, réglages, état)` (mode MBTiles) et `drawIsobathsForImage(ctx, vue, réglages)` (modes 1 et 2, la vue étant construite par `isobathViewFromWorldPixels`). Côté interface : `renderIsobathOptions`, `readIsobathOptions`, `showIsobathReport` et `ensureIsobathModule` dans `utilities.js`.

**Calage sur le fond** — les lignes doivent tomber sur l'image, le zéro sur le trait de côte :

- Carroyage rapide (`generateImageToPrint`) : tracé sur l'image finale, après la carte, dans son repère même (pivot, déviation, agrandissement unique) ; la carte native part d'un pixel entier du monde (`originX`, `originY`), qui sert d'origine à la vue. Seule la partie de la carte visible dans l'image est lue, la marge de téléchargement autour du carroyage ne coûte aucune requête.
- Export de zone (`zdDrawIsobaths`) : la vue part de l'origine de l'image, un pixel monde entier (`zdPlanZone`), celle-là même des tuiles ; avec une déviation, du coin de l'emprise téléchargée, dans le repère tourné du fond.
- Contrôle : un fond de test porte l'isobathe théorique en rouge ; l'écart médian entre ce trait et la ligne tracée reste sous 0,2 pixel natif, déviation et agrandissement compris.

**Tests** : `node tools/test_isobathes.mjs` — niveaux et équidistances, courbes sur des champs analytiques (plan, cône, trou de données, col), décodage BIL dans les deux ordres d'octets, requêtes WMS conformes, bascule WMTS, panne complète, élagage. Sans réseau ni dépendance.

**Limites**

- Référence verticale : voir plus haut. C'est le premier point à vérifier devant une carte produite.
- Les fonds bougent (bancs, chenaux) et le levé Litto3D date de plusieurs années selon les secteurs : ces lignes aident au repérage, elles ne remplacent pas les cartes marines pour naviguer.
- Connexion requise à l'export ; le MBTiles produit s'utilise ensuite hors ligne.

### 7.10 Carrières souterraines de Paris (atlas IGC), et le type `arcgis-cache`

Surcouche `igc_atlas` (l'ancien fond `igc_carrieres` : OpenStreetMap sous elle) : l'**atlas des anciennes carrières** de l'Inspection générale des carrières (Ville de Paris). Ce sont les 458 planches au 1/1000 (révisions de 1955 à 2025), que l'IGC a déjà assemblées et géoréférencées. On y lit les galeries étage par étage, les consolidations, les fontis, les puits et les cotes. Couverture : Paris et les communes limitrophes sous-minées. Hors des zones de carrières, l'atlas est transparent et seul le fond reste visible.

**Source.** MapServer public de la Ville, `https://capgeo2.paris.fr/public/rest/services/IGC/IGC_Atlas/MapServer` :

- son cache de tuiles est en Lambert 93 : 13 niveaux, de 306 m à 7,5 cm par pixel ;
- il ne publie pas de WMS ;
- son export REST (`…/export?bboxSR=3857&imageSR=3857`) sait reprojeter, mais il n'est pas fiable. Le 2026-10-20, la même requête rendait une image vide une fois sur deux, alors que le cache répondait à chaque fois.

L'index des planches, avec leur emprise et le lien vers leur PDF, est servi par `IGC/IGC_TA_Externe/MapServer/0`. Il n'est pas utilisé ici, mais c'est lui qui donne la date de révision d'une planche.

**Le type `arcgis-cache`** (`arcgisCache.js`) lit le cache et le reprojette dans le navigateur :

```js
{ url: "https://…/MapServer", type: "arcgis-cache", crs: 2154,
  origin: [-35597500, 48953100], resolution0: 305.7480111760223, levels: 13,
  extent: [637827, 6849420, 670591, 6874798] }
// schéma relevé sur …/MapServer?f=json (tileInfo, fullExtent) ; tuiles lues en …/tile/{niveau}/{ligne}/{colonne}
```

Le serveur renvoie les en-têtes CORS pour toute origine (site, application installée, poste local). Une tuile absente du cache répond 404. Hors de `extent`, rien n'est demandé : à petite échelle, la carte en réclamerait sinon des milliers.

Pour chaque tuile XYZ, `agcTilePlan()` :

1. projette ses quatre coins en Lambert 93 (`agcLambert93`, identique à proj4 au millimètre) ;
2. choisit le niveau le plus grossier dont le pixel reste plus fin que celui de la tuile (zoom 18 → niveau 10, zoom 19 → niveau 11) ;
3. liste les 2 à 9 tuiles du cache qui la recouvrent, et la matrice qui pose leur assemblage sur la tuile.

`agcDrawTile()` assemble ces tuiles bord à bord sur un canevas intermédiaire, sans couture, puis le dessine d'un seul tenant avec cette matrice. L'approximation affine reste sous le demi-pixel à tous les zooms, et sous le centimètre au sol dès le zoom 17. La rotation d'environ 0,5° entre les deux projections est prise en compte.

Une tuile du cache absente (hors couverture) laisse la tuile transparente. Les tuiles du cache sont partagées entre tuiles voisines par `agcImageCache()`.

Branchements :

- affichage : `agcLeafletLayer()`, une `L.GridLayer` dont chaque tuile est un canevas ;
- Créer MBTiles : `agcDrawTile()` dans la composition. `layerNeedsCanvas()` range ce type avec Yandex : il n'est jamais copié octet pour octet ;
- impression et export de zone : `agcDrawTiles()`.

`tileUrlFor()` refuse ce type, qui n'a pas d'URL par tuile XYZ.

**Précision.** Deux contrôles, place Denfert-Rochereau :

- Les tuiles reprojetées ont été comparées à l'image que le serveur reprojette lui-même pour la même emprise. Écart mesuré : 0,13 m au zoom 18, moins d'un demi-pixel.
- Les points d'adresse de la Ville (`DU/DU_Adresses`), superposés à l'atlas, tombent sur les numéros imprimés des planches, à 1 ou 2 m près. C'est le calage de l'IGC lui-même.

**Tests.**

- `node tools/test_arcgis_cache.mjs` : projection, plan, emprise, sans réseau.
- `node tools/test_atlas_igc_browser.mjs <playwright>` : un cache simulé porte un repère à une coordonnée Lambert 93 connue. Le parcours le retrouve à moins de 0,4 px dans le MBTiles (zooms 17 et 18) et à l'impression, et à moins de 0,75 px dans l'export de zone, où les tuiles sont posées au pixel entier.

**Pour CadoTour.** Créer MBTiles, couche « Carrières souterraines de Paris (atlas IGC) », zoom maximal 19 (pixel d'environ 0,2 m au sol, la finesse des scans). Le `.mbtiles` produit se charge dans CadoTour comme tout fond hors ligne. Ordre de grandeur, mesuré à Denfert-Rochereau : un rectangle de 400 × 330 m pèse 0,9 Mo au zoom 18 en WebP (20 tuiles). Chaque zoom de plus compte quatre fois plus de tuiles.

**Limites**

- Les planches donnent la géométrie relevée à leur date de révision. Elles ne disent pas si une galerie est praticable, noyée ou murée depuis. Les zones blanches à l'intérieur d'une carrière connue ne prouvent pas l'absence de vide : ce sont des zones comblées, ou non levées.
- Documents de la Ville de Paris (« Reproduction interdite ») publiés pour consultation. Le MBTiles est fabriqué sur le poste qui l'utilise : rien n'est embarqué dans l'application.

---

### 7.11 Flux WMTS saisis (`wmtsFlux.js`, `wmtsCapabilities.js`)

Menu des fonds › « ＋ Flux WMTS… » : l'utilisateur colle l'adresse du **GetCapabilities** d'un flux WMTS, ou un gabarit de tuiles `{z}/{x}/{y}`. Le flux devient un **fond**, rangé dans la famille « Flux WMTS » du menu, et il est aussitôt choisi. Comme tout fond, il sert aux trois cartes et à tous les exports (`fondsConfig()`) :

- **Créer MBTiles** : la zone se dessine sur le flux, comme pour tout fichier ; les niveaux s'arrêtent au dernier niveau annoncé par le flux (`stackMaxZoom`).
- **Carroyage rapide** et **export de zone** : le carroyage se pose sur le flux.
- **Routes** : aucune surcouche de routes d'office (`kind` `'sat'`, `roads: null`) ; celles qu'on coche à la main se posent par-dessus et sont retenues, selon la règle des routes de `fonds.js`.

**Lecture du flux.** `wmtsCapabilities.js` est une COPIE CONFORME de celui de CadoTour (même corps, à l'indentation près ; `tools/test_wmts.mjs` le vérifie quand CadoTour est voisin). Seuls les jeux de tuiles en Web Mercator (EPSG:3857) sont retenus, avec des identifiants de niveau « préfixe + niveau ». Le format PNG est préféré. L'emprise annoncée (`WGS84BoundingBox`) borne les tuiles demandées à l'écran et donne le bouton **⌖**, qui recentre la carte sur la zone du flux. Le bouton **✕** retire le flux ; si c'était le fond choisi, le fond par défaut reprend.

**Stockage.** Les flux sont retenus sur le poste (`localStorage`, clé `cjmt.wmts.flux`, 30 au plus), sous la même forme que dans CadoTour.

**Airbus OneAtlas.** Ses flux demandent un jeton, tiré d'une clé d'API et envoyé dans un en-tête, ce qu'une tuile `<img>` ne sait pas faire. Ils passent donc par le worker `airbus` de CadoTour (`proxy/airbus-worker.js` là-bas), qui échange la clé contre le jeton et ne relaie que les adresses `/api/v1/items/<id>/wmts…`. La clé est saisie dans la fenêtre d'ajout et retenue sur le poste (`cjmt.airbus.key`). Elle n'entre jamais dans le flux retenu : elle s'ajoute à l'adresse au moment d'afficher ou d'exporter. Un flux Airbus sans clé n'est pas proposé. L'adresse du worker se change par `AIRBUS_PROXY_URL` dans `config.private.js`.

## 8. Pipelines d'export

Toutes les exports passent par le même `gridData` (lignes + étiquettes) calculé une seule fois, puis dispatché.

**Téléchargement des tuiles du fond** (impression, export de zone, atlas IGC, Créer MBTiles) : toujours par `fetchExportTile` / `loadExportTile` (utilities.js), jamais par une `Image` chargée une seule fois. Un serveur saturé — le WMTS de l'IGN surtout — refuse (429, 503), coupe ou laisse sans réponse une partie des tuiles d'un gros export ; chargées une fois, elles laissaient des carrés blancs. Chaque tuile a droit à six essais (délai de 20 s chacun), séparés de pauses croissantes (0,5 à 8 s) que toutes les demandes en cours marquent ensemble : le serveur qui refuse veut qu'on ralentisse. Une tuile absente (204, 400, 404, 410 : hors couverture ou hors de la grille du service) n'est pas retentée ; 401/403 (clé) non plus, mais compte comme perdue. Le bilan (`beginExportTileStats` / `endExportTileStats`, ou `newExportTileStats` pour un travail de Créer MBTiles) compte les tuiles distinctes.

**Tuiles perdues : l'utilisateur choisit.** Une tuile qui échoue encore après les six essais n'est pas forcément une panne : certains serveurs répondent par une erreur là où ils n'ont rien (en pleine mer, hors couverture). `loadExportTiles` (utilities.js) charge les tuiles d'une couche, puis, s'il en reste de perdues, ouvre `askLostTiles` : *Réessayer* (autant de fois que voulu), *Continuer sans elles* (cases vides ; ces tuiles passent dans `stats.accepted`, ne sont plus redemandées ni signalées pendant l'export), *Annuler* (`ExportCancelledError`). Une couche à la fois, avant de la peindre : l'ordre fond puis surcouches est gardé. Par bandes, chaque bloc peut redemander pour de nouvelles tuiles : la fenêtre propose « continuer d'office pendant cet export » (`stats.autoContinue`). Créer MBTiles pose la même question dans la carte du travail, à la fin des téléchargements (`MbtilesJob._askLostTiles`, état « TUILES MANQUANTES ») ; *Réessayer* ne refait que les tuiles perdues. `askLostTiles.answer`, posé par un test, répond à la place de l'utilisateur. Les tuiles de l'atlas IGC (cache ArcGIS, partagées entre tuiles voisines) ne passent pas par cette question : s'il en manque, `exportTileWarning` le dit à la fin.

**Tuiles au large : abandonnées d'office.** Une tuile qui échoue et se trouve à plus de 5 km de toute terre (`OFFSHORE_SKIP_KM`) n'a droit qu'à une reprise, après une pause qui lui est propre (pas la pause commune, qui ralentirait tout l'export), puis sa case reste vide, sans question (`stats.offshore`). Seul l'échec est concerné : une tuile de mer qui arrive (image satellite) est gardée. `isOffshore(emprise)` lit les tuiles d'altitude Terrarium au zoom 10 (pixel de ~100 m en France ; SRTM à terre, bathymétrie ETOPO en mer), les mêmes que le relief de Créer MBTiles : la tuile, élargie de 5 km, est « au large » si tous ses points (un tous les ~200 m) sont à plus de 10 m sous le niveau de la mer — polders et hauts-fonds restent « près des côtes » et leurs tuiles en échec sont soumises à l'utilisateur. Altitudes indisponibles (hors ligne) ou tuile d'export immense (plus de 36 tuiles d'altitude) : rien n'est décidé d'office. Les tuiles d'altitude ne sont demandées qu'au premier échec, et gardées en cache. Vérifié sur données réelles : large de l'Atlantique et Méditerranée à 15 km au large ; rade de Brest, Manche à 3 et 8 km de Cherbourg, polders du Flevoland près des côtes. Les images téléchargées sont décodées depuis un Blob local : le canevas reste lisible. Test : `tools/test_tile_retry_browser.mjs`.

### 8.1 KML / KMZ

- KML : XML simple
- KMZ : zip d'un KML + dossier `images/` (icônes des étiquettes générées sur canvas, lettres en gros)
- Préserve les sources KML importées (re-embed via JSZip)

### 8.2 GeoJSON / GPX

- GeoJSON : `FeatureCollection` de `LineString` + `Point`
- GPX : `<rte>` + `<wpt>` (compatible randonnée, navigateurs GPS)

### 8.3 CSV (WKT)

Format compatible QGIS/Google Earth Pro : une colonne `WKT` + colonnes label/type/etc.

### 8.4 PNG haute résolution

- Récupère les tuiles dans le BBox cible (online ou MBTiles)
- **Netteté** : les tuiles sont collées à leur taille native (256 px) et à des positions entières, sans aucun rééchantillonnage — comme MOBAC. Sans déviation, les pixels livrés sont ceux des tuiles. En carroyage rapide, le pivot est décalé de moins d'un demi-pixel pour que la carte tombe sur un pixel entier ; en export de zone, l'image part du coin nord-ouest arrondi à un pixel monde entier (`zdPlanZone`). Grille, KML et géoréférencement partent de ce même pixel
- **Upscale** : un seul agrandissement, d'un facteur ENTIER — le premier qui atteint la cible (`exportUpscaleFactor` en carroyage rapide : 2160 px de haut ; `zdPlanZone` en export de zone : 3840 px sur le grand côté et 2160 px de haut, ×16 au plus). Chaque pixel de tuile devient un carré de k × k pixels identiques, recopié sans lissage : aucune valeur recalculée. Seule une déviation rééchantillonne, une fois, depuis la carte native
- **Taille annoncée** (export de zone, `updateZoneImageSize`) : taille de l'image, format de papier conseillé (plus grand format A imprimé à 300 ppp, puis à 150 ppp), avertissement au-delà de 50 Mpx ; téléchargement bloqué pour un JPEG de plus de 65 535 px de côté ou un GeoTIFF UTM à fabriquer par bandes
- **Par bandes** (export de zone, `zoneBands.js`) : au-delà de 16 384 px de côté ou 64 Mpx, l'image est rendue bloc par bloc et le fichier écrit au fil de l'eau — PNG et JPEG par `imageStream.js` (copie conforme de CadoTour), GeoTIFF et GeoTIFF JPEG par `createGeoTiffStream` (bandes de 32 ou 64 lignes, BigTIFF au-delà de 4 Go). Les surcouches (isobathes, grilles, KML, points, cartouche) sont dessinées une fois dans un contexte enregistreur, puis rejouées sur chaque bloc ; l'encre adaptative lit une vignette du fond de toute l'image. Le fond de chaque bloc est identique au pixel près à l'image d'un seul tenant ; seul le lissage d'un trait fin peut varier de quelques niveaux, sur une fraction infime des pixels
- Trace la grille par-dessus
- Ajoute légende (échelle, nord)
- Adapte la largeur de trait à la taille de l'image livrée (ci-dessous)

**Épaisseur des traits** (`gridLineWidthPx`, `utilities.js`) — les listes « Épaisseur du trait » (valeurs 1, 2, 3) désignent un niveau, pas un nombre de pixels :

| Niveau | Norme (ISO 128-2, groupe 0,5, feuille A3) | Part du grand côté | Image 4K (3 840 px) |
|---|---|---|---|
| Fine | 0,25 mm | 0,06 % | 2,25 px |
| Moyenne | 0,5 mm | 0,12 % | 4,5 px |
| Épaisse | 1 mm | 0,24 % | 9,25 px |

- `px = mm × grand côté de l'image livrée / 420` (A3), arrondi au quart de pixel
- Planchers : 1 px pour le trait fin (plus fin, un trait pâlit sans s'amincir), puis ×1,5 au moins d'un niveau au suivant — une petite image donne 1 / 1,5 / 2,25 px
- L'agrandissement final en 2160 px de haut (case « upscale ») est inclus via `exportScale` : l'épaisseur est calculée pour l'image livrée, puis divisée par ce facteur sur le canvas de dessin. Le carroyage rapide dessine directement à la taille livrée (`exportScale` = 1) ; en export de zone, cet agrandissement final ne sert plus qu'en dernier recours (échelle plafonnée à ×16)
- Réglage centralisé : `GRID_LINE_WIDTH_MM`, `GRID_LINE_SHEET_MM`, `GRID_LINE_MIN_PX`, `GRID_LINE_MIN_STEP`
- Non concernés : l'aperçu Leaflet (1 / 2 / 3 px écran), les MBTiles (épaisseurs fixes, tuiles vues à l'écran) et le KML (largeur en pixels écran)

### 8.5 MBTiles (drone DJI)

- SQLite 3 (sql.js) en mémoire
- Tuiles 256×256 transparentes (overlay), en PNG, sans choix (`CARROYAGE_TILE_FORMAT`,
  `utilities.js`) : du dessin, sans perte, et le plus léger ici — sur un carroyage UTM
  épars (traits fins semi-transparents), le WebP sans perte de Chromium pèse davantage
  (mesuré : 150 Ko au lieu de 102, `tools/test_mbtiles_webp_browser.mjs`)
- Convention TMS (Y inversé)
- Plage de zoom typique : 17-19
- Limite canvas : 8192 px (alerte au-delà)

### 8.6 Code de recréation

Un code court qui décrit la **zone d'intérêt** d'un export pour la refaire à l'identique. Il ne fige pas le carroyage : saisi en export de zone, il retrace l'emprise, puis l'on choisit CADO, UTM, MGRS, CFSI ou DFCI. Fond, couleur, épaisseur et format restent libres.

**Où il figure** : ligne `Code : …` du cartouche (`buildCartoucheLines`, option `code`) ; nom de fichier, en `_code=…` à la place de `_origine=lat,lon` (conservé si aucun code n'est possible, par exemple une échelle non entière) ; description du point d'origine A1 en KML/KMZ, GeoJSON (`properties.description`), GPX (`<desc>`) et CSV ; `<description>` du document KML de l'export de zone ; métadonnée `code_recreation` des MBTiles (`generateMbtilesProcess(..., extraMetadata)`). Les fichiers vectoriels n'ont pas de zoom : leur code n'en porte pas.

**Métadonnées des images** : le texte `CADO-code=<code>` est écrit près du début du fichier — chunk `tEXt` « Comment » après IHDR en PNG (suivi d'une espace depuis la v23.30 : sans elle, les octets du CRC qui suivent le texte pouvaient se lire comme la fin du code), segment COM après SOI en JPEG (`blobWithRecreationCode`), tag `ImageDescription` (270) en GeoTIFF, GeoTIFF JPEG et GeoTIFF UTM (option `description` de `geotiffExport.js`, lue par QGIS/`gdalinfo`). Le code survit ainsi à un renommage.

**Lecture depuis un fichier** (`readRecreationCodeFromFile`) : bouton « 📂 Fichier » ou glisser-déposer sur le champ du code, dans les deux modes. Ordre : métadonnées d'image (tranches de 4 Mo), puis description du point A1 des KML, KMZ (via JSZip), GeoJSON, GPX et CSV, puis nom du fichier (`…_code=XXXX.ext`). Chaque candidat est validé par `decodeRecreationCode` avant d'être appliqué ; invalide, il est retenté privé de 1 à 4 caractères finaux (`findRecreationCodeIn`, `RC_TRAILING_BYTES`), pour les PNG écrits avant la v23.30 dont le CRC se collait au code (une image sur quatre environ). Même règle dans CadoTour.

**Deux sortes** :
- *zone* : coin nord-ouest et étendue du rectangle, en µ° — la précision des champs `zone-nw-coords`/`zone-se-coords` (`toFixed(6)`), que le décodage retrouve donc à l'identique ;
- *CADO* : point de référence (milieu ou A1), échelle, bornes de la grille ; l'étendue s'en déduit.

**Bits** (version 3, poids fort en tête) :

| Champ | Bits | Contenu |
|---|---|---|
| version | 2 | 3 (restent lues : la version 1, de v23.28 et v23.29 ; la version 2, de v23.30) |
| sorte | 1 | 0 zone, 1 CADO |
| lat, lon | 28 + 29 | µ°, décalés de +90 / +180 |
| déviation | 12 | (degrés + 180) × 10 : dixième de degré, comme CadoTour (v1 : 9 bits, au degré) |
| zoom | 5 | 0 = non précisé |
| *zone* Δlat, Δlon | 22 + 23 | µ° |
| *CADO* échelle | 16 + 1 | mètres entiers (65 535 au plus), puis demi-mètre : 1 = +0,5 m (v2 : 16 bits sans demi-mètre ; v1 : 17 bits) |
| *CADO* grille | 3 (+16, +32 ou +48) | 0–4 Q12, Z18, Q9, Z14, Z26 ; 5 = de A1 à N×M (8+8) ; 6 = bornes libres signées (4×8) ; 7 = bornes libres (4×8) + écart du centre (2×8, demi-cases, signés) |
| *CADO* drapeaux | 4 | ascendant, milieu, axes inversés, double entrée |

Le sens des lettres est géométrique (il place les lignes au nord ou au sud de A1) ; inversion des axes et double entrée ne changent que les étiquettes, mais ne coûtent aucun caractère en base32. Le bit du demi-mètre (version 3) allonge d'un caractère le code base32 d'une grille prédéfinie (21 → 22) et le code base64 à bornes libres (23 → 24).

**Échelle** : de 0,5 à 65 535 m par case, au demi-mètre (`RC_MAX_SCALE`, `roundGridScale`, `seedManager.js`) : les 16 bits de mètres et le bit du demi-mètre du code. La saisie est arrondie au demi-mètre (12,3 → 12,5 ; 12,2 → 12), dans les deux modes et dans le nom de la grille. CadoTour applique les mêmes règles (`MAX_SCALE`, `roundScale`, `carroyage.js`) : aucune grille de l'un n'est sans code dans l'autre. Hors limites, `gridScaleProblem` donne le message, affiché dès la saisie sous `#scale` et `#zone-cado-scale` ; `getGridConfiguration` et `getZoneCadoConfigAndBounds` refusent l'échelle avec le même texte.

**Déviation** : au dixième de degré dans toute l'application (`roundDeviation`, `wrapDeviation` dans `utilities.js`) — curseurs au pas de 0,1, valeur saisissable (`#deviation-value`, `#zone-deviation-value`), boutons ↺/↻ au degré.

**Alphabets** : base32 de Crockford par défaut (sans I, L, O, U ; casse indifférente ; `O` lu 0, `I`/`L` lus 1 ; groupé par 4 avec des tirets), ou base64url, plus court, au choix dans la fenêtre « Réglages » (bouton « Gestion ⚙️ »). Le décodage essaie les deux et accepte un nom de fichier entier (ce qui suit `code=`, extension retirée). La saisie est d'abord épurée (`rcScrub`) : caractères pleine chasse et tirets typographiques (‐ ‑ – — −) ramenés en ASCII, espaces (insécables comprises) et caractères invisibles retirés, guillemets et ponctuation autour du code ôtés ; elle est ensuite convertie puis décodée, et le champ affiche le code propre (`cleanRecreationCode` : base32 en majuscules groupées par 4, base64 tel quel). Un code base32 se tape en majuscules, en minuscules ou les deux, avec ou sans ses tirets (ceux d'un code base64 en font partie). La lecture se choisit d'après les suites de lettres d'une même casse (`i`, `l`, `o`, que base32 relit, ne comptent pas) : une seule, base32 puis base64 — un code qui a la forme d'un code base32 mais pas son contrôle n'est pas relu en base64 ; deux à quatre (première lettre mise en majuscule par le clavier d'un téléphone, verrouillage majuscule en cours de saisie), base64 puis base32 ; au-delà, base64 seulement. Relu d'abord en base64, un code base32 juste tapé en minuscules sans ses tirets donnait une autre grille environ une fois sur 1 000 (avant la v23.62).

| Code | base32 | base64 |
|---|---|---|
| CADO, grille prédéfinie | 22 | 18 |
| CADO de A1 à N×M (export de zone) | 25 | 21 |
| CADO à bornes libres | 28 | 24 |
| CADO complétée d'un seul côté (centre écarté) | 31 | 26 |
| Zone | 26 | 22 |

**Contrôle** : dernier caractère = Σ αⁱ·vᵢ dans GF(32) (GF(64) en base64), α générateur. Toute substitution d'un caractère et toute inversion de deux voisins sont détectées tant que le code compte moins de 31 caractères (63).

**Restauration**
- *Carroyage rapide* : un code CADO règle point, échelle, grille (prédéfinie ou bornes libres), point de référence, sens, axes, double entrée, déviation et zoom forcé. Le mode de référence d'origine est conservé : `calculateAndRotatePoint` convertit les distances est-ouest au cosinus de la latitude du point de référence, et passer d'un milieu à A1 étirerait les colonnes (une cinquantaine de mètres au bord d'une grille de 26 km). Une grille « Origine (A1) » s'agrandit en gardant ses cases (bornes négatives) ; une grille « milieu » s'agrandit autour de son centre. Un code de zone donne une grille CADO « milieu » d'environ 26 colonnes qui couvre la zone.
- *Grille complétée* (valeur 7) : une grille « milieu » agrandie ou réduite d'un seul côté dans CadoTour garde son A1 et son centre de rotation ; seule l'étendue des cases change. Le centre n'est alors plus le milieu des bornes : son écart, en demi-cases, est dans `config.centerShift` { cols, rows }, et `gridCenterOffsetCells` (`utilities.js`) donne la position du centre depuis A1 pour `calculateGridData`, la boîte de téléchargement, l'A1 des étiquettes et `getA1CornerCoordsForPrint` (`imagetoprint.js`) — une seule définition. Appliqué en carroyage rapide, l'écart est retenu (`window.cadoCenterShiftFromCode`) tant que point, échelle, bornes, référence et sens restent ceux du code (`centerShiftKey`) ; en export de zone, il suit `window.zoneCadoFromCode`.
- *Export de zone* : le rectangle est retracé, la carte placée au zoom du code. Un code CADO retrace le cadre non tourné de sa grille et la mémorise dans `window.zoneCadoFromCode` : `getZoneCadoConfigAndBounds` la reprend telle quelle (`zoneCadoConfigFromCode`) tant que rectangle, échelle et sens des lettres restent ceux du code, plutôt que de la recalculer depuis le rectangle, ce qui perdrait les bornes et le point de référence.
- *Déviation* : dans les deux modes, le fond pivote autour du point de référence du carroyage (en export de zone, `zdPlanZone(..., rotationPivot)`), comme dans les KML. Un code tourné donne donc la même grille sur le terrain d'un mode à l'autre.
- *Aperçu tourné de l'export de zone* : la carte fait pivoter son fond, en CSS, autour de son **centre** (`applyZoneTileRotation`, index.html), tandis que rectangle, points et clics restent dans le repère non tourné de Leaflet. Le terrain vu dans le rectangle n'est donc pas celui que ses coordonnées désignent dès qu'il n'est pas au centre de la carte. `zoneRectangle()` (zoneDownloader.js) rend la zone réellement recouverte — même taille, centrée sur le terrain vu au milieu du rectangle —, et l'export la fait pivoter autour de ce milieu : l'image montre ce que montrait l'aperçu. Clics (zone autour d'un point, points d'intérêt) et marqueurs passent de l'écran au terrain par `zoneScreenToGround` / `zoneGroundToScreen` ; tracés KML et points d'intérêt sont dessinés dans le repère tourné du fond. Test : `tools/test_zone_rotation_browser.mjs`.

**Tests** : `node tools/test_code_recreation.mjs` (aller-retour, longueurs, détection des fautes et inversions, lecture d'un nom de fichier).

---

## 9. Street View & DualMaps

Ajouté récemment dans `index.html`. Clic droit sur la carte → menu contextuel :
- **Voir le Street View ici** : modal 360° via Google Maps JS API (si `GOOGLE_MAPS_API_KEY` présente) ou fallback iframe `output=svembed`
- **Voir sur DualMaps** : iframe vers `data.mapchannels.com/dualmaps9/` (v9 depuis v23.5 — mêmes paramètres d'URL que v8, vérifié compatible)
- **Voir sur Look Around (Apple)** : nouvel onglet vers `lookmap.skzk.dev` (site tiers non officiel, pas d'embed iframe fiable)

### 9.1 Architecture

- **Backdrop** + **modal** en z-index 10001/10002 (inline `style="z-index:..."`, **pas** Tailwind `z-[...]` qui ne fonctionne pas en précompilé)
- **Boutons overlay** (✕ et 📷) : centrés en haut, déplacés dynamiquement dans `document.fullscreenElement` lors du `fullscreenchange` natif de Google
- **Mode JS API** : `StreetViewService.getPanorama()` + `StreetViewPanorama` + minimap Google liée (`map.setStreetView(panorama)` → flèche bleue tournant en live)
- **Mode iframe** : pas de minimap, capture impossible

### 9.2 Capture d'écran

`getDisplayMedia` + crop via `getBoundingClientRect()` sur canvas. Boutons overlay masqués pendant la capture (2 rAF avant snapshot).

### 9.3 Iframe DualMaps en mode sombre

Astuce : `color-scheme: light; background: white` sur l'iframe → force un fond blanc, contourne le rendu noir-sur-noir des liens.

---

## 10. Service Worker / PWA

### 10.1 Stratégie de cache

`sw.js` :
- **CACHE_NAME** : `cado-cache-v36` — **à incrémenter manuellement** à chaque release qui change la liste d'assets ou un fichier critique
- `ASSETS_TO_CACHE` : liste exhaustive des fichiers à pré-cacher à l'install
- Stratégie par défaut : **cache-first, falling back to network**

### 10.2 Exceptions de cache

Le SW **ignore** (laisse le réseau gérer) les requêtes vers :
- `google.com`, `geopf.fr`, `openstreetmap`, `virtualearth` (tuiles cartographiques — sinon explosion du cache)
- `data:`, `blob:`

### 10.3 Proxy CORS Yandex

Cas spécial : les tuiles Yandex sont relayées par le SW pour ajouter `Access-Control-Allow-Origin: *`. Sans ça, `canvas.drawImage()` les marque comme **tainted** et bloque les exports PNG/MBTiles.

```js
if (url.includes('maps.yandex.net')) {
  // fetch + ré-emballage avec headers CORS permissifs
}
```

### 10.4 Cycle de vie

- `install` : `skipWaiting()` + `cache.addAll(ASSETS_TO_CACHE)` (n'échoue pas si un fichier non critique manque)
- `activate` : supprime les anciens caches, `clients.claim()` → contrôle immédiat des onglets ouverts

### 10.5 Procédure de release

À chaque release modifiant le code :
1. Bumper `APP_VERSION` dans `version.js`
2. Bumper `CACHE_NAME` dans `sw.js` (`cado-cache-vXX` → `vXX+1`)
3. Ajouter d'éventuels nouveaux fichiers à `ASSETS_TO_CACHE`
4. Commit + push → CI déclenche le build Docker

> **Oublier le bump de cache** = utilisateurs bloqués sur l'ancienne version (PWA installée).

---

## 11. Configuration & secrets

### 11.1 `config.private.js` (gitignored)

Fichier **non commité** (cf. `.gitignore`). Template type :

```js
var IGN_PRIVATE_API_KEY = 'xxx';
var MAPY_API_KEY = 'xxx';
var GOOGLE_MAPS_API_KEY = 'xxx';

// Fond i-Boating : adresse du WMTS i-Boating lancé en local sur le poste.
// Couche masquée si absente. Usage privé interne — cf. §7.5.
var IBOATING_WMTS_URL = 'http://127.0.0.1:8080/wmts/.../{z}/{x}/{y}.png';
var IBOATING_WMTS_MAXZOOM = 17;

// Cartes marines SHOM : clé d'abonnement ou de convention, et identifiants de
// couches relevés avec tools/ogc_layers.py — cf. §7.6.
var SHOM_API_KEY = 'xxx';
var SHOM_RASTER_LAYER = 'RASTER_MARINE_3857_WMTS';
var SHOM_INSPIRE_LAYER = 'TCHR_3857_WMTS';

// Worker des flux Airbus OneAtlas (§7.11) : celui de CadoTour par défaut.
var AIRBUS_PROXY_URL = 'https://cadotour-airbus.bureau-cado.workers.dev';

// Surcharges facultatives pour EMODnet (§7.7) : valeurs par defaut sinon.
var EMODNET_WMS = 'https://ows.emodnet-bathymetry.eu/wms';
var EMODNET_CONTOURS_LAYER = 'emodnet:contours';
```

### 11.2 Chargement gracieux

```html
<script src="config.private.js" onerror="console.warn('config.private.js absent')"></script>
```

Si le fichier est absent (ex: clone fraîche), l'app fonctionne en mode dégradé : les couches privées sont masquées, Street View bascule en iframe.

### 11.3 Important — historique purgé

Le fichier `config.private.example.js` a été **purgé de l'historique git** (filter-branch sur 733 commits, force-push sur GitHub et GitLab) car il contenait des clés réelles à un moment donné. Les clés concernées **ont été ou doivent être régénérées** :
- IGN privée : `SOqNaab...`
- Mapy : `68gdLOcv...`

> **Ne jamais commiter de clés**, même dans un fichier `.example`. Utiliser uniquement `config.private.js` (gitignored) en local.

---

## 12. Build & déploiement

### 12.1 Image Docker

```dockerfile
FROM nginx:alpine-slim
COPY . /usr/share/nginx/html
```

Image ultra-simple : nginx sert les fichiers statiques tels quels.

### 12.2 docker-compose.yml

```yaml
services:
  carroyage:
    image: registry.example.com/org/carroyage-jmt:<COMMIT_SHA>
    restart: always

  proxy:
    image: registry.example.com/infra/nginx-proxy:20260718.3
    restart: always
    ports: [443:443]
    environment:
      NGINX_SERVER_NAME: app.example.com
      NGINX_PROXY: http://carroyage:80
```

> Le tag d'image est mis à jour automatiquement par la CI à chaque build sur `main` (commit `[skip ci] Deploy image XXX`).

### 12.3 Lancer en local (développement)

Pas de build : ouvrir `index.html` derrière un serveur statique (le Service Worker exige HTTP, pas `file://`) :

```bash
# Option 1 : Python
python -m http.server 8080

# Option 2 : npx
npx serve .

# Option 3 : Docker local
docker build -t carroyage-local . && docker run -p 8080:80 carroyage-local
```

Puis ouvrir http://localhost:8080.

> En dev local, mettre les clés dans `config.private.js` à la racine (déjà gitignored).

---

## 13. CI/CD GitLab

### 13.1 Pipeline (`.gitlab-ci.yml`)

Deux stages, déclenchés **uniquement sur `main`** :

#### Stage `build` : `docker-build`
1. Build de l'image avec tag `<commit-short-sha>`
2. Push de l'image vers le registry GitLab (`registry.gitlab.com/...`)
3. Push aussi le tag `:latest`

#### Stage `deploy` : `docker-deploy`
1. Image alpine, installe `git`
2. Checkout du commit, hard-reset
3. **`sed`** : remplace dans `docker-compose.yml` l'ancien tag d'image par le nouveau `${CI_COMMIT_SHORT_SHA}`
4. Commit `[skip ci] Deploy image XXX` et push sur la branche d'origine

### 13.2 Conséquence pour les développeurs

Chaque push sur `main` génère **deux commits** dans l'historique GitLab :
- celui du dev
- celui de la CI (`[skip ci] Deploy image ...`)

Pour aligner GitHub et GitLab après une modif locale :
1. Push sur GitHub
2. Pull la branche depuis GitLab pour récupérer le commit `[skip ci]` de la CI
3. Re-push sur GitHub si besoin

Ou plus simple : **commits de dev sur GitHub, déploiement via push miroir sur GitLab**.

### 13.3 Branches

Depuis le nettoyage du 2026-05-05, **seule `main` existe sur GitLab**. Les anciennes branches obsolètes (`dev`, `test-GPT`, `merge-github-into-gitlab`, `CarroyageCADO_PWA`, `CarroyageCADO_PWA_Dev`) ont été supprimées.

`main` est protégée sur GitLab. Pour un force-push exceptionnel, il faut **déprotéger temporairement** la branche dans Settings → Repository → Protected Branches.

---

## 14. Conventions de code et patterns

### 14.1 Style JS

- ES2017+ vanilla, pas de transpilation
- IIFE pour les namespaces (`CFSI_UTILS`, `WGS84_to_UTM`)
- Globales `window.xxx` assumées (pas de modules ES)
- Commentaires en français

### 14.2 CSS

- **Tailwind précompilé** : les valeurs arbitraires `z-[10002]`, `bg-[#abc]` **ne fonctionnent pas** car le CSS est généré en build statique. Utiliser `style="z-index:10002"` inline
- `style.css` pour les overrides custom

### 14.3 Patterns récurrents

- **Debounce 400 ms** sur les changements de paramètres pour le preview Leaflet
- **Cache de calcul** : `gridData` mémoïsé tant que la config ne change pas
- **Canvas full-world** puis crop pour le rendu MBTiles (au lieu de calcul tuile par tuile)
- **`requiresKey`** : pattern de feature-flag pour les couches privées
- **TMS Y inversé** : convention systématique pour MBTiles

### 14.4 Convention de commit

Pas de Conventional Commits stricts, mais préfixes courants :
- `[skip ci] Deploy image XXX` — automatique CI
- `Update <fichier>` — modifs simples
- Messages descriptifs en français pour les features

---

## 15. Maintenance & évolutions

### 15.1 Tâches récurrentes

| Tâche | Fréquence | Procédure |
|---|---|---|
| Bump version + cache SW | À chaque release | §10.5 |
| Mise à jour libs tierces | Trimestriel | Remplacer les `.min.js` vendorés et tester |
| Régénération `icons-catalog.js` | Sur ajout d'icônes | `python build_library.py` |
| Audit des clés API | Semestriel | Vérifier quotas, régénérer si fuite |

### 15.2 Pour ajouter un mode

1. Créer un conteneur `<div id="newmode-mode-container">` caché dans `index.html`
2. Ajouter le bouton de mode avec `data-mode="newmode"`
3. Créer le module JS dédié (suivre l'archi `mbtilesCreator.js`)
4. Ajouter le script à `ASSETS_TO_CACHE` dans `sw.js` + bumper le cache

### 15.3 Pour ajouter un format d'export

1. Créer un fichier `carroyageToXxx.js` exposant `generateGridXxx(...)`
2. L'inscrire dans le dispatcher de `carroyageCado.js` (Mode 1) et/ou `zoneDownloader.js` (Mode 2)
3. Ajouter une option dans les radio buttons de l'UI (`zone-file-format` ou équivalent)
4. Cacher (`sw.js`) + bumper

### 15.4 Pour ajouter un système de carroyage

1. Créer `carroyageXxx.js` exposant les fonctions de calcul + rendu canvas
2. Ajouter les options UI (checkbox dans Mode 2)
3. Étendre les modules d'export (CSV, MBTiles, KML) pour le supporter

### 15.5 Évolutions souhaitables

- **Découper `index.html`** : actuellement monolithique. Une approche template (HTML imports natifs ou simple concat de fragments) faciliterait la maintenance
- **Tests** : l'outil bathymétrique (`tools/test_bathy_mbtiles.py`) et le module des lignes de profondeur (`node tools/test_isobathes.mjs`) en ont ; le reste de l'application n'a pas de test automatisé. Un harnais Playwright sur les exports core (KML, MBTiles) renforcerait la régression
- **Migration Tailwind JIT** : permettrait les classes arbitraires (`z-[xxxx]`)
- **Modules ES natifs** : remplacer les globales `window.xxx` par `import/export` quand on quittera la compatibilité totale (PWA installée)

---

## 16. Troubleshooting

### 16.1 Le Service Worker ne met pas à jour

**Symptôme** : modifs invisibles après push, même après refresh.
**Cause** : `CACHE_NAME` non bumpé.
**Solution** : incrémenter `cado-cache-vXX` dans `sw.js`, redéployer. Côté utilisateur : DevTools → Application → Service Workers → Unregister + hard refresh.

### 16.2 Tuiles Yandex en noir

**Cause** : SW pas activé (HTTP local sans hot-reload du SW), donc pas de proxy CORS.
**Solution** : recharger après activation du SW, ou désactiver Yandex en dev local.

### 16.3 Couche privée invisible

**Cause** : `config.private.js` absent ou clé vide.
**Solution** : créer le fichier à la racine ou utiliser une autre couche.

### 16.4 Export MBTiles tronqué / message "canvas trop grand"

**Cause** : zone × zoom dépasse 8192 px de canvas.
**Solution** : réduire la zone, baisser le zoom max, ou (à terme) implémenter un rendu par sous-régions.

### 16.5 Force-push GitLab refusé

**Cause** : branche `main` protégée.
**Solution** : déprotéger temporairement (Settings → Repository → Protected Branches), force-push, reprotéger.

### 16.6 Conflit après push CI

**Cause** : la CI a pushé un `[skip ci] Deploy image XXX` entre votre dernier pull et votre push.
**Solution** : `git pull --rebase gitlab main` avant le push.

### 16.7 Aperçu Leaflet figé

**Cause** : exception silencieuse dans `calculateGridData()` (souvent une rotation extrême ou des coords invalides).
**Solution** : ouvrir DevTools, regarder la console. La fonction est wrappée mais des erreurs peuvent passer.

### 16.8 KMZ exporté sans icônes

**Cause** : étiquettes générées en canvas mais ressources non embarquées (`cadoKmlResources.images` vide).
**Solution** : vérifier que `generateKMZ()` appelle bien `JSZip.file('images/...')` pour chaque étiquette.

### 16.9 `Tailwind z-[10002]` n'a pas d'effet

**Cause** : Tailwind est précompilé statique, pas JIT.
**Solution** : utiliser `style="z-index:10002"` inline.

---

## Annexe A — Glossaire

| Terme | Définition |
|---|---|
| **Carroyage** | Quadrillage de référence superposé à une carte |
| **CADO** | Système de carroyage maison (cellules à origine A1) |
| **CFSI** | Carroyage Français de Sécurité Incendie |
| **DFCI** | Défense de la Forêt Contre l'Incendie — carroyage de la sécurité civile |
| **UTM** | Universal Transverse Mercator (projection cartographique) |
| **MGRS** | Military Grid Reference System (désignation alphanumérique de la grille UTM) |
| **MBTiles** | Format SQLite pour bases de tuiles cartographiques (spec MapBox) |
| **OPFS** | Origin Private File System (stockage navigateur, hors quota localStorage) |
| **TMS** | Tile Map Service (convention de tuilage avec Y inversé) |
| **Plus Code** | Open Location Code, encodage compact de coordonnées |
| **POI** | Point Of Interest (marqueur utilisateur sur carte) |
| **PWA** | Progressive Web App |
| **WKT** | Well-Known Text (format texte de géométries) |

## Annexe B — Liens utiles

- IGN Géoplateforme : https://geoservices.ign.fr/services-web-experts
- Spec MBTiles : https://github.com/mapbox/mbtiles-spec
- Service Worker MDN : https://developer.mozilla.org/fr/docs/Web/API/Service_Worker_API
- Open Location Code : https://github.com/google/open-location-code
- sql.js : https://github.com/sql-js/sql.js
- Leaflet : https://leafletjs.com/

---

*Documentation générée en collaboration avec Claude (Anthropic). Mise à jour : 2026-05-05.*
