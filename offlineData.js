// offlineData.js — Adresses, lieux nommés et réseau routier de la zone, téléchargés pour être rangés dans le .mbtiles
// créé (Créer MBTiles, « Adresses et guidage hors ligne »). Le format et l'écriture des tables sont dans
// offlineIndex.js (copie conforme de celui de CadoTour, qui les lit) ; ce fichier ne fait que réunir les données.
//
// Sources :
// - adresses : Base Adresse Nationale (Licence Ouverte), un export par département (adresses-XX.csv.gz), lu au fil
//   de l'eau et réduit à la zone ; hors de France, ou au choix, les adresses d'OpenStreetMap ; ou un export BAN déjà
//   téléchargé, choisi sur le poste (.csv ou .csv.gz) ;
// - lieux nommés et réseau routier : OpenStreetMap, par l'API Overpass (© contributeurs OpenStreetMap, ODbL).
//
// API exposée sur window : OFFLINE_ROADS_MAX_KM2, offlineZoneAreaKm2, readOfflineOptions, collectOfflineData.

(function (global) {
    'use strict';

    const OVERPASS_ENDPOINTS = [
        'https://overpass-api.de/api/interpreter',
        'https://overpass.private.coffee/api/interpreter',
    ];
    const BAN_DEPARTMENT_URL = dep => `https://adresse.data.gouv.fr/data/ban/adresses/latest/csv/adresses-${dep}.csv.gz`;
    // Au-delà, le réseau routier d'OpenStreetMap ne tient plus dans une réponse Overpass ni dans la mémoire d'un
    // téléphone (un graphe de ville pèse 1 à 5 Mo, un département 30 à 150) : l'option est refusée, et dit pourquoi.
    const OFFLINE_ROADS_MAX_KM2 = 2500;

    /** Surface approchée (km²) d'une emprise [ouest, sud, est, nord]. */
    function offlineZoneAreaKm2([w, s, e, n]) {
        const kmLat = 111.32, kmLon = 111.32 * Math.cos(((s + n) / 2) * Math.PI / 180);
        return Math.abs(e - w) * kmLon * Math.abs(n - s) * kmLat;
    }

    /** Choix du formulaire (préfixe `creator`), ou null si rien n'est coché. */
    function readOfflineOptions(prefix = 'creator') {
        const on = id => !!document.getElementById(`${prefix}-${id}`)?.checked;
        const opts = {
            addresses: on('offline-addr'), places: on('offline-places'), roads: on('offline-roads'),
            addrSource: document.getElementById(`${prefix}-offline-addr-source`)?.value || 'ban',
            addrFiles: [...(document.getElementById(`${prefix}-offline-addr-file`)?.files || [])],
        };
        if (!opts.addresses && !opts.places && !opts.roads) return null;
        if (opts.addresses && opts.addrSource === 'file' && !opts.addrFiles.length) {
            throw new Error('Adresses hors ligne : choisissez le fichier BAN (adresses-XX.csv ou .csv.gz) téléchargé sur adresse.data.gouv.fr, ou une autre source.');
        }
        return opts;
    }

    // ── Overpass ──────────────────────────────────────────────────────────────
    async function overpass(query, signal) {
        let last = null;
        for (const url of OVERPASS_ENDPOINTS) {
            try {
                const resp = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }), signal });
                if (resp.ok) return (await resp.json()).elements || [];
                last = new Error(resp.status === 429 || resp.status === 504
                    ? 'serveur OpenStreetMap (Overpass) saturé, réessayez dans quelques minutes'
                    : `OpenStreetMap (Overpass) a répondu ${resp.status}`);
            } catch (e) {
                if (e.name === 'AbortError') throw e;
                last = new Error('OpenStreetMap (Overpass) injoignable');
            }
        }
        throw last;
    }

    /** Départements français (codes INSEE) qui recoupent l'emprise, lus dans OpenStreetMap. */
    async function departmentsOf([w, s, e, n], signal) {
        const els = await overpass(`[out:json][timeout:60];relation["boundary"="administrative"]["admin_level"="6"](${s},${w},${n},${e});out tags;`, signal);
        const codes = els.map(r => r.tags?.['ref:INSEE'] || '').filter(c => /^(\d{2,3}|2[AB])$/.test(c));
        return [...new Set(codes)].sort();
    }

    // ── Lecture de fichiers texte, compressés ou non, ligne à ligne ───────────
    // Un export BAN de département pèse des dizaines de Mo : jamais tenu entier en mémoire.
    async function gunzipIfNeeded(stream) {
        const reader = stream.getReader();
        const first = await reader.read();
        const head = first.value || new Uint8Array(0);
        const replay = new ReadableStream({
            start(c) { if (head.length) c.enqueue(head); if (first.done) c.close(); },
            async pull(c) { const r = await reader.read(); if (r.done) c.close(); else c.enqueue(r.value); },
            cancel(reason) { return reader.cancel(reason); },
        });
        return head[0] === 0x1f && head[1] === 0x8b ? replay.pipeThrough(new DecompressionStream('gzip')) : replay;
    }

    async function eachLine(stream, onLine) {
        const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
        let rest = '';
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            const lines = (rest + value).split('\n');
            rest = lines.pop();
            for (const l of lines) onLine(l.replace(/\r$/, ''));
        }
        if (rest) onLine(rest.replace(/\r$/, ''));
    }

    /** Adresses d'un export BAN (flux d'octets, compressé ou non), réduites à la zone. */
    async function banAddressesOf(stream, inside, out, onCount) {
        let read = null, n = 0;
        await eachLine(await gunzipIfNeeded(stream), line => {
            if (!read) { read = banCsvReader(line); return; }
            const a = read(line);
            if (a && inside(a.lat, a.lon)) out.push(a);
            if (++n % 20000 === 0) onCount?.(out.length);
        });
        return out;
    }

    /**
     * Réunit ce que demandent `opts` (readOfflineOptions) pour la zone : emprise `bbox` [ouest, sud, est, nord],
     * `inside(lat, lon)`. `note(step, texte)` dit l'avancement. → { addresses, places, addrSource, roads, warnings }.
     */
    async function collectOfflineData(opts, { bbox, inside, signal, note = () => {} }) {
        const out = { addresses: [], places: [], addrSource: '', roads: null, warnings: [] };
        if (opts.addresses) {
            const sources = [];
            let source = opts.addrSource;
            if (source === 'file') {
                for (const f of opts.addrFiles) {
                    note('addr', `lecture de ${f.name}`);
                    await banAddressesOf(f.stream(), inside, out.addresses, k => note('addr', `${f.name} : ${k.toLocaleString('fr-FR')} adresses`));
                }
                sources.push('BAN (Licence Ouverte)');
            } else if (source === 'ban') {
                try {
                    note('addr', 'départements de la zone');
                    const deps = await departmentsOf(bbox, signal);
                    if (!deps.length) throw new Error('zone hors de France');
                    for (const dep of deps) {
                        note('addr', `BAN, département ${dep}`);
                        const resp = await fetch(BAN_DEPARTMENT_URL(dep), { signal });
                        if (!resp.ok || !resp.body) throw new Error(`BAN du département ${dep} : erreur ${resp.status}`);
                        await banAddressesOf(resp.body, inside, out.addresses,
                            k => note('addr', `BAN ${dep} : ${k.toLocaleString('fr-FR')} adresses dans la zone`));
                    }
                    sources.push('BAN (Licence Ouverte)');
                } catch (e) {
                    if (e.name === 'AbortError') throw e;
                    out.warnings.push(`Base Adresse Nationale indisponible (${e.message}) : adresses d'OpenStreetMap à la place.`);
                    out.addresses.length = 0;
                    source = 'osm';
                }
            }
            if (source === 'osm') {
                note('addr', 'adresses OpenStreetMap');
                out.addresses.push(...osmAddresses(await overpass(overpassQuery('addresses', bbox), signal)));
                sources.push('© contributeurs OpenStreetMap (ODbL)');
            }
            out.addrSource = sources.join(' ; ');
        }
        if (opts.places) {
            note('addr', 'lieux nommés OpenStreetMap');
            out.places = osmPlaces(await overpass(overpassQuery('places', bbox), signal));
            if (!out.addrSource.includes('OpenStreetMap')) out.addrSource = [out.addrSource, '© contributeurs OpenStreetMap (ODbL)'].filter(Boolean).join(' ; ');
        }
        if (opts.roads) {
            note('roads', 'voies OpenStreetMap');
            const elements = await overpass(overpassQuery('roads', bbox), signal);
            note('roads', 'construction du graphe');
            out.roads = roadGraphFromOsm(elements, { inside });
        }
        return out;
    }

    global.OFFLINE_ROADS_MAX_KM2 = OFFLINE_ROADS_MAX_KM2;
    global.offlineZoneAreaKm2 = offlineZoneAreaKm2;
    global.readOfflineOptions = readOfflineOptions;
    global.collectOfflineData = collectOfflineData;
})(typeof window !== 'undefined' ? window : globalThis);
