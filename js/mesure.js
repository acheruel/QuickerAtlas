// QuickerAtlas — mesures de distance et de superficie sur la carte (v0.7.9), à la manière de Google Maps : clic droit
// sur la carte → « Mesurer une distance » ou « Mesurer une superficie ».
// - Tracé : chaque clic ajoute un point ; double-clic, Entrée, clic droit ou « Terminer » pour finir (surface : clic
//   sur le premier point aussi) ; Retour arrière retire le dernier point ; Échap termine (ou annule s'il manque des points).
// - Plusieurs mesures à la fois, chacune supprimable par le × de son étiquette ; sommets déplaçables, poignées au
//   milieu des segments à glisser pour ajouter un point, clic droit ou double-clic sur un sommet pour le retirer.
// - Calcul sur l'ellipsoïde WGS 84 dans un plan local (rayons de courbure méridien et normal à la latitude moyenne) :
//   écart ≈ 1e-6 sur quelques kilomètres, ≈ 1e-4 sur 100 km. Distances en m, superficies en m² (et ha, km²).
// Contrat : window.QA_MOD.mesure = { start(map, 'distance' | 'surface', latlng), finish(), clearAll(), count(),
// busy() } ; fonctions pures exportées pour les essais Node (tests/js/mesure.mjs).
(function(root){
  'use strict';
  var A = 6378137, E2 = 0.00669437999014, D2R = Math.PI / 180;

  // ---------- Calculs (purs) ----------
  // mètres par degré de latitude et de longitude à la latitude lat (rayons de courbure de l'ellipsoïde)
  function mPerDeg(lat){
    var s = Math.sin(lat * D2R), w = Math.sqrt(1 - E2 * s * s);
    var M = A * (1 - E2) / (w * w * w), N = A / w;
    return [M * D2R, N * Math.cos(lat * D2R) * D2R];
  }
  // distance entre deux points [lat, lon], en m
  function dist(a, b){
    var k = mPerDeg((a[0] + b[0]) / 2), dy = (b[0] - a[0]) * k[0], dx = (b[1] - a[1]) * k[1];
    return Math.sqrt(dx * dx + dy * dy);
  }
  function pathLength(pts, closed){
    var s = 0, i;
    for (i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
    if (closed && pts.length > 2) s += dist(pts[pts.length - 1], pts[0]);
    return s;
  }
  // superficie d'un polygone [[lat, lon]…] (non fermé), en m² : formule du lacet dans le plan local du centre
  function area(pts){
    if (pts.length < 3) return 0;
    var la = 0, lo = 0, i;
    pts.forEach(function(p){ la += p[0]; lo += p[1]; });
    la /= pts.length; lo /= pts.length;
    var k = mPerDeg(la), s = 0;
    for (i = 0; i < pts.length; i++) {
      var p = pts[i], q = pts[(i + 1) % pts.length];
      s += ((p[1] - lo) * k[1]) * ((q[0] - la) * k[0]) - ((q[1] - lo) * k[1]) * ((p[0] - la) * k[0]);
    }
    return Math.abs(s) / 2;
  }
  var nf0 = new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 0 }), nf1 = new Intl.NumberFormat('fr-CA', { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    nf2 = new Intl.NumberFormat('fr-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function fmtDist(m){
    if (m < 100) return nf1.format(m) + ' m';
    if (m < 1000) return nf0.format(m) + ' m';
    return nf0.format(m) + ' m (' + nf2.format(m / 1000) + ' km)';
  }
  function fmtArea(m2){
    var t = (m2 < 100 ? nf1 : nf0).format(m2) + ' m²';
    if (m2 >= 1e6) return t + ' (' + nf2.format(m2 / 1e6) + ' km²)';
    if (m2 >= 1e4) return t + ' (' + nf2.format(m2 / 1e4) + ' ha)';
    return t;
  }
  // coordonnées à coller ailleurs (Google Maps, SIG, tableur) : point décimal, 6 décimales (≈ 10 cm)
  function fmtCoord(lat, lon){ return lat.toFixed(6) + ', ' + lon.toFixed(6); }

  var calc = { mPerDeg: mPerDeg, dist: dist, pathLength: pathLength, area: area, fmtDist: fmtDist, fmtArea: fmtArea, fmtCoord: fmtCoord };
  if (typeof module !== 'undefined' && module.exports) module.exports = calc;
  var L = root.L;
  if (!L || !root.document) return;

  // ---------- Interface ----------
  var COL = '#102d41', COL_S = '#c2410c';          // distance : marine ; surface : orange brûlé (plus trait plein / remplissage)
  var map = null, all = [], cur = null, hint = null, keyOn = false, dzTimer = null;

  function css(){
    if (document.getElementById('qa-mesure-css')) return;
    var st = document.createElement('style'); st.id = 'qa-mesure-css';
    st.textContent =
      '.qa-mv{background:#fff;border:2.5px solid ' + COL + ';border-radius:50%;box-shadow:0 1px 3px #0005;box-sizing:border-box}' +
      '.qa-mv.s{border-color:' + COL_S + '}.qa-mv.edit{cursor:move}' +
      '.qa-mm{background:#ffffffcc;border:1.5px solid ' + COL + ';border-radius:50%;box-sizing:border-box;cursor:copy;opacity:.85}.qa-mm.s{border-color:' + COL_S + '}' +
      '.qa-mm:hover{opacity:1;background:#fff}' +
      '.qa-ml{width:0!important;height:0!important}' +
      '.qa-ml>div{position:absolute;left:10px;top:-13px;display:flex;align-items:center;gap:4px;white-space:nowrap;background:#fff;border:1px solid #c5d3dc;border-radius:13px;padding:2px 3px 2px 9px;' +
      'font:600 12.5px/1.3 "Segoe UI",Arial,sans-serif;color:' + COL + ';box-shadow:0 1px 4px #0003;cursor:grab;font-variant-numeric:tabular-nums}' +
      '.qa-ml small{font-weight:400;color:#566e7c}' +
      '.qa-ml button{border:0;background:#eef3f6;color:' + COL + ';width:20px;height:20px;border-radius:50%;padding:0;font:700 14px/20px Arial,sans-serif;cursor:pointer}' +
      '.qa-ml button:hover{background:#dbe6ec}' +
      '.qa-mhint{position:absolute;z-index:1000;top:10px;left:50%;transform:translateX(-50%);max-width:calc(100% - 24px);background:#fff;border:1px solid #c5d3dc;border-radius:10px;' +
      'box-shadow:0 2px 10px #0003;padding:7px 8px 7px 12px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;font:13px/1.35 "Segoe UI",Arial,sans-serif;color:' + COL + '}' +
      '.qa-mhint[hidden]{display:none}.qa-mhint b{font-variant-numeric:tabular-nums}.qa-mhint small{color:#566e7c}' +
      '.qa-mhint button{border:1px solid #c5d3dc;background:#fff;border-radius:6px;padding:3px 9px;font:600 12px/1.4 "Segoe UI",Arial,sans-serif;color:' + COL + ';cursor:pointer}' +
      '.qa-mhint button.go{background:' + COL + ';border-color:' + COL + ';color:#fff}' +
      '.leaflet-container.qa-measuring,.leaflet-container.qa-measuring .leaflet-interactive{cursor:crosshair!important}' +
      // pendant un tracé, les poignées des autres mesures laissent passer les clics
      '.qa-measuring .qa-mv,.qa-measuring .qa-mm,.qa-measuring .qa-ml{pointer-events:none}';
    document.head.appendChild(st);
  }
  function panes(){
    if (map.getPane('qaMesure')) return;
    var p = map.createPane('qaMesure'); p.style.zIndex = 610; p.style.pointerEvents = 'none';
    map.createPane('qaMesureV').style.zIndex = 640;
  }
  function esc(s){ return String(s).replace(/[&<>"']/g, function(c){ return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function arr(m){ return m.pts.map(function(p){ return [p.lat, p.lng]; }); }
  function minPts(m){ return m.kind === 'surface' ? 3 : 2; }
  function valueHtml(m, extra){
    var p = arr(m);
    if (extra) p.push([extra.lat, extra.lng]);
    if (m.kind === 'surface') return '<b>' + esc(fmtArea(area(p))) + '</b>' + (p.length > 2 ? ' <small>périmètre ' + esc(fmtDist(pathLength(p, true))) + '</small>' : '');
    return '<b>' + esc(fmtDist(pathLength(p))) + '</b>';
  }

  // ---------- Dessin d'une mesure ----------
  function drawShape(m, extra){
    var ll = m.pts.slice(), col = m.kind === 'surface' ? COL_S : COL;
    if (!m.shape) {
      var o = { pane: 'qaMesure', interactive: false, color: col, weight: 3, opacity: 0.95 };
      m.halo = (m.kind === 'surface' ? L.polygon : L.polyline)([], { pane: 'qaMesure', interactive: false, color: '#fff', weight: 6, opacity: 0.8, fill: false }).addTo(map);
      m.shape = (m.kind === 'surface' ? L.polygon(ll, L.extend(o, { fillColor: col, fillOpacity: 0.12 })) : L.polyline(ll, o)).addTo(map);
    }
    m.shape.setLatLngs(ll); m.halo.setLatLngs(ll);
    if (m === cur) {
      if (!m.rubber) m.rubber = L.polyline([], { pane: 'qaMesure', interactive: false, color: col, weight: 2, dashArray: '5 6', opacity: 0.9 }).addTo(map);
      var r = extra && ll.length ? [ll[ll.length - 1], extra] : [];
      if (extra && m.kind === 'surface' && ll.length >= 2) r.push(ll[0]);
      m.rubber.setLatLngs(r);
    }
  }
  function labelPos(m){
    if (m.kind !== 'surface') return m.pts[m.pts.length - 1];
    var la = 0, lo = 0;
    m.pts.forEach(function(p){ la += p.lat; lo += p.lng; });
    return L.latLng(la / m.pts.length, lo / m.pts.length);
  }
  function drawLabel(m){
    if (!m.done) { if (m.label) { map.removeLayer(m.label); m.label = null; } return; }
    var h = '<div title="Glisser pour déplacer toute la mesure">' + valueHtml(m) + '<button type="button" aria-label="Supprimer cette mesure" title="Supprimer cette mesure">×</button></div>';
    if (!m.label) {
      m.label = L.marker(labelPos(m), { pane: 'qaMesureV', icon: L.divIcon({ className: 'qa-ml', html: h, iconSize: [0, 0] }), draggable: true, keyboard: false, zIndexOffset: 1000 }).addTo(map);
      wireLabel(m);
    } else {
      m.label.setLatLng(labelPos(m));
      var el = m.label.getElement() && m.label.getElement().firstChild;
      if (el) el.innerHTML = h.replace(/^<div[^>]*>|<\/div>$/g, '');
    }
  }
  // l'étiquette se glisse : toute la mesure suit ; son × la supprime
  function wireLabel(m){
    var start = null;
    m.label.on('dragstart', function(){ start = { at: m.label.getLatLng(), pts: m.pts.slice() }; });
    m.label.on('drag', function(){
      var p = m.label.getLatLng(), dLat = p.lat - start.at.lat, dLon = p.lng - start.at.lng;
      m.pts = start.pts.map(function(q){ return L.latLng(q.lat + dLat, q.lng + dLon); });
      drawShape(m); placeHandles(m);
    });
    m.label.on('dragend', function(){ drawLabel(m); });
    var el = m.label.getElement();
    L.DomEvent.disableClickPropagation(el);
    L.DomEvent.on(el, 'contextmenu', L.DomEvent.stop);
    el.addEventListener('click', function(e){ if (e.target.closest('button')) remove(m); });
  }
  function vIcon(m, edit){ return L.divIcon({ className: 'qa-mv' + (m.kind === 'surface' ? ' s' : '') + (edit ? ' edit' : ''), iconSize: edit ? [14, 14] : [12, 12] }); }
  function clearHandles(m){
    (m.vtx || []).concat(m.mid || []).forEach(function(x){ map.removeLayer(x); });
    m.vtx = []; m.mid = [];
  }
  // sommets (et poignées des milieux une fois la mesure terminée)
  function buildHandles(m){
    clearHandles(m);
    m.pts.forEach(function(p, i){
      var v = L.marker(p, { pane: 'qaMesureV', icon: vIcon(m, m.done), draggable: m.done, interactive: m.done, keyboard: false,
        title: m.done ? 'Glisser pour déplacer · clic droit ou double-clic pour retirer ce point' : '' }).addTo(map);
      if (m.done) {
        v.on('drag', function(){ m.pts[i] = v.getLatLng(); drawShape(m); placeHandles(m); drawLabel(m); });
        v.on('contextmenu dblclick', function(e){ L.DomEvent.stop(e); removeVertex(m, i); });
        v.on('click', function(e){ L.DomEvent.stop(e); });
      }
      m.vtx.push(v);
    });
    if (!m.done) return;
    var n = m.pts.length, segs = m.kind === 'surface' ? n : n - 1;
    for (var i = 0; i < segs; i++) (function(i){
      var g = L.marker(midOf(m, i), { pane: 'qaMesureV', icon: L.divIcon({ className: 'qa-mm' + (m.kind === 'surface' ? ' s' : ''), iconSize: [11, 11] }), draggable: true, keyboard: false,
        title: 'Glisser pour ajouter un point' }).addTo(map);
      var at = -1;
      g.on('dragstart', function(){ at = i + 1; m.pts.splice(at, 0, g.getLatLng()); });
      g.on('drag', function(){ if (at >= 0) { m.pts[at] = g.getLatLng(); drawShape(m); drawLabel(m); } });
      g.on('dragend', function(){ at = -1; buildHandles(m); drawLabel(m); });
      g.on('click contextmenu', function(e){ L.DomEvent.stop(e); });
      m.mid.push(g);
    })(i);
  }
  function midOf(m, i){
    var a = m.pts[i], b = m.pts[(i + 1) % m.pts.length];
    return L.latLng((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);
  }
  // pendant un glissement : sommets et milieux suivent sans être recréés
  function placeHandles(m){
    m.vtx.forEach(function(v, i){ if (m.pts[i]) v.setLatLng(m.pts[i]); });
    m.mid.forEach(function(g, i){ g.setLatLng(midOf(m, i)); });
  }
  function removeVertex(m, i){
    if (m.pts.length <= minPts(m)) { remove(m); return; }
    m.pts.splice(i, 1);
    drawShape(m); buildHandles(m); drawLabel(m);
  }
  function remove(m){
    clearHandles(m);
    ['shape', 'halo', 'rubber', 'label'].forEach(function(k){ if (m[k]) { map.removeLayer(m[k]); m[k] = null; } });
    all = all.filter(function(x){ return x !== m; });
    if (cur === m) stopDrawing();
  }

  // ---------- Tracé en cours ----------
  function px(a, b){ return map.latLngToContainerPoint(a).distanceTo(map.latLngToContainerPoint(b)); }
  function onClick(e){
    if (!cur) return;
    var n = cur.pts.length, ll = e.latlng;
    // 2e clic d'un double-clic : termine s'il y a assez de points (une surface de 2 points continue)
    if (n && px(ll, cur.pts[n - 1]) < 7) { if (n >= minPts(cur)) finish(); return; }
    if (cur.kind === 'surface' && n >= 3 && px(ll, cur.pts[0]) < 9) { finish(); return; }   // retour au premier point
    cur.pts.push(ll);
    drawShape(cur, null); buildHandles(cur); updateHint(null);
  }
  function onMove(e){ if (cur) { drawShape(cur, e.latlng); updateHint(e.latlng); } }
  function onKey(e){
    if (!cur) return;
    var t = e.target;                                  // champ de saisie (recherche…) ou bouton : touches laissées à leur cible
    if (t && (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName) || t.isContentEditable)) return;
    if (e.key === 'Escape') finish();
    else if (e.key === 'Enter') { if (cur.pts.length >= minPts(cur)) finish(); }
    else if ((e.key === 'Backspace' || e.key === 'Delete') && cur.pts.length > 1) { cur.pts.pop(); drawShape(cur, null); buildHandles(cur); updateHint(null); }
    else return;
    e.preventDefault(); e.stopImmediatePropagation();
  }
  function updateHint(extra){
    if (!hint || !cur) return;
    var n = cur.pts.length, enough = n >= minPts(cur);
    hint.querySelector('.v').innerHTML = (cur.kind === 'surface' ? 'Superficie : ' : 'Distance : ') + valueHtml(cur, extra);
    hint.querySelector('.go').disabled = !enough;
  }
  function showHint(){
    if (!hint) {
      hint = L.DomUtil.create('div', 'qa-mhint', map.getContainer());
      hint.setAttribute('role', 'status');
      hint.innerHTML = '<span class="v"></span><small class="t"></small><button type="button" class="go">Terminer</button><button type="button" class="no">Annuler</button>';
      L.DomEvent.disableClickPropagation(hint); L.DomEvent.disableScrollPropagation(hint);
      L.DomEvent.on(hint, 'contextmenu', L.DomEvent.stop);
      hint.querySelector('.go').addEventListener('click', function(){ finish(); });
      hint.querySelector('.no').addEventListener('click', function(){ if (cur) remove(cur); });
    }
    hint.querySelector('.t').textContent = cur.kind === 'surface'
      ? 'Cliquez pour ajouter les sommets ; double-clic, Entrée ou clic sur le premier point pour fermer.'
      : 'Cliquez pour ajouter des points ; double-clic ou Entrée pour terminer.';
    hint.hidden = false;
    updateHint(null);
  }
  function stopDrawing(){
    if (cur && cur.rubber) { map.removeLayer(cur.rubber); cur.rubber = null; }
    cur = null;
    if (hint) hint.hidden = true;
    map.off('click', onClick); map.off('mousemove', onMove);
    if (keyOn) { document.removeEventListener('keydown', onKey, true); keyOn = false; }
    map.getContainer().classList.remove('qa-measuring');
    // le double-clic qui termine arrive après coup : le zoom au double-clic revient un peu plus tard
    clearTimeout(dzTimer); dzTimer = setTimeout(function(){ if (!cur && map.doubleClickZoom) map.doubleClickZoom.enable(); }, 400);
  }
  function finish(){
    var m = cur;
    if (!m) return;
    stopDrawing();
    if (m.pts.length < minPts(m)) { remove(m); return; }
    m.done = true;
    drawShape(m); buildHandles(m); drawLabel(m);
  }
  function start(mp, kind, latlng){
    map = mp; css(); panes();
    if (cur) finish();
    cur = { kind: kind === 'surface' ? 'surface' : 'distance', pts: latlng ? [L.latLng(latlng)] : [], done: false, vtx: [], mid: [] };
    all.push(cur);
    drawShape(cur, null); buildHandles(cur);
    clearTimeout(dzTimer);
    if (map.doubleClickZoom) map.doubleClickZoom.disable();
    map.getContainer().classList.add('qa-measuring');
    map.on('click', onClick); map.on('mousemove', onMove);
    document.addEventListener('keydown', onKey, true); keyOn = true;
    showHint();
  }

  root.QA_MOD = root.QA_MOD || {};
  root.QA_MOD.mesure = { start: start, finish: finish,
    clearAll: function(){ all.slice().forEach(remove); },
    count: function(){ return all.length; },
    busy: function(){ return !!cur; },
    calc: calc,
    _t: { all: function(){ return all; } } };
})(typeof window !== 'undefined' ? window : globalThis);
