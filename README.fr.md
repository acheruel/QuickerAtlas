# QuickerAtlas — l’atlas des ponts du Québec

*[English version](README.md)*

**[▶ Ouvrir l’atlas](https://acheruel.github.io/QuickerAtlas/)** — gratuit, sans compte, dans le navigateur.

![Carte de QuickerAtlas](docs/capture.jpg)

QuickerAtlas affiche sur une carte les **≈ 11 700 ouvrages d’art** du ministère des Transports et de la Mobilité
durable du Québec (MTMD) : ponts, ponceaux, murs et tunnels. Il reprend l’inventaire public du Ministère et le rend
plus rapide à explorer.

## Ce que vous pouvez faire

- **Chercher et filtrer** : par nom, route, cours d’eau, municipalité, région, type de pont, année, longueur,
  état (ICG), restrictions (IAS), limitation de poids ou de hauteur. Plusieurs structures à la fois : collez une liste
  de numéros (ou tapez-les, séparés par des virgules), chacun devient une étiquette.
- **Lire la fiche d’un ouvrage** : photo, dimensions, état, dernière inspection, trafic, repère kilométrique le plus
  proche (ou les deux repères qui l’encadrent), liens vers la fiche et le
  rapport d’inspection officiels du MTMD, et vers Wikipédia pour environ 160 ponts connus.
- **Exporter** les structures filtrées avec le bouton « Exporter » (s’ouvre au survol) : CSV (tableur), KMZ (Google
  Earth), GeoJSON (SIG) ou **fiches PDF** (une fiche imprimable par ouvrage : photo, carte de situation, état, liens
  vers la fiche d’inventaire du MTMD ; plusieurs fiches arrivent en .zip).
- **Changer de point de vue** avec la barre d’onglets : carte, liste, statistiques cliquables
  (rangées en cinq catégories : vue d’ensemble, régions, âge, caractéristiques, suivi et trafic), galerie (une structure
  à la fois, en photo), « Quoi de neuf » (changements entre les mises à jour et inspections récentes), ou
  **ponts remarquables** : les ouvrages du MTMD qui ont un article Wikipédia (avec sa photo), puis les ponts du Canada
  hors inventaire (étoiles dorées sur la carte, hors filtres et statistiques).
- **Ajouter des couches** : réseau routier et ferroviaire, cours d’eau, sondages géotechniques, aléa sismique et
  classes de site, zones de dégel du MTMD, **débits de circulation** (DJMA de tout le réseau, comme la carte du MTMD), repères
  kilométriques, **ponceaux et drainage** du MTMD (≈ 63 400 petits ponceaux de 30 cm à 3 m), **caméras de circulation de Québec 511** (vidéo en direct au survol), autres
  ponts hors MTMD (forestiers, municipaux…), ouvrages des villes de Montréal et Sherbrooke. Le bouton **Masquer**, sous « Couches », cache tous les points pour lire une couche seule.
- **Outils d’ingénierie** (dans la fiche) : profil LiDAR (hauteur sous l’ouvrage, pentes), cours d’eau et débits au
  pont, **environnement** (aires protégées, habitats fauniques et floristiques, espèces en situation précaire, milieux
  humides, zones inondables et espèces envahissantes à 1, 2 ou 5 km), aléa sismique du code national du bâtiment.
  **Climat futur** : températures et précipitations passées et futures à l’ouvrage (scénarios CMIP6 d’ECCC, référence
  1971-2000 ou 2021-2050).
- **N’importe où sur la carte** : un clic sur un endroit vide ouvre les mêmes outils à ce point (environnement, aléa
  sismique, climat, cours d’eau, export 3D, sondages, Google Maps). **Clic droit** : coordonnées copiées en un clic,
  **mesure de distances (m) et de superficies (m²)** comme dans Google Maps (plusieurs mesures, points déplaçables,
  suppression une à une).
- **Export vers BridgeSketch 3D** (v0.7.2, refait en v0.7.4, dans le menu **Exporter** depuis la v0.7.5 ; orthophotos ouvertes du Québec depuis la v0.7.6) : dernier choix
  du menu « Exporter ». La vue a sa propre carte satellite. On choisit un ouvrage (n°, ou clic sur la carte) et un bloc
  de 1,5 km au plus, droit ou **incliné** (poignée ronde) ; en 5 à 10 secondes, QuickerAtlas extrait le relief LiDAR 1 m
  (sol et surface) et l’image satellite (jusqu’à 4 096 px), et repère peu de zones, mais justes : eau et forêt par le
  LiDAR (avec la cote de l’eau), herbe par l’image. Les routes ne sont plus détectées : on trace celles qui comptent.
  Les zones se corrigent sur la carte : clic ou Maj + clic, Maj + glisser pour en encadrer plusieurs, glisser pour
  déplacer, Suppr, Ctrl + Z. Depuis la v0.8.0, la fiche de l’ouvrage et son pont jumeau partent avec le bloc. À l’envoi, on choisit une fenêtre BridgeSketch 3D déjà ouverte ou une nouvelle.

Chaque vue garde ses filtres dans l’adresse : copiez le lien pour partager exactement ce que vous voyez.

## D’où viennent les données ?

Uniquement de **données ouvertes** : inventaire des structures du MTMD et Données Québec (CC-BY 4.0), LiDAR de
Ressources naturelles Canada, OpenStreetMap, MRNF, CNBC 2020, Wikipédia (CC BY-SA) et Wikidata (CC0). Elles sont mises à jour toutes les deux semaines ; la date
figure en haut à droite de l’atlas.

> Projet personnel et indépendant, **non affilié au MTMD**, pour visualisation et apprentissage seulement : l’atlas
> le rappelle à chaque démarrage. Pour toute décision, la fiche officielle du Ministère et les normes en vigueur font
> foi. Ne pas utiliser pour la conception, la construction ou la gestion d’actifs.

---

Développeurs : mise à jour des données, sources et architecture dans [docs/TECHNIQUE.md](docs/TECHNIQUE.md).
Le dépôt s’appelait `QuickerAtlasOA` jusqu’en octobre 2026 : l’ancienne adresse web ne marche plus.
Auteur : Anthony Chéruel.
