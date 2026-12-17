// mbtilesCreator.js

// Les helpers EPSG:3395 (Yandex) sont définis dans zoneDownloader.js (chargé avant ce fichier) :
// _yMerc3395(latRad) → valeur Mercator ellipsoïdale

let creatorMap = null;
let creatorDrawnItems = null;
let renderCreatorMeasures = null;   // fourni par attachEdgeMeasures (utilities.js)
let currentCreatorBounds = null;
let currentCreatorCenter = null;
// Zone qui n'est pas un rectangle (polygone tracé, couloir d'une trace) :
// { polys: polygones Mercator, cache: Map zoom → tuiles }. null : le rectangle
// currentCreatorBounds fait la zone. currentCreatorBounds reste son emprise.
let currentCreatorZone = null;
let creatorTrack = null;        // { lines, polygons, name } lus dans le fichier
let creatorTrackLayer = null;   // affichage de la trace et de son couloir
let activeJobs = [];
let jobIdCounter = 1;

// Limites de sécurité
const MAX_SAFE_TILES_MEMORY = 8000;   // sans OPFS (in-memory sql-wasm)
const MAX_SAFE_TILES_OPFS   = 100000; // avec OPFS (stockage disque)

// Navigateurs qui gerent l'OPFS TEL QUE L'UTILISE le telechargement, c'est-a-dire
// getFileHandle() + createWritable() (cf. checkOPFS et writeTile) :
//   Firefox 111 (mars 2023) · Chrome 86 · Edge 86 · Safari 26 seulement.
// Le repli en memoire vive ne vise donc plus Firefox depuis longtemps ; il reste
// d'actualite sur Safari anterieur a la 26, ou getDirectory() existe depuis la 15.2
// mais ou createWritable() manquait encore — la sonde va jusqu'a cette etape et echoue.
const OPFS_BROWSER_LINKS = [
    ['Firefox 111+', 'https://www.mozilla.org/fr/firefox/new/'],
    ['Chrome 86+',   'https://www.google.com/chrome/'],
    ['Edge 86+',     'https://www.microsoft.com/edge/download'],
];
const TILE_SIZE_ESTIMATE_KB = 15;     // estimation JPEG q0.85 (~12 Ko/tuile observé)

// Format des tuiles du fond (choix « Format des tuiles », #creator-tile-format) :
// - 'webp' (conseillé, si le navigateur sait l'écrire), 'jpg', 'png' : toutes les
//   tuiles dans ce format. Une tuile reçue déjà dans ce format est gardée octet
//   pour octet (aucune perte de génération) ; les autres sont ré-encodées — en
//   WebP sans perte celles venues en PNG (cartes, textes), avec perte les photos
//   (cf. encodeTileBlob, utilities.js). Exception : en WebP, une photo d'une
//   couche simple reçue en JPEG reste en JPEG (la recompresser l'alourdit et la
//   dégrade ; même règle dans CadoTiles) ;
// - 'origine' : chaque tuile d'une couche simple stockée telle que le serveur
//   l'envoie (passthrough). Les couches COMPOSÉES (plusieurs sources, ou Yandex
//   reprojeté), qu'il faut de toute façon ré-encoder, le sont en WebP — en JPEG
//   si le navigateur ne sait pas écrire le WebP.
// Le relief (MNT, table terrain_tiles) reste toujours en PNG Terrarium d'origine.
const TILE_QUALITY = 0.92;            // ré-encodage avec perte : qualité élevée pour
                                      // rester au plus près de l'ortho d'origine
const TILE_BG      = '#ffffff';       // fond pour les zones transparentes (JPEG only)
const CREATOR_TILE_FORMATS = ['webp', 'origine', 'jpg', 'png'];

// Relief 3D hors-ligne (MNT) — source mondiale "Terrarium" (Mapzen/AWS Open Data
// Terrain Tiles), la même que celle utilisée en ligne par la vue 3D de CadoTour.
//
// FORMAT V2 :
// - le fond reste un MBTiles standard, dans la table `tiles`, à TOUS les zooms
//   choisis par l'utilisateur — y compris le zoom 12 et les niveaux inférieurs ;
// - le relief part dans une table `terrain_tiles` à part, de même structure
//   z/x/y/data, pour que fond et MNT puissent coexister au même niveau ;
// - la pyramide MNT 0..12 est téléchargée telle quelle depuis Terrarium.
//
// L'ancien format (V1) rangeait le MNT DANS `tiles`, au seul niveau 12, à la
// place du fond : les niveaux 0-12 devaient donc être interdits au fond pour
// qu'aucune clé zoom/x/y n'entre en collision. Deux tables distinctes lèvent
// cette contrainte.
//
// Terrarium publie déjà tous ces niveaux : aucun rééchantillonnage n'est fait
// dans le navigateur. Le niveau 12 reste le maximum utile (donnée source ~30 m,
// SRTM) ; au-delà, MapLibre sur-échantillonne lui-même le niveau 12.
//
// Métadonnées V2 :
//   mnt_storage = terrain_tiles
//   mnt_minzoom = 0
//   mnt_maxzoom = 12
//   mnt_encoding = terrarium
//
// IMPORTANT : ne PAS écrire `mnt_zoom` dans les nouveaux fichiers. Cette clé
// décrit le format V1 ; une ancienne version de CadoTour qui la lirait sur un
// fichier V2 prendrait une tuile de FOND du niveau 12 pour une carte d'altitude.
// Sans elle, elle se contente d'annoncer le relief indisponible.
//
// Le MNT est toujours téléchargé en passthrough (pas de recompression) :
// l'encodage RVB de l'altitude ne doit jamais être altéré.
const MNT_TILE_URL = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png';
const MNT_MIN_ZOOM = 0;
const MNT_MAX_ZOOM = 12;

// Détection OPFS (Origin Private File System) — pas besoin de SharedArrayBuffer
let _opfsAvailable = null;
async function checkOPFS() {
    if (_opfsAvailable !== null) return _opfsAvailable;
    try {
        if (!navigator.storage?.getDirectory) { _opfsAvailable = false; return false; }
        const root = await navigator.storage.getDirectory();
        const fh = await root.getFileHandle('_opfs_probe_', { create: true });
        const w = await fh.createWritable();
        await w.write(new Uint8Array([1]));
        await w.close();
        await root.removeEntry('_opfs_probe_');
        _opfsAvailable = true;
    } catch { _opfsAvailable = false; }
    return _opfsAvailable;
}

function initCreatorMode() {
    if (creatorMap) return;

    // Détection OPFS en arrière-plan pour adapter les seuils d'avertissement
    checkOPFS().then(() => updateCreatorUI());

    // 1. Initialisation Carte
    creatorMap = L.map('creator-interactive-map').setView([46.2276, 2.2137], 5);
    
    // Fond et surcouches : le menu commun à toutes les cartes (fonds.js). Le
    // fichier les télécharge empilés, tels qu'à l'écran (cf. MbtilesJob).
    window.creatorFonds = fondsAttach(creatorMap);
    // Les niveaux proposés suivent le zoom natif du choix (le plus bas des étages).
    let creatorMaxZoom = fondsConfig()?.stackMaxZoom || 19;
    creatorMap.on('fondschange', (e) => {
        const maxZ = e.config?.stackMaxZoom || 19;
        if (maxZ === creatorMaxZoom) return;
        creatorMaxZoom = maxZ;
        const previouslyChecked = getSelectedZooms();
        generateZoomCheckboxes(maxZ);
        previouslyChecked.forEach(z => {
            if (z <= maxZ) {
                const el = document.querySelector(`.zoom-checkbox-label[data-zoom="${z}"]`);
                if (el) el.classList.add('checked');
            }
        });
        updateCreatorUI();
    });

    creatorDrawnItems = new L.FeatureGroup();
    creatorMap.addLayer(creatorDrawnItems);
    creatorTrackLayer = L.layerGroup().addTo(creatorMap);

    // Cotes sur les aretes, partagees avec l'export de zone (cf. utilities.js).
    renderCreatorMeasures = attachEdgeMeasures(creatorMap);

    // Le bouton standard « marker » devient l'outil de sélection rapide.
    if (L.drawLocal?.draw?.toolbar?.buttons) {
        L.drawLocal.draw.toolbar.buttons.marker = 'Définir une zone autour d’un point';
    }

    const drawControl = new L.Control.Draw({
        draw: {
            rectangle: { shapeOptions: { color: '#8b5cf6' } },
            // Polygone : seules les tuiles qu'il recoupe sont téléchargées.
            polygon: { shapeOptions: { color: '#8b5cf6' }, allowIntersection: false },
            // Le marqueur Leaflet Draw sert ici d'outil « zone autour d'un point » :
            // le point posé est remplacé immédiatement par le rectangle de sélection.
            marker: true,
            polyline: false, circle: false, circlemarker: false
        },
        edit: { featureGroup: creatorDrawnItems }
    });
    creatorMap.addControl(drawControl);

    creatorMap.on(L.Draw.Event.CREATED, (e) => {
        creatorDrawnItems.clearLayers();
        clearCreatorTrack();
        if (e.layerType === 'marker') {
            currentCreatorCenter = e.layer.getLatLng();
            currentCreatorBounds = boundsAroundPoint(currentCreatorCenter, getCreatorPointRadius());
            currentCreatorZone = null;
            creatorDrawnItems.addLayer(L.rectangle(currentCreatorBounds, { color: '#8b5cf6' }));
            // Le rectangle doit rester entièrement lisible juste après le pointage.
            creatorMap.fitBounds(currentCreatorBounds, { padding: [24, 24], maxZoom: 18 });
        } else {
            creatorDrawnItems.addLayer(e.layer);
            syncCreatorZoneFromLayer(e.layer);
        }
        updateCreatorUI();
    });
    creatorMap.on(L.Draw.Event.EDITED, (e) => e.layers.eachLayer(l => {
        syncCreatorZoneFromLayer(l);
        updateCreatorUI();
    }));
    creatorMap.on(L.Draw.Event.DELETED, () => {
        currentCreatorBounds = null;
        currentCreatorCenter = null;
        currentCreatorZone = null;
        updateCreatorUI();
    });
    document.getElementById('creator-track-btn')?.addEventListener('click', () => document.getElementById('creator-track-file').click());
    document.getElementById('creator-track-file')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) await loadCreatorTrack(file);
    });
    document.getElementById('creator-track-width')?.addEventListener('input', () => {
        if (creatorTrack) { applyCreatorTrack(false); updateCreatorUI(); }
    });

    // Retouche EN COURS : Leaflet Draw emet editmove/editresize a chaque deplacement
    // de poignee, bien avant le clic sur « Save ». Le panneau et les cotes suivent
    // donc le rectangle en direct plutot qu'a la validation.
    creatorMap.on(`${L.Draw.Event.EDITMOVE} ${L.Draw.Event.EDITRESIZE} ${L.Draw.Event.EDITVERTEX}`, (e) => {
        const layer = e.layer?.getBounds ? e.layer : (e.poly || creatorDrawnItems.getLayers()[0]);
        if (typeof layer?.getBounds !== "function") return;
        syncCreatorZoneFromLayer(layer);
        updateCreatorUI();
    });
    // Sortie du mode edition : « Cancel » restaure la geometrie d'origine sans emettre
    // EDITED. On relit donc la couche reellement presente, qu'elle ait ete validee ou
    // annulee, pour que le panneau ne reste pas sur une emprise abandonnee.
    creatorMap.on(L.Draw.Event.EDITSTOP, () => {
        if (creatorTrack) return;   // la zone est celle de la trace, hors des formes tracées
        const layer = creatorDrawnItems.getLayers()[0];
        if (layer?.getBounds) syncCreatorZoneFromLayer(layer);
        else { currentCreatorBounds = null; currentCreatorCenter = null; currentCreatorZone = null; }
        updateCreatorUI();
    });

    const updateZoomDisplay = () => {
        const z = creatorMap.getZoom();
        const el = document.getElementById('creator-current-map-zoom');
        if(el) el.textContent = z;
        document.querySelectorAll('.zoom-checkbox-label').forEach(lbl => {
            if(parseInt(lbl.dataset.zoom) === z) lbl.classList.add('ring-2', 'ring-blue-400');
            else lbl.classList.remove('ring-2', 'ring-blue-400');
        });
    };
    creatorMap.on('zoomend', updateZoomDisplay);
    updateZoomDisplay();

    populateCreatorTileFormats();
    generateZoomCheckboxes(creatorMaxZoom);
    setupCreatorAddressSearch();

    document.getElementById('creator-start-btn').addEventListener('click', startMbtilesJob);
    document.getElementById('creator-from-file-btn')?.addEventListener('click', () => {
        ensureFileToMbtilesModule().then(() => openFileToMbtiles()).catch(err => alert(err.message));
    });
    document.getElementById('creator-select-all-zooms').addEventListener('click', () => toggleZooms(true));
    document.getElementById('creator-select-none-zooms').addEventListener('click', () => toggleZooms(false));
    // La case ne verrouille plus aucun niveau de fond (cf. FORMAT V2 en tête de
    // fichier) : elle ne change que le compte de tuiles à télécharger.
    document.getElementById('creator-include-mnt')?.addEventListener('change', updateCreatorUI);
    // Isobathes : le module est chargé dès la case cochée, pour chiffrer le
    // volume d'altitudes à télécharger dans l'estimation.
    document.getElementById('creator-iso')?.addEventListener('change', (e) => {
        if (e.target.checked && typeof ensureIsobathModule === 'function') {
            ensureIsobathModule().then(updateCreatorUI).catch(() => {});
        }
        updateCreatorUI();
    });
    // Adresses et guidage hors ligne : la source des adresses, et le fichier à choisir.
    for (const id of ['creator-offline-addr', 'creator-offline-places', 'creator-offline-roads', 'creator-offline-addr-source']) {
        document.getElementById(id)?.addEventListener('change', updateCreatorOffline);
    }
    document.getElementById('creator-point-radius')?.addEventListener('input', () => {
        if (!currentCreatorCenter) return;
        currentCreatorBounds = boundsAroundPoint(currentCreatorCenter, getCreatorPointRadius());
        creatorDrawnItems.clearLayers();
        creatorDrawnItems.addLayer(L.rectangle(currentCreatorBounds, { color: '#8b5cf6' }));
        creatorMap.fitBounds(currentCreatorBounds, { padding: [24, 24], maxZoom: 18 });
        updateCreatorUI();
    });
}

window.initCreatorMode = initCreatorMode;

// --- UI HELPERS ---

// Options du format des tuiles ; WebP en tête (conseillé) quand le navigateur sait
// l'écrire, sinon le format d'origine.
function populateCreatorTileFormats() {
    const select = document.getElementById('creator-tile-format');
    if (!select || select.options.length) return;
    if (canEncodeWebp()) select.append(new Option('WebP (léger, conseillé)', 'webp'));
    select.append(new Option("Format d'origine (sans recompression)", 'origine'),
        new Option('JPEG (photos, sans transparence)', 'jpg'),
        new Option('PNG (sans perte, plus lourd)', 'png'));
}

function generateZoomCheckboxes(maxZoom) {
    const container = document.getElementById('creator-zoom-grid');
    container.innerHTML = '';
    for (let z = 0; z <= maxZoom; z++) {
        const div = document.createElement('div');
        div.className = 'zoom-checkbox-label';
        div.textContent = `Z${z}`;
        div.dataset.zoom = z;
        div.onclick = function() {
            this.classList.toggle('checked');
            updateCreatorUI();
        };
        container.appendChild(div);
    }
    if (document.querySelectorAll('.zoom-checkbox-label.checked').length === 0) {
        for(let i=10; i<=15; i++) {
            if(i <= maxZoom) {
                const el = container.querySelector(`div[data-zoom="${i}"]`);
                if(el) el.classList.add('checked');
            }
        }
    }
    updateCreatorUI();
}

function toggleZooms(state) {
    document.querySelectorAll('.zoom-checkbox-label').forEach(el => {
        if(state) el.classList.add('checked');
        else el.classList.remove('checked');
    });
    updateCreatorUI();
}

function getSelectedZooms() {
    const zooms = [];
    document.querySelectorAll('.zoom-checkbox-label.checked').forEach(el => {
        zooms.push(parseInt(el.dataset.zoom));
    });
    return zooms.sort((a,b) => a-b);
}

// ===== Zones qui ne sont pas des rectangles =====

// Emprise (LatLngBounds) de polygones Mercator.
function creatorBoundsOfPolys(polys) {
    const b = ftmPolygonBounds(polys);
    const [w, s] = ftmMercToLonLat(b.x0, b.y0), [e, n] = ftmMercToLonLat(b.x1, b.y1);
    return L.latLngBounds([s, w], [n, e]);
}

function setCreatorZone(polys) {
    currentCreatorZone = polys?.length ? { polys, cache: new Map() } : null;
    currentCreatorBounds = currentCreatorZone ? creatorBoundsOfPolys(polys) : null;
    currentCreatorCenter = currentCreatorBounds ? currentCreatorBounds.getCenter() : null;
}

// Rectangle : la zone est son emprise ; polygone : seules les tuiles qu'il recoupe.
function syncCreatorZoneFromLayer(layer) {
    if (layer instanceof L.Polygon && !(layer instanceof L.Rectangle)) {
        const ring = layer.getLatLngs()[0] || [];
        setCreatorZone(ring.length >= 3 ? [ring.map(ll => ftmLonLatToMerc(ll.lng, ll.lat))] : null);
    } else {
        currentCreatorZone = null;
        currentCreatorBounds = layer.getBounds();
        currentCreatorCenter = currentCreatorBounds.getCenter();
    }
}

// Tuiles de la zone au zoom z, calculées une fois par zoom. `limit` : au-delà,
// une erreur « Trop de tuiles » plutôt qu'une page figée.
function creatorZoneTiles(zone, z, limit = Infinity) {
    if (!zone.cache.has(z)) {
        try { zone.cache.set(z, ftmTilesForZone(zone.polys, z, limit)); }
        catch (e) { zone.cache.set(z, null); throw e; }   // retenu : pas de nouveau calcul à chaque rafraîchissement
    }
    const tiles = zone.cache.get(z);
    if (!tiles) throw new Error('Trop de tuiles : réduire la zone ou le zoom maximal.');
    return tiles;
}

function getCreatorTrackWidth() {
    const v = Number(document.getElementById('creator-track-width')?.value);
    return Number.isFinite(v) && v > 0 ? v : 500;
}

function clearCreatorTrack() {
    creatorTrack = null;
    creatorTrackLayer?.clearLayers();
    const info = document.getElementById('creator-track-info');
    if (info) info.textContent = '';
}

// Traces d'un fichier : GPX, KML, GeoJSON, ou KMZ (ZIP) — dont ceux de CadoTour
// (« Fichier › Exporter en KMZ… » : flèches, polylignes, traces enregistrées ou
// modifiées, itinéraires). Tous les .kml du KMZ sont lus, puis les pointes de
// flèche rejoignent leur trait (ftmJoinArrowHeads).
async function readCreatorTrackFile(file) {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (head[0] !== 0x50 || head[1] !== 0x4B) return ftmParseTrackText(await file.text());
    await ensureJSZip();
    const zip = await JSZip.loadAsync(file);
    const kmls = Object.values(zip.files).filter(f => !f.dir && /\.kml$/i.test(f.name));
    if (!kmls.length) throw new Error('KMZ sans fichier .kml.');
    const merged = { lines: [], polygons: [] };
    for (const entry of kmls) {
        const r = ftmReadTrackText(await entry.async('string'));
        merged.lines.push(...r.lines);
        merged.polygons.push(...r.polygons);
    }
    return ftmJoinArrowHeads(merged);
}

async function loadCreatorTrack(file) {
    let parsed;
    try {
        parsed = await readCreatorTrackFile(file);
    } catch (err) {
        alert(`${file.name} : ${err.message}`);
        return;
    }
    if (!parsed.lines.length && !parsed.polygons.length) {
        alert(`${file.name} : aucune trace, route ni surface trouvée.`);
        return;
    }
    creatorDrawnItems.clearLayers();
    creatorTrack = { ...parsed, name: file.name };
    applyCreatorTrack(true);
    updateCreatorUI();
}

// Zone de la trace : couloir de la largeur choisie autour des lignes, et les
// surfaces telles quelles. Affichée d'un seul tenant (fillRule nonzero : les
// morceaux du couloir, tous dans le même sens, ne se creusent pas l'un l'autre).
function applyCreatorTrack(fit) {
    const width = getCreatorTrackWidth();
    const ccw = poly => (ftmSignedArea(poly) < 0 ? poly.slice().reverse() : poly);
    const polys = [
        ...creatorTrack.lines.flatMap(line => ftmCorridorPolygons(line, width)),
        ...creatorTrack.polygons.map(p => ccw(p.map(([lon, lat]) => ftmLonLatToMerc(lon, lat)))),
    ];
    setCreatorZone(polys);
    creatorTrackLayer.clearLayers();
    const toLatLng = ([x, y]) => { const [lon, lat] = ftmMercToLonLat(x, y); return [lat, lon]; };
    L.polygon(polys.map(p => [p.map(toLatLng)]), {
        stroke: false, fillColor: '#8b5cf6', fillOpacity: 0.25, fillRule: 'nonzero', interactive: false,
    }).addTo(creatorTrackLayer);
    for (const line of creatorTrack.lines) {
        L.polyline(line.map(([lon, lat]) => [lat, lon]), { color: '#6d28d9', weight: 2, interactive: false }).addTo(creatorTrackLayer);
    }
    const parts = [];
    if (creatorTrack.lines.length) parts.push(`${creatorTrack.lines.length} trace(s), ${width} m de part et d'autre`);
    if (creatorTrack.polygons.length) parts.push(`${creatorTrack.polygons.length} surface(s)`);
    const info = document.getElementById('creator-track-info');
    if (info) info.textContent = `${creatorTrack.name} : ${parts.join(' ; ')}`;
    if (fit && currentCreatorBounds) creatorMap.fitBounds(currentCreatorBounds, { padding: [24, 24], maxZoom: 18 });
}

function getCreatorPointRadius() {
    const input = document.getElementById('creator-point-radius');
    const radius = Number(input?.value);
    // Empêche une emprise vide ou invalide tout en laissant l'utilisateur choisir
    // librement une taille utile pour son téléchargement hors ligne.
    return Number.isFinite(radius) && radius > 0 ? radius : 10000;
}

function updateCreatorUI() {
    const infoTiles = document.getElementById('creator-total-tiles');
    const infoSize = document.getElementById('creator-total-size');
    const warning = document.getElementById('creator-warning');
    const startBtn = document.getElementById('creator-start-btn');
    const coordsDiv = document.getElementById('creator-zone-coords');

    // Cotes des côtés : celles d'un rectangle ; un polygone ou un couloir n'en a pas.
    renderCreatorMeasures?.(currentCreatorZone ? null : currentCreatorBounds);

    if (!currentCreatorBounds) {
        coordsDiv.textContent = "Aucune zone définie";
        infoTiles.textContent = "0";
        startBtn.disabled = true;
        return;
    }

    const nw = currentCreatorBounds.getNorthWest();
    const se = currentCreatorBounds.getSouthEast();
    coordsDiv.textContent = `NO: ${nw.lat.toFixed(4)}, ${nw.lng.toFixed(4)} | SE: ${se.lat.toFixed(4)}, ${se.lng.toFixed(4)}`;

    const zooms = getSelectedZooms();
    let totalTiles = 0;
    // Polygone ou couloir : les tuiles réellement recoupées, comptées une à une
    // (et gardées pour le téléchargement) ; au-delà de la limite, on s'arrête.
    const countAt = z => {
        if (currentCreatorZone) return creatorZoneTiles(currentCreatorZone, z, MAX_SAFE_TILES_OPFS).length;
        const t = getTileRange(currentCreatorBounds, z);
        return (t.xMax - t.xMin + 1) * (Math.max(t.yMin, t.yMax) - Math.min(t.yMin, t.yMax) + 1);
    };
    let tooMany = false;
    try {
        zooms.forEach(z => { totalTiles += countAt(z); });
        if (document.getElementById('creator-include-mnt')?.checked) {
            for (let z = MNT_MIN_ZOOM; z <= MNT_MAX_ZOOM; z++) totalTiles += countAt(z);
        }
    } catch (e) {
        tooMany = true;
        totalTiles = MAX_SAFE_TILES_OPFS + 1;
    }

    infoTiles.textContent = (tooMany ? 'plus de ' : '') + totalTiles.toLocaleString() + " tuiles";
    const sizeMb = (totalTiles * TILE_SIZE_ESTIMATE_KB) / 1024;
    infoSize.textContent = `~ ${sizeMb.toFixed(1)} Mo`;
    // Les isobathes ne grossissent guère le fichier, mais chaque tuile de zoom 11
    // et plus demande sa grille d'altitudes (float32) : c'est le téléchargement
    // qui s'alourdit. Majorant : les tuiles hors France ou élaguées n'en coûtent pas.
    if (document.getElementById('creator-iso')?.checked) {
        const isoMinZoom = typeof ISOBATH_MIN_ZOOM !== 'undefined' ? ISOBATH_MIN_ZOOM : 11;
        if (!zooms.some(z => z >= isoMinZoom)) {
            infoSize.textContent += ` — isobathes : aucun zoom ≥ ${isoMinZoom} choisi, rien ne sera tracé`;
        } else if (typeof estimateIsobathBytes === 'function') {
            const b = currentCreatorBounds;
            const isoMb = estimateIsobathBytes({ west: b.getWest(), east: b.getEast(), south: b.getSouth(), north: b.getNorth() }, zooms) / 1048576;
            infoSize.textContent += ` (+ jusqu'à ~${isoMb.toFixed(isoMb < 10 ? 1 : 0)} Mo d'altitudes IGN lues pour les isobathes)`;
        }
    }

    // La couleur est reposee en entier a chaque passage : l'ancienne version faisait
    // un replace() sur className, donc une fois passee au jaune elle n'y revenait
    // jamais et affichait le message rouge dans l'habillage jaune.
    const WARN_BASE = 'mt-2 p-2 text-xs rounded font-bold text-center';
    const maxTiles = (_opfsAvailable === true) ? MAX_SAFE_TILES_OPFS : MAX_SAFE_TILES_MEMORY;
    if (totalTiles > maxTiles) {
        warning.className = `${WARN_BASE} bg-red-100 text-red-700`;
        if (_opfsAvailable === true) {
            warning.textContent = `Attention : ${totalTiles.toLocaleString()} tuiles dépasse la limite `
                + `(${maxTiles.toLocaleString()}). Réduisez la zone ou les niveaux de zoom.`;
        } else {
            // Sans OPFS, les tuiles s'empilent en memoire vive : la limite tombe d'un
            // facteur 12. Plutot que d'annoncer un plafond sans en donner la cause, on
            // nomme la technologie manquante et on oriente vers un navigateur qui l'a.
            const liens = OPFS_BROWSER_LINKS
                .map(([nom, url]) => `<a href="${url}" target="_blank" rel="noopener" class="underline">${nom}</a>`)
                .join(' &middot; ');
            warning.innerHTML = `Ce navigateur ne gère pas l'OPFS (stockage disque temporaire) : les tuiles `
                + `doivent tenir en mémoire vive, d'où une limite de ${MAX_SAFE_TILES_MEMORY.toLocaleString()} tuiles `
                + `alors que vous en demandez ${totalTiles.toLocaleString()}.<br>`
                + `Réduisez la zone ou les niveaux de zoom, ou utilisez un navigateur qui gère l'OPFS — `
                + `la limite passe alors à ${MAX_SAFE_TILES_OPFS.toLocaleString()} tuiles :<br>`
                + `${liens} &middot; Safari 26+`;
        }
        infoTiles.classList.add('text-red-600');
    } else if (totalTiles > MAX_SAFE_TILES_MEMORY && _opfsAvailable === true) {
        warning.className = `${WARN_BASE} bg-yellow-100 text-yellow-700`;
        warning.textContent = `Volume important (${totalTiles.toLocaleString()} tuiles) — l'OPFS limite la RAM `
            + `pendant le téléchargement, mais l'assemblage SQLite final reste en mémoire du navigateur.`;
        infoTiles.classList.remove('text-red-600');
    } else {
        warning.className = `${WARN_BASE} hidden`;
        infoTiles.classList.remove('text-red-600');
    }

    startBtn.disabled = (totalTiles === 0) || tooMany;
    updateCreatorOffline();
}

// Emprise de la zone, [ouest, sud, est, nord].
function creatorBbox() {
    const b = currentCreatorBounds;
    return b ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : null;
}

// Options « Adresses et guidage hors ligne » : la source des adresses, et le
// réseau routier refusé au-delà d'OFFLINE_ROADS_MAX_KM2, avec la raison.
function updateCreatorOffline() {
    const addr = document.getElementById('creator-offline-addr');
    if (!addr) return;
    const source = document.getElementById('creator-offline-addr-source');
    document.getElementById('creator-offline-addr-opts')?.classList.toggle('hidden', !addr.checked);
    document.getElementById('creator-offline-addr-file')?.classList.toggle('hidden', !addr.checked || source?.value !== 'file');
    const roads = document.getElementById('creator-offline-roads');
    const note = document.getElementById('creator-offline-note');
    const bbox = creatorBbox();
    const km2 = bbox ? offlineZoneAreaKm2(bbox) : 0;
    const tooBig = km2 > OFFLINE_ROADS_MAX_KM2;
    roads.disabled = tooBig;
    if (tooBig) roads.checked = false;
    if (note) {
        note.textContent = tooBig
            ? `Réseau routier : zone de ${Math.round(km2).toLocaleString('fr-FR')} km², au-delà des ${OFFLINE_ROADS_MAX_KM2.toLocaleString('fr-FR')} km² qu'un téléphone sait parcourir. Réduisez la zone pour l'inclure.`
            : '';
        note.classList.toggle('hidden', !tooBig);
    }
}

function getTileRange(bounds, zoom) {
    const nw = bounds.getNorthWest();
    const se = bounds.getSouthEast();
    
    const n = Math.pow(2, zoom);
    const xMin = Math.floor((nw.lng + 180) / 360 * n);
    const xMax = Math.floor((se.lng + 180) / 360 * n);
    
    const yMin = Math.floor((1 - Math.log(Math.tan(nw.lat * Math.PI / 180) + 1 / Math.cos(nw.lat * Math.PI / 180)) / Math.PI) / 2 * n);
    const yMax = Math.floor((1 - Math.log(Math.tan(se.lat * Math.PI / 180) + 1 / Math.cos(se.lat * Math.PI / 180)) / Math.PI) / 2 * n);

    return { xMin, xMax, yMin, yMax: Math.max(yMin, yMax) }; 
}

// --- JOB MANAGEMENT ---

class MbtilesJob {
    constructor(id, bounds, zooms, layerConfig, filename, includeMnt = false, isobaths = null, outputFormat = 'origine', zone = null, offline = null) {
        // Adresses, lieux et réseau routier pour la recherche et l'itinéraire hors
        // ligne de CadoTour (readOfflineOptions, offlineData.js) ; null : aucun.
        // Téléchargés pendant les tuiles, écrits à l'assemblage (offlineIndex.js).
        this.offline = offline;
        this.offlineAbort = offline ? new AbortController() : null;
        this.offlineData = null;      // promesse des données réunies
        this.offlineReport = [];      // ce qui est dit à la fin
        // Polygone ou couloir d'une trace : seules ses tuiles (creatorZoneTiles) ;
        // null : tout le rectangle `bounds`.
        this.zone = zone;
        // Tuiles perdues malgré les reprises (fetchExportTile, utilities.js) : dites à la fin.
        this.tileStats = newExportTileStats();
        this.lostTiles = [];   // [{ tile, urls }] perdues malgré les reprises
        this.id = id;
        this.bounds = bounds;
        this.zooms = zooms;
        this.layerConfig = layerConfig;
        this.filename = filename;
        this.includeMnt = includeMnt; // ajoute terrain_tiles z0..z12 dans ce même fichier
        // Isobathes tracées sur les tuiles du fond (zooms 11 et plus) : réglages
        // lus dans le formulaire, état partagé par toutes les tuiles du job
        // (santé des services IGN, élagage, bilan). Cf. isobathes.js.
        this.isobaths = isobaths;
        this.isoAbort = isobaths ? new AbortController() : null;
        this.isoState = isobaths ? createIsobathState(this.isoAbort.signal) : null;
        this.status = 'pending';
        this.totalTiles = 0;
        this.processedTiles = 0;
        this.db = null;
        this.isCancelled = false;
        this.useOPFS = false;
        this.opfsDir = null;

        // Format des tuiles (cf. CREATOR_TILE_FORMATS en tête de fichier), et
        // format écrit dans les métadonnées MBTiles :
        // - imposé ('webp', 'jpg', 'png') : celui-là ;
        // - 'origine', multi-couches OU Yandex (reprojection toujours par canvas,
        //   même mono-couche) : celui du ré-encodage (composeFormat) ;
        // - 'origine', mono-couche sans Yandex : null = passthrough natif,
        //   détecté sur les octets reçus.
        const webp = canEncodeWebp();
        this.outputFormat = CREATOR_TILE_FORMATS.includes(outputFormat) && (outputFormat !== 'webp' || webp)
            ? outputFormat : 'origine';
        this.composeFormat = this.outputFormat !== 'origine' ? this.outputFormat : (webp ? 'webp' : 'jpg');
        // Yandex et cache ArcGIS hors Web Mercator : reprojetés par canvas.
        const hasYandexLayer = layerConfig.layers.some(layerNeedsCanvas);
        const composite = layerConfig.layers.length > 1 || hasYandexLayer;
        this.tileFormat = this.outputFormat !== 'origine' ? this.outputFormat
            : composite ? this.composeFormat : null;

        this.totalTiles = this.computeTotalTiles();
        this.createUI();
    }

    _tileCount(z) {
        if (this.zone) return creatorZoneTiles(this.zone, z).length;
        const range = getTileRange(this.bounds, z);
        return (range.xMax - range.xMin + 1) * (Math.max(range.yMin, range.yMax) - Math.min(range.yMin, range.yMax) + 1);
    }

    computeTotalTiles() {
        let count = 0;
        this.zooms.forEach(z => { count += this._tileCount(z); });
        if (this.includeMnt) {
            for (let z = MNT_MIN_ZOOM; z <= MNT_MAX_ZOOM; z++) count += this._tileCount(z);
        }
        return count;
    }

    // Étapes annoncées dans le gestionnaire de tâches (cf. jobSteps.js).
    _stepPlan() {
        const steps = this.zooms.map(z => ({ id: `z${z}`, label: `Téléchargement zoom ${z}`, total: this._tileCount(z) }));
        if (this.includeMnt) {
            let total = 0;
            for (let z = MNT_MIN_ZOOM; z <= MNT_MAX_ZOOM; z++) total += this._tileCount(z);
            steps.push({ id: 'mnt', label: `Relief (MNT), zooms ${MNT_MIN_ZOOM} à ${MNT_MAX_ZOOM}`, total });
        }
        if (this.offline?.addresses || this.offline?.places) {
            steps.push({ id: 'addr', label: this.offline.addresses ? 'Adresses et lieux (hors ligne)' : 'Lieux nommés (hors ligne)', auto: false });
        }
        if (this.offline?.roads) steps.push({ id: 'roads', label: 'Réseau routier (hors ligne)', auto: false });
        steps.push({ id: 'asm', label: 'Assemblage du fichier', auto: false });
        return steps;
    }

    *tileGenerator() {
        for (const z of this.zooms) {
            if (this.zone) {
                for (const { x, y } of creatorZoneTiles(this.zone, z)) yield { x, y, z, mnt: false };
                continue;
            }
            const range = getTileRange(this.bounds, z);
            const yStart = Math.min(range.yMin, range.yMax);
            const yEnd = Math.max(range.yMin, range.yMax);
            for (let x = range.xMin; x <= range.xMax; x++) {
                for (let y = yStart; y <= yEnd; y++) {
                    yield { x, y, z, mnt: false };
                }
            }
        }
        // MNT en dernier : la première tuile récupérée (celle qui sert à détecter
        // le format passthrough, cf. _fetchRawTile) reste une tuile de fond.
        if (this.includeMnt) {
            for (let z = MNT_MIN_ZOOM; z <= MNT_MAX_ZOOM; z++) {
                if (this.zone) {
                    for (const { x, y } of creatorZoneTiles(this.zone, z)) yield { x, y, z, mnt: true };
                    continue;
                }
                const range = getTileRange(this.bounds, z);
                const yStart = Math.min(range.yMin, range.yMax);
                const yEnd = Math.max(range.yMin, range.yMax);
                for (let x = range.xMin; x <= range.xMax; x++) {
                    for (let y = yStart; y <= yEnd; y++) {
                        yield { x, y, z, mnt: true };
                    }
                }
            }
        }
    }

    createUI() {
        const container = document.getElementById('creator-jobs-list');
        const emptyMsg = container.querySelector('p.italic');
        if (emptyMsg) emptyMsg.remove();

        const div = document.createElement('div');
        div.id = `job-${this.id}`;
        div.className = "bg-gray-50 dark:bg-gray-700 p-3 rounded border border-gray-200 dark:border-gray-600 text-sm";
        div.innerHTML = `
            <div class="flex justify-between items-center mb-2">
                <span class="font-bold truncate job-name"></span>
                <span class="text-xs font-mono" id="job-status-${this.id}">EN ATTENTE</span>
            </div>
            <div class="job-steps-slot"></div>
            <div class="flex justify-end text-xs text-gray-500 mt-1">
                <div class="space-x-2 btn-action-container">
                    <button id="job-pause-${this.id}" class="hover:text-blue-600">Pause</button>
                    <button id="job-cancel-${this.id}" class="hover:text-red-600">Annuler</button>
                </div>
            </div>
        `;
        const name = div.querySelector('.job-name');
        name.textContent = name.title = this.filename;
        this.steps = new JobSteps(this._stepPlan());
        div.querySelector('.job-steps-slot').replaceWith(this.steps.el);
        container.prepend(div);

        div.querySelector(`#job-pause-${this.id}`).onclick = () => this.togglePause();
        div.querySelector(`#job-cancel-${this.id}`).onclick = () => this.cancel();
    }

    // Avancement détaillé : étapes de jobSteps.js. Ici, le seul état global.
    updateUI() {
        const status = document.getElementById(`job-status-${this.id}`);
        if (!status) return;
        status.textContent = { pending: 'EN ATTENTE', running: 'EN COURS', paused: 'EN PAUSE', attention: 'TUILES MANQUANTES', done: 'TERMINÉ', error: 'ERREUR', cancelled: 'ANNULÉ' }[this.status] || '';
        if (this.status === 'attention') status.className = "text-xs font-mono text-orange-600 font-bold";
        if (this.status === 'done') status.className = "text-xs font-mono text-green-600 font-bold";
        else if (this.status === 'error' || this.status === 'cancelled') status.className = "text-xs font-mono text-red-600 font-bold";
    }

    async _initDb() {
        if (typeof window.initSqlJs !== 'function') throw new Error("SQL.js manquant");
        const SQL = await window.initSqlJs({ locateFile: file => file });
        this.db = new SQL.Database();
        this.db.run("CREATE TABLE metadata (name text, value text);");
        this.db.run("CREATE TABLE tiles (zoom_level integer, tile_column integer, tile_row integer, tile_data blob);");
        this.db.run("CREATE UNIQUE INDEX tile_index on tiles (zoom_level, tile_column, tile_row);");
        if (this.includeMnt) {
            this.db.run("CREATE TABLE terrain_tiles (zoom_level integer, tile_column integer, tile_row integer, tile_data blob);");
            this.db.run("CREATE UNIQUE INDEX terrain_tile_index on terrain_tiles (zoom_level, tile_column, tile_row);");
        }
        const boundsStr = `${this.bounds.getWest()},${this.bounds.getSouth()},${this.bounds.getEast()},${this.bounds.getNorth()}`;
        this.db.run("INSERT INTO metadata VALUES (?, ?)", ["name", this.filename]);
        // Le 'format' est inséré juste avant le COMMIT (cf. _insertFormatMetadata),
        // une fois le format réel des tuiles connu en mode passthrough mono-couche.
        this.db.run("INSERT INTO metadata VALUES (?, ?)", ["bounds", boundsStr]);
        // Niveaux extrêmes choisis (spécification MBTiles 1.3) : un lecteur les
        // trouve sans parcourir les tuiles.
        this.db.run("INSERT INTO metadata VALUES (?, ?)", ["minzoom", String(Math.min(...this.zooms))]);
        this.db.run("INSERT INTO metadata VALUES (?, ?)", ["maxzoom", String(Math.max(...this.zooms))]);
        this.db.run("INSERT INTO metadata VALUES (?, ?)", ["type", "overlay"]);
        this.db.run("INSERT INTO metadata VALUES (?, ?)", ["version", "1.2"]);
        // Convention lue par CadoTour (tileSource.js) : le relief vit dans
        // `terrain_tiles`, sur la plage annoncée ici, et sert de source
        // raster-dem à la vue 3D. Pas de `mnt_zoom` : cf. l'entête du fichier.
        if (this.includeMnt) {
            this.db.run("INSERT INTO metadata VALUES (?, ?)", ["mnt_storage", "terrain_tiles"]);
            this.db.run("INSERT INTO metadata VALUES (?, ?)", ["mnt_minzoom", String(MNT_MIN_ZOOM)]);
            this.db.run("INSERT INTO metadata VALUES (?, ?)", ["mnt_maxzoom", String(MNT_MAX_ZOOM)]);
            this.db.run("INSERT INTO metadata VALUES (?, ?)", ["mnt_encoding", "terrarium"]);
        }
    }

    async start() {
        this.status = 'running';
        this.updateUI();

        try {
            this.useOPFS = await checkOPFS();

            if (this.useOPFS) {
                // Mode OPFS : les tuiles sont écrites sur disque, pas en RAM
                const root = await navigator.storage.getDirectory();
                // Nettoyage éventuel d'un job précédent avec le même id
                try { await root.removeEntry(`mbtiles_job_${this.id}`, { recursive: true }); } catch {}
                this.opfsDir = await root.getDirectoryHandle(`mbtiles_job_${this.id}`, { create: true });
            } else {
                // Mode mémoire : init sql-wasm immédiatement
                await this._initDb();
                this.db.run("BEGIN TRANSACTION;");
            }

            // Adresses et réseau routier : téléchargés pendant les tuiles.
            if (this.offline) this.offlineData = this._collectOffline();
            await this.processQueue();

        } catch (e) {
            console.error(e);
            this.status = 'error';
            this.updateUI();
            this.steps.fail(e.message);
            alert(`Erreur Job ${this.filename}: ${e.message}`);
        }
    }

    // Construit l'URL d'une couche NON-Yandex pour une tuile (Yandex a besoin
    // de 1-2 URLs + un découpage en bandes — cf. _yandexBands ci-dessous, pas
    // d'une simple URL unique).
    _layerUrl(layer, tile) {
        return tileUrlFor(layer, tile.z, tile.x, tile.y);
    }

    // Bandes source EPSG:3395 nécessaires pour reprojeter EXACTEMENT une tuile
    // EPSG:3857 (tile.z/x/y) — même calcul que la couche Yandex de map-layers.js (tuile
    // Leaflet), exprimé directement en coordonnées pixel source→destination
    // pour un dessin sur canvas 256×256. Sans ce découpage (ancien code :
    // 1 seule tuile 3395 "la plus proche" étirée sur toute la tuile 256×256),
    // les tuiles Yandex stockées dans le .mbtiles étaient visiblement
    // décalées/mal alignées entre rangées voisines — aucune correction
    // n'existait à la génération (contrairement à l'affichage Leaflet, qui
    // avait au moins le décalage CSS approché).
    _yandexBands(layer, tile) {
        const ts = 256, z = tile.z, n = Math.pow(2, z);
        const py = (yTile) => n * ts / 2 * (1 - _yMerc3395(_lat3857(yTile, n)) / Math.PI);
        const pyN = py(tile.y), pyS = py(tile.y + 1);
        const H = pyS - pyN;
        const ty0 = Math.max(0, Math.floor(pyN / ts));
        const ty1 = Math.min(n - 1, Math.floor((pyS - 1e-9) / ts));
        const bands = [];
        for (let ty = ty0; ty <= ty1; ty++) {
            const srcTop = Math.max(pyN, ty * ts), srcBot = Math.min(pyS, (ty + 1) * ts);
            bands.push({
                url: layer.url.replace('{z}', z).replace('{x}', tile.x).replace('{y}', ty),
                sy: srcTop - ty * ts, sh: srcBot - srcTop,
                dy: (srcTop - pyN) * ts / H, dh: (srcBot - srcTop) * ts / H,
            });
        }
        return bands;
    }

    // Dessine une couche Yandex reprojetée sur le canvas de la tuile (1-2
    // bandes assemblées au pixel près) → true si au moins une bande a pu être
    // dessinée. Chargement des sources en parallèle, dessin nord→sud ensuite.
    async _drawYandexLayer(canvas, ctx, layer, tile, stats = this.tileStats) {
        const bands = this._yandexBands(layer, tile);
        // Reprises d'une tuile refusée ou sans réponse (loadExportTile, utilities.js).
        const imgs = await Promise.all(bands.map(b => loadExportTile(b.url, { stats, offshore: stats?.tileBounds })));
        let drawn = 0;
        for (let i = 0; i < bands.length; i++) {
            const img = imgs[i];
            if (!img) continue;
            const b = bands[i];
            // +1 px de recouvrement (sauf dernière bande) : supprime le liseré
            // d'anticrénelage aux frontières fractionnaires (la bande suivante,
            // opaque, repeint par-dessus).
            const over = (i < bands.length - 1) ? 1 : 0;
            try { ctx.drawImage(img, 0, b.sy, img.width, b.sh, 0, b.dy, 256, b.dh + over); drawn++; }
            catch { /* image cassée → bande ignorée, les autres continuent */ }
        }
        return drawn > 0;
    }

    // Récupère une tuile → retourne le blob à stocker (ou null si vide/échec).
    // Une tuile dont un téléchargement est perdu malgré les reprises entre dans
    // `lostTiles` : l'utilisateur choisira à la fin (cf. processQueue).
    async _processTile(tile) {
        const stats = newExportTileStats();
        // Emprise de la tuile : en échec au large, elle est abandonnée d'office
        // (isOffshore, utilities.js). Pas pour le relief, qui EST la donnée d'altitude.
        stats.tileBounds = tile.mnt ? null : tileBoundsLonLat(tile.z, tile.x, tile.y);
        try {
            return await this._processTileWith(tile, stats);
        } finally {
            stats.requested.forEach(u => this.tileStats.requested.add(u));
            stats.failed.forEach(u => this.tileStats.failed.add(u));
            stats.offshore.forEach(u => { this.tileStats.offshore.add(u); this.tileStats.accepted.add(u); });
            if (stats.offshore.size && !stats.failed.size) this.offshoreTileCount = (this.offshoreTileCount || 0) + 1;
            this.tileStats.retried += stats.retried;
            if (stats.failed.size) this.lostTiles.push({ tile, urls: [...stats.failed] });
        }
    }

    async _processTileWith(tile, stats) {
        // Tuile MNT : toujours mono-source, passthrough — jamais composée avec le
        // fond, même si celui-ci est multi-couches ou Yandex.
        if (tile.mnt) {
            return this._fetchRawTile(
                MNT_TILE_URL.replace('{z}', tile.z).replace('{x}', tile.x).replace('{y}', tile.y),
                false, stats
            );
        }

        const hasYandex = this.layerConfig.layers.some(layerNeedsCanvas);   // Yandex ou cache ArcGIS

        // Isobathes : demandées en même temps que le fond, pour ne pas allonger
        // l'attente de chaque tuile. null = rien à tracer sur cette tuile.
        const isoPromise = this.isobaths
            ? isobathTile(tile.z, tile.x, tile.y, this.isobaths, this.isoState)
            : null;

        // --- Cas mono-couche SANS Yandex : passthrough natif quand c'est possible ---
        // On stocke l'octet pour octet ce que renvoie le serveur, dans son
        // format d'origine (JPEG/PNG/WebP) — en mode « origine », ou quand il
        // est déjà au format choisi. Évite la perte de génération d'un
        // re-encodage canvas.toBlob() d'un JPEG en JPEG. Une couche Yandex
        // DOIT toujours passer par le canvas : sa reprojection (1-2 bandes
        // source) ne peut jamais être un simple octet-pour-octet.
        if (this.layerConfig.layers.length === 1 && !hasYandex) {
            const [raw, drawIso] = await Promise.all([
                this._fetchRawTile(this._layerUrl(this.layerConfig.layers[0], tile), true, stats),
                isoPromise,
            ]);
            // Seules les tuiles qui portent des isobathes, ou qui ne sont pas au
            // format choisi, sont ré-encodées ; les autres gardent l'octet près
            // du serveur.
            let target = this.outputFormat === 'origine' ? null : this.outputFormat;
            // WebP imposé, photo reçue en JPEG : elle reste en JPEG. La recompresser
            // l'alourdit et la dégrade (mesuré par CadoTiles : 499 Mo au lieu de
            // 339 pour une zone Google Satellite). Une tuile portant des isobathes
            // est alors redessinée en JPEG, pour ne pas mêler les formats.
            if (target === 'webp' && raw
                && this._sniffFormat(new Uint8Array(await raw.slice(0, 16).arrayBuffer())) === 'jpg') {
                target = 'jpg';
                this.tileFormat = 'jpg';
            }
            return (drawIso || target) ? this._redraw(raw, drawIso, target) : raw;
        }

        // --- Cas multi-couches ou reprojection Yandex : composition sur canvas ---
        // La fusion de plusieurs images (ou la reprojection Yandex) impose un
        // ré-encodage : il n'existe pas de "format natif" pour une tuile composite.
        const canvas = document.createElement('canvas');
        canvas.width = 256; canvas.height = 256;
        const ctx = canvas.getContext('2d');
        // JPEG ne gère pas la transparence : on pose un fond opaque avant
        // composition pour éviter que les zones vides deviennent noires.
        if (this.composeFormat === 'jpg') {
            ctx.fillStyle = TILE_BG;
            ctx.fillRect(0, 0, 256, 256);
        }
        let hasContent = false;
        for (const layer of this.layerConfig.layers) {
            const ok = layer.type === 'yandex'
                ? await this._drawYandexLayer(canvas, ctx, layer, tile, stats)
                : layer.type === 'arcgis-cache'
                ? await agcDrawTile(layer, ctx, tile.z, tile.x, tile.y, 0, 0, this._agcLoad ??= agcImageCache(256))
                : await this.fetchAndDrawLayer(this._layerUrl(layer, tile), canvas, ctx, stats);
            if (ok) hasContent = true;
        }
        const drawIso = await isoPromise;
        if (drawIso) { drawIso(ctx); hasContent = true; }
        if (!hasContent) return null;
        return encodeTileBlob(canvas, this.composeFormat, { quality: TILE_QUALITY });
    }

    // Redessine une tuile passthrough — pour y superposer les isobathes
    // (drawIso), et/ou la ranger au format choisi (target). Sans format imposé,
    // elle garde le sien (JPEG, PNG ou WebP), pour ne pas mêler les formats dans
    // le fichier. Une tuile venue en PNG (carte, textes) passe en WebP SANS
    // perte ; une photo, avec perte. Sans tuile de fond (mer vide chez certains
    // serveurs), les lignes sont posées sur un fond blanc (JPEG) ou transparent.
    async _redraw(raw, drawIso, target = null) {
        let src = this.tileFormat || 'png';
        let bitmap = null;
        if (raw) {
            src = this._sniffFormat(new Uint8Array(await raw.slice(0, 16).arrayBuffer())) || src;
            if (!drawIso && src === target) return raw;   // déjà au bon format : intacte
            try { bitmap = await createImageBitmap(raw); }
            catch { return raw; }                     // image illisible : la tuile reste telle quelle
        } else if (!drawIso) {
            return null;
        }
        const fmt = target || src;
        const canvas = document.createElement('canvas');
        canvas.width = 256; canvas.height = 256;
        const ctx = canvas.getContext('2d');
        if (fmt === 'jpg') { ctx.fillStyle = TILE_BG; ctx.fillRect(0, 0, 256, 256); }
        if (bitmap) { ctx.drawImage(bitmap, 0, 0, 256, 256); bitmap.close?.(); }
        drawIso?.(ctx);
        return encodeTileBlob(canvas, fmt, { lossless: src === 'png', quality: TILE_QUALITY });
    }

    // Références des isobathes, écrites avant le COMMIT (les sources réellement
    // jointes ne sont connues qu'à la fin). Mêmes clés que tools/bathy_mbtiles.py.
    _insertIsobathMetadata() {
        // Rien n'est annoncé si aucune ligne n'a pu être tracée (zone hors
        // couverture, service injoignable) : le bilan du job le dit à la place.
        if (!this.isobaths || !this.isoState.stats.withLines) return;
        const put = (k, v) => this.db.run("INSERT INTO metadata VALUES (?, ?)", [k, v]);
        const datum = isobathDatum(this.isobaths);
        const sources = [...this.isoState.stats.sources]
            .map(v => v === 'wms' ? 'IGN RGE ALTI 1 m (WMS)' : 'IGN RGE ALTI HIGHRES (WMTS)').join(', ');
        put('bathy_reference', datum === 0 ? 'IGN69' : 'ZH');
        if (datum !== 0) put('bathy_zh_sous_ign69', String(-datum));
        put('bathy_intervalle', String(this.isobaths.finestStep));
        put('bathy_sources', sources || 'aucune');
        put('description', `Isobathes (m) ${isobathReferenceText(this.isobaths)} ; `
            + `équidistance ${isobathDepthText(this.isobaths.finestStep)} m aux grands zooms, élargie aux petits.`);
        put('attribution', 'Isobathes : © IGN RGE ALTI® (lidar Litto3D® IGN-SHOM)');
    }

    // Télécharge une tuile et renvoie le blob brut, sans la décoder ni la
    // ré-encoder. Détecte le format réel (une fois par job) pour les métadonnées.
    // Reprises d'une tuile refusée ou sans réponse (fetchExportTile, utilities.js).
    async _fetchRawTile(url, detectBaseFormat = true, stats = this.tileStats) {
        try {
            const blob = await fetchExportTile(url, { stats, offshore: stats?.tileBounds });
            if (!blob) return null;
            const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
            const sniffed = this._sniffFormat(head);
            // Rejette les réponses non-image (erreurs XML/HTML renvoyées en HTTP 200)
            if (!sniffed && !(blob.type || '').startsWith('image/')) return null;
            // La métadonnée `format` d'un MBTiles ne décrit que la table `tiles`.
            // Les tuiles Terrarium de `terrain_tiles` sont toujours du PNG et ne
            // doivent pas l'influencer.
            if (detectBaseFormat && this.tileFormat === null) this.tileFormat = sniffed || 'jpg';
            return blob;
        } catch {
            return null;
        }
    }

    // Identifie le format d'image d'après la signature binaire (magic bytes).
    _sniffFormat(b) {
        if (b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
        if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'png';
        if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
            b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
        return null;
    }

    // Insère le format réel des tuiles dans les métadonnées (avant COMMIT).
    _insertFormatMetadata() {
        this.db.run("INSERT INTO metadata VALUES (?, ?)", ["format", this.tileFormat || 'jpg']);
    }

    async processQueue() {
        const CONCURRENCY = 6;
        const tiles = [...this.tileGenerator()];  // on matérialise pour pouvoir gérer la pause

        let queue = tiles, i = 0, retrying = false;
        this.storedTiles = 0;
        const writeTile = async (tile, blob) => {
            const tmsY = (1 << tile.z) - 1 - tile.y;
            if (this.useOPFS) {
                // Préfixe obligatoire : fond et MNT peuvent désormais porter la
                // même clé z/x/y, il leur faut deux noms de fichier distincts.
                const kind = tile.mnt ? 'm' : 'b';
                const fh = await this.opfsDir.getFileHandle(`${kind}_${tile.z}_${tile.x}_${tmsY}`, { create: true });
                const w = await fh.createWritable();
                await w.write(blob);
                await w.close();
            } else {
                const u8 = new Uint8Array(await blob.arrayBuffer());
                const table = tile.mnt ? 'terrain_tiles' : 'tiles';
                this.db.run(`INSERT INTO ${table} VALUES (?, ?, ?, ?)`, [tile.z, tile.x, tmsY, u8]);
            }
            this.storedTiles++;
        };

        // Pool de CONCURRENCY workers qui piochent dans la liste de tuiles
        const worker = async () => {
            while (true) {
                if (this.isCancelled) return;

                // Pause : on attend sans consommer de slot
                while (this.status === 'paused' && !this.isCancelled) {
                    await new Promise(r => setTimeout(r, 300));
                }
                if (this.isCancelled) return;

                const idx = i++;
                if (idx >= queue.length) return;

                const tile = queue[idx];
                const step = tile.mnt ? 'mnt' : `z${tile.z}`;
                if (!retrying) this.steps.start(step);
                try {
                    const blob = await this._processTile(tile);
                    if (blob) await writeTile(tile, blob);
                } catch (err) {
                    console.warn(`Failed tile ${tile.z}/${tile.x}/${tile.y}`, err);
                }

                if (retrying) continue;   // déjà comptées au premier passage
                this.processedTiles++;
                this.steps.advance(step);
                if (this.processedTiles % CONCURRENCY === 0) {
                    this.updateUI();
                    await new Promise(r => setTimeout(r, 0)); // cède la main au rendu
                }
            }
        };

        // Lance CONCURRENCY workers en parallèle, attend qu'ils aient tous fini
        await Promise.all(Array.from({ length: CONCURRENCY }, worker));

        // Tuiles perdues malgré les reprises : l'utilisateur choisit — réessayer
        // (autant de fois que voulu), continuer sans elles (en pleine mer, un
        // serveur répond parfois par une erreur là où il n'a rien), ou annuler.
        while (this.lostTiles.length && !this.isCancelled) {
            const choice = await this._askLostTiles(this.lostTiles.length, queue === tiles ? tiles.length : null);
            if (choice === 'cancel') { this.cancel(); return; }
            if (choice === 'continue') {
                this.acceptedTileCount = (this.acceptedTileCount || 0) + this.lostTiles.length;
                this.lostTiles.forEach(l => l.urls.forEach(u => this.tileStats.accepted.add(u)));
                this.lostTiles = [];
                break;
            }
            const again = this.lostTiles;
            this.lostTiles = [];
            again.forEach(l => l.urls.forEach(u => this.tileStats.failed.delete(u)));
            queue = again.map(l => l.tile); i = 0; retrying = true;
            await Promise.all(Array.from({ length: CONCURRENCY }, worker));
        }

        if (!this.isCancelled) {
            this.steps.start('asm');
            if (this.useOPFS) {
                await this.assembleFromOPFS();
            } else {
                await this._writeOffline();
                this._insertFormatMetadata();
                this._insertIsobathMetadata();
                this.db.run("COMMIT;");
                this.finish();
            }
        }
    }

    async assembleFromOPFS() {
        // Phase 2 : lecture OPFS → sql-wasm → export
        this.steps.setTotal('asm', this.storedTiles);
        await this._initDb();
        this.db.run("BEGIN TRANSACTION;");

        let count = 0;
        for await (const [name, handle] of this.opfsDir.entries()) {
            if (handle.kind !== 'file') continue;
            const parts = name.split('_');
            // b_z_x_tmsY = fond ; m_z_x_tmsY = relief. Aucun nom de l'ancien
            // format n'est attendu ici : le dossier OPFS est recréé au début de
            // chaque job.
            const kind = parts[0];
            const z = parseInt(parts[1]), x = parseInt(parts[2]), tmsY = parseInt(parts[3]);
            const file = await handle.getFile();
            const u8 = new Uint8Array(await file.arrayBuffer());
            const table = kind === 'm' ? 'terrain_tiles' : 'tiles';
            this.db.run(`INSERT INTO ${table} VALUES (?, ?, ?, ?)`, [z, x, tmsY, u8]);
            this.steps.advance('asm');
            count++;
            if (count % 100 === 0) await new Promise(r => setTimeout(r, 0));
        }

        await this._writeOffline();
        this._insertFormatMetadata();
        this._insertIsobathMetadata();
        this.db.run("COMMIT;");

        // Nettoyage OPFS
        try {
            const root = await navigator.storage.getDirectory();
            await root.removeEntry(`mbtiles_job_${this.id}`, { recursive: true });
        } catch {}
        this.opfsDir = null;

        this.finish();
    }

    // Le point est-il dans la zone du fichier ? Emprise, puis polygone ou couloir.
    _inside(lat, lon) {
        const b = this.bounds;
        if (lat < b.getSouth() || lat > b.getNorth() || lon < b.getWest() || lon > b.getEast()) return false;
        if (!this.zone) return true;
        const [x, y] = ftmLonLatToMerc(lon, lat);
        return this.zone.polys.some(poly => {
            let inside = false;
            for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
                const [xi, yi] = poly[i], [xj, yj] = poly[j];
                if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
            }
            return inside;
        });
    }

    // Adresses et lieux d'une part, réseau routier de l'autre (offlineData.js).
    // Un échec n'arrête pas le fichier : la carte est faite, l'étape dit ce qui
    // manque, et l'autre part est gardée.
    async _collectOffline() {
        const b = this.bounds, bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
        const part = async (id, opts) => {
            this.steps.start(id);
            try {
                const data = await collectOfflineData({ ...this.offline, ...opts }, {
                    bbox, inside: (lat, lon) => this._inside(lat, lon), signal: this.offlineAbort.signal,
                    note: (_, text) => this.steps.setNote(id, text),
                });
                this.offlineReport.push(...data.warnings);
                this.steps.setNote(id, 'prêt, écrit à l’assemblage');
                return data;
            } catch (e) {
                if (e.name !== 'AbortError') {
                    this.offlineReport.push(`${id === 'roads' ? 'Réseau routier' : 'Adresses et lieux'} non inclus : ${e.message}.`);
                    this.steps.failStep(id, e.message);
                }
                return null;
            }
        };
        const [addr, roads] = await Promise.all([
            this.offline.addresses || this.offline.places ? part('addr', { roads: false }) : null,
            this.offline.roads ? part('roads', { addresses: false, places: false }) : null,
        ]);
        return { addr, roads: roads?.roads || null };
    }

    async _writeOffline() {
        if (!this.offlineData) return;
        const { addr, roads } = (await this.offlineData) || {};
        if (this.isCancelled) return;
        const sql = { exec: q => this.db.run(q), insert: q => { const st = this.db.prepare(q); return p => { st.run(p); }; } };
        const date = new Date().toISOString().slice(0, 10), num = n => n.toLocaleString('fr-FR');
        const credits = [];
        if (addr) {
            const n = writeAddressIndex(sql, { addresses: addr.addresses, places: addr.places, source: addr.addrSource, date,
                inside: (lat, lon) => this._inside(lat, lon) });
            const plural = (k, one, many) => `${num(k)} ${k > 1 ? many : one}`;
            this.steps.finish('addr', `${plural(n.addresses, 'adresse', 'adresses')}, ${plural(n.places, 'lieu', 'lieux')}`);
            if (this.offline.addresses && !n.addresses) this.offlineReport.push('Aucune adresse trouvée dans la zone.');
            credits.push(...addr.addrSource.split(' ; '));
        }
        if (roads) {
            const n = writeRoadGraph(sql, roads, { source: '© contributeurs OpenStreetMap (ODbL)', date });
            this.steps.finish('roads', `${num(n.edges)} tronçons`);
            if (!n.edges) this.offlineReport.push('Aucune voie trouvée dans la zone : pas d’itinéraire hors ligne.');
            credits.push('© contributeurs OpenStreetMap (ODbL)');
        }
        // Les sources des données ajoutées, à citer avec le fichier (licences).
        const unique = [...new Set(credits.filter(Boolean))];
        if (unique.length) this.db.run("INSERT INTO metadata VALUES (?, ?)", ['offline_attribution', unique.join(' ; ')]);
    }

    // Reprises d'une tuile refusée ou sans réponse (loadExportTile, utilities.js).
    async fetchAndDrawLayer(url, canvas, ctx, stats = this.tileStats) {
        const img = await loadExportTile(url, { stats, offshore: stats?.tileBounds });
        if (img) ctx.drawImage(img, 0, 0, 256, 256);
        return !!img;
    }

    finish() {
        try {
            const data = this.db.export();
            this.db.close();
            this.db = null;
            this.status = 'done';
            this.updateUI();
            this.steps.finish('asm', `${(data.length / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`);

            const fname = `${this.filename}.mbtiles`;

            const container = document.getElementById(`job-${this.id}`);
            const btnContainer = container.querySelector('.btn-action-container');
            btnContainer.innerHTML = '';

            const doSave = async () => {
                if (window.showSaveFilePicker) {
                    try {
                        const fh = await window.showSaveFilePicker({
                            suggestedName: fname,
                            types: [{ description: 'MBTiles', accept: { 'application/x-sqlite3': ['.mbtiles'] } }]
                        });
                        const w = await fh.createWritable();
                        await w.write(data);
                        await w.close();
                        return;
                    } catch (e) {
                        if (e.name === 'AbortError') return; // annulé par l'utilisateur
                        // fallback si showSaveFilePicker échoue pour une autre raison
                    }
                }
                // Fallback : lien de téléchargement classique
                const blob = new Blob([data], { type: 'application/x-sqlite3' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url; a.download = fname; a.click();
                setTimeout(() => URL.revokeObjectURL(url), 10000);
            };

            const lost = exportTileCounts(this.tileStats);
            if (lost.failed) {
                const note = document.createElement('p');
                note.className = "mt-1 text-xs font-semibold text-orange-600 dark:text-orange-400";
                note.textContent = `${lost.failed} tuile${lost.failed > 1 ? 's' : ''} sur ${lost.requested} n'${lost.failed > 1 ? 'ont' : 'a'} pas pu être téléchargée${lost.failed > 1 ? 's' : ''} malgré plusieurs tentatives (serveur saturé) : elle${lost.failed > 1 ? 's manquent' : ' manque'} au fichier. Relancez le travail dans quelques instants pour une carte complète.`;
                container.appendChild(note);
            }
            if (this.offshoreTileCount) {
                const n = this.offshoreTileCount;
                const note = document.createElement('p');
                note.className = "mt-1 text-xs text-gray-600 dark:text-gray-300";
                note.textContent = `${n} tuile${n > 1 ? 's' : ''} en mer, à plus de ${OFFSHORE_SKIP_KM} km des côtes, non servie${n > 1 ? 's' : ''} : laissée${n > 1 ? 's' : ''} de côté d'office.`;
                container.appendChild(note);
            }
            if (this.acceptedTileCount) {
                const n = this.acceptedTileCount;
                const note = document.createElement('p');
                note.className = "mt-1 text-xs text-gray-600 dark:text-gray-300";
                note.textContent = `${n} tuile${n > 1 ? 's' : ''} laissée${n > 1 ? 's' : ''} de côté à votre demande (non téléchargeable${n > 1 ? 's' : ''}).`;
                container.appendChild(note);
            }

            for (const text of this.offlineReport) {
                const note = document.createElement('p');
                note.className = "mt-1 text-xs font-semibold text-orange-600 dark:text-orange-400";
                note.textContent = text;
                container.appendChild(note);
            }

            if (this.isobaths) {
                const note = document.createElement('p');
                note.className = "mt-1 text-xs text-gray-600 dark:text-gray-300";
                note.textContent = isobathReport(this.isoState);
                container.appendChild(note);
            }

            const dlBtn = document.createElement('button');
            dlBtn.className = "text-green-600 font-bold hover:underline cursor-pointer";
            dlBtn.textContent = "Télécharger";
            dlBtn.onclick = doSave;
            btnContainer.appendChild(dlBtn);

            doSave();

        } catch (err) {
            console.error(err);
            this.status = 'error';
            this.updateUI();
            this.steps.fail('mémoire du navigateur insuffisante');
            const container = document.getElementById(`job-${this.id}`);
            const statusDiv = container.querySelector(`#job-status-${this.id}`);
            statusDiv.textContent = "ERREUR MÉMOIRE";
            alert(`Erreur fatale lors de la création du fichier final :\n${err.message}\n\nLa carte est trop volumineuse pour la mémoire du navigateur.`);
        }

        activeJobs = activeJobs.filter(j => j.id !== this.id);
    }

    togglePause() {
        if (this.status === 'running') {
            this.status = 'paused';
            this.steps.pause();
            document.getElementById(`job-pause-${this.id}`).textContent = "Reprendre";
        } else if (this.status === 'paused') {
            this.status = 'running';
            this.steps.resume();
            document.getElementById(`job-pause-${this.id}`).textContent = "Pause";
        }
        this.updateUI();
    }

    // Choix dans la carte du travail (le travail tourne en arrière-plan : pas de
    // fenêtre qui bloquerait la page). Rend 'retry', 'continue' ou 'cancel'.
    // `askLostTiles.answer` (utilities.js), si posé, répond à la place (essais).
    _askLostTiles(count, total) {
        if (typeof askLostTiles.answer === 'function') {
            const a = askLostTiles.answer(count, { total, job: this.id });
            return Promise.resolve(a?.choice || a);
        }
        const container = document.getElementById(`job-${this.id}`);
        if (!container) return Promise.resolve('continue');
        const previous = this.status;
        this.status = 'attention';
        this.updateUI();
        return new Promise(resolve => {
            const s = count > 1;
            const box = document.createElement('div');
            box.className = 'job-lost-tiles';
            box.innerHTML = `<p class="job-lost-text"></p>
                <p class="job-lost-help">Serveur saturé : réessayez dans un instant. Tuiles qui n'existent pas (en pleine mer, hors de la zone couverte par ce fond) : continuez, elles manqueront au fichier.</p>
                <div class="job-lost-actions">
                    <button type="button" data-choice="cancel" class="lost-btn lost-btn-cancel">Annuler</button>
                    <button type="button" data-choice="continue" class="lost-btn">Continuer sans elles</button>
                    <button type="button" data-choice="retry" class="lost-btn lost-btn-retry">Réessayer</button>
                </div>`;
            box.querySelector('.job-lost-text').textContent = `${count} tuile${s ? 's' : ''}${total ? ` sur ${total}` : ''} n'${s ? 'ont' : 'a'} pas pu être téléchargée${s ? 's' : ''} malgré ${exportTileTiming.tries} tentatives espacées.`;
            box.addEventListener('click', e => {
                const choice = e.target.closest('[data-choice]')?.dataset.choice;
                if (!choice) return;
                box.remove();
                if (choice !== 'cancel') { this.status = previous; this.updateUI(); }
                resolve(choice);
            });
            const steps = container.querySelector('.job-steps');
            if (steps) steps.after(box); else container.appendChild(box);
        });
    }

    cancel() {
        this.isCancelled = true;
        this.isoAbort?.abort();
        this.offlineAbort?.abort();
        this.status = 'cancelled';
        this.steps.cancel();
        this.updateUI();
        const actions = document.querySelector(`#job-${this.id} .btn-action-container`);
        if (actions) actions.textContent = '';
        activeJobs = activeJobs.filter(j => j.id !== this.id);
        // Nettoyage OPFS si utilisé
        if (this.opfsDir) {
            navigator.storage.getDirectory().then(root =>
                root.removeEntry(`mbtiles_job_${this.id}`, { recursive: true }).catch(() => {})
            );
            this.opfsDir = null;
        }
    }
}

async function startMbtilesJob() {
    if (!currentCreatorBounds) {
        alert("Veuillez définir une zone.");
        return;
    }
    const zooms = getSelectedZooms();
    if (zooms.length === 0) {
        alert("Veuillez sélectionner au moins un niveau de zoom.");
        return;
    }

    // Fond et surcouches choisis sur la carte, empilés (fonds.js).
    const layerConfig = fondsConfig();
    let filename = document.getElementById('creator-filename').value.trim();
    if (!filename) filename = `Carte_Offline_${Date.now()}`;
    const includeMnt = document.getElementById('creator-include-mnt')?.checked || false;
    const outputFormat = document.getElementById('creator-tile-format')?.value || 'origine';
    let isobaths = null, offline = null;
    try {
        isobaths = readIsobathOptions('creator');
        if (isobaths) await ensureIsobathModule();
        offline = readOfflineOptions('creator');
    } catch (e) {
        alert(e.message);
        return;
    }
    if (offline?.roads && offlineZoneAreaKm2(creatorBbox()) > OFFLINE_ROADS_MAX_KM2) offline.roads = false;   // refusé à l'écran (updateCreatorOffline)
    if (offline && !offline.addresses && !offline.places && !offline.roads) offline = null;

    const job = new MbtilesJob(jobIdCounter++, currentCreatorBounds, zooms, layerConfig, filename, includeMnt, isobaths, outputFormat, currentCreatorZone, offline);
    activeJobs.push(job);
    job.start();
}

function setupCreatorAddressSearch() {
    const input = document.getElementById('creator-address-search');
    const list = document.getElementById('creator-suggestions');
    let timer;
    input.addEventListener('input', () => {
        if (input.value.length < 3) { list.classList.add('hidden'); return; }
        clearTimeout(timer);
        timer = setTimeout(async () => {
            try {
                list.innerHTML = '';
                const suggestions = await fetchBanAddressSuggestions(input.value, 5);
                suggestions.forEach(item => {
                    const li = createAddressSuggestionItem(item, () => {
                        input.value = item.label;
                        list.classList.add('hidden');
                        creatorMap.flyTo([item.lat, item.lon], 13);
                    }, "px-4 py-2 hover:bg-gray-100 cursor-pointer text-sm dark:text-gray-200 dark:hover:bg-gray-600");
                    list.appendChild(li);
                });
                if (suggestions.length) {
                    list.classList.remove('hidden');
                    return;
                }
            } catch(e){}
            try {
                list.innerHTML = '';
                const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(input.value)}&limit=5`);
                const d = await r.json();
                d.forEach(f => {
                    const li = createAddressSuggestionItem({ label: f.display_name }, () => {
                        input.value = f.display_name;
                        list.classList.add('hidden');
                        creatorMap.flyTo([f.lat, f.lon], 13);
                    }, "px-4 py-2 hover:bg-gray-100 cursor-pointer text-sm dark:text-gray-200 dark:hover:bg-gray-600");
                    list.appendChild(li);
                });
                if (list.children.length > 0) list.classList.remove('hidden');
            } catch(e){}
        }, 300);
    });
    document.addEventListener('click', e => {
        if(!input.contains(e.target) && !list.contains(e.target)) list.classList.add('hidden');
    });
}
