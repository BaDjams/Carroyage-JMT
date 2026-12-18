// version.js

// Source unique de vérité pour la version de l'application.
const APP_VERSION = '23.64';

// Une ligne courte par changement, telle que l'utilisateur la voit : ce qui change,
// sans le pourquoi ni le comment. Guillemets doubles : les apostrophes françaises
// s'écrivent telles quelles.
const CHANGELOG = [
  {
    version: "23.64",
    date: "2026-12-18",
    changes: [
      "Plus aucun choix de format des tuiles (Créer MBTiles, plans, calque de carroyage) : le meilleur selon la source. Une photo reçue en JPEG reste en JPEG, une carte reçue en PNG passe en WebP sans perte ; un fond composé passe en WebP, avec perte s'il contient une photo",
      "Plans en MBTiles : un scan en JPEG donne des tuiles compressées avec perte, un PDF vectoriel ou un PNG des tuiles sans perte, aux traits nets",
      "Calque de carroyage en .mbtiles : toujours en PNG, le plus léger pour ce dessin ; l'option « drones DJI » est retirée",
    ],
  },
  {
    version: "23.63",
    date: "2026-12-17",
    changes: [
      "Créer MBTiles en WebP : une photo aérienne reçue en JPEG (Google Satellite, Ortho IGN…) était recompressée en WebP, ce qui rendait le fichier plus lourd (499 Mo au lieu de 339 pour une même zone) et l'image plus dégradée. Elle reste désormais en JPEG, telle que le serveur l'envoie ; les cartes passent toujours en WebP sans perte",
    ],
  },
  {
    version: "23.62",
    date: "2026-12-10",
    changes: [
      "Code de recréation : il se tape en majuscules, en minuscules ou les deux, avec ou sans ses tirets ou espaces. La saisie est nettoyée avant d'être lue, et le champ montre ensuite le code propre, en majuscules. Un code dont le clavier du téléphone avait mis la première lettre en majuscule était refusé, et un code tapé en minuscules sans ses tirets donnait parfois une autre grille",
    ],
  },
  {
    version: "23.61",
    date: "2026-12-08",
    changes: [
      "Carroyage rapide, Générer l'image : la transparence, la taille du texte et la taille des icônes des options avancées sont prises en compte dans l'image comme dans l'aperçu. Les étiquettes à deux lettres (AA, AB… au-delà de Z) ne se chevauchent plus : le texte est réduit pour tenir dans sa colonne",
    ],
  },
  {
    version: "23.60",
    date: "2026-12-07",
    changes: [
      "Créer MBTiles, adresses hors ligne : les adresses pouvaient échouer (« OpenStreetMap (Overpass) injoignable ») alors que le réseau routier passait, les requêtes partant ensemble au-delà de ce que le serveur accepte. Elles partent désormais l'une après l'autre et sont reprises quand le serveur est saturé ; un échec des lieux nommés n'emporte plus les adresses, et une Base Adresse Nationale indisponible renvoie à « Fichier BAN déjà téléchargé »",
    ],
  },
  {
    version: "23.59",
    date: "2026-12-07",
    changes: [
      "Créer MBTiles : nouvelles options « Adresses et guidage hors ligne ». Le fichier peut emporter les adresses de la zone (Base Adresse Nationale, téléchargée par département, ou un export BAN choisi sur le poste ; OpenStreetMap hors de France), les lieux nommés (villes, mairies, gares…) et le réseau routier (sens uniques, voiture, à pied, à vélo ; zones jusqu'à 2 500 km²). CadoTour y cherche alors une adresse et y trace un itinéraire sans connexion",
    ],
  },
  {
    version: "23.58",
    date: "2026-12-03",
    changes: [
      "Fonds de carte : « ＋ Flux WMTS… » ajoute un flux WMTS (adresse de son GetCapabilities, ou gabarit de tuiles) comme fond, famille « Flux WMTS » ; carroyage, export de zone et Créer MBTiles s'en servent comme des autres fonds, et les surcouches de routes se cochent par-dessus au choix. ⌖ recentre la carte sur la zone du flux, ✕ le retire. Les flux Airbus OneAtlas passent par le worker Airbus de CadoTour, avec votre clé d'API",
    ],
  },
  {
    version: "23.57",
    date: "2026-11-27",
    changes: [
      "Carroyage et export de zone : une surcouche de routes cochée figure toujours sur l'image, même quand l'image est prise à un zoom plus fin que son dernier niveau (agrandie), et elle ne fait plus baisser le zoom de l'image",
    ],
  },
  {
    version: "23.56",
    date: "2026-11-24",
    changes: [
      "Export de zone : nouveaux carroyages nautiques 1' et 3' (mailles de 1 ou 3 minutes de degré, identifiants officiels CNIG-GIMeL) en image, KML/KMZ, GeoJSON et MBTiles",
    ],
  },
  {
    version: "23.55",
    date: "2026-11-04",
    changes: [
      "Nouveau fond « Cartes marines C-MAP » pour le carroyage rapide, l'export de zone et Créer MBTiles : Google Maps sous le zoom 7, puis les cartes marines C-MAP jusqu'au zoom 20, comme le script MOBAC",
    ],
  },
  {
    version: "23.54",
    date: "2026-11-04",
    changes: [
      "Surcouche de routes comme dans CadoTour, sur les trois cartes (carroyage rapide, export de zone, Créer MBTiles) : une seule surcouche de routes à la fois ; un fond satellite affiche d'office la sienne (Ortho IGN → routes IGN, Google Satellite → routes Google + POI, Yandex → routes Yandex ; Bing Maps Hybride, routes déjà dans l'image, aucune) ; une carte, qui a déjà ses routes, aucune. Une surcouche de routes changée à la main vaut pour le fond affiché et est retenue, mais choisir un autre fond reprend la surcouche de ce fond. Les amers, profondeurs et autres surcouches ne changent pas",
      "Premier lancement : Google Satellite avec les routes Google + POI, comme CadoTour (au lieu d'Ortho IGN sous les routes Google)",
    ],
  },
  {
    version: "23.53",
    date: "2026-10-26",
    changes: [
      "Tuiles introuvables malgré les nouvelles tentatives : l'export s'arrête et vous demande de réessayer, de continuer sans elles (en pleine mer par exemple, où certaines tuiles n'existent pas) ou d'annuler — en carroyage rapide, en export de zone et dans Créer MBTiles",
      "Tuiles en pleine mer, à plus de 5 km des côtes : si le serveur ne les sert pas, elles sont laissées vides d'office, sans question ni attente — celles qui arrivent (images satellite de la mer) restent dans l'image",
    ],
  },
  {
    version: "23.52",
    date: "2026-10-25",
    changes: [
      "Correction : une tuile refusée ou trop lente (fond IGN surtout) laissait un carré blanc dans l'image exportée, en export de zone comme en carroyage rapide. Elle est maintenant retentée plusieurs fois, en ralentissant le rythme des demandes ; si elle manque encore, un message le dit. Même chose pour Créer MBTiles",
    ],
  },
  {
    version: "23.51",
    date: "2026-10-24",
    changes: [
      "Fonds de carte comme dans CadoTour : un menu en haut à droite de chaque carte propose le fond (Satellite ou Cartes) et des surcouches à cocher — routes IGN, Google ou Yandex, amers OpenSeaMap, lignes de profondeur EMODnet, atlas des carrières de Paris — sur n'importe quel fond. Le choix vaut pour toutes les cartes et est retenu ; les images et les MBTiles exportés empilent le fond et les surcouches cochées",
      "Correction : en export de zone avec rotation, l'image ne montrait pas la zone vue à l'écran dès que le rectangle n'était pas au centre de la carte ; les points d'intérêt et les tracés KML ne tournaient pas avec le fond",
    ],
  },
  {
    version: "23.50",
    date: "2026-10-24",
    changes: [
      "Nouveau fond de carte « Google Maps » : le plan routier Google classique, à côté des fonds Google hybrides",
    ],
  },
  {
    version: "23.49",
    date: "2026-10-21",
    changes: [
      "Générer depuis un fichier : les repères se placent aussi hors ligne, sur un fond .mbtiles de la zone (préparé auparavant en ligne avec « Créer un MBTiles ») chargé depuis la carte de la fenêtre",
    ],
  },
  {
    version: "23.48",
    date: "2026-10-20",
    changes: [
      "Générer depuis un fichier : un plan en plusieurs feuilles (PDF ou images) s'assemble en un seul MBTiles ou GeoTIFF — chaque feuille recalée et découpée, toutes affichées ensemble sur la carte, ordre et affichage réglables",
      "Repère commun à deux feuilles : sa position sur la carte se reprend d'un clic",
    ],
  },
  {
    version: "23.47",
    date: "2026-10-20",
    changes: [
      "Nouveau fond « Carrières souterraines de Paris (atlas IGC) » : les planches de l'Inspection générale des carrières, déjà calées par l'IGC, sur fond OpenStreetMap — à l'écran, à l'impression et dans Créer MBTiles pour CadoTour",
    ],
  },
  {
    version: "23.46",
    date: "2026-10-20",
    changes: [
      "Générer depuis un fichier : les images ordinaires (JPEG, PNG, WebP…) se recalent par points d'appui, comme un PDF",
      "Transformation « Déformable » : le fichier passe exactement par chaque point et se plie entre eux, pour redresser un assemblage de photos de drone ou un scan gondolé",
      "Générer depuis un fichier : sortie GeoTIFF (Web Mercator, JPEG ou sans compression), en plus du MBTiles",
    ],
  },
  {
    version: "23.45",
    date: "2026-10-20",
    changes: [
      "Créer MBTiles, zone le long d'une trace : les KMZ sont acceptés, dont ceux exportés par CadoTour — flèches (jusqu'à leur pointe), polylignes, traces enregistrées ou modifiées, itinéraires",
      "Traces enregistrées de Google Earth et des traceurs GPS (gx:Track) reconnues dans les KML et KMZ",
    ],
  },
  {
    version: "23.44",
    date: "2026-10-20",
    changes: [
      "Créer MBTiles : zone le long d'une trace GPX, KML ou GeoJSON, à la distance choisie de part et d'autre",
      "Créer MBTiles : zone dessinée en polygone ; seules les tuiles qu'il recoupe sont téléchargées",
    ],
  },
  {
    version: "23.43",
    date: "2026-10-20",
    changes: [
      "Créer MBTiles : choix du format des tuiles, WebP conseillé — sans perte pour les cartes, avec perte pour les photos ; ou format d'origine, JPEG, PNG",
      "Calque de carroyage en .mbtiles : tuiles en PNG (drones DJI) ou en WebP sans perte",
      "Outil de bathymétrie : option format = \"webp\" (sans perte, fichier plus léger)",
    ],
  },
  {
    version: "23.42",
    date: "2026-10-20",
    changes: [
      "MBTiles faits avec MOBAC : les tuiles haute définition (512 px) s'impriment et s'exportent à leur place, au lieu de se chevaucher",
      "MBTiles aux zooms non consécutifs (10, 13, 16…) : entre deux zooms, la carte montre le zoom inférieur agrandi au lieu de rester vide, et l'impression n'en choisit plus un absent",
      "Créer MBTiles : le fichier annonce ses zooms minimal et maximal",
    ],
  },
  {
    version: "23.41",
    date: "2026-10-14",
    changes: [
      "Gestionnaire de tâches : étapes annoncées d'avance, une barre chacune, coche verte et durée à la fin",
    ],
  },
  {
    version: "23.40",
    date: "2026-10-14",
    changes: [
      "Créer MBTiles depuis des JP2 : génération jusqu'à 3 fois plus rapide sur les grandes images",
    ],
  },
  {
    version: "23.39",
    date: "2026-10-14",
    changes: [
      "Import MBTiles : polygones modifiables, ajout et suppression de sommets, déplacement et annulation",
      "Assemblage de plusieurs JP2 jointifs avec contrôle des J2W et de la projection",
      "Exclusion automatique du noir pur, désactivable, et ajout du relief MNT dans le même fichier",
    ],
  },
  {
    version: "23.38",
    date: "2026-10-12",
    changes: [
      "Créer MBTiles : images satellite JP2 avec J2W et XML, sélectionnés ensemble et traités directement dans le navigateur",
      "Lecture JP2 par blocs, position du J2W prioritaire, projection lue dans le XML ou le JP2",
    ],
  },
  {
    version: "23.37",
    date: "2026-10-02",
    changes: [
      "La liste des fonds de carte se referme dès qu'un fond est choisi",
    ],
  },
  {
    version: "23.36",
    date: "2026-10-02",
    changes: [
      "Correction : en carroyage rapide, sur téléphone, la liste des fonds de carte était coupée et ne défilait pas jusqu'au bout",
    ],
  },
  {
    version: "23.35",
    date: "2026-10-02",
    changes: [
      "Cartes marines Garmin et Navionics retirées : elles ne s'affichaient pas et pouvaient figer le navigateur",
    ],
  },
  {
    version: "23.34",
    date: "2026-10-01",
    changes: [
      "Créer MBTiles : « Générer depuis un fichier » transforme un plan PDF à l'échelle ou un GeoTIFF en .mbtiles pour CadoTour",
      "PDF : points d'appui importés d'un .points de CadoTour ou posés à la souris, sur le plan puis sur la carte ; deux suffisent pour un plan à l'échelle, l'écart de chaque point est affiché",
      "GeoTIFF : position lue dans le fichier (Lambert 93, WGS84, Web Mercator, UTM…), rien à pointer",
      "Zone à garder au rectangle ou à main levée, niveaux de zoom proposés d'après la finesse du fichier, aperçu posé sur la carte",
    ],
  },
  {
    version: "23.33",
    date: "2026-09-25",
    changes: [
      "Export de zone sans limite de taille : au-delà de ce que le navigateur fabrique d'un seul tenant, l'image est fabriquée par bandes et le fichier s'écrit au fil de l'eau, en PNG, JPEG, GeoTIFF ou GeoTIFF JPEG (BigTIFF au-delà de 4 Go)",
      "Export de zone : taille de l'image annoncée avant le téléchargement, avec le format de papier conseillé pour l'imprimer, et un avertissement pour un fichier de grande taille",
      "Upscaling HD d'un facteur entier (×2, ×3…), en export de zone comme en carroyage rapide : les pixels du fond sont dupliqués, plus recalculés, donc plus nets",
      "Export de zone : fond, grille et géoréférencement partent du même pixel, exactement superposés ; la mémoire nécessaire est divisée par deux",
    ],
  },
  {
    version: "23.32",
    date: "2026-09-24",
    changes: [
      "Code de recréation d'une grille complétée dans CadoTour : même grille, cases à la même place",
      "Correction : une faute de frappe dans un code base64 pouvait passer pour un autre code",
    ],
  },
  {
    version: "23.31",
    date: "2026-09-24",
    changes: [
      "Échelle limitée à 65 535 m par case, comme dans CadoTour, avec un message dès la saisie en carroyage rapide et en export de zone",
      "Échelle réglable au demi-mètre (12,5 m), comme dans CadoTour",
    ],
  },
  {
    version: "23.30",
    date: "2026-09-24",
    changes: [
      "Déviation du carroyage au dixième de degré, comme dans CadoTour",
      "Valeur de la déviation saisissable directement, en carroyage rapide et en export de zone",
      "Les codes de recréation déjà imprimés restent lisibles",
      "Correction : environ une image PNG sur quatre ne rendait pas son code de recréation par glisser-déposer",
      "Correction : le bouton « Télécharger l'image (Rotatée) » de l'export de zone ne signalait jamais la rotation",
    ],
  },
  {
    version: "23.29",
    date: "2026-09-24",
    changes: [
      "Code de recréation inscrit dans les métadonnées des images PNG, JPEG et GeoTIFF",
      "Glisser-déposer une carte exportée sur le champ du code, ou bouton « Fichier », pour la recréer",
      "Notes de mise à jour raccourcies et simplifiées",
      "Correction : en export de zone avec rotation, la grille CADO était décalée par rapport au terrain",
    ],
  },
  {
    version: "23.28",
    date: "2026-09-24",
    changes: [
      "Nouveau code de recréation, inscrit sur les images, dans le nom des fichiers et dans les fichiers KML, GeoJSON, GPX, CSV et MBTiles",
      "Nouveau champ « Code de recréation » en carroyage rapide et en export de zone, pour refaire une carte à l'identique",
      "En export de zone, un même code sert pour tous les carroyages : CADO, UTM, MGRS, CFSI ou DFCI",
      "Format du code au choix, base32 ou base64, dans la fenêtre « Gestion ⚙️ », renommée « Réglages »",
      "Correction du nom des fichiers vectoriels de l'export de zone en CADO",
    ],
  },
  {
    version: "23.27",
    date: "2026-09-24",
    changes: [
      "Nouvelle option « Ajouter les lignes de profondeur aquatiques » dans les trois modes, sur les côtes françaises",
      "Profondeurs comptées sous le zéro NGF, ou sous le zéro des cartes marines en saisissant son écart",
      "Correction : le numéro de version et les nouveautés ne s'affichaient plus",
    ],
  },
  {
    version: "23.26",
    date: "2026-09-24",
    changes: [
      "Carroyage rapide : option pour forcer le niveau de zoom de la carte, dans les options avancées",
    ],
  },
  {
    version: "23.25",
    date: "2026-09-23",
    changes: [
      "Images plus nettes, en carroyage rapide comme en export de zone",
      "Correction du calage de la carte sur un MBTiles qui n'a pas le zoom demandé",
    ],
  },
  {
    version: "23.24",
    date: "2026-09-22",
    changes: [
      "Nouveau fond « Lignes de profondeur (EMODnet) », libre de droits, sur les mers européennes",
      "Prise en charge des services cartographiques WMS",
    ],
  },
  {
    version: "23.23",
    date: "2026-09-21",
    changes: [
      "Le fond « Eaux intérieures (libre) » utilise le Plan IGN, en France uniquement",
      "Nouveaux fonds « Cartes marines SHOM (privé) », avec clé d'accès, et « SHOM INSPIRE (libre) »",
    ],
  },
  {
    version: "23.22",
    date: "2026-09-21",
    changes: [
      "Le fond « Eaux intérieures » est proposé à tous : sans licence i-Boating, il passe sur un fond libre",
      "Le nom du fond et le cartouche indiquent la source utilisée",
    ],
  },
  {
    version: "23.21",
    date: "2026-09-21",
    changes: [
      "Grille MGRS : coordonnées de bordure au format MGRS (« 31T BN 80 »)",
      "Grille MGRS : nom du carré de 100 km mieux placé",
    ],
  },
  {
    version: "23.20",
    date: "2026-09-21",
    changes: [
      "Nouveau fond « i-Boating Eaux intérieures », à usage privé, avec l'application i-Boating installée sur le poste",
    ],
  },
  {
    version: "23.19",
    date: "2026-09-18",
    changes: [
      "Cartouche DFCI : « 2 km + quarts » au lieu de « 1 km »",
      "Grille MGRS : coordonnées complètes en bordure",
    ],
  },
  {
    version: "23.18",
    date: "2026-09-18",
    changes: [
      "Grilles UTM et MGRS : les coordonnées de bordure suivent la couleur adaptative",
    ],
  },
  {
    version: "23.17",
    date: "2026-09-18",
    changes: [
      "Nouvelle couleur de carroyage « adaptative teintée », en jaune et violet",
    ],
  },
  {
    version: "23.16",
    date: "2026-09-18",
    changes: [
      "Nouvelle couleur de carroyage « adaptative » : claire sur fond sombre, sombre sur fond clair",
    ],
  },
  {
    version: "23.15",
    date: "2026-09-17",
    changes: [
      "CFSI : les cases colorées ne recouvrent plus la grille",
      "CFSI et DFCI : les étiquettes prennent la couleur de la grille",
      "Le cartouche indique la maille affichée",
      "Export de zone en CFSI : suppression d'un cartouche en double",
    ],
  },
  {
    version: "23.14",
    date: "2026-09-17",
    changes: [
      "Épaisseur du trait proportionnelle à la taille de l'image",
    ],
  },
  {
    version: "23.13",
    date: "2026-09-17",
    changes: [
      "Export de zone : nouveau carroyage DFCI, en image, KML/KMZ et MBTiles",
    ],
  },
  {
    version: "23.12",
    date: "2026-09-16",
    changes: [
      "Même cartouche en carroyage rapide et en export de zone",
      "Une adresse recherchée devient le nom de la carte",
      "Noms de fichiers harmonisés, sans caractères interdits",
    ],
  },
  {
    version: "23.11",
    date: "2026-09-16",
    changes: [
      "Correction : la page pouvait rester blanche au chargement",
      "L'application démarre hors connexion",
      "Correction : il fallait recharger deux fois pour obtenir une nouvelle version",
      "Notification de mise à jour rétablie",
    ],
  },
  {
    version: "23.10",
    date: "2026-09-16",
    changes: [
      "Export de zone : outil « Définir une zone autour d'un point », avec son rayon",
      "Dimensions affichées sur les côtés de la zone",
    ],
  },
  {
    version: "23.9",
    date: "2026-09-16",
    changes: [
      "Correction : tuiles OpenStreetMap bloquées sur certains réseaux",
      "Attribution des fonds de carte rétablie",
    ],
  },
  {
    version: "23.8",
    date: "2026-09-15",
    changes: [
      "Créateur MBTiles : gros volumes de tuiles désormais possibles sous Firefox",
    ],
  },
  {
    version: "23.7",
    date: "2026-09-15",
    changes: [
      "Créateur MBTiles : outil « Définir une zone autour d'un point », avec rayon réglable",
      "Dimensions affichées sur les côtés de la zone, mises à jour en direct",
    ],
  },
  {
    version: "23.6",
    date: "2026-09-07",
    changes: [
      "Nouveau champ « Coordonnées MGRS »",
      "Export de zone : nouvelle grille MGRS",
      "Correction des conversions UTM près de l'équateur",
      "Relief 3D hors connexion : altitudes du zoom 0 au zoom 12, sans réserver de niveaux de zoom",
    ],
  },
  {
    version: "23.5",
    date: "2026-07-23",
    changes: [
      "DualMaps mis à jour (version 9)",
    ],
  },
  {
    version: "23.4",
    date: "2026-07-23",
    changes: [
      "Clic droit sur la carte : « Voir sur Look Around (Apple) »",
    ],
  },
  {
    version: "23.3",
    date: "2026-07-23",
    changes: [
      "Export de zone : nouveaux formats « GeoTIFF UTM » et « DEM (ASTER) »",
    ],
  },
  {
    version: "23.2",
    date: "2026-07-16",
    changes: [
      "Nouveau format « GeoTIFF JPEG », plus léger",
    ],
  },
  {
    version: "23.1",
    date: "2026-07-21",
    changes: [
      "Créateur MBTiles : option « Inclure le relief 3D hors-ligne (MNT) »",
    ],
  },
  {
    version: "23.0",
    date: "2026-06-24",
    changes: [
      "Carroyage rapide : export GeoTIFF",
      "Correction : la version restait bloquée après une mise à jour",
    ],
  },
  {
    version: "22.23",
    date: "2026-06-23",
    changes: [
      "Ouverture des MBTiles de plus de 2 Go sous Chrome",
      "Export de zone : export GeoTIFF",
    ],
  },
  {
    version: "22.22",
    date: "2026-05-29",
    changes: [
      "Créateur MBTiles : tuiles sans perte de qualité",
    ],
  },
  {
    version: "22.21",
    date: "2026-05-28",
    changes: [
      "Créateur MBTiles : sur-zoom retiré",
      "Export de zone : pas d'image en sur-zoom",
    ],
  },
  {
    version: "22.20",
    date: "2026-05-28",
    changes: [
      "Indicateur « Sur-zoom » en orange au-delà du zoom natif du fond",
      "Images limitées au zoom natif du fond",
    ],
  },
  {
    version: "22.19",
    date: "2026-05-28",
    changes: [
      "Sur-zoom jusqu'au niveau 22 sur tous les fonds de carte",
    ],
  },
  {
    version: "22.18",
    date: "2026-05-28",
    changes: [
      "Liste des nouveautés : cliquer sur le numéro de version",
      "Bouton « Voir les nouveautés » dans la notification de mise à jour",
    ],
  },
  {
    version: "22.17",
    date: "2026-05-22",
    changes: [
      "Sur-zoom des MBTiles chargés jusqu'au niveau 22",
      "Corrections mineures",
    ],
  },
  {
    version: "22.16",
    date: "2026-05-21",
    changes: [
      "Nettoyage technique, sans changement visible",
    ],
  },
  {
    version: "22.15",
    date: "2026-05-18",
    changes: [
      "Tuiles MBTiles générées en JPEG",
      "Outil de diagnostic MBTiles",
    ],
  },
  {
    version: "22.14",
    date: "2026-05-11",
    changes: [
      "Chargement plus rapide",
      "Marqueurs de vérification d'adresses sur la carte",
    ],
  },
  {
    version: "22.13",
    date: "2026-04-20",
    changes: [
      "Clic droit sur la carte : Street View et DualMaps",
    ],
  },
  {
    version: "22.12",
    date: "2026-04-11",
    changes: [
      "Gros fichiers MBTiles pris en charge",
      "Nouveaux fonds Yandex Maps et IGN",
      "Corrections d'accessibilité",
    ],
  },
  {
    version: "22.10",
    date: "2026-04-08",
    changes: [
      "Export de zone avec rotation",
      "Boussole indiquant la déviation",
      "Correction : la déviation est appliquée aux exports KML/KMZ",
    ],
  },
  {
    version: "22.07",
    date: "2026-03-25",
    changes: [
      "Import de MBTiles de drones DJI",
      "Correction de l'affichage mobile du créateur MBTiles",
    ],
  },
  {
    version: "22.06",
    date: "2026-03-24",
    changes: [
      "MBTiles DJI en fond de carte",
      "Corrections diverses",
    ],
  },
];
