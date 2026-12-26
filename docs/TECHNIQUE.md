# QuickerAtlas — documentation technique (données, ETL, couches)

Copie modernisée et enrichie de l'[inventaire des structures](https://www.transports.gouv.qc.ca/fr/projets-infrastructures/structures/Pages/inventaires-structures.aspx)
du ministère des Transports et de la Mobilité durable du Québec : base SQLite consolidée et visualiseur cartographique.
Historique des versions et des décisions : [docs/rapports/](rapports/) (le plan de match initial, les prototypes et les
anciennes versions du visualiseur ont été retirés du dépôt en v0.6.8 : ils restent dans l'historique git).

## Mise à jour des données

```bash
pip install -r requirements.txt
python -m etl update            # toutes les sources (~2 min), consolidation, export web, couches de la carte
python -m etl update --only wfs # une source
python -m etl update --no-fetch # reconsolider sans télécharger
python -m etl report            # rapport de jointure
python -m etl export            # régénère data/structures.js et data/details.js
python -m etl couches [--no-fetch]  # régénère seulement les couches (RTSS, rail, géotechnique, débits, repères km, villes…)
python -m etl fiches --limit 50  # (optionnel) crawl des fiches HTML, ~1 req/s — inutile en temps normal
python -m pytest -q tests
```

### Extraction automatique (v0.6.8) : toutes les 2 semaines, sur le PC de l'auteur

`outils\planifier-extraction.cmd` (double-clic) enregistre la tâche Windows « QuickerAtlas - extraction » : toutes les
2 semaines, le même jour de la semaine que le jour de l'installation (première fois le 2026-11-03), à 12 h 15 (rattrapée au
rallumage si le PC était éteint), et la lance une première fois tout de suite. La tâche exécute `outils\extraction.ps1` :
`git pull` (branche `main`, sans modification locale) → `python -m etl update` → `python -m pytest` → commit des seuls
fichiers `data/` et `etl/donnees/` (v0.7.9 : grilles versionnées que l'ETL redate ; laissées non validées, elles bloquaient
l'extraction suivante, comme le 2026-11-30) → `git push` (Pages à jour ~1 min plus tard). Tests en échec : rien n'est publié. Journal :
`data\raw\extraction-AAAA-MM-JJ.log`. Changer l'heure : relancer le script avec `-Heure 18:30` ; arrêter :
`Unregister-ScheduledTask "QuickerAtlas - extraction"`.

Pourquoi pas GitHub Actions ou une session infonuagique : les serveurs du MTMD (outil APEX, OData,
transports.gouv.qc.ca) et Québec 511 répondent 403 aux adresses de centres de données (vérifié le 2026-11-03 ; seul
le WFS `ws.mapserver.transports.gouv.qc.ca` répond). Il faut une connexion résidentielle. `requirements.txt` inclut
`scipy` (masque du territoire de la couche sismique).

## Sources

| Source | Table | Accès |
|---|---|---|
| [WFS « Structure »](https://donneesquebec.ca/recherche/dataset/structure) (Données Québec, CC-BY 4.0) | `wfs_structure` | 1 requête CSV |
| Liste de l'outil *Inventaire et inspection des structures* (Oracle APEX) | `apex_structure` | POST de recherche + pages de 500 lignes, ×3 (sans filtre, limitation de hauteur, limitation de poids) |
| Répertoire des hauteurs libres (service OData) | `hauteur_libre` | 1 requête JSON |
| Coordonnées GPS (CSV de l'outil APEX) | `gps_point` | 1 requête |
| [Service OData du MTMD](https://ws.diffusion.transports.gouv.qc.ca/odata/$metadata) `Structures_StructuresTabBord` | `structure_detail` | 1 requête JSON (67 champs : dimensions complètes, biais, DJMA, % camion, classes de route, inspections) |
| OData `LimitesDeCharge` | `limite_poids` | 1 requête (panneaux et tonnages par classe de véhicule) |
| OData `HauteurLibreDetail` | `hauteur_libre_detail` | 1 requête (hauteurs mesurées en 5 points par direction) |

Toutes les requêtes passent par `etl/net.py` (User-Agent identifié, ≥ 1 s entre deux requêtes vers un même hôte).
La table consolidée est `structure`.

### Journal des changements (P5)

À chaque `python -m etl update`, `merge.journaliser` compare le nouvel état au précédent et écrit les écarts dans
`changement` : ajouts et retraits de structures, ICG, IAS (fermetures), limitations, travaux prévus, type, réseau,
hauteur libre, ainsi que la date de **dernière inspection générale** (champ suivi de `structure_detail`, comparé avant
remplacement). Chaque consolidation est inscrite dans `source_run` (`source = 'consolidation'`, nombre d'écarts en note).
`build.export_journal` en tire `data/journal.js` (730 derniers jours), lu par l'onglet « Quoi de neuf » et le filtre
« Suivi » du visualiseur. Le run complet prend ~1 min (+ ~45 s pour les couches) : aucune mise à jour incrémentale
n'est nécessaire.

### Couches de la carte (chargées à la demande)

| Couche | Module | Fichier | Source (WFS du MTMD, Données Québec, CC-BY 4.0) |
|---|---|---|---|
| Réseau routier RTSS (par classe) | `etl/reseaux.py` | `data/couche-rtss.js` (~0,9 Mo) | `ms:bgr_v_sous_route_res_sup_act` |
| Réseau ferroviaire (par usage / état) | `etl/reseaux.py` | `data/couche-rail.js` (~0,3 Mo) | `ms:reseau_chfer_qc` |
| Sondages géotechniques (+ BDG) | `etl/geotech.py` | `data/couche-geotech.js` (~1,1 Mo) | `ms:site_inv_geotech_p`, `ms:site_inv_geotech_bdg_p` |
| Débits de circulation sur / sous chaque structure, 2016–2025 | `etl/debits.py` | `data/debits.js` (~1,5 Mo) | `ms:circulation_routier` |
| Débits de circulation sur tout le réseau (v0.6.8, désactivée par défaut) : les ≈ 7 900 sections de trafic, colorées selon le DJMA le plus récent avec les classes de la carte des débits du MTMD (légende du WMS `circulation_routier` : 1–4 999, 5 000–9 999, 10 000–24 999, 25 000–49 999, 50 000–99 999, 100 000 et +), teintes du MTMD à clarté ajustée (ΔE ≥ 15 en deutéranopie et protanopie, contre 9 pour la palette du MTMD), épaisseur croissante, liseré foncé ; DJMA écrit sur la plus longue partie de chaque section dès le zoom 11 (étiquettes qui se chevauchent omises, gros débits d'abord) ; v0.6.9 : même trait quelle que soit l'année du DJMA (avant : tirets pour une année antérieure ; l'année reste dans l'infobulle) ; gris pointillé = non disponible (≈ 3 300 sections, surtout des bretelles) ; infobulle compacte (v0.6.9, ≈ 236 px) : DJMA et année, DJME · DJMH · % camions, début → fin (coupé par « … ») | `etl/trafic.py` (lit le GeoJSON de `etl/debits.py`, sans la base) | `data/couche-trafic.js` (~1,6 Mo) | `ms:circulation_routier` |
| Ponceaux et drainage (v0.7.9, désactivée par défaut) : ≈ 63 400 ponceaux transversaux et tuyaux de raccordement au fossé de 30 cm à 3 m (les « petits ponceaux » de la carte IGO « Transports Québec », hors inventaire des structures) ; rien sous le zoom 9, losanges violets jusqu'au zoom 15, puis la conduite tracée (trait plein = transversal, tireté = raccordement ; épaisseur selon le diamètre) ; index en grille de 0,05° ; bulle : type, forme et matériau, diamètre ou largeur × hauteur, longueur, années, RTSS et chaînage, classe de route | `etl/ponceaux.py` | `data/couche-ponceaux.js` (~4 Mo) | `ms:iit_v_drang_condu_permn_ligne` (jeu « Élément de drainage ») |
| Repères kilométriques sur la carte (v0.6.8, désactivée par défaut) : ≈ 13 600 panneaux routiers ; carré vert, puis panneau vert avec la valeur du km dès le zoom 12 (panneaux qui se chevauchent : carré seul), sous les débits ; infobulle : km, route, sens | `etl/reperes.py` | `data/couche-reperes.js` (~0,5 Mo) | `ms:repere_km` |
| Repère kilométrique de chaque structure (v0.6.8, pas une couche de la carte : ligne « Repère km » de la fiche) : repère le plus proche (< 2,5 km) sur la même route — voie portée par n° (« Autoroute 20 Est » : sens Est d'abord) ou par nom (routes locales), sinon route franchie — ou les deux repères qui l'encadrent, avec le km estimé par interpolation ; bretelles exclues ; ≈ 3 460 structures sur 11 700 (les repères couvrent surtout les autoroutes) | `etl/reperes.py` | `data/reperes.js` (~130 Ko) | `ms:repere_km` (jeu « Repère kilométrique ») |
| Structures routières de la Ville de Montréal (édition 2021, avec ICG de la Ville) | `etl/villes.py` | `data/couche-mtl.js` (~0,3 Mo) + table `ouvrage_ville` | Données ouvertes de la Ville de Montréal, « Inventaire des actifs de voirie – Structures routières » (CC-BY 4.0) |
| Ouvrages routiers de la Ville de Sherbrooke | `etl/villes.py` | `data/couche-sherbrooke.js` (~3 Ko) + table `ouvrage_ville` | Données ouvertes de la Ville de Sherbrooke, « Ouvrages routiers » (CC-BY 4.0) |
| Ponts ferroviaires (v0.5.6) : 1 314 ponts (CN 628, CPKC 268, autres 418), longueur de la géométrie, nom OSM s'il existe | `etl/reseaux.py` | champ `ponts` de `data/couche-rail.js` (+58 Ko) | `ms:reseau_chfer_qc` (`typstruc`) ; noms : OpenStreetMap (ODbL) |
| Autres ponts hors MTMD (v0.5.6 ; « ponts forestiers » jusqu’à la v0.6.1) : 4 812 points à plus de 30 m d'un ouvrage du MTMD | `etl/forestiers.py` | `data/couche-forestiers.js` (~0,2 Mo) | AQréseau+ (MRNF), couches « Pont ouvert / inconnu / fermé » (CC-BY 4.0) ; requêtes par `curl` (le serveur coupe `requests`) |
| Aléa sismique (v0.6.1) : PGA classe C 2 %/50 ans (image, tout le Québec) + classes de site du Québec (image, couche séparée) + microzonage de Montréal 2023 au-dessus (prioritaire) ; les trois images sont transparentes sur l'eau (masque GRHQ `etl/donnees/eau_qc.png`) ; valeurs par ouvrage, 5 classes × 2/5/10 % × 11 mesures ; classe de site estimée par ouvrage | `etl/sismique.py` | `data/couche-sismique.js`, `data/sismique/*.png`, `data/sismique/s-XX.js` (120 lots, ~80 Ko chacun, 9,8 Mo en tout), `data/classes-site.js` (11 401 ouvrages, dont 1 512 classés par la grille de Montréal, 0,15 Mo) ; grilles versionnées `etl/donnees/classes_site_qc.{png,json}`, `classes_site_mtl.json`, `eau_qc.png` | Grille officielle CanSHM6, CGC Dossier public 8950 (Licence du gouvernement ouvert – Canada), lue par requêtes HTTP partielles (~58 Mo sur 232) ; classes : tableau 3 de Rosset et al. 2025 (Geotechnics 5(2):24, CC BY 4.0) appliqué aux dépôts de surface du SIGEOM (MRNF, CC BY 4.0, WMS, maille ≈ 220 m) ; Montréal : Rosset et al. 2023 (Geosciences 13(9):256, CC BY 4.0) ; eau : GRHQ simple (MRNF, WMS) |
| Cours d'eau (v0.5.6, activée par défaut) | — | tuiles WMS, rien à héberger | GRHQ simple (MRNF) |
| Zones de dégel (v0.6.5) : zones 1, 2 et 3 et dates officielles de la dernière période de dégel ; contours simplifiés (Douglas-Peucker 150 m, îlots < 0,5 km² omis, 1e-4 degré) ; canevas propre sous les réseaux, non cliquable ; une seule couche à la fois parmi PGA, classes de site et dégel | `etl/degel.py` | `data/couche-degel.js` (~0,16 Mo) | WFS du MTMD `ms:zone_degel` (jeu « Zone de dégel » de Données Québec, CC BY 4.0) |
| Caméras de circulation (v0.6.7, désactivée par défaut) : 680 caméras (position, n°, description, route, région, pont) ; pictogramme de caméra dans le canevas commun, au-dessus des structures ; survol : boucle vidéo MP4 des dernières images, lue en direct sur Québec 511 (`camera.ashx?id=…&format=mp4`), à défaut l'image fixe (`Images/Cameras/<Ville>/cam/<n°>.jpg`, où Québec 511 met son image « non disponible »), à défaut le même message en texte ; clic : carte de Québec 511 centrée au même endroit (`Default.aspx?lat=…&lng=…&zoom=16`) ; v0.6.8 : clic = page officielle de la caméra (`FenetreVideo.html?id=…`, adresse du champ `URL_FLUX_DONNEE` des données ouvertes ; l'ETL signale tout changement de cette adresse), vidéo sans réponse après 12 s = repli (v0.6.9 : sans le message « Plusieurs caméras de suite… » de la v0.6.8) ; écran tactile : fenêtre avec vidéo et liens. Rien n'est enregistré ni copié | `etl/cameras.py` | `data/couche-cameras.js` (~73 Ko) | WFS du MTMD `ms:infos_cameras` (jeu « Caméra de circulation », CC BY 4.0) ; images © Québec 511 ([conditions](https://www.quebec511.info/fr/basdepage/Utilisation.aspx)) |
| Habitats fauniques pour la fenêtre « Environnement » (v0.6.7, pas une couche de la carte) : 2 671 habitats légaux et informationnels (aires de confinement du cerf, héronnières, oiseaux aquatiques, rat musqué, habitat du poisson, HEMV…), contours simplifiés (Douglas-Peucker 12 m, 1e-5 degré, îlots < 0,05 ha omis), boîte englobante par habitat ; « Habitat du poisson (Sans publication) » : point publié gardé ; fiches Données Québec (titre, licence, date) des jeux de la fenêtre | `etl/environnement.py` | `data/couche-environnement.js` (~1,7 Mo, lu à la première ouverture de la fenêtre) | GeoServer du MRNF `Habitats_Fauniques_Pub` (WFS `/ows`, CC BY 4.0) : refuse les requêtes de navigateur (403 avec en-tête Origin), d'où le précalcul ; urllib (le serveur coupe `requests`) |

Lignes simplifiées (Douglas-Peucker, 10 m) et encodées en entiers delta. Les débits sont appariés par n° de route
et distance à la structure (`approx` = repli géométrique sans concordance de n°, bit 1 = portée, bit 2 = franchie), avec
deux garde-fous depuis la v0.5.2 : le DJMA de la section doit être cohérent avec celui de la fiche (facteur ≤ 8 si le n°
concorde, ≤ 3 en repli, et pas de repli sans DJMA dans la fiche) ; « Accès route 175 » ou « Chemin de desserte (A-20) »
ne désignent pas la route citée. Les classeurs .xlsx de la source ne sont plus proposés (source citée dans la fiche).
Audit v0.6.4 (`docs/rapports/2026-10-20-audit-debits.md`) : le n° d'une section est celui de son RTSS seulement (le
libellé de début nomme sa limite, une route croisée) ; une section n'est jamais à la fois portée et franchie ; un n°
commun aux deux voies désigne la portée ; bretelles, raccordements, échangeurs et voies de service ne reçoivent pas les
débits de l'autoroute voisine ; parmi les sections portées retenues, la plus cohérente avec le DJMA de la fiche est
affichée, avec une note quand elle diffère de la fiche (souvent : un sens dans la fiche, deux sens dans la section).
Les ouvrages des villes situés à moins de 30 m d'une structure du MTMD de même famille sont marqués `doublon` : le
visualiseur ne les compte qu'une fois, sous leur n° du MTMD. Le RSSCE (réseau stratégique en soutien
au commerce extérieur) n'est publié nulle part en données ouvertes : depuis la v0.5.5, la couche « RSSCE estimé » est
tirée de `couche-rtss.js` (bit 1 du champ `flag`, `reseaux.drapeau_rssce`) = autoroutes et leurs bretelles + routes
nationales 117, 175, 173, 133 et 185, soit ≈ 8 100 km de chaussées (officiel : 8 046 à 8 104 km selon les bilans).

| Ponts remarquables (v0.6.3 ; v0.6.5 : infobox des articles anglais et français — construction début/fin, mise en service, longueur, portée, largeur, hauteur, dégagement, travées, piles, voies, conception, constructeur, débit, péage, coût ; textes français préférés, textes anglais signalés `txtEn` ; introduction entière en français et, si elle est au moins 1,6 fois plus longue, en anglais (`resumeEn`) ; 3 photos Flickr CC choisies à la main (`PHOTOS_EXTERNES`, trouvées par Openverse) ; clic sur la photo → article Wikipédia ; v0.6.4 : infobulle et fiche à droite comme le MTMD, case dans le panneau des filtres, lien Wikipédia seul — français, sinon anglais —, photos de secours : image Wikidata P18, catégorie Commons P373, photo choisie à la main, recherche Commons géolocalisée à 30 km ou fichier à 600 m dont le titre reprend le nom du pont et « bridge » ; sinon vue aérienne Esri) : 179 ponts du Canada hors inventaire du MTMD (étoiles, hors filtres et statistiques) + lien Wikipédia pour 159 ouvrages du MTMD (même nom à ≤ 3 km, ponts jumeaux compris ; un échangeur ou un tunnel ne se lie pas à l'article d'un pont ; v0.7.0 : photo de l'article — fr, sinon en, sinon Wikidata P18 — dans `mtmd[n°].img`, 108 articles sur 139, fiches « ponts remarquables » du MTMD) | `etl/wikiponts.py` | `data/couche-wikiponts.js` (~0,18 Mo) | Wikipédia anglais « List of bridges in Canada » (tableaux + liste par province), API Wikipédia (en, fr : coordonnées, image libre, résumé), Wikidata (CC0 : type, longueur, portée, ouverture, matériau, obstacle, conception, propriétaire, patrimoine, identifiant Structurae P454 ; requête SPARQL des ponts de la boîte du Québec pour l'appariement), Wikimedia Commons (auteur et licence de chaque image). Structurae : liens seulement (site fermé aux robots, droits réservés) |

## Constats de jointure (2026-10-11)

- **WFS 11 701 vs outil public 9 880** : toutes les structures de l'outil sont dans le WFS. Les 1 821 en plus sont
  surtout des ponceaux d'ouverture 3–4,5 m (l'outil ne publie que ≥ 4,5 m) et des structures d'autres responsables
  (EFA sous bail, municipalités, « autre ») ou des stations de pompage. Champ `in_apex` pour les distinguer.
- **ICG / IAS** : totaux identiques à ceux affichés par l'outil.
- **Hauteurs libres** : le « numéro de référence » est le n° de structure complet (suffixe compris, ex. `14240FA`) ;
  1 113 / 1 246 références jointes, les autres sont des ouvrages hors MTMD (pont Victoria, viaducs du CN…).
  Les hauteurs ≥ 10 m (valeurs « sans limite ») sont ignorées pour `hauteur_libre_min_m`.
- **GPS.csv** (sans identifiant) : 9 264 / 9 264 points joints par coordonnées exactes → `limite_charge`.
- **Fiches détaillées** : le service OData qui alimente l'outil fournit les mêmes champs que les ~9 900 fiches HTML
  en une requête (2 s) ; le crawl HTML (`etl/apex_fiche.py`) reste disponible mais n'est plus nécessaire.
  DJMA de 1 = « ND » dans les fiches → traité comme non disponible.
- **Panneaux de poids** : `28t* 44t** 58t***` = véhicule routier / ensemble de 2 unités / de plus de 2 unités
  (notes explicatives du répertoire des limitations de poids).

## Visualiseur

`QuickerAtlas-vX.Y.Z-AAAA-MM-JJ.html` à la racine (v0.6.8 ; avant : `QuickerAtlasOA-v…`, et `PontsQC-v…` avant la v0.5.1 ; un seul fichier versionné, les précédents sont dans l'historique git ; thème QuickerBridge, Leaflet + fonds Esri, sans clé d'API).
Charge `data/structures.js` (~2 Mo, format compact décrit dans `etl/build.py`) et `data/details.js` (fiche détaillée, ~2,6 Mo) par `<script src>`,
puis `data/debits.js`, `data/reperes.js` (v0.6.8) et `data/journal.js`, et à la demande les couches ci-dessus (les ouvrages des villes avec la case
« Inclure les ouvrages des villes ») : s'ouvre directement en `file://` (double-clic) ou via `python -m http.server` à la racine.
**En ligne** : <https://acheruel.github.io/QuickerAtlas/> (GitHub Pages, branche `main`, racine). Depuis la v0.6.0,
`index.html` **est** le visualiseur (copie à l'identique du fichier versionné, refaite à chaque publication :
`cp QuickerAtlas-vX.Y.Z-AAAA-MM-JJ.html index.html`) : l'adresse publique reste la racine du site, sans redirection
vers le nom de fichier versionné ; `.nojekyll` désactive Jekyll. Le site n'a besoin que
des HTML, de `sw.js`, de `js/` et de `data/` (sans `raw/` ni `ponts.sqlite`, exclus par `.gitignore`).

**Modules à la demande** (v0.5.6) : `js/hydro.js` (fenêtre « Cours d'eau au pont »), `js/sismique.js` (fenêtre « Aléa
sismique »), `js/environnement.js` (v0.6.7, fenêtre « Environnement »), `js/climat.js` (« Climat futur », v0.7.0,
officiel en v0.7.1) et, depuis la v0.6.0, `js/lidar.js` (« Profil LiDAR »,
contrat `window.QA_MOD.lidar.open(o)`) ne sont chargés qu'à la première ouverture. Contrat : `window.QA_MOD[clé].render(o, body, ctx)` ; la page leur
prête `window.QA` (échappement, formats, `fetchT` borné dans le temps corps compris, `loadScript`, `distM`, `det`).

**Point quelconque de la carte** (v0.7.9) : un clic sur un endroit vide pose une épingle et ouvre la bulle « Point
choisi » (coordonnées à copier, ouvrage le plus proche, outils). Les modules reçoivent alors un point au lieu d'une
structure : `{ pt: true, num: 'P<lat>,<lon>' (clé de cache unique), nom: 'Point <lat>, <lon>', lat, lon, ref: n° de
l'ouvrage le plus proche, refD: sa distance en m }`. `js/sismique.js` (aléa précalculé par ouvrage) montre les valeurs
de `ref` (proposé jusqu'à 25 km) sans classe de site estimée ; `js/bloc3d.js` centre le bloc sur le point, sans
structure dans le paquet ni retrait de pont par défaut. Un clic qui touche un objet du canevas commun est marqué par
un ajout à `L.Canvas.prototype._fireEvent` (`e._qaHit`) pour ne pas ouvrir la bulle en plus ; le clic qui ferme une
bulle ou le menu, et le double-clic (zoom), n'ouvrent rien.

**Clic droit et mesures** (v0.7.9) : menu à la manière de Google Maps (coordonnées copiées au clic, au format
`45.649641, -72.943329` ; outils à ce point ; mesurer une distance ou une superficie ; Google Maps ; effacer les
mesures). `js/mesure.js` (contrat `QA_MOD.mesure.start(map, 'distance' | 'surface', latlng)`, `finish`, `clearAll`,
`count`, `busy`) est chargé à la première mesure ; ses calculs (ellipsoïde WGS 84 dans un plan local : rayons de
courbure à la latitude moyenne) sont testés par `tests/js/mesure.mjs`. Pendant un tracé, tous les clics de la carte
vont à la mesure (structures comprises).

**Fiche** (v0.7.9) : RTSS et chaînage, centre de services, structure déficiente (état / fonction) viennent du WFS
« Structure » (le même jeu que la couche des structures de la carte IGO), clé `wfs` de `data/details.js`
(`{cols, cs, data: {n°: [rtss, chDebut, chFin, cs, defEtat, defFonct]}}`), pour toutes les structures du MTMD.

**Export 3D vers BridgeSketch 3D** (v0.8.0 : fiche du MTMD et pont jumeau joints au paquet, `structureRecord`, `twinOf` et `corridors` de `js/bloc3d-calc.js` ; v0.7.8 : bâtiments 3D d'OpenFreeMap joints au paquet ; v0.7.7 : visionneuse des images, `images[]` facultatif du paquet, image refaite sous l'ancien pont ; v0.7.2 ; onglet « Export 3D » en v0.7.4 ; depuis v0.7.5 : dernier choix du menu « Exporter », bloc droit ou incliné (`C.blockFromCentre`, repère tourné `F.rot`), image en dalles jusqu'à 4 096 px, plus aucune route détectée (le masque CanVec n'oriente que l'axe du pont), envoi vers une fenêtre BridgeSketch 3D déjà ouverte par `BroadcastChannel('bs3d-terrain-link')` ou vers une nouvelle) : v0.7.6 : image du site au choix parmi les orthophotos ouvertes du Québec (WMS Imagerie du MERN, capacités lues à l'ouverture ; GéoMont 2023), les 3 plus récentes qui couvrent vraiment le bloc (sonde de 320 px, 97 % de pixels opaques), à la finesse native (plafond 8 192 px, dalles de 2 000 px), PNG sans perte jusqu'à 25 Mo sinon JPEG 0,98 ; Esri reste le repli et l'image de détection des zones (`C.orthoCandidates`, `C.rankOrtho`, `C.orthoPlan`, `findOrtho`, `loadOrtho`).
`js/bloc3d.js` (interface : sa propre carte satellite Leaflet dans `#view-export3d`, volet à droite, barre d'outils sur la
carte), `js/bloc3d-calc.js` (fonctions pures, sans DOM ni réseau, testées par `tests/js/bloc3d_calc.mjs`) et `js/lidar.js`
(GeoTIFF, WCS et Esri, exposés par `QA_MOD.lidar._geo` : `wcsBox(kind, bb, step, ms)`, `imgBox(bb, nw, nh, ms)`) sont chargés
à la première ouverture de l'onglet (ou du bouton « Export 3D » d'une fiche). Contrat : `QA_MOD.bloc3d.show(vue, structure,
{ bs3d, center, zoom })` ; la page prête `QA.all()` (les structures, pour les ronds cliquables de la carte). Le paquet
`bs3d-terrain` v1 est décrit dans [bs3d-terrain-v1.md](bs3d-terrain-v1.md) (contrat partagé avec BridgeSketch 3D).
- **Repère** : grille locale centrée sur le bloc, x vers l'est, y vers le nord, mètres au sol (Mercator × cos φ), ligne 0 au
  nord ; pas de 1 m jusqu'à 1,5 M de cellules, sinon 2 m ; côté ≤ 1 500 m.
- **Extraction** (≈ 5 à 10 s) : MNT puis MNS du WCS de RNCan (`GridOffsets` = pas voulu en Mercator), deux requêtes espacées
  de 1 s ; export Esri sur l'emprise exacte de la grille (≤ 2 048 px) ; masque des routes = une image PNG transparente du WMS
  CanVec de RNCan (`maps.geogratis.gc.ca/wms/canvec_en`, couche `road_segment_50k`, ≈ 1 m par pixel, CORS ouvert, licence du
  gouvernement ouvert – Canada). **Plus d'OpenStreetMap depuis v0.7.4** (Overpass : 30 à 60 s, souvent en échec, et trop de
  petites zones à supprimer).
- **Détection** (`detect`, grille de 2 m, 3 m au-delà de 1 km ; ≈ 0,3 s) : peu de zones, mais justes.
  Eau = cellules planes du MNT (moins de 3 cm d'écart sur 3 × 3 m ; le MNEHR aplanit les plans d'eau) ou couleur d'eau ;
  chaque composante est étendue aux cellules voisines à la même cote (sous un tablier, sous des branches), puis gardée si elle
  est étale (moins de 8 cm d'écart) ou plus basse que ses rives d'au moins 25 cm, ou de couleur franche ; un petit plan d'eau
  (< 3 000 m²) exige en plus la couleur ou une rive de 40 cm. La cote (médiane du MNT) part dans `level`. « Cours d'eau » si la
  zone touche deux bords du bloc (ou un bord, et allongée). Forêt = canopée ≥ 3 m (MNS − MNT), verte ou rugueuse (un toit est
  lisse) ; les 10 plus grandes, ≥ 1 500 m². Herbe = vert au ras du sol ; les 4 plus grandes, ≥ 4 000 m². Routes
  (`roadsFromMask`) : squelette de Zhang-Suen du masque, coupe aux carrefours (nombre de branches autour du pixel), raccord
  des tronçons qui se prolongent (< 35°), largeur selon l'épaisseur du trait (11, 8 ou 6,5 m), ≥ 25 m. Contours : anneau
  extérieur seul, Douglas-Peucker.
- **Axe proposé** : direction de la route la plus proche de la structure (`suggestAxis`) ; les deux bouts sont lus dans le
  MNS (`deckExtent` : surface ≥ 1,5 m au-dessus du sol), retenus s'ils sont cohérents avec la longueur connue de l'ouvrage.
- **Pont existant retiré** (`removeBridge`, à la construction du paquet, case cochée par défaut) : dans le couloir du tablier
  (axe, largeur de l'ouvrage + 2 m de chaque côté), le MNT est interpolé d'un bord à l'autre là où il dépasse ce sol de 30 cm,
  et le MNS prend la valeur du sol.
- **Édition** : sélection = tableau d'identifiants ; clic, Ctrl + clic, Maj + glisser ou « Cadre de sélection » ; glisser une
  zone choisie déplace toute la sélection (bornée au bloc) ; Suppr, Ctrl + Z (40 instantanés JSON), Ctrl + A ; sommets pour
  une seule zone choisie.
- **Bâtiments 3D** (v0.7.8, `buildings`, `drawBuildings`, case « Joindre les bâtiments 3D » cochée par défaut) : TileJSON
  d'OpenFreeMap (`C.OFM_TILEJSON`, adresse des tuiles du jour), tuiles du zoom 14 qui couvrent le bloc (`C.tilesFor`, 16 au plus),
  décodage MVT maison (`C.decodeTile`, couche `building` seule), découpe au bord exact de la tuile puis du bloc
  (`C.clipRing`, Sutherland-Hodgman), passage au repère du bloc (`C.buildingsFromTile` : `render_height`, `render_min_height`,
  `hide_3d` écarté, morceaux < 2 m² écartés), 6 000 au plus (`C.mergeBuildings`). Carte : canevas `x3dBld` au-dessus des zones,
  sans clics. Paquet : `buildings[]` + crédit OpenFreeMap / OpenMapTiles / OpenStreetMap.
- **Envoi** : mode `?bs3d=1` (ouvert par BridgeSketch 3D) → `window.opener.postMessage(paquet, '*', transférables)` ; sinon
  `window.open(BS3D_URL + '#terrain-import')`, attente de `{ type: 'bs3d-ready' }` (60 s), puis envoi ; `BS3D_URL` peut être
  remplacée par `localStorage['qa-bs3d-url']`. « Télécharger .bs3dterrain » = JSON avec grilles en base64. Aucune donnée n'est
  conservée ou envoyée ailleurs qu'à BridgeSketch 3D.

**Interface** (v0.6.6) : nom affiché « QuickerAtlas » ; dépôt renommé `acheruel/QuickerAtlas`, site
<https://acheruel.github.io/QuickerAtlas/> (l'ancienne adresse `…/QuickerAtlasOA/` répond 404) ; les fichiers versionnés
gardaient le préfixe `QuickerAtlasOA-v…` jusqu'à la v0.6.7 ; `QuickerAtlas-v…` depuis la v0.6.8 (lu par `tests/js/viewer_pure.mjs`). Fenêtre d'accueil `<dialog id="welcome">` ouverte à chaque chargement : avertissement « non
officiel » à accepter (Échap ignoré ; rouverte si le navigateur la ferme sans « J'ai compris ») ; la pastille « Non
officiel » du bandeau la rouvre. Onglets en boutons avec icônes (`#view-tabs`) : Carte, Liste, Statistiques, Galerie
(ancienne vue « Défilement », clé `defile` inchangée dans le hash), « Quoi de neuf » (v0.6.7 : onglet à part entière,
vue `news`, `#v=news` ; avant : panneau flottant), Ponts remarquables ; libellés courts sous 800 px. Bouton « Masquer » sous « Couches »
(`setPtsHidden`) : retire le groupe des structures, les numéros et les couches de points `forestiers` et `wikiponts`
(gardées dans `pq-couches-v060` et remises au réaffichage) ; état non conservé d'une visite à l'autre.

**v0.6.7** : titre « Atlas d’ouvrages d’art au Québec » ; balises Open Graph (titre, description, image `docs/apercu-lien.jpg`
1200 × 630) pour l'aperçu des liens partagés. Statistiques en sous-onglets (`ST_TABS` : Vue d'ensemble, Régions, Âge,
Caractéristiques, Suivi et trafic ; choix gardé dans `pq-stats-onglet`) sous un bandeau fixe (indice ICG ou IAS et sa
légende en rectangles de couleur) ; section « Sol : classe de site » retirée (la fenêtre « Aléa sismique » charge
elle-même `data/classes-site.js`). Fenêtre « Environnement » (`js/environnement.js`) : 7 thèmes et les occurrences
masquées, rayons 1, 2 et 5 km (requêtes ArcGIS à 2 km, puis à 5 km si on le choisit ; simplification serveur 5 à 40 m),
habitats fauniques lus dans `data/couche-environnement.js`, fond OSM atténué par défaut (gris clair, satellite), zoom à
la molette continu (gestionnaire `smoothWheel` de la page), tous les polygones dans un volet unique triés du plus grand
au plus petit, remplissage léger pour ceux qui contiennent l'ouvrage, survol d'un thème qui estompe les autres, lien vers
chaque jeu de Données Québec et chaque service.

**v0.7.0** : plus de boutons « + », « − » ni « Québec » (`zoomControl: false`) ; vue de départ `QC_VUE`
(45,0–49,3° N, 75,4–64,2° O, appliquée par `fitBounds`) ; ponts remarquables masqués par défaut (`DEFAULT_OVERLAYS`
sans `wikiponts`, retirés une fois du choix enregistré : drapeau `pq-wikiponts-v070`). Étiquettes de la carte :
`numLbl(o)` ajoute « P- » aux ponts du MTMD seulement. « Profil LiDAR » absent pour les murs, tunnels et ponceaux.
**Recherche par étiquettes** (`state.tags`, hash `tg=a|b|c`) : `tagNum` normalise un n° (5 chiffres + suffixe,
« P- » accepté), `parseTags` découpe une liste collée ; les étiquettes se combinent par « ou » ; un n° montre sa
structure quels que soient les autres filtres, un mot les respecte. **Exporter** (`#exp`, menu) : CSV (ancien bouton
de la Liste) et KMZ (`buildKml` : un dossier par classe d'ICG, style par classe, fiche résumée + photo + lien `#s=` ;
`zipOne` écrit l'archive, compressée par `CompressionStream('deflate-raw')` si disponible). Ponts remarquables : section
« inventaire du MTMD » en tête (`wpMtmdCards` : une carte par article, photo de l'article) ; dans la fiche du MTMD,
photo Wikipédia d'abord et bascule « Wikipédia / MTMD » (`wikiImg`), lien Wikipédia en orange. Fenêtres prototypes
(boutons en tirets « proto ») : `js/vue3d.js` (« Vue 3D du site ») et `js/climat.js` (« Climat futur »), même contrat
`QA_MOD[clé].render` que les autres modules.

**v0.7.1** : « Réinitialiser les filtres » en tête du panneau (`.input-top`) ; bouton maison revenu sous « Masquer »
(`.lc-home`, `flyToBounds(QC_VUE)`). **Exporter** : le menu s'ouvre au survol de la souris (`pointerenter` /
`pointerleave` avec délai de 280 ms ; tactile et clavier : clic). CSV et **GeoJSON** (`buildGeojson`) partagent
`EXP_COLS` / `expVals`. **KMZ** simplifié (`buildKml`) : un seul dossier « QuickerAtlas », repère standard de Google
Earth (aucun style), nom « n° — nom », fiche résumée + photo au clic, plus de lien vers l'atlas. **Fiches PDF**
(50 structures au plus) : jsPDF 2.5.1 (cdnjs, empreinte SRI, `loadLib`) chargé au premier export ; une fiche Lettre par
ouvrage (`pdfFiche`, `pdfBuild`, `pdfSections`) : en-tête, ICG et IAS (pastille + texte), liens cliquables (fiche
d'inventaire et rapport d'inspection du MTMD, Google Maps, photo du MTMD, Wikipédia), photo Wikipédia sinon vue aérienne
Esri (export World_Imagery ≥ 400 m de large ; Esri répond 500 si on demande plus fin que l'imagerie : nouvel essai 4 fois
plus large), carte de situation (export World_Street_Map, 14 km), repère et échelle dessinés sur le canevas, toutes les
sections de la fiche (`ficheSecs`, partagée avec `ficheHtml`), débits et journal ; deux colonnes équilibrées, page de
suite si besoin. Texte limité au jeu WinAnsi des polices standard (`pdfTxt` : apostrophes, tirets, « ≈ »… remplacés ;
espaces insécables gardés). Plusieurs fiches : archive `.zip` (`zipFiles`, fichiers stockés). La photo du MTMD ne peut
pas être intégrée : son serveur n'envoie pas d'en-tête CORS et répond 403 dès qu'un en-tête Origin est présent.
Ponts remarquables : une section `<details>` par province (cadre, compteur, tout replier / déplier ; le lien d'une
province rouvre sa section sans toucher au hash). **Vue 3D** retirée de l'atlas (`js/vue3d.js` et son test déplacés
dans `BridgeSketch 3D/prototypes/vue3d-site/`, avec une page autonome) : plus aucun appel à Three.js.

**Climat futur** (`js/climat.js`, v0.7.0, officiel en v0.7.1) : cellule de 1/12° (≈ 6 × 10 km) qui contient l'ouvrage,
sans note de risque. GeoMet-Climate d'ECCC (WMS `GetFeatureInfo`, `info_format=text/plain` : plusieurs couches par
requête ; `application/json` n'en accepte qu'une), couches CanDCS-U6 (CMIP6, BCCAQv2, 26 modèles)
`CanDCSU6-<SSP>_<AirTemp|AirTempMax|AirTempMin|Precip>-Pct<10|50|90>_1971-2000_P0Y[-saison]` et
`…<VAR>Anomaly-Pct…_<2021-2050|2041-2070|2071-2100>_P0Y[-saison]` (écarts de précipitations en mm, pas en %) ; seules
les périodes utiles sont demandées (`PERS_V`). 14 indices en 4 thèmes, une icône chacun. Référence au choix (v0.7.1) :
1971-2000 (écart = changement médian, plage p10–p90 du changement) ou 2021-2050 (valeur = base + écart 2021-2050 ;
écart = différence des médianes, sans plage ; horizons antérieurs ou égaux désactivés). v0.7.1 : indices CMIP5 de l'API
OGC (jours > 30 °C, nuits tropicales, degrés-jours, jours de pluie : 5 à 60 s) et volet « autres saisons » retirés ;
fenêtre de 620 px (`#aux-dialog[data-kind=climat]`), sans défilement à 900 px de haut. Pas de jours de gel, cycles
gel-dégel ni pluie max. 1 j / 5 j dans cette source. CORS ouvert ; Licence du gouvernement ouvert – Canada.

**LiDAR** (MNEHR 1 m de Ressources naturelles Canada, Licence du gouvernement ouvert – Canada) : fonds « Relief ombré
MNT / MNS » en tuiles WMS, et bouton « Profil LiDAR » de la fiche, calculé à la demande dans le navigateur (WCS en
GeoTIFF + axes OpenStreetMap par Overpass) : profils en long et en travers (orienté selon le biais), hauteur sous
l'ouvrage, relief ombré local. Aucune donnée précalculée. Depuis la v0.5.5 : pentes longitudinales des approches, du
tablier et de la voie du dessous ; la chaussée du dessous est lue sur 8 sections de l'obstacle hors du pont (4 à 16 m
au-delà de chaque bord), voie repérée par OSM (sinon plages planes du relief), fenêtre de 3 m la plus plane, droite
ajustée → altitude sous l'axe ; hauteur = dessus du tablier (MNS) au droit de la voie − chaussée.
v0.6.1 : pentes de la route portée au meilleur de trois modèles (droite, parabole, double pente). v0.6.2 : sans OSM
ni pixels de tablier (tablier classé « sol » dans le MNT), l'axe de la route portée est lu sur le relief (direction où
la surface reste au niveau du tablier) ; alerte de pente à ± 10 % sur la pente affichée ; équation z = a + b·x + x²/c.

**Performance** (v0.6.3) : routes, rail et ponts ferroviaires sont tracés par une seule couche `FastLines` par réseau
(au lieu de ≈ 25 000 `L.polyline`) : sommets projetés une fois en Mercator au zoom 0, multipliés par 2^zoom ensuite,
lignes hors écran écartées par leur boîte, tracé par lots de même style, survol par boîtes puis segments. Les points
(`L.CircleMarker`) gardent aussi leur position « monde » en cache. Zoom à la molette : événements `pinch`, fonds avec
`updateWhenZooming: false`, ni chargement de tuiles ni test de survol pendant le geste. WMS (cours d'eau, relief LiDAR) en
tuiles de 512 px chargées à l'arrêt de la carte. Mesures (Chrome sans GPU) : zoom avec routes et rail 316–383 ms → ≈ 100 ms ;
zoom molette 6 → 14 : ≈ 530 tuiles demandées → ≈ 28.

**Carte** (v0.6.4) : boutons en haut à gauche (« + », « − », Québec, « Couches »), chacun dans sa case de 36 px ; le
panneau des couches s'ouvre sous son bouton, au-dessus de la légende. Numéros des structures dès le zoom 12 (14 avant),
une étiquette qui en chevaucherait une autre étant omise (grille de 8 px), celle de la structure ouverte en premier.
Lien `#w=Q…` : pont remarquable ouvert (fiche à droite).

**Photos** : servies par le MTMD sans en-tête de cache ; `sw.js` (Service Worker, http(s) seulement) les garde en
cache (600 au plus) pour ne pas les retélécharger à chaque survol.

Données : © MTMD / Données Québec (CC-BY 4.0) · Fonds de carte : © Esri (sans clé d'API) ; depuis la v0.6.0 le fond Esri
« Plan » est retiré et **OpenStreetMap** est le fond par défaut. En http(s) seulement (GitHub Pages, serveur local), deux fonds de plus : **Plan Québec (gouvernement)** (`geoegl.msp.gouv.qc.ca`, toponymie officielle,
zoom ≤ 17) et **OpenStreetMap** ; ils exigent l'en-tête Referer, absent en `file://`. CARTO exige désormais une clé d'API
(tuiles marquées « API KEY REQUIRED ») : écarté.
