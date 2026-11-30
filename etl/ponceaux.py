"""Éléments de drainage du MTMD (v0.7.9) : ponceaux transversaux et tuyaux de raccordement au fossé, de 30 cm à 3 m
de diamètre, sous la responsabilité du MTMD (≈ 63 400 conduites). Ce sont les « petits ponceaux » de la carte IGO
« Transports Québec » (couche `iit_v_drang_condu_permn_ligne`), absents de l'inventaire des structures (les ponceaux
de plus de 3 m y sont déjà).

Source : Données Québec, jeu « Élément de drainage » (MTMD, CC BY 4.0), WFS `ms:iit_v_drang_condu_permn_ligne`
en GeoJSON WGS 84. Dictionnaire : `elementdainage_dictionnaire.pdf` de la page du jeu.
Champs retenus : `des_long_t` (type), `des_long_s` (forme / matériau), `val_larg_1` (largeur ou diamètre, mm),
`val_hautr` (hauteur, mm), `val_mesr` (longueur, m), `val_annee_` (année de construction), `val_anne_1` (année de
réhabilitation), `num_rts_de` + `val_chang_` (RTSS et chaînage du début), `des_cour_6` (classe fonctionnelle de la
route), `num_refrn_` (référence du ponceau). Les lignes (2 sommets à 99 %) sont réduites à leurs deux extrémités.

Sortie `data/couche-ponceaux.js` :
    window.PQ_COUCHES.ponceaux = {"generated", "source", "attribution", "types": [...], "formes": [...],
      "classes": [...], "rtss": ["0016501191000C", …],
      "items": [[lat_e5, lon_e5, dlat_e5, dlon_e5, type, forme, larg_mm, haut_mm, long_dm, annee, rtss, chainage_m,
                 classe, ref, rehab], …]}
`type`, `forme`, `classe`, `rtss` = index dans les listes (null si inconnu) ; `dlat`/`dlon` = fin − début ;
`long_dm` = longueur en décimètres ; `annee`, `rehab` = 0 si inconnue ; `haut_mm` = 0 si sans objet (circulaire).
Usage : python -m etl.ponceaux [--no-fetch]
"""
import argparse
import json
import logging
import sys
from datetime import date

from . import net
from .config import DATA_DIR, RAW_DIR, WFS_BASE

log = logging.getLogger("etl.ponceaux")

URL = (f"{WFS_BASE}?service=wfs&version=2.0.0&request=getfeature&typename=ms:iit_v_drang_condu_permn_ligne"
       "&srsname=EPSG:4326&outputformat=geojson")
PAGE = "https://www.donneesquebec.ca/recherche/dataset/element-de-drainage"
ATTRIBUTION = "Éléments de drainage : MTMD, Données Québec (CC BY 4.0)"
RAW = RAW_DIR / "element_drainage.geojson"
OUT = DATA_DIR / "couche-ponceaux.js"


def _int(v) -> int | None:
    try:
        return int(float(str(v).strip()))
    except (TypeError, ValueError):
        return None


def _txt(v) -> str | None:
    v = (str(v) if v is not None else "").strip()
    return v or None


# Libellés de forme tronqués par la source (champ de 50 caractères) : complétés pour la fiche
_FORMES = [("Circ / ", "Circulaire / "), ("Ellip / ", "Elliptique / "), ("ou rivet", "ou rivetés"), ("ou rive", "ou rivetés")]


def forme(v) -> str | None:
    v = _txt(v)
    if v:
        for a, b in _FORMES:
            if a in v and b not in v:
                v = v.replace(a, b)
    return v


def parse(contenu: bytes) -> list[dict]:
    """GeoJSON du WFS → conduites [{lat, lon, lat2, lon2, type, forme, larg, haut, long, annee, rehab, rtss, ch,
    classe, ref}] ; une conduite sans géométrie est écartée."""
    out = []
    for f in json.loads(contenu.decode("utf-8-sig"))["features"]:
        g = f.get("geometry") or {}
        pts = g.get("coordinates") or []
        if g.get("type") == "MultiLineString":
            pts = [p for ligne in pts for p in ligne]
        if g.get("type") not in ("LineString", "MultiLineString") or not pts:
            continue
        p = f.get("properties") or {}
        (lon, lat), (lon2, lat2) = pts[0][:2], pts[-1][:2]
        mesr = p.get("val_mesr")
        out.append({
            "lat": lat, "lon": lon, "lat2": lat2, "lon2": lon2,
            "type": _txt(p.get("des_long_t")), "forme": forme(p.get("des_long_s")),
            "larg": _int(p.get("val_larg_1")), "haut": _int(p.get("val_hautr")),
            "long": float(mesr) if isinstance(mesr, (int, float)) and mesr > 0 else None,
            "annee": _int(p.get("val_annee_")), "rehab": _int(p.get("val_anne_1")),
            "rtss": _txt(p.get("num_rts_de")), "ch": _int(p.get("val_chang_")),
            "classe": _txt(p.get("des_cour_6")), "ref": _txt(p.get("num_refrn_")),
        })
    return out


def couche(conduites: list[dict]) -> dict:
    """Format compact de la carte (voir la docstring du module), trié par RTSS puis chaînage."""
    listes: dict[str, dict[str, int]] = {"types": {}, "formes": {}, "classes": {}, "rtss": {}}

    def idx(nom, v):
        return None if v is None else listes[nom].setdefault(v, len(listes[nom]))

    items = []
    for c in sorted(conduites, key=lambda c: (c["rtss"] or "", c["ch"] or 0)):
        la, lo = round(c["lat"] * 1e5), round(c["lon"] * 1e5)
        row = [la, lo, round(c["lat2"] * 1e5) - la, round(c["lon2"] * 1e5) - lo,
               idx("types", c["type"]), idx("formes", c["forme"]), c["larg"],
               c["haut"] or 0, round(c["long"] * 10) if c["long"] else None, c["annee"] or 0,
               idx("rtss", c["rtss"]), c["ch"], idx("classes", c["classe"]), c["ref"], c["rehab"] or 0]
        # queue facultative retirée : réhabilitation (rare) absente, puis référence absente ; jamais plus loin (0 est un
        # index valide pour la classe, le RTSS et le type, et un chaînage possible)
        if not row[14]:
            row.pop()
            if row[13] is None:
                row.pop()
        items.append(row)
    return {**{k: list(v) for k, v in listes.items()}, "items": items}


def run(fetch: bool = True) -> dict:
    if fetch:
        r = net.get(net.session(), URL, timeout=600)
        net.save_raw(RAW.name, r.content)
    conduites = parse(RAW.read_bytes())
    if len(conduites) < 30000:
        raise RuntimeError(f"éléments de drainage : {len(conduites)} lus (≈ 63 000 attendus)")
    c = {"generated": date.today().isoformat(), "source": PAGE, "attribution": ATTRIBUTION, **couche(conduites)}
    corps = json.dumps(c, ensure_ascii=False, separators=(",", ":"))
    OUT.write_text(f"window.PQ_COUCHES=window.PQ_COUCHES||{{}};window.PQ_COUCHES.ponceaux={corps};\n",
                   encoding="utf-8", newline="\n")
    log.info("ponceaux : %d conduites", len(conduites))
    return {"path": OUT, "bytes": OUT.stat().st_size, "rows": len(conduites)}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="python -m etl.ponceaux", description=__doc__.splitlines()[0])
    ap.add_argument("--no-fetch", action="store_true", help="relit data/raw/element_drainage.geojson")
    args = ap.parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    r = run(fetch=not args.no_fetch)
    print(f"{r['path']} : {r['rows']} conduites, {r['bytes'] / 1e6:.1f} Mo")
    return 0


if __name__ == "__main__":
    sys.exit(main())
