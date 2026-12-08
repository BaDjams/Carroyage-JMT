// Parcours réel : « Générer l'image » du carroyage rapide suit les options avancées.
// node tools/test_cado_image_options_browser.mjs <module-playwright>
//
// Transparence, taille du texte et taille des icônes valaient pour l'aperçu et le
// KML, pas pour l'image : traits toujours opaques, étiquettes à 75 % de la case
// (AA, AB… au-delà de Z, plus larges que leur case, se chevauchaient), boussole
// et croix de taille fixe. Le fond est blanc, le carroyage noir : un trait à 50 %
// de transparence y est gris moyen, croisements compris. Aucune requête ne sort.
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

// Tuile PNG RVB 256 × 256 toute blanche : fond et surcouches.
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
};
const blanche = (() => {
    const raw = Buffer.alloc(256 * (1 + 256 * 3), 255);
    for (let y = 0; y < 256; y++) raw[y * (1 + 256 * 3)] = 0;
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(256, 0); ihdr.writeUInt32BE(256, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
})();

try {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1400, height: 1000 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', async d => { errors.push(d.message()); await d.dismiss(); });
    await page.route('**/*', route => {
        if (route.request().url().startsWith(base)) return route.continue();
        return route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'image/png' }, body: blanche });
    });
    await page.goto(base, { waitUntil: 'load' });
    await page.waitForFunction(() => window.cadoMap && typeof generateImageToPrint === 'function');

    // Espions : étiquettes, boussole, croix, fichier livré.
    await page.evaluate(() => {
        const spy = window.__spy = {};
        const fontPx = ctx => Number(/(\d+(?:\.\d+)?)px/.exec(ctx.font)[1]);
        const origLabel = window.drawLabelWithOutline;
        window.drawLabelWithOutline = function (ctx, text, x, y, config) {
            spy.labels.push({ text, x, y, font: fontPx(ctx), w: ctx.measureText(text).width, halo: cadoLabelHaloWidth(config) });
            return origLabel.apply(this, arguments);
        };
        const origCompass = window.drawCompass;
        window.drawCompass = function (ctx) {
            const arc = ctx.arc;
            ctx.arc = function (x, y, r) {
                if (!spy.compass) { const t = ctx.getTransform(); spy.compass = { x: t.e, y: t.f, r, W: ctx.canvas.width, H: ctx.canvas.height }; }
                return arc.apply(this, arguments);
            };
            try { return origCompass.apply(this, arguments); } finally { delete ctx.arc; }
        };
        const origCross = window.drawReferenceCross;
        window.drawReferenceCross = function (ctx) {
            const pts = [], moveTo = ctx.moveTo, lineTo = ctx.lineTo;
            ctx.moveTo = function (x, y) { pts.push([x, y]); return moveTo.apply(this, arguments); };
            ctx.lineTo = function (x, y) { pts.push([x, y]); return lineTo.apply(this, arguments); };
            try { return origCross.apply(this, arguments); } finally {
                delete ctx.moveTo; delete ctx.lineTo;
                const xs = pts.map(p => p[0]);
                spy.cross = xs.length ? (Math.max(...xs) - Math.min(...xs)) / 2 : null;
            }
        };
        window.downloadFile = (blob, name) => { spy.blob = blob; spy.name = name; };
    });

    // Une image : options posées comme dans le formulaire, puis export PNG.
    async function exporter(o) {
        await page.evaluate(o => {
            window.__spy.labels = []; window.__spy.compass = null; window.__spy.cross = null; window.__spy.blob = null;
            const set = (id, v) => { document.getElementById(id).value = v; };
            set('decimal-coords', '48.39, -4.45');
            set('scale', o.scale);
            set('grid-color', '#000000'); set('grid-color-name', 'black');
            set('transparency', o.transparency);
            set('label-size', o.labelSize);
            set('icon-size', o.iconSize);
            set('deviation', 0);
            document.querySelector(`input[name="grid-type"][value="${o.gridType}"]`).checked = true;
            if (o.gridType === 'custom') { set('start-row', 1); set('end-row', o.rows); set('start-col', 'A'); set('end-col', o.endCol); }
            document.getElementById('double-entry').checked = !!o.doubleEntry;
            document.querySelector('input[name="reference-point"][value="center"]').checked = true;
            document.querySelector('input[name="image-format-cado"][value="png"]').checked = true;
            document.getElementById('cado-enable-upscale').checked = false;
        }, o);
        await page.evaluate(() => generateImageToPrint());
        // PNG livré par toBlob, après le retour de generateImageToPrint.
        await page.waitForFunction(() => window.__spy.blob
            || !document.getElementById('error-message').classList.contains('hidden'), null, { timeout: 60000 });
        return page.evaluate(async () => {
            const spy = window.__spy;
            if (!spy.blob) return { erreur: document.getElementById('error-message').textContent };
            const bmp = await createImageBitmap(spy.blob);
            const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
            const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
            spy.pixels = x.getImageData(0, 0, c.width, c.height);
            return { labels: spy.labels, compass: spy.compass, cross: spy.cross, w: c.width, h: c.height };
        });
    }
    // Rouge le plus sombre d'une fenêtre de l'image livrée.
    const plusSombre = (x0, y0, x1, y1) => page.evaluate(([x0, y0, x1, y1]) => {
        const { data, width } = window.__spy.pixels;
        let min = 255;
        for (let y = Math.round(y0); y <= Math.round(y1); y++)
            for (let x = Math.round(x0); x <= Math.round(x1); x++) min = Math.min(min, data[(y * width + x) * 4]);
        return min;
    }, [x0, y0, x1, y1]);

    // Étiquettes de colonnes d'une même rangée (bas ou haut), de gauche à droite.
    const rangees = (labels, textes) => {
        const parY = new Map();
        for (const l of labels.filter(l => textes.includes(l.text))) {
            const k = Math.round(l.y);
            if (!parY.has(k)) parY.set(k, []);
            parY.get(k).push(l);
        }
        return [...parY.values()].map(r => r.sort((a, b) => a.x - b.x));
    };
    const lettres = n => Array.from({ length: n }, (_, i) => i < 26 ? String.fromCharCode(65 + i) : 'A' + String.fromCharCode(65 + i - 26));

    // 1. Grille A…AZ × 20 en double entrée, 50 % de transparence, tailles par défaut.
    const a = await exporter({ gridType: 'custom', rows: 20, endCol: 'AZ', doubleEntry: true, scale: 25, transparency: 50, labelSize: 1.2, iconSize: 1.5 });
    assert.ok(!a.erreur, a.erreur);
    const colonnes = lettres(52);
    const rangsA = rangees(a.labels, colonnes);
    assert.equal(rangsA.length, 2, 'étiquettes de colonnes en bas et en haut');
    const caseA = (rangsA[0][51].x - rangsA[0][0].x) / 51;
    const polices = new Set(a.labels.map(l => l.font));
    assert.equal(polices.size, 1, `une seule police pour toutes les étiquettes : ${[...polices]}`);
    const policeA = a.labels[0].font;
    assert.ok(policeA < caseA * 0.75, `police réduite (${policeA.toFixed(1)} px pour une case de ${caseA.toFixed(1)} px)`);
    for (const rang of rangsA) {
        assert.equal(rang.length, 52);
        rang.forEach((l, i) => {
            assert.ok(l.w + l.halo <= caseA * 0.9 + 0.5, `« ${l.text} » (${(l.w + l.halo).toFixed(1)} px) tient dans sa case (${caseA.toFixed(1)} px)`);
            if (i === 0) return;
            const p = rang[i - 1];
            const jeu = (l.x - l.w / 2 - l.halo / 2) - (p.x + p.w / 2 + p.halo / 2);
            assert.ok(jeu > 0, `« ${p.text} » et « ${l.text} » ne se touchent pas (jeu ${jeu.toFixed(1)} px)`);
            assert.ok(Math.abs(l.x - p.x - caseA) < 0.5, `« ${l.text} » au milieu de sa colonne`);
        });
    }
    // Trait vertical entre J et K, au milieu d'une case en hauteur : gris à 50 %.
    const ligne = (rangsA[0][9].x + rangsA[0][10].x) / 2;
    const lignes = a.labels.filter(l => /^\d+$/.test(l.text)).sort((p, q) => p.x - q.x || p.y - q.y);
    const r14 = lignes.find(l => l.text === '14'), r15 = lignes.find(l => l.text === '15');
    const trait = await plusSombre(ligne - 4, r14.y - 2, ligne + 4, r14.y + 2);
    assert.ok(trait >= 110 && trait <= 150, `trait noir à 50 % de transparence : rouge ${trait}, attendu ≈ 128`);
    // Croisement : un seul passage de la couleur, pas deux.
    const croix = await plusSombre(ligne - 4, (r14.y + r15.y) / 2 - 4, ligne + 4, (r14.y + r15.y) / 2 + 4);
    assert.ok(croix >= 110, `croisement de traits pas plus sombre qu'un trait : rouge ${croix}`);
    // Boussole et croix à leur taille par défaut.
    assert.ok(Math.abs(a.compass.r - caseA * 0.4) < 0.5, `boussole de 0,4 case : ${a.compass.r.toFixed(1)} px`);
    assert.ok(Math.abs(a.cross - caseA / 5) < 0.5, `croix d'un cinquième de case : ${a.cross?.toFixed(1)} px`);

    // 2. Même grille, texte réduit de moitié, icônes doublées, sans transparence.
    const b = await exporter({ gridType: 'custom', rows: 20, endCol: 'AZ', doubleEntry: true, scale: 25, transparency: 0, labelSize: 0.6, iconSize: 3 });
    assert.ok(!b.erreur, b.erreur);
    const rangsB = rangees(b.labels, colonnes);
    const caseB = (rangsB[0][51].x - rangsB[0][0].x) / 51;
    assert.ok(Math.abs(b.labels[0].font - caseB * 0.75 * 0.5) < 0.5, `texte à 0,6 : ${b.labels[0].font.toFixed(1)} px, attendu ${(caseB * 0.375).toFixed(1)}`);
    assert.ok(Math.abs(b.compass.r - caseB * 0.8) < 0.5, `boussole doublée : ${b.compass.r.toFixed(1)} px, attendu ${(caseB * 0.8).toFixed(1)}`);
    assert.ok(Math.abs(b.cross - caseB * 0.4) < 0.5, `croix doublée : ${b.cross?.toFixed(1)} px`);
    // Boussole doublée, aiguille et N compris (1,45 rayon), dans l'image.
    const e = b.compass.r * 1.45;
    assert.ok(b.compass.x + e <= b.compass.W && b.compass.y - e >= 0, `boussole dans l'image : ${JSON.stringify(b.compass)}`);
    const ligneB = (rangsB[0][9].x + rangsB[0][10].x) / 2;
    const r14B = b.labels.find(l => l.text === '14');
    const opaque = await plusSombre(ligneB - 4, r14B.y - 2, ligneB + 4, r14B.y + 2);
    assert.ok(opaque <= 20, `trait opaque sans transparence : rouge ${opaque}`);

    // 3. Q12 par défaut (A…Q × 12) : le rendu de toujours, texte à 75 % de la case.
    const c = await exporter({ gridType: 'Q12', doubleEntry: false, scale: 25, transparency: 20, labelSize: 1.2, iconSize: 1.5 });
    assert.ok(!c.erreur, c.erreur);
    const rangC = rangees(c.labels, lettres(17))[0];
    const caseC = (rangC[16].x - rangC[0].x) / 16;
    assert.ok(Math.abs(c.labels[0].font - caseC * 0.75) < 0.5, `Q12 : texte à 75 % de la case (${c.labels[0].font.toFixed(1)} px, case ${caseC.toFixed(1)} px)`);
    assert.ok(Math.abs(c.compass.r - caseC * 0.4) < 0.5, 'Q12 : boussole de 0,4 case');

    assert.deepEqual(errors, []);
    console.log(`Image du carroyage rapide : transparence, taille du texte (${policeA.toFixed(1)} px pour AA… dans une case de ${caseA.toFixed(1)} px) et des icônes suivies.`);
} finally {
    await browser.close();
    server.close();
}
