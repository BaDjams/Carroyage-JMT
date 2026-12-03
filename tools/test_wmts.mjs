// Flux WMTS saisis (wmtsFlux.js, wmtsCapabilities.js) : lus depuis leur
// GetCapabilities, proposés comme fonds (famille « Flux WMTS », fonds.js), les
// surcouches de routes au choix par-dessus, Airbus OneAtlas par son worker.
// node tools/test_wmts.mjs — aucune requête ne sort : le réseau est simulé.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function page() {
    const store = new Map();
    const ctx = {
        Math, Number, String, Object, Array, Map, Set, JSON, URL, URLSearchParams, Promise, Error, RegExp, Date, console,
        localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
        confirm: () => true, alert: () => {},
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    for (const file of ['map-layers.js', 'wmtsCapabilities.js', 'wmtsFlux.js', 'fonds.js']) vm.runInContext(readFileSync(`${ROOT}${file}`, 'utf8'), ctx, { filename: file });
    vm.runInContext('Object.assign(globalThis, { MAP_LAYERS, MAP_OVERLAYS })', ctx);
    return { ctx, store };
}
const plain = v => JSON.parse(JSON.stringify(v));

const scale = z => 559082264.0287178 / 2 ** z;
const capabilities = (titre, gabarit, { zooms = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18], emprise = '' } = {}) => `<?xml version="1.0"?>
<Capabilities xmlns="http://www.opengis.net/wmts/1.0" xmlns:ows="http://www.opengis.net/ows/1.1" version="1.0.0"><Contents>
  <Layer><ows:Title>${titre}</ows:Title><ows:Identifier>rgb</ows:Identifier>${emprise}
    <Style isDefault="true"><ows:Identifier>default</ows:Identifier></Style><Format>image/png</Format>
    <TileMatrixSetLink><TileMatrixSet>PM</TileMatrixSet></TileMatrixSetLink>
    <ResourceURL format="image/png" resourceType="tile" template="${gabarit}"/></Layer>
  <TileMatrixSet><ows:Identifier>PM</ows:Identifier><ows:SupportedCRS>urn:ogc:def:crs:EPSG::3857</ows:SupportedCRS>
    ${zooms.map(z => `<TileMatrix><ows:Identifier>${z}</ows:Identifier><ScaleDenominator>${scale(z)}</ScaleDenominator>
      <TopLeftCorner>-20037508.3427892 20037508.3427892</TopLeftCorner><TileWidth>256</TileWidth><TileHeight>256</TileHeight>
      <MatrixWidth>${2 ** z}</MatrixWidth><MatrixHeight>${2 ** z}</MatrixHeight></TileMatrix>`).join('')}
  </TileMatrixSet></Contents></Capabilities>`;
const EMPRISE = '<ows:WGS84BoundingBox><ows:LowerCorner>-4.6 48.3</ows:LowerCorner><ows:UpperCorner>-4.4 48.5</ows:UpperCorner></ows:WGS84BoundingBox>';
const reponse = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => body });

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('copie conforme de wmtsCapabilities.js de CadoTour (si le dépôt est voisin)', () => {
    const cado = [`${ROOT}../CadoTour/wmtsCapabilities.js`, `${ROOT}../VirtualTour/wmtsCapabilities.js`].find(existsSync);
    if (!cado) { console.log('     (CadoTour absent : vérification sautée)'); return; }
    const from = s => s.replace(/\r\n/g, '\n').slice(s.replace(/\r\n/g, '\n').indexOf("/** Dénominateur d'échelle"));
    const ours = from(readFileSync(`${ROOT}wmtsCapabilities.js`, 'utf8')).replace(/\n\n {4}global\.[\s\S]*$/, '')
        .split('\n').map(l => l.replace(/^ {4}/, '')).join('\n').trimEnd();
    const theirs = from(readFileSync(cado, 'utf8')).replace(/^export (function|const) /gm, '$1 ').trimEnd();
    assert.equal(ours, theirs);
});

test('flux lu sur son GetCapabilities : gabarit, niveaux, emprise', async () => {
    const { ctx } = page();
    const vus = [];
    const flux = await ctx.resolveWmtsFlux('https://wmts.exemple.test/wmts', {
        fetchFn: async url => { vus.push(url); return reponse(capabilities('Ortho d’essai', 'https://wmts.exemple.test/t/{TileMatrixSet}/{TileMatrix}/{TileCol}/{TileRow}.png', { zooms: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], emprise: EMPRISE })); },
    });
    assert.deepEqual(vus, ['https://wmts.exemple.test/wmts']);
    assert.equal(flux.name, 'Ortho d’essai');
    assert.equal(flux.template, 'https://wmts.exemple.test/t/PM/{z}/{x}/{y}.png');
    assert.equal(flux.minZoom, 5); assert.equal(flux.maxZoom, 17);
    assert.deepEqual(plain(flux.bounds), [-4.6, 48.3, -4.4, 48.5]);
    assert.equal(flux.provider, null);
});

test('adresse sans réponse de GetCapabilities : redemandée avec REQUEST=GetCapabilities ; erreurs en clair', async () => {
    const { ctx } = page();
    const vus = [];
    await ctx.resolveWmtsFlux('https://wmts.exemple.test/service', {
        fetchFn: async url => { vus.push(url); return reponse(/GetCapabilities/.test(url) ? capabilities('X', 'https://wmts.exemple.test/{TileMatrix}/{TileCol}/{TileRow}.png') : '<html/>'); },
    });
    assert.deepEqual(vus, ['https://wmts.exemple.test/service', 'https://wmts.exemple.test/service?SERVICE=WMTS&REQUEST=GetCapabilities']);
    await assert.rejects(ctx.resolveWmtsFlux('http://wmts.exemple.test/wmts', { fetchFn: async () => reponse('') }), /https:\/\/ attendue/);
    await assert.rejects(ctx.resolveWmtsFlux('https://wmts.exemple.test/wmts', { fetchFn: async () => reponse('', 500) }), /HTTP 500/);
    await assert.rejects(ctx.resolveWmtsFlux('https://wmts.exemple.test/wmts', { fetchFn: async () => { throw new TypeError('CORS'); } }), /injoignable/);
    const gabarit = await ctx.resolveWmtsFlux('https://tuiles.exemple.test/{z}/{x}/{y}.png', { fetchFn: async () => { throw new Error('rien à lire'); } });
    assert.equal(gabarit.template, 'https://tuiles.exemple.test/{z}/{x}/{y}.png');
});

test('Airbus OneAtlas : GetCapabilities et tuiles par le worker, clé en paramètre ; sans clé, refusé', async () => {
    const { ctx } = page();
    const ITEM = 'https://access.foundation.api.oneatlas.airbus.com/api/v1/items/86e1382b-12f1-4f6a-aecb-d6bc894b7061/wmts';
    await assert.rejects(ctx.resolveWmtsFlux(ITEM, { key: '', fetchFn: async () => reponse('') }), /Clé d’API Airbus/);
    const vus = [];
    const flux = await ctx.resolveWmtsFlux(ITEM, { key: 'cle-essai', fetchFn: async url => {
        vus.push(url);
        return reponse(capabilities('Pléiades Neo', `${ITEM}/tiles/{TileMatrix}/{TileCol}/{TileRow}.png`, { emprise: EMPRISE }));
    } });
    assert.deepEqual(vus, [`https://cadotour-airbus.bureau-cado.workers.dev/api/v1/items/86e1382b-12f1-4f6a-aecb-d6bc894b7061/wmts?key=cle-essai`]);
    assert.equal(flux.provider, 'airbus');
    assert.ok(!JSON.stringify(flux).includes('cle-essai'), 'la clé ne se range jamais dans le flux');
    await assert.rejects(ctx.resolveWmtsFlux(ITEM, { key: 'mauvaise', fetchFn: async () => reponse('', 401) }), /Clé Airbus refusée/);

    // Fond tiré du flux : tuiles par le worker, avec la clé retenue ; sans clé, pas de fond.
    ctx.wmtsFluxWrite([flux]);
    assert.equal(ctx.wmtsUserBases().length, 0);
    ctx.setAirbusKey('cle-essai');
    const [fond] = ctx.wmtsUserBases();
    assert.equal(fond.layers[0].url, 'https://cadotour-airbus.bureau-cado.workers.dev/api/v1/items/86e1382b-12f1-4f6a-aecb-d6bc894b7061/wmts/tiles/{z}/{x}/{y}.png?key=cle-essai');
    assert.equal(ctx.tileUrlFor(fond.layers[0], 14, 7900, 5600), 'https://cadotour-airbus.bureau-cado.workers.dev/api/v1/items/86e1382b-12f1-4f6a-aecb-d6bc894b7061/wmts/tiles/14/7900/5600.png?key=cle-essai');
});

test('un flux est un fond : famille « Flux WMTS », aucune route d’office, routes au choix par-dessus, retenu', async () => {
    const { ctx, store } = page();
    const flux = await ctx.resolveWmtsFlux('https://wmts.exemple.test/wmts', {
        fetchFn: async () => reponse(capabilities('Ortho d’essai', 'https://wmts.exemple.test/t/{TileMatrix}/{TileCol}/{TileRow}.png', { zooms: [10, 11, 12, 13, 14, 15, 16, 17, 18], emprise: EMPRISE })),
    });
    ctx.wmtsFluxWrite([flux]);
    ctx.fondsRefresh();
    const fond = ctx.fondsCatalogue().bases.find(b => b.id === flux.id);
    assert.equal(ctx.fondsFamily(fond), 'wmts');
    assert.ok(ctx.FOND_KINDS.some(k => k.kind === 'wmts'));

    ctx.fondsSet({ base: flux.id });
    assert.deepEqual(plain(ctx.fondsState()), { base: flux.id, overlays: [], roads: null }, 'une route posée d’office sur un flux');
    ctx.fondsSet({ overlays: ['google_routes'] });
    const config = ctx.fondsConfig();
    assert.equal(config.name, 'Ortho d’essai + Routes Google');
    assert.deepEqual(plain(config.layers.map(l => l.url.slice(0, 26))), ['https://wmts.exemple.test/', 'https://mt0.google.com/vt/']);
    assert.equal(config.maxZoom, 18);
    assert.equal(ctx.fondsLayerName(config.layers[0]), 'Ortho d’essai');

    // Relu au lancement suivant : le flux reste le fond, la route choisie aussi.
    const suivant = page();
    for (const [k, v] of store) suivant.store.set(k, v);
    assert.deepEqual(plain(suivant.ctx.fondsState()), { base: flux.id, overlays: ['google_routes'], roads: 'google_routes' });

    // Retiré : le fond par défaut reprend.
    assert.equal(ctx.wmtsFluxRemove(flux.id), true);
    assert.equal(ctx.fondsState().base, 'google_satellite');
    assert.equal(ctx.fondsCatalogue().bases.some(b => b.user), false);
});

test('flux retenus : invalides écartés, au plus trente', () => {
    const { ctx, store } = page();
    const bon = { id: 'wmts_a', name: 'A', template: 'https://a.test/{z}/{x}/{y}.png' };
    store.set('cjmt.wmts.flux', JSON.stringify([bon, { id: 'x', template: 'https://b.test/{z}/{x}/{y}' }, { id: 'wmts_c', template: 'http://c.test/{z}/{x}/{y}' }]));
    assert.deepEqual(ctx.wmtsFluxList().map(f => f.id), ['wmts_a']);
    ctx.wmtsFluxWrite(Array.from({ length: 40 }, (_, i) => ({ ...bon, id: `wmts_${i}` })));
    assert.equal(ctx.wmtsFluxList().length, 30);
    store.set('cjmt.wmts.flux', '{illisible');
    assert.deepEqual(plain(ctx.wmtsFluxList()), []);
});

let failed = 0;
for (const { name, fn } of tests) {
    try {
        await fn();
        console.log(`ok   ${name}`);
    } catch (e) {
        failed++;
        console.log(`ÉCHEC ${name}\n     ${e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n     ') : e}`);
    }
}
console.log(`\n${tests.length - failed}/${tests.length} tests réussis`);
process.exit(failed ? 1 : 0);
