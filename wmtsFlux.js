// wmtsFlux.js — flux WMTS saisis par l'utilisateur, proposés comme FONDS de
// carte (famille « Flux WMTS » du menu, fonds.js), comme les surcouches WMTS de
// CadoTour (wmtsFlows.js, wmtsFlowAdd.js là-bas).
//
// Un flux se saisit par l'adresse de son GetCapabilities (lue par
// wmtsCapabilities.js) ou par un gabarit de tuiles {z}/{x}/{y}. Devenu un fond,
// il sert partout où sert un fond : carroyage rapide, export de zone, Créer
// MBTiles (la zone se dessine dessus, comme pour tout fichier) ; les surcouches
// de routes s'y posent au choix, cochées à la main (aucune d'office : le flux
// n'a pas de routes attitrées). Il est retenu sur ce poste (localStorage).
//
// Airbus OneAtlas : ses flux demandent un jeton, tiré d'une clé d'API et envoyé
// dans un en-tête — ce qu'une tuile <img> ne sait pas faire. Ils passent par le
// worker « airbus » de CadoTour (proxy/airbus-worker.js là-bas), qui échange la
// clé contre le jeton et relaie les seules adresses d'images d'Airbus. La clé
// n'est jamais rangée dans le flux : elle s'ajoute à l'adresse au moment
// d'afficher ou d'exporter, et la changer vaut pour tous les flux Airbus.
// Adresse du worker : AIRBUS_PROXY_URL (config.private.js) pour en changer.

if (typeof AIRBUS_PROXY_URL === 'undefined') var AIRBUS_PROXY_URL = 'https://cadotour-airbus.bureau-cado.workers.dev';

const WMTS_FLUX_KEY = 'cjmt.wmts.flux';
const AIRBUS_KEY_STORAGE = 'cjmt.airbus.key';
const AIRBUS_HOST = 'access.foundation.api.oneatlas.airbus.com';
const WMTS_FLUX_MAX = 30;

const wmtsHostOf = url => { try { return new URL(url).hostname.toLowerCase(); } catch (e) { return ''; } };
const isAirbusUrl = url => wmtsHostOf(url) === AIRBUS_HOST;

/**
 * Adresse d'Airbus → la même, par le worker, clé en paramètre. Écrit en
 * chaînes (pas en URL) : un gabarit garde ses accolades {z}, {x}, {y}.
 */
function viaAirbusProxy(url, proxy, key) {
    const origin = `https://${AIRBUS_HOST}`;
    if (!String(url).toLowerCase().startsWith(origin) || !proxy || !key) return null;
    const rest = String(url).slice(origin.length) || '/';
    return `${String(proxy).replace(/\/+$/, '')}${rest}${rest.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}`;
}

const _wmtsRead = (storage, key) => { try { return storage?.getItem(key) ?? null; } catch (e) { return null; } };

/** Clé d'API Airbus OneAtlas retenue sur ce poste ('' sans elle). */
function airbusKey(storage = globalThis.localStorage) {
    return String(_wmtsRead(storage, AIRBUS_KEY_STORAGE) || '').trim();
}

function setAirbusKey(key, storage = globalThis.localStorage) {
    const k = String(key || '').trim();
    try { if (k) storage?.setItem(AIRBUS_KEY_STORAGE, k); else storage?.removeItem(AIRBUS_KEY_STORAGE); } catch (e) { /* stockage indisponible */ }
}

/** Un flux tel qu'il se retient (même forme que les flux de CadoTour), ou null. */
function wmtsCleanFlux(f) {
    if (!f || typeof f !== 'object' || !/^wmts_[\w-]{1,40}$/.test(f.id) || typeof f.template !== 'string' || !/^https:\/\//i.test(f.template)) return null;
    const zoom = v => (Number.isInteger(v) && v >= 0 && v <= 24 ? v : null);
    const bounds = Array.isArray(f.bounds) && f.bounds.length === 4 && f.bounds.every(Number.isFinite) ? f.bounds : null;
    return {
        id: f.id, name: String(f.name || 'Flux WMTS').slice(0, 80), url: String(f.url || '').slice(0, 2000),
        template: f.template.slice(0, 2000), minZoom: zoom(f.minZoom) ?? 0, maxZoom: zoom(f.maxZoom) ?? 19, bounds,
        provider: f.provider === 'airbus' ? 'airbus' : null,
        attribution: String(f.attribution || '').slice(0, 120),
    };
}

/** Flux retenus sur ce poste, valides seulement. */
function wmtsFluxList(storage = globalThis.localStorage) {
    try {
        const list = JSON.parse(_wmtsRead(storage, WMTS_FLUX_KEY) || '[]');
        return Array.isArray(list) ? list.map(wmtsCleanFlux).filter(Boolean).slice(0, WMTS_FLUX_MAX) : [];
    } catch (e) { return []; }
}

function wmtsFluxWrite(list, storage = globalThis.localStorage) {
    try { storage?.setItem(WMTS_FLUX_KEY, JSON.stringify(list.map(wmtsCleanFlux).filter(Boolean).slice(0, WMTS_FLUX_MAX))); return true; } catch (e) { return false; }
}

// Les entrées rendues sont gardées tant que ni les flux ni la clé ne changent :
// fonds.js retrouve l'entrée d'une couche par identité (fondsLayerName).
let _wmtsBasesMemo = { sig: null, bases: [] };

/**
 * Les flux comme fonds du catalogue (même forme que MAP_LAYERS) : famille
 * « wmts » au menu, satellite pour la règle des routes, sans routes attitrées.
 * Un flux Airbus sans clé est écarté, comme un fond dont la clé personnelle manque.
 */
function wmtsUserBases(storage = globalThis.localStorage) {
    const sig = `${_wmtsRead(storage, WMTS_FLUX_KEY) || ''}\u0000${airbusKey(storage)}\u0000${AIRBUS_PROXY_URL}`;
    if (sig === _wmtsBasesMemo.sig) return _wmtsBasesMemo.bases;
    const key = airbusKey(storage);
    const bases = wmtsFluxList(storage).map(f => {
        const url = f.provider === 'airbus' ? viaAirbusProxy(f.template, AIRBUS_PROXY_URL, key) : f.template;
        if (!url) return null;
        return {
            id: f.id, kind: 'sat', family: 'wmts', roads: null, user: true,
            name: f.name, shortName: f.name, attribution: f.attribution || wmtsHostOf(f.template),
            maxZoom: f.maxZoom, bounds: f.bounds,
            layers: [{ url, type: 'xyz', minZoom: f.minZoom, maxZoom: f.maxZoom, ...(f.bounds ? { bounds: f.bounds } : {}) }],
        };
    }).filter(Boolean);
    _wmtsBasesMemo = { sig, bases };
    return bases;
}

/** Gabarit {z}/{x}/{y} (ou {TileMatrix}/{TileCol}/{TileRow}) saisi tel quel. */
const isTileTemplate = url => /\{(?:z|TileMatrix)\}/i.test(url) && /\{(?:x|TileCol)\}/i.test(url) && /\{(?:y|TileRow)\}/i.test(url);
const _asXyz = url => url.replace(/\{TileMatrix\}/gi, '{z}').replace(/\{TileCol\}/gi, '{x}').replace(/\{TileRow\}/gi, '{y}');
const _wmtsNewId = () => `wmts_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * Lit un flux saisi et rend ce qu'il faut retenir, ou lève une erreur dont le
 * message s'affiche tel quel. `fetchFn` est fourni par les tests (aucun réseau).
 */
async function resolveWmtsFlux(input, { name = '', fetchFn = globalThis.fetch, key = airbusKey(), proxy = AIRBUS_PROXY_URL } = {}) {
    const url = String(input || '').trim();
    if (!/^https:\/\/[^\s]+$/i.test(url)) throw new Error('Adresse https:// attendue.');
    const provider = isAirbusUrl(url) ? 'airbus' : null;
    if (provider && !proxy) throw new Error('Aucun worker Airbus (AIRBUS_PROXY_URL).');
    if (provider && !key) throw new Error('Clé d’API Airbus OneAtlas manquante.');
    const label = String(name || '').trim();
    const attribution = provider ? '© Airbus DS' : wmtsHostOf(url);
    if (isTileTemplate(url)) {
        return wmtsCleanFlux({ id: _wmtsNewId(), name: label || wmtsHostOf(url), url, template: _asXyz(url), minZoom: 0, maxZoom: 19, provider, attribution });
    }
    const get = async address => {
        const target = provider ? viaAirbusProxy(address, proxy, key) : address;
        let res;
        try { res = await fetchFn(target, { headers: { Accept: 'application/xml, text/xml, */*' } }); }
        catch (e) { throw new Error(provider ? 'Worker Airbus injoignable (hors ligne ?).' : 'Flux injoignable : hors ligne, ou serveur qui refuse les requêtes d’une page web (CORS).'); }
        if (res.status === 401 || res.status === 403) throw new Error(provider ? 'Clé Airbus refusée, ou image hors de vos droits.' : `Accès refusé (HTTP ${res.status}).`);
        if (!res.ok) throw new Error(`Flux en erreur (HTTP ${res.status}).`);
        return res.text();
    };
    let text = await get(url);
    if (!isWmtsCapabilities(text) && !/request=/i.test(url)) text = await get(`${url}${url.includes('?') ? '&' : '?'}SERVICE=WMTS&REQUEST=GetCapabilities`);
    if (!isWmtsCapabilities(text)) throw new Error('Cette adresse ne rend pas un GetCapabilities WMTS.');
    const source = wmtsTileSource(parseWmtsCapabilities(text), { baseUrl: url });
    if (source.error) throw new Error(`Flux illisible : ${source.error}.`);
    return wmtsCleanFlux({ id: _wmtsNewId(), name: label || source.name, url, template: source.template,
        minZoom: source.minZoom, maxZoom: source.maxZoom, bounds: source.bounds, provider, attribution });
}

// ── Saisie ────────────────────────────────────────────────────────────────

/** Fenêtre de saisie : adresse, nom, clé Airbus. Rend { url, name, key } ou null. */
function _wmtsDialog(values, error) {
    return new Promise(resolve => {
        const dlg = document.createElement('dialog');
        dlg.className = 'wmts-dialog';
        dlg.innerHTML = `<form method="dialog">
            <h3>Ajouter un flux WMTS</h3>
            <p class="wmts-dialog-msg"></p>
            <label>Adresse du flux<input name="url" type="url" required autocomplete="off" placeholder="https://…/wmts"></label>
            <label>Nom (facultatif)<input name="name" autocomplete="off"></label>
            <label>Clé d’API Airbus OneAtlas (flux Airbus seulement)<input name="key" type="password" autocomplete="off"></label>
            <div class="wmts-dialog-actions"><button type="button" value="cancel">Annuler</button><button type="submit" value="ok">Ajouter</button></div>
        </form>`;
        const form = dlg.querySelector('form');
        const msg = dlg.querySelector('.wmts-dialog-msg');
        msg.textContent = error || 'Adresse du GetCapabilities du flux (ou gabarit de tuiles avec {z}, {x}, {y}). Le flux devient un fond de carte : carroyage, export de zone et Créer MBTiles ; les surcouches de routes se cochent par-dessus.';
        msg.classList.toggle('is-error', !!error);
        for (const k of ['url', 'name', 'key']) form.elements[k].value = values[k] || '';
        let result = null;
        form.addEventListener('submit', () => { result = { url: form.elements.url.value.trim(), name: form.elements.name.value.trim(), key: form.elements.key.value.trim() }; });
        dlg.querySelector('button[value="cancel"]').addEventListener('click', () => dlg.close());
        dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
        document.body.append(dlg);
        dlg.showModal();
    });
}

/**
 * « ＋ Flux WMTS… » : saisie jusqu'à ce que le flux se lise ou qu'on renonce.
 * Le flux lu est retenu et choisi comme fond. Rend le flux, ou null.
 */
async function wmtsFluxAdd({ fetchFn = globalThis.fetch, storage = globalThis.localStorage } = {}) {
    let values = { url: '', name: '', key: airbusKey(storage) }, error = '';
    for (;;) {
        values = await _wmtsDialog(values, error);
        if (!values) return null;
        if (isAirbusUrl(values.url) && values.key) setAirbusKey(values.key, storage);
        try {
            const flux = await resolveWmtsFlux(values.url, { name: values.name, fetchFn, key: airbusKey(storage) });
            if (!wmtsFluxWrite([...wmtsFluxList(storage), flux], storage)) alert('Flux affiché, mais il ne sera pas retenu après fermeture (stockage indisponible).');
            fondsRefresh();
            fondsSet({ base: flux.id });
            return flux;
        } catch (e) {
            error = `⚠ ${e?.message || e}`;
        }
    }
}

/** ✕ d'un flux : retiré de ce poste, après confirmation. */
function wmtsFluxRemove(id, { storage = globalThis.localStorage, ask = true } = {}) {
    const flux = wmtsFluxList(storage).find(f => f.id === id);
    if (!flux || (ask && !confirm(`Retirer le flux « ${flux.name} » des fonds de carte ?`))) return false;
    wmtsFluxWrite(wmtsFluxList(storage).filter(f => f.id !== id), storage);
    fondsRefresh();
    return true;
}

Object.assign(window, {
    WMTS_FLUX_KEY, AIRBUS_KEY_STORAGE, AIRBUS_HOST, isAirbusUrl, viaAirbusProxy, airbusKey, setAirbusKey,
    wmtsCleanFlux, wmtsFluxList, wmtsFluxWrite, wmtsUserBases, isTileTemplate, resolveWmtsFlux, wmtsFluxAdd, wmtsFluxRemove,
});
