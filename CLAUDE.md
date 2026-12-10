# Notes de travail — Carroyage-JMT

## Code de recréation partagé avec CadoTour

**Le code de recréation est UN format commun à Carroyage-JMT et à CadoTour**
(github.com/BaDjams/CadoTour). Le même code, écrit par l'un, doit donner
exactement la même grille dans l'autre. Les fichiers concernés : `seedManager.js`
(codec, lecture des fichiers, `RC_MAX_SCALE`) et `roundDeviation` / `wrapDeviation`
de `utilities.js` ici ; `gridRecreation.js` et `roundDeviation` / `MAX_SCALE` de
`carroyage.js` dans CadoTour.

État commun (format v3, depuis Carroyage-JMT v23.32 et CadoTour 1.53.161) :
- déviation au dixième de degré, `(déviation + 180) × 10` sur 12 bits ; échelle
  en mètres sur 16 bits puis un bit de demi-mètre ; les versions 1 (déviation au
  degré, échelle sur 17 bits) et 2 (sans le bit du demi-mètre) restent lues ;
  le champ de version (2 bits) n'a plus de valeur libre : une version 4 devra
  d'abord réserver de la place ;
- arrondi de la déviation : `Math.round(x × 10) / 10` D'ABORD, repli dans
  [-180, 180] seulement pour un angle qui en sort ;
- échelle de **0,5 à 65 535 m** par case, arrondie au demi-mètre
  `Math.round(x × 2) / 2` (`roundGridScale` ici, `roundScale` dans CadoTour), dans
  les deux applications, avec un message qui l'explique dès la saisie ;
- grille « centre » complétée d'un seul côté (lignes ajoutées ou retirées dans
  CadoTour) : A1 et le centre de rotation sont FIGÉS, seule l'étendue des cases
  change ; l'écart du centre au milieu des bornes est retenu dans `centerShift`
  { cols, rows } (demi-cases), A1 = centre − `gridCenterOffsetCells` ici,
  `centerOffsetCells` dans CadoTour ; valeur 7 du champ grille du code (bornes
  libres + écart sur 2 × 8 bits), 31 caractères base32 au plus ;
- décodage (depuis Carroyage-JMT v23.62 et CadoTour 1.53.878) : la saisie est
  d'abord épurée (`rcScrub` : NFKC, tirets typographiques ramenés à « - »,
  espaces et caractères invisibles retirés, guillemets et ponctuation autour
  ôtés), puis convertie et décodée ; `cleanRecreationCode` rend le code propre
  (base32 en majuscules groupées par 4, base64 tel quel), que le champ affiche.
  Base32 en majuscules, minuscules ou les deux, tirets facultatifs. La lecture suit le
  nombre de suites de lettres d'une même casse (hors i, l, o) : 1 → base32 puis
  base64, mais une faute de contrôle en base32 (`RC_ERR_TYPO`) n'est jamais relue
  en base64 ; 2 à 4 (majuscule mise d'office par un téléphone, verrouillage
  majuscule) → base64 puis base32 ; au-delà → base64 seulement, une faute dans un
  code base64 n'est jamais relue en base32 ;
- PNG : une espace suit le code dans le chunk `tEXt` ; à la lecture, un code
  invalide est retenté privé de 1 à 4 caractères finaux (octets du CRC).

**Toute évolution de l'un de ces points se fait dans les DEUX dépôts, dans la
même passe**, avec une PR de chaque côté citant l'autre. CadoTour tire ses
fixtures (`test/fixtures/recreation/`) de ce dépôt, en exécutant sous Node
`seedManager.js`, `utilities.js` et `carroyageCado.js` : c'est ici que le format
fait référence. Avant de pousser, un contrôle croisé charge les fichiers
définitifs des deux dépôts côte à côte : codes aléatoires écrits et relus dans les
deux sens, arrondis au millième, PNG écrits par l'un et lus par l'autre. Aucun
écart n'est acceptable.

Tests : `node tools/test_code_recreation.mjs` (et `node tools/test_isobathes.mjs`).
Les fichiers du dépôt sont en fins de ligne CRLF.

## Encodeurs d'image par bandes partagés avec CadoTour

`imageStream.js` (PNG et JPEG écrits au fil de l'eau, pour l'export de zone par
bandes) est une COPIE CONFORME de `imageStream.js` de CadoTour : même corps, octet
pour octet, seul l'emballage diffère (script classique ici, module ES là-bas). Il
se régénère depuis la version de CadoTour, jamais à la main ; toute évolution se
fait dans les deux dépôts, dans la même passe. `node tools/test_image_stream.mjs`
compare les deux corps quand CadoTour est voisin (../VirtualTour). Même règle de
découpage (`zoneExportBands` ↔ `exportBands`) et même format d'impression
conseillé (`printSuggestion`) des deux côtés.

Tests de l'export par bandes : `node tools/test_image_stream.mjs`,
`node tools/test_geotiff_stream.mjs` (relecture par libtiff si Python et Pillow
sont installés), `node tools/test_zone_bands.mjs`.

## Fonds de carte et surcouches comme CadoTour

`fonds.js` reprend `fondsModel.js` (modèle) et `baseSelect.js` (menu) de CadoTour :
un fond est UNE image (`MAP_LAYERS`, famille `kind` 'sat' ou 'carto'), routes et
noms sont des surcouches cumulables (`MAP_OVERLAYS`, `group` exclusif), les
anciens fonds composites se relisent par `FONDS_LEGACY_BASES`. Règle des routes
(CadoTour 1.53.404 et 1.53.438) : une seule surcouche `roads`, celle du fond
satellite d'office, choix manuel valable pour ce fond seulement, aucune sur une
carte ; premier lancement Google Satellite + Routes Google + POI. Un seul choix pour
toutes les cartes ; les exports lisent `fondsConfig()`. Une règle qui change d'un
côté (groupes, ordre, ancien identifiant) change de l'autre, et les deux
catalogues `map-layers.js` restent en phase. Tests : `node tools/test_fonds.mjs`,
`node tools/test_fonds_browser.mjs`.

## Flux WMTS comme CadoTour

`wmtsCapabilities.js` (lecture d'un GetCapabilities WMTS) est une COPIE CONFORME
de `wmtsCapabilities.js` de CadoTour : même corps, à l'indentation près (script
classique ici, module ES là-bas). Toute évolution se fait dans les deux dépôts,
dans la même passe ; `node tools/test_wmts.mjs` compare les deux corps quand
CadoTour est voisin. `wmtsFlux.js` reprend `wmtsFlows.js` et `wmtsFlowAdd.js` de
CadoTour (même forme de flux retenu, même passage des flux Airbus OneAtlas par le
worker `airbus` de CadoTour), mais un flux est ici un FOND (famille « Flux WMTS »
de `fonds.js`) : routes au choix par-dessus, carroyage et Créer MBTiles dessus.
Tests : `node tools/test_wmts.mjs`, `node tools/test_wmts_browser.mjs`.

## Adresses et réseau routier hors ligne comme CadoTour

`offlineIndex.js` (tables d'adresses, de lieux et de réseau routier rangées dans le
`.mbtiles` par Créer MBTiles, « Adresses et guidage hors ligne ») est une COPIE
CONFORME de `offlineIndex.js` de CadoTour : même corps, à l'indentation près (script
classique ici, module ES là-bas). Il se régénère depuis CadoTour
(`node tools/test_offline_index.mjs --regenerer`), jamais à la main ; toute évolution
du format (tables, colonnes, métadonnées `addr_index` / `road_graph`, normalisation,
règles d'accès) se fait dans les deux dépôts, dans la même passe, avec une PR de
chaque côté citant l'autre. CadoTour lit ces tables (`offlineAddresses.js`,
`offlineRoutes.js`). `offlineData.js` réunit les données (BAN par département,
Overpass). Tests : `node tools/test_offline_index.mjs`,
`node tools/test_offline_index_browser.mjs <module-playwright>` (relit le fichier avec
le code de CadoTour s'il est voisin).
