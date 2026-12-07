// Parcours réel : « Créer MBTiles » avec « Adresses et guidage hors ligne ».
// node tools/test_offline_index_browser.mjs [<module-playwright>]
//
// Zone en polygone près de Bois-d'Arcy ; la Base Adresse Nationale (export du département, gzip) et OpenStreetMap
// (Overpass) sont simulés par le parcours : aucune requête ne sort. Le fichier produit porte adresses, lieux et
// réseau routier de la zone seule ; si CadoTour est voisin (../CadoTour ou ../VirtualTour), sa recherche et son
// itinéraire hors ligne y sont rejoués. Un second passage : BAN injoignable, adresses d'OpenStreetMap, et le bilan le
// dit. Un troisième : Overpass saturé, requêtes reprises l'une après l'autre, lieux non inclus sans perdre les adresses.
// Enfin, une zone trop grande refuse le réseau routier.
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('..', import.meta.url)), require = createRequire(import.meta.url);
const { chromium } = process.argv[2] ? require(path.resolve(process.argv[2])) : await import('playwright');
const { DatabaseSync } = await import('node:sqlite');
const server = http.createServer((req, res) => {
    try {
        const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
        const file = path.resolve(root, '.' + (name === '/' ? '/index.html' : name));
        if (path.relative(root, file).startsWith('..')) { res.writeHead(403); res.end(); return; }
        res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : /\.(mjs|js)$/.test(file) ? 'text/javascript' : file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'application/octet-stream');
        res.end(readFileSync(file));
    } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.CADO_TEST_BROWSER ? { executablePath: process.env.CADO_TEST_BROWSER } : {}) });

// Polygone : triangle 48.79–48.81 N, 2.00–2.04 E. Le CSV du département porte aussi des adresses hors du polygone
// (dans son emprise et au-delà).
const BAN = `id;id_fantoir;numero;rep;nom_voie;code_postal;code_insee;nom_commune;code_insee_ancienne_commune;nom_ancienne_commune;x;y;lon;lat
a;;12;;Rue des Lilas;78390;78073;Bois-d'Arcy;;;0;0;2.0200;48.7960
b;;14;bis;Rue des Lilas;78390;78073;Bois-d'Arcy;;;0;0;2.0210;48.7962
c;;3;;Avenue Émile Zola;78390;78073;Bois-d'Arcy;;;0;0;2.0250;48.7970
d;;7;;Rue Hors Polygone;78390;78073;Bois-d'Arcy;;;0;0;2.0100;48.8095
e;;9;;Rue Lointaine;78000;78646;Versailles;;;0;0;2.1300;48.8000
`;
// Voies : un carré de rues dans le polygone, dont une à sens unique, et une rue hors de l'emprise.
const node = (id, lat, lon) => ({ type: 'node', id, lat, lon });
const ROADS = { elements: [
    node(1, 48.7955, 2.0180), node(2, 48.7955, 2.0260), node(3, 48.7985, 2.0260), node(4, 48.7985, 2.0180),
    node(8, 48.9000, 2.5000), node(9, 48.9010, 2.5010),
    { type: 'way', id: 10, nodes: [1, 2], tags: { highway: 'residential', name: 'Rue des Lilas' } },
    { type: 'way', id: 11, nodes: [2, 3], tags: { highway: 'residential', name: 'Avenue Émile Zola', oneway: 'yes' } },
    { type: 'way', id: 12, nodes: [3, 4], tags: { highway: 'tertiary', name: 'Rue Haute' } },
    { type: 'way', id: 13, nodes: [4, 1], tags: { highway: 'residential' } },
    { type: 'way', id: 14, nodes: [8, 9], tags: { highway: 'residential', name: 'Ailleurs' } },
] };
const PLACES = { elements: [
    { type: 'node', id: 20, lat: 48.797, lon: 2.022, tags: { amenity: 'townhall', name: 'Mairie de Bois-d’Arcy' } },
    { type: 'node', id: 21, lat: 48.797, lon: 2.022, tags: { amenity: 'bench', name: 'Banc' } },
] };
const OSM_ADDR = { elements: [
    { type: 'node', id: 30, lat: 48.7965, lon: 2.0230, tags: { 'addr:housenumber': '5', 'addr:street': 'Rue du Moulin', 'addr:city': 'Bois-d’Arcy' } },
] };

const CADO = ['../CadoTour', '../VirtualTour'].map(d => path.resolve(root, d)).find(d => existsSync(path.join(d, 'offlineRoutes.js')));

async function scenario(page, { banOk, busy = false }) {
    // busy : serveurs Overpass saturés — les deux premiers essais de chaque requête sont refusés (429 sans en-tête CORS,
    // vus par le navigateur comme une erreur réseau), et les lieux ne passent jamais (504).
    const asked = { overpass: [], ban: [], tries: new Map(), inFlight: 0, maxInFlight: 0 };
    await page.unroute('**/*').catch(() => {});
    await page.route('**/*', async route => {
        const req = route.request(), url = req.url();
        if (url.startsWith(base)) return route.continue();
        const cors = { 'Access-Control-Allow-Origin': '*' };
        if (/\/api\/interpreter/.test(url)) {
            const q = new URLSearchParams(req.postData() || '').get('data') || '';
            asked.overpass.push(q);
            asked.inFlight++; asked.maxInFlight = Math.max(asked.maxInFlight, asked.inFlight);
            await new Promise(r => setTimeout(r, 100));   // le temps qu'une requête simultanée se voie
            asked.inFlight--;
            const tries = (asked.tries.get(q) || 0) + 1;
            asked.tries.set(q, tries);
            if (busy && /amenity|place/.test(q) && !/addr:housenumber|highway|admin_level/.test(q)) {
                return route.fulfill({ status: 504, headers: cors, body: '' });
            }
            if (busy && tries <= 2) return route.fulfill({ status: 429, body: '' });
            const body = /admin_level/.test(q) ? { elements: [{ type: 'relation', id: 7457, tags: { 'ref:INSEE': '78', name: 'Yvelines' } }] }
                : /highway/.test(q) ? ROADS : /addr:housenumber/.test(q) ? OSM_ADDR : PLACES;
            return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        }
        if (/adresse\.data\.gouv\.fr\/data\/ban\/adresses\/latest\/csv\/adresses-78\.csv\.gz$/.test(url)) {
            asked.ban.push(url);
            return banOk ? route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'application/gzip' }, body: gzipSync(BAN) })
                : route.fulfill({ status: 503, headers: cors, body: '' });
        }
        if (/^https:\/\/tuiles\.test\//.test(url)) return route.fulfill({ status: 404, headers: cors, body: '' });
        return route.abort();
    });
    await page.evaluate(() => {
        creatorMap.fire(L.Draw.Event.CREATED, { layer: L.polygon([[48.79, 2.00], [48.81, 2.00], [48.79, 2.04]]), layerType: 'polygon' });
        for (const id of ['creator-offline-addr', 'creator-offline-places', 'creator-offline-roads']) {
            const box = document.getElementById(id); box.checked = true; box.dispatchEvent(new Event('change'));
        }
        window.showSaveFilePicker = undefined;
    });
    await page.evaluate(b => OVERPASS_RETRY_MS.splice(0, Infinity, ...(b ? [0, 50, 50] : [0, 15000, 45000])), busy);
    const download = page.waitForEvent('download', { timeout: 120000 });
    await page.locator('#creator-start-btn').click();
    const file = await (await download).path();
    const report = await page.locator('#creator-jobs-list > div').first().textContent();
    return { file, asked, report };
}

try {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1500, height: 1100 }, acceptDownloads: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', async d => { errors.push(d.message()); await d.dismiss(); });
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await page.locator('button[data-mode="creator"]').click();
    await page.waitForFunction(() => typeof MbtilesJob === 'function' && typeof collectOfflineData === 'function' && creatorMap);
    await page.evaluate(() => {
        MAP_LAYERS.push({ id: 'essai', name: 'Essai', maxZoom: 19, layers: [{ url: 'https://tuiles.test/{z}/{x}/{y}.png', type: 'xyz' }] });
        fondsSet({ base: 'essai', overlays: [] });
        document.querySelectorAll('.zoom-checkbox-label').forEach(el => el.classList.toggle('checked', el.dataset.zoom === '12'));
        // Tuiles absentes (404) : le travail continue sans elles.
        askLostTiles.answer = () => 'continue';
    });
    // La source des adresses ne s'affiche qu'avec la case.
    assert.equal(await page.locator('#creator-offline-addr-opts').isHidden(), true);

    // ---- BAN joignable ----
    const ok = await scenario(page, { banOk: true });
    assert.equal(ok.asked.ban.length, 1, 'un seul département');
    const db = new DatabaseSync(ok.file, { readOnly: true });
    const meta = Object.fromEntries(db.prepare('SELECT name, value FROM metadata').all().map(r => [r.name, r.value]));
    assert.equal(meta.addr_index, '1');
    assert.equal(meta.road_graph, '1');
    assert.match(meta.addr_source, /BAN/);
    assert.match(meta.offline_attribution, /OpenStreetMap/);
    const streets = db.prepare('SELECT num, street FROM addresses ORDER BY id').all().map(r => `${r.num} ${r.street}`);
    assert.deepEqual(streets, ['12 Rue des Lilas', '14bis Rue des Lilas', '3 Avenue Émile Zola'], 'hors du polygone : écartées');
    assert.deepEqual(db.prepare('SELECT name FROM places').all().map(r => r.name), ['Mairie de Bois-d’Arcy']);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM road_edges').get().n, 4, 'la rue hors de la zone est écartée');
    assert.match(ok.report, /3 adresses, 1 lieu(?!x)/);
    assert.match(ok.report, /4 tronçons/);

    // ---- Relu par CadoTour : recherche et itinéraire hors ligne ----
    let cado = 'CadoTour absent : relecture sautée';
    if (CADO) {
        const all = async (sql, params) => db.prepare(sql).all(...(params || [])).map(r => Object.values(r));
        const { searchIndex } = await import(pathToFileURL(path.join(CADO, 'offlineAddresses.js')));
        const found = await searchIndex('14 bis lilas', all);
        assert.equal(found.ban[0].label, "14bis Rue des Lilas 78390 Bois-d'Arcy");
        assert.equal((await searchIndex('mairie', all)).poi[0].label, 'Mairie de Bois-d’Arcy');
        const { loadRoadGraph, routeOnGraph } = await import(pathToFileURL(path.join(CADO, 'offlineRoutes.js')));
        const g = await loadRoadGraph(all);
        const car = await routeOnGraph(g, { lat: 48.7985, lon: 2.0260 }, { lat: 48.7955, lon: 2.0260 }, 'driving', all);
        const walk = await routeOnGraph(g, { lat: 48.7985, lon: 2.0260 }, { lat: 48.7955, lon: 2.0260 }, 'walking', all);
        assert.ok(car.distanceKm > 1, `voiture à rebours du sens unique : le tour, ${car.distanceKm} km`);
        assert.ok(walk.distanceKm < 0.4, `à pied : tout droit, ${walk.distanceKm} km`);
        cado = `CadoTour y trouve « ${found.ban[0].label} » et trace ${car.distanceKm.toFixed(2)} km en voiture, ${walk.distanceKm.toFixed(2)} km à pied`;
    }
    db.close();

    // ---- BAN injoignable : adresses d'OpenStreetMap, dit dans le bilan ----
    const fallback = await scenario(page, { banOk: false });
    const db2 = new DatabaseSync(fallback.file, { readOnly: true });
    assert.deepEqual(db2.prepare('SELECT street FROM addresses').all().map(r => r.street), ['Rue du Moulin']);
    assert.match(db2.prepare("SELECT value FROM metadata WHERE name = 'addr_source'").get().value, /OpenStreetMap/);
    db2.close();
    assert.match(fallback.report, /Base Adresse Nationale indisponible.*Fichier BAN déjà téléchargé/);
    assert.equal(ok.asked.maxInFlight, 1, 'une requête Overpass à la fois');

    // ---- Overpass saturé : requêtes l'une après l'autre, reprises ; les lieux échouent sans emporter les adresses ----
    const busy = await scenario(page, { banOk: true, busy: true });
    assert.equal(busy.asked.maxInFlight, 1, 'une requête Overpass à la fois');
    assert.ok([...busy.asked.tries.values()].some(n => n === 3), 'une requête refusée deux fois passe au troisième essai');
    const db3 = new DatabaseSync(busy.file, { readOnly: true });
    assert.equal(db3.prepare('SELECT COUNT(*) n FROM addresses').get().n, 3, 'adresses gardées');
    assert.equal(db3.prepare('SELECT COUNT(*) n FROM places').get().n, 0);
    assert.equal(db3.prepare('SELECT COUNT(*) n FROM road_edges').get().n, 4, 'réseau routier repris');
    db3.close();
    assert.match(busy.report, /Lieux nommés non inclus : serveurs OpenStreetMap \(Overpass\) saturés/);

    // ---- Zone trop grande : réseau routier refusé, et dit ----
    const big = await page.evaluate(() => {
        creatorMap.fire(L.Draw.Event.CREATED, { layer: L.rectangle([[48.0, 1.5], [49.0, 2.5]]), layerType: 'rectangle' });
        return { disabled: document.getElementById('creator-offline-roads').disabled,
            checked: document.getElementById('creator-offline-roads').checked,
            note: document.getElementById('creator-offline-note').textContent };
    });
    assert.deepEqual([big.disabled, big.checked], [true, false]);
    assert.match(big.note, /au-delà des 2\s500 km²/);

    assert.deepEqual(errors, []);
    console.log(`Adresses et guidage hors ligne : fichier écrit et relu. ${cado}.`);
} finally {
    await browser.close();
    server.close();
}
