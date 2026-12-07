// Tests de offlineIndex.js (adresses, lieux et réseau routier rangés dans un MBTiles), sans navigateur :
//   node tools/test_offline_index.mjs
//   node tools/test_offline_index.mjs --regenerer   (réécrit offlineIndex.js depuis CadoTour voisin)
//
// offlineIndex.js est une COPIE CONFORME de offlineIndex.js de CadoTour (module ES là-bas, script classique ici) :
// même corps, à l'indentation près. Il se régénère depuis CadoTour, jamais à la main. Si le dépôt CadoTour est voisin
// (../CadoTour ou ../VirtualTour), les deux corps sont comparés. Le fichier écrit est relu par node:sqlite (Node 22+)
// avec les requêtes du lecteur de CadoTour.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CADO = [`${ROOT}../CadoTour/offlineIndex.js`, `${ROOT}../VirtualTour/offlineIndex.js`].find(existsSync);
const MARK = '// ── Normalisation';

const HEADER = `// offlineIndex.js — Adresses, lieux et réseau routier rangés DANS le .mbtiles créé (« Adresses et guidage hors
// ligne » de Créer MBTiles), pour la recherche et l'itinéraire hors ligne dans CadoTour.
//
// Tables ajoutées au fichier (le relief a déjà la sienne, \`terrain_tiles\`) :
//   addresses, address_words, places, place_words   métadonnées addr_index = 1, addr_source, addr_date…
//   road_nodes, road_edges                          métadonnées road_graph = 1, road_source, road_date…
// Le détail des colonnes est dans offlineIndex.js de CadoTour.
//
// COPIE CONFORME de offlineIndex.js de CadoTour (module ES là-bas, script classique ici) : même corps, à
// l'indentation près — seul cet emballage diffère. Il se régénère depuis CadoTour
// (node tools/test_offline_index.mjs --regenerer), jamais à la main ; toute évolution se fait des deux côtés, dans la
// même passe, et tools/test_offline_index.mjs le vérifie.
//
// API exposée sur window : les fonctions et constantes exportées par le module de CadoTour (writeAddressIndex,
// writeRoadGraph, roadGraphFromOsm, osmPlaces, osmAddresses, banCsvReader, overpassQuery…).
`;

const bodyOfCado = src => src.replace(/\r\n/g, '\n').slice(src.indexOf(MARK)).replace(/^export (function|const) /gm, '$1 ').trimEnd();
const exportsOfCado = src => [...src.matchAll(/^export (?:function|const) (\w+)/gm)].map(m => m[1]);

function wrap(src) {
    const body = bodyOfCado(src).split('\n').map(l => (l ? '    ' + l : l)).join('\n');
    const names = exportsOfCado(src).map(n => `    global.${n} = ${n};`).join('\n');
    return `${HEADER}\n(function (global) {\n    'use strict';\n\n${body}\n\n${names}\n})(typeof window !== 'undefined' ? window : globalThis);\n`;
}

if (process.argv.includes('--regenerer')) {
    if (!CADO) { console.error('CadoTour introuvable (../CadoTour ou ../VirtualTour).'); process.exit(1); }
    writeFileSync(`${ROOT}offlineIndex.js`, wrap(readFileSync(CADO, 'utf8')));
    console.log('offlineIndex.js régénéré depuis', CADO);
}

const SOURCE = readFileSync(`${ROOT}offlineIndex.js`, 'utf8');
const context = { Math, Number, String, Object, Array, Set, Map, JSON, Error, RegExp, parseFloat };
context.window = context;
vm.createContext(context);
vm.runInContext(SOURCE, context, { filename: 'offlineIndex.js' });
const ix = context;

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('copie conforme de CadoTour (si le dépôt est voisin)', () => {
    if (!CADO) { console.log('     (CadoTour absent : vérification sautée)'); return; }
    const theirs = readFileSync(CADO, 'utf8');
    assert.equal(SOURCE, wrap(theirs), 'offlineIndex.js diffère de celui de CadoTour : node tools/test_offline_index.mjs --regenerer');
});

test('normalisation commune', () => {
    assert.equal(ix.normalizeSearch(' Bois-d’Arcy '), 'bois d arcy');
    assert.equal(ix.normalizeSearch('Œuvre Émile'), 'oeuvre emile');
});

test('écriture dans une base SQLite, relue par les requêtes de CadoTour', async () => {
    let DatabaseSync;
    try { ({ DatabaseSync } = await import('node:sqlite')); } catch { console.log('     (node:sqlite absent : sauté)'); return; }
    const db = new DatabaseSync(':memory:');
    const sql = { exec: s => db.exec(s), insert: s => { const st = db.prepare(s); return p => st.run(...p); } };
    const read = ix.banCsvReader('id;numero;rep;nom_voie;code_postal;nom_commune;lon;lat');
    const addresses = ['a;12;;Rue des Lilas;78390;Bois-d\'Arcy;2.0231;48.8001', 'b;5;;Rue Lointaine;13001;Marseille;5.37;43.29'].map(read);
    const inside = (lat, lon) => lat > 48 && lat < 49 && lon > 1 && lon < 3;
    const n = ix.writeAddressIndex(sql, { addresses, places: ix.osmPlaces([{ type: 'node', lat: 48.8, lon: 2.02, tags: { amenity: 'townhall', name: 'Mairie' } }]),
        source: 'BAN', date: '2026-12-07', inside });
    assert.deepEqual({ ...n }, { addresses: 1, places: 1 });
    const hit = db.prepare("SELECT t.street FROM address_words w JOIN addresses t ON t.id = w.id WHERE w.word >= ? AND w.word < ?").all('lil', 'lil￿');
    assert.equal(hit[0].street, 'Rue des Lilas');
    const g = ix.roadGraphFromOsm([
        { type: 'node', id: 1, lat: 48.0, lon: 2.0 }, { type: 'node', id: 2, lat: 48.0, lon: 2.001 }, { type: 'node', id: 3, lat: 48.001, lon: 2.001 },
        { type: 'way', id: 10, nodes: [1, 2, 3], tags: { highway: 'residential', name: 'Rue A' } },
        { type: 'way', id: 11, nodes: [2, 3], tags: { highway: 'footway' } },
    ]);
    assert.deepEqual({ ...ix.writeRoadGraph(sql, g, { source: 'OSM', date: '2026-12-07' }) }, { nodes: 3, edges: 3 });
    const meta = Object.fromEntries(db.prepare('SELECT name, value FROM metadata').all().map(r => [r.name, r.value]));
    assert.equal(meta.addr_index, '1');
    assert.equal(meta.road_graph, '1');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM road_edges WHERE access = 48').get().n, 1, 'le chemin piéton');
});

test('requêtes Overpass', () => {
    assert.match(ix.overpassQuery('roads', [2, 48, 3, 49]), /\(48,2,49,3\)/);
    assert.match(ix.overpassQuery('addresses', [2, 48, 3, 49]), /addr:housenumber/);
});

let failed = 0;
for (const { name, fn } of tests) {
    try { await fn(); console.log(`  ✓ ${name}`); }
    catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.stack || e}`); }
}
console.log(failed ? `${failed} échec(s)` : `${tests.length} tests réussis`);
process.exit(failed ? 1 : 0);
