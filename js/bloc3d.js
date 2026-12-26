/* « Export 3D » vers BridgeSketch 3D (v0.7.2 ; refait en v0.7.4) : onglet à part, à droite de « Ponts remarquables », avec sa
   propre carte satellite. On choisit un bloc, QuickerAtlas extrait le MNT et le MNS (MNEHR 1 m de RNCan), l'imagerie Esri et le
   masque des routes CanVec (RNCan), détecte peu de zones mais justes (eau et forêt par le LiDAR, herbe par la couleur, routes
   CanVec), puis envoie le tout à BridgeSketch 3D (postMessage ou fichier .bs3dterrain). Contrat : docs/bs3d-terrain-v1.md.
   v0.7.4 : plus d'OpenStreetMap (Overpass : 30 à 60 s et beaucoup de petites zones à supprimer) ; sélection multiple (clic,
   Maj + clic, cadre), déplacement à la souris, Suppr, Ctrl + Z.
   v0.7.5 : ouvert par le menu « Exporter » ; bloc en rectangle incliné (poignée de rotation) ; image satellite jusqu'à 4 096 px ;
   plus de routes détectées (l'utilisateur les trace ; CanVec n'oriente plus que l'axe du pont) ; herbe mieux détectée ; envoi vers
   une fenêtre BridgeSketch 3D déjà ouverte ou vers une nouvelle, au choix.
   v0.7.6 : image du site au choix : jusqu'à 3 orthophotos ouvertes du Québec (MERN, GéoMont ; CC BY 4.0), les plus récentes qui
   couvrent le bloc, à la finesse native (plafond 8 192 px), en PNG sans perte tant que l'image reste sous 25 Mo, sinon JPEG 0,98 ;
   Esri reste le repli et l'image de la détection des zones (calibrée sur Esri). Choix dans le volet, avec aperçus.
   v0.7.7 : aperçu en grand de chaque option (visionneuse, flèches, « Choisir cette image ») ; case « Joindre toutes les images » :
   `images[]` du paquet = les autres options, pour basculer dans BridgeSketch 3D ; l'image est aussi refaite sous l'ancien pont retiré.
   Module chargé à la demande (js/lidar.js et js/bloc3d-calc.js d'abord). Contrat : window.QA_MOD.bloc3d.show(host, o, opt).
   Les calculs purs sont dans js/bloc3d-calc.js (testés par tests/js/bloc3d_calc.mjs). ES5. */
(function(){
  'use strict';
  window.QA_MOD = window.QA_MOD || {};
  var QA = window.QA, C = window.QA_MOD.bloc3dCalc, GEO = window.QA_MOD.lidar._geo, esc = QA.esc, fetchT = QA.fetchT, L = window.L;
  var BS3D_URL = 'https://acheruel.github.io/BridgeSketch-3D/', CANVEC = 'https://maps.geogratis.gc.ca/wms/canvec_en';
  // Types de zones : palette sûre pour le daltonisme (Okabe-Ito) doublée d'un libellé et d'un style de trait (plein / tirets / pointillé)
  var TYPES = {
    river: { name: 'Cours d’eau', many: 'Cours d’eau', color: '#0072B2', dash: null, fill: 0.34, poly: true },
    water: { name: 'Plan d’eau', many: 'Plans d’eau', color: '#56B4E9', dash: '7 4', fill: 0.34, poly: true },
    forest: { name: 'Forêt', many: 'Forêts', color: '#009E73', dash: '2 5', fill: 0.3, poly: true },
    grass: { name: 'Herbe', many: 'Herbe', color: '#F0E442', dash: '8 3 2 3', fill: 0.25, poly: true },
    road: { name: 'Route', many: 'Routes', color: '#E69F00', dash: null, fill: 0, poly: false }
  };
  var ORDER = ['river', 'water', 'forest', 'grass', 'road'];
  var S = { host: null, map: null, side: null, bar: null, o: null, bs3d: false, mode: 'select', rect: null, blk: null, grid: null, rectL: null, handles: [], drawing: false, run: 0,
    data: null, zones: [], axis: null, axisSrc: null, sel: [], zl: {}, vh: [], tool: null, svg: null, nextId: 1, steps: [], status: null, sending: null, undo: [], box: false, dots: null, side0: 600, strip: true, twin: true,
    rot0: 0, win: null, tabs: {}, bc: null, ortho: null, orthoCands: null, allImg: false, clean: null, cleaning: false, lb: null, me: 'qa-' + Math.random().toString(36).slice(2, 10), ackCore: null, bld: true, bldL: null, bldR: null };
  var $ = function(s){ return S.host.querySelector(s); };

  // ---------- Outils ----------
  function bs3dUrl(){
    var u = null;
    try { u = localStorage.getItem('qa-bs3d-url'); } catch (e) { /* stockage indisponible */ }
    return (u || BS3D_URL).replace(/#.*$/, '');
  }
  function fmt(n){ return QA.nf.format(Math.round(n)); }
  function structName(o){ return o.nom || ('Structure ' + o.num + (o.route ? ' (' + o.route + ')' : '')); }
  function F(){ return S.data ? S.data.F : S.blk.F; }
  function ll(p){ var q = C.toLatLon(F(), p[0], p[1]); return [q[0], q[1]]; }
  function loc(latlng){ return C.toLocal(F(), latlng.lat, latlng.lng); }
  function half(){ var g = S.data ? S.data.grid : S.grid; return [g.cols * g.cell / 2, g.rows * g.cell / 2]; }
  function clampLoc(p){ var h = half(); return [Math.max(-h[0], Math.min(h[0], p[0])), Math.max(-h[1], Math.min(h[1], p[1]))]; }
  function wait(ms){ return new Promise(function(res){ setTimeout(res, ms); }); }
  function plural(n, one, many){ return n + ' ' + (n > 1 ? many : one); }
  function sizeText(){
    if (!S.blk) return 'Aucun bloc : choisissez une structure, une taille, ou dessinez un rectangle.';
    var g = S.grid;
    return fmt(S.blk.wM) + ' × ' + fmt(S.blk.hM) + ' m · pas de ' + g.cell + ' m' + (S.blk.rot ? ' · tourné de ' + fmt(S.blk.rot) + '°' : '');
  }
  // v0.7.5 : le bloc est un rectangle { lat, lon (centre), w, h (m au sol), rot (degrés, sens horaire ; 0 = nord en haut) }
  function setBlock(r){ S.rect = r; S.blk = C.blockFromCentre(r.lat, r.lon, r.w, r.h, r.rot); S.grid = C.gridFor(S.blk.wM, S.blk.hM); }
  function pts(z){ return z.polygon || z.line; }
  function zoneById(id){ for (var i = 0; i < S.zones.length; i++) if (S.zones[i].id === id) return S.zones[i]; return null; }
  function isSel(id){ return S.sel.indexOf(id) >= 0; }
  function selZones(){ return S.zones.filter(function(z){ return isSel(z.id); }); }
  function lineLen(l){ var s = 0; for (var i = 0; i + 1 < l.length; i++) s += Math.hypot(l[i + 1][0] - l[i][0], l[i + 1][1] - l[i][1]); return s; }
  function typing(e){ var t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable); }

  // ---------- Construction de la vue (carte + volet) ----------
  function build(host, opt){
    S.host = host;
    host.innerHTML = '<div class="x3d-map" id="x3d-map" role="application" aria-label="Carte satellite de l’export 3D"></div>' +
      '<div class="x3d-bar" id="x3d-bar" role="toolbar" aria-label="Outils des zones" hidden></div>' +
      '<aside class="x3d-side" id="x3d-side" aria-label="Export vers BridgeSketch 3D"></aside>';
    S.side = $('#x3d-side'); S.bar = $('#x3d-bar');
    var map = S.map = L.map($('#x3d-map'), { boxZoom: false, zoomSnap: 0.5, maxZoom: 20, attributionControl: true }).setView(opt.center || [46.8, -71.2], opt.zoom || 7);
    L.tileLayer(QA.ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 18, maxZoom: 20, attribution: 'Imagerie © Esri, Maxar, Earthstar Geographics' }).addTo(map);
    L.tileLayer(QA.ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 18, maxZoom: 20, opacity: 0.9 }).addTo(map);
    L.control.scale({ imperial: false }).addTo(map);
    map.createPane('x3dPane').style.zIndex = 405;
    // v0.7.8 : bâtiments 3D d'OpenFreeMap, sur un canevas (des milliers de polygones), au-dessus des zones (la teinte des forêts
    // les cachait) mais transparents aux clics : les zones restent sélectionnables à travers
    map.createPane('x3dBld').style.zIndex = 406; map.getPane('x3dBld').style.pointerEvents = 'none';
    S.bldR = L.canvas({ pane: 'x3dBld' });
    S.svg = L.svg({ pane: 'x3dPane' });
    S.dots = L.layerGroup().addTo(map);
    map.on('moveend', drawDots);
    map.on('click', function(){ if (!S.tool && S.mode === 'edit' && !S.justDragged) select([]); });
    S.side.addEventListener('click', onClick);
    S.bar.addEventListener('click', onClick);
    S.side.addEventListener('change', onChange);
    S.side.addEventListener('keydown', function(e){ if (e.key === 'Enter' && e.target.id === 'x3d-num') { e.preventDefault(); goNum(); } });
    L.DomEvent.disableClickPropagation(S.bar);
    document.addEventListener('keydown', onKey);
    wireMarquee();
    // v0.7.5 : la carte suit toujours la taille de son cadre (mise en page tardive, fenêtre redimensionnée, volet replié)
    if (window.ResizeObserver) new ResizeObserver(function(){ if (S.map && !S.host.hidden) S.map.invalidateSize({ animate: false }); }).observe($('#x3d-map'));
    linkChannel();
    orthoCands();                                  // v0.7.6 : capacités du MERN lues dès l'ouverture de l'export (mises en cache)
  }
  // Structures du MTMD visibles (zoom ≥ 12) : un clic choisit l'ouvrage et place un bloc autour de lui
  function drawDots(){
    S.dots.clearLayers();
    if (S.mode !== 'select' || S.map.getZoom() < 12 || !QA.all) return;
    var b = S.map.getBounds().pad(0.05), n = 0, all = QA.all();
    for (var i = 0; i < all.length && n < 400; i++) {
      var o = all[i];
      if (o.lat == null || o.src || !b.contains([o.lat, o.lon])) continue;
      n++;
      (function(o){
        var cur = S.o && S.o.num === o.num;
        L.circleMarker([o.lat, o.lon], { radius: cur ? 8 : 6, color: '#102d41', weight: cur ? 3 : 2, fillColor: cur ? '#fde047' : '#fff', fillOpacity: 0.95 })
          .bindTooltip('N° ' + o.num + (o.nom ? ' · ' + o.nom : ''), { className: 'b3d-tip' })
          .on('click', function(e){ L.DomEvent.stopPropagation(e); if (S.drawing) return; setStructure(o, false); }).addTo(S.dots);
      })(o);
    }
  }
  function setStructure(o, fly){
    S.o = o; S.status = null;
    S.strip = !o.pt;               // v0.7.9 : point quelconque de la carte (site neuf) : rien à retirer du relief par défaut
    showRect(squareAround(o.lat, o.lon, S.side0), true);
    if (fly) S.map.fitBounds(rectBounds(S.rect), { padding: [60, 60], animate: false });
    render(); drawDots();
  }

  // ---------- Volet ----------
  function stepsHtml(){
    var n = S.mode === 'edit' ? 2 : 1;
    return '<ol class="x3d-steps">' + ['Bloc', 'Zones et axe', 'Envoi'].map(function(t, i){
      return '<li class="' + (i + 1 < n ? 'done' : i + 1 === n ? 'on' : '') + '"' + (i + 1 === n ? ' aria-current="step"' : '') + '><span>' + (i + 1 < n ? '✓' : i + 1) + '</span>' + t + '</li>';
    }).join('') + '</ol>';
  }
  function render(){
    if (!S.side) return;
    var h = '<div class="x3d-head"><b>Export vers BridgeSketch 3D</b><small>Terrain LiDAR, image satellite et zones du site, prêts pour le pont</small></div>' + stepsHtml() + '<div class="x3d-body">';
    if (S.bs3d && S.mode === 'select') h += '<p class="x3d-info"><b>Ouvert par BridgeSketch 3D.</b> Le terrain partira directement dans la fenêtre qui a ouvert cette page.</p>';
    if (S.mode === 'select') h += selectHtml();
    else if (S.mode === 'busy') h += busyHtml();
    else h += editHtml();
    h += '</div>' + (S.mode === 'edit' ? footHtml() : '') + (S.status ? '<div class="x3d-status ' + S.status.kind + '" role="status">' + S.status.html + '</div>' : '');
    S.side.innerHTML = h;
    if (S.mode === 'edit') drawThumb();
    renderBar();
    S.map.getContainer().classList.toggle('x3d-cross', S.drawing || !!S.tool || (S.box && S.mode === 'edit'));
  }
  function renderBar(){
    if (S.mode !== 'edit' || S.tool) { S.bar.hidden = true; return; }
    var n = S.sel.length;
    S.bar.hidden = false;
    S.bar.innerHTML =
      '<button type="button" data-act="box" aria-pressed="' + S.box + '" title="Glisser sur la carte pour encadrer plusieurs zones (ou Maj + glisser, sans ce bouton)"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="4 3" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="1"/></svg>Cadre de sélection</button>' +
      '<button type="button" data-act="all" title="Tout sélectionner (Ctrl + A)">Tout</button>' +
      '<span class="x3d-sep" aria-hidden="true"></span>' +
      '<button type="button" class="x3d-danger" data-act="delsel"' + (n ? '' : ' disabled') + ' title="Supprimer la sélection (touche Suppr)"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>Supprimer' + (n ? ' (' + n + ')' : '') + '</button>' +
      '<button type="button" data-act="undo"' + (S.undo.length ? '' : ' disabled') + ' title="Annuler la dernière modification (Ctrl + Z)"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 5 3 10l5 5M3 10h11a6 6 0 0 1 0 12h-3"/></svg>Annuler</button>';
  }
  function selectHtml(){
    var o = S.o;
    return '<div class="x3d-f"><label for="x3d-num">Structure du MTMD</label><div class="x3d-row"><input id="x3d-num" type="text" autocomplete="off" placeholder="n°, ex. 13891" value="' + esc(o && !o.pt ? o.num : '') + '"><button type="button" data-act="go">Aller</button></div>' +
      '<small class="x3d-note">Ou cliquez un ouvrage (rond blanc) sur la carte, dès qu’on est assez près.</small></div>' +
      // v0.7.9 : point quelconque choisi sur la carte de l'atlas (o.pt) : pas un ouvrage
      (o && o.pt ? '<p class="x3d-struct"><b>Point choisi</b> · ' + esc(o.lat.toFixed(6) + ', ' + o.lon.toFixed(6)) + '</p>' : '') +
      (o && !o.pt ? '<p class="x3d-struct"><b>N° ' + esc(o.num) + '</b> · ' + esc(structName(o)) + (o.obstacle ? ' <small>au-dessus de ' + esc(o.obstacle) + '</small>' : '') + '</p>' : '') +
      '<div class="x3d-f"><span class="x3d-lbl">Taille du bloc, centré ' + (o ? (o.pt ? 'sur le point' : 'sur l’ouvrage') : 'sur la carte') + '</span><div class="x3d-seg">' +
      [300, 600, 1000, 1500].map(function(s){ var on = S.blk && Math.abs(S.blk.wM - s) < 2 && Math.abs(S.blk.hM - s) < 2; return '<button type="button" data-act="sq" data-s="' + s + '" aria-pressed="' + on + '">' + (s >= 1000 ? QA.nf1.format(s / 1000) + ' km' : s + ' m') + '</button>'; }).join('') + '</div>' +
      '<button type="button" class="x3d-link" data-act="draw" aria-pressed="' + S.drawing + '">' + (S.drawing ? 'Glissez sur la carte… (Échap pour annuler)' : 'ou dessiner un rectangle sur la carte') + '</button></div>' +
      '<div class="x3d-f"><label for="x3d-rot">Rotation du bloc (degrés, sens horaire)</label><div class="x3d-row"><input id="x3d-rot" type="number" min="-180" max="180" step="1" value="' + Math.round(S.rect ? S.rect.rot : S.rot0) + '" data-act="rot" style="width:84px;flex:none">' +
      '<button type="button" data-act="rot0"' + ((S.rect ? S.rect.rot : S.rot0) ? '' : ' disabled') + '>Nord en haut</button></div>' +
      '<small class="x3d-note">Ou glissez la poignée ronde au-dessus du bloc : alignez-le sur la route ou la rivière.</small></div>' +
      '<p class="x3d-read" id="x3d-read" aria-live="polite">' + esc(sizeText()) + '</p>' +
      '<button type="button" class="x3d-pri x3d-big" data-act="extract"' + (S.rect ? '' : ' disabled') + '>Extraire le bloc</button>' +
      '<p class="x3d-note">Environ 10 secondes. Le bloc se déplace par sa croix centrale, se redimensionne par ses coins (côté ≤ 1,5 km) et se tourne par sa poignée ronde.</p>';
  }
  function busyHtml(){
    return '<p class="x3d-lead">Extraction du bloc de ' + esc(sizeText()) + '</p><ul class="x3d-prog">' + S.steps.map(function(s){
      return '<li class="' + s.state + '"><span class="x3d-ic" aria-hidden="true">' + ({ run: '<i class="x3d-spin"></i>', ok: '✓', warn: '!', err: '✗', wait: '·' }[s.state]) + '</span><span>' + esc(s.label) + (s.note ? '<small>' + esc(s.note) + '</small>' : '') + '</span></li>';
    }).join('') + '</ul><div class="x3d-row"><button type="button" data-act="cancel">Annuler</button></div>';
  }
  function swatch(k){
    var T = TYPES[k];
    return k === 'road'
      ? '<svg viewBox="0 0 22 14" width="22" height="14" aria-hidden="true"><path d="M1 11 11 3 21 9" stroke="' + T.color + '" stroke-width="4" fill="none" stroke-linecap="round"/></svg>'
      : '<svg viewBox="0 0 22 14" width="22" height="14" aria-hidden="true"><rect x="2" y="2" width="18" height="10" rx="2" fill="' + T.color + '" fill-opacity="' + (T.fill + 0.2) + '" stroke="' + T.color + '" stroke-width="2"' + (T.dash ? ' stroke-dasharray="' + T.dash + '"' : '') + '/></svg>';
  }
  function axisText(){
    if (!S.axis) return 'Axe non placé : BridgeSketch 3D posera le pont au centre du bloc.';
    var a = S.axis, dx = a[1][0] - a[0][0], dy = a[1][1] - a[0][1], az = (Math.atan2(dx, dy) * 180 / Math.PI + (F().rot || 0) + 720) % 360;   // v0.7.5 : azimut vrai, bloc incliné compris
    return 'Longueur ' + QA.nf1.format(Math.hypot(dx, dy)) + ' m · azimut ' + fmt(az) + '°' + (S.axisSrc ? ' · ' + S.axisSrc : '');
  }
  function selectionHtml(){
    var zs = selZones(), n = zs.length;
    if (!n) return '<p class="x3d-hint"><b>Cliquez</b> une zone pour la choisir, <b>Maj + clic</b> pour en ajouter. <b>Maj + glisser</b> (ou « Cadre de sélection ») en encadre plusieurs. Une zone choisie se <b>glisse</b> à la souris ; <b>Suppr</b> la supprime ; <b>Ctrl + Z</b> annule.</p>' +
      '<p class="x3d-hint"><b>Routes</b> : elles ne sont plus détectées. Tracez celles qui comptent (« + Tracer ») ; voies, circulation et glissières se règlent ensuite dans BridgeSketch 3D.</p>';
    var polys = zs.filter(function(z){ return z.polygon; }), roads = zs.filter(function(z){ return z.line; }), waters = zs.filter(function(z){ return z.type === 'water' || z.type === 'river'; });
    var h = '<div class="x3d-selbox"><b>' + (n === 1 ? TYPES[zs[0].type].name : plural(n, 'zone', 'zones') + ' choisies') + '</b>';
    if (n === 1) h += '<small>' + (zs[0].polygon ? fmt(C.polygonArea(zs[0].polygon)) + ' m²' : fmt(lineLen(zs[0].line)) + ' m') + ' · ' + pts(zs[0]).length + ' sommets · ' + (zs[0].source === 'user' ? 'modifiée à la main' : 'détectée') + '</small>';
    if (polys.length === n) {
      var same = polys.every(function(z){ return z.type === polys[0].type; });
      h += '<label>Type<select data-act="type">' + (same ? '' : '<option value="" selected>(plusieurs)</option>') + ['river', 'water', 'forest', 'grass'].map(function(k){ return '<option value="' + k + '"' + (same && k === polys[0].type ? ' selected' : '') + '>' + TYPES[k].name + '</option>'; }).join('') + '</select></label>';
    }
    if (roads.length === n) h += '<label>Largeur (m)<input type="number" min="3" max="25" step="0.5" value="' + (roads.every(function(z){ return z.width === roads[0].width; }) ? roads[0].width : '') + '" data-act="width"></label>';
    if (n === 1 && waters.length === 1) h += '<label>Cote de l’eau (m)<input type="number" step="0.05" value="' + (waters[0].level != null ? waters[0].level : '') + '" placeholder="estimée par BS3D" data-act="level"></label>';
    h += '<div class="x3d-row"><button type="button" class="x3d-danger" data-act="delsel">Supprimer' + (n > 1 ? ' les ' + n : '') + '</button><button type="button" data-act="none">Désélectionner</button></div>';
    if (n === 1) h += '<small class="x3d-note">Sommets : glisser pour déplacer, clic sur un petit point pour en ajouter un, double-clic pour en retirer un.</small>';
    return h + '</div>';
  }
  function editHtml(){
    var d = S.data, tool = S.tool, h;
    if (tool && tool.kind === 'draw') {
      return '<div class="x3d-tool"><b>Tracé : ' + TYPES[tool.type].name + '</b><p>Cliquez les sommets sur la carte (' + plural(tool.pts.length, 'placé', 'placés') + ', ' + (TYPES[tool.type].poly ? '3' : '2') + ' au moins). Double-clic ou « Terminer » pour finir, Échap pour annuler.</p>' +
        '<div class="x3d-row"><button type="button" class="x3d-pri" data-act="finish"' + (tool.pts.length >= (TYPES[tool.type].poly ? 3 : 2) ? '' : ' disabled') + '>Terminer</button><button type="button" data-act="canceltool">Annuler</button></div></div>';
    }
    if (tool && tool.kind === 'axis') {
      return '<div class="x3d-tool"><b>Axe du pont</b><p>' + (tool.pts.length ? 'Cliquez la <b>fin</b> du pont.' : 'Cliquez le <b>début</b> du pont.') + ' Échap pour annuler.</p>' +
        '<div class="x3d-row"><button type="button" data-act="canceltool">Annuler</button></div></div>';
    }
    h = '<div class="x3d-thumbwrap"><canvas id="x3d-thumb" width="10" height="10" aria-label="Relief ombré du MNT"></canvas><div class="x3d-ts"><b>' + esc(sizeText()) + '</b><br>' +
      (isFinite(d.zmin) ? 'Altitude ' + QA.nf1.format(d.zmin) + ' à ' + QA.nf1.format(d.zmax) + ' m' : '') + '<br>' +
      'MNT ' + fmt(d.fin * 100) + ' % · ' + (d.mns ? 'MNS' : 'sans MNS') + ' · ' + (d.jpeg ? 'image' : 'sans image') + ' · ' + QA.nf1.format(d.seconds) + ' s</div></div>';
    if (d.warns.length) h += '<ul class="x3d-warns">' + d.warns.map(function(w){ return '<li>' + esc(w) + '</li>'; }).join('') + '</ul>';
    h += imageHtml();
    // v0.7.8 : bâtiments 3D d'OpenFreeMap (blancs dans BridgeSketch 3D) : joints ou non
    var nb = d.buildings.length;
    h += '<div class="x3d-sec"><div class="x3d-h">Bâtiments 3D (' + nb + ')</div>' + (nb ? '<label class="x3d-chk"><input type="checkbox" data-act="bld"' + (S.bld ? ' checked' : '') + '><span>Joindre les bâtiments 3D <small>(OpenFreeMap, hauteurs d’OpenStreetMap ; blancs dans BridgeSketch 3D, où une case les masque)</small></span></label>' :
      '<small class="x3d-note">Aucun bâtiment d’OpenFreeMap dans ce bloc.</small>') + '</div>';
    h += '<div class="x3d-sec"><div class="x3d-h">Zones du site (' + S.zones.length + ')</div><ul class="x3d-fam">' + ORDER.map(function(k){
      var zs = S.zones.filter(function(z){ return z.type === k; }), n = zs.length, on = n && zs.every(function(z){ return isSel(z.id); });
      return '<li class="' + (n ? '' : 'none') + '">' + swatch(k) + '<button type="button" class="x3d-famname" data-act="fam" data-t="' + k + '"' + (n ? '' : ' disabled') + ' aria-pressed="' + !!on + '" title="Sélectionner toutes les zones de ce type">' + TYPES[k].many + '</button><b>' + n + '</b>' +
        '<button type="button" data-act="add" data-t="' + k + '" title="Tracer une zone « ' + TYPES[k].name + ' » sur la carte">+ Tracer</button>' +
        '<button type="button" class="x3d-danger" data-act="delfam" data-t="' + k + '"' + (n ? '' : ' disabled') + ' title="Supprimer toutes les zones de ce type" aria-label="Supprimer : ' + TYPES[k].many + '">Vider</button></li>';
    }).join('') + '</ul>' + selectionHtml() + '</div>' +
      '<div class="x3d-sec"><div class="x3d-h">Axe du pont</div><p class="x3d-ax" id="x3d-ax">' + esc(axisText()) + '</p>' +
      '<div class="x3d-row"><button type="button" data-act="axis">' + (S.axis ? 'Replacer (2 clics)' : 'Placer (2 clics)') + '</button>' + (S.axis ? '<button type="button" data-act="axisdel">Retirer</button>' : '') + '</div>' +
      (S.axis && twinInfo() ? '<label class="x3d-chk"><input type="checkbox" data-act="twin"' + (S.twin ? ' checked' : '') + '><span>Joindre le pont jumeau ' + esc(twinInfo().o.num) + ' <small>(' + esc(twinInfo().o.route || 'l’autre chaussée') + ' ; BridgeSketch 3D le place comme pont B)</small></span></label>' : '') +
      (S.axis && S.o && !S.o.pt ? '<small class="x3d-note">La fiche du MTMD part avec le bloc : type, dimensions, voies, biais, hauteur libre, débit et camions.</small>' : '') +
      (S.axis ? '<label class="x3d-chk"><input type="checkbox" data-act="strip"' + (S.strip ? ' checked' : '') + '><span>Retirer le pont existant du relief <small>(sol continu sous l’ouvrage, sur ' + QA.nf1.format(deckWidth() + 4) + ' m de large)</small></span></label>' +
        '<small class="x3d-note">Les bouts A et B se glissent sur la carte : placez-les sur les deux culées.</small>' : '') + '</div>';
    return h;
  }
  // v0.7.5 : si une fenêtre BridgeSketch 3D est déjà ouverte, on propose d'y envoyer le bloc, ou d'en ouvrir une nouvelle
  function footHtml(){
    var dis = S.sending || imgBusy() ? ' disabled' : '', t = targets(), h = '<div class="x3d-foot">' + (imgBusy() ? '<small class="x3d-note">' + (S.cleaning ? 'Image en préparation' : S.allImg ? 'Images en cours de téléchargement' : 'Image en cours de téléchargement') + ' : l’envoi sera possible dans un instant.</small>' : '');
    if (S.bs3d && window.opener && !window.opener.closed) h += '<button type="button" class="x3d-pri x3d-big" data-act="send"' + dis + '>Envoyer vers BridgeSketch 3D</button>';
    else if (t.length) {
      h += '<div class="x3d-h">BridgeSketch 3D est déjà ouvert</div>';
      t.forEach(function(x, i){
        h += '<button type="button" class="x3d-pri x3d-big" data-act="sendto" data-i="' + i + '"' + dis + '>Envoyer à la fenêtre ouverte<small class="x3d-tgt">' + esc(x.label) + '</small></button>';
      });
      h += '<button type="button" data-act="sendnew"' + dis + '>Ouvrir une nouvelle fenêtre BridgeSketch 3D</button>';
    } else h += '<button type="button" class="x3d-pri x3d-big" data-act="sendnew"' + dis + '>Envoyer vers BridgeSketch 3D</button>';
    return h + '<div class="x3d-row"><button type="button" data-act="download"' + (imgBusy() ? ' disabled' : '') + '>Télécharger le fichier</button><button type="button" data-act="again">Nouveau bloc</button></div></div>';
  }
  function status(kind, html){ S.status = html ? { kind: kind, html: html } : null; render(); }
  function drawThumb(){
    var cv = $('#x3d-thumb'), d = S.data;
    if (!cv || !d) return;
    var hs = d.hs, ctx = cv.getContext('2d');
    cv.width = hs.w; cv.height = hs.h;
    var im = ctx.createImageData(hs.w, hs.h);
    for (var i = 0; i < hs.w * hs.h; i++) { im.data[i * 4] = hs.gray[i]; im.data[i * 4 + 1] = hs.gray[i]; im.data[i * 4 + 2] = hs.gray[i]; im.data[i * 4 + 3] = 255; }
    ctx.putImageData(im, 0, 0);
    cv.style.aspectRatio = hs.w + ' / ' + hs.h;
  }

  // ---------- Rectangle du bloc ----------
  // Rectangle dont a et p (lat/lng) sont deux coins opposés, dans le repère tourné de `rot` degrés ; côtés bornés à 1,5 km
  function rectFrom(a, p, rot){
    var F = C.frame(a.lat, a.lng, rot), q = C.toLocal(F, p.lat, p.lng), lim = C.MAX_SIDE;
    var dx = Math.max(-lim, Math.min(lim, q[0])), dy = Math.max(-lim, Math.min(lim, q[1])), c = C.toLatLon(F, dx / 2, dy / 2);
    return { lat: c[0], lon: c[1], w: Math.abs(dx), h: Math.abs(dy), rot: rot || 0 };
  }
  function squareAround(lat, lon, side){ return { lat: lat, lon: lon, w: side, h: side, rot: S.rot0 }; }
  function corners(r){ return C.blockCorners(C.blockFromCentre(r.lat, r.lon, r.w, r.h, r.rot)); }
  function rectBounds(r){ return L.latLngBounds(corners(r)); }
  // Poignée de rotation : au-dessus du milieu du côté haut du bloc
  function rotPoint(r){ return C.toLatLon(C.frame(r.lat, r.lon, r.rot), 0, r.h / 2 + Math.max(18, 0.1 * Math.max(r.w, r.h))); }
  function setRot(deg){
    deg = ((((deg || 0) + 180) % 360) + 360) % 360 - 180;
    S.rot0 = deg;
    if (S.rect) showRect({ lat: S.rect.lat, lon: S.rect.lon, w: S.rect.w, h: S.rect.h, rot: deg }, true);
  }
  function readout(){
    var el = $('#x3d-read'); if (el) el.textContent = sizeText();
    if (S.rectL) S.rectL.setTooltipContent(fmt(S.blk.wM) + ' × ' + fmt(S.blk.hM) + ' m');
  }
  function showRect(r, editable){
    setBlock(r);
    var b = corners(r);
    if (!S.rectL) {
      S.rectL = L.polygon(b, { pane: 'x3dPane', renderer: S.svg, color: '#fff', weight: 2.5, dashArray: '8 5', fillColor: '#fff', fillOpacity: 0.06, interactive: false }).addTo(S.map);
      S.rectL.bindTooltip('', { permanent: true, direction: 'center', className: 'b3d-tip', offset: [0, 0] });
    } else S.rectL.setLatLngs(b);
    handles(editable ? r : null);
    readout();
    var bt = $('[data-act=extract]'); if (bt) bt.disabled = false;
  }
  function handles(r){
    S.handles.forEach(function(m){ S.map.removeLayer(m); });
    S.handles = [];
    if (!r) return;
    var icon = function(c){ return L.divIcon({ className: 'b3d-hw', html: '<span class="' + c + '"></span>', iconSize: [18, 18], iconAnchor: [9, 9] }); };
    var cs = corners(r);
    cs.forEach(function(c, i){
      var m = L.marker(c, { draggable: true, icon: icon('b3d-hc'), keyboard: false, title: 'Glisser pour redimensionner', zIndexOffset: 800 }).addTo(S.map);
      m.on('drag', function(){
        // le coin opposé reste fixe ; le rectangle garde son inclinaison
        var o = cs[(i + 2) % 4], nr = rectFrom({ lat: o[0], lng: o[1] }, m.getLatLng(), r.rot);
        setBlock(nr); S.rectL.setLatLngs(corners(nr)); readout();
        for (var j = 0; j < 4; j++) if (j !== i && j !== (i + 2) % 4) S.handles[j].setLatLng(nearestCorner(nr, S.handles[j].getLatLng()));
        S.handles[4].setLatLng([nr.lat, nr.lon]); S.handles[5].setLatLng(rotPoint(nr));
      });
      m.on('dragend', function(){ showRect(S.rect, true); render(); });
      S.handles.push(m);
    });
    var mv = L.marker([r.lat, r.lon], { draggable: true, icon: icon('b3d-hm'), keyboard: false, title: 'Glisser pour déplacer le bloc', zIndexOffset: 800 }).addTo(S.map);
    mv.on('drag', function(){
      var c = mv.getLatLng(), nr = { lat: c.lat, lon: c.lng, w: S.rect.w, h: S.rect.h, rot: S.rect.rot };
      setBlock(nr); S.rectL.setLatLngs(corners(nr));
      corners(nr).forEach(function(cc, j){ S.handles[j].setLatLng(cc); });
      S.handles[5].setLatLng(rotPoint(nr));
    });
    mv.on('dragend', function(){ showRect(S.rect, true); });
    S.handles.push(mv);
    // v0.7.5 : poignée de rotation. L'angle se lit du centre vers la poignée ; il s'aimante sur 0, 90, 180 et 270° à 3° près.
    var rt = L.marker(rotPoint(r), { draggable: true, icon: icon('b3d-hr'), keyboard: false, title: 'Glisser pour tourner le bloc', zIndexOffset: 850 }).addTo(S.map);
    rt.on('drag', function(){
      var F0 = C.frame(S.rect.lat, S.rect.lon, 0), p = rt.getLatLng(), q = C.toLocal(F0, p.lat, p.lng), deg = Math.atan2(q[0], q[1]) * 180 / Math.PI, snap = Math.round(deg / 90) * 90;
      if (Math.abs(deg - snap) < 3) deg = snap; else deg = Math.round(deg);
      if (deg === 180) deg = -180;
      var nr = { lat: S.rect.lat, lon: S.rect.lon, w: S.rect.w, h: S.rect.h, rot: deg };
      S.rot0 = deg; setBlock(nr); S.rectL.setLatLngs(corners(nr)); readout();
      corners(nr).forEach(function(cc, j){ S.handles[j].setLatLng(cc); });
    });
    rt.on('dragend', function(){ showRect(S.rect, true); render(); });
    S.handles.push(rt);
  }
  function nearestCorner(r, ll0){
    var best = null, bd = Infinity;
    corners(r).forEach(function(c){ var d = Math.pow(c[0] - ll0.lat, 2) + Math.pow((c[1] - ll0.lng) * Math.cos(c[0] * Math.PI / 180), 2); if (d < bd) { bd = d; best = c; } });
    return best;
  }
  function startDrawRect(){
    var map = S.map, c = map.getContainer(), a = null;
    S.drawing = true; render();
    map.dragging.disable();
    var pos = function(e){ return map.mouseEventToLatLng(e); };
    var down = function(e){
      if ((e.button != null && e.button > 0) || e.target.closest('.leaflet-control,.x3d-bar')) return;
      a = pos(e); e.preventDefault(); e.stopPropagation();
      try { c.setPointerCapture(e.pointerId); } catch (x) { /* capture indisponible */ }
    };
    var move = function(e){ if (a) showRect(rectFrom(a, pos(e), S.rot0), false); };
    var up = function(e){
      if (!a) return;
      var r = rectFrom(a, pos(e), S.rot0); a = null;
      if (r.w < 20 || r.h < 20) {     // simple clic : annulé
        if (S.rectL) { S.map.removeLayer(S.rectL); S.rectL = null; }
        S.rect = null; S.blk = null; endDrawRect(true); return;
      }
      showRect(r, true); endDrawRect(false);
    };
    S.drawFns = { down: down, move: move, up: up };
    c.addEventListener('pointerdown', down, true); c.addEventListener('pointermove', move, true); c.addEventListener('pointerup', up, true);
  }
  function endDrawRect(cancel){
    if (!S.drawing) return;
    var c = S.map.getContainer(), f = S.drawFns;
    c.removeEventListener('pointerdown', f.down, true); c.removeEventListener('pointermove', f.move, true); c.removeEventListener('pointerup', f.up, true);
    S.drawing = false; S.map.dragging.enable();
    if (cancel && !S.rectL) S.rect = null;
    render();
  }

  // ---------- Extraction ----------
  // Masque des routes : une image PNG transparente du WMS CanVec de RNCan (couche road_segment_50k), environ 1 m par pixel
  function roadMask(bb, nw, nh, ms){
    if (!window.createImageBitmap) return Promise.reject(new Error('createImageBitmap absent'));
    var url = CANVEC + '?service=WMS&version=1.3.0&request=GetMap&layers=road_segment_50k&styles=&crs=EPSG:3857&bbox=' + bb.map(function(v){ return v.toFixed(1); }).join(',') +
      '&width=' + nw + '&height=' + nh + '&format=image/png&transparent=true';
    return fetchT(url, null, ms, 'blob').then(function(b){ return createImageBitmap(b); }).then(function(bm){
      var cv = document.createElement('canvas'); cv.width = bm.width; cv.height = bm.height;
      var g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
      return { px: g.getImageData(0, 0, bm.width, bm.height).data, w: bm.width, h: bm.height };
    });
  }
  function step(id, state, note){
    var dt = S.t0 && state !== 'run' ? ' · ' + Math.round((performance.now() - S.t0) / 100) / 10 + ' s' : '';
    for (var i = 0; i < S.steps.length; i++) if (S.steps[i].id === id) { S.steps[i].state = state; if (note != null) S.steps[i].note = note + dt; }
    if (S.mode === 'busy') render();
  }
  function errText(e){ return e && e.name === 'AbortError' ? 'délai dépassé' : (e && e.message) || 'réseau'; }
  // v0.7.5 : image du bloc incliné. L'image reçue (nord en haut) couvre l'emprise du bloc tourné ; on la redresse dans le repère
  // du bloc, à la même finesse. Renvoie { px, w, h, dataUrl }.
  function turnImage(im, blk, halfE, halfN){
    var ps = im.w / (2 * halfE), cv = document.createElement('canvas'), g;
    cv.width = Math.max(64, Math.round(blk.wM * ps)); cv.height = Math.max(64, Math.round(blk.hM * ps));
    g = cv.getContext('2d');
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.translate(cv.width / 2, cv.height / 2);
    g.rotate(-blk.rot * Math.PI / 180);
    var cvs = document.createElement('canvas'); cvs.width = im.w; cvs.height = im.h;
    cvs.getContext('2d').putImageData(new ImageData(im.px, im.w, im.h), 0, 0);
    g.drawImage(cvs, -im.w / 2, -im.h / 2);
    return { px: g.getImageData(0, 0, cv.width, cv.height).data, w: cv.width, h: cv.height, dataUrl: cv.toDataURL('image/jpeg', 0.9) };
  }
  // Image de l'emprise bb (Mercator) en nw × nh pixels. Au-delà de 1 400 px de côté, l'export d'Esri devient lent (25 s pour
  // 2 400 px d'un seul tenant) : l'image est demandée en dalles d'au plus 1 400 px, en parallèle, puis assemblée.
  function imageTiles(bb, nw, nh, ms){
    var nx = Math.ceil(nw / 1400), ny = Math.ceil(nh / 1400);
    if (nx * ny === 1) return GEO.imgBox(bb, nw, nh, ms);
    var cv = document.createElement('canvas'), g, jobs = [], i, j;
    cv.width = nw; cv.height = nh; g = cv.getContext('2d');
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) (function(i, j){
      var px0 = Math.round(i * nw / nx), px1 = Math.round((i + 1) * nw / nx), py0 = Math.round(j * nh / ny), py1 = Math.round((j + 1) * nh / ny);
      var x0 = bb[0] + (bb[2] - bb[0]) * px0 / nw, x1 = bb[0] + (bb[2] - bb[0]) * px1 / nw, y1 = bb[3] - (bb[3] - bb[1]) * py0 / nh, y0 = bb[3] - (bb[3] - bb[1]) * py1 / nh;
      jobs.push(GEO.imgBox([x0, y0, x1, y1], px1 - px0, py1 - py0, ms).then(function(t){
        var c = document.createElement('canvas'); c.width = t.w; c.height = t.h;
        c.getContext('2d').putImageData(new ImageData(t.px, t.w, t.h), 0, 0);
        g.drawImage(c, px0, py0, px1 - px0, py1 - py0);
      }));
    })(i, j);
    return Promise.all(jobs).then(function(){
      return { px: g.getImageData(0, 0, nw, nh).data, w: nw, h: nh, dataUrl: cv.toDataURL('image/jpeg', 0.9) };
    });
  }
  // ---------- v0.7.6 : orthophotos ouvertes du Québec ----------
  // Capacités (GetCapabilities du MERN, ≈ 170 Ko) lues une fois et gardées en mémoire ; GéoMont a une emprise fixe. En cas d'échec
  // du MERN, il reste GéoMont (rien n'est mis en cache : le prochain bloc réessaie).
  function orthoCands(){
    if (S.orthoCands) return Promise.resolve(S.orthoCands);
    S.capsFailed = false;
    return fetchT(C.ORTHO_MERN.caps, null, 15000, 'text').then(function(t){
      var l = C.parseWmsLayers(t);
      if (!l.length) throw new Error('capacités vides');
      return (S.orthoCands = C.orthoCandidates(l));
    }).catch(function(e){ if (window.console) console.warn('Capacités du MERN indisponibles :', errText(e)); S.capsFailed = true; return C.orthoCandidates([]); });
  }
  function bitmapOf(url, ms){
    return fetchT(url, null, ms, 'blob').then(function(b){ return createImageBitmap(b); });
  }
  // Redresse une image « nord en haut » (couvrant l'emprise du bloc incliné, demi-largeur halfE m) dans le repère du bloc ; sans rotation,
  // l'image est déjà celle du bloc. Même géométrie que turnImage (qui, lui, relit les pixels pour la détection).
  function blockCanvas(src, sw, sh, blk, halfE){
    if (!blk.rot) return src;
    var ps = sw / (2 * halfE), cv = document.createElement('canvas'), g;
    cv.width = Math.max(64, Math.round(blk.wM * ps)); cv.height = Math.max(64, Math.round(blk.hM * ps));
    g = cv.getContext('2d');
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.translate(cv.width / 2, cv.height / 2); g.rotate(-blk.rot * Math.PI / 180);
    g.drawImage(src, -sw / 2, -sh / 2, sw, sh);
    return cv;
  }
  function canvasBlob(cv, type, q){
    return new Promise(function(res, rej){ cv.toBlob(function(b){ b ? res(b) : rej(new Error('encodage ' + type + ' impossible')); }, type, q); });
  }
  function blobDataUrl(b){
    return new Promise(function(res, rej){ var r = new FileReader(); r.onload = function(){ res(r.result); }; r.onerror = function(){ rej(new Error('lecture du fichier')); }; r.readAsDataURL(b); });
  }
  // Aperçu en pastille de l'image de détection (Esri)
  function imgThumb(im){
    try {
      var c0 = document.createElement('canvas'); c0.width = im.w; c0.height = im.h;
      c0.getContext('2d').putImageData(new ImageData(im.px, im.w, im.h), 0, 0);
      var k = 160 / Math.max(im.w, im.h), c1 = document.createElement('canvas'); c1.width = Math.max(8, Math.round(im.w * k)); c1.height = Math.max(8, Math.round(im.h * k));
      c1.getContext('2d').drawImage(c0, 0, 0, c1.width, c1.height);
      return c1.toDataURL('image/jpeg', 0.8);
    } catch (e) { return null; }
  }
  // Une orthophoto candidate couvre-t-elle vraiment le bloc ? Image de 320 px sur l'emprise : un serveur renvoie du transparent hors
  // couverture (le rectangle des capacités ne dit pas où il y a de l'image). Renvoie { c, prev (JPEG data URL, repère du bloc), cover } ou null.
  function probeOrtho(c, blk, bi, bbImg){
    var Wa = 2 * bi.halfE, Ha = 2 * bi.halfN, ps = 320 / Math.max(Wa, Ha), pw = Math.max(16, Math.round(Wa * ps)), ph = Math.max(16, Math.round(Ha * ps));
    return bitmapOf(C.orthoUrl(c, bbImg, pw, ph), 25000).then(function(bm){
      var cv = document.createElement('canvas'); cv.width = pw; cv.height = ph; cv.getContext('2d').drawImage(bm, 0, 0);
      var out = blockCanvas(cv, pw, ph, blk, bi.halfE), cover = C.rgbaCoverage(out.getContext('2d').getImageData(0, 0, out.width, out.height).data);
      if (cover < C.ORTHO.MIN_COVER) return null;
      return { c: c, cover: cover, prev: out.toDataURL('image/jpeg', 0.8) };
    });
  }
  // Jusqu'à 3 orthophotos ouvertes, les plus récentes qui couvrent le bloc : on sonde les candidates par groupes de 3 (au plus 8 requêtes)
  function findOrtho(blk, bi, bbImg){
    var ll = C.llBox(C.blockCorners(blk));
    return orthoCands().then(function(cands){
      var ranked = C.rankOrtho(cands, ll).slice(0, C.ORTHO.MAX_PROBES), found = [], fails = S.capsFailed ? 1 : 0, ok = 0, i = 0;
      function next(){
        if (found.length >= C.ORTHO.MAX_SHOWN || i >= ranked.length) return Promise.resolve();
        var grp = ranked.slice(i, i + 3); i += 3;
        return Promise.all(grp.map(function(c){
          return probeOrtho(c, blk, bi, bbImg).then(function(r){ ok++; return r; }, function(e){ fails++; if (window.console) console.warn('Orthophoto ' + c.layer + ' :', errText(e)); return null; });
        })).then(function(rs){ rs.forEach(function(r){ if (r && found.length < C.ORTHO.MAX_SHOWN) found.push(r); }); return next(); });
      }
      return next().then(function(){ return { list: found, fails: ok ? 0 : fails, tried: Math.min(i, ranked.length) }; });
    });
  }
  // v0.7.7 : avec « Joindre toutes les images », l'envoi attend aussi les autres orthophotos (en cours ou en file) ; S.cleaning = image en cours de refonte sous l'ancien pont
  function imgBusy(){
    var o = S.ortho;
    if (S.cleaning) return true;
    if (o && S.allImg && o.list.some(function(it){ return it.state === 'busy' || it.state === 'idle'; })) return true;
    return !!(o && o.sel !== 'esri' && o.list[o.sel] && o.list[o.sel].state === 'busy');
  }
  // Image du paquet : l'orthophoto choisie (une fois téléchargée), sinon Esri
  function currentImage(){
    var o = S.ortho, d = S.data, it = o && o.sel !== 'esri' ? o.list[o.sel] : null;
    if (it && it.res) return { key: o.sel, label: C.imageLabel(it.c), dataUrl: it.res.dataUrl, attribution: C.orthoCredit(it.c), ortho: true, res: it.res };
    return d && d.jpeg ? { key: 'esri', label: C.ESRI_LABEL, dataUrl: d.jpeg, attribution: 'Esri World Imagery', ortho: false } : null;
  }
  // v0.7.7 : toutes les options prêtes (orthophotos téléchargées + Esri)
  function imageOptions(){
    var o = S.ortho, d = S.data, out = [];
    if (o) o.list.forEach(function(it, i){ if (it.res) out.push({ key: i, label: C.imageLabel(it.c), attribution: C.orthoCredit(it.c), dataUrl: it.res.dataUrl, q: C.ORTHO.JPEG_Q }); });
    if (d && d.jpeg) out.push({ key: 'esri', label: C.ESRI_LABEL, attribution: 'Esri World Imagery', dataUrl: d.jpeg, q: 0.9 });
    return out;
  }
  // ---------- v0.7.7 : image refaite sous l'ancien pont ----------
  // Même condition que le relief (axe placé + case cochée) ; le résultat est gardé tant que l'axe, la largeur et l'image ne changent pas.
  function cleanKey(){ return S.axis && S.strip ? JSON.stringify(corridors()) : ''; }
  function cleanedUrl(o){
    var e = S.clean && S.clean.key === cleanKey() && S.clean.map[o.key];
    return e && e.src === o.dataUrl ? e.out : o.dataUrl;
  }
  function cleanOne(url, q){
    return fetch(url).then(function(r){ return r.blob(); }).then(function(b){ return createImageBitmap(b); }).then(function(bm){
      var cv = document.createElement('canvas'), g;
      cv.width = bm.width; cv.height = bm.height; g = cv.getContext('2d'); g.drawImage(bm, 0, 0); if (bm.close) bm.close();
      var id = g.getImageData(0, 0, cv.width, cv.height);
      corridors().forEach(function(k){ C.fillImageCorridor(id.data, cv.width, cv.height, S.blk.wM, S.blk.hM, k.axis, k.width); });
      g.putImageData(id, 0, 0);
      return canvasBlob(cv, /^data:image\/png/.test(url) ? 'image/png' : 'image/jpeg', q).then(blobDataUrl).then(function(u){ cv.width = cv.height = 0; return u; });
    });
  }
  function cleanImages(){
    var key = cleanKey(); if (!key || !S.data) return Promise.resolve();
    if (!S.clean || S.clean.key !== key) S.clean = { key: key, map: {} };
    var cl = S.clean, im = currentImage(), raw = imageOptions().filter(function(o){ return S.allImg || (im && o.key === im.key); }), p = Promise.resolve();
    raw.forEach(function(o){
      if (cl.map[o.key] && cl.map[o.key].src === o.dataUrl) return;
      p = p.then(function(){
        return cleanOne(o.dataUrl, o.q).then(function(u){ cl.map[o.key] = { src: o.dataUrl, out: u }; }, function(e){
          if (window.console) console.warn('Image sous l’ancien pont : ' + errText(e)); cl.map[o.key] = { src: o.dataUrl, out: o.dataUrl };
        });
      });
    });
    return p;
  }
  // Prépare les images (refonte sous l'ancien pont) puis appelle fn ; le bouton d'envoi reste grisé pendant ce temps
  function prep(fn){
    if (!cleanKey()) { fn(); return; }
    S.cleaning = true; status('busy', 'Harmonisation de l’image sous l’ancien pont…');
    var go = function(){ S.cleaning = false; if (S.data) fn(); else render(); };
    cleanImages().then(go, go);
  }
  function imgNote(o, i){
    if (S.ortho !== o) return;
    var el = S.side && S.side.querySelector('[data-img-state="' + i + '"]');
    if (el) el.textContent = optState(o.list[i]);
  }
  function moText(n){ return QA.nf1.format(n / 1048576) + ' Mo'; }
  function optState(it){
    if (it.state === 'busy') return it.note;
    if (it.state === 'ok') return 'Prête · ' + it.res.fmt + ' · ' + fmt(it.res.w) + ' × ' + fmt(it.res.h) + ' px · ' + moText(it.res.bytes) + ' · ' + QA.nf1.format(it.res.seconds) + ' s';
    if (it.state === 'err') return 'Échec : ' + it.note + ' (choisir pour réessayer)';
    if (S.allImg) return 'En attente du téléchargement (une orthophoto à la fois)';
    var o = S.ortho, g = o && o.geo, p = g && C.orthoPlan(2 * g.bi.halfE, 2 * g.bi.halfN, it.c.resCm, C.ORTHO.MAX_PX, it.c.src.tile);
    return p ? 'Se télécharge au choix, jusqu’à ' + fmt(p.nw) + ' × ' + fmt(p.nh) + ' px' : '';
  }
  // Téléchargement de l'orthophoto i à la finesse native (≤ 8 192 px), en dalles de ≤ 2 000 px (3 en parallèle), assemblée sur un canevas,
  // redressée dans le repère du bloc, puis encodée : PNG sans perte si l'image est assez petite et le fichier ≤ 25 Mo, sinon JPEG 0,98.
  function loadOrtho(i){
    var o = S.ortho, it = o && o.list[i];
    if (!it || it.state === 'busy' || it.state === 'ok') return;
    var c = it.c, blk = o.geo.blk, bi = o.geo.bi, bb = o.geo.bbImg, Wa = 2 * bi.halfE, Ha = 2 * bi.halfN, plan = C.orthoPlan(Wa, Ha, c.resCm, C.ORTHO.MAX_PX, c.src.tile);
    var t0 = performance.now(), cv, g, jobs = [], done = 0, total = plan.nx * plan.ny, x, y;
    it.state = 'busy'; it.note = 'Téléchargement : 0 / ' + plural(total, 'dalle', 'dalles'); it.res = null;
    if (S.mode === 'edit') render();
    try { cv = document.createElement('canvas'); cv.width = plan.nw; cv.height = plan.nh; g = cv.getContext('2d'); if (!g) throw new Error('canevas trop grand'); }
    catch (e) { loadFail(o, i, e); return; }
    for (y = 0; y < plan.ny; y++) for (x = 0; x < plan.nx; x++) (function(x, y){
      var px0 = Math.round(x * plan.nw / plan.nx), px1 = Math.round((x + 1) * plan.nw / plan.nx), py0 = Math.round(y * plan.nh / plan.ny), py1 = Math.round((y + 1) * plan.nh / plan.ny);
      var tb = [bb[0] + (bb[2] - bb[0]) * px0 / plan.nw, bb[3] - (bb[3] - bb[1]) * py1 / plan.nh, bb[0] + (bb[2] - bb[0]) * px1 / plan.nw, bb[3] - (bb[3] - bb[1]) * py0 / plan.nh];
      jobs.push(function(){
        var url = C.orthoUrl(c, tb, px1 - px0, py1 - py0);
        return bitmapOf(url, 90000).catch(function(){ return wait(1500).then(function(){ return bitmapOf(url, 90000); }); }).then(function(bm){
          g.drawImage(bm, px0, py0, px1 - px0, py1 - py0); if (bm.close) bm.close();
          it.note = 'Téléchargement : ' + (++done) + ' / ' + plural(total, 'dalle', 'dalles'); imgNote(o, i);
        });
      });
    })(x, y);
    var q = jobs.slice(), worker = function(){ var j = q.shift(); return j ? j().then(worker) : Promise.resolve(); };
    Promise.all([worker(), worker(), worker()]).then(function(){
      if (S.ortho !== o) return;
      var out = blockCanvas(cv, plan.nw, plan.nh, blk, bi.halfE);
      if (out !== cv) { cv.width = cv.height = 0; }
      var png = C.tryPng(out.width, out.height) ? canvasBlob(out, 'image/png') : Promise.resolve(null);
      return png.then(function(b){
        if (b && C.keepPng(b.size)) return { blob: b, fmt: 'PNG sans perte', pngBytes: b.size };
        return canvasBlob(out, 'image/jpeg', C.ORTHO.JPEG_Q).then(function(j){ return { blob: j, fmt: 'JPEG 0,98', pngBytes: b ? b.size : null }; });
      }).then(function(r){
        return blobDataUrl(r.blob).then(function(url){
          if (S.ortho !== o) return;
          it.res = { dataUrl: url, fmt: r.fmt, bytes: r.blob.size, pngBytes: r.pngBytes, w: out.width, h: out.height, tiles: total, seconds: (performance.now() - t0) / 1000 };
          it.state = 'ok'; out.width = out.height = 0;
          if (S.mode === 'edit') render();
          nextAll(o);
        });
      });
    }).catch(function(e){ loadFail(o, i, e); });
  }
  function loadFail(o, i, e){
    if (S.ortho !== o) return;
    var it = o.list[i]; it.state = 'err'; it.note = errText(e); it.res = null;
    if (window.console) console.warn('Orthophoto ' + it.c.layer + ' :', e);
    if (o.sel === i && S.data && S.data.jpeg) { o.sel = 'esri'; S.status = { kind: 'busy', html: 'Orthophoto ' + it.c.year + ' indisponible (' + esc(it.note) + ') : l’image Esri est gardée.' }; }
    if (S.mode === 'edit') render();
    nextAll(o);
  }
  // v0.7.7 : « Joindre toutes les images » : les orthophotos se téléchargent l'une après l'autre (on ne martèle pas le serveur).
  // Une orthophoto en échec n'est pas réessayée toute seule : elle est laissée de côté.
  function nextAll(o){
    if (!S.allImg || S.ortho !== o || o.list.some(function(it){ return it.state === 'busy'; })) return;
    for (var i = 0; i < o.list.length; i++) if (o.list[i].state === 'idle') { loadOrtho(i); return; }
    if (S.mode === 'edit') render();
  }
  function chooseImage(v){
    var o = S.ortho; if (!o) return;
    o.sel = v === 'esri' ? 'esri' : parseInt(v, 10);
    S.status = null;
    if (o.sel !== 'esri') { if (o.list[o.sel].state === 'err') o.list[o.sel].state = 'idle'; loadOrtho(o.sel); }
    render();
  }
  function setAllImg(on){
    S.allImg = !!on; var o = S.ortho;
    if (on && o) { o.list.forEach(function(it){ if (it.state === 'err') it.state = 'idle'; }); nextAll(o); }
    render();
  }
  function imageHtml(){
    var o = S.ortho, d = S.data, h = '<div class="x3d-sec"><div class="x3d-h">Image du site (texture du terrain)</div>';
    if (!o || (!o.list.length && !d.jpeg)) return h + '<p class="x3d-note">Aucune image disponible : le terrain partira sans texture.</p></div>';
    h += '<div class="x3d-imgs" role="radiogroup" aria-label="Image envoyée à BridgeSketch 3D">';
    o.list.forEach(function(it, i){
      h += '<label class="x3d-opt' + (o.sel === i ? ' on' : '') + '"><input type="radio" name="x3d-img" value="' + i + '" data-act="img"' + (o.sel === i ? ' checked' : '') + '>' +
        (it.prev ? '<img src="' + it.prev + '" alt="Aperçu de l’orthophoto ' + it.c.year + '" data-act="zoom" data-k="' + i + '" title="Agrandir">' : '<i class="x3d-ph"></i>') +
        '<span><b>' + esc(C.orthoLabel(it.c)) + (i === 0 ? ' <em>la plus récente</em>' : '') + '</b><small>' + esc(C.orthoSub(it.c)) + '</small><small class="x3d-optst ' + it.state + '" data-img-state="' + i + '">' + esc(optState(it)) + '</small>' +
        '<button type="button" class="x3d-zoom" data-act="zoom" data-k="' + i + '">Agrandir</button></span></label>';
    });
    if (d.jpeg) h += '<label class="x3d-opt' + (o.sel === 'esri' ? ' on' : '') + '"><input type="radio" name="x3d-img" value="esri" data-act="img"' + (o.sel === 'esri' ? ' checked' : '') + '>' +
      (d.thumb ? '<img src="' + d.thumb + '" alt="Aperçu de l’image satellite Esri" data-act="zoom" data-k="esri" title="Agrandir">' : '<i class="x3d-ph"></i>') +
      '<span><b>' + C.ESRI_LABEL + '</b><small>Esri World Imagery · repli, 4 px/m au plus, JPEG</small><button type="button" class="x3d-zoom" data-act="zoom" data-k="esri">Agrandir</button></span></label>';
    h += '</div>';
    if (!o.list.length) h += '<p class="x3d-note">' + esc(o.msg || 'Aucune orthophoto ouverte ne couvre ce bloc : image Esri.') + '</p>';
    else h += '<p class="x3d-note">Orthophotos ouvertes du Québec (CC BY 4.0), prises sans perte au serveur ; PNG sans perte dans le paquet tant que l’image reste sous 25 Mo, sinon JPEG 0,98. L’envoi attend la fin du téléchargement.</p>';
    h += '<label class="x3d-chk"><input type="checkbox" data-act="allimg"' + (S.allImg ? ' checked' : '') + '><span>Joindre toutes les images <small>(bascule dans BridgeSketch 3D) : les autres options partent aussi, jusqu’à ≈ 25 Mo chacune ; l’envoi attend que toutes les orthophotos soient téléchargées.</small></span></label>';
    return h + '</div>';
  }
  // ---------- v0.7.7 : aperçu en grand ----------
  // Visionneuse : l'image la meilleure disponible (téléchargée en entier si elle l'est, sinon aperçu de ≈ 1 600 px demandé au même WMS,
  // redressé dans le repère du bloc) ; flèches ou touches ← → pour passer d'une option à l'autre, Échap ou clic à côté pour fermer.
  function lbItems(){
    var o = S.ortho, d = S.data, out = [];
    if (o) o.list.forEach(function(it, i){ out.push({ key: i, label: C.imageLabel(it.c), sub: C.orthoCredit(it.c) }); });
    if (d && d.jpeg) out.push({ key: 'esri', label: C.ESRI_LABEL, sub: 'Esri World Imagery · repli, 4 px/m au plus, JPEG' });
    return out;
  }
  function bigOf(key){
    var o = S.ortho, d = S.data, it, g, sz;
    if (key === 'esri') return Promise.resolve({ url: d.jpeg, note: 'Image envoyée telle quelle (JPEG, jusqu’à 4 096 px).' });
    it = o.list[key]; g = o.geo;
    if (it.res) return Promise.resolve({ url: it.res.dataUrl, note: 'Image complète : ' + fmt(it.res.w) + ' × ' + fmt(it.res.h) + ' px · ' + it.res.fmt + ' · ' + moText(it.res.bytes) });
    if (it.bigP) return it.bigP;
    sz = C.previewSize(2 * g.bi.halfE, 2 * g.bi.halfN, it.c.resCm, 1600);
    it.bigP = bitmapOf(C.orthoUrl(it.c, g.bbImg, sz.w, sz.h), 60000).then(function(bm){
      var cv = document.createElement('canvas'); cv.width = sz.w; cv.height = sz.h; cv.getContext('2d').drawImage(bm, 0, 0);
      var out = blockCanvas(cv, sz.w, sz.h, g.blk, g.bi.halfE), url = out.toDataURL('image/jpeg', 0.92), w = out.width, h = out.height;
      return { url: url, note: 'Aperçu de ' + fmt(w) + ' × ' + fmt(h) + ' px ; l’image complète se télécharge au choix.' };
    });
    it.bigP.catch(function(){ it.bigP = null; });
    return it.bigP;
  }
  function closeLb(){
    var lb = S.lb; if (!lb) return;
    document.removeEventListener('keydown', lb.onKey, true); lb.el.remove(); S.lb = null;
    if (lb.back && lb.back.focus) { try { lb.back.focus(); } catch (e) { /* élément disparu */ } }
  }
  function openLb(key){
    var items = lbItems(), i = 0, k;
    for (k = 0; k < items.length; k++) if (String(items[k].key) === String(key)) i = k;
    if (!items.length) return;
    closeLb();
    var el = document.createElement('div'), lb = S.lb = { el: el, i: i, items: items, tok: 0, back: document.activeElement };
    el.className = 'x3d-lb'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Aperçu en grand de l’image du site');
    el.innerHTML = '<div class="x3d-lb-card"><div class="x3d-lb-head"><div><b data-lb="t"></b><small data-lb="s"></small></div><span class="x3d-lb-n" data-lb="n"></span>' +
      '<button type="button" data-lb="close" aria-label="Fermer">×</button></div>' +
      '<div class="x3d-lb-stage"><button type="button" class="x3d-lb-nav" data-lb="prev" aria-label="Image précédente">‹</button><img data-lb="i" alt="">' +
      '<div class="x3d-lb-wait" data-lb="w">Chargement de l’aperçu…</div><button type="button" class="x3d-lb-nav" data-lb="next" aria-label="Image suivante">›</button></div>' +
      '<div class="x3d-lb-foot"><small data-lb="note"></small><button type="button" class="x3d-pri" data-lb="choose"></button></div></div>';
    lb.q = function(n){ return el.querySelector('[data-lb=' + n + ']'); };
    lb.onKey = function(e){
      if (e.key === 'Escape') closeLb();
      else if (e.key === 'ArrowLeft') lbGo(-1);
      else if (e.key === 'ArrowRight') lbGo(1);
      else if (e.key === 'Tab') {
        var f = el.querySelectorAll('button:not(:disabled)'), a = document.activeElement;
        if (!f.length) return;
        if (!el.contains(a)) { e.preventDefault(); f[0].focus(); }
        else if (e.shiftKey && a === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && a === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
        return;
      }
      else return;
      e.preventDefault(); e.stopPropagation();
    };
    el.addEventListener('click', function(e){
      if (e.target === el) { closeLb(); return; }
      var b = e.target.closest('[data-lb]'), a = b && b.getAttribute('data-lb');
      if (a === 'close') closeLb(); else if (a === 'prev') lbGo(-1); else if (a === 'next') lbGo(1);
      else if (a === 'choose') { var k2 = lb.items[lb.i].key; closeLb(); chooseImage(String(k2)); }
    });
    document.addEventListener('keydown', lb.onKey, true);
    document.body.appendChild(el);
    lbShow(); lb.q('choose').focus();
  }
  function lbGo(d){ var lb = S.lb; if (!lb) return; lb.i = C.stepIndex(lb.items.length, lb.i, d); lbShow(); }
  function lbShow(){
    var lb = S.lb, q = lb.q, it = lb.items[lb.i], tok = ++lb.tok, o = S.ortho, on = o && String(o.sel) === String(it.key), img = q('i'), wait = q('w');
    q('t').textContent = it.label; q('s').textContent = it.sub; q('n').textContent = (lb.i + 1) + ' / ' + lb.items.length;
    q('note').textContent = ''; q('choose').textContent = on ? 'Image choisie ✓' : 'Choisir cette image'; q('choose').disabled = !!on;
    q('prev').disabled = q('next').disabled = lb.items.length < 2;
    img.removeAttribute('src'); img.alt = 'Image du site : ' + it.label; wait.textContent = 'Chargement de l’aperçu…'; wait.hidden = false;
    bigOf(it.key).then(function(r){
      if (S.lb !== lb || lb.tok !== tok) return;
      img.src = r.url; wait.hidden = true; q('note').textContent = r.note;
    }, function(e){
      if (S.lb !== lb || lb.tok !== tok) return;
      wait.textContent = 'Aperçu indisponible (' + errText(e) + ').'; wait.hidden = false;
    });
  }
  function extract(){
    var run = ++S.run, blk = S.blk, F_ = blk.F, grid = S.grid, k = F_.k, warns = [];
    // emprises Mercator : celle du bloc (image, masque des routes) et la même élargie de 4 m (LiDAR) ; un bloc incliné demande
    // le rectangle nord-sud qui le contient
    var bi = C.blockMercBox(blk, 0), bbImg = bi.box, bbDem = C.blockMercBox(blk, 4).box, stepM = grid.cell * k;
    // v0.7.5 : image jusqu'à 4 096 px de côté et 4 px par mètre (2 048 px et 2 px/m en v0.7.4 : texture grossière dans BridgeSketch 3D)
    var Wa = 2 * bi.halfE, Ha = 2 * bi.halfN, sc = Math.min(4096 / Math.max(Wa, Ha), 4), nw = Math.max(64, Math.round(Wa * sc)), nh = Math.max(64, Math.round(Ha * sc));
    S.steps = [
      { id: 'dtm', label: 'Sol : MNT LiDAR 1 m (RNCan)', state: 'run' },
      { id: 'dsm', label: 'Surface : MNS LiDAR (arbres, tabliers)', state: 'wait' },
      { id: 'img', label: 'Image satellite Esri (détection des zones, repli)', state: 'run' },
      { id: 'ortho', label: 'Orthophotos ouvertes du Québec (MERN, GéoMont)', state: 'run' },
      { id: 'road', label: 'Direction de la route, pour l’axe du pont (CanVec)', state: 'run' },
      { id: 'bld', label: 'Bâtiments 3D (OpenFreeMap)', state: 'run' },
      { id: 'calc', label: 'Détection des zones', state: 'wait' }
    ];
    S.mode = 'busy'; S.status = null; clearZoneLayers(); handles(null); S.dots.clearLayers(); render();
    var t0 = S.t0 = performance.now();
    var tDem = GEO.wcsBox('dtm', bbDem, stepM, 90000).then(function(t){
      if (t.ok < 0.2) throw new Error('Pas de couverture LiDAR (MNEHR) à cet endroit.');
      step('dtm', 'ok', t.w + ' × ' + t.h + ' pixels'); return t;
    });
    var tMns = tDem.then(function(){ step('dsm', 'run'); return wait(1000); }).then(function(){ return GEO.wcsBox('dsm', bbDem, stepM, 90000); }).then(function(t){
      step('dsm', 'ok', t.w + ' × ' + t.h + ' pixels'); return t;
    }, function(e){ step('dsm', 'warn', 'indisponible (' + errText(e) + ')'); warns.push('MNS indisponible : forêts détectées par la couleur seule, moins sûrement.'); return null; });
    var tImg = imageTiles(bbImg, nw, nh, 45000).then(function(im){
      if (blk.rot) { var t = turnImage(im, blk, bi.halfE, bi.halfN); im = { px: t.px, w: t.w, h: t.h, dataUrl: t.dataUrl }; }
      step('img', 'ok', im.w + ' × ' + im.h + ' pixels'); return im;
    }, function(e){ step('img', 'warn', 'indisponible (' + errText(e) + ')'); warns.push('Image satellite Esri indisponible : pas d’herbe détectée, ni d’image de repli.'); return null; });
    var tOrtho = findOrtho(blk, bi, bbImg).then(function(o){
      step('ortho', o.list.length ? 'ok' : o.fails ? 'warn' : 'ok', o.list.length ? plural(o.list.length, 'orthophoto trouvée', 'orthophotos trouvées') + ' (' + o.list.map(function(x){ return x.c.year + ', ' + x.c.resCm + ' cm'; }).join(' ; ') + ')' :
        o.fails ? 'serveur indisponible : image Esri' : 'aucune ne couvre ce bloc : image Esri');
      return o;
    }, function(e){ step('ortho', 'warn', 'indisponible (' + errText(e) + ') : image Esri'); return { list: [], fails: 1 }; });
    var tRoad = roadMask(bbImg, Math.min(1500, Math.round(Wa)), Math.min(1500, Math.round(Ha)), 15000).then(function(m){ step('road', 'ok'); m.halfE = bi.halfE; m.halfN = bi.halfN; return m; },
      function(e){ step('road', 'warn', 'indisponible (' + errText(e) + ')'); warns.push('Routes CanVec indisponibles : l’axe du pont est proposé est-ouest, à ajuster.'); return null; });
    var tBld = buildings(blk, 20000).then(function(b){ step('bld', 'ok', b.length ? plural(b.length, 'bâtiment', 'bâtiments') : 'aucun dans ce bloc'); return b; },
      function(e){ step('bld', 'warn', 'indisponibles (' + errText(e) + ')'); warns.push('Bâtiments 3D d’OpenFreeMap indisponibles : le bloc part sans bâtiments.'); return []; });
    Promise.all([tDem, tMns, tImg, tRoad, tOrtho, tBld]).then(function(r){
      if (run !== S.run) return;
      step('calc', 'run'); return wait(30).then(function(){ return finish(run, r[0], r[1], r[2], r[3], r[4], warns, t0, { blk: blk, bi: bi, bbImg: bbImg }, r[5]); });
    }).catch(function(e){
      if (run !== S.run) return;
      if (window.console) console.error(e);
      S.mode = 'select'; handles(S.rect);
      status('err', 'Échec de l’extraction : ' + esc(errText(e)) + '. Réessayez ou choisissez un bloc plus petit.');
    });
  }
  // v0.7.8 : bâtiments 3D d'OpenFreeMap : TileJSON (adresse des tuiles du jour), puis les tuiles du zoom 14 qui couvrent le bloc
  function buildings(blk, ms){
    return fetchT(C.OFM_TILEJSON, null, ms, 'json').then(function(tj){
      var url = tj && tj.tiles && tj.tiles[0];
      if (!url) throw new Error('TileJSON sans tuiles');
      var tiles = C.tilesFor(blk, C.OFM_ZOOM);
      if (tiles.length > 16) throw new Error('bloc trop grand');
      return Promise.all(tiles.map(function(t){
        return fetchT(url.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y), null, ms, 'arrayBuffer').then(function(buf){ return C.buildingsFromTile(new Uint8Array(buf), t, blk); });
      })).then(C.mergeBuildings);
    });
  }
  function drawBuildings(){
    if (S.bldL) { S.map.removeLayer(S.bldL); S.bldL = null; }
    var b = S.data && S.data.buildings;
    if (!S.bld || !b || !b.length) return;
    S.bldL = L.polygon(b.map(function(x){ return [x.polygon.map(ll)].concat((x.holes || []).map(function(h){ return h.map(ll); })); }),
      { pane: 'x3dBld', renderer: S.bldR, color: '#ffffff', weight: 1, opacity: 0.95, fillColor: '#ffffff', fillOpacity: 0.7, interactive: false }).addTo(S.map);
  }
  // Lignes des routes CanVec dans le repère du bloc (le masque est nord en haut, centré sur le bloc) : pour l'axe du pont seulement
  function axisRoads(mask, F_){
    if (!mask) return [];
    return C.roadsFromMask(mask, { x0: -mask.halfE, y0: -mask.halfN, x1: mask.halfE, y1: mask.halfN }).map(function(r){
      return r.line.map(function(p){ return C.rotIn(F_, p[0], p[1]); });
    });
  }
  function finish(run, dem, dsm, im, mask, ortho, warns, t0, geo, bld){
    if (run !== S.run) return;
    var F_ = S.blk.F, grid = S.grid, hw = grid.cols * grid.cell / 2, hh = grid.rows * grid.cell / 2;
    var mnt = C.resample(dem, F_, grid), mns = dsm ? C.resample(dsm, F_, grid) : null, fin = C.finiteFraction(mnt);
    if (fin < 0.2) throw new Error('le MNT ne couvre pas ce bloc');
    // v0.7.5 : aucune route détectée (l'utilisateur les trace) ; les lignes CanVec ne servent qu'à orienter l'axe
    var det = C.detect({ grid: grid, img: im ? { px: im.px, w: im.w, h: im.h } : null, mnt: mnt, mns: mns, roads: null });
    var hint = axisRoads(mask, F_);
    var zones = det.zones.map(function(z){
      var q = { id: S.nextId++, type: z.type, source: z.source };
      q.polygon = z.polygon; if (z.level != null) q.level = z.level;
      return q;
    });
    var zmin = Infinity, zmax = -Infinity;
    for (var i = 0; i < mnt.length; i++) { var v = mnt[i]; if (v < zmin) zmin = v; if (v > zmax) zmax = v; }
    var jpeg = im && im.dataUrl ? im.dataUrl : im && im.buf ? 'data:image/jpeg;base64,' + C.bytesToB64(new Uint8Array(im.buf)) : null;
    var attribution = ['MNEHR 1 m © RNCan (OGL-Canada)'];
    if (jpeg) attribution.push('Esri World Imagery');
    // v0.7.6 : l'image de l'export est au choix ; l'aperçu d'Esri vient de l'image de détection
    S.ortho = { list: (ortho && ortho.list || []).map(function(x){ return { c: x.c, prev: x.prev, state: 'idle', note: '', res: null }; }), sel: 'esri', geo: geo, msg: ortho && ortho.fails && !(ortho.list || []).length ? 'Serveur d’orthophotos indisponible : image Esri.' : '' };
    if (S.ortho.list.length || !jpeg) S.ortho.sel = S.ortho.list.length ? 0 : 'esri';
    S.data = { F: F_, grid: grid, mnt: mnt, mns: mns, jpeg: jpeg, thumb: im ? imgThumb(im) : null, fin: fin, zmin: zmin, zmax: zmax, hs: C.hillshade(mnt, grid.cols, grid.rows, grid.cell, 340),
      attribution: attribution, warns: warns, det: det.stats, seconds: (performance.now() - t0) / 1000, buildings: bld || [] };
    S.zones = zones; S.sel = []; S.tool = null; S.undo = [];
    // axe proposé : la route la plus proche de la structure donne la direction ; le tablier visible dans le MNS donne les deux bouts
    S.axis = null; S.axisSrc = null;
    if (S.o && S.o.lat != null) {
      var p = C.toLocal(F_, S.o.lat, S.o.lon);
      if (Math.abs(p[0]) <= hw && Math.abs(p[1]) <= hh) {
        var len = Math.max(15, Math.min(400, S.o.long || 60)), roads = hint;
        var sg = C.suggestAxis(p, roads, len, 80), deck = sg.from === 'route' ? C.deckExtent(sg.at, sg.dir, grid, mnt, mns, Math.max(60, len)) : null;
        // le tablier lu dans le MNS n'est retenu que s'il est cohérent avec la longueur connue de l'ouvrage (entre la moitié et le double)
        var dl = deck ? Math.hypot(deck[1][0] - deck[0][0], deck[1][1] - deck[0][1]) : 0;
        if (deck && dl >= len * 0.5 && dl <= len * 2) { S.axis = deck; S.axisSrc = 'proposé d’après la route et le tablier (LiDAR)'; }
        else { S.axis = sg.axis; S.axisSrc = sg.from === 'route' ? 'proposé d’après la route' : 'est-ouest par défaut : à ajuster'; }
        S.axis = [clampLoc(S.axis[0]), clampLoc(S.axis[1])];
      } else warns.push('La structure choisie est hors du bloc : placez l’axe du pont vous-même.');
    }
    S.mode = 'edit'; S.status = null;
    S.rectL.closeTooltip();
    drawBuildings(); drawZones(); drawAxis(); drawStructure();
    S.map.fitBounds(rectBounds(S.rect), { padding: [30, 30], animate: false });
    render(); ping();
    if (S.ortho.list.length) loadOrtho(0);                       // la plus récente part tout de suite, pendant la correction des zones
  }

  // ---------- Zones sur la carte ----------
  function zoneStyle(z){
    var T = TYPES[z.type], sel = isSel(z.id);
    if (z.type === 'road') return { pane: 'x3dPane', renderer: S.svg, color: sel ? '#fff' : T.color, weight: sel ? 6 : 4, opacity: 0.95, lineCap: 'round', dashArray: sel ? '1 9' : null, className: 'x3d-z' + (sel ? ' sel' : '') };
    return { pane: 'x3dPane', renderer: S.svg, color: sel ? '#fff' : T.color, weight: sel ? 3.5 : 2, fillColor: T.color, fillOpacity: sel ? T.fill + 0.2 : T.fill, dashArray: sel ? null : T.dash, className: 'x3d-z' + (sel ? ' sel' : '') };
  }
  function clearZoneLayers(){
    Object.keys(S.zl).forEach(function(k){ S.map.removeLayer(S.zl[k]); });
    S.zl = {};
    clearVtx();
    if (S.axisL) { S.axisL.forEach(function(x){ S.map.removeLayer(x); }); S.axisL = null; }
    if (S.structL) { S.map.removeLayer(S.structL); S.structL = null; }
    if (S.bldL) { S.map.removeLayer(S.bldL); S.bldL = null; }
  }
  function zoneLatLngs(z){ return pts(z).map(ll); }
  function drawZones(){
    Object.keys(S.zl).forEach(function(k){ S.map.removeLayer(S.zl[k]); });
    S.zl = {};
    // les surfaces d'abord (les plus grandes dessous), les routes au-dessus : tout reste cliquable
    var order = S.zones.slice().sort(function(a, b){ return (a.line ? 1 : 0) - (b.line ? 1 : 0) || (a.polygon && b.polygon ? C.polygonArea(b.polygon) - C.polygonArea(a.polygon) : 0); });
    order.forEach(function(z){
      var l = z.polygon ? L.polygon(zoneLatLngs(z), zoneStyle(z)) : L.polyline(zoneLatLngs(z), zoneStyle(z));
      l.bindTooltip(function(){ return TYPES[z.type].name + (z.level != null ? ' · cote ' + QA.nf2.format(z.level) + ' m' : '') + (z.line ? ' · ' + z.width + ' m' : ''); }, { sticky: true, className: 'b3d-tip' });
      l.on('mousedown', function(e){ zoneDown(z, e); });
      l.on('click', function(e){ if (!S.tool) L.DomEvent.stopPropagation(e); });   // v0.7.7 : pendant un tracé ou la pose de l'axe, le clic sur une zone va à la carte
      l.addTo(S.map); S.zl[z.id] = l;
    });
    showVtx();
  }
  function refreshZone(z){ var l = S.zl[z.id]; if (l) { l.setLatLngs(zoneLatLngs(z)); l.setStyle(zoneStyle(z)); } }
  function select(ids){
    var old = S.sel; S.sel = ids.filter(function(id){ return zoneById(id); });
    old.concat(S.sel).forEach(function(id){ var z = zoneById(id); if (z) refreshZone(z); });
    S.sel.forEach(function(id){ if (S.zl[id] && zoneById(id).line) S.zl[id].bringToFront(); });
    showVtx();
    if (S.mode === 'edit') render();
  }
  function clearVtx(){ S.vh.forEach(function(m){ S.map.removeLayer(m); }); S.vh = []; }
  // Poignées de sommets : pour une seule zone choisie
  function showVtx(){
    clearVtx();
    if (S.sel.length !== 1 || S.tool) return;
    var z = zoneById(S.sel[0]); if (!z) return;
    var p = pts(z), closed = !!z.polygon, n = p.length;
    var vIcon = L.divIcon({ className: 'b3d-hw', html: '<span class="b3d-hv"></span>', iconSize: [16, 16], iconAnchor: [8, 8] });
    var mIcon = L.divIcon({ className: 'b3d-hw', html: '<span class="b3d-hmid"></span>', iconSize: [12, 12], iconAnchor: [6, 6] });
    p.forEach(function(q, i){
      var m = L.marker(ll(q), { draggable: true, icon: vIcon, keyboard: false, title: 'Glisser pour déplacer ; double-clic pour retirer', zIndexOffset: 700 }).addTo(S.map);
      m.on('dragstart', pushUndo);
      m.on('drag', function(){ p[i] = clampLoc(loc(m.getLatLng())); refreshZone(z); });
      m.on('dragend', function(){ z.source = 'user'; showVtx(); render(); });
      m.on('dblclick', function(e){
        L.DomEvent.stop(e);
        if (p.length <= (closed ? 3 : 2)) return;
        pushUndo(); p.splice(i, 1); z.source = 'user'; refreshZone(z); showVtx(); render();
      });
      S.vh.push(m);
    });
    if (n > 60) return;                                         // grande zone détectée : les points d'ajout encombreraient la carte
    for (var i = 0; i < (closed ? n : n - 1); i++) {
      (function(i){
        var a = p[i], b = p[(i + 1) % n], m = L.marker(ll([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]), { icon: mIcon, keyboard: false, title: 'Cliquer pour ajouter un sommet', zIndexOffset: 600 }).addTo(S.map);
        m.on('click', function(e){ L.DomEvent.stop(e); pushUndo(); p.splice(i + 1, 0, clampLoc(loc(m.getLatLng()))); z.source = 'user'; refreshZone(z); showVtx(); render(); });
        S.vh.push(m);
      })(i);
    }
  }
  // --- Annulation : instantanés des zones et de l'axe (40 au plus)
  function pushUndo(){
    S.undo.push(JSON.stringify({ zones: S.zones, axis: S.axis, axisSrc: S.axisSrc, sel: S.sel }));
    if (S.undo.length > 40) S.undo.shift();
  }
  function undo(){
    var s = S.undo.pop(); if (!s) return;
    s = JSON.parse(s);
    S.zones = s.zones; S.axis = s.axis; S.axisSrc = s.axisSrc; S.sel = s.sel;
    drawZones(); drawAxis(); render();
  }
  function deleteZones(ids){
    if (!ids.length) return;
    pushUndo();
    S.zones = S.zones.filter(function(z){ return ids.indexOf(z.id) < 0; });
    S.sel = S.sel.filter(function(id){ return ids.indexOf(id) < 0; });
    drawZones(); render();
    S.status = { kind: 'ok', html: plural(ids.length, 'zone supprimée', 'zones supprimées') + '. <button type="button" class="x3d-link" data-act="undo">Annuler</button>' };
    render();
  }
  // --- Clic et déplacement à la souris : un appui sur une zone la choisit (Maj / Ctrl : ajoute ou retire) ; si la souris bouge,
  //     toute la sélection suit, bornée au bloc.
  function zoneDown(z, e){
    if (S.tool || S.mode !== 'edit') return;
    var ev = e.originalEvent;
    if (ev.button > 0) return;
    if (ev.shiftKey || S.box) return;                          // Maj ou mode cadre : le cadre de sélection prend la main
    L.DomEvent.stop(e);
    var add = ev.ctrlKey || ev.metaKey, was = isSel(z.id);
    if (!was) select(add ? S.sel.concat([z.id]) : [z.id]);
    var start = loc(e.latlng), zs = selZones(), base = zs.map(function(q){ return pts(q).map(function(p){ return [p[0], p[1]]; }); }), moved = false, h = half();
    var lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    base.forEach(function(b){ b.forEach(function(p){ lo[0] = Math.min(lo[0], p[0]); lo[1] = Math.min(lo[1], p[1]); hi[0] = Math.max(hi[0], p[0]); hi[1] = Math.max(hi[1], p[1]); }); });
    var sx = ev.clientX, sy = ev.clientY;
    S.map.dragging.disable(); clearVtx();
    var move = function(m){
      if (!moved && Math.hypot(m.clientX - sx, m.clientY - sy) < 4) return;
      if (!moved) { moved = true; pushUndo(); S.map.getContainer().classList.add('x3d-moving'); }
      var q = loc(S.map.mouseEventToLatLng(m)), dx = q[0] - start[0], dy = q[1] - start[1];
      dx = Math.max(-h[0] - lo[0], Math.min(h[0] - hi[0], dx)); dy = Math.max(-h[1] - lo[1], Math.min(h[1] - hi[1], dy));
      zs.forEach(function(zq, i){ var p = pts(zq); for (var j = 0; j < p.length; j++) { p[j][0] = base[i][j][0] + dx; p[j][1] = base[i][j][1] + dy; } refreshZone(zq); });
    };
    var up = function(){
      document.removeEventListener('mousemove', move, true); document.removeEventListener('mouseup', up, true);
      S.map.dragging.enable(); S.map.getContainer().classList.remove('x3d-moving');
      if (moved) { zs.forEach(function(zq){ zq.source = 'user'; }); S.justDragged = true; setTimeout(function(){ S.justDragged = false; }, 50); showVtx(); render(); }
      else if (was && add) select(S.sel.filter(function(id){ return id !== z.id; }));
      else if (was && S.sel.length > 1) select([z.id]);
      else showVtx();
    };
    document.addEventListener('mousemove', move, true); document.addEventListener('mouseup', up, true);
  }
  // --- Cadre de sélection : Maj + glisser, ou glisser quand « Cadre de sélection » est actif
  function wireMarquee(){
    var c = S.map.getContainer(), a = null, box = null;
    c.addEventListener('mousedown', function(e){
      if (S.mode !== 'edit' || S.tool || e.button > 0 || !(e.shiftKey || S.box)) return;
      if (e.target.closest('.leaflet-marker-icon,.leaflet-control,.x3d-bar')) return;
      var r = c.getBoundingClientRect();
      a = { x: e.clientX - r.left, y: e.clientY - r.top, add: e.shiftKey && S.sel.length > 0 || e.ctrlKey };
      e.preventDefault(); e.stopPropagation();
      S.map.dragging.disable();
      box = document.createElement('div'); box.className = 'x3d-marquee'; c.appendChild(box);
      var move = function(m){
        var x = m.clientX - r.left, y = m.clientY - r.top;
        box.style.left = Math.min(a.x, x) + 'px'; box.style.top = Math.min(a.y, y) + 'px'; box.style.width = Math.abs(x - a.x) + 'px'; box.style.height = Math.abs(y - a.y) + 'px';
      };
      var up = function(m){
        document.removeEventListener('mousemove', move, true); document.removeEventListener('mouseup', up, true);
        S.map.dragging.enable(); box.remove();
        var x = m.clientX - r.left, y = m.clientY - r.top;
        S.justDragged = true; setTimeout(function(){ S.justDragged = false; }, 50);
        if (Math.abs(x - a.x) < 5 && Math.abs(y - a.y) < 5) { a = null; return; }
        // v0.7.5 : comparaison en pixels d'écran (le repère d'un bloc incliné n'est pas parallèle au cadre)
        var rc = { x0: Math.min(a.x, x), y0: Math.min(a.y, y), x1: Math.max(a.x, x), y1: Math.max(a.y, y) };
        var scr = function(p){ var q = S.map.latLngToContainerPoint(ll(p)); return [q.x, q.y]; };
        // une zone est prise si le cadre touche son tracé (un sommet dedans, ou une arête qui le traverse)
        var hit = S.zones.filter(function(z){
          if (z.line) return C.clipLine(z.line.map(scr), rc).length > 0;
          return C.clipLine(z.polygon.concat([z.polygon[0]]).map(scr), rc).length > 0;
        }).map(function(z){ return z.id; });
        select(a.add ? S.sel.concat(hit.filter(function(id){ return !isSel(id); })) : hit);
        a = null;
      };
      document.addEventListener('mousemove', move, true); document.addEventListener('mouseup', up, true);
    }, true);
  }

  // ---------- Axe du pont et structure ----------
  function drawStructure(){
    if (S.structL) { S.map.removeLayer(S.structL); S.structL = null; }
    if (!S.o || S.o.lat == null) return;
    S.structL = L.circleMarker([S.o.lat, S.o.lon], { pane: 'x3dPane', renderer: S.svg, radius: 6, color: '#102d41', weight: 3, fillColor: '#fff', fillOpacity: 0.9, interactive: false }).addTo(S.map);
  }
  function drawAxis(){
    if (S.axisL) { S.axisL.forEach(function(x){ S.map.removeLayer(x); }); S.axisL = null; }
    if (!S.axis) return;
    var p = S.axis, line = L.polyline(p.map(ll), { pane: 'x3dPane', renderer: S.svg, color: '#D55E00', weight: 4, dashArray: '10 6', interactive: false }).addTo(S.map), out = [line];
    ['A', 'B'].forEach(function(t, i){
      var m = L.marker(ll(p[i]), { draggable: true, keyboard: false, zIndexOffset: 900, title: (i ? 'Fin' : 'Début') + ' de l’axe : glisser pour ajuster',
        icon: L.divIcon({ className: 'b3d-hw', html: '<span class="b3d-ax-pt">' + t + '</span>', iconSize: [24, 24], iconAnchor: [12, 12] }) }).addTo(S.map);
      m.on('dragstart', pushUndo);
      m.on('drag', function(){ p[i] = clampLoc(loc(m.getLatLng())); line.setLatLngs(p.map(ll)); var el = $('#x3d-ax'); if (el) el.textContent = axisText(); });
      m.on('dragend', function(){ S.axisSrc = 'ajusté à la main'; render(); });
      out.push(m);
    });
    S.axisL = out;
  }

  // ---------- Outils de tracé (nouvelle zone, axe) ----------
  function startTool(kind, type){
    cancelTool(true);
    select([]);
    S.tool = { kind: kind, type: type, pts: [], prev: null };
    S.map.doubleClickZoom.disable();
    S.map.on('click', onToolClick); S.map.on('dblclick', onToolDbl);
    if (kind === 'axis') { S.axisBackup = [S.axis, S.axisSrc]; if (S.axisL) { S.axisL.forEach(function(x){ S.map.removeLayer(x); }); S.axisL = null; } }
    render();
  }
  function toolPreview(){
    var t = S.tool; if (!t) return;
    if (t.prev) t.prev.forEach(function(x){ S.map.removeLayer(x); });
    var col = t.kind === 'axis' ? '#D55E00' : TYPES[t.type].color, ls = t.pts.map(ll);
    t.prev = [L.polyline(t.type && TYPES[t.type].poly && ls.length > 2 ? ls.concat([ls[0]]) : ls, { pane: 'x3dPane', renderer: S.svg, color: col, weight: 3, dashArray: '5 5', interactive: false }).addTo(S.map)];
    ls.forEach(function(p){ t.prev.push(L.circleMarker(p, { pane: 'x3dPane', renderer: S.svg, radius: 4, color: '#fff', weight: 1.5, fillColor: col, fillOpacity: 1, interactive: false }).addTo(S.map)); });
  }
  function onToolClick(e){
    var t = S.tool; if (!t) return;
    t.pts.push(clampLoc(loc(e.latlng)));
    if (t.kind === 'axis' && t.pts.length === 2) { var bk = S.axisBackup; S.axis = bk[0]; S.axisSrc = bk[1]; pushUndo(); S.axis = t.pts.slice(); S.axisSrc = 'placé à la main'; endTool(); drawAxis(); render(); return; }
    toolPreview(); render();
  }
  function onToolDbl(){
    var t = S.tool; if (!t || t.kind !== 'draw') return;
    if (t.pts.length > 1) t.pts.pop();                  // le 2e clic du double-clic a déjà ajouté un sommet de trop
    finishTool();
  }
  function finishTool(){
    var t = S.tool; if (!t || t.kind !== 'draw') return;
    var T = TYPES[t.type];
    if (t.pts.length < (T.poly ? 3 : 2)) return;
    pushUndo();
    var z = { id: S.nextId++, type: t.type, source: 'user' };
    if (T.poly) z.polygon = t.pts.slice(); else { z.line = t.pts.slice(); z.width = 7; }
    S.zones.push(z);
    endTool(); drawZones(); select([z.id]);
  }
  function endTool(){
    var t = S.tool;
    if (t && t.prev) t.prev.forEach(function(x){ S.map.removeLayer(x); });
    S.tool = null; S.axisBackup = null;
    S.map.off('click', onToolClick); S.map.off('dblclick', onToolDbl);
    S.map.doubleClickZoom.enable();
  }
  function cancelTool(silent){
    if (!S.tool) return;
    var bk = S.axisBackup;
    endTool();
    if (bk) { S.axis = bk[0]; S.axisSrc = bk[1]; drawAxis(); }
    if (!silent) render();
  }

  // ---------- Paquet et envoi ----------
  function packet(){
    var d = S.data;
    var im = currentImage(), attr = ['MNEHR 1 m © RNCan (OGL-Canada)'];
    var set = C.imageSet(imageOptions().map(function(o){ return { key: o.key, label: o.label, attribution: o.attribution, dataUrl: cleanedUrl(o) }; }), im ? im.key : null, S.allImg);
    if (im) attr.push(im.attribution);
    set.images.forEach(function(m){ if (attr.indexOf(m.attribution) < 0) attr.push(m.attribution); });
    if (im && im.ortho && d.jpeg) attr.push('Zones d’herbe détectées d’après Esri World Imagery');
    var bld = S.bld && d.buildings.length ? d.buildings : null;
    if (bld) attr.push(C.OFM_ATTR);
    // v0.7.4 : le pont existant est retiré du relief envoyé (terrain continu sous l'ouvrage), sauf si la case est décochée
    var g = { mnt: d.mnt, mns: d.mns };
    if (S.axis && S.strip) corridors().forEach(function(k){ g = C.removeBridge(d.grid, g.mnt, g.mns, k.axis, k.width); });
    return C.buildPacket({
      frame: { lat: d.F.lat, lon: d.F.lon }, rotation: d.F.rot || 0, grid: d.grid, mnt: g.mnt, mns: g.mns, image: set.image, images: set.images,
      zones: S.zones.map(function(z){ return { type: z.type, source: z.source, polygon: z.polygon, line: z.line, width: z.width, level: z.level }; }),
      bridge: S.axis ? { axis: S.axis, structure: S.o && !S.o.pt ? record() : null } : null,
      buildings: bld, attribution: attr
    });
  }
  // v0.8.0 : fiche de l'ouvrage (B.structureRecord) et pont jumeau, avec sa position par rapport au premier dans le repère du bloc
  function record(){
    var r = C.structureRecord(S.o, QA.det(S.o.num), structName(S.o)), t = S.twin && twinInfo();
    if (t) { r.twin = C.structureRecord(t.o, QA.det(t.o.num), structName(t.o)); r.twin.dx = t.dx; r.twin.dy = t.dy; }
    return r;
  }
  function twinInfo(){
    var o = S.o, t = o && !o.pt && S.data ? C.twinOf(o, QA.byNum) : null;
    if (!t) return null;
    var F = S.data.F, p = C.toLocal(F, o.lat, o.lon), q = C.toLocal(F, t.lat, t.lon), w = parseFloat(t.larg);
    return { o: t, dx: Math.round((q[0] - p[0]) * 10) / 10, dy: Math.round((q[1] - p[1]) * 10) / 10, width: isFinite(w) && w >= 2 ? Math.min(60, w) : deckWidth() };
  }
  function corridors(){ return C.corridors(S.axis, deckWidth(), S.twin ? twinInfo() : null); }
  function deckWidth(){ var w = S.o && parseFloat(S.o.larg); return isFinite(w) && w >= 2 ? Math.min(60, w) : 12; }
  function fileName(){ return 'bloc-' + (S.o && !S.o.pt ? String(S.o.num).replace(/[^\w-]/g, '') : S.o ? 'point' : 'carte') + '-' + new Date().toISOString().slice(0, 10) + '.bs3dterrain'; }
  function download(){
    if (imgBusy()) return;
    prep(downloadNow);
  }
  function downloadNow(){
    var p = packet(), errs = C.validatePacket(p);
    if (errs.length) { status('err', 'Paquet non conforme : ' + esc(errs.join(', '))); return; }
    var blob = new Blob([C.packetToJson(p)], { type: 'application/json' }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = fileName(); document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    status('ok', 'Fichier « ' + esc(fileName()) + ' » téléchargé (' + QA.nf1.format(blob.size / 1048576) + ' Mo). Dans BridgeSketch 3D : Fichier › Import terrain › Ouvrir un fichier.');
  }
  // Accusé de réception de BridgeSketch 3D (0.6.9+) : « reçu et validé », « appliqué », « fermé » ou « erreur ».
  // Seuls les messages de la fenêtre destinataire et portant l'identifiant du transfert sont pris en compte.
  // v0.7.5 : `target` = fenêtre destinataire, ou null quand le bloc part par le canal vers un onglet déjà ouvert (l'accusé revient
  // alors par le canal : S.ackCore).
  function listenAck(target, id, sent){
    if (S.ack) S.ack.stop();
    var timer, stp = function(n){ return '<span class="b3d-ack">' + ['Envoyé', 'Reçu et validé', 'Appliqué'].map(function(t, i){ return '<span class="' + (i < n ? 'on' : '') + '">' + (i < n ? '✓ ' : '○ ') + t + '</span>'; }).join(' → ') + '</span>'; };
    var stop = function(){ clearTimeout(timer); window.removeEventListener('message', onAck); S.ack = null; S.ackCore = null; };
    var onAck = function(ev){
      var d = ev.data;
      if ((target && ev.source !== target) || !d || d.type !== 'bs3d-terrain-ack' || d.id !== id) return;
      if (d.state === 'received') { clearTimeout(timer); status('ok', stp(2) + '<br>BridgeSketch 3D a validé le paquet (' + plural(+d.zones || 0, 'zone', 'zones') + '). Placez le pont dans sa fenêtre.'); }
      else if (d.state === 'applied') { stop(); status('ok', stp(3) + '<br>Le site et le pont sont en place dans BridgeSketch 3D.'); }
      else if (d.state === 'closed') { stop(); status('busy', stp(2) + '<br>La fenêtre d’import de BridgeSketch 3D a été fermée sans appliquer le site. Renvoyez le bloc pour reprendre.'); }
      else if (d.state === 'error') { stop(); status('err', '✗ Refusé par BridgeSketch 3D : ' + esc(String(d.message || 'paquet invalide'))); }
    };
    if (target) window.addEventListener('message', onAck); else S.ackCore = function(d){ onAck({ data: d }); };
    timer = setTimeout(function(){ window.removeEventListener('message', onAck); S.ack = null; S.ackCore = null; status('busy', stp(1) + '<br>' + sent + ' Pas d’accusé de réception en 15 s : vérifiez la fenêtre BridgeSketch 3D (onglet en arrière-plan ?).'); }, 15000);
    S.ack = { stop: stop };
    return stp(1);
  }
  function post(target, origin){ prep(function(){ postNow(target, origin); }); }
  function postNow(target, origin){
    var p = packet(), errs = C.validatePacket(p);
    if (errs.length) { status('err', 'Paquet non conforme : ' + esc(errs.join(', '))); return false; }
    var m = C.packetForPost(p), id = 'qa-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    m.message.transferId = id;
    var mo = (p.mnt.length + (p.mns ? p.mns.length : 0)) * 4 / 1048576,
      sent = 'Terrain envoyé (' + QA.nf1.format(mo) + ' Mo de grilles' + (p.image ? ' + image de ' + QA.nf1.format(p.image.dataUrl.length * 0.75 / 1048576) + ' Mo' : '') + (p.images ? ' + ' + plural(p.images.length, 'autre image', 'autres images') + ' (' + QA.nf1.format(p.images.reduce(function(n, m){ return n + m.dataUrl.length * 0.75; }, 0) / 1048576) + ' Mo)' : '') + ', ' + plural(p.zones.length, 'zone', 'zones') + (p.buildings ? ', ' + plural(p.buildings.length, 'bâtiment', 'bâtiments') : '') + (p.bridge ? ', axe du pont' : ', sans axe') + ').';
    var head = listenAck(target, id, sent);
    target.postMessage(m.message, origin, m.transfer);
    status('ok', head + '<br>' + sent + ' En attente de BridgeSketch 3D…');
    return true;
  }
  // ---------- v0.7.5 : fenêtres BridgeSketch 3D déjà ouvertes ----------
  // Deux moyens de les connaître : (1) la fenêtre que cet onglet a ouverte lors d'un envoi précédent (S.win) ; (2) un canal
  // BroadcastChannel quand les deux applis sont servies par la même origine (acheruel.github.io) : chaque onglet BridgeSketch 3D
  // répond à « qui est ouvert ? » par son nom de projet. Le bloc part alors par ce canal, sans rien ouvrir.
  function sameOrigin(){ try { return new URL(bs3dUrl(), location.href).origin === location.origin; } catch (e) { return false; } }
  function linkChannel(){
    if (S.bc || !window.BroadcastChannel || !sameOrigin()) return;
    try { S.bc = new BroadcastChannel('bs3d-terrain-link'); } catch (e) { return; }
    S.bc.onmessage = function(ev){
      var d = ev.data; if (!d || typeof d !== 'object') return;
      if (d.type === 'bs3d-here' && d.ping === S.me && typeof d.tab === 'string') {
        var isNew = !S.tabs[d.tab] || S.tabs[d.tab].name !== d.name;
        S.tabs[d.tab] = { name: String(d.name || 'Pont').slice(0, 60), terrain: !!d.terrain, seen: Date.now() };
        if (isNew && S.mode === 'edit' && !S.tool) render();
      } else if (d.type === 'bs3d-terrain-ack' && d.to === S.me && S.ackCore) S.ackCore(d);
    };
    setInterval(function(){ if (S.mode === 'edit' && S.host && !S.host.hidden && !document.hidden) ping(); }, 4000);
  }
  function ping(){
    if (!S.bc) return;
    var now = Date.now(), gone = false;
    Object.keys(S.tabs).forEach(function(k){ if (now - S.tabs[k].seen > 9500) { delete S.tabs[k]; gone = true; } });
    if (gone && S.mode === 'edit' && !S.tool) render();
    try { S.bc.postMessage({ type: 'bs3d-ping', ping: S.me }); } catch (e) { /* canal fermé */ }
  }
  function targets(){
    var out = Object.keys(S.tabs).map(function(k){ return { kind: 'tab', tab: k, label: '« ' + S.tabs[k].name + ' »' + (S.tabs[k].terrain ? ' · un terrain y est déjà importé' : '') }; });
    if (!out.length && S.win && !S.win.closed) out.push({ kind: 'win', label: 'celle ouverte par cet onglet' });
    return out;
  }
  function sendTo(i){
    var t = targets()[i]; if (!t || S.sending || imgBusy()) return;
    if (t.kind === 'win') { send(true); return; }
    prep(function(){ sendToNow(t); });
  }
  function sendToNow(t){
    var p = packet(), errs = C.validatePacket(p);
    if (errs.length) { status('err', 'Paquet non conforme : ' + esc(errs.join(', '))); return; }
    var id = 'qa-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), m = {}, k;
    for (k in p) m[k] = p[k];
    m.transferId = id; m.to = t.tab; m.from = S.me;
    var sent = 'Terrain envoyé à la fenêtre ' + esc(t.label) + ' (' + plural(p.zones.length, 'zone', 'zones') + (p.bridge ? ', axe du pont' : ', sans axe') + ').';
    var head = listenAck(null, id, sent);
    try { S.bc.postMessage(m); } catch (e) { status('err', 'Envoi impossible vers la fenêtre ouverte (' + esc(e.message || 'canal') + '). Ouvrez une nouvelle fenêtre, ou téléchargez le fichier.'); return; }
    status('ok', head + '<br>' + sent + ' Passez à l’onglet BridgeSketch 3D : la fenêtre d’import s’y ouvre.');
  }
  // reuse = true : la fenêtre ouverte par cet onglet est réutilisée (même nom de fenêtre : elle revient au premier plan sans se recharger)
  function send(reuse){
    if (S.sending || imgBusy()) return;
    // chemin 1 : BridgeSketch 3D nous a ouverts (?bs3d=1) -> window.opener.postMessage(paquet, '*')
    if (S.bs3d && window.opener && !window.opener.closed) { post(window.opener, '*'); return; }
    // chemin 2 : QuickerAtlas seul -> ouverture de BridgeSketch 3D (#terrain-import), attente de { type: 'bs3d-ready' }, puis envoi.
    // window.open reste dans le geste de l'utilisateur : il vient avant tout calcul.
    var url = bs3dUrl(), origin = '*';
    try { origin = new URL(url, location.href).origin; } catch (e) { /* adresse invalide : '*' */ }
    if (!(reuse && S.win && !S.win.closed)) S.winName = 'bs3d-' + Date.now().toString(36);
    var w = window.open(url + '#terrain-import', S.winName);
    if (!w) { status('err', 'Le navigateur a bloqué l’ouverture de BridgeSketch 3D. Autorisez les fenêtres surgissantes pour ce site, ou téléchargez le fichier.'); return; }
    S.win = w;
    try { w.focus(); } catch (e) { /* fenêtre d'une autre origine : le navigateur décide */ }
    var done = false, timer;
    var stop = function(){ done = true; clearTimeout(timer); window.removeEventListener('message', onMsg); S.sending = null; };
    var onMsg = function(ev){
      if (done || ev.source !== w || !ev.data || ev.data.type !== 'bs3d-ready') return;
      if (!(ev.origin === origin || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(ev.origin))) return;
      stop();
      post(w, origin === '*' ? ev.origin : origin);
    };
    window.addEventListener('message', onMsg);
    timer = setTimeout(function(){
      if (done) return;
      stop();
      status('err', 'BridgeSketch 3D n’a pas répondu en 60 s. Téléchargez le fichier et ouvrez-le dans BridgeSketch 3D (Fichier › Import terrain › Ouvrir un fichier).');
    }, 60000);
    S.sending = { stop: stop };
    status('busy', 'Ouverture de BridgeSketch 3D… en attente de sa réponse (60 s au plus).');
  }

  // ---------- Événements ----------
  function goNum(){
    var v = ($('#x3d-num').value || '').trim().toUpperCase(), o = v && QA.byNum(v);
    if (!o || o.lat == null) { status('err', 'Structure « ' + esc(v) + ' » introuvable (ou sans position).'); return; }
    setStructure(o, true);
  }
  function onClick(e){
    var b = e.target.closest('[data-act]'); if (!b || b.tagName === 'INPUT' || b.tagName === 'SELECT' || b.disabled) return;
    var act = b.getAttribute('data-act'), t = b.getAttribute('data-t');
    if (act === 'zoom') { e.preventDefault(); openLb(b.getAttribute('data-k')); return; }
    if (act === 'go') goNum();
    else if (act === 'draw') { if (S.drawing) endDrawRect(true); else startDrawRect(); }
    else if (act === 'sq') {
      S.side0 = parseInt(b.getAttribute('data-s'), 10);
      var c = S.o && S.o.lat != null ? { lat: S.o.lat, lng: S.o.lon } : S.rect ? { lat: S.rect.lat, lng: S.rect.lon } : S.map.getCenter();
      showRect(squareAround(c.lat, c.lng, S.side0), true);
      S.map.fitBounds(rectBounds(S.rect), { padding: [60, 60] });
      render();
    }
    else if (act === 'rot0') { setRot(0); render(); }
    else if (act === 'extract') { if (S.rect) { endDrawRect(false); extract(); } }
    else if (act === 'cancel') { S.run++; S.mode = 'select'; render(); handles(S.rect); drawDots(); }
    else if (act === 'fam') { var ids = S.zones.filter(function(z){ return z.type === t; }).map(function(z){ return z.id; }); select(b.getAttribute('aria-pressed') === 'true' ? [] : ids); }
    else if (act === 'delfam') deleteZones(S.zones.filter(function(z){ return z.type === t; }).map(function(z){ return z.id; }));
    else if (act === 'delsel') deleteZones(S.sel.slice());
    else if (act === 'none') select([]);
    else if (act === 'all') select(S.zones.map(function(z){ return z.id; }));
    else if (act === 'box') { S.box = !S.box; render(); }
    else if (act === 'undo') { S.status = null; undo(); }
    else if (act === 'add') startTool('draw', t);
    else if (act === 'finish') finishTool();
    else if (act === 'canceltool') cancelTool();
    else if (act === 'axis') startTool('axis', null);
    else if (act === 'axisdel') { pushUndo(); S.axis = null; S.axisSrc = null; drawAxis(); render(); }
    else if (act === 'send' || act === 'sendnew') send(false);
    else if (act === 'sendto') sendTo(parseInt(b.getAttribute('data-i'), 10));
    else if (act === 'download') download();
    else if (act === 'again') newBlock();
  }
  function onChange(e){
    var t = e.target, act = t.getAttribute && t.getAttribute('data-act'), zs = selZones();
    if (act === 'strip') { S.strip = t.checked; return; }
    if (act === 'twin') { S.twin = t.checked; return; }
    if (act === 'bld') { S.bld = t.checked; drawBuildings(); return; }
    if (act === 'img') { chooseImage(t.value); return; }
    if (act === 'allimg') { setAllImg(t.checked); return; }
    if (act === 'rot') { var deg = parseFloat(String(t.value).replace(',', '.')); if (isFinite(deg) && S.mode === 'select') { setRot(deg); render(); } return; }
    if (!act || !zs.length) return;
    if (act === 'type' && t.value) { pushUndo(); zs.forEach(function(z){ if (z.polygon) { z.type = t.value; z.source = 'user'; if (z.type !== 'water' && z.type !== 'river') delete z.level; refreshZone(z); } }); render(); }
    else if (act === 'width') { var w = parseFloat(String(t.value).replace(',', '.')); if (!isFinite(w)) return; pushUndo(); zs.forEach(function(z){ if (z.line) { z.width = Math.max(3, Math.min(25, w)); z.source = 'user'; } }); render(); }
    else if (act === 'level') { var v = parseFloat(String(t.value).replace(',', '.')); pushUndo(); if (isFinite(v)) zs[0].level = v; else delete zs[0].level; zs[0].source = 'user'; render(); }
  }
  function onKey(e){
    if (!S.host || S.host.hidden) return;
    if (e.key === 'Escape') { if (S.drawing) endDrawRect(true); else if (S.tool) cancelTool(); else if (S.sel.length) select([]); else if (S.box) { S.box = false; render(); } return; }
    if (S.mode !== 'edit' || typing(e)) return;
    if (S.tool) { if (e.key === 'Enter') finishTool(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel.length) { e.preventDefault(); deleteZones(S.sel.slice()); }
    else if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); S.status = null; undo(); }
    else if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); select(S.zones.map(function(z){ return z.id; })); }
  }
  function newBlock(){
    closeLb(); S.clean = null; cancelTool(true); clearZoneLayers(); S.data = null; S.ortho = null; S.zones = []; S.axis = null; S.sel = []; S.undo = []; S.mode = 'select'; S.status = null; S.box = false;
    render(); if (S.rect) { showRect(S.rect, true); S.rectL.openTooltip(); } drawDots();
  }

  // ---------- Ouverture ----------
  // host : élément de la vue (#view-export3d) ; o : structure de l'atlas, null (aucune) ou undefined (garder l'état) ;
  // opt = { bs3d : ouvert par BridgeSketch 3D (?bs3d=1), center, zoom : vue de la carte principale }
  function show(host, o, opt){
    opt = opt || {};
    if (!S.map) build(host, opt);
    S.bs3d = !!opt.bs3d;
    S.map.invalidateSize();
    if (o && o.lat != null && (!S.o || S.o.num !== o.num || S.mode === 'select')) {
      if (S.mode !== 'select') newBlock();
      setStructure(o, true);
    } else {
      if (S.mode === 'select' && !S.rect && opt.center && !S.shown) S.map.setView(opt.center, Math.max(opt.zoom || 7, 7), { animate: false });
      render(); drawDots();
    }
    S.shown = true;
  }
  window.QA_MOD.bloc3d = { show: show,
    // essais (console, script de contrôle) : état, paquet et fichier courants, rectangle et extraction programmatiques
    _t: { state: function(){ return S; }, packet: function(){ return packet(); }, json: function(){ return C.packetToJson(packet()); },
      setRect: function(s, w, n, e){ var b = C.blockFromBounds(s, w, n, e); showRect({ lat: b.F.lat, lon: b.F.lon, w: b.wM, h: b.hM, rot: 0 }, true); render(); },
      setBlock: function(lat, lon, w, h, rot){ S.rot0 = rot || 0; showRect({ lat: lat, lon: lon, w: w, h: h, rot: rot || 0 }, true); render(); },
      extract: extract, ortho: function(){ return S.ortho; }, loadOrtho: loadOrtho, chooseImage: chooseImage, probe: function(c){ var g = S.ortho && S.ortho.geo; return probeOrtho(c, g.blk, g.bi, g.bbImg); }, send: send, sendTo: sendTo, targets: targets, ping: ping, download: download, select: select, del: deleteZones, undo: undo } };
})();
