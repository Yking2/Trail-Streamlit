// =====================================================================
//  Composant Streamlit (custom components v2) : carte des sentiers
//  Reprise de truc5.html. La logique d'analyse est identique ; seule
//  l'intégration change (fonction exportée, shadow root, données Python).
// =====================================================================

const URL_MAPLIBRE_JS = 'https://unpkg.com/maplibre-gl@4/dist/maplibre-gl.js';
const URL_MAPLIBRE_CSS = 'https://unpkg.com/maplibre-gl@4/dist/maplibre-gl.css';
const STYLE_FOND = 'https://tiles.openfreemap.org/styles/liberty';

// Réglages par défaut : Python peut les remplacer via data["reglages"]
const CFG_DEFAUT = {
  zoomMin: 12,            // en dessous : rien n'est analysé
  filtrer: true,          // filtre des petits tronçons actif
  seuilReseau: 600,       // m : réseau minimal pour un réseau situé surtout en zone bâtie
  seuilHorsBati: 300,     // m : réseau minimal pour un réseau situé surtout hors zone bâtie
  sortieMin: 150,         // m : longueur hors zone bâtie qui suffit à garder un réseau urbain
  partBatieMin: 0.5,      // un réseau est « urbain » si ≥ 50 % de sa longueur est en zone bâtie
  utiliserBatiments: true,
  voirMasques: false,     // afficher les tronçons masqués en rose pointillé
  pas: 20,                // m : pas d'échantillonnage pour mesurer la part bâtie
  cellule: 8,             // m : grille utilisée pour savoir quels tronçons se touchent
  celluleBati: 80,        // m : grille de densité de bâtiments
  batimentsMin: 8         // nb de bâtiments dans un carré de 3×3 cellules (240 m) pour parler de bâti
};

// =====================================================================
//  ANALYSE DU RÉSEAU (copiée telle quelle de truc5 : fonctions pures)
// =====================================================================
const CLASSES_ROUTES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'];
// Sous-types de « path » ignorés : trottoirs, pistes cyclables, escaliers, zones piétonnes, quais, couloirs
const SOUS_TYPES_EXCLUS = ['footway', 'cycleway', 'steps', 'pedestrian', 'platform', 'corridor'];
const LANDUSE_BATI = ['residential', 'commercial', 'industrial', 'retail', 'garages'];
const RAISONS_MASQUEES = ['petit_urbain', 'petit_isole'];

const FILTRE_SENTIERS = ['all',
  ['in', ['get', 'class'], ['literal', ['path', 'track']]],
  ['!', ['in', ['coalesce', ['get', 'subclass'], ''], ['literal', SOUS_TYPES_EXCLUS]]]
];

// =====================================================================
//  ANALYSE DU RÉSEAU (fonctions pures : aucune dépendance à la carte)
// =====================================================================
// Clé numérique unique pour une case de grille (i, j)
const cle = (i, j) => i * 1e7 + j;

// Projection locale en mètres (suffisante à l'échelle d'un écran)
function projecteur(lat0) {
  const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
  return p => [p[0] * kx, p[1] * ky];
}

// Index spatial simple des polygones de zones bâties (landuse)
function indexerZonesBaties(geometries, proj, taille = 250) {
  const cases = new Map(), grands = [];
  for (const g of geometries) {
    const polys = g.type === 'Polygon' ? [g.coordinates]
                : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const anneauxLL of polys) {
      const anneaux = anneauxLL.map(a => a.map(proj));
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of anneaux[0]) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      const it = { anneaux, x0, y0, x1, y1 };
      const i0 = Math.floor(x0 / taille), i1 = Math.floor(x1 / taille);
      const j0 = Math.floor(y0 / taille), j1 = Math.floor(y1 / taille);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 400) { grands.push(it); continue; }
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const k = cle(i, j);
        if (!cases.has(k)) cases.set(k, []);
        cases.get(k).push(it);
      }
    }
  }
  return { taille, cases, grands };
}

// Point dans polygone (règle pair-impair sur tous les anneaux : gère les trous)
function dansAnneaux(x, y, anneaux) {
  let dedans = false;
  for (const r of anneaux) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) dedans = !dedans;
    }
  }
  return dedans;
}

function dansZoneBatie(index, x, y) {
  const test = it => x >= it.x0 && x <= it.x1 && y >= it.y0 && y <= it.y1 && dansAnneaux(x, y, it.anneaux);
  const liste = index.cases.get(cle(Math.floor(x / index.taille), Math.floor(y / index.taille)));
  return (liste && liste.some(test)) || index.grands.some(test);
}

// Comptage des bâtiments par case
function grilleBatiments(points, proj, taille) {
  const grille = new Map();
  for (const p of points) {
    const [x, y] = proj(p);
    const k = cle(Math.floor(x / taille), Math.floor(y / taille));
    grille.set(k, (grille.get(k) || 0) + 1);
  }
  return grille;
}

function densiteBatie(grille, taille, x, y) {
  const i = Math.floor(x / taille), j = Math.floor(y / taille);
  let n = 0;
  for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) n += grille.get(cle(i + di, j + dj)) || 0;
  return n;
}

/**
 * lignes      : [{ coords: [[lon, lat], ...], props: {...} }]  (sentiers + pistes)
 * zonesBaties : géométries GeoJSON Polygon / MultiPolygon (lon/lat)
 * batiments   : [[lon, lat], ...] (un point par bâtiment)
 * bornes      : { ouest, sud, est, nord } de l'écran
 */
function analyserReseau({ lignes, zonesBaties, batiments, bornes, cfg }) {
  const proj = projecteur((bornes.sud + bornes.nord) / 2);
  const index = indexerZonesBaties(zonesBaties, proj);
  const grilleBat = cfg.utiliserBatiments ? grilleBatiments(batiments, proj, cfg.celluleBati) : null;
  const estBati = (x, y) => dansZoneBatie(index, x, y) ||
    (grilleBat !== null && densiteBatie(grilleBat, cfg.celluleBati, x, y) >= cfg.batimentsMin);

  const n = lignes.length;
  const pts = lignes.map(l => l.coords.map(proj));

  // 1. Quels tronçons se touchent ? (union-find sur une grille fine)
  //    Les tuiles coupent les lignes en morceaux qui se chevauchent légèrement :
  //    deux morceaux d'un même chemin passent par les mêmes cases, donc ils sont réunis.
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const trouver = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const unir = (a, b) => { a = trouver(a); b = trouver(b); if (a !== b) parent[b] = a; };

  const c = cfg.cellule, proprietaire = new Map();
  const marquer = (x, y, i) => {
    const k = cle(Math.floor(x / c), Math.floor(y / c));
    const p = proprietaire.get(k);
    if (p === undefined) proprietaire.set(k, i); else unir(p, i);
  };
  for (let i = 0; i < n; i++) {
    const P = pts[i];
    for (let s = 0; s < P.length - 1; s++) {
      const [xa, ya] = P[s], [xb, yb] = P[s + 1];
      const nb = Math.max(1, Math.ceil(Math.hypot(xb - xa, yb - ya) / (c / 2)));
      for (let k = 0; k <= nb; k++) marquer(xa + (xb - xa) * k / nb, ya + (yb - ya) * k / nb, i);
    }
  }
  // Tolérance aux extrémités : une fin de chemin à une case d'un autre chemin est considérée comme reliée
  for (let i = 0; i < n; i++) {
    const P = pts[i];
    for (const [x, y] of [P[0], P[P.length - 1]]) {
      const ix = Math.floor(x / c), iy = Math.floor(y / c);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const p = proprietaire.get(cle(ix + dx, iy + dy));
        if (p !== undefined) unir(p, i);
      }
    }
  }

  // 2. Longueur totale, longueur en zone bâtie, contact avec le bord de l'écran (par réseau)
  const longueur = new Float64Array(n), lgBatie = new Float64Array(n), bord = new Uint8Array(n);
  const segmentsVus = new Set();
  const r6 = v => Math.round(v * 1e6);
  const horsEcran = ([lon, lat]) => lon < bornes.ouest || lon > bornes.est || lat < bornes.sud || lat > bornes.nord;

  for (let i = 0; i < n; i++) {
    const comp = trouver(i), C = lignes[i].coords, P = pts[i];
    if (!bord[comp] && C.some(horsEcran)) bord[comp] = 1;
    for (let s = 0; s < C.length - 1; s++) {
      // Dédoublonnage : un même segment peut être présent dans deux tuiles voisines
      const ka = r6(C[s][0]) + ',' + r6(C[s][1]), kb = r6(C[s + 1][0]) + ',' + r6(C[s + 1][1]);
      const kseg = ka < kb ? ka + '|' + kb : kb + '|' + ka;
      if (segmentsVus.has(kseg)) continue;
      segmentsVus.add(kseg);

      const [xa, ya] = P[s], [xb, yb] = P[s + 1];
      const L = Math.hypot(xb - xa, yb - ya);
      longueur[comp] += L;
      const nb = Math.max(1, Math.ceil(L / cfg.pas));
      for (let k = 0; k < nb; k++) {
        const t = (k + 0.5) / nb;
        if (estBati(xa + (xb - xa) * t, ya + (yb - ya) * t)) lgBatie[comp] += L / nb;
      }
    }
  }

  // 3. Décision par réseau
  const decisions = new Map();
  for (let i = 0; i < n; i++) {
    const comp = trouver(i);
    if (decisions.has(comp)) continue;
    const len = longueur[comp], part = len > 0 ? lgBatie[comp] / len : 0, hors = len - lgBatie[comp];
    let raison;
    if (!cfg.filtrer) raison = 'filtre_off';
    else if (part >= cfg.partBatieMin) {           // réseau surtout en zone bâtie
      if (len >= cfg.seuilReseau) raison = 'reseau_long';
      else if (hors >= cfg.sortieMin) raison = 'sort_du_bati';
      else if (bord[comp]) raison = 'bord_ecran';
      else raison = 'petit_urbain';
    } else {                                        // réseau surtout hors zone bâtie
      if (len >= cfg.seuilHorsBati) raison = 'hors_bati';
      else if (bord[comp]) raison = 'bord_ecran';
      else raison = 'petit_isole';
    }
    decisions.set(comp, { garde: !RAISONS_MASQUEES.includes(raison), raison, len, part });
  }

  // 4. Sortie GeoJSON
  const gardes = [], masques = [];
  for (let i = 0; i < n; i++) {
    const d = decisions.get(trouver(i));
    (d.garde ? gardes : masques).push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: lignes[i].coords },
      properties: { ...lignes[i].props, reseau_m: Math.round(d.len),
                    bati_pct: Math.round(d.part * 100), raison: d.raison }
    });
  }
  let reseauxMasques = 0;
  for (const d of decisions.values()) if (!d.garde) reseauxMasques++;
  return { gardes, masques, stats: { reseaux: decisions.size, reseauxMasques } };
}
// ===================== FIN ANALYSE =====================

// =====================================================================
//  CHARGEMENT DE MAPLIBRE (une seule fois pour toute la page)
// =====================================================================
function chargerMapLibre() {
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  if (!window.__trailChargementMapLibre) {
    window.__trailChargementMapLibre = new Promise((ok, echec) => {
      const s = document.createElement('script');
      s.src = URL_MAPLIBRE_JS;
      s.onload = () => ok(window.maplibregl);
      s.onerror = () => {
        window.__trailChargementMapLibre = null;   // permet de réessayer au prochain rendu
        echec(new Error('MapLibre n\'a pas pu être chargé (connexion ?)'));
      };
      document.head.appendChild(s);
    });
  }
  return window.__trailChargementMapLibre;
}

// La feuille de style MapLibre doit être DANS le shadow root du composant pour s'appliquer à la carte
function ajouterCssMapLibre(parentElement) {
  if (parentElement.querySelector('link[data-maplibre]')) return;
  const lien = document.createElement('link');
  lien.rel = 'stylesheet';
  lien.href = URL_MAPLIBRE_CSS;
  lien.dataset.maplibre = '';
  parentElement.appendChild(lien);
}

// =====================================================================
//  POPUP
// =====================================================================
const NOMS_CLASSE = { path: 'Sentier', track: 'Piste', motorway: 'Autoroute', trunk: 'Voie rapide',
  primary: 'Route principale', secondary: 'Route secondaire', tertiary: 'Route tertiaire',
  minor: 'Petite route / rue', service: 'Voie de desserte' };
const NOMS_SOUS_TYPE = { path: 'sentier', bridleway: 'chemin équestre', track: 'piste' };
const REVETEMENT = { paved: 'revêtu', unpaved: 'non revêtu' };
const RAISONS = {
  filtre_off: 'filtre désactivé',
  hors_bati: 'hors zone bâtie, réseau assez long',
  reseau_long: 'en zone bâtie, réseau assez long',
  sort_du_bati: 'rejoint l\'extérieur de la zone bâtie',
  bord_ecran: 'continue hors de l\'écran (réévalué en déplaçant la carte)',
  petit_urbain: 'masqué : petit tronçon isolé en zone bâtie',
  petit_isole: 'masqué : petit tronçon isolé hors zone bâtie'
};
const fmtLongueur = m => m >= 1000 ? (m / 1000).toFixed(1).replace('.', ',') + ' km' : m + ' m';

function contenuPopup(p, couche) {
  const racine = document.createElement('div');
  const table = document.createElement('table');
  const ligne = (titre, valeur) => {
    if (valeur === undefined || valeur === null || valeur === '') return;
    const tr = table.insertRow();
    const th = document.createElement('th'); th.textContent = titre;
    const td = tr.insertCell(); td.textContent = valeur;
    tr.prepend(th);
  };
  ligne('Type', couche === 'routes' ? (NOMS_CLASSE[p.class] || p.class) + ' (voitures)' : NOMS_CLASSE[p.class] || p.class);
  if (p.subclass !== p.class) ligne('Sous-type', NOMS_SOUS_TYPE[p.subclass] || p.subclass);
  ligne('Revêtement', REVETEMENT[p.surface] || p.surface);
  if (p.access === 'no') ligne('Accès', 'interdit ou privé');
  ligne('Piétons', p.foot);
  ligne('Vélos', p.bicycle);
  ligne('Chevaux', p.horse);
  ligne('Difficulté VTT', p.mtb_scale);
  if (p.reseau_m !== undefined) {
    ligne('Réseau connecté', fmtLongueur(p.reseau_m));
    ligne('Part en zone bâtie', p.bati_pct + ' %');
    ligne('Affiché car', RAISONS[p.raison]);
  }
  racine.append(table);

  const det = document.createElement('details');
  const sum = document.createElement('summary'); sum.textContent = 'Attributs bruts';
  const pre = document.createElement('pre'); pre.textContent = JSON.stringify(p, null, 1);
  det.append(sum, pre);
  racine.append(det);
  return racine;
}

// =====================================================================
//  CRÉATION D'UNE CARTE (une par composant monté)
// =====================================================================
const VIDE = { type: 'FeatureCollection', features: [] };

function creerCarte(maplibregl, racine, inst) {
  const $ = sel => racine.querySelector(sel);   // et non document.getElementById : on est dans un shadow root
  const cfg = inst.cfg;

  const map = new maplibregl.Map({
    container: $('.carte'),                       // l'élément lui-même, pas un id
    style: STYLE_FOND,
    center: inst.donnees.centre || [2.65, 48.40], // utilisés seulement à la création :
    zoom: inst.donnees.zoom ?? 14                 // un nouveau rendu ne recentre pas la carte
  });
  map.addControl(new maplibregl.NavigationControl());
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }));

  const etatEl = $('.etat');
  let derniereVue = '', infoCalcul = '';

  function afficherEtat() {
    const z = map.getZoom();
    etatEl.textContent = 'Zoom ' + z.toFixed(1);
    const sous = document.createElement('small');
    sous.textContent = z < cfg.zoomMin ? 'Zoome pour voir les sentiers' : infoCalcul;
    etatEl.append(sous);
  }

  function lireDonneesCarte() {
    const lignes = [];
    for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation', filter: FILTRE_SENTIERS })) {
      const g = f.geometry;
      const parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
      const props = { ...f.properties };
      for (const c of parts) if (c.length > 1) lignes.push({ coords: c, props });
    }
    const zonesBaties = map.querySourceFeatures('openmaptiles', {
      sourceLayer: 'landuse', filter: ['in', ['get', 'class'], ['literal', LANDUSE_BATI]]
    }).map(f => f.geometry);
    const batiments = [];
    if (cfg.utiliserBatiments) {
      const vus = new Set();
      for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'building' })) {
        const g = f.geometry;
        const p = g.type === 'Polygon' ? g.coordinates[0]?.[0]
                : g.type === 'MultiPolygon' ? g.coordinates[0]?.[0]?.[0] : null;
        if (!p) continue;
        const k = p[0].toFixed(5) + ',' + p[1].toFixed(5);
        if (!vus.has(k)) { vus.add(k); batiments.push(p); }
      }
    }
    const b = map.getBounds();
    return { lignes, zonesBaties, batiments,
             bornes: { ouest: b.getWest(), sud: b.getSouth(), est: b.getEast(), nord: b.getNorth() } };
  }

  function analyser() {
    if (map.getZoom() < cfg.zoomMin) {
      map.getSource('sentiers-gardes').setData(VIDE);
      map.getSource('sentiers-masques').setData(VIDE);
      infoCalcul = '';
      afficherEtat();
      return;
    }
    const t0 = performance.now();
    const res = analyserReseau({ ...lireDonneesCarte(), cfg });
    map.getSource('sentiers-gardes').setData({ type: 'FeatureCollection', features: res.gardes });
    map.getSource('sentiers-masques').setData({ type: 'FeatureCollection', features: res.masques });
    infoCalcul = res.stats.reseaux === 0
      ? 'Aucun sentier ou piste dans cette zone'
      : `${res.stats.reseaux} réseaux, dont ${res.stats.reseauxMasques} masqués · ${Math.round(performance.now() - t0)} ms`;
    afficherEtat();
  }

  const vueCourante = () => {
    const b = map.getBounds();
    return [map.getZoom().toFixed(2), b.getWest().toFixed(5), b.getSouth().toFixed(5),
            b.getEast().toFixed(5), b.getNorth().toFixed(5)].join('|');
  };

  map.on('zoom', afficherEtat);

  map.on('load', () => {
    const layers = map.getStyle().layers;
    const premierLibelle = layers.find(l => l.type === 'symbol')?.id;

    // 1. Masquer les lignes de transport du fond de carte, sauf rail / ferry / remontées
    for (const l of layers) {
      if (l.source === 'openmaptiles' && l['source-layer'] === 'transportation' && l.type === 'line'
          && !/rail|transit|ferry|aerial|cable|pier/.test(l.id)) {
        map.setLayoutProperty(l.id, 'visibility', 'none');
      }
    }

    const arrondi = { 'line-join': 'round', 'line-cap': 'round' };
    const largeur = (a, b) => ['interpolate', ['linear'], ['zoom'], 12, a, 16, b];
    const routesMajeures = ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']]];
    const largeurRoute = (majeure, service, autre) => ['case', routesMajeures, majeure,
      ['==', ['get', 'class'], 'service'], service, autre];

    // 2. Routes carrossables, en retrait (["zoom"] reste l'entrée d'un interpolate de premier niveau)
    map.addLayer({
      id: 'routes', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', CLASSES_ROUTES]],
      layout: arrondi,
      paint: {
        'line-color': ['case', routesMajeures, '#b9b0a6', '#cdc6be'],
        'line-width': ['interpolate', ['linear'], ['zoom'],
          12, largeurRoute(1, 0.4, 0.5),
          16, largeurRoute(3, 1.4, 2)],
        'line-opacity': ['case',
          ['==', ['get', 'brunnel'], 'tunnel'], 0.3,
          ['==', ['get', 'class'], 'service'], 0.5,
          0.75]
      }
    }, premierLibelle);

    // 3. Sentiers et pistes, issus de l'analyse
    map.addSource('sentiers-gardes', { type: 'geojson', data: VIDE });
    map.addSource('sentiers-masques', { type: 'geojson', data: VIDE });

    map.addLayer({
      id: 'masques', type: 'line', source: 'sentiers-masques',
      layout: { ...arrondi, visibility: cfg.voirMasques ? 'visible' : 'none' },
      paint: { 'line-color': '#d6336c', 'line-width': largeur(0.8, 2), 'line-dasharray': [1, 1.5], 'line-opacity': 0.6 }
    }, premierLibelle);

    map.addLayer({
      id: 'pistes', type: 'line', source: 'sentiers-gardes',
      filter: ['==', ['get', 'class'], 'track'],
      layout: arrondi,
      paint: { 'line-color': '#8d5524', 'line-width': largeur(1, 3), 'line-dasharray': [2, 1.5] }
    }, premierLibelle);

    map.addLayer({
      id: 'sentiers-contour', type: 'line', source: 'sentiers-gardes',
      filter: ['==', ['get', 'class'], 'path'],
      layout: arrondi,
      paint: { 'line-color': '#ffffff', 'line-width': largeur(2.5, 6), 'line-opacity': 0.85 }
    }, premierLibelle);

    map.addLayer({
      id: 'sentiers', type: 'line', source: 'sentiers-gardes',
      filter: ['==', ['get', 'class'], 'path'],
      layout: arrondi,
      paint: { 'line-color': '#e8590c', 'line-width': largeur(1.2, 3.5) }
    }, premierLibelle);

    afficherEtat();
  });

  // L'analyse est relancée quand la carte a fini de charger et que la vue a changé
  map.on('idle', () => {
    if (!map.getSource('sentiers-gardes')) return;
    const v = vueCourante();
    if (v !== derniereVue) { derniereVue = v; analyser(); }
  });

  // Clic : popup dans la carte + envoi du point (et du tronçon éventuel) à Python
  const COUCHES_CLIQUABLES = ['sentiers', 'pistes', 'masques', 'routes'];
  map.on('click', e => {
    const couches = COUCHES_CLIQUABLES.filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
    const f = map.queryRenderedFeatures(e.point, { layers: couches })[0];
    const clic = { lon: +e.lngLat.lng.toFixed(6), lat: +e.lngLat.lat.toFixed(6) };
    if (f) {
      const p = f.properties;
      Object.assign(clic, { couche: f.layer.id, type: p.class ?? null, sous_type: p.subclass ?? null,
                            reseau_m: p.reseau_m ?? null, raison: p.raison ?? null });
      new maplibregl.Popup({ maxWidth: '320px' }).setLngLat(e.lngLat)
        .setDOMContent(contenuPopup(p, f.layer.id)).addTo(map);
    }
    inst.setTriggerValue('clic', clic);   // déclenche une relance du script Python
  });
  for (const id of COUCHES_CLIQUABLES) {
    map.on('mouseenter', id, () => map.getCanvas().style.cursor = 'pointer');
    map.on('mouseleave', id, () => map.getCanvas().style.cursor = '');
  }

  // La carte suit la taille du bloc Streamlit
  const observateur = new ResizeObserver(() => map.resize());
  observateur.observe(racine);

  return {
    appliquerReglages() {
      if (map.getLayer('masques')) map.setLayoutProperty('masques', 'visibility', cfg.voirMasques ? 'visible' : 'none');
      if (map.getSource('sentiers-gardes')) analyser();
    },
    detruire() { observateur.disconnect(); map.remove(); }
  };
}

// =====================================================================
//  POINT D'ENTRÉE DU COMPOSANT
//  Streamlit appelle cette fonction au premier affichage PUIS à chaque
//  nouveau rendu (ex. un curseur bouge dans la barre latérale).
// =====================================================================
const instances = new WeakMap();   // parentElement -> état de la carte de ce composant

export default function (component) {
  const { parentElement, data, setTriggerValue } = component;
  const racine = parentElement.querySelector('.trail-racine');
  if (!racine) return;

  let inst = instances.get(parentElement);
  if (!inst) {                                   // premier appel : on crée la carte
    inst = { cfg: { ...CFG_DEFAUT }, donnees: {}, carte: null, signature: null, minuteur: null };
    instances.set(parentElement, inst);
    ajouterCssMapLibre(parentElement);
    chargerMapLibre()
      .then(maplibregl => {
        if (racine.isConnected && !inst.carte) inst.carte = creerCarte(maplibregl, racine, inst);
      })
      .catch(err => { racine.querySelector('.etat').textContent = err.message; });
  }

  // À chaque appel : on garde la carte, on met juste à jour ce qui vient de Python
  clearTimeout(inst.minuteur);
  inst.setTriggerValue = setTriggerValue;
  inst.donnees = data || {};
  racine.style.height = (inst.donnees.hauteur || 650) + 'px';

  const signature = JSON.stringify(inst.donnees.reglages || {});
  if (signature !== inst.signature) {            // les réglages ont changé côté Python
    inst.signature = signature;
    Object.assign(inst.cfg, inst.donnees.reglages || {});
    if (inst.carte) inst.carte.appliquerReglages();
  }

  // Nettoyage : on ne détruit la carte que si le composant a vraiment quitté la page,
  // pas lors d'un simple nouveau rendu.
  return () => {
    clearTimeout(inst.minuteur);
    inst.minuteur = setTimeout(() => {
      if (!racine.isConnected) {
        inst.carte?.detruire();
        instances.delete(parentElement);
      }
    }, 1000);
  };
}
