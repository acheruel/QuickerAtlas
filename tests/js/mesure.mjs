// Tests des calculs des mesures de la carte (js/mesure.js, v0.7.9) : distances et superficies sur l'ellipsoïde
// WGS 84, formats affichés et coordonnées copiées. Lancé par tests/test_js.py (node tests/js/mesure.mjs).
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
var require = createRequire(import.meta.url);
var M = require('../../js/mesure.js');
var n = 0;
function ok(name, fn){ fn(); n++; console.log('ok  ' + name); }
var near = function(a, b, tol, msg){ assert.ok(Math.abs(a - b) <= tol, (msg || '') + ' ' + a + ' ≠ ' + b + ' (± ' + tol + ')'); };

ok('mètres par degré à 46° N (valeurs de référence WGS 84)', function(){
  var k = M.mPerDeg(46);
  near(k[0], 111151.3, 1);          // 1° de latitude
  near(k[1], 77463.3, 1);           // 1° de longitude : π a cos φ / (180 √(1 − e² sin² φ))
});
ok('distance : 1 km vers le nord et vers l\'est, segments courts', function(){
  var k = M.mPerDeg(45.65);
  near(M.dist([45.65, -72.94], [45.65 + 1000 / k[0], -72.94]), 1000, 0.01);
  near(M.dist([45.65, -72.94], [45.65, -72.94 + 1000 / k[1]]), 1000, 0.01);
  near(M.dist([45.65, -72.94], [45.65, -72.94]), 0, 1e-9);
});
ok('distance : Montréal–Québec ≈ 233 km à vol d’oiseau', function(){
  // à vol d'oiseau, du centre-ville de Montréal à celui de Québec : ≈ 233 km (référence Vincenty 233,3 km)
  near(M.dist([45.5017, -73.5673], [46.8139, -71.2080]) / 1000, 233.3, 0.5);
});
ok('longueur d\'une ligne brisée et périmètre fermé', function(){
  var k = M.mPerDeg(46), p = [[46, -72], [46 + 300 / k[0], -72], [46 + 300 / k[0], -72 + 400 / k[1]]];
  near(M.pathLength(p), 700, 0.05);
  near(M.pathLength(p, true), 1200, 0.1);         // + hypoténuse de 500 m
  assert.equal(M.pathLength([[46, -72]]), 0);
});
ok('superficie : carré de 100 m, rectangle de 1 km × 2 km, triangle, sens indifférent', function(){
  var k = M.mPerDeg(46.8), la = 46.8, lo = -71.2, dy = 100 / k[0], dx = 100 / k[1];
  var sq = [[la, lo], [la + dy, lo], [la + dy, lo + dx], [la, lo + dx]];
  near(M.area(sq), 10000, 0.5);
  near(M.area(sq.slice().reverse()), 10000, 0.5);
  var r = [[la, lo], [la + 2000 / k[0], lo], [la + 2000 / k[0], lo + 1000 / k[1]], [la, lo + 1000 / k[1]]];
  near(M.area(r) / 1e6, 2, 0.001);
  near(M.area([[la, lo], [la + dy, lo], [la, lo + dx]]), 5000, 0.5);
  assert.equal(M.area([[la, lo], [la + dy, lo]]), 0);
});
ok('formats : mètres d\'abord, km, ha et km² entre parenthèses', function(){
  var sp = function(s){ return s.replace(/[  ]/g, ' '); };
  assert.equal(sp(M.fmtDist(12.34)), '12,3 m');
  assert.equal(sp(M.fmtDist(523.4)), '523 m');
  assert.equal(sp(M.fmtDist(12345.6)), '12 346 m (12,35 km)');
  assert.equal(sp(M.fmtArea(56.78)), '56,8 m²');
  assert.equal(sp(M.fmtArea(4567)), '4 567 m²');
  assert.equal(sp(M.fmtArea(45678)), '45 678 m² (4,57 ha)');
  assert.equal(sp(M.fmtArea(2.5e6)), '2 500 000 m² (2,50 km²)');
});
ok('coordonnées copiées : point décimal, 6 décimales (comme Google Maps)', function(){
  assert.equal(M.fmtCoord(45.6496411, -72.9433289), '45.649641, -72.943329');
});
console.log(n + ' essais réussis');
