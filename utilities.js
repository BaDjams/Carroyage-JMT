// utilities.js

// --- CONSTANTES PARTAGÉES ---
const TILE_SIZE = 256;
const MAX_ZOOM = 19;
const BAN_LOOKUP_URL = "https://plateforme.adresse.data.gouv.fr/lookup";
const BAN_SEARCH_URL = "https://data.geopf.fr/geocodage/search";

const BAN_STATUS_STYLES = {
    verified: {
        label: "Adresse certifiée",
        fill: "#6a6af4",
        stroke: "#2fc368"
    },
    pending: {
        label: "Adresse en cours de vérification",
        fill: "#6a6af4",
        stroke: "#ADB9C9"
    },
    unverified: {
        label: "Adresse non vérifiée",
        fill: "#E69F00",
        stroke: "#ADB9C9"
    },
    unknown: {
        label: "Statut non disponible",
        fill: "#E69F00",
        stroke: "#ADB9C9"
    }
};

function getBanAddressStatus(lookupData) {
    if (!lookupData) return BAN_STATUS_STYLES.unknown;
    if (lookupData.certifie === true || lookupData.certified === true) {
        return BAN_STATUS_STYLES.verified;
    }

    const sources = Array.isArray(lookupData.sources) ? lookupData.sources : [];
    const hasBalSource = lookupData.sourcePosition === "bal" || sources.includes("bal");
    return hasBalSource ? BAN_STATUS_STYLES.pending : BAN_STATUS_STYLES.unverified;
}

async function enrichBanSuggestion(feature) {
    const properties = feature.properties || {};
    const [lon, lat] = feature.geometry?.coordinates || [];
    const item = {
        label: properties.label,
        lat,
        lon,
        banId: properties.id,
        status: BAN_STATUS_STYLES.unknown
    };

    if (!item.banId) return item;

    try {
        const response = await fetch(`${BAN_LOOKUP_URL}/${encodeURIComponent(item.banId)}`);
        if (response.ok) {
            item.status = getBanAddressStatus(await response.json());
        }
    } catch (error) {
        console.warn("Statut BAN non disponible:", error);
    }

    return item;
}

async function fetchBanAddressSuggestions(query, limit = 5) {
    const response = await fetch(`${BAN_SEARCH_URL}?q=${encodeURIComponent(query)}&limit=${limit}`);
    const data = await response.json();
    if (!data.features?.length) return [];
    return Promise.all(data.features.map(enrichBanSuggestion));
}

function createAddressSuggestionItem(item, onSelect, className = "") {
    const li = document.createElement("li");
    if (className) li.className = className;

    const label = document.createElement("span");
    label.className = "address-suggestion-label";
    label.textContent = item.label;
    li.appendChild(label);

    if (item.status) {
        const marker = document.createElement("span");
        marker.className = "ban-status-marker";
        marker.style.backgroundColor = item.status.fill;
        marker.style.borderColor = item.status.stroke;
        marker.title = item.status.label;
        marker.setAttribute("aria-label", item.status.label);
        li.appendChild(marker);
    }

    li.addEventListener("click", () => onSelect(item));
    return li;
}
const R = 6378137; // Rayon de la Terre en mètres

// --- FONCTIONS MATHÉMATIQUES ET DE CONVERSION ---
const toRad = deg => deg * Math.PI / 180;
const toDeg = rad => rad * 180 / Math.PI;

function letterToNumber(str) {
    if (!str || typeof str !== 'string') return 0;
    if (str.startsWith('-')) return -letterToNumber(str.substring(1));
    return str.toUpperCase().split('').reduce((acc, char) => acc * 26 + char.charCodeAt(0) - 64, 0);
}

function numberToLetter(num) {
    if (num < 0) return '-' + numberToLetter(-num);
    if (num === 0) return '';
    let letter = '';
    let tempNum = num;
    while (tempNum > 0) {
        const remainder = (tempNum - 1) % 26;
        letter = String.fromCharCode(65 + remainder) + letter;
        tempNum = Math.floor((tempNum - 1) / 26);
    }
    return letter;
}


// --- LOGIQUE DE GRILLE PARTAGÉE ---
function generateIndices(start, end) {
    const indices = [];
    if (start <= end) {
        for (let i = start; i <= end; i++) { if (i !== 0) indices.push(i); }
    } else {
        for (let i = start; i >= end; i--) { if (i !== 0) indices.push(i); }
    }
    return indices;
}

const getOffsetInCells = (n) => {
    if (n > 0) return n - 1;
    return n;
};

const getNextIndex = (n) => (n === -1 ? 1 : n + 1);

// Position du point de référence d'une grille « centre », en cases depuis A1 (avant
// rotation) : le milieu des bornes — une grille paire est centrée sur une
// intersection, une impaire sur le milieu de la case médiane. Une grille complétée
// d'un seul côté (lignes ajoutées ou retirées dans CadoTour) garde son A1 et son
// centre de rotation : `centerShift` { cols, rows }, en demi-cases, dit alors de
// combien le centre s'écarte du milieu des nouvelles bornes. Seule source de cette
// position : calculateGridData et imagetoprint.js l'emploient tous deux, et CadoTour
// fait le même calcul (centerOffsetCells, carroyage.js).
function gridCenterOffsetCells(config) {
    const middle = (start, end) => {
        const indices = generateIndices(start, end);
        const n = indices.length;
        const startOffset = getOffsetInCells(indices[0]);
        return n % 2 === 0 ? startOffset + n / 2 : startOffset + Math.floor(n / 2) + 0.5;
    };
    const shift = config.centerShift || {};
    return {
        col: middle(letterToNumber(String(config.startCol)), letterToNumber(String(config.endCol))) + (Number(shift.cols) || 0) / 2,
        row: middle(Number(config.startRow), Number(config.endRow)) + (Number(shift.rows) || 0) / 2,
    };
}

function calculateAndRotatePoint(colNumber, rowNumber, config, a1Lat, a1Lon) {
    const metersToLatDegrees = (meters) => meters / 111320;
    const metersToLonDegrees = (meters, lat) => meters / (111320 * Math.cos(toRad(lat)));

    const xOffsetMeters = (colNumber > 0 ? colNumber - 1 : colNumber) * config.scale;
    const yOffsetMeters = (rowNumber > 0 ? rowNumber - 1 : rowNumber) * config.scale;

    const finalYOffset = config.letteringDirection === 'ascending' ? yOffsetMeters : -yOffsetMeters;

    // Utiliser config.latitude (centre de la grille) comme référence de correction cosinus.
    // a1Lat varie selon le sens (sud en ascendant, nord en descendant), ce qui provoquerait
    // un écart de largeur entre les deux modes si on l'utilisait comme référence.
    const cosRefLat = (config && config.latitude != null) ? config.latitude : a1Lat;
    const unrotatedLon = a1Lon + metersToLonDegrees(xOffsetMeters, cosRefLat);
    const unrotatedLat = a1Lat + metersToLatDegrees(finalYOffset);

    if (config.deviation === 0 || !config.deviation) {
        return [unrotatedLon, unrotatedLat];
    }

    const pivotLon = config.longitude;
    const pivotLat = config.latitude;
    const deviationRad = -toRad(config.deviation);

    const cartesianX = (unrotatedLon - pivotLon) * 111320 * Math.cos(toRad(pivotLat));
    const cartesianY = (unrotatedLat - pivotLat) * 111320;

    const rotatedX = cartesianX * Math.cos(deviationRad) - cartesianY * Math.sin(deviationRad);
    const rotatedY = cartesianX * Math.sin(deviationRad) + cartesianY * Math.cos(deviationRad);

    const finalLon = pivotLon + metersToLonDegrees(rotatedX, pivotLat);
    const finalLat = pivotLat + metersToLatDegrees(rotatedY);

    return [finalLon, finalLat];
}


// --- FONCTIONS D'INTERFACE UTILISATEUR (UI) ---
function downloadFile(blob, fileName) {
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
}

// --- CHARGEMENT A LA DEMANDE DES MODULES LOURDS ---
const _lazyScriptPromises = {};

function loadScriptOnce(src) {
    if (_lazyScriptPromises[src]) return _lazyScriptPromises[src];
    _lazyScriptPromises[src] = new Promise((resolve, reject) => {
        const existing = document.querySelector(`script[src="${src}"]`);
        if (existing) {
            if (existing.dataset.loaded === 'true') return resolve();
            existing.addEventListener('load', () => resolve(), { once: true });
            existing.addEventListener('error', () => reject(new Error(`Impossible de charger ${src}`)), { once: true });
            return;
        }

        const script = document.createElement('script');
        script.src = src;
        script.defer = true;
        script.dataset.loaded = 'true';
        script.onload = () => resolve();
        script.onerror = () => reject(new Error(`Impossible de charger ${src}`));
        document.head.appendChild(script);
    });
    return _lazyScriptPromises[src];
}

async function ensureSqlJs() {
    if (typeof window.initSqlJs !== 'function') {
        await loadScriptOnce('sql-wasm.js');
    }
    if (typeof window.initSqlJs !== 'function') {
        throw new Error("SQL.js n'a pas pu etre charge.");
    }
}

async function ensureJSZip() {
    if (typeof window.JSZip !== 'function') {
        await loadScriptOnce('jszip.min.js');
    }
    if (typeof window.JSZip !== 'function') {
        throw new Error("JSZip n'a pas pu etre charge.");
    }
}

async function ensureIconsCatalog() {
    if (typeof window.ICON_CATALOG === 'undefined' && typeof ICON_CATALOG === 'undefined') {
        await loadScriptOnce('icons-catalog.js');
    }
}

async function ensureMbtilesOverlayModule() {
    await ensureSqlJs();
    if (typeof window.generateMbtilesProcess !== 'function' && typeof generateMbtilesProcess !== 'function') {
        await loadScriptOnce('carroyageToMbtiles.js');
    }
    if (typeof window.generateMbtilesProcess !== 'function' && typeof generateMbtilesProcess !== 'function') {
        throw new Error("Module MBTiles manquant (carroyageToMbtiles.js).");
    }
}

async function ensureMbtilesCreatorModule() {
    await ensureSqlJs();
    if (typeof window.initCreatorMode !== 'function') {
        // Calculs de zone (polygone, couloir d'une trace), partagés avec
        // « Générer depuis un fichier ».
        await loadScriptOnce('fileToMbtilesCore.js');
        await loadScriptOnce('mbtilesCreator.js');
    }
    if (typeof window.initCreatorMode !== 'function') {
        throw new Error("Module createur MBTiles manquant (mbtilesCreator.js).");
    }
}

// « Générer depuis un fichier » (PDF, GeoTIFF → MBTiles) : fileToMbtilesCore.js
// et fileToMbtiles.js, chargés au premier clic ; pdf.js, geotiff.js et proj4 le
// sont ensuite à l'ouverture d'un fichier qui en a besoin.
async function ensureFileToMbtilesModule() {
    await ensureSqlJs();
    if (typeof window.openFileToMbtiles !== 'function') {
        await loadScriptOnce('fileToMbtilesCore.js');
        await loadScriptOnce('fileToMbtiles.js');
    }
    if (typeof window.openFileToMbtiles !== 'function') {
        throw new Error("Module « Générer depuis un fichier » manquant (fileToMbtiles.js).");
    }
}

// Module des isobathes (isobathes.js), chargé au premier export qui les demande.
async function ensureIsobathModule() {
    if (typeof window.isobathTile !== 'function') {
        await loadScriptOnce('isobathes.js');
    }
    if (typeof window.isobathTile !== 'function') {
        throw new Error("Module des lignes de profondeur manquant (isobathes.js).");
    }
}

// --- Option « Ajouter les lignes de profondeur aquatiques » ------------------
// Proposée dans les trois modes, avec le même bloc : la case propre au mode,
// puis l'équidistance et le zéro hydrographique, partagés entre les modes et
// retenus d'une visite à l'autre (simple confort : tout marche sans stockage).

const ISOBATH_OPTION_PREFIXES = [];
const ISOBATH_STORAGE_KEY = 'isobathOptions';

function _isobathStored() {
    try { return JSON.parse(localStorage.getItem(ISOBATH_STORAGE_KEY) || '{}') || {}; } catch { return {}; }
}

function _isobathStore(values) {
    try { localStorage.setItem(ISOBATH_STORAGE_KEY, JSON.stringify(values)); } catch { /* navigation privée */ }
}

// Lit le zéro hydrographique saisi : null si vide, un nombre de mètres (positif,
// compté sous le zéro NGF) s'il est valable, NaN sinon. La virgule décimale est
// acceptée, le signe indifférent : le zéro hydrographique est toujours sous le
// zéro NGF.
function parseChartDatum(text) {
    const t = String(text ?? '').trim().replace(',', '.');
    if (!t) return null;
    const v = Math.abs(Number(t));
    return Number.isFinite(v) && v > 0 && v <= 15 ? v : NaN;
}

function renderIsobathOptions(slotId, prefix) {
    const slot = document.getElementById(slotId);
    if (!slot) return;
    slot.innerHTML = `
        <div class="flex items-start gap-2">
            <input type="checkbox" id="${prefix}-iso" class="mt-1">
            <label for="${prefix}-iso" class="text-sm text-gray-700 dark:text-gray-300">
                <span class="font-bold">Ajouter les lignes de profondeur aquatiques</span> —
                isobathes calculées pour la zone à partir de l'altimétrie IGN (RGE ALTI® au pas
                de 1 m, qui intègre le lidar bathymétrique Litto3D® près des côtes). Connexion requise.
            </label>
        </div>
        <div id="${prefix}-iso-options" class="hidden mt-2 ml-6 space-y-2 text-sm text-gray-700 dark:text-gray-300">
            <div class="flex flex-wrap items-center gap-2">
                <label for="${prefix}-iso-step">Équidistance la plus fine :</label>
                <select id="${prefix}-iso-step" class="input-field px-2 py-1 border rounded dark:bg-gray-700 dark:text-white">
                    <option value="1">1 m</option>
                    <option value="2.5">2,5 m</option>
                    <option value="5">5 m</option>
                    <option value="10">10 m</option>
                </select>
                <span class="text-xs text-gray-500">élargie d'office aux petites échelles, pour rester lisible</span>
            </div>
            <div class="flex flex-wrap items-center gap-2">
                <label for="${prefix}-iso-zh">Zéro hydrographique local :</label>
                <input id="${prefix}-iso-zh" type="text" inputmode="decimal" placeholder="ex. 4,5"
                    class="input-field w-24 px-2 py-1 border rounded dark:bg-gray-700 dark:text-white">
                <span>m sous le zéro NGF-IGN69 (facultatif)</span>
            </div>
            <p id="${prefix}-iso-ref" class="text-xs font-bold"></p>
            <p id="${prefix}-iso-report" class="text-xs hidden"></p>
            <p class="text-xs text-gray-500">
                L'écart entre le zéro NGF et le zéro hydrographique des cartes marines est donné, port
                par port, par les Références Altimétriques Maritimes (RAM) du SHOM. Il dépasse plusieurs
                mètres en Manche et en Atlantique.
                Couverture : le lidar bathymétrique ne s'étend qu'à quelques kilomètres des côtes
                françaises (métropole et outre-mer). Au large, hors de la France et sur les lacs, dont
                le MNT ne porte que la surface, aucune ligne n'est tracée.
            </p>
        </div>`;

    const box = document.getElementById(`${prefix}-iso`);
    const options = document.getElementById(`${prefix}-iso-options`);
    const step = document.getElementById(`${prefix}-iso-step`);
    const zh = document.getElementById(`${prefix}-iso-zh`);
    const stored = _isobathStored();
    if (stored.step && step.querySelector(`option[value="${stored.step}"]`)) step.value = stored.step;
    if (typeof stored.zh === 'string') zh.value = stored.zh;
    ISOBATH_OPTION_PREFIXES.push(prefix);

    box.addEventListener('change', () => options.classList.toggle('hidden', !box.checked));
    // Mêmes valeurs dans les trois modes : la zone de travail est souvent la même.
    const share = () => {
        _isobathStore({ step: step.value, zh: zh.value });
        for (const p of ISOBATH_OPTION_PREFIXES) {
            if (p === prefix) continue;
            const s = document.getElementById(`${p}-iso-step`), z = document.getElementById(`${p}-iso-zh`);
            if (s) s.value = step.value;
            if (z) z.value = zh.value;
            _isobathShowReference(p);
        }
        _isobathShowReference(prefix);
    };
    step.addEventListener('change', share);
    zh.addEventListener('input', share);
    _isobathShowReference(prefix);
}

// Rappelle sous le champ à quel zéro les profondeurs seront comptées.
function _isobathShowReference(prefix) {
    const zh = document.getElementById(`${prefix}-iso-zh`);
    const out = document.getElementById(`${prefix}-iso-ref`);
    if (!zh || !out) return;
    const v = parseChartDatum(zh.value);
    out.classList.remove('text-red-600', 'text-amber-700', 'text-green-700');
    if (v === null) {
        out.textContent = "Profondeurs comptées sous le zéro NGF (niveau moyen approché), pas sous le zéro des cartes marines.";
        out.classList.add('text-amber-700');
    } else if (Number.isNaN(v)) {
        out.textContent = "Valeur non comprise : saisir un nombre de mètres, par exemple 4,5.";
        out.classList.add('text-red-600');
    } else {
        out.textContent = `Profondeurs comptées sous le zéro hydrographique, pris à ${String(v).replace('.', ',')} m sous le zéro NGF.`;
        out.classList.add('text-green-700');
    }
}

// Bilan du dernier export, sous les options du mode : sources jointes, volume
// lu, ou raison de l'absence de lignes. Un échec complet passe aussi par la
// zone d'erreur, puisque l'utilisateur a demandé des lignes qu'il n'a pas.
function showIsobathReport(prefix, summary) {
    const out = document.getElementById(`${prefix}-iso-report`);
    if (!summary) return;
    const failed = summary.status === 'failed';
    if (out) {
        out.textContent = summary.report || '';
        out.classList.remove('hidden', 'text-red-600', 'text-amber-700', 'text-gray-600');
        out.classList.add(failed ? 'text-red-600' : (summary.lines ? 'text-gray-600' : 'text-amber-700'));
    }
    if (failed) showError(`Image produite sans lignes de profondeur. ${summary.report || ''}`);
}

// Réglages de l'export, ou null si la case n'est pas cochée. Lève une erreur si
// le zéro hydrographique saisi est illisible : mieux vaut ne rien exporter que
// des profondeurs rapportées au mauvais zéro.
function readIsobathOptions(prefix) {
    const box = document.getElementById(`${prefix}-iso`);
    if (!box || !box.checked) return null;
    const step = Number(document.getElementById(`${prefix}-iso-step`)?.value) || 1;
    const zh = parseChartDatum(document.getElementById(`${prefix}-iso-zh`)?.value);
    if (Number.isNaN(zh)) {
        throw new Error("Lignes de profondeur : le zéro hydrographique saisi n'est pas un nombre de mètres valable (ex. 4,5). Corrigez-le ou videz le champ.");
    }
    return { finestStep: step, chartDatumBelowNgf: zh };
}

// =======================================================================
// TUILES DES EXPORTS : reprises et bilan
// =======================================================================
// Un serveur chargé (le WMTS de l'IGN surtout) refuse ou laisse sans réponse une
// partie des tuiles quand un export en demande des centaines d'affilée. Chargée
// une seule fois, une tuile refusée laissait un carré blanc dans l'image, sans
// que rien ne le dise. Chaque tuile est désormais retentée, après une pause qui
// s'allonge ; toutes les demandes marquent cette pause ensemble (le serveur qui
// refuse veut qu'on ralentisse). Une tuile qui n'existe pas (404 : hors de la
// couverture du fond) n'est pas retentée : elle est vide, sans erreur.
const EXPORT_TILE_TRIES = 6;                              // 1 essai + 5 reprises
const EXPORT_TILE_TIMEOUT_MS = 20000;                     // sans réponse : on retente
const EXPORT_TILE_PAUSES_MS = [500, 1500, 3000, 5000, 8000];
// Réponses définitives : tuile absente (hors couverture, ou hors de la grille du
// service : 400 au WMTS de l'IGN), ou accès refusé (clé absente ou expirée).
const EXPORT_TILE_ABSENT = new Set([204, 400, 404, 410]);
const EXPORT_TILE_DENIED = new Set([401, 403]);

let _exportTilePauseUntil = 0;
let _exportTileStats = null;
// Essais réels du navigateur, remplaçables par les tests (délais raccourcis).
const exportTileTiming = { pauses: EXPORT_TILE_PAUSES_MS, timeout: EXPORT_TILE_TIMEOUT_MS, tries: EXPORT_TILE_TRIES };

const _sleep = ms => new Promise(r => setTimeout(r, ms));

// Ouvre le bilan d'un export : tuiles demandées, et celles perdues malgré les reprises.
// Tuiles comptées une fois chacune : un export par bandes redemande à son voisin
// une tuile qu'ils se partagent.
// `accepted` : tuiles perdues que l'utilisateur a choisi de laisser vides
// (askLostTiles) — plus redemandées ni signalées pendant cet export ;
// `autoContinue` : « ne plus demander pour cet export ».
function newExportTileStats() {
    return { requested: new Set(), failed: new Set(), accepted: new Set(), offshore: new Set(), retried: 0, autoContinue: false };
}
function beginExportTileStats() {
    _exportTileStats = newExportTileStats();
    return _exportTileStats;
}

// Bilan en nombres : { requested, failed, retried, accepted }. `failed` ne compte
// pas les tuiles laissées vides de l'accord de l'utilisateur (`accepted`).
// `offshore` : tuiles en échec au large, abandonnées d'office (isOffshore) ;
// `accepted` : celles que l'utilisateur a choisi de laisser vides.
function exportTileCounts(s) {
    if (!s) return { requested: 0, failed: 0, retried: 0, accepted: 0, offshore: 0 };
    const failed = [...s.failed].filter(u => !s.accepted.has(u)).length;
    const offshore = s.offshore ? s.offshore.size : 0;
    return { requested: s.requested.size, failed, retried: s.retried, accepted: s.accepted.size - offshore, offshore };
}

// Ferme le bilan et le rend : { requested, failed, retried } en nombres.
function endExportTileStats() {
    const s = _exportTileStats;
    _exportTileStats = null;
    return exportTileCounts(s);
}

// Phrase d'avertissement pour un bilan, ou null si rien n'a manqué.
function exportTileWarning(stats) {
    if (!stats || !stats.failed) return null;
    const n = stats.failed;
    return `Attention : ${n} tuile${n > 1 ? 's' : ''} du fond de carte (sur ${stats.requested}) `
        + `n'${n > 1 ? 'ont' : 'a'} pas pu être téléchargée${n > 1 ? 's' : ''} malgré ${exportTileTiming.tries - 1} nouvelles tentatives : `
        + `l'image présente des carrés blancs. Le serveur est sans doute saturé ; relancez l'export dans quelques instants.`;
}

// Contenu d'une tuile (Blob), ou null si elle est absente ou perdue. Reprises et
// pause commune comme décrit plus haut. La tuile entre au bilan `stats`
// (newExportTileStats : un travail de Créer MBTiles a le sien), sinon à celui de
// l'export en cours ; `count: false` l'en dispense. `offshore` : emprise de la
// tuile ({ west, south, east, north }) ; au premier échec, une tuile au large
// (isOffshore) est abandonnée d'office, sans reprise ni question.
async function fetchExportTile(url, { count = true, stats: own = null, offshore = null } = {}) {
    const stats = own || (count ? _exportTileStats : null);
    if (stats) stats.requested.add(url);
    // Laissée vide de l'accord de l'utilisateur : un bloc voisin ne la redemande pas.
    if (stats?.accepted.has(url)) return null;
    const { tries, timeout, pauses } = exportTileTiming;
    let auLarge = false;
    for (let attempt = 0; attempt < tries; attempt++) {
        const wait = _exportTilePauseUntil - Date.now();
        if (wait > 0) await _sleep(wait);
        let status = 0;
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), timeout) : null;
        try {
            // Une reprise ne doit pas retomber sur une réponse gardée en cache.
            const res = await fetch(url, { mode: 'cors', credentials: 'omit', cache: attempt ? 'no-store' : 'default', signal: ctrl?.signal });
            status = res.status;
            if (res.ok && status !== 204) {
                const blob = await res.blob();
                // Une page d'erreur (XML, HTML) servie en 200 n'est pas une tuile.
                if (blob.size && !/xml|html|json|text/i.test(blob.type || '')) return blob;
            }
        } catch (e) {
            status = 0;   // réseau coupé, délai dépassé, ou serveur sans CORS
        } finally {
            if (timer) clearTimeout(timer);
        }
        if (EXPORT_TILE_ABSENT.has(status)) return null;
        if (EXPORT_TILE_DENIED.has(status)) break;
        // Au large : une seule reprise, après une pause propre à la tuile (un
        // refus passager du serveur ne doit pas trouer une image de la mer qui
        // existe), puis abandon d'office, sans pause commune ni question.
        if (offshore && attempt === 0 && await isOffshore(offshore)) auLarge = true;
        if (auLarge) {
            if (attempt >= OFFSHORE_TRIES - 1) {
                if (stats) { stats.offshore.add(url); stats.accepted.add(url); }
                return null;
            }
            if (stats) stats.retried++;
            await _sleep(pauses[0]);
            continue;
        }
        if (attempt < tries - 1) {
            if (stats) stats.retried++;
            const pause = pauses[Math.min(attempt, pauses.length - 1)] * (0.75 + Math.random() * 0.5);
            _exportTilePauseUntil = Math.max(_exportTilePauseUntil, Date.now() + pause);
        }
    }
    if (stats) stats.failed.add(url);
    return null;
}

// Image décodée d'une tuile (même règles que fetchExportTile), ou null. Lue depuis
// un Blob local : le canevas où on la dessine reste lisible.
async function loadExportTile(url, options) {
    const blob = await fetchExportTile(url, options);
    if (!blob) return null;
    const src = URL.createObjectURL(blob);
    try {
        const img = new Image();
        img.src = src;
        await img.decode();
        return img;
    } catch (e) {
        const stats = options?.stats || (options?.count !== false ? _exportTileStats : null);
        if (stats) stats.failed.add(url);
        return null;
    } finally {
        URL.revokeObjectURL(src);
    }
}

// =======================================================================
// TUILES AU LARGE : abandonnées d'office
// =======================================================================
// En pleine mer, certains serveurs répondent par une erreur là où ils n'ont rien.
// Une tuile qui échoue et se trouve à plus de OFFSHORE_SKIP_KM de toute terre
// n'a droit qu'à une reprise, sans les pauses communes qui ralentiraient tout
// l'export, et n'est pas soumise à l'utilisateur : sa case reste vide. Une tuile de mer qui arrive
// normalement (image satellite de la mer) est gardée : seul l'échec est concerné.
//
// La terre se lit sur les tuiles d'altitude Terrarium (SRTM à terre, bathymétrie
// ETOPO en mer), déjà employées pour le relief de Créer MBTiles. « Au large » :
// tous les points de la tuile élargie de 5 km sont à plus de 10 m sous le niveau
// de la mer — les polders (−7 m au plus bas) et les hauts-fonds restent « près
// des côtes », et leurs tuiles en échec sont soumises à l'utilisateur. Sans ces
// tuiles d'altitude (hors ligne), rien n'est décidé d'office.
const OFFSHORE_SKIP_KM = 5;
const OFFSHORE_DEPTH_M = -10;
const OFFSHORE_TRIES = 2;              // au large : un essai et une reprise
const OFFSHORE_DEM_URL = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png';
const OFFSHORE_DEM_ZOOM = 10;          // pixel de ~100 m en France : les îlots se voient
const OFFSHORE_MAX_DEM_TILES = 36;     // au-delà (tuile d'export immense), on ne décide pas
const _offshoreDem = new Map();        // 'z/x/y' → Promise<{ w, data } | null>

// Altitudes d'une tuile Terrarium (Float32Array 256 × 256), ou null.
function _offshoreDemTile(x, y) {
    const key = `${OFFSHORE_DEM_ZOOM}/${x}/${y}`;
    if (!_offshoreDem.has(key)) {
        if (_offshoreDem.size > 64) _offshoreDem.delete(_offshoreDem.keys().next().value);
        _offshoreDem.set(key, (async () => {
            const url = OFFSHORE_DEM_URL.replace('{z}', OFFSHORE_DEM_ZOOM).replace('{x}', x).replace('{y}', y);
            const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => ctrl.abort(), 10000) : null;
            try {
                const res = await fetch(url, { mode: 'cors', credentials: 'omit', signal: ctrl?.signal });
                if (!res.ok) return null;
                const bmp = await createImageBitmap(await res.blob());
                const c = document.createElement('canvas');
                c.width = bmp.width; c.height = bmp.height;
                const ctx = c.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(bmp, 0, 0);
                const px = ctx.getImageData(0, 0, c.width, c.height).data;
                const data = new Float32Array(c.width * c.height);
                for (let i = 0; i < data.length; i++) data[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
                return { w: c.width, data };
            } catch (e) {
                return null;
            } finally {
                if (timer) clearTimeout(timer);
            }
        })());
    }
    return _offshoreDem.get(key);
}

// Emprise { west, south, east, north } (degrés) d'une tuile Web Mercator.
function tileBoundsLonLat(z, x, y) {
    const n = Math.pow(2, z);
    const lat = t => Math.atan(Math.sinh(Math.PI * (1 - 2 * t / n))) * 180 / Math.PI;
    return { west: x / n * 360 - 180, east: (x + 1) / n * 360 - 180, north: lat(y), south: lat(y + 1) };
}

// true si toute l'emprise, élargie de OFFSHORE_SKIP_KM, est en mer profonde (cf.
// plus haut) ; false dès qu'un point en doute ou que l'altitude manque.
async function isOffshore(bounds) {
    const lat0 = (bounds.north + bounds.south) / 2;
    const dLat = OFFSHORE_SKIP_KM / 111.32;
    const dLon = OFFSHORE_SKIP_KM / (111.32 * Math.max(0.05, Math.cos(lat0 * Math.PI / 180)));
    const b = { west: bounds.west - dLon, east: bounds.east + dLon, south: Math.max(-85, bounds.south - dLat), north: Math.min(85, bounds.north + dLat) };
    const n = Math.pow(2, OFFSHORE_DEM_ZOOM), size = 256;
    const wx = lon => (lon + 180) / 360 * n * size;
    const wy = lat => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n * size; };
    const x0 = wx(b.west), x1 = wx(b.east), y0 = wy(b.north), y1 = wy(b.south);
    const tx0 = Math.floor(x0 / size), tx1 = Math.floor(x1 / size), ty0 = Math.floor(y0 / size), ty1 = Math.floor(y1 / size);
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > OFFSHORE_MAX_DEM_TILES) return false;
    // Un point tous les 2 pixels d'altitude (~200 m), 128 par côté au plus.
    const steps = (a, c) => Math.max(2, Math.min(128, Math.ceil((c - a) / 2)));
    const nx = steps(x0, x1), ny = steps(y0, y1);
    const tiles = new Map();
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
        const t = await _offshoreDemTile(((tx % n) + n) % n, Math.min(n - 1, Math.max(0, ty)));
        if (!t) return false;
        tiles.set(`${tx}/${ty}`, t);
    }
    for (let j = 0; j <= ny; j++) {
        const py = y0 + (y1 - y0) * j / ny;
        for (let i = 0; i <= nx; i++) {
            const px = x0 + (x1 - x0) * i / nx;
            const tx = Math.min(tx1, Math.floor(px / size)), ty = Math.min(ty1, Math.floor(py / size));
            const t = tiles.get(`${tx}/${ty}`);
            const u = Math.min(t.w - 1, Math.floor(px - tx * size)), v = Math.min(t.w - 1, Math.floor(py - ty * size));
            if (!(t.data[v * t.w + u] < OFFSHORE_DEPTH_M)) return false;
        }
    }
    return true;
}

// =======================================================================
// TUILES PERDUES : l'utilisateur choisit
// =======================================================================
// Une tuile qui échoue encore après toutes les reprises n'est pas forcément une
// panne : certains serveurs répondent par une erreur là où ils n'ont rien (en
// pleine mer, hors de leur couverture). L'export s'arrête et demande : réessayer
// ces tuiles, continuer sans elles (cases vides), ou annuler.

class ExportCancelledError extends Error {
    constructor(message = "Export annulé : des tuiles du fond de carte n'ont pas pu être téléchargées.") {
        super(message);
        this.name = 'ExportCancelledError';
    }
}

// Fenêtre de choix. Rend { choice: 'retry' | 'continue' | 'cancel', remember }.
// `remember` : « ne plus demander pour cet export » (continuer d'office).
// `askLostTiles.answer`, si posé, répond à la place de l'utilisateur (essais).
function askLostTiles(count, { layerName = '', total = 0, offerRemember = false } = {}) {
    if (typeof askLostTiles.answer === 'function') return Promise.resolve(askLostTiles.answer(count, { layerName, total }));
    return new Promise(resolve => {
        const s = count > 1;
        const overlay = document.createElement('div');
        overlay.className = 'lost-tiles-dialog';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.innerHTML = `
            <div class="lost-tiles-box">
                <h3>Tuiles non téléchargées</h3>
                <p class="lost-tiles-count"></p>
                <p class="lost-tiles-help">Serveur saturé : réessayez dans un instant. Tuiles qui n'existent pas
                    (en pleine mer, hors de la zone couverte par ce fond) : continuez, leurs cases resteront vides.</p>
                <label class="lost-tiles-remember" hidden><input type="checkbox"> Continuer d'office si d'autres tuiles échouent pendant cet export</label>
                <div class="lost-tiles-actions">
                    <button type="button" data-choice="cancel" class="lost-btn lost-btn-cancel">Annuler</button>
                    <button type="button" data-choice="continue" class="lost-btn">Continuer sans elles</button>
                    <button type="button" data-choice="retry" class="lost-btn lost-btn-retry">Réessayer</button>
                </div>
            </div>`;
        overlay.querySelector('.lost-tiles-count').textContent = `${count} tuile${s ? 's' : ''}${layerName ? ` du fond « ${layerName} »` : ''}`
            + `${total ? ` (sur ${total})` : ''} n'${s ? 'ont' : 'a'} pas pu être téléchargée${s ? 's' : ''} malgré `
            + `${exportTileTiming.tries} tentatives espacées.`;
        const remember = overlay.querySelector('.lost-tiles-remember');
        remember.hidden = !offerRemember;
        overlay.addEventListener('click', e => {
            const choice = e.target.closest('[data-choice]')?.dataset.choice;
            if (!choice) return;
            overlay.remove();
            resolve({ choice, remember: offerRemember && remember.querySelector('input').checked });
        });
        document.body.appendChild(overlay);
        overlay.querySelector('[data-choice="retry"]').focus();
    });
}

// Charge les tuiles `jobs` ({ url, ... }) par `loadOne` (rend un résultat, ou null
// pour une tuile absente ou perdue), puis, s'il en reste de perdues, demande quoi
// faire (askLostTiles) : réessayer — autant de fois que voulu —, continuer sans
// elles (null à leur place), ou annuler (ExportCancelledError). Rend les résultats
// dans l'ordre des jobs. Sans bilan d'export en cours, rien n'est demandé.
// `offerRemember` : l'export recharge par blocs (bandes) et peut redemander.
async function loadExportTiles(jobs, loadOne, { concurrency = 8, layerName = '', offerRemember = false, stats = _exportTileStats } = {}) {
    const results = await mapWithConcurrency(jobs, concurrency, loadOne);
    if (!stats) return results;
    for (;;) {
        const lost = [];
        jobs.forEach((job, i) => { if (!results[i] && stats.failed.has(job.url) && !stats.accepted.has(job.url)) lost.push(i); });
        if (!lost.length) return results;
        const answer = stats.autoContinue ? { choice: 'continue' }
            : await askLostTiles(lost.length, { layerName, total: jobs.length, offerRemember });
        if (answer.remember) stats.autoContinue = true;
        if (answer.choice === 'cancel') throw new ExportCancelledError();
        if (answer.choice !== 'retry') {
            lost.forEach(i => stats.accepted.add(jobs[i].url));
            return results;
        }
        lost.forEach(i => stats.failed.delete(jobs[i].url));
        const again = await mapWithConcurrency(lost, concurrency, i => loadOne(jobs[i]));
        lost.forEach((i, k) => { results[i] = again[k]; });
    }
}

async function mapWithConcurrency(items, concurrency, mapper) {
    const results = new Array(items.length);
    let nextIndex = 0;
    const workerCount = Math.min(concurrency, items.length);

    await Promise.all(Array.from({ length: workerCount }, async () => {
        while (nextIndex < items.length) {
            const index = nextIndex++;
            results[index] = await mapper(items[index], index);
        }
    }));

    return results;
}

// =======================================================================
// UNE COUCHE À L'EXPORT, MÊME AU-DELÀ DE SON DERNIER NIVEAU
// =======================================================================
// Le zoom d'une image exportée est celui du FOND (fondsConfig, fonds.js). Une
// surcouche cochée qui s'arrête plus bas (routes Yandex au zoom 18 sous une image
// au zoom 19) est prise à son dernier niveau et agrandie, comme Leaflet le fait à
// l'écran (maxNativeZoom) : cochée, elle figure sur l'image. Une tuile de
// surcouche ABSENTE (204, 404 : le service s'arrête plus bas qu'annoncé) cède la
// place à sa parente, agrandie, jusqu'à EXPORT_OVERZOOM_FALLBACK niveaux plus bas.
// Le fond n'est jamais agrandi : le zoom de l'image est le sien.
const EXPORT_OVERZOOM_FALLBACK = 3;

// Pixels monde Web Mercator (tuiles de 256 px) d'un point, au zoom z.
function _exportWorldPixels(lat, lon, z) {
    const siny = Math.max(Math.min(Math.sin(lat * Math.PI / 180), 0.9999), -0.9999);
    const size = 256 * Math.pow(2, z);
    return { x: (lon + 180) / 360 * size, y: (0.5 - Math.log((1 + siny) / (1 - siny)) / (4 * Math.PI)) * size };
}

// Pose la couche `layer` du catalogue (xyz, quadkey, wms ou yandex ; un cache
// ArcGIS passe par agcDrawTiles) sur `ctx`, dont le pixel (0, 0) est le pixel
// monde `origin` au zoom z, pour l'emprise monde [nwPx, sePx] (pixels au zoom z).
// Au-delà du dernier niveau de la couche, ses tuiles sont agrandies (cf. plus
// haut). `onTile(n)` : n tuiles du zoom z traitées (avancement). Reprises et
// tuiles perdues : loadExportTiles.
async function paintExportLayer(ctx, layer, z, nwPx, sePx, origin, { cacheBust = 't=' + Date.now(), offerRemember = false, onTile = null } = {}) {
    const TS = 256;
    const info = typeof fondsLayerInfo === 'function' ? fondsLayerInfo(layer) : { maxZoom: z, overlay: false };
    const zf = Math.max(0, Math.min(z, info.maxZoom));   // niveau demandé au serveur
    const k = Math.pow(2, z - zf);                       // agrandissement de ses tuiles
    const layerName = typeof fondsLayerName === 'function' ? fondsLayerName(layer) : '';
    const bust = url => url + (url.includes('?') ? '&' : '?') + cacheBust;
    const jobs = [];

    if (layer.type === 'yandex') {
        // Tuiles Yandex (EPSG:3395) : chacune est placée aux bords nord et sud de
        // son emprise, ramenés en 3857 ; la hauteur rattrape l'écart des projections.
        const nwLL = _worldPixels3857ToLatLon(nwPx, z), seLL = _worldPixels3857ToLatLon(sePx, z);
        const nwT = _latLonToTile3395(nwLL.lat, nwLL.lon, zf), seT = _latLonToTile3395(seLL.lat, seLL.lon, zf);
        const n = Math.pow(2, zf);
        for (let tx = nwT.x; tx <= seT.x; tx++) {
            for (let ty = nwT.y; ty <= seT.y; ty++) {
                jobs.push({ url: bust(layer.url.replace('{z}', zf).replace('{x}', tx).replace('{y}', ty)), tx, ty });
            }
        }
        (await loadExportTiles(jobs, async job => {
            // Tuile en échec au large : abandonnée d'office (isOffshore).
            const img = await loadExportTile(job.url, { offshore: {
                west: job.tx / n * 360 - 180, east: (job.tx + 1) / n * 360 - 180,
                north: _tile3395NorthLatDeg(job.ty, zf), south: _tile3395NorthLatDeg(job.ty + 1, zf) } });
            onTile?.(k * k);
            return img ? { img, tx: job.tx, ty: job.ty } : null;
        }, { layerName, offerRemember })).forEach(r => {
            if (!r) return;
            const westLon = r.tx / n * 360 - 180;
            const northPx = _exportWorldPixels(_tile3395NorthLatDeg(r.ty, zf), westLon, z);
            const southPx = _exportWorldPixels(_tile3395NorthLatDeg(r.ty + 1, zf), westLon, z);
            ctx.drawImage(r.img, Math.floor(northPx.x - origin.x), Math.floor(northPx.y - origin.y),
                TS * k + 1, Math.ceil(southPx.y - northPx.y) + 1);
        });
        return;
    }

    const x0 = Math.floor(nwPx.x / (TS * k)), x1 = Math.floor(sePx.x / (TS * k));
    const y0 = Math.floor(nwPx.y / (TS * k)), y1 = Math.floor(sePx.y / (TS * k));
    for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) jobs.push({ url: bust(tileUrlFor(layer, zf, x, y)), x, y });
    }
    // Parentes d'une tuile de surcouche absente : une seule demande pour ses enfants.
    const fallback = info.overlay ? Math.min(EXPORT_OVERZOOM_FALLBACK, zf) : 0;
    const parents = new Map();
    const parent = (zz, px, py) => {
        const url = bust(tileUrlFor(layer, zz, px, py));
        if (!parents.has(url)) parents.set(url, loadExportTile(url, { count: false, offshore: tileBoundsLonLat(zz, px, py) }));
        return parents.get(url);
    };
    // Absente, et non perdue (soumise à l'utilisateur) ou laissée vide de son accord.
    const absent = url => !_exportTileStats || !(_exportTileStats.failed.has(url) || _exportTileStats.accepted.has(url));
    (await loadExportTiles(jobs, async job => {
        // Tuile en échec au large : abandonnée d'office (isOffshore).
        let img = await loadExportTile(job.url, { offshore: tileBoundsLonLat(zf, job.x, job.y) });
        let d = 0;
        while (!img && d < fallback && absent(job.url)) {
            d++;
            img = await parent(zf - d, job.x >> d, job.y >> d);
        }
        onTile?.(k * k);
        return img ? { img, x: job.x, y: job.y, d } : null;
    }, { layerName, offerRemember })).forEach(r => {
        if (!r) return;
        const dx = Math.floor(r.x * TS * k - origin.x), dy = Math.floor(r.y * TS * k - origin.y);
        // À son niveau : taille native, aucun rééchantillonnage.
        if (k === 1 && !r.d) { ctx.drawImage(r.img, dx, dy); return; }
        // Agrandie : le quart (le seizième…) de la parente qui couvre cette tuile.
        const span = Math.pow(2, r.d), sw = r.img.width / span, sh = r.img.height / span;
        ctx.drawImage(r.img, (r.x % span) * sw, (r.y % span) * sh, sw, sh, dx, dy, TS * k, TS * k);
    });
}

function showError(message) {
    const errorDiv = document.getElementById("error-message");
    errorDiv.textContent = message;
    errorDiv.classList.remove("hidden");
}

function hideError() {
    document.getElementById("error-message").classList.add("hidden");
}

// =======================================================================
// --- FONCTIONS DE DESSIN CADO PARTAGÉES ---
// =======================================================================

// TRANSPARENCE, TAILLE DU TEXTE ET DES ICÔNES DU CARROYAGE CADO SUR UNE IMAGE
// Les options avancées valent pour l'image comme pour le KML et l'aperçu :
// - Transparence : opacité des traits ; les étiquettes restent opaques, comme dans
//   le KML et l'aperçu.
// - Taille du texte : multiple de la valeur par défaut (1,2), qui donne la police de
//   toujours, 75 % du côté d'une case. Une étiquette reste dans sa case : la police
//   est réduite autant qu'il faut pour que la plus large (AA… au-delà de Z, numéros
//   à deux ou trois chiffres), halo compris, n'empiète pas sur sa voisine.
// - Taille des icônes : multiple de la valeur par défaut (1,5) pour la boussole et la
//   croix du point de référence.
const CADO_LABEL_SIZE_DEFAULT = 1.2;
const CADO_ICON_SIZE_DEFAULT = 1.5;
const CADO_LABEL_CELL_RATIO = 0.75; // police / côté de case, à la taille par défaut
const CADO_LABEL_MAX_CELLS = 0.9;   // étendue maximale d'une étiquette, en cases

// Rapport d'une option de taille à sa valeur par défaut ; 1 si elle manque.
function cadoSizeFactor(value, defaultValue) {
    const v = Number(value);
    return (Number.isFinite(v) && v > 0) ? v / defaultValue : 1;
}

// Opacité des traits : 1 - transparence, bornée à [0, 1] ; 1 si elle manque.
function cadoLineAlpha(config) {
    const a = Number(config.colorOpacity);
    return Number.isFinite(a) ? Math.min(1, Math.max(0, a)) : 1;
}

// Liseré des étiquettes : il suit l'épaisseur des traits, 3 px au moins.
function cadoLabelHaloWidth(config) {
    return Math.max(3, (config.lineWidth || 1) * 2.5);
}

// Police des étiquettes (px) : la taille demandée, réduite s'il le faut pour que
// chaque étiquette, halo compris, tienne dans CADO_LABEL_MAX_CELLS case en largeur
// comme en hauteur. Une même police pour toutes : les deux axes restent assortis.
function cadoLabelFontSize(ctx, texts, cellPx, config) {
    const wanted = cellPx * CADO_LABEL_CELL_RATIO * cadoSizeFactor(config.labelSize, CADO_LABEL_SIZE_DEFAULT);
    if (!texts.length) return wanted;
    const REF = 100;
    ctx.font = `bold ${REF}px Arial`;
    let widest = 0, tallest = 0;
    for (const text of texts) {
        const m = ctx.measureText(text);
        widest = Math.max(widest, m.width / REF);
        const h = (m.actualBoundingBoxAscent || 0) + (m.actualBoundingBoxDescent || 0);
        tallest = Math.max(tallest, h > 0 ? h / REF : 0.75);
    }
    const room = cellPx * CADO_LABEL_MAX_CELLS - cadoLabelHaloWidth(config);
    if (room <= 0) return 0;
    const fits = Math.min(widest > 0 ? room / widest : Infinity, tallest > 0 ? room / tallest : Infinity);
    return Math.min(wanted, fits);
}

function drawLabelWithOutline(ctx, text, x, y, config) {
    // Avec une encre (config.ink), l'étiquette prend la couleur de l'endroit qu'elle
    // recouvre et son liseré opposé ; sinon on garde le liseré choisi par nom de couleur.
    const inkColors = config.ink ? config.ink.labelColorsAt(x, y) : null;
    const darkColorsForWhiteOutline = ['black', 'red', 'blue', 'green', 'violet', 'brown'];
    const outlineColor = darkColorsForWhiteOutline.includes(config.colorName) ? 'white' : 'black';

    ctx.strokeStyle = inkColors ? inkColors.halo : outlineColor;

    // L'épaisseur du liseré suit celle des traits (cf. cadoLabelHaloWidth).
    ctx.lineWidth = cadoLabelHaloWidth(config);

    ctx.strokeText(text, x, y);
    ctx.fillStyle = inkColors ? inkColors.fill : config.gridColor;
    ctx.fillText(text, x, y);
}

function drawSubdivisionKey(ctx, latLonToPixels, config, a1CornerCoords) {
    const [a1Lon, a1Lat] = a1CornerCoords;
    const startColNum = letterToNumber(config.startCol);

    // Ligne la plus au sud (visuellement en bas) :
    //   ascendant  → numéro le plus petit (ex : 1)
    //   descendant → numéro le plus grand (ex : 12), car A1 est au nord
    const southRowNum = (config.letteringDirection === 'ascending')
        ? Math.min(config.startRow, config.endRow)
        : Math.max(config.startRow, config.endRow);

    // Bord NORD de la cellule (rowN) et bord SUD (rowS) en termes de numéro de ligne.
    // En ascendant : +1 va vers le nord.
    // En descendant : +1 va vers le sud, donc le bord nord = southRowNum, le bord sud = southRowNum+1.
    const rowN = (config.letteringDirection === 'ascending') ? southRowNum + 1 : southRowNum;
    const rowS = (config.letteringDirection === 'ascending') ? southRowNum     : southRowNum + 1;

    const geo_nw = calculateAndRotatePoint(startColNum,       rowN, config, a1Lat, a1Lon);
    const geo_ne = calculateAndRotatePoint(startColNum + 1,   rowN, config, a1Lat, a1Lon);
    const geo_sw = calculateAndRotatePoint(startColNum,       rowS, config, a1Lat, a1Lon);
    const geo_se = calculateAndRotatePoint(startColNum + 1,   rowS, config, a1Lat, a1Lon);
    const geo_c  = calculateAndRotatePoint(startColNum + 0.5, southRowNum + 0.5, config, a1Lat, a1Lon);

    const px_nw = latLonToPixels(geo_nw[1], geo_nw[0]);
    const px_ne = latLonToPixels(geo_ne[1], geo_ne[0]);
    const px_sw = latLonToPixels(geo_sw[1], geo_sw[0]);
    const px_se = latLonToPixels(geo_se[1], geo_se[0]);
    const px_c  = latLonToPixels(geo_c[1],  geo_c[0]);

    const opacity = '0.7';
    const drawSub = (color, p1, p2, p3, p4) => {
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
        ctx.lineTo(p3.x, p3.y); ctx.lineTo(p4.x, p4.y); ctx.closePath(); ctx.fill();
    };
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

    // Convention OTAN / Marine française : Jaune = NW, Bleu = NE, Vert = SW, Rouge = SE
    drawSub(`rgba(255,255,0,${opacity})`, px_nw, mid(px_nw,px_ne), px_c, mid(px_nw,px_sw)); // Jaune  NW
    drawSub(`rgba(0,0,255,${opacity})`,   mid(px_nw,px_ne), px_ne, mid(px_ne,px_se), px_c); // Bleu   NE
    drawSub(`rgba(0,128,0,${opacity})`,   mid(px_nw,px_sw), px_c, mid(px_sw,px_se), px_sw); // Vert   SW
    drawSub(`rgba(255,0,0,${opacity})`,   px_c, mid(px_ne,px_se), px_se, mid(px_sw,px_se)); // Rouge  SE

    ctx.strokeStyle = 'black'; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px_nw.x, px_nw.y); ctx.lineTo(px_ne.x, px_ne.y);
    ctx.lineTo(px_se.x, px_se.y); ctx.lineTo(px_sw.x, px_sw.y);
    ctx.closePath(); ctx.stroke();
}

function drawReferenceCross(ctx, latLonToPixels, config, cellWidthInPixels) {
    if (config.referencePointChoice !== 'center') return;
    const refPointCoords = { lat: config.latitude, lon: config.longitude };
    const center = latLonToPixels(refPointCoords.lat, refPointCoords.lon);
    
    // Branches d'un cinquième de case (20 px faute de case), à la taille des icônes
    // (cf. CADO_ICON_SIZE_DEFAULT).
    const iconFactor = cadoSizeFactor(config.iconSize, CADO_ICON_SIZE_DEFAULT);
    const crossSize = (cellWidthInPixels ? (cellWidthInPixels / 5) : 20) * iconFactor;

    ctx.strokeStyle = '#FF0000';
    // L'épaisseur de la croix suit celle des traits et la taille des icônes.
    ctx.lineWidth = Math.max(2, Math.max(3, (config.lineWidth || 1) * 2) * iconFactor);

    ctx.beginPath(); 
    ctx.moveTo(center.x, center.y - crossSize); 
    ctx.lineTo(center.x, center.y + crossSize); 
    ctx.stroke();
    
    ctx.beginPath(); 
    ctx.moveTo(center.x - crossSize, center.y); 
    ctx.lineTo(center.x + crossSize, center.y); 
    ctx.stroke();
}

// ===========================================================================
// CARTOUCHE : CONTENU COMMUN AUX DEUX MODES
// ===========================================================================
// Meme contenu en « Carroyage rapide » et en « Export de zone » :
//   ligne 1  nom de la carte       « Carte du 2026/09/16 a 08:30 » par defaut
//   ligne 2  echelle + fond + zoom « 1 carre = 10m, OSM z16 »
//   ligne 3  point d'origine       « Origine (A1) : 46.22760, 2.21370 »
//   ligne 4  point de reference    seulement s'il differe de l'origine A1
//   ligne 5  code de recreation    « Code : E26S-2K5D-WYAY-B920-1J9G-7 » (cf. seedManager.js)
// La taille de l'encadre suit le contenu : hauteur par nombre de lignes, largeur
// par la ligne la plus longue.

// Un nom sans limite etirerait le cartouche jusqu'a l'absurde.
const CARTOUCHE_NAME_MAX = 60;

function defaultCartoucheName(now = new Date()) {
    const d = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, "0")}/${String(now.getDate()).padStart(2, "0")}`;
    const h = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return `Carte du ${d} à ${h}`;
}

function cartoucheName(raw) {
    const name = String(raw || "").trim() || defaultCartoucheName();
    return name.length > CARTOUCHE_NAME_MAX
        ? name.slice(0, CARTOUCHE_NAME_MAX - 1).trimEnd() + "…"
        : name;
}

// Le nom par defaut contient une date (« Carte du 2026/09/16 a 08:30 ») : ses « / » et
// « : » sont interdits dans un nom de fichier. Meme assainissement pour les deux modes.
function cartoucheFileName(raw) {
    return cartoucheName(raw)
        .replace(/[\\\/:*?"<>|]/g, '-')
        .replace(/\s+/g, ' ')
        .trim();
}

// Le nom de la carte est « automatique » tant que l'utilisateur ne l'a pas saisi
// lui-meme : c'est ce que marque dataset.autoName. Une adresse recherchee remplace
// alors le nom par defaut, mais jamais un nom choisi a la main.
function setAutoCartoucheName(inputEl, name) {
    if (!inputEl) return;
    inputEl.value = name;
    // Le listener ci-dessous efface le marqueur sur cet evenement : on le repose apres.
    inputEl.dispatchEvent(new Event('input'));
    inputEl.dataset.autoName = '1';
}

function watchCartoucheNameField(inputEl) {
    if (!inputEl || inputEl.dataset.autoWatched) return;
    inputEl.dataset.autoWatched = '1';
    inputEl.addEventListener('input', () => { delete inputEl.dataset.autoName; });
}

// Une adresse recherchee devient le nom de la carte. Les libelles Nominatim sont
// souvent tres longs : cartoucheName les bride comme n'importe quelle saisie.
function applyAddressAsCartoucheName(inputEl, address) {
    if (!inputEl || !address) return;
    if (inputEl.dataset.autoName !== '1') return;
    setAutoCartoucheName(inputEl, cartoucheName(address));
}

// ÉPAISSEUR DES TRAITS DE CARROYAGE SUR UNE IMAGE EXPORTÉE
// Un trait se juge rapporté à l'image entière (écran ou feuille), pas en pixels
// bruts : 3 px sont épais sur 800 px, invisibles sur 10 000 px. On part donc de la
// norme ISO 128-2 (groupe de traits 0,5 : fin 0,25 mm, moyen 0,5 mm, épais 1 mm,
// rapport 1:2:4), appliquée à une feuille A3 dont l'image occupe toute la longueur.
// L'épaisseur est ainsi une fraction fixe du grand côté de l'image exportée
// (0,06 %, 0,12 %, 0,24 %) : l'image de 3 840 px imprimée en A3 fait 232 dpi, et un
// trait moyen y mesure 4,6 px.
// Sur une petite image la norme donnerait moins d'un pixel : un trait plus fin qu'un
// pixel ne s'amincit pas, il pâlit. On impose donc 1 px au trait fin, puis ×1,5 au
// moins d'un niveau au suivant pour qu'ils restent distincts (1 / 1,5 / 2,25 px).
const GRID_LINE_WIDTH_MM = { 1: 0.25, 2: 0.5, 3: 1.0 };
const GRID_LINE_SHEET_MM = 420; // grand côté d'une feuille A3
const GRID_LINE_MIN_PX = 1;
const GRID_LINE_MIN_STEP = 1.5;

// level : 1 (fin), 2 (moyen) ou 3 (épais), valeur des listes « Épaisseur du trait ».
// width/height : canvas sur lequel on dessine. exportScale : agrandissement appliqué
// à ce canvas APRÈS le dessin (passage en 2160 px de haut), qui épaissit les traits
// d'autant ; le calcul porte donc sur l'image réellement livrée.
// Renvoie l'épaisseur à donner à ctx.lineWidth sur le canvas de dessin.
function gridLineWidthPx(level, width, height, exportScale = 1) {
    const lvl = GRID_LINE_WIDTH_MM[level] ? Number(level) : 1;
    const pxPerMm = Math.max(width, height) * exportScale / GRID_LINE_SHEET_MM;
    let px = 0;
    for (let l = 1; l <= lvl; l++) {
        const floor = (l === 1) ? GRID_LINE_MIN_PX : px * GRID_LINE_MIN_STEP;
        px = Math.max(floor, GRID_LINE_WIDTH_MM[l] * pxPerMm);
    }
    return (Math.round(px * 4) / 4) / exportScale;
}

// Agrandissement « upscale » vers 2160 px de haut, appliqué dès le dessin de la carte
// en carroyage rapide (l'export de zone a le sien, cf. zdPlanZone). Facteur ENTIER,
// le premier qui atteint la cible : chaque pixel de tuile devient un carré de k × k
// pixels identiques, là où un facteur non entier les recalculait tous (flou).
function exportUpscaleFactor(height, upscaleEnabled, targetHeight = 2160) {
    return (upscaleEnabled && height < targetHeight) ? Math.ceil(targetHeight / height - 1e-9) : 1;
}

// COULEURS DES ÉTIQUETTES DE CARROYAGE
// L'étiquette prend la couleur des traits, opaque, avec un liseré noir ou blanc :
// une grille claire choisie pour ressortir sur un fond sombre donne des étiquettes
// claires, qui ressortent aussi. Le liseré est celui des deux qui offre le meilleur
// rapport de contraste WCAG 2 avec la couleur du texte.
function gridLabelColors(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    const n = m ? parseInt(m[1], 16) : 0;
    const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
    const contrastWithBlack = (lum + 0.05) / 0.05;
    const contrastWithWhite = 1.05 / (lum + 0.05);
    return {
        fill: m ? `#${m[1]}` : '#000000',
        halo: contrastWithBlack > contrastWithWhite ? 'rgba(0, 0, 0, 0.85)' : 'rgba(255, 255, 255, 0.85)'
    };
}

// Épaisseur du liseré d'une étiquette : le trait est centré sur le contour des
// lettres, seule sa moitié dépasse ; 25 % de la taille de police laissent un bord
// visible de 12 %, assez pour détacher le texte d'un fond chargé.
const GRID_LABEL_HALO_RATIO = 0.25;

// DÉVIATION DU CARROYAGE : au dixième de degré, comme CadoTour.
function roundDeviation(value) {
    const v = Math.round((Number(value) || 0) * 10) / 10;
    return v === 0 ? 0 : v; // pas de « -0 »
}

// Ramène une déviation dans [-180, 180] après un pas de rotation.
function wrapDeviation(value) {
    let v = roundDeviation(value);
    if (v > 180) v -= 360;
    if (v < -180) v += 360;
    return roundDeviation(v);
}

function cartoucheCoords(lat, lon) {
    return `${Number(lat).toFixed(5)}, ${Number(lon).toFixed(5)}`;
}

// L'echelle n'a de sens que pour le carroyage CADO, dont la maille est metrique.
// Les carroyages UTM/MGRS/CFSI/DFCI/nautique se nomment, et un export sans carroyage n'annonce
// que son fond. Le fond et le niveau de zoom, eux, sont TOUJOURS indiques.
function cartoucheScaleLine({ gridKind, gridDetail, scale, layerShort, zoom } = {}) {
    const fond = [layerShort, (zoom !== null && zoom !== undefined) ? `z${zoom}` : null]
        .filter(Boolean).join(" ");
    const tete = (gridKind === "cado" && scale) ? `1 carré = ${scale}m`
        : gridKind === "utm"  ? "Carroyage UTM"
        : gridKind === "mgrs" ? "Carroyage MGRS"
        : gridKind === "cfsi" ? "Carroyage CFSI"
        : gridKind === "dfci" ? "Carroyage DFCI"
        : gridKind === "nautic" ? "Carroyage nautique"
        : null;
    // Les carroyages emboites (CFSI, DFCI) annoncent la maille reellement etiquetee,
    // qui depend de la taille de la zone exportee.
    const titre = (tete && gridDetail) ? `${tete} ${gridDetail}` : tete;
    return [titre, fond].filter(Boolean).join(", ");
}

// Renvoie { lines, refIndex } : refIndex repere la ligne du point de reference,
// seule a recevoir la croix rouge au trace.
function buildCartoucheLines(opts = {}) {
    const lines = [cartoucheName(opts.name), cartoucheScaleLine(opts)];
    if (opts.originLat !== null && opts.originLat !== undefined) {
        lines.push(`Origine ${opts.originLabel || "(A1)"} : ${cartoucheCoords(opts.originLat, opts.originLon)}`);
    }
    let refIndex = -1;
    if (opts.refLat !== null && opts.refLat !== undefined) {
        refIndex = lines.length;
        lines.push(`Pt. Réf : ${cartoucheCoords(opts.refLat, opts.refLon)}`);
    }
    // Code de recréation : relu sur la carte imprimée pour la refaire à l'identique.
    if (opts.code) lines.push(`Code : ${opts.code}`);
    // Lignes de profondeur : leur zéro doit se lire sur la carte elle-même.
    if (opts.isobathes) lines.push(opts.isobathes);
    return { lines, refIndex };
}

// Trace l'encadre a partir des lignes deja composees. Renvoie ses dimensions, dont
// la boussole de l'export de zone a besoin pour se placer dessous.
function drawCartoucheBox(ctx, lines, x, y, fontSize, refIndex = -1) {
    const padding = fontSize * 0.5;
    const lineSpacing = fontSize * 1.3;
    ctx.font = `${fontSize}px Arial`;
    const width = Math.max(...lines.map((t) => ctx.measureText(t).width)) + padding * 2;
    const height = lineSpacing * lines.length + padding * 2;

    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.fillRect(x, y, width, height);
    ctx.strokeStyle = "black";
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, width, height);

    ctx.fillStyle = "black";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    let textY = y + padding + lineSpacing / 2;
    lines.forEach((text, i) => {
        if (i === refIndex) {
            const c = fontSize * 0.4;
            const cx = x + padding + c;
            ctx.strokeStyle = "#FF0000";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(cx - c, textY); ctx.lineTo(cx + c, textY);
            ctx.moveTo(cx, textY - c); ctx.lineTo(cx, textY + c);
            ctx.stroke();
            ctx.fillStyle = "black";
            ctx.fillText(text, cx + c + padding / 2, textY);
        } else {
            ctx.fillText(text, x + padding, textY);
        }
        textY += lineSpacing;
    });
    return { width, height };
}

function drawCartouche(ctx, latLonToPixels, config, a1CornerCoords, cellWidthInPixels) {
    const [a1Lon, a1Lat] = a1CornerCoords;
    const startColNum = letterToNumber(config.startCol);
    const topRowNum = (config.letteringDirection === 'ascending')
        ? Math.max(config.startRow, config.endRow) + 1
        : Math.min(config.startRow, config.endRow);
    const anchorGeoPoint = calculateAndRotatePoint(startColNum, topRowNum, config, a1Lat, a1Lon);
    const anchorPixels = latLonToPixels(anchorGeoPoint[1], anchorGeoPoint[0]);

    const FONT_SIZE_PX = Math.max(12, cellWidthInPixels * 0.15);
    const padding = FONT_SIZE_PX * 0.5;

    // Le point de reference ne figure que s'il differe de l'origine A1 : « Milieu du
    // carroyage » le deplace, « Origine (A1) » le confond avec la ligne precedente.
    const hasRef = config.referencePointChoice === 'center';
    const { lines, refIndex } = buildCartoucheLines({
        name: config.gridNameBase,
        gridKind: config.cartoucheGridKind || 'cado',
        scale: config.scale,
        layerShort: config.cartoucheLayerShort,
        zoom: config.cartoucheZoom,
        originLat: a1Lat, originLon: a1Lon, originLabel: '(A1)',
        refLat: hasRef ? config.latitude : null,
        refLon: hasRef ? config.longitude : null,
        code: config.cartoucheCode || null,
        isobathes: config.cartoucheIsobathes || null,
    });

    drawCartoucheBox(ctx, lines, anchorPixels.x + padding, anchorPixels.y + padding, FONT_SIZE_PX, refIndex);
}

// utilities.js

function drawCompass(ctx, latLonToPixels, config, a1CornerCoords, cellWidthInPixels, forcedRotation = null) {
    const [a1Lon, a1Lat] = a1CornerCoords;
    const endColNum = letterToNumber(config.endCol);
    const topRowNum = (config.letteringDirection === 'ascending') 
        ? Math.max(config.startRow, config.endRow) 
        : Math.min(config.startRow, config.endRow);
        
    const centerPoint = calculateAndRotatePoint(endColNum + 0.5, topRowNum + 0.5, config, a1Lat, a1Lon);
    const cellCenter = latLonToPixels(centerPoint[1], centerPoint[0]);

    // Taille des icônes : la boussole (0,4 case de rayon au milieu de la case du coin
    // nord-est, par défaut) grandit ou rapetisse depuis l'angle extérieur de la grille.
    // Elle déborde ainsi autant, en proportion, dans la marge, et pas davantage.
    const iconFactor = cadoSizeFactor(config.iconSize, CADO_ICON_SIZE_DEFAULT);
    let center = cellCenter;
    if (iconFactor !== 1) {
        const northEdgeRow = (config.letteringDirection === 'ascending') ? getNextIndex(topRowNum) : topRowNum;
        const cornerPoint = calculateAndRotatePoint(getNextIndex(endColNum), northEdgeRow, config, a1Lat, a1Lon);
        const corner = latLonToPixels(cornerPoint[1], cornerPoint[0]);
        center = {
            x: corner.x + (cellCenter.x - corner.x) * iconFactor,
            y: corner.y + (cellCenter.y - corner.y) * iconFactor,
        };
    }
    const radius = cellWidthInPixels * 0.4 * iconFactor;

    ctx.save();
    ctx.translate(center.x, center.y);

    // Calcul de l'angle
    let rotationAngle = 0;
    if (forcedRotation !== null && forcedRotation !== undefined) {
        rotationAngle = -toRad(forcedRotation);
    } else {
        const arrowLengthInMeters = config.scale * 2; 
        const northGeoPoint = { lat: centerPoint[1] + (arrowLengthInMeters / 111320), lon: centerPoint[0] };
        const northPixel = latLonToPixels(northGeoPoint.lat, northGeoPoint.lon);
        const dx = northPixel.x - cellCenter.x;
        const dy = northPixel.y - cellCenter.y;
        rotationAngle = Math.atan2(dy, dx) + (Math.PI / 2);
    }

    ctx.rotate(rotationAngle);

    // --- DESSIN UNIFORMISÉ ---
    
    // 1. Fond Cercle
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, 2 * Math.PI, false);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.fill();
    ctx.strokeStyle = 'black';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 2. Aiguille
    const arrowLen = radius * 0.9;
    const arrowWidth = radius * 0.25;

    // Pointe Nord (Rouge)
    ctx.beginPath();
    ctx.moveTo(0, -arrowLen);
    ctx.lineTo(arrowWidth, 0);
    ctx.lineTo(-arrowWidth, 0);
    ctx.closePath();
    ctx.fillStyle = 'red';
    ctx.fill();
    ctx.strokeStyle = 'black';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Pointe Sud (Blanc)
    ctx.beginPath();
    ctx.moveTo(0, arrowLen);
    ctx.lineTo(arrowWidth, 0);
    ctx.lineTo(-arrowWidth, 0);
    ctx.closePath();
    ctx.fillStyle = 'white';
    ctx.fill();
    ctx.strokeStyle = 'black';
    ctx.lineWidth = 1;
    ctx.stroke();
    
    /* Trait central aiguille
    ctx.beginPath();
    ctx.moveTo(0, -arrowLen);
    ctx.lineTo(0, arrowLen);
    ctx.strokeStyle = 'black';
    ctx.lineWidth = 0;
    ctx.stroke();
    */

    // 3. Lettre N avec Outline Blanc
    // On annule la rotation pour le texte ? Non, la demande précédente validait que le N suive le Nord.
    // On garde donc le contexte tourné.
    
    ctx.font = `bold ${radius * 0.6}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    
    // Outline Blanc (Contour)
    ctx.lineWidth = radius * 0.15; // Proportionnel à la taille
    ctx.strokeStyle = 'white';
    ctx.lineJoin = 'round'; // Coins arrondis pour éviter les pics
    ctx.strokeText('N', 0, -arrowLen - (radius * 0.1));
    
    // Remplissage Noir
    ctx.fillStyle = 'black';
    ctx.fillText('N', 0, -arrowLen - (radius * 0.1));

    ctx.restore();

    // Texte Déviation (Optionnel, sous la boussole)
    const devVal = (forcedRotation !== null && forcedRotation !== undefined) ? forcedRotation : config.deviation;
    if (devVal && Math.abs(devVal) > 0) {
        ctx.font = `bold ${radius * 0.4}px Arial`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = 'black';
        ctx.strokeStyle = 'white';
        ctx.lineWidth = 3;
        const sign = devVal > 0 ? '+' : '';
        const text = `${sign}${roundDeviation(devVal)}°`;
        ctx.strokeText(text, center.x, center.y + radius + 4);
        ctx.fillText(text, center.x, center.y + radius + 4);
    }
}

// `address` a disparu : la ligne 1 du cartouche est desormais le NOM de la carte,
// uniformise avec l'export de zone.
function drawCadoElementsOnCanvas(ctx, config, latLonToPixels, a1CornerCoords) {
    const [a1Lon, a1Lat] = a1CornerCoords;
    const startColNum = letterToNumber(config.startCol);
    const endColNum = letterToNumber(config.endCol);
    const startRowNum = config.startRow;
    const endRowNum = config.endRow;

    const colsToDraw = generateIndices(startColNum, endColNum);
    const rowsToDraw = generateIndices(startRowNum, endRowNum);

    if (colsToDraw.length === 0 || rowsToDraw.length === 0) return;

    // Encre du carroyage : couleur choisie, ou couleur adaptative lue sur le fond
    // déjà dessiné. Les étiquettes la reprennent via config.ink, opaques ; les traits
    // prennent la transparence choisie (cf. cadoLineAlpha).
    const ink = createGridInk(ctx, config.gridColor, cadoLineAlpha(config));
    config.ink = ink;
    ctx.lineWidth = config.lineWidth || 1;
    
    const colsForLines = [...colsToDraw, getNextIndex(colsToDraw[colsToDraw.length - 1])];
    const rowsForLines = [...rowsToDraw, getNextIndex(rowsToDraw[rowsToDraw.length - 1])];

    const segments = [];
    colsForLines.forEach(colNum => {
        const startPoint = calculateAndRotatePoint(colNum, rowsForLines[0], config, a1Lat, a1Lon);
        const endPoint = calculateAndRotatePoint(colNum, rowsForLines[rowsForLines.length - 1], config, a1Lat, a1Lon);
        segments.push([latLonToPixels(startPoint[1], startPoint[0]), latLonToPixels(endPoint[1], endPoint[0])]);
    });
    rowsForLines.forEach(rowNum => {
        const startPoint = calculateAndRotatePoint(colsForLines[0], rowNum, config, a1Lat, a1Lon);
        const endPoint = calculateAndRotatePoint(colsForLines[colsForLines.length - 1], rowNum, config, a1Lat, a1Lon);
        segments.push([latLonToPixels(startPoint[1], startPoint[0]), latLonToPixels(endPoint[1], endPoint[0])]);
    });
    if (ink.adaptive) {
        // Couleur adaptative : un dégradé propre à chaque trait.
        for (const [a, b] of segments) {
            ctx.strokeStyle = ink.strokeFor([a, b]);
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
    } else {
        // Couleur fixe : un seul tracé, pour qu'un trait transparent ne fonce pas
        // aux croisements, où il se superposerait à lui-même.
        ctx.strokeStyle = ink.strokeFor();
        ctx.beginPath();
        for (const [a, b] of segments) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
        ctx.stroke();
    }
    
    // Calcul taille de case pour les échelles
    const geo_A1_center = calculateAndRotatePoint(startColNum + 0.5, startRowNum + 0.5, config, a1Lat, a1Lon);
    const geo_B1_center = calculateAndRotatePoint(startColNum + 1.5, startRowNum + 0.5, config, a1Lat, a1Lon);
    const px_A1_center = latLonToPixels(geo_A1_center[1], geo_A1_center[0]);
    const px_B1_center = latLonToPixels(geo_B1_center[1], geo_B1_center[0]);
    const cellWidthInPixels = Math.hypot(px_B1_center.x - px_A1_center.x, px_B1_center.y - px_A1_center.y);
    
    // Textes des étiquettes, pour une police qui les fasse toutes tenir dans leur case.
    const colLabel = (i) => config.swapAxes ? i.toString() : numberToLetter(i);
    const rowLabel = (i) => config.swapAxes ? numberToLetter(i) : i.toString();
    const labelFontSize = cadoLabelFontSize(ctx,
        [...colsToDraw.map(colLabel), ...rowsToDraw.map(rowLabel)], cellWidthInPixels, config);
    if (labelFontSize > 5) {
        ctx.font = `bold ${labelFontSize}px Arial`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        // Dessin des labels colonnes (Axe Horizontal)
        for (const i of colsToDraw) {
            const labelPoint = calculateAndRotatePoint(i + 0.5, startRowNum - 0.5, config, a1Lat, a1Lon);
            const labelPixels = latLonToPixels(labelPoint[1], labelPoint[0]);
            drawLabelWithOutline(ctx, colLabel(i), labelPixels.x, labelPixels.y, config);
        }

        // Dessin des labels lignes (Axe Vertical)
        for (const i of rowsToDraw) {
            const labelPoint = calculateAndRotatePoint(startColNum - 0.5, i + 0.5, config, a1Lat, a1Lon);
            const labelPixels = latLonToPixels(labelPoint[1], labelPoint[0]);
            drawLabelWithOutline(ctx, rowLabel(i), labelPixels.x, labelPixels.y, config);
        }

        // Double entrée : labels sur les côtés opposés (haut + droite)
        if (config.doubleEntry) {
            const lastRow = rowsForLines[rowsForLines.length - 1];
            const lastCol = colsForLines[colsForLines.length - 1];
            for (const i of colsToDraw) {
                const labelPoint = calculateAndRotatePoint(i + 0.5, lastRow + 0.5, config, a1Lat, a1Lon);
                const labelPixels = latLonToPixels(labelPoint[1], labelPoint[0]);
                drawLabelWithOutline(ctx, colLabel(i), labelPixels.x, labelPixels.y, config);
            }
            for (const i of rowsToDraw) {
                const labelPoint = calculateAndRotatePoint(lastCol + 0.5, i + 0.5, config, a1Lat, a1Lon);
                const labelPixels = latLonToPixels(labelPoint[1], labelPoint[0]);
                drawLabelWithOutline(ctx, rowLabel(i), labelPixels.x, labelPixels.y, config);
            }
        }
    }
        
    drawSubdivisionKey(ctx, latLonToPixels, config, a1CornerCoords);
    drawCartouche(ctx, latLonToPixels, config, a1CornerCoords, cellWidthInPixels);
    
    // MODIFICATION : Détection si on est en mode "Image Rotatée" ou "Carte Standard"
    // Si la grille est dessinée droite (deviation=0 dans config), mais qu'il y a une deviation réelle dans l'UI
    // Alors on doit forcer la rotation de la boussole.
    // Pour l'instant, on passe la deviation de la config. Si config.deviation == 0, la boussole pointe vers le haut.
    // C'est dans imagetoprint.js qu'on décidera de passer un argument supplémentaire.
    
    // On passe config.realDeviation s'il existe (injecté par imagetoprint), sinon null
    drawCompass(ctx, latLonToPixels, config, a1CornerCoords, cellWidthInPixels, config.realDeviation);
    
    drawReferenceCross(ctx, latLonToPixels, config, cellWidthInPixels);
}

// ===========================================================================
// COTES DES ZONES RECTANGULAIRES
// ===========================================================================
// Partage par le createur MBTiles et l'export de zone : les deux modes dessinent
// un rectangle d'emprise, et le meme habillage doit les decrire.
//
// Convention reprise de CadoTour (_measureLabelDescriptors / .map-measure-label de
// drawing.js, CSS repris a l'identique) : une etiquette par cote, posee au milieu de
// l'arete, decalee de 14 px vers l'exterieur et tournee dans le sens du trait.

// Meme ecriture que les cotes de CadoTour (_formatMeters), au seuil pres : ici la
// bascule m/km porte sur la valeur ARRONDIE. Deux cotes de 999,6 m et 1000,2 m
// s'affichaient sinon « 1000 m » et « 1,0 km » sur le meme rectangle.
function formatMapDistance(meters) {
    if (Math.round(meters) >= 1000) {
        return `${(meters / 1000).toFixed(meters >= 10000 ? 0 : 1).replace(".", ",")} km`;
    }
    return `${meters < 10 ? meters.toFixed(1).replace(".", ",") : Math.round(meters)} m`;
}

// Carre centre sur un point. Les decalages sont calcules sur la sphere terrestre et
// non en degres fixes : 10 000 m valent bien 10 km quelle que soit la latitude.
function boundsAroundPoint(center, radiusMeters) {
    const earthRadius = 6371008.8;
    const latRadians = center.lat * Math.PI / 180;
    const latitudeOffset = radiusMeters / earthRadius * 180 / Math.PI;
    const longitudeOffset = radiusMeters / (earthRadius * Math.cos(latRadians)) * 180 / Math.PI;
    return L.latLngBounds(
        [center.lat - latitudeOffset, center.lng - longitudeOffset],
        [center.lat + latitudeOffset, center.lng + longitudeOffset]
    );
}

// Registre carte Leaflet -> fonction de rendu. Le hook de trace ci-dessous est pose
// sur le PROTOTYPE de Leaflet Draw, donc partage par toutes les cartes : il lui faut
// ce registre pour savoir laquelle est concernee, et ne rien faire pour les autres.
const _edgeMeasureRenderers = new Map();
let _edgeMeasureHookInstalled = false;

// Cotes pendant le TRACE. Leaflet Draw n'emet aucun evenement tant que le rectangle
// n'est pas relache ; _drawShape, lui, est appele a chaque mousemove pour redimensionner
// la forme provisoire. On s'y greffe plutot que de reconstruire l'emprise a la main.
function _installEdgeMeasureDrawHook() {
    if (_edgeMeasureHookInstalled || !window.L?.Draw?.Rectangle) return;
    const original = L.Draw.Rectangle.prototype._drawShape;
    L.Draw.Rectangle.prototype._drawShape = function (latlng) {
        original.call(this, latlng);
        const render = _edgeMeasureRenderers.get(this._map);
        if (render && this._shape) render(this._shape.getBounds());
    };
    _edgeMeasureHookInstalled = true;
}

// Equipe une carte de ses cotes. Renvoie la fonction de rendu : l'appeler avec une
// emprise pour (re)poser les etiquettes, avec null pour les effacer.
function attachEdgeMeasures(map) {
    // Calque SEPARE : le featureGroup d'edition de Leaflet Draw rendrait ces
    // etiquettes selectionnables et supprimables.
    const layer = L.layerGroup().addTo(map);
    let lastBounds = null;

    const render = (bounds) => {
        lastBounds = bounds || null;
        layer.clearLayers();
        if (!lastBounds) return;

        const corners = [lastBounds.getNorthWest(), lastBounds.getNorthEast(),
                         lastBounds.getSouthEast(), lastBounds.getSouthWest()];
        const toPx = (ll) => map.latLngToContainerPoint(ll);
        const centerPx = toPx(lastBounds.getCenter());

        for (let i = 0; i < corners.length; i++) {
            const a = corners[i];
            const b = corners[(i + 1) % corners.length];
            const pa = toPx(a);
            const pb = toPx(b);
            const mid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };

            // Texte parallele a l'arete, redresse pour ne jamais s'afficher a l'envers.
            let angle = Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180 / Math.PI;
            if (angle > 90) angle -= 180;
            else if (angle < -90) angle += 180;

            // Normale a l'arete, retournee au besoin pour pointer a l'oppose du centre :
            // la cote se pose dehors, sans recouvrir le fond de carte.
            let nx = -(pb.y - pa.y);
            let ny = pb.x - pa.x;
            if ((mid.x - centerPx.x) * nx + (mid.y - centerPx.y) * ny < 0) { nx = -nx; ny = -ny; }
            const norm = Math.hypot(nx, ny) || 1;

            // Chaque cote porte SA longueur geodesique : les aretes nord et sud d'un
            // rectangle lat/lon ne mesurent pas la meme chose (convergence des meridiens).
            const anchor = map.containerPointToLatLng(
                L.point(mid.x + nx / norm * 14, mid.y + ny / norm * 14));
            const transform = `translate(-50%,-50%) rotate(${angle.toFixed(1)}deg)`;
            L.marker(anchor, {
                interactive: false,
                keyboard: false,
                icon: L.divIcon({
                    className: "map-measure-label",
                    html: `<div style="transform:${transform}">${formatMapDistance(map.distance(a, b))}</div>`,
                    iconSize: null,
                    iconAnchor: [0, 0],
                }),
            }).addTo(layer);
        }
    };

    _edgeMeasureRenderers.set(map, render);
    _installEdgeMeasureDrawHook();
    // L'ancrage est calcule via un decalage en PIXELS : changer de zoom change la
    // latlng correspondante, il faut reposer les etiquettes.
    map.on("zoomend", () => render(lastBounds));
    // Le trace efface les cotes du rectangle precedent, qui reste affiche jusqu'a la
    // creation du nouveau : mieux vaut aucune cote qu'une cote qui ment.
    map.on(L.Draw.Event.DRAWSTART, () => render(null));
    return render;
}

// ===== Format des tuiles MBTiles =====
// WebP : le navigateur sait-il l'ÉCRIRE ? Certains le lisent sans savoir
// l'encoder (canvas.toBlob rend alors du PNG sans le dire).
function canEncodeWebp() {
    try {
        const c = document.createElement('canvas');
        c.width = c.height = 1;
        return c.toDataURL('image/webp').startsWith('data:image/webp');
    } catch (e) { return false; }
}

// Encode une tuile. WebP « sans perte » (qualité 1 sous Chromium) pour ce qui est
// dessiné : traits, textes, cartes en PNG — les mêmes pixels qu'en PNG ; le WebP
// avec perte bave sur les traits fins (écart mesuré jusqu'à 109 niveaux sur 255).
// WebP avec perte (qualité 0,92) pour les photos.
function encodeTileBlob(canvas, format, { lossless = false, quality = 0.92 } = {}) {
    const mime = format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    const q = format === 'webp' && lossless ? 1 : quality;
    return new Promise(r => canvas.toBlob(r, mime, q));
}

// Choix du format des tuiles du calque de carroyage (.mbtiles « overlay ») :
// visible quand le format de fichier choisi est MBTiles ; PNG par défaut, que les
// drones DJI lisent à coup sûr. WebP sans perte en option, lu par CadoTour et
// Carroyage-JMT — sans gain de poids garanti : sur un carroyage UTM épars (traits
// fins semi-transparents, tuiles presque vides), l'encodeur de Chromium le rend
// même plus lourd que le PNG (mesuré : +47 %). Retenu d'une fois sur l'autre.
const MBTILES_FORMAT_KEY = 'mbtilesOverlayFormat';
function bindMbtilesTileFormat(radioName, rowId, selectId) {
    const row = document.getElementById(rowId), select = document.getElementById(selectId);
    if (!row || !select) return;
    if (!canEncodeWebp()) select.querySelector('option[value="webp"]')?.remove();
    try {
        const saved = localStorage.getItem(MBTILES_FORMAT_KEY);
        if (saved && select.querySelector(`option[value="${saved}"]`)) select.value = saved;
    } catch (e) { /* stockage indisponible : PNG */ }
    select.addEventListener('change', () => {
        try { localStorage.setItem(MBTILES_FORMAT_KEY, select.value); } catch (e) { /* sans mémoire */ }
    });
    const update = () => {
        const checked = document.querySelector(`input[name="${radioName}"]:checked`);
        row.classList.toggle('hidden', checked?.value !== 'MBTILES');
    };
    document.querySelectorAll(`input[name="${radioName}"]`).forEach(r => r.addEventListener('change', update));
    update();
}
function readMbtilesTileFormat(selectId) {
    const v = document.getElementById(selectId)?.value;
    return v === 'webp' && canEncodeWebp() ? 'webp' : 'png';
}
function _bindMbtilesTileFormats() {
    bindMbtilesTileFormat('file-format', 'cado-mbtiles-format-row', 'cado-mbtiles-format');
    bindMbtilesTileFormat('zone-file-format', 'zone-mbtiles-format-row', 'zone-mbtiles-format');
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', _bindMbtilesTileFormats);
else _bindMbtilesTileFormats();
