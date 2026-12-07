// offlineIndex.js — Adresses, lieux et réseau routier rangés DANS le .mbtiles créé (« Adresses et guidage hors
// ligne » de Créer MBTiles), pour la recherche et l'itinéraire hors ligne dans CadoTour.
//
// Tables ajoutées au fichier (le relief a déjà la sienne, `terrain_tiles`) :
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

(function (global) {
    'use strict';

    // ── Normalisation ───────────────────────────────────────────────────────────
    /** Minuscules, sans accents ni ligatures, ponctuation en espaces : « Bois-d’Arcy » → « bois d arcy ». */
    function normalizeSearch(text) {
      return String(text ?? '').trim().toLowerCase()
        .replace(/œ/g, 'oe').replace(/æ/g, 'ae')
        .normalize('NFD').replace(/\p{Diacritic}/gu, '')
        .replace(/[^a-z0-9]+/g, ' ').trim();
    }

    /** Mots de la saisie ou d'un nom, normalisés, sans doublon. */
    function wordsOf(text) {
      return [...new Set(normalizeSearch(text).split(' ').filter(Boolean))];
    }

    // Seuls les mots alphabétiques entrent dans l'index : un numéro ou un code postal filtre, il n'ancre pas.
    const indexedWords = text => wordsOf(text).filter(w => /^[a-z]+$/.test(w));

    // ── Format ──────────────────────────────────────────────────────────────────
    const ADDRESS_INDEX_VERSION = 1;
    const ROAD_GRAPH_VERSION = 1;

    const ADDRESS_SCHEMA = [
      'CREATE TABLE IF NOT EXISTS addresses (id INTEGER PRIMARY KEY, num TEXT, street TEXT, postcode TEXT, city TEXT, lat REAL, lon REAL, norm TEXT)',
      'CREATE TABLE IF NOT EXISTS address_words (word TEXT, id INTEGER, PRIMARY KEY (word, id)) WITHOUT ROWID',
      'CREATE TABLE IF NOT EXISTS places (id INTEGER PRIMARY KEY, name TEXT, kind TEXT, city TEXT, lat REAL, lon REAL, norm TEXT)',
      'CREATE TABLE IF NOT EXISTS place_words (word TEXT, id INTEGER, PRIMARY KEY (word, id)) WITHOUT ROWID',
    ];
    const ROAD_SCHEMA = [
      'CREATE TABLE IF NOT EXISTS road_nodes (id INTEGER PRIMARY KEY, lat REAL, lon REAL)',
      'CREATE TABLE IF NOT EXISTS road_edges (id INTEGER PRIMARY KEY, a INTEGER, b INTEGER, len REAL, hw TEXT, access INTEGER, speed INTEGER, name TEXT, geom TEXT)',
    ];

    /**
     * Accès à une base, le même pour sql.js (Carroyage-JMT) et node:sqlite (scripts de CadoTour) :
     *   exec(sql)          une instruction sans paramètre ;
     *   insert(sql)        → (params) => void, une instruction préparée une fois et rejouée.
     */
    function putMetadata(db, entries) {
      db.exec('CREATE TABLE IF NOT EXISTS metadata (name TEXT, value TEXT)');
      for (const name of Object.keys(entries)) db.exec(`DELETE FROM metadata WHERE name = '${name}'`);
      const put = db.insert('INSERT INTO metadata VALUES (?, ?)');
      for (const [name, value] of Object.entries(entries)) put([name, String(value ?? '')]);
    }

    // ── Adresses et lieux ───────────────────────────────────────────────────────
    /**
     * Lecteur de lignes d'un export BAN (« adresses-XX.csv », séparateur « ; ») : rend `ligne → adresse` (ou null), à
     * partir de la ligne d'en-tête. Le fichier d'un département pèse des dizaines de Mo : il se lit ligne à ligne.
     */
    function banCsvReader(header) {
      const cols = String(header).replace(/^﻿/, '').trim().split(';');
      const [iN, iR, iV, iP, iC, iLon, iLat] = ['numero', 'rep', 'nom_voie', 'code_postal', 'nom_commune', 'lon', 'lat']
        .map(name => cols.indexOf(name));
      if (iV < 0 || iLon < 0 || iLat < 0) throw new Error('Ce fichier n’est pas un export de la Base Adresse Nationale (colonnes nom_voie, lon, lat).');
      return line => {
        if (!line) return null;
        const c = line.split(';');
        const lat = parseFloat(c[iLat]), lon = parseFloat(c[iLon]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
        return {
          num: iN < 0 || c[iN] === '0' || c[iN] === '99999' ? '' : c[iN] || '', rep: iR < 0 ? '' : c[iR] || '',
          street: c[iV] || '', postcode: iP < 0 ? '' : c[iP] || '', city: iC < 0 ? '' : c[iC] || '', lat, lon,
        };
      };
    }

    /** Lignes d'un export BAN entier (texte). */
    function parseBanCsv(text) {
      const [head, ...lines] = String(text).split(/\r?\n/);
      const read = banCsvReader(head);
      return lines.map(read).filter(Boolean);
    }

    const centerOf = e => (e.type === 'node' ? { lat: e.lat, lon: e.lon } : e.center || null);

    /** Adresses d'une réponse Overpass (`addr:housenumber` + `addr:street`), quand la BAN n'est pas joignable ou hors de France. */
    function osmAddresses(elements = []) {
      const out = [];
      for (const e of elements) {
        const t = e.tags || {}, at = centerOf(e);
        if (!at || !t['addr:housenumber'] || !(t['addr:street'] || t['addr:place'])) continue;
        out.push({ num: t['addr:housenumber'], rep: '', street: t['addr:street'] || t['addr:place'],
          postcode: t['addr:postcode'] || '', city: t['addr:city'] || '', lat: at.lat, lon: at.lon });
      }
      return out;
    }

    // Natures de lieux retenues, et leur libellé : localités, puis les repères que l'on cherche par leur nom.
    const PLACE_KIND_LABELS = Object.freeze({
      city: 'Ville', town: 'Commune', village: 'Village', hamlet: 'Hameau', suburb: 'Quartier', neighbourhood: 'Quartier',
      quarter: 'Quartier', locality: 'Lieu-dit', isolated_dwelling: 'Lieu-dit',
      townhall: 'Mairie', police: 'Police', fire_station: 'Pompiers', hospital: 'Hôpital', clinic: 'Clinique',
      pharmacy: 'Pharmacie', school: 'École', college: 'Lycée', university: 'Université', post_office: 'Poste',
      place_of_worship: 'Lieu de culte', library: 'Bibliothèque', community_centre: 'Salle', fuel: 'Station-service',
      parking: 'Parking', marketplace: 'Marché', station: 'Gare', halt: 'Halte', tram_stop: 'Arrêt de tram',
      stadium: 'Stade', sports_centre: 'Équipement sportif', park: 'Parc', museum: 'Musée', castle: 'Château',
      monument: 'Monument', attraction: 'Site', hotel: 'Hôtel', camp_site: 'Camping', water_tower: 'Château d’eau',
      peak: 'Sommet', industrial: 'Zone d’activités', commercial: 'Zone commerciale',
    });

    // Clé OSM qui donne la nature d'un lieu, dans l'ordre où elles se lisent.
    const PLACE_KEYS = ['place', 'amenity', 'railway', 'leisure', 'tourism', 'historic', 'man_made', 'natural', 'landuse'];

    /** Lieux nommés d'une réponse Overpass (`out center tags`) : { name, kind, city, lat, lon }. */
    function osmPlaces(elements = []) {
      const out = [], seen = new Set();
      for (const e of elements) {
        const t = e.tags || {}, at = centerOf(e), name = t.name;
        if (!at || !name) continue;
        const key = PLACE_KEYS.find(k => PLACE_KIND_LABELS[t[k]]);
        if (!key) continue;
        const id = `${name}|${t[key]}|${at.lat.toFixed(4)}|${at.lon.toFixed(4)}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ name, kind: t[key], city: t['addr:city'] || t['is_in:city'] || '', lat: at.lat, lon: at.lon });
      }
      return out;
    }

    /**
     * Écrit l'index d'adresses et de lieux (remplace un index précédent). `inside(lat, lon)` écarte ce qui est hors de la
     * zone du fichier. Rend le nombre d'adresses et de lieux écrits.
     */
    function writeAddressIndex(db, { addresses = [], places = [], source = '', date = '', inside = null } = {}) {
      const keep = r => Number.isFinite(r.lat) && Number.isFinite(r.lon) && (!inside || inside(r.lat, r.lon));
      for (const sql of ADDRESS_SCHEMA) db.exec(sql);
      for (const table of ['addresses', 'address_words', 'places', 'place_words']) db.exec(`DELETE FROM ${table}`);
      const addA = db.insert('INSERT INTO addresses VALUES (?,?,?,?,?,?,?,?)');
      const addAW = db.insert('INSERT OR IGNORE INTO address_words VALUES (?,?)');
      let id = 0;
      for (const a of addresses) {
        if (!keep(a)) continue;
        id++;
        const num = [a.num, a.rep].filter(Boolean).join('');
        addA([id, num, a.street || '', a.postcode || '', a.city || '', a.lat, a.lon,
          normalizeSearch([num, a.street, a.postcode, a.city].join(' '))]);
        for (const w of indexedWords(`${a.street} ${a.city}`)) addAW([w, id]);
      }
      const addP = db.insert('INSERT INTO places VALUES (?,?,?,?,?,?,?)');
      const addPW = db.insert('INSERT OR IGNORE INTO place_words VALUES (?,?)');
      let pid = 0;
      for (const p of places) {
        if (!keep(p)) continue;
        pid++;
        addP([pid, p.name, p.kind || '', p.city || '', p.lat, p.lon, normalizeSearch(`${p.name} ${p.city || ''}`)]);
        for (const w of indexedWords(`${p.name} ${p.city || ''}`)) addPW([w, pid]);
      }
      putMetadata(db, { addr_index: ADDRESS_INDEX_VERSION, addr_source: source, addr_date: date, addr_count: id, place_count: pid });
      return { addresses: id, places: pid };
    }

    // ── Réseau routier ──────────────────────────────────────────────────────────
    /** Bits de la colonne `access` : par mode, dans le sens du tracé (a → b) et à rebours (b → a). */
    const ROAD_ACCESS = Object.freeze({ CAR_FWD: 1, CAR_BACK: 2, BIKE_FWD: 4, BIKE_BACK: 8, FOOT_FWD: 16, FOOT_BACK: 32 });

    // Vitesse de croisière d'une voiture par classe de voie (km/h), sans limite connue ou en deçà d'elle.
    const CAR_SPEEDS = Object.freeze({
      motorway: 110, motorway_link: 60, trunk: 90, trunk_link: 50, primary: 70, primary_link: 40,
      secondary: 60, secondary_link: 40, tertiary: 50, tertiary_link: 30, unclassified: 40, road: 30,
      residential: 30, living_street: 10, service: 15, track: 15,
    });
    const FOOT_ONLY = new Set(['footway', 'pedestrian', 'steps', 'path', 'bridleway', 'cycleway', 'corridor']);
    /** Classes de voie retenues dans le graphe (la requête Overpass les reprend). */
    const ROAD_CLASSES = Object.freeze([...Object.keys(CAR_SPEEDS), ...FOOT_ONLY]);

    const DENY = new Set(['no', 'private', 'agricultural', 'forestry', 'delivery', 'military', 'emergency', 'customers', 'unknown']);
    const ALLOW = new Set(['yes', 'designated', 'permissive', 'destination', 'official']);
    // Le tag le plus précis l'emporte : `motorcar` avant `motor_vehicle`, avant `vehicle`, avant `access`.
    function allowed(tags, keys, byDefault) {
      for (const k of keys) {
        const v = tags[k];
        if (v == null) continue;
        if (ALLOW.has(v)) return true;
        if (DENY.has(v)) return false;
      }
      return byDefault;
    }

    function onewayOf(tags, mode) {
      const own = mode === 'bike' ? tags['oneway:bicycle'] : null;
      if (own === 'no') return 0;
      if (mode === 'bike' && /^opposite/.test(tags.cycleway || '')) return 0;
      const v = own ?? tags.oneway;
      if (v === 'yes' || v === 'true' || v === '1') return 1;
      if (v === '-1' || v === 'reverse') return -1;
      if (v === 'no') return 0;
      if (tags.junction === 'roundabout' || tags.junction === 'circular') return 1;
      if (tags.highway === 'motorway' || tags.highway === 'motorway_link') return 1;
      return 0;
    }

    /** Accès d'une voie OSM (ses tags) : somme de bits ROAD_ACCESS, 0 si personne n'y passe. */
    function roadAccess(tags = {}) {
      const hw = tags.highway;
      if (!hw || tags.area === 'yes' || !(hw in CAR_SPEEDS || FOOT_ONLY.has(hw))) return 0;
      const motorway = hw === 'motorway' || hw === 'motorway_link';
      const car = hw in CAR_SPEEDS && allowed(tags, ['motorcar', 'motor_vehicle', 'vehicle', 'access'], true);
      const bike = !motorway && allowed(tags, ['bicycle', 'vehicle', 'access'],
        !(FOOT_ONLY.has(hw) && hw !== 'cycleway' && hw !== 'path' && hw !== 'bridleway'));
      const foot = !motorway && hw !== 'cycleway' ? allowed(tags, ['foot', 'access'], true) : tags.foot === 'yes' || tags.foot === 'designated';
      const both = (ok, fwd, back, way) => (!ok ? 0 : way === 1 ? fwd : way === -1 ? back : fwd | back);
      return both(car, ROAD_ACCESS.CAR_FWD, ROAD_ACCESS.CAR_BACK, onewayOf(tags, 'car'))
        | both(bike, ROAD_ACCESS.BIKE_FWD, ROAD_ACCESS.BIKE_BACK, onewayOf(tags, 'bike'))
        | (foot ? ROAD_ACCESS.FOOT_FWD | ROAD_ACCESS.FOOT_BACK : 0);
    }

    /** Vitesse limite d'un tag `maxspeed` (km/h), 0 si absente ou illisible. */
    function parseMaxspeed(value) {
      const v = String(value ?? '').trim().toLowerCase();
      if (!v) return 0;
      const zone = { 'fr:urban': 50, 'fr:rural': 80, 'fr:motorway': 130, 'fr:zone30': 30, 'fr:walk': 6, walk: 6, 'fr:living_street': 20 }[v];
      if (zone) return zone;
      const m = v.match(/^(\d+(?:\.\d+)?)\s*(mph)?/);
      if (!m) return 0;
      return Math.round(parseFloat(m[1]) * (m[2] ? 1.609 : 1));
    }

    /** Vitesse (km/h) d'un tronçon pour un mode : 'car', 'bike' ou 'foot'. */
    function roadSpeed(edge, mode) {
      if (mode === 'foot') return edge.hw === 'steps' ? 2 : 5;
      if (mode === 'bike') return edge.hw === 'steps' ? 2 : FOOT_ONLY.has(edge.hw) && edge.hw !== 'cycleway' ? 10 : 16;
      const cruise = CAR_SPEEDS[edge.hw] || 30;
      return edge.speed > 0 ? Math.min(edge.speed * 0.9, Math.max(cruise, edge.speed * 0.6)) : cruise;
    }

    /** Les bits d'accès d'un mode, dans le sens du tracé et à rebours. */
    function modeAccess(mode) {
      if (mode === 'foot') return [ROAD_ACCESS.FOOT_FWD, ROAD_ACCESS.FOOT_BACK];
      if (mode === 'bike') return [ROAD_ACCESS.BIKE_FWD, ROAD_ACCESS.BIKE_BACK];
      return [ROAD_ACCESS.CAR_FWD, ROAD_ACCESS.CAR_BACK];
    }

    const EARTH_RADIUS = 6371008.8;
    /** Distance en mètres entre deux points { lat, lon }. */
    function haversine(p, q) {
      const r = Math.PI / 180, dLat = (q.lat - p.lat) * r, dLon = (q.lon - p.lon) * r;
      const h = Math.sin(dLat / 2) ** 2 + Math.cos(p.lat * r) * Math.cos(q.lat * r) * Math.sin(dLon / 2) ** 2;
      return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
    }

    /** « Encoded polyline » en précision 6 (format de Valhalla) d'une suite de points [lat, lon]. */
    function encodePolyline6(points) {
      let out = '', lat = 0, lon = 0;
      const put = delta => {
        let v = delta < 0 ? ~(delta << 1) : delta << 1;
        while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>>= 5; }
        out += String.fromCharCode(v + 63);
      };
      for (const [la, lo] of points) {
        const a = Math.round(la * 1e6), o = Math.round(lo * 1e6);
        put(a - lat); put(o - lon);
        lat = a; lon = o;
      }
      return out;
    }

    /**
     * Graphe routier d'une réponse Overpass (`way[highway]` et leurs nœuds) : les voies sont coupées à chaque carrefour
     * (nœud partagé par deux voies, ou repris deux fois par la même) ; seuls carrefours et bouts de voie deviennent des
     * nœuds du graphe, les points intermédiaires restent dans le tracé du tronçon. Une voie dont aucun point n'est dans
     * la zone (`inside`) est écartée ; une voie qui en sort est gardée entière, pour ne pas couper un trajet au bord.
     * → { nodes: [{ id, lat, lon }], edges: [{ a, b, len, hw, access, speed, name, geom }] }
     */
    function roadGraphFromOsm(elements = [], { inside = null } = {}) {
      const coords = new Map(), ways = [];
      for (const e of elements) {
        if (e.type === 'node') coords.set(e.id, e);
        else if (e.type === 'way' && Array.isArray(e.nodes) && e.nodes.length > 1) {
          const access = roadAccess(e.tags || {});
          if (access) ways.push({ nodes: e.nodes, tags: e.tags, access });
        }
      }
      const usable = ways.filter(w => w.nodes.every(n => coords.has(n))
        && (!inside || w.nodes.some(n => inside(coords.get(n).lat, coords.get(n).lon))));
      const uses = new Map();
      for (const w of usable) for (const n of w.nodes) uses.set(n, (uses.get(n) || 0) + 1);
      const ids = new Map(), nodes = [];
      const nodeId = osm => {
        let id = ids.get(osm);
        if (!id) { id = nodes.length + 1; ids.set(osm, id); const c = coords.get(osm); nodes.push({ id, lat: c.lat, lon: c.lon }); }
        return id;
      };
      const edges = [];
      for (const w of usable) {
        const t = w.tags, last = w.nodes.length - 1;
        let start = 0;
        for (let i = 1; i <= last; i++) {
          if (i < last && uses.get(w.nodes[i]) < 2) continue;
          const pts = w.nodes.slice(start, i + 1).map(n => coords.get(n));
          let len = 0;
          for (let k = 1; k < pts.length; k++) len += haversine(pts[k - 1], pts[k]);
          if (w.nodes[start] !== w.nodes[i] || len > 0) {
            edges.push({
              a: nodeId(w.nodes[start]), b: nodeId(w.nodes[i]), len: Math.round(len * 10) / 10, hw: t.highway,
              access: w.access, speed: parseMaxspeed(t.maxspeed), name: t.name || t.ref || '',
              geom: encodePolyline6(pts.map(p => [p.lat, p.lon])),
            });
          }
          start = i;
        }
      }
      return { nodes, edges };
    }

    /** Écrit le graphe routier (remplace un graphe précédent). Rend le nombre de nœuds et de tronçons. */
    function writeRoadGraph(db, { nodes = [], edges = [] } = {}, { source = '', date = '' } = {}) {
      for (const sql of ROAD_SCHEMA) db.exec(sql);
      db.exec('DELETE FROM road_nodes');
      db.exec('DELETE FROM road_edges');
      const addN = db.insert('INSERT INTO road_nodes VALUES (?,?,?)');
      for (const n of nodes) addN([n.id, n.lat, n.lon]);
      const addE = db.insert('INSERT INTO road_edges VALUES (?,?,?,?,?,?,?,?,?)');
      edges.forEach((e, i) => addE([i + 1, e.a, e.b, e.len, e.hw, e.access, e.speed || 0, e.name || '', e.geom]));
      putMetadata(db, { road_graph: ROAD_GRAPH_VERSION, road_source: source, road_date: date, road_nodes: nodes.length, road_edges: edges.length });
      return { nodes: nodes.length, edges: edges.length };
    }

    // ── Requêtes Overpass ───────────────────────────────────────────────────────
    /** Requête Overpass QL d'une emprise [ouest, sud, est, nord] : 'roads', 'places' ou 'addresses'. */
    function overpassQuery(kind, [w, s, e, n]) {
      const box = `(${s},${w},${n},${e})`;
      if (kind === 'roads') return `[out:json][timeout:180];way["highway"~"^(${ROAD_CLASSES.join('|')})$"]${box};(._;>;);out body qt;`;
      if (kind === 'addresses') return `[out:json][timeout:180];nwr["addr:housenumber"]${box};out center tags qt;`;
      const kinds = `~"^(${Object.keys(PLACE_KIND_LABELS).join('|')})$"`;
      const sel = PLACE_KEYS.map(k => `${k === 'place' || k === 'natural' ? 'node' : 'nwr'}["${k}"${kinds}]["name"]${box};`);
      return `[out:json][timeout:180];(${sel.join('')});out center tags qt;`;
    }

    global.normalizeSearch = normalizeSearch;
    global.wordsOf = wordsOf;
    global.ADDRESS_INDEX_VERSION = ADDRESS_INDEX_VERSION;
    global.ROAD_GRAPH_VERSION = ROAD_GRAPH_VERSION;
    global.banCsvReader = banCsvReader;
    global.parseBanCsv = parseBanCsv;
    global.osmAddresses = osmAddresses;
    global.PLACE_KIND_LABELS = PLACE_KIND_LABELS;
    global.osmPlaces = osmPlaces;
    global.writeAddressIndex = writeAddressIndex;
    global.ROAD_ACCESS = ROAD_ACCESS;
    global.ROAD_CLASSES = ROAD_CLASSES;
    global.roadAccess = roadAccess;
    global.parseMaxspeed = parseMaxspeed;
    global.roadSpeed = roadSpeed;
    global.modeAccess = modeAccess;
    global.haversine = haversine;
    global.encodePolyline6 = encodePolyline6;
    global.roadGraphFromOsm = roadGraphFromOsm;
    global.writeRoadGraph = writeRoadGraph;
    global.overpassQuery = overpassQuery;
})(typeof window !== 'undefined' ? window : globalThis);
