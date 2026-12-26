// Tests des fonctions pures du « Bloc 3D pour BridgeSketch 3D » (js/bloc3d-calc.js, v0.7.2) : repère, rééchantillonnage,
// base64 Float32, paquet conforme au contrat bs3d-terrain v1, classification par la couleur, détection de zones,
// simplification, découpe, OSM. Lancé par tests/test_js.py (node tests/js/bloc3d_calc.mjs).
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
var require = createRequire(import.meta.url);
var B = require('../../js/bloc3d-calc.js');
var n = 0;
function ok(name, fn){ fn(); n++; console.log('ok  ' + name); }
var near = function(a, b, tol, msg){ assert.ok(Math.abs(a - b) <= tol, (msg || '') + ' ' + a + ' ≠ ' + b + ' (± ' + tol + ')'); };

ok('repère : aller-retour local ↔ lat/lon, mètres au sol', function(){
  var F = B.frame(46.8, -71.2), p = B.toLatLon(F, 100, -50), q = B.toLocal(F, p[0], p[1]);
  near(q[0], 100, 1e-6); near(q[1], -50, 1e-6);
  // 1 000 m vers l'est à 46,8° : 1 000 / (111 319,49 × cos 46,8°) degrés de longitude
  var e = B.toLatLon(F, 1000, 0);
  near(e[1] - F.lon, 1000 / (111319.4908 * Math.cos(46.8 * Math.PI / 180)), 3e-5);
  near(e[0], F.lat, 1e-9);
  // vers le nord : ≈ 1 000 m = 0,009 ° de latitude
  near(B.toLatLon(F, 0, 1000)[0] - F.lat, 1000 / 111200, 1e-4);
});
ok('bloc : dimensions au sol et centre d\'un rectangle de carte', function(){
  var F = B.frame(46.8, -71.2), sw = B.toLatLon(F, -300, -200), ne = B.toLatLon(F, 300, 200);
  var blk = B.blockFromBounds(sw[0], sw[1], ne[0], ne[1]);
  near(blk.wM, 600, 0.01); near(blk.hM, 400, 0.01);
  near(blk.F.lat, 46.8, 1e-4); near(blk.F.lon, -71.2, 1e-9);
});
ok('pas de grille : 1 m jusqu\'à 1,5 M de cellules, sinon 2 m', function(){
  assert.equal(B.chooseCell(1000, 1000), 1);
  assert.equal(B.chooseCell(1224, 1224), 1);               // 1 498 176
  assert.equal(B.chooseCell(1300, 1300), 2);               // 1 690 000 > 1,5 M
  assert.equal(B.chooseCell(1500, 1500), 2);
  var g = B.gridFor(600, 400);
  assert.deepEqual([g.cols, g.rows, g.cell, g.x0, g.y0], [600, 400, 1, -299.5, 199.5]);
  var g2 = B.gridFor(1500, 1500);
  assert.equal(g2.cell, 2); assert.equal(g2.cols, 750); assert.ok(g2.cols * g2.rows <= B.MAX_CELLS);
});
ok('rééchantillonnage : plan incliné Mercator -> grille locale, NaN hors emprise ou sans donnée', function(){
  var F = B.frame(46.8, -71.2), k = F.k;
  // source : 1,5 × 1,5 m Mercator par pixel, 100 × 100 px centrée sur F, z = 0,01·mx + 0,02·my (plan)
  var w = 100, h = 100, sx = 1.5, a = new Float32Array(w * h), X0 = F.cx - 50 * sx, Y0 = F.cy + 50 * sx;
  for (var r = 0; r < h; r++) for (var c = 0; c < w; c++) a[r * w + c] = 0.01 * (X0 + (c + 0.5) * sx - F.cx) + 0.02 * (Y0 - (r + 0.5) * sx - F.cy);
  a[50 * w + 50] = NaN; a[0] = NaN;
  var src = { a: a, w: w, h: h, sx: sx, sy: sx, X0: X0, Y0: Y0 };
  var g = { cols: 40, rows: 30, cell: 2, x0: -39, y0: 29 };
  var out = B.resample(src, F, g);
  assert.equal(out.length, 1200);
  // cellule (r=10, c=5) : x = -29, y = 9 -> z = 0,01·(x·k) + 0,02·(y·k)
  near(out[10 * 40 + 5], 0.01 * (-29 * k) + 0.02 * (9 * k), 0.01);
  // le plan est reproduit en tout point sauf près du pixel sans donnée
  var bad = 0; for (var i = 0; i < out.length; i++) { var rr = Math.floor(i / 40), cc = i % 40, z = 0.01 * ((g.x0 + cc * 2) * k) + 0.02 * ((g.y0 - rr * 2) * k); if (isFinite(out[i]) && Math.abs(out[i] - z) > 0.02) bad++; }
  assert.equal(bad, 0);
  // hors emprise : tout NaN
  var far = B.resample(src, F, { cols: 4, rows: 4, cell: 2, x0: 500, y0: 500 });
  assert.equal(B.finiteFraction(far), 0);
  // une source entièrement sans donnée donne NaN
  var vide = B.resample({ a: new Float32Array(4).fill(NaN), w: 2, h: 2, sx: 100, sy: 100, X0: F.cx - 100, Y0: F.cy + 100 }, F, { cols: 3, rows: 3, cell: 1, x0: -1, y0: 1 });
  assert.equal(B.finiteFraction(vide), 0);
});
ok('Float32 ↔ base64 : aller-retour exact, NaN conservé, octets petit-boutistes', function(){
  var f = Float32Array.from([0, 1.5, -2.25, 123456.789, NaN, 3.4e38, 1e-30]);
  var s = B.f32ToB64(f), back = B.b64ToF32(s);
  assert.equal(back.length, f.length);
  for (var i = 0; i < f.length; i++) assert.ok(Object.is(back[i], f[i]) || (isNaN(back[i]) && isNaN(f[i])), 'élément ' + i);
  // 1,0 en petit-boutiste : 00 00 80 3F -> "AACAPw=="
  assert.equal(B.f32ToB64(Float32Array.from([1])), 'AACAPw==');
  var big = new Float32Array(300000).map(function(_, i){ return i * 0.5; });          // plus grand que le morceau de conversion
  assert.deepEqual(Array.from(B.b64ToF32(B.f32ToB64(big)).subarray(299990)), Array.from(big.subarray(299990)));
});

function sample(){
  var g = B.gridFor(60, 40, 1), N = g.cols * g.rows, mnt = new Float32Array(N).fill(10), mns = new Float32Array(N).fill(10);
  mnt[0] = NaN;
  return B.buildPacket({ frame: { lat: 46.81, lon: -71.21 }, grid: g, mnt: mnt, mns: mns, image: { dataUrl: 'data:image/jpeg;base64,/9j/AAA=', attribution: 'Esri World Imagery' },
    zones: [{ type: 'water', source: 'auto', polygon: [[0, 0], [10, 0], [10, 10]] }, { type: 'road', source: 'osm', line: [[-30, 0], [30, 0]], width: 8 }, { type: 'forest', source: 'user', polygon: [[0, 0], [5, 0], [5, 5], [0, 5]] }],
    bridge: { axis: [[-20, 0], [20, 3]], structure: { id: '13891', name: 'Pont Etchemin' } },
    attribution: ['MNEHR 1 m © RNCan (OGL-Canada)', 'OpenStreetMap contributors (ODbL)', 'Esri World Imagery'] });
}
ok('paquet : champs du contrat bs3d-terrain v1 et validation', function(){
  var p = sample();
  assert.equal(p.type, 'bs3d-terrain'); assert.equal(p.version, 1);
  assert.deepEqual(Object.keys(p).sort(), ['attribution', 'bridge', 'center', 'created', 'grid', 'image', 'mnt', 'mns', 'source', 'type', 'version', 'zones'].sort());
  assert.deepEqual(Object.keys(p.grid).sort(), ['cell', 'cols', 'rows', 'x0', 'y0']);
  assert.deepEqual(B.validatePacket(p), []);
  assert.deepEqual(B.validatePacket(Object.assign({}, p, { mns: null, image: null, bridge: null })), []);
  assert.ok(B.validatePacket(Object.assign({}, p, { version: 2 })).length > 0);
  assert.ok(B.validatePacket(Object.assign({}, p, { mnt: new Float32Array(5) })).some(function(e){ return /^mnt/.test(e); }));
  assert.ok(B.validatePacket(Object.assign({}, p, { zones: [{ type: 'lac', source: 'auto', polygon: [[0, 0], [1, 1], [2, 0]] }] })).length > 0);
  assert.ok(B.validatePacket(Object.assign({}, p, { zones: [{ type: 'road', source: 'auto', line: [[0, 0], [1, 1]] }] })).length > 0);   // largeur absente
  assert.ok(B.validatePacket(Object.assign({}, p, { bridge: { axis: [[1, 1], [1, 1]], structure: null } })).length > 0);
  assert.ok(B.validatePacket(Object.assign({}, p, { grid: { cols: 2000, rows: 1000, cell: 1, x0: 0, y0: 0 } })).length > 0);       // > 1,5 M
});
ok('paquet : JSON (.bs3dterrain) avec grilles en base64, relu et valide', function(){
  var p = sample(), txt = B.packetToJson(p), q = JSON.parse(txt);
  assert.equal(typeof q.mnt, 'string'); assert.equal(typeof q.mns, 'string');
  assert.deepEqual(B.validatePacket(q), []);
  var m = B.b64ToF32(q.mnt);
  assert.equal(m.length, 60 * 40); assert.ok(isNaN(m[0])); assert.equal(m[1], 10);
  assert.equal(q.zones[1].width, 8); assert.deepEqual(q.zones[1].line, [[-30, 0], [30, 0]]);
  assert.equal(q.bridge.structure.id, '13891');
});
ok('paquet : message postMessage, grilles copiées et transférables', function(){
  var p = sample(), m = B.packetForPost(p);
  assert.ok(m.message.mnt instanceof Float32Array); assert.equal(m.transfer.length, 2);
  assert.ok(m.transfer.every(function(b){ return b instanceof ArrayBuffer; }));
  assert.notStrictEqual(m.message.mnt.buffer, p.mnt.buffer);              // l'original reste utilisable après le transfert
  assert.deepEqual(B.validatePacket(m.message), []);
});

// ---- Classification des couleurs ----
ok('classifyCell : eau, forêt, route, autre (couleurs d\'imagerie typiques)', function(){
  var K = B.CLASS, c = B.classifyCell;
  assert.equal(c({ r: 55, g: 80, b: 100, tex: 3, chm: 0.1, nan: 0 }), K.WATER);                    // eau bleutée, lisse
  assert.equal(c({ r: 30, g: 40, b: 45, tex: 3, chm: 0, nan: 0 }), K.WATER);                       // eau très sombre
  assert.equal(c({ r: 90, g: 100, b: 95, tex: 4, chm: 0, nan: 1 }), K.WATER);                      // pas de retour LiDAR sur fond sombre
  assert.equal(c({ r: 45, g: 70, b: 40, tex: 14, chm: 12, nan: 0 }), K.FOREST);                    // forêt : vert sombre, canopée
  assert.equal(c({ r: 45, g: 70, b: 40, tex: 14, chm: null, nan: 0 }), K.FOREST);                  // sans MNS : texture
  assert.equal(c({ r: 120, g: 155, b: 80, tex: 4, chm: 0.05, nan: 0 }), K.OTHER);                  // gazon : vert clair, lisse, bas
  assert.equal(c({ r: 45, g: 70, b: 40, tex: 3, chm: 0.2, nan: 0 }), K.OTHER);                     // vert sombre mais au ras du sol, lisse
  assert.equal(c({ r: 110, g: 112, b: 114, tex: 5, chm: 0.1, nan: 0 }), K.ROAD);                   // asphalte
  assert.equal(c({ r: 150, g: 150, b: 148, tex: 6, chm: 5, nan: 0 }), K.OTHER);                    // toit gris : surélevé
  assert.equal(c({ r: 200, g: 185, b: 160, tex: 8, chm: 0, nan: 0 }), K.OTHER);                    // sol nu, herbe sèche
});

// ---- Image synthétique : bloc de 200 × 160 m, 1 px = 1 m ----
// eau bleutée lisse (haut gauche, bord ouest), forêt verte texturée (bas droite), bande grise de 8 m (route), fond beige
function synth(){
  var W = 200, H = 160, px = new Uint8ClampedArray(W * H * 4), seed = 7, rnd = function(){ seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
    var c = [205 + (rnd() * 6 - 3), 188 + (rnd() * 6 - 3), 160 + (rnd() * 6 - 3)];                    // fond beige
    if (x < 70 && y < 70) c = [58 + rnd() * 3, 84 + rnd() * 3, 104 + rnd() * 3];                         // eau
    if (x >= 120 && y >= 90) { var t = (rnd() - 0.5) * 70; c = [40 + t * 0.4, 66 + t, 38 + t * 0.4]; }   // forêt (texture forte)
    if (y >= 78 && y < 86 && x >= 5) c = [112 + rnd() * 4, 114 + rnd() * 4, 116 + rnd() * 4];            // route horizontale (y local 8 m)
    var p = (y * W + x) * 4; px[p] = c[0]; px[p + 1] = c[1]; px[p + 2] = c[2]; px[p + 3] = 255;
  }
  return { px: px, w: W, h: H };
}
// v0.7.4 : détection par le LiDAR. Terrain en pente douce (2 %), un lac plan à la cote 3 (60 × 60 m, rives 1 m plus haut),
// une forêt (canopée de 12 m, rugueuse) et une pelouse verte ; l'image n'est utile qu'à l'herbe.
function site(){
  var g = { cols: 200, rows: 160, cell: 1, x0: -99.5, y0: 79.5 }, N = g.cols * g.rows, mnt = new Float32Array(N), mns = new Float32Array(N);
  var W = 200, H = 160, px = new Uint8ClampedArray(W * H * 4);
  for (var r = 0; r < g.rows; r++) for (var c = 0; c < g.cols; c++) {
    var x = g.x0 + c, y = g.y0 - r, i = r * g.cols + c, lake = x > -80 && x < -20 && y > 10 && y < 70, forest = x > 20 && y < -10, lawn = x < -10 && y < -20;
    mnt[i] = lake ? 3 : 4.2 + 0.02 * (x + 100) + 0.03 * Math.sin(x * 0.9) * Math.cos(y * 1.1);
    mns[i] = mnt[i] + (forest ? 9 + 4 * Math.abs(Math.sin(c * 1.7) * Math.cos(r * 2.3)) : 0);
    var col = lake ? [40, 60, 70] : forest ? [40, 80, 40] : lawn ? [90, 150, 70] : [150, 135, 110];
    px[i * 4] = col[0]; px[i * 4 + 1] = col[1]; px[i * 4 + 2] = col[2]; px[i * 4 + 3] = 255;
  }
  return { grid: g, mnt: mnt, mns: mns, img: { px: px, w: W, h: H } };
}
ok('detect : lac plan (avec sa cote), forêt par la canopée, herbe ; peu de zones, toutes « auto »', function(){
  var s = site(), R = B.detect({ grid: s.grid, img: s.img, mnt: s.mnt, mns: s.mns, roads: null });
  var t = function(k){ return R.zones.filter(function(z){ return z.type === k; }); };
  assert.equal(t('water').length + t('river').length, 1, 'un seul plan d\'eau');
  var lake = t('water')[0];
  assert.ok(lake, 'lac fermé : « water », pas « river »');
  near(B.polygonArea(lake.polygon), 3600, 500, 'aire du lac'); near(lake.level, 3, 0.05, 'cote du lac lue dans le MNT');
  assert.ok(B.pointInPolygon([-50, 40], lake.polygon)); assert.ok(!B.pointInPolygon([50, 40], lake.polygon));
  assert.equal(t('forest').length, 1); near(B.polygonArea(t('forest')[0].polygon), 80 * 70, 800, 'aire de la forêt');
  assert.equal(t('grass').length, 1); assert.ok(B.pointInPolygon([-60, -50], t('grass')[0].polygon));
  assert.equal(t('road').length, 0);
  assert.ok(R.zones.length <= 4 && R.zones.every(function(z){ return z.source === 'auto'; }));
});
ok('detect : un sol plan sans rive plus haute ni couleur d\'eau n\'est pas de l\'eau ; sans MNS ni image, rien n\'est inventé', function(){
  var g = { cols: 120, rows: 120, cell: 1, x0: -59.5, y0: 59.5 }, N = g.cols * g.rows, mnt = new Float32Array(N), px = new Uint8ClampedArray(N * 4);
  // dalle parfaitement plane de 30 × 30 m, 20 cm plus haute que le terrain autour (stationnement, toit bas), sol brun partout
  for (var r = 0; r < g.rows; r++) for (var c = 0; c < g.cols; c++) { var i = r * g.cols + c, slab = Math.abs(g.x0 + c) < 15 && Math.abs(g.y0 - r) < 15; mnt[i] = slab ? 10.2 : 10 + 0.04 * Math.sin(c * 0.8 + r); px[i * 4] = 150; px[i * 4 + 1] = 135; px[i * 4 + 2] = 110; px[i * 4 + 3] = 255; }
  var R = B.detect({ grid: g, img: { px: px, w: 120, h: 120 }, mnt: mnt, mns: new Float32Array(mnt), roads: null });
  assert.equal(R.zones.filter(function(z){ return z.type === 'water' || z.type === 'river'; }).length, 0);
  var R2 = B.detect({ grid: g, img: null, mnt: mnt, mns: null, roads: null });
  assert.equal(R2.zones.length, 0);
});
ok('routes : masque d\'image -> lignes centrales longues, carrefour en T, largeur selon l\'épaisseur du trait', function(){
  var W = 200, H = 200, px = new Uint8ClampedArray(W * H * 4), set = function(x, y){ if (x >= 0 && y >= 0 && x < W && y < H) px[(y * W + x) * 4 + 3] = 255; };
  for (var x = 0; x < W; x++) for (var k = -1; k <= 1; k++) set(x, 100 + k);            // route est-ouest, trait de 3 px
  for (var y = 100; y < H; y++) set(60, y);                                             // rue vers le sud, trait de 1 px
  for (var q = 0; q < 6; q++) set(150 + q, 30);                                         // tache : trop courte
  var roads = B.roadsFromMask({ px: px, w: W, h: H }, { x0: -100, y0: -100, x1: 100, y1: 100 });
  assert.equal(roads.length, 2, 'la route principale n\'est pas coupée au carrefour');
  var main = roads[0], side = roads[1];
  assert.ok(Math.abs(main.line[0][0] - main.line[main.line.length - 1][0]) > 180, 'route principale d\'un bord à l\'autre');
  main.line.forEach(function(p){ near(p[1], -0.5, 2, 'ordonnée de la route principale'); });
  assert.equal(main.width, 11); assert.equal(side.width, 6.5);
  side.line.forEach(function(p){ near(p[0], -39.5, 2, 'abscisse de la rue'); });
  assert.ok(roads.every(function(z){ return z.type === 'road' && z.source === 'auto'; }));
});
ok('pont existant retiré du relief : sol interpolé sous le tablier, MNS ramené au sol, reste intact', function(){
  // vallée en V (rivière nord-sud en x = 0), tablier à la cote 10 de x = -20 à 20, 10 m de large, resté dans le MNT
  var g = B.gridFor(100, 60), N = g.cols * g.rows, mnt = new Float32Array(N), mns = new Float32Array(N);
  for (var r = 0; r < g.rows; r++) for (var c = 0; c < g.cols; c++) { var x = g.x0 + c, y = g.y0 - r, gr = Math.min(10, Math.abs(x) * 0.5), deck = Math.abs(y) <= 5 && Math.abs(x) <= 20; mnt[r * g.cols + c] = deck ? 10 : gr; mns[r * g.cols + c] = deck ? 11 : gr + (y > 20 ? 8 : 0); }
  var o = B.removeBridge(g, mnt, mns, [[-20, 0], [20, 0]], 10), at = function(a, x, y){ return a[Math.round(g.y0 - y) * g.cols + Math.round(x - g.x0)]; };
  near(at(o.mnt, 0.5, 0.5), 0.25, 0.01, 'fond de vallée sous le tablier'); near(at(o.mnt, 10.5, 0.5), 5.25, 0.01, 'versant sous le tablier');
  near(at(o.mns, 0.5, 0.5), 0.25, 0.01, 'MNS sans tablier');
  assert.equal(at(o.mnt, 0.5, 20.5), 0.25); assert.equal(at(o.mns, 0.5, 25.5), 8.25);      // hors du couloir : inchangé
  assert.equal(at(mnt, 0.5, 0.5), 10, 'grilles d\'origine intactes'); assert.ok(o.cells > 300);
  // MNT déjà sans pont : rien à corriger (le sol mesuré est gardé)
  var bare = new Float32Array(N); for (var i = 0; i < N; i++) bare[i] = Math.min(10, Math.abs(g.x0 + i % g.cols) * 0.5);
  assert.equal(B.removeBridge(g, bare, null, [[-20, 0], [20, 0]], 10).cells, 0);
});
ok('v0.8.0 : fiche jointe au paquet, sans les valeurs ND', function(){
  var o = { num: '09619N', tc: '42', tl: 'Pont à poutres', annee: 1972, long: 63.99, larg: 13.98, voies: 3, hmin: 4.51, route: 'Autoroute 640 Ouest', obstacle: 'Chemin' };
  var r = B.structureRecord(o, { ltb: 64, lht: 14, lcm: 12.7, nv: 3, bad: 16.39, d: 102000, pc: 8, cr: 'Autoroute' }, 'Structure 09619N');
  assert.deepEqual([r.type, r.length, r.width, r.lanes, r.skew, r.djma, r.trucks, r.clearance], [42, 64, 14, 3, 16.39, 102000, 8, 4.51]);
  var nd = B.structureRecord(o, { d: 1, pc: 8 }, 'x');
  assert.ok(!('djma' in nd) && !('trucks' in nd) && !('skew' in nd)); assert.equal(nd.length, 63.99);
});
ok('v0.8.0 : pont jumeau (N/S, E/W, E/O) à moins de 90 m', function(){
  var all = { '1N': { num: '1N', lat: 45.65143, lon: -73.80196 }, '1S': { num: '1S', lat: 45.65128, lon: -73.80168 }, '2E': { num: '2E', lat: 46, lon: -72 }, '2O': { num: '2O', lat: 46.0002, lon: -72 }, '3E': { num: '3E', lat: 46, lon: -72 }, '3W': { num: '3W', lat: 46.01, lon: -72 } };
  var by = function(n){ return all[n] || null; }, id = function(n){ var t = B.twinOf(all[n], by); return t && t.num; };
  assert.equal(id('1N'), '1S'); assert.equal(id('1S'), '1N'); assert.equal(id('2E'), '2O'); assert.equal(id('2O'), '2E'); assert.equal(id('3E'), null);
  assert.equal(B.twinOf({ num: '4A', lat: 46, lon: -72 }, by), null);
});
ok('v0.8.0 : couloirs du jumeau, un seul si les tabliers sont voisins', function(){
  var ax = [[0, 0], [40, 0]], k = B.corridors(ax, 10, { dx: 0, dy: 16, width: 12 });
  assert.equal(k.length, 1); near(k[0].width, 27, 1e-9); near(k[0].axis[0][1], 8.5, 1e-9);
  k = B.corridors(ax, 10, { dx: 3, dy: -40, width: 12 });
  assert.equal(k.length, 2); near(k[1].axis[0][0], 3, 1e-9); near(k[1].axis[1][1], -40, 1e-9);
  assert.equal(B.corridors(ax, 10, null).length, 1);
});
ok('tablier lu dans le MNS : les deux bouts de l\'axe', function(){
  var g = B.gridFor(100, 40), N = g.cols * g.rows, mnt = new Float32Array(N).fill(5), mns = new Float32Array(N).fill(5);
  for (var r = 0; r < g.rows; r++) for (var c = 0; c < g.cols; c++) { var x = g.x0 + c, y = g.y0 - r; if (x >= -18 && x <= 22 && Math.abs(y) <= 4) mns[r * g.cols + c] = 11; }
  var e = B.deckExtent([0, 0], [1, 0], g, mnt, mns, 60);
  near(e[0][0], -18, 1.5); near(e[1][0], 22, 1.5);
  assert.equal(B.deckExtent([0, 15], [1, 0], g, mnt, mns, 60), null, 'pas de tablier ici');
  assert.equal(B.deckExtent([0, 0], [1, 0], g, mnt, null, 60), null, 'sans MNS');
});
ok('contour d\'une composante : carré avec un coin manquant', function(){
  var w = 6, h = 6, lab = new Int32Array(w * h);
  for (var y = 1; y <= 3; y++) for (var x = 1; x <= 3; x++) lab[y * w + x] = 1;
  lab[1 * w + 3] = 0;                                         // coin nord-est retiré
  var ring = B.traceOuter(lab, 1, w, h, 1 * w + 1);
  assert.equal(ring.length, 6);                       // forme en L : 6 coins
  near(B.polygonArea(ring), 8, 1e-9);
});

// ---- Géométrie ----
ok('simplification Douglas-Peucker : ligne et contour', function(){
  var line = []; for (var i = 0; i <= 100; i++) line.push([i, i % 2 ? 0.2 : 0]);
  var s = B.simplifyLine(line, 0.5);
  assert.deepEqual(s, [[0, 0], [100, 0]]);
  assert.ok(B.simplifyLine([[0, 0], [5, 0], [10, 8]], 0.1).length === 3);
  var sq = [[0, 0], [5, 0.1], [10, 0], [10, 5], [10, 10], [5, 10.1], [0, 10], [0, 5]];
  var rs = B.simplifyRing(sq, 0.5);
  assert.equal(rs.length, 4);
  near(B.polygonArea(rs), 100, 1.5);
});
ok('découpe au rectangle : polygone et ligne', function(){
  var rc = { x0: -10, y0: -10, x1: 10, y1: 10 };
  var p = B.clipPolygon([[-20, -20], [20, -20], [20, 20], [-20, 20]], rc);
  near(B.polygonArea(p), 400, 1e-9);
  near(B.polygonArea(B.clipPolygon([[0, 0], [30, 0], [30, 30], [0, 30]], rc)), 100, 1e-9);
  assert.equal(B.clipPolygon([[50, 50], [60, 50], [60, 60]], rc).length, 0);
  var l = B.clipLine([[-20, 0], [20, 0]], rc);
  assert.deepEqual(l, [[[-10, 0], [10, 0]]]);
  assert.equal(B.clipLine([[-20, 20], [20, 20]], rc).length, 0);
  assert.equal(B.clipLine([[-5, 0], [5, 0], [5, 30]], rc).length, 1);
  var two = B.clipLine([[-5, 0], [30, 0], [30, 5], [5, 5]], rc);       // sort du bloc, y revient : deux morceaux
  assert.equal(two.length, 2);
});
ok('relief ombré : pente exposée au nord-ouest plus claire que celle exposée au sud-est', function(){
  var cols = 21, rows = 21, up = new Float32Array(cols * rows), down = new Float32Array(cols * rows);
  for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) { up[r * cols + c] = (c + r) * 0.5; down[r * cols + c] = -(c + r) * 0.5; }
  // z croît vers le sud-est : la pente regarde le nord-ouest, d'où vient le soleil
  var a = B.hillshade(up, cols, rows, 1), b = B.hillshade(down, cols, rows, 1);
  assert.ok(a.gray[10 * a.w + 10] > b.gray[10 * b.w + 10] + 60, a.gray[10 * a.w + 10] + ' vs ' + b.gray[10 * b.w + 10]);
  assert.equal(a.w, 21);
  var flat = B.hillshade(new Float32Array(cols * rows).fill(3), cols, rows, 1);
  near(flat.gray[10 * flat.w + 10], 180, 1, 'terrain plat');
  var nan = B.hillshade(new Float32Array(cols * rows).fill(NaN), cols, rows, 1);
  assert.equal(nan.gray[0], 235);
});

ok('axe du pont proposé : la route la plus proche, sinon est-ouest ; orienté ouest -> est ; cote d\'eau dans le paquet', function(){
  var roads = [[[-100, 0], [100, 0]]];
  var b = B.suggestAxis([0, 5], roads, 60);
  assert.equal(b.from, 'route'); assert.deepEqual(b.axis, [[-30, 0], [30, 0]]); assert.deepEqual(b.at, [0, 0]);
  var c = B.suggestAxis([0, 0], [], 40);
  assert.equal(c.from, 'defaut'); assert.deepEqual(c.axis, [[-20, 0], [20, 0]]);
  var v = B.suggestAxis([0, 0], [[[3, 100], [3, -100]]], 40);                // route nord-sud : orientée vers le nord
  assert.ok(v.axis[0][1] < v.axis[1][1]);
  assert.equal(B.suggestAxis([0, 200], roads, 60).from, 'defaut', 'route trop loin');
  var pk = B.buildPacket({ frame: B.frame(46.8, -71.2), grid: { cols: 2, rows: 2, cell: 1, x0: 0, y0: 1 }, mnt: new Float32Array(4),
    zones: [{ type: 'river', source: 'auto', polygon: [[0, 0], [1, 0], [1, 1]], level: 12.34 }, { type: 'forest', source: 'auto', polygon: [[0, 0], [1, 0], [1, 1]], level: 3 }] });
  assert.equal(pk.zones[0].level, 12.34); assert.equal(pk.zones[1].level, undefined);
  assert.deepEqual(B.validatePacket(pk), []);
});

// v0.7.5 : bloc incliné, herbe olive, attributs de zone, plus de routes dans les zones détectées
ok('bloc incliné : repère tourné, coins, emprise et rééchantillonnage', function(){
  var blk = B.blockFromCentre(46.8, -71.2, 600, 300, 30), F = blk.F;
  // l'axe y du bloc pointe à l'azimut 30° : (0, 100) est à 50 m à l'est et 86,6 m au nord
  var p = B.rotOut(F, 0, 100); near(p[0], 50, 1e-9); near(p[1], 86.60254, 1e-4);
  var q = B.rotIn(F, p[0], p[1]); near(q[0], 0, 1e-9); near(q[1], 100, 1e-9);
  var ll = B.toLatLon(F, 120, -40), back = B.toLocal(F, ll[0], ll[1]); near(back[0], 120, 1e-6); near(back[1], -40, 1e-6);
  assert.ok(B.toLatLon(F, 0, 100)[0] > F.lat && B.toLatLon(F, 0, 100)[1] > F.lon, 'le haut du bloc part vers le nord-est');
  var cs = B.blockCorners(blk);
  assert.equal(cs.length, 4);
  var a = B.toLocal(F, cs[0][0], cs[0][1]), c = B.toLocal(F, cs[2][0], cs[2][1]);
  near(a[0], -300, 1e-6); near(a[1], -150, 1e-6); near(c[0], 300, 1e-6); near(c[1], 150, 1e-6);
  // emprise nord-sud du bloc tourné : demi-côtés 300·cos30 + 150·sin30 et 300·sin30 + 150·cos30
  var box = B.blockMercBox(blk, 4);
  near(box.halfE, 300 * Math.cos(Math.PI / 6) + 150 * 0.5 + 4, 1e-6); near(box.halfN, 300 * 0.5 + 150 * Math.cos(Math.PI / 6) + 4, 1e-6);
  near((box.box[2] - box.box[0]) / F.k, 2 * box.halfE, 1e-6);
  assert.equal(B.blockFromCentre(46.8, -71.2, 10, 10, 190).rot, -170, 'angle ramené entre −180 et 180');
  assert.equal(B.blockFromBounds(46.79, -71.21, 46.81, -71.19).rot, 0);
  // rééchantillonnage : une source dont la valeur est « est + 2 × nord » se relit exactement dans le repère tourné
  var w = 400, h = 400, sx = F.k, src = { a: new Float32Array(w * h), w: w, h: h, sx: sx, sy: sx, X0: F.cx - 200 * sx, Y0: F.cy + 200 * sx };
  for (var r = 0; r < h; r++) for (var col = 0; col < w; col++) src.a[r * w + col] = (col + 0.5 - 200) + 2 * (200 - r - 0.5);
  var g = B.gridFor(200, 100), out = B.resample(src, F, g), k = 30 * g.cols + 150, x = g.x0 + 150 * g.cell, y = g.y0 - 30 * g.cell, en = B.rotOut(F, x, y);
  near(out[k], en[0] + 2 * en[1], 1e-3, 'valeur au bon endroit');
  // sans rotation : même résultat qu'avant (repère nord en haut)
  var F0 = B.frame(46.8, -71.2), o0 = B.resample(src, F0, g); near(o0[k], x + 2 * y, 1e-3);
});
ok('paquet v0.7.5 : rotation de la grille, attributs de route, densité ; herbe olive', function(){
  var base = { frame: B.frame(46.8, -71.2), grid: { cols: 2, rows: 2, cell: 1, x0: 0, y0: 1 }, mnt: new Float32Array(4) };
  var pk = B.buildPacket(Object.assign({ rotation: 27.456, zones: [
    { type: 'road', source: 'user', line: [[0, 0], [5, 5]], width: 8, lanes: 3, traffic: false, barriers: 'both', link: false },
    { type: 'road', source: 'user', line: [[0, 0], [5, 5]], width: 8, barriers: 'partout' },
    { type: 'forest', source: 'user', polygon: [[0, 0], [1, 0], [1, 1]], density: 2.5 },
    { type: 'grass', source: 'user', polygon: [[0, 0], [1, 0], [1, 1]], density: 9 },
    { type: 'water', source: 'user', polygon: [[0, 0], [1, 0], [1, 1]], density: 2 }] }, base));
  assert.equal(pk.grid.rotation, 27.46);
  assert.deepEqual([pk.zones[0].traffic, pk.zones[0].barriers, pk.zones[0].link, pk.zones[0].lanes], [false, 'both', false, 3]);
  assert.ok(!('traffic' in pk.zones[1]) && !('barriers' in pk.zones[1]) && !('link' in pk.zones[1]));
  assert.deepEqual([pk.zones[2].density, pk.zones[3].density, pk.zones[4].density], [2.5, 3, undefined]);
  assert.deepEqual(B.validatePacket(pk), []);
  assert.equal(B.buildPacket(base).grid.rotation, undefined, 'pas de rotation : champ absent (lecteurs plus anciens)');
  assert.equal(B.SOURCE, 'QuickerAtlas v0.7.8');
  // herbe du 13741 sur l'imagerie : champ vert sombre, terre-plein, champ jauni ; pas l'asphalte, ni l'eau, ni un sol rouge
  assert.ok(B.oliveGreen(98, 102, 69) && B.oliveGreen(83, 100, 59) && B.oliveGreen(128, 120, 94));
  assert.ok(!B.oliveGreen(120, 120, 118) && !B.oliveGreen(40, 60, 90) && !B.oliveGreen(160, 110, 80) && !B.oliveGreen(20, 30, 12));
  assert.equal(B.LIMITS.maxGrass, 12);
});
ok('détection v0.7.5 : pelouse jaunie détectée, routes jamais dans les zones (le masque ne sert qu\'à l\'axe)', function(){
  var g = B.gridFor(200, 200), n2 = g.cols * g.rows, mnt = new Float32Array(n2), mns = new Float32Array(n2), i, x, y, W = 100, px = new Uint8ClampedArray(W * W * 4);
  for (i = 0; i < n2; i++) { mnt[i] = 20 + 0.01 * (i % g.cols) + 0.02 * Math.sin(i * 0.37); mns[i] = mnt[i]; }
  // image : moitié ouest en herbe jaunie, moitié est en asphalte gris
  for (y = 0; y < W; y++) for (x = 0; x < W; x++) { var p = (y * W + x) * 4, grass = x < 50; px[p] = grass ? 128 : 120; px[p + 1] = grass ? 120 : 120; px[p + 2] = grass ? 94 : 118; px[p + 3] = 255; }
  // masque de routes : une bande est-ouest
  var mask = new Uint8ClampedArray(W * W * 4);
  for (x = 2; x < W - 2; x++) for (y = 48; y < 52; y++) mask[(y * W + x) * 4 + 3] = 255;
  var R = B.detect({ grid: g, img: { px: px, w: W, h: W }, mnt: mnt, mns: mns, roads: { px: mask, w: W, h: W } });
  var grassZ = R.zones.filter(function(z){ return z.type === 'grass'; });
  assert.equal(grassZ.length, 1, 'une pelouse');
  near(B.polygonArea(grassZ[0].polygon), 100 * 200, 2500, 'la moitié ouest du bloc');
  assert.ok(grassZ[0].polygon.every(function(q){ return q[0] <= 6; }), 'pas d\'herbe sur l\'asphalte');
  assert.equal(R.zones.filter(function(z){ return z.type === 'road'; }).length, 0, 'aucune route dans les zones');
  assert.ok(R.roads.length >= 1 && R.roads[0].line.length >= 2, 'les lignes du masque reviennent à part');
  assert.equal(B.detect({ grid: g, img: { px: px, w: W, h: W }, mnt: mnt, mns: mns, roads: null }).roads.length, 0);
});

ok('orthophotos v0.7.6 : capacités du MERN lues, couches écartées (licence, doublons), classement du plus récent au plus fin', function(){
  var xml = readFileSync(new URL('../fixtures/mern_wms_imagerie_extrait.xml', import.meta.url), 'utf8');
  var layers = B.parseWmsLayers(xml);
  assert.equal(layers.length, 42, 'les 42 couches de l\'extrait');
  assert.deepEqual(layers[1].bbox.map(function(v){ return Math.round(v * 100) / 100; }), [-78.23, 47.69, -76.91, 48.31]);
  var c = B.orthoCandidates(layers), names = c.map(function(x){ return x.layer; });
  assert.ok(!names.some(function(n){ return /Telechargement_imagerie/.test(n); }), 'mosaïques de téléchargement : doublons');
  assert.ok(!names.some(function(n){ return /CMQ/.test(n) || /2020_2020_Partenariat_Monteregie/.test(n); }), 'CMQ 2021 (CC BY-NC-SA) et GéoMont 2020 (CC BY-NC) écartés');
  assert.ok(names.indexOf('Orthomosaique_2025_2025_Partenariat_SaguenayLacSaintJean_10cm_RVB') >= 0 && names.indexOf('GeoMont_Orthophotos_2023') >= 0);
  var chic = [-71.07, 48.43, -71.06, 48.44], r = B.rankOrtho(c, chic);
  assert.deepEqual(r.map(function(x){ return x.year + '/' + x.resCm; }), ['2025/10', '2025/15', '2025/20', '2024/20', '2023/20', '2021/20', '2020/20'], 'rectangles qui touchent Chicoutimi, du plus récent au plus ancien');
  assert.equal(r[0].layer, 'Orthomosaique_2025_2025_Partenariat_SaguenayLacSaintJean_10cm_RVB', 'le plus récent et le plus fin d\'abord');
  assert.equal(r.filter(function(x){ return /SaguenayLacSaintJean/.test(x.layer); }).length, 1, 'même partenaire, même année : seule la résolution la plus fine');
  for (var i = 1; i < r.length; i++) assert.ok(r[i - 1].year >= r[i].year, 'années décroissantes');
  assert.equal(r[0].partner, 'Saguenay Lac Saint Jean');
  // 13741 (Montérégie) : GéoMont 2023 est le seul candidat ouvert dont le rectangle touche le bloc ; les couches 2020 de la Montérégie sont écartées
  var mont = B.rankOrtho(c, [-72.947, 45.647, -72.940, 45.653]);
  assert.ok(mont.some(function(x){ return x.src.id === 'geomont' && x.year === 2023; }) && !mont.some(function(x){ return /Monteregie/.test(x.raw); }));
  assert.ok(B.rankOrtho(c, [-73.0, 49.9, -72.9, 50.0]).every(function(x){ return x.src.id !== 'geomont'; }), 'hors du rectangle de GéoMont');
  assert.equal(B.orthoLabel(r[0]), 'Orthophoto 2025 · 10 cm');
  assert.equal(B.orthoSub(r[0]), 'Saguenay Lac Saint Jean · Gouvernement du Québec · CC BY 4.0');
  assert.ok(/GéoMont/.test(B.orthoCredit(c[c.length - 1])) && /CC BY 4\.0/.test(B.orthoCredit(r[0])));
  assert.equal(B.parseWmsLayers('<Layer><Title>x</Title></Layer>').length, 0);
});
ok('orthophotos v0.7.6 : couverture (image vide = hors couverture), plan de téléchargement plafonné à 8 192 px, PNG ou JPEG', function(){
  var n = 16 * 16, px = new Uint8ClampedArray(n * 4), i;
  assert.equal(B.rgbaCoverage(px), 0, 'tout transparent');
  for (i = 0; i < n; i++) { px[i * 4] = 40 + (i % 7) * 9; px[i * 4 + 1] = 90; px[i * 4 + 2] = 60 + (i % 5); px[i * 4 + 3] = 255; }
  assert.equal(B.rgbaCoverage(px), 1, 'tout opaque');
  for (i = 0; i < n / 2; i++) px[i * 4 + 3] = 0;
  near(B.rgbaCoverage(px), 0.5, 1e-9);
  for (i = 0; i < n; i++) { px[i * 4] = 255; px[i * 4 + 1] = 255; px[i * 4 + 2] = 255; px[i * 4 + 3] = 255; }
  assert.equal(B.rgbaCoverage(px), 0, 'image blanche uniforme : pas de donnée');
  // 600 × 600 m : 20 cm = 5 px/m = 3 000 px (une dalle de GéoMont) ; 10 cm = 10 px/m = 6 000 px en 3 × 3 dalles de 2 000 px
  var a = B.orthoPlan(600, 600, 20, 8192, 3000), b = B.orthoPlan(600, 600, 10, 8192, 2000);
  assert.deepEqual([a.nw, a.nh, a.nx, a.ny, a.capped], [3000, 3000, 1, 1, false]);
  assert.deepEqual([b.nw, b.nh, b.nx, b.ny, b.capped], [6000, 6000, 3, 3, false]);
  // 1 500 m à 10 cm = 15 000 px demandés : plafonné à 8 192 px (5,46 px/m)
  var c = B.orthoPlan(1500, 900, 10, 8192, 2000);
  assert.deepEqual([c.nw, c.nh, c.nx, c.ny, c.capped], [8192, 4915, 5, 3, true]);
  assert.equal(B.orthoPlan(10, 10, 20).nw, 64, 'plancher de 64 px');
  assert.ok(B.tryPng(3000, 3000) && !B.tryPng(6000, 6000), 'PNG tenté seulement jusqu\'à 12 M de pixels');
  assert.ok(B.keepPng(24.9e6) && !B.keepPng(25.1e6), 'PNG gardé jusqu\'à 25 Mo');
  assert.equal(B.ORTHO.JPEG_Q, 0.98);
  var u = B.orthoUrl(B.rankOrtho(B.orthoCandidates([{ name: 'Orthomosaique_2025_2025_Partenariat_X_10cm_RVB', bbox: [-80, 40, -60, 60] }]), [-71, 48, -70, 49])[0], [-7900000, 6200000, -7899000.123, 6201000], 512, 512);
  assert.ok(/format=image\/png&transparent=true$/.test(u) && /crs=EPSG:3857/.test(u) && /bbox=-7900000\.00,6200000\.00,-7899000\.12,6201000\.00/.test(u));
});

ok('v0.7.7 : image.label, images[] (les autres options, sans doublon) et validation', function(){
  var opts = [{ key: 0, label: 'Orthophoto 2025 · 10 cm', attribution: 'A', dataUrl: 'data:image/png;base64,AA' }, { key: 1, label: 'Orthophoto 2020 · 20 cm', attribution: 'B', dataUrl: 'data:image/jpeg;base64,BB' },
    { key: 'esri', label: B.ESRI_LABEL, attribution: 'Esri World Imagery', dataUrl: 'data:image/jpeg;base64,CC' }, { key: 2, label: 'pas prête', attribution: 'D', dataUrl: null }];
  var off = B.imageSet(opts, 0, false);
  assert.deepEqual(off.image, { dataUrl: 'data:image/png;base64,AA', attribution: 'A', label: 'Orthophoto 2025 · 10 cm' });
  assert.deepEqual(off.images, [], 'case décochée : aucune image jointe');
  var on = B.imageSet(opts, 'esri', true);
  assert.equal(on.image.label, 'Satellite Esri');
  assert.deepEqual(on.images.map(function(m){ return m.label; }), ['Orthophoto 2025 · 10 cm', 'Orthophoto 2020 · 20 cm'], 'les autres, sans l\'image principale ni l\'option non prête');
  assert.ok(on.images.every(function(m){ return m.dataUrl !== on.image.dataUrl; }));
  assert.equal(B.imageSet(opts, 7, true).image, null);
  assert.equal(B.imageLabel({ year: 2025, resCm: 10 }), 'Orthophoto 2025 · 10 cm');
  var base = { frame: { lat: 46, lon: -71 }, grid: B.gridFor(60, 40, 1), mnt: new Float32Array(60 * 40), image: on.image };
  assert.equal('images' in B.buildPacket(base), false, 'sans la case : paquet inchangé (plus image.label)');
  var p = B.buildPacket(Object.assign({ images: on.images }, base));
  assert.equal(p.images.length, 2); assert.deepEqual(B.validatePacket(p), []);
  assert.ok(B.validatePacket(Object.assign({}, p, { images: [{ dataUrl: 'x', attribution: 'y' }] })).indexOf('images') >= 0);
  assert.ok(B.validatePacket(Object.assign({}, p, { image: { dataUrl: 'data:image/png;base64,AA', attribution: 'a', label: 3 } })).indexOf('image') >= 0);
});
ok('v0.7.7 : taille de l\'aperçu agrandi et navigation circulaire', function(){
  assert.deepEqual(B.previewSize(600, 400, 10, 1600), { w: 1600, h: 1067 });
  assert.deepEqual(B.previewSize(100, 100, 20, 1600), { w: 500, h: 500 }, 'jamais au-delà de la finesse native (5 px/m)');
  assert.equal(B.stepIndex(3, 2, 1), 0); assert.equal(B.stepIndex(3, 0, -1), 2); assert.equal(B.stepIndex(1, 0, 1), 0);
});
function rgba(w, h, f){ var a = new Uint8ClampedArray(w * h * 4); for (var r = 0; r < h; r++) for (var c = 0; c < w; c++) { var q = f(c, r), i = (r * w + c) * 4; a[i] = q[0]; a[i + 1] = q[1]; a[i + 2] = q[2]; a[i + 3] = 255; } return a; }
ok('v0.7.7 : image sous l\'ancien pont, même couleur des deux côtés = couloir comblé, hors couloir intact', function(){
  // bloc 100 × 100 m, 4 px/m ; axe est-ouest de -30 à 30 m, tablier de 10 m (couloir de ±7 m) rouge sur sol vert
  var w = 400, h = 400, k = 4, deck = [200, 30, 30], ground = [40, 160, 60];
  var px = rgba(w, h, function(c, r){ var x = (c + 0.5 - w / 2) / k, y = (h / 2 - r - 0.5) / k; return Math.abs(y) <= 5 && Math.abs(x) <= 32 ? deck : ground; });
  var ref = new Uint8ClampedArray(px), n = B.fillImageCorridor(px, w, h, 100, 100, [[-30, 0], [30, 0]], 10, { noise: 0 });
  assert.ok(n > 0);
  var at = function(x, y){ var i = (Math.floor(h / 2 - y * k) * w + Math.floor(x * k + w / 2)) * 4; return [px[i], px[i + 1], px[i + 2]]; };
  assert.deepEqual(at(0, 0), ground, 'centre du tablier'); assert.deepEqual(at(-20, 4), ground); assert.deepEqual(at(25, -6), ground);
  assert.deepEqual(at(0, 20), ground, 'hors couloir : intact'); assert.deepEqual(at(45, 0), ground, 'au-delà du bout : intact');
  var far = 0; for (var i = 0; i < px.length; i++) if (px[i] !== ref[i] && Math.abs((Math.floor(i / 4 / w) - h / 2 + 0.5) / k) > 11) far++;
  assert.equal(far, 0, 'rien de modifié à plus de 11 m de l\'axe');
  // bruit par défaut : écart de quelques niveaux seulement
  var px2 = rgba(w, h, function(){ return ground; }); B.fillImageCorridor(px2, w, h, 100, 100, [[-30, 0], [30, 0]], 10);
  var worst = 0; for (var j = 0; j < px2.length; j += 4) worst = Math.max(worst, Math.abs(px2[j + 1] - ground[1]));
  assert.ok(worst > 0 && worst <= 12, 'bruit léger (écart max ' + worst + ')');
});
ok('v0.7.7 : image sous l\'ancien pont, deux couleurs de rive = dégradé continu, bord adouci', function(){
  var w = 400, h = 400, k = 4, A = [20, 40, 200], Bc = [220, 200, 20];
  // eau (bleue) au sud de l'axe, herbe (jaune) au nord ; tablier gris dans le couloir
  var px = rgba(w, h, function(c, r){ var y = (h / 2 - r - 0.5) / k, x = (c + 0.5 - w / 2) / k; return Math.abs(y) <= 5 && Math.abs(x) <= 32 ? [120, 120, 120] : y < 0 ? A : Bc; });
  B.fillImageCorridor(px, w, h, 100, 100, [[-30, 0], [30, 0]], 10, { noise: 0, jitter: 0 });
  var at = function(x, y){ var i = (Math.floor(h / 2 - y * k) * w + Math.floor(x * k + w / 2)) * 4; return [px[i], px[i + 1], px[i + 2]]; };
  var prev = -1;
  for (var y = -6; y <= 6; y += 1) { var v = at(0, y)[0]; assert.ok(v >= prev, 'monotone du sud au nord à y=' + y); prev = v; }
  assert.ok(at(0, -6.5)[2] > 150 && at(0, 6.5)[0] > 150, 'près des rives : couleur de la rive');
  var mid = at(0, 0); assert.ok(mid[0] > 80 && mid[0] < 160, 'au milieu : mélange');
  assert.ok(at(0, -7.5)[0] < 80 && at(0, 7.5)[0] > 150, 'juste hors du couloir (bord adouci) : couleurs de rive');
  assert.deepEqual(at(0, -12), A); assert.deepEqual(at(0, 12), Bc);
  assert.ok(Math.abs(at(-31, 0)[0] - at(-33, 0)[0]) < 200, 'bout du tablier : pas d\'exception');
  assert.equal(B.fillImageCorridor(px, w, h, 100, 100, [[0, 0], [0, 0]], 10), 0, 'axe nul : rien');
});

// v0.7.8 : bâtiments 3D d'OpenFreeMap. Mini-encodeur MVT (protobuf) pour fabriquer une tuile d'essai.
function mvt(layers){
  var vi = function(n){ var o = []; while (n >= 128) { o.push((n % 128) | 128); n = Math.floor(n / 128); } o.push(n); return o; };
  var fld = function(f, w){ return vi(f * 8 + w); }, ld = function(f, b){ return fld(f, 2).concat(vi(b.length), b); };
  var s = function(t){ return Array.from(Buffer.from(t, 'utf8')); }, zz = function(n){ return n >= 0 ? 2 * n : -2 * n - 1; };
  var geom = function(rings){ var g = [], x = 0, y = 0; rings.forEach(function(r){
    g.push(1 | (1 << 3), zz(r[0][0] - x), zz(r[0][1] - y)); x = r[0][0]; y = r[0][1];
    g.push(2 | ((r.length - 1) << 3)); for (var i = 1; i < r.length; i++) { g.push(zz(r[i][0] - x), zz(r[i][1] - y)); x = r[i][0]; y = r[i][1]; }
    g.push(7 | (1 << 3)); }); return g; };
  var out = [];
  layers.forEach(function(L){
    var keys = [], vals = [], body = ld(1, s(L.name)), ix = function(a, v){ var i = a.indexOf(v); if (i < 0) { a.push(v); i = a.length - 1; } return i; };
    L.features.forEach(function(f){
      var tags = []; Object.keys(f.props).forEach(function(k){ tags.push(ix(keys, k), ix(vals, f.props[k])); });
      var pk = [].concat.apply([], tags.map(vi)), gm = [].concat.apply([], geom(f.rings).map(vi));
      body = body.concat(ld(2, ld(2, pk).concat(fld(3, 0), vi(f.type || 3), ld(4, gm))));
    });
    keys.forEach(function(k){ body = body.concat(ld(3, s(k))); });
    vals.forEach(function(v){ body = body.concat(ld(4, typeof v === 'string' ? ld(1, s(v)) : typeof v === 'boolean' ? fld(7, 0).concat(vi(v ? 1 : 0)) : fld(5, 0).concat(vi(v)))); });
    body = body.concat(fld(5, 0), vi(4096));
    out = out.concat(ld(3, body));
  });
  return new Uint8Array(out);
}
ok('bâtiments 3D : décodage MVT, hauteur, cour intérieure, hide_3d, repère du bloc', function(){
  var z = 14, x = 4951, y = 5775, n = Math.pow(2, z), W = 2 * Math.PI * B.R;
  var ctr = B.unmerc((x + 0.5) / n * W - W / 2, W / 2 - (y + 0.5) / n * W), blk = B.blockFromCentre(ctr[0], ctr[1], 400, 400, 0);
  var sq = function(c, r){ return [[c - r, c - r], [c + r, c - r], [c + r, c + r], [c - r, c + r]]; };
  var tile = mvt([
    { name: 'water', features: [{ props: { class: 'river' }, rings: [sq(1000, 50)] }] },
    { name: 'building', features: [
      { props: { render_height: 24, render_min_height: 0 }, rings: [sq(2048, 40), sq(2048, 10).reverse()] },
      { props: { render_height: 30, render_min_height: 9, hide_3d: false }, rings: [sq(2148, 8)] },
      { props: { render_height: 40, hide_3d: true }, rings: [sq(1948, 8)] },
      { props: { render_height: 6 }, rings: [sq(3800, 20)] }                     // hors du bloc de 400 m
    ] }
  ]);
  var T = B.decodeTile(tile);
  assert.deepEqual(Object.keys(T).sort(), ['building', 'water']);
  assert.equal(T.building.features.length, 4); assert.equal(T.building.features[1].props.render_min_height, 9);
  assert.equal(T.building.features[2].props.hide_3d, true);
  assert.deepEqual(T.building.features[0].rings[0][0], [2008, 2008]);
  assert.deepEqual(Object.keys(B.decodeTile(tile, 'building')), ['building'], 'only : une seule couche');
  var L = B.buildingsFromTile(tile, { z: z, x: x, y: y }, blk);
  assert.equal(L.length, 2, 'hide_3d et hors bloc écartés');
  assert.equal(L[0].height, 24); assert.equal(L[0].minHeight, undefined); assert.equal(L[1].minHeight, 9);
  assert.equal(L[0].holes.length, 1, 'cour intérieure');
  var area = function(r){ var s = 0; for (var i = 0; i < r.length; i++) { var a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
  assert.ok(area(L[0].polygon) > 0 && area(L[0].holes[0]) < 0, 'extérieur antihoraire, cour horaire (repère y vers le nord)');
  // 80 unités de tuile de côté : 80 / 4096 × (2πR / 2^14) m Mercator, ÷ k pour des mètres au sol
  var side = 80 / 4096 * W / n / blk.F.k, xs = L[0].polygon.map(function(p){ return p[0]; });
  near(Math.max.apply(null, xs) - Math.min.apply(null, xs), side, 0.05);
  near(xs.reduce(function(a, b){ return a + b; }, 0) / 4, 0, 0.6, 'centré sur la tuile, donc sur le bloc');
  // le second bâtiment est au sud-est du premier (y de tuile vers le bas)
  assert.ok(L[1].polygon[0][0] > 0 && L[1].polygon[0][1] < 0);
  // bloc tourné de 90° (sens horaire) : x du bloc = vers le sud, y = vers l'est
  var L90 = B.buildingsFromTile(tile, { z: z, x: x, y: y }, B.blockFromCentre(ctr[0], ctr[1], 400, 400, 90));
  assert.ok(L90[1].polygon[0][0] > 0 && L90[1].polygon[0][1] > 0, 'repère du bloc incliné');
  var pk = B.buildPacket({ frame: blk.F, grid: { cols: 2, rows: 2, cell: 1, x0: 0, y0: 1 }, mnt: new Float32Array(4), zones: [], buildings: L });
  assert.equal(pk.buildings.length, 2);
  assert.equal(B.buildPacket({ frame: blk.F, grid: { cols: 2, rows: 2, cell: 1, x0: 0, y0: 1 }, mnt: new Float32Array(4), zones: [] }).buildings, undefined);
});
ok('bâtiments 3D : découpe au bord d\'une tuile, tuiles du bloc, plafond', function(){
  var c = B.clipRing([[-10, -10], [10, -10], [10, 10], [-10, 10]], [0, -5, 100, 100]);
  var xs = c.map(function(p){ return p[0]; }), ys = c.map(function(p){ return p[1]; });
  assert.equal(Math.min.apply(null, xs), 0); assert.equal(Math.min.apply(null, ys), -5); assert.equal(Math.max.apply(null, xs), 10);
  assert.equal(B.clipRing([[200, 200], [210, 200], [210, 210]], [0, 0, 100, 100]).length, 0);
  var blk = B.blockFromCentre(46.8139, -71.208, 600, 600, 0), t = B.tilesFor(blk, 14);
  assert.deepEqual(t.map(function(q){ return q.x + '/' + q.y; }), ['4951/5774', '4951/5775']);
  assert.equal(B.tilesFor(B.blockFromCentre(46.8139, -71.208, 3000, 3000, 0), 14).length >= 4, true);
  var saved = B.MAX_BUILDINGS; B.MAX_BUILDINGS = 2;
  var m = B.mergeBuildings([[{ polygon: [[0, 0], [1, 0], [1, 1]], height: 5 }, { polygon: [[0, 0], [9, 0], [9, 9]], height: 5 }], [{ polygon: [[0, 0], [4, 0], [4, 4]], height: 5 }]]);
  B.MAX_BUILDINGS = saved;
  assert.deepEqual(m.map(function(b){ return b.polygon[1][0]; }), [9, 4], 'les plus grands d\'abord');
});

console.log(n + ' essais Bloc 3D : ok');
