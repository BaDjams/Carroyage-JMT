// wmtsCapabilities.js — lire le GetCapabilities d'un flux WMTS et en tirer
// une adresse de tuiles {z}/{x}/{y}, comme les fonds du catalogue (map-layers.js).
//
// COPIE CONFORME de wmtsCapabilities.js de CadoTour (module ES là-bas, script
// classique ici) : même corps, à l'indentation près — seul cet emballage
// diffère. Toute évolution se fait des deux côtés ; tools/test_wmts.mjs le
// vérifie quand CadoTour est voisin. Module PUR : ni DOM, ni réseau.
//
// Seuls les jeux de tuiles en Web Mercator (EPSG:3857) sont retenus ; les
// identifiants de leurs niveaux doivent être « préfixe + niveau ».

(function (global) {
    /** Dénominateur d'échelle du niveau 0 de Web Mercator (tuiles de 256 px, pixel de 0,28 mm). */
    const SCALE_Z0 = 559082264.0287178;
    const MERCATOR_HALF = 20037508.342789244;
    const MERCATOR_CRS = /(?:3857|900913|3785|102100|102113|GoogleMapsCompatible)/i;

    const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    const decode = s => String(s ?? '').replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return ENTITIES[e.toLowerCase()] ?? m;
    }).trim();

    // Sans préfixes d'espace de noms sur les balises (<ows:Identifier> → <Identifier>).
    const stripPrefixes = xml => String(xml || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(\/?)[A-Za-z_][\w.-]*:/g, '<$1');
    const blocks = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))].map(m => m[1]);
    const first = (xml, tag) => {
      const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml);
      return m ? decode(m[1].replace(/<[^>]+>/g, '')) : '';
    };
    const attr = (tag, name) => {
      const m = new RegExp(`(?:^|\\s)(?:[\\w-]+:)?${name}\\s*=\\s*"([^"]*)"`).exec(tag) || new RegExp(`(?:^|\\s)(?:[\\w-]+:)?${name}\\s*=\\s*'([^']*)'`).exec(tag);
      return m ? decode(m[1]) : '';
    };
    const numbers = s => String(s || '').trim().split(/[\s,]+/).map(Number);

    /** Le texte est-il un GetCapabilities WMTS ? */
    const isWmtsCapabilities = text => /<(?:[\w-]+:)?Capabilities[\s>]/.test(String(text || '')) && /<(?:[\w-]+:)?Contents[\s>]/.test(String(text || ''));

    /**
     * Lit le document : couches, jeux de tuiles et adresse KVP de GetTile.
     * @returns {{ title: string, layers: Array, sets: Map<string, object>, kvp: string }}
     */
    function parseWmtsCapabilities(text) {
      const xml = stripPrefixes(text);
      const contents = blocks(xml, 'Contents')[0] || '';
      const layers = blocks(contents, 'Layer').map(body => {
        const own = body.replace(/<Style[\s>][\s\S]*?<\/Style>/g, '').replace(/<Dimension[\s>][\s\S]*?<\/Dimension>/g, '')
          .replace(/<TileMatrixSetLink[\s>][\s\S]*?<\/TileMatrixSetLink>/g, '');
        const styleTags = [...body.matchAll(/<Style([^>]*)>([\s\S]*?)<\/Style>/g)].map(m => ({ id: first(m[2], 'Identifier'), isDefault: /isDefault\s*=\s*["']true["']/.test(m[1]) }));
        const box = blocks(own, 'WGS84BoundingBox')[0];
        let bounds = null;
        if (box) {
          const [w, s] = numbers(first(box, 'LowerCorner')), [e, n] = numbers(first(box, 'UpperCorner'));
          if ([w, s, e, n].every(Number.isFinite) && w < e && s < n) bounds = [w, s, e, n];
        }
        return {
          id: first(own, 'Identifier'),
          title: first(own, 'Title'),
          formats: blocks(own, 'Format').map(decode),
          styles: styleTags,
          dimensions: blocks(body, 'Dimension').map(d => ({ id: first(d, 'Identifier'), value: first(d, 'Default') || first(d, 'Value') })),
          sets: blocks(body, 'TileMatrixSetLink').map(l => first(l, 'TileMatrixSet')).filter(Boolean),
          resources: [...body.matchAll(/<ResourceURL\b[^>]*>/g)].map(([tag]) => ({
            format: attr(tag, 'format'), type: attr(tag, 'resourceType'), template: attr(tag, 'template'),
          })).filter(r => r.template),
          bounds,
        };
      }).filter(l => l.id);
      const withoutLayers = contents.replace(/<Layer[\s>][\s\S]*?<\/Layer>/g, '');
      const sets = new Map();
      for (const body of blocks(withoutLayers, 'TileMatrixSet')) {
        const id = first(body.replace(/<TileMatrix[\s>][\s\S]*?<\/TileMatrix>/g, ''), 'Identifier');
        if (!id) continue;
        sets.set(id, {
          id,
          crs: first(body.replace(/<TileMatrix[\s>][\s\S]*?<\/TileMatrix>/g, ''), 'SupportedCRS'),
          wellKnown: first(body.replace(/<TileMatrix[\s>][\s\S]*?<\/TileMatrix>/g, ''), 'WellKnownScaleSet'),
          matrices: blocks(body, 'TileMatrix').map(m => ({
            id: first(m, 'Identifier'), scale: Number(first(m, 'ScaleDenominator')),
            topLeft: numbers(first(m, 'TopLeftCorner')), tileWidth: Number(first(m, 'TileWidth')) || 256,
            tileHeight: Number(first(m, 'TileHeight')) || 256,
          })),
        });
      }
      const getTile = [...xml.matchAll(/<Operation\b[^>]*name\s*=\s*["']GetTile["'][^>]*>([\s\S]*?)<\/Operation>/g)][0]?.[1] || '';
      const kvpTag = [...getTile.matchAll(/<Get\b[^>]*>/g)].find(([tag]) => !/RESTful/i.test(tag))?.[0] || [...getTile.matchAll(/<Get\b[^>]*>/g)][0]?.[0] || '';
      const service = blocks(xml, 'ServiceIdentification')[0] || '';
      return { title: first(service, 'Title'), layers, sets, kvp: attr(kvpTag, 'href') };
    }

    /**
     * Niveaux Web Mercator d'un jeu de tuiles : { prefix, minZoom, maxZoom }, ou
     * la raison pour laquelle il ne convient pas ({ error }).
     */
    function mercatorLevels(set) {
      if (!set) return { error: 'jeu de tuiles introuvable' };
      if (!MERCATOR_CRS.test(`${set.crs} ${set.wellKnown} ${set.id}`)) return { error: `projection ${set.crs || set.id} (Web Mercator, EPSG:3857, attendu)` };
      let prefix = null;
      const zooms = [];
      for (const m of set.matrices) {
        if (!(m.scale > 0) || m.tileWidth !== 256 || m.tileHeight !== 256) return { error: `niveau ${m.id} : tuiles de ${m.tileWidth} px ou échelle illisible` };
        const exact = Math.log2(SCALE_Z0 / m.scale), z = Math.round(exact);
        if (Math.abs(exact - z) > 0.01 || z < 0 || z > 24) return { error: `niveau ${m.id} : échelle hors de la grille Web Mercator` };
        const [x, y] = m.topLeft;
        if (!(Math.abs(x + MERCATOR_HALF) < 1 && Math.abs(y - MERCATOR_HALF) < 1)) return { error: `niveau ${m.id} : origine des tuiles hors de la grille Web Mercator` };
        if (!m.id.endsWith(String(z))) return { error: `niveau ${m.id} : identifiant sans son numéro de niveau` };
        const p = m.id.slice(0, m.id.length - String(z).length);
        if (prefix !== null && p !== prefix) return { error: 'identifiants de niveau disparates' };
        prefix = p;
        zooms.push(z);
      }
      if (!zooms.length) return { error: 'aucun niveau de tuiles' };
      return { prefix, minZoom: Math.min(...zooms), maxZoom: Math.max(...zooms) };
    }

    const FORMAT_RANK = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
    const formatRank = f => { const i = FORMAT_RANK.indexOf(String(f).toLowerCase()); return i < 0 ? 99 : i; };

    /**
     * Ce que la carte charge pour une couche : { layer, name, template, minZoom,
     * maxZoom, bounds }, ou { error } — en clair, pour l'utilisateur. `template`
     * porte {z}, {x} et {y} ; `baseUrl` sert de base aux adresses relatives.
     */
    function wmtsTileSource(caps, { layerId = null, baseUrl = '' } = {}) {
      const candidates = layerId ? caps.layers.filter(l => l.id === layerId) : caps.layers;
      if (!candidates.length) return { error: layerId ? `couche « ${layerId} » absente du flux` : 'le flux ne décrit aucune couche' };
      const reasons = [];
      for (const layer of candidates) {
        for (const setId of layer.sets) {
          const levels = mercatorLevels(caps.sets.get(setId));
          if (levels.error) { reasons.push(`${layer.id} / ${setId} : ${levels.error}`); continue; }
          const style = (layer.styles.find(s => s.isDefault) || layer.styles[0])?.id || 'default';
          const fill = t => {
            let out = t.replace(/\{TileMatrixSet\}/gi, setId).replace(/\{Style\}/gi, style)
              .replace(/\{TileMatrix\}/gi, `${levels.prefix}{z}`).replace(/\{TileRow\}/gi, '{y}').replace(/\{TileCol\}/gi, '{x}');
            for (const d of layer.dimensions) if (d.id) out = out.replace(new RegExp(`\\{${d.id}\\}`, 'gi'), d.value);
            return out;
          };
          const tiles = layer.resources.filter(r => !r.type || r.type === 'tile').sort((a, b) => formatRank(a.format) - formatRank(b.format));
          let template = tiles[0] ? fill(tiles[0].template) : '';
          if (!template && caps.kvp) {
            const format = [...layer.formats].sort((a, b) => formatRank(a) - formatRank(b))[0] || 'image/png';
            const q = new URLSearchParams({ SERVICE: 'WMTS', REQUEST: 'GetTile', VERSION: '1.0.0', LAYER: layer.id, STYLE: style,
              FORMAT: format, TILEMATRIXSET: setId });
            const sep = caps.kvp.includes('?') ? (/[?&]$/.test(caps.kvp) ? '' : '&') : '?';
            template = `${caps.kvp}${sep}${q}&TILEMATRIX=${encodeURIComponent(levels.prefix)}{z}&TILEROW={y}&TILECOL={x}`;
          }
          if (!template) { reasons.push(`${layer.id} : ni adresse de tuiles ni GetTile`); continue; }
          try { template = new URL(template.replace(/[{}]/g, m => (m === '{' ? '%7B' : '%7D')), baseUrl || undefined).href.replace(/%7B/gi, '{').replace(/%7D/gi, '}'); } catch { /* gabarit absolu tel quel */ }
          if (!/^https:\/\//i.test(template)) { reasons.push(`${layer.id} : adresse de tuiles non https`); continue; }
          return {
            layer: layer.id, name: layer.title || layer.id || caps.title || 'Flux WMTS', template,
            minZoom: levels.minZoom, maxZoom: levels.maxZoom, bounds: layer.bounds,
          };
        }
      }
      return { error: reasons.length ? `aucun jeu de tuiles utilisable (${reasons.join(' ; ')})` : 'aucun jeu de tuiles' };
    }

    global.isWmtsCapabilities = isWmtsCapabilities;
    global.parseWmtsCapabilities = parseWmtsCapabilities;
    global.mercatorLevels = mercatorLevels;
    global.wmtsTileSource = wmtsTileSource;
})(typeof window !== 'undefined' ? window : globalThis);
