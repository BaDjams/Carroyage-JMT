// Parcours réel : la saisie du code de recréation est épurée et convertie avant d'être
// décodée, et le champ montre le code lu.
// node tools/test_code_recreation_browser.mjs <module-playwright>
//
// Retour utilisateur : un code tapé en minuscules sur un téléphone (première lettre mise
// en majuscule d'office) était « invalide » ; repassé en majuscules, il passait. Les
// deux champs (carroyage rapide, export de zone) reçoivent ici des saisies abîmées.
// Aucune requête ne sort : les tuiles demandées reçoivent une image vide.
import http from 'node:http';
import { readFileSync } from 'node:fs';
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

const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

let passed = 0;
try {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1400, height: 1000 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', async d => { errors.push(d.message()); await d.dismiss(); });
    await page.route('**/*', route => {
        if (route.request().url().startsWith(base)) return route.continue();
        return route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'image/png' }, body: PNG_1PX });
    });
    await page.goto(base, { waitUntil: 'load' });
    await page.waitForFunction(() => window.cadoMap && typeof cleanRecreationCode === 'function');

    const apply = (prefix, text) => page.evaluate(([prefix, text]) => {
        const input = document.getElementById(`${prefix}-recreation-code`);
        input.value = text;
        document.getElementById(`${prefix}-apply-recreation-code`).click();
        const status = document.getElementById(`${prefix}-recreation-code-status`);
        return { value: input.value, ok: status.classList.contains('text-green-700'), status: status.textContent };
    }, [prefix, text]);

    const grid = { kind: 'cado', lat: 48.85837, lon: 2.294481, pivot: 'center', scale: 100, startCol: 1, endCol: 26,
        startRow: 1, endRow: 26, direction: 'ascending', swapAxes: false, doubleEntry: false, deviation: 0, zoom: 17 };
    const zone = { kind: 'zone', north: 43.300123, west: 5.360456, south: 43.250001, east: 5.44, deviation: 0, zoom: 16 };
    for (const [prefix, params] of [['cado', grid], ['zone', zone]]) {
        const [code, b64] = await page.evaluate(p => [encodeRecreationCode(p, 'base32'), encodeRecreationCode(p, 'base64')], params);
        const flat = code.replace(/-/g, '');
        const typed = {
            'minuscules': code.toLowerCase(),
            'minuscules sans tirets': flat.toLowerCase(),
            'première lettre en majuscule (téléphone)': flat.toLowerCase().replace(/[a-z]/, x => x.toUpperCase()),
            'espaces et tirets typographiques': ` ${code.toLowerCase().replace(/-/g, (_, i) => i % 2 ? ' – ' : '\u00a0')} `,
        };
        for (const [what, text] of Object.entries(typed)) {
            const r = await apply(prefix, text);
            assert.ok(r.ok, `${prefix}, ${what} : ${r.status}`);
            assert.equal(r.value, code, `${prefix}, ${what} : champ`);
            passed++;
        }
        const r64 = await apply(prefix, b64);
        assert.ok(r64.ok && r64.value === b64, `${prefix}, base64 : ${r64.status}`);
        passed++;
        const bad = await apply(prefix, flat.toLowerCase().slice(0, -1) + (flat.endsWith('2') ? '3' : '2'));
        assert.ok(!bad.ok && /erroné/.test(bad.status), `${prefix}, code faux : ${bad.status}`);
        passed++;
    }
    assert.deepEqual(errors, []);
    console.log(`${passed}/${passed} parcours réussis`);
} finally {
    await browser.close();
    server.close();
}
