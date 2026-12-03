// Parcours réel : flux WMTS saisis comme fonds de carte (wmtsFlux.js, fonds.js).
// node tools/test_wmts_browser.mjs <module-playwright>
//
// Un flux ajouté par « ＋ Flux WMTS… » devient le fond choisi, partagé par les
// trois cartes : sa zone se retrouve par ⌖, les routes se posent par-dessus au
// choix, l'export de zone les empile, Créer MBTiles s'arrête à ses niveaux. Un
// flux Airbus passe par son worker, avec la clé. Serveurs simulés : aucune
// requête ne sort.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('..', import.meta.url)), require = createRequire(import.meta.url);
const { chromium } = process.argv[2] ? require(path.resolve(process.argv[2])) : await import('playwright');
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
const browser = await chromium.launch({ headless: true, executablePath: process.env.CADO_TEST_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' });

// PNG RVBA 256 × 256 dont chaque pixel vaut pixel(x, y).
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
};
function png(pixel) {
    const raw = Buffer.alloc(256 * (1 + 256 * 4));
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) raw.set(pixel(x, y), y * (1 + 256 * 4) + 1 + x * 4);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(256, 0); ihdr.writeUInt32BE(256, 4); ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const FLUX = png(() => [32, 160, 64, 255]);
const ROUTES = png((x, y) => (x >= 96 && x < 160 && y >= 96 && y < 160) ? [255, 0, 0, 255] : [0, 0, 0, 0]);
const VIDE = png(() => [0, 0, 0, 0]);


const scale = z => 559082264.0287178 / 2 ** z;
const capabilities = (titre, gabarit) => `<?xml version="1.0"?>
<Capabilities xmlns="http://www.opengis.net/wmts/1.0" xmlns:ows="http://www.opengis.net/ows/1.1" version="1.0.0"><Contents>
  <Layer><ows:Title>${titre}</ows:Title><ows:Identifier>rgb</ows:Identifier>
    <ows:WGS84BoundingBox><ows:LowerCorner>-4.50 48.36</ows:LowerCorner><ows:UpperCorner>-4.40 48.42</ows:UpperCorner></ows:WGS84BoundingBox>
    <Style isDefault="true"><ows:Identifier>default</ows:Identifier></Style><Format>image/png</Format>
    <TileMatrixSetLink><TileMatrixSet>PM</TileMatrixSet></TileMatrixSetLink>
    <ResourceURL format="image/png" resourceType="tile" template="${gabarit}"/></Layer>
  <TileMatrixSet><ows:Identifier>PM</ows:Identifier><ows:SupportedCRS>urn:ogc:def:crs:EPSG::3857</ows:SupportedCRS>
    ${Array.from({ length: 18 }, (_, z) => `<TileMatrix><ows:Identifier>${z}</ows:Identifier><ScaleDenominator>${scale(z)}</ScaleDenominator>
      <TopLeftCorner>-20037508.3427892 20037508.3427892</TopLeftCorner><TileWidth>256</TileWidth><TileHeight>256</TileHeight>
      <MatrixWidth>${2 ** z}</MatrixWidth><MatrixHeight>${2 ** z}</MatrixHeight></TileMatrix>`).join('')}
  </TileMatrixSet></Contents></Capabilities>`;
const WORKER = 'https://cadotour-airbus.bureau-cado.workers.dev';
const ITEM = '86e1382b-12f1-4f6a-aecb-d6bc894b7061';

try {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [], demandes = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', async d => { if (d.type() === 'confirm') { await d.accept(); return; } errors.push(d.message()); await d.dismiss(); });
    await page.route('**/*', route => {
        const url = route.request().url();
        if (url.startsWith(base)) return route.continue();
        const xml = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/xml' };
        const headers = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'image/png' };
        if (url === 'https://wmts.exemple.test/wmts') return route.fulfill({ status: 200, headers: xml, body: capabilities('Ortho d’essai', 'https://wmts.exemple.test/t/{TileMatrixSet}/{TileMatrix}/{TileCol}/{TileRow}.png') });
        if (url.startsWith('https://wmts.exemple.test/t/PM/')) { demandes.push('flux'); return route.fulfill({ status: 200, headers, body: FLUX }); }
        if (url.startsWith(`${WORKER}/api/v1/items/${ITEM}/wmts?`)) {
            demandes.push(`airbus-caps ${new URL(url).searchParams.get('key')}`);
            return route.fulfill({ status: 200, headers: xml, body: capabilities('Pléiades Neo', `https://access.foundation.api.oneatlas.airbus.com/api/v1/items/${ITEM}/wmts/tiles/{TileMatrix}/{TileCol}/{TileRow}.png`) });
        }
        if (url.startsWith(`${WORKER}/api/v1/items/${ITEM}/wmts/tiles/`)) { demandes.push(`airbus ${new URL(url).searchParams.get('key')}`); return route.fulfill({ status: 200, headers, body: FLUX }); }
        if (/TRANSPORTNETWORKS\.ROADS/.test(url)) { demandes.push('routes IGN'); return route.fulfill({ status: 200, headers, body: ROUTES }); }
        if (/\.(png|jpe?g)|wmts|tiles|lyrs=/i.test(url)) return route.fulfill({ status: 200, headers, body: VIDE });
        return route.abort();
    });
    await page.goto(base, { waitUntil: 'load' });
    await page.waitForFunction(() => window.cadoMap && typeof fondsAttach === 'function' && typeof wmtsFluxAdd === 'function');
    await page.evaluate(() => cadoMap.setView([46.6, 2.3], 6, { animate: false }));

    // ---- « ＋ Flux WMTS… » : saisi dans le menu, il devient le fond choisi ----
    const menu = page.locator('#map-viewport .map-base-control');
    const ouvrir = async m => { await m.locator('.map-base-select').click(); await m.locator('.map-base-panel:not(.hidden)').waitFor(); };
    await ouvrir(menu);
    await menu.getByRole('button', { name: '＋ Flux WMTS…' }).click();
    const dlg = page.locator('dialog.wmts-dialog');
    await dlg.locator('input[name="url"]').fill('https://wmts.exemple.test/wmts');
    await dlg.getByRole('button', { name: 'Ajouter' }).click();
    await page.waitForFunction(() => fondsState().base.startsWith('wmts_'));
    const id = await page.evaluate(() => fondsState().base);
    assert.deepEqual(await page.evaluate(() => fondsState()), { base: id, overlays: [], roads: null }, 'route posée d’office sur le flux');
    assert.equal((await menu.locator('.map-base-select').textContent()).trim(), 'Ortho d’essai');

    // ---- ⌖ : la carte se cadre sur la zone du flux, et ses tuiles viennent ----
    await ouvrir(menu);
    assert.ok((await menu.locator('.map-base-family h4').allTextContents()).includes('Flux WMTS'));
    demandes.length = 0;
    await menu.getByRole('button', { name: 'Centrer sur le flux : Ortho d’essai' }).click();
    await page.waitForFunction(() => { const c = cadoMap.getCenter(); return Math.abs(c.lat - 48.39) < 0.01 && Math.abs(c.lng + 4.45) < 0.01; });
    await page.waitForFunction(() => document.querySelectorAll('#map-viewport img.leaflet-tile-loaded').length > 0);
    assert.ok(demandes.includes('flux'), `tuiles demandées : ${[...new Set(demandes)]}`);

    // ---- Routes au choix, par-dessus le flux ----
    await menu.locator('input[data-overlay="ign_routes"]').check();
    assert.deepEqual(await page.evaluate(() => fondsState()), { base: id, overlays: ['ign_routes'], roads: 'ign_routes' });
    await page.keyboard.press('Escape');
    assert.equal((await page.locator('[data-fonds-label="cado"]').textContent()).trim(), 'Ortho d’essai + Routes IGN');

    // ---- Export de zone : le flux et ses routes, empilés ----
    await page.locator('button[data-mode="zone"]').click();
    await page.waitForFunction(() => window.zoneMap && typeof generateZonePNG === 'function');
    assert.equal(await page.locator('#zone-info-layer').textContent(), 'Ortho d’essai + Routes IGN');
    await page.evaluate(() => {
        zoneMap.invalidateSize();
        zoneMap.setView([48.39, -4.45], 15, { animate: false });
        document.getElementById('zone-enable-upscale').checked = false;
        document.querySelector('input[name="zone-grid-choice"][value="none"]').checked = true;
        document.querySelector('input[name="image-format-zone"][value="png"]').checked = true;
        const size = zoneMap.getSize();
        const bounds = L.latLngBounds(zoneMap.containerPointToLatLng([size.x * 0.3, size.y * 0.3]), zoneMap.containerPointToLatLng([size.x * 0.7, size.y * 0.7]));
        zoneMap.fire(L.Draw.Event.CREATED, { layer: L.rectangle(bounds), layerType: 'rectangle' });
    });
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.evaluate(() => generateZonePNG())]);
    const b64 = readFileSync(await download.path()).toString('base64');
    const vu = await page.evaluate(async (b64) => {
        const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height).data;
        let vert = 0, rouge = 0;
        for (let i = 0; i < d.length; i += 4) {
            if (d[i] === 32 && d[i + 1] === 160 && d[i + 2] === 64) vert++;
            if (d[i] === 255 && d[i + 1] === 0 && d[i + 2] === 0) rouge++;
        }
        return { vert, rouge, total: c.width * c.height };
    }, b64);
    assert.ok(vu.vert > vu.total * 0.3, `flux absent de l'image (${vu.vert} px verts)`);
    assert.ok(vu.rouge > vu.total * 0.02, `routes absentes de l'image (${vu.rouge} px rouges)`);

    // ---- Créer MBTiles : même fond, niveaux bornés à ceux du flux ----
    await page.locator('button[data-mode="creator"]').click();
    await page.waitForFunction(() => typeof creatorMap !== 'undefined' && creatorMap && document.querySelector('.zoom-checkbox-label'));
    assert.equal((await page.locator('[data-fonds-label="creator"]').textContent()).trim(), 'Ortho d’essai + Routes IGN (Max Z17)');
    assert.equal(await page.evaluate(() => Math.max(...[...document.querySelectorAll('.zoom-checkbox-label')].map(e => Number(e.dataset.zoom)))), 17);

    // ---- Retenu au rechargement ----
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => typeof fondsState === 'function' && typeof wmtsUserBases === 'function');
    assert.deepEqual(await page.evaluate(() => fondsState()), { base: id, overlays: ['ign_routes'], roads: 'ign_routes' });

    // ---- Airbus OneAtlas : clé saisie, GetCapabilities et tuiles par le worker ----
    await ouvrir(menu);
    await menu.getByRole('button', { name: '＋ Flux WMTS…' }).click();
    await dlg.locator('input[name="url"]').fill(`https://access.foundation.api.oneatlas.airbus.com/api/v1/items/${ITEM}/wmts`);
    await dlg.locator('input[name="key"]').fill('cle-essai');
    await dlg.getByRole('button', { name: 'Ajouter' }).click();
    await page.waitForFunction(id => fondsState().base.startsWith('wmts_') && fondsState().base !== id, id);
    assert.deepEqual(await page.evaluate(() => fondsState().overlays), [], 'nouveau fond : routes au choix, aucune d’office');
    assert.ok(demandes.includes('airbus-caps cle-essai'));
    await page.evaluate(() => cadoMap.setView([48.39, -4.45], 14, { animate: false }));
    await page.waitForFunction(() => document.querySelectorAll('#map-viewport img.leaflet-tile-loaded').length > 0);
    assert.ok(demandes.includes('airbus cle-essai'), `tuiles Airbus : ${[...new Set(demandes)]}`);
    assert.equal(await page.evaluate(() => localStorage.getItem('cjmt.wmts.flux').includes('cle-essai')), false, 'clé rangée dans le flux');

    // ---- ✕ : retirés ; le fond par défaut reprend ----
    await ouvrir(menu);
    await menu.getByRole('button', { name: 'Retirer le flux : Pléiades Neo' }).click();
    await menu.getByRole('button', { name: 'Retirer le flux : Ortho d’essai' }).click();
    assert.equal(await menu.locator('.map-base-user-row').count(), 0);
    assert.equal(await page.evaluate(() => fondsState().base), 'google_satellite');

    assert.deepEqual(errors, []);
    console.log('Flux WMTS : saisi, fond partagé, routes au choix, exporté, Airbus par son worker, retiré.');
} finally {
    await browser.close();
    server.close();
}
