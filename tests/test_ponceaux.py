"""Tests de la couche des éléments de drainage (v0.7.9). Fixture : 7 conduites réelles du WFS
`ms:iit_v_drang_condu_permn_ligne` (2026-11-30)."""
from pathlib import Path

from etl import ponceaux

FIX = Path(__file__).parent / "fixtures" / "element_drainage_extrait.geojson"


def _lus():
    return {c["ref"]: c for c in ponceaux.parse(FIX.read_bytes())}


def test_parse_champs_utiles():
    c = _lus()
    assert len(c) == 7
    p = c["0653-0"]
    assert (p["type"], p["forme"], p["larg"], p["haut"], p["long"]) == ("Ponceau transversal", "Circulaire / Béton (TBA)", 900, None, 28.0)
    assert (p["rtss"], p["ch"], p["classe"], p["annee"]) == ("0016501191000C", 5544, "Nationale", None)
    assert abs(p["lat"] - 46.21915) < 1e-6 and abs(p["lon2"] + 72.055457) < 1e-6
    t = c["0001-1"]
    assert t["type"] == "Tuyau de raccordement au fossé" and t["haut"] == 1220
    assert c["0119-0"]["rehab"] == 1993 and c["0558-0"]["annee"] == 2000


def test_ligne_reduite_a_ses_extremites():
    p = _lus()["0063-1"]                      # ligne de 3 sommets : début et fin seulement
    assert p["lat"] != p["lat2"] or p["lon"] != p["lon2"]


def test_formes_tronquees_completees():
    c = _lus()
    assert c["0558-0"]["forme"] == "Circulaire / Tôle ondulée en acier à joints agrafés (TTO)"
    assert c["0165-0"]["forme"] == "Elliptique / Tôle ondulée en acier à joints boulonnés ou rivetés"
    assert ponceaux.forme("Circ / Tôle ondulée en acier à joints boulonnés ou rivet") == \
        "Circulaire / Tôle ondulée en acier à joints boulonnés ou rivetés"


def test_couche_compacte():
    lus = ponceaux.parse(FIX.read_bytes())
    c = ponceaux.couche(lus)
    assert len(c["items"]) == 7 and set(c["types"]) == {"Ponceau transversal", "Tuyau de raccordement au fossé"}
    it = next(r for r in c["items"] if r[13] == "0653-0")
    assert it[:4] == [4621915, -7205549, -25, 3]          # début (1e-5 °) et écart jusqu'à la fin
    assert c["types"][it[4]] == "Ponceau transversal" and c["formes"][it[5]] == "Circulaire / Béton (TBA)"
    assert it[6:10] == [900, 0, 280, 0]                    # Ø 900 mm, sans hauteur, 28,0 m, année inconnue
    assert c["rtss"][it[10]] == "0016501191000C" and it[11] == 5544 and c["classes"][it[12]] == "Nationale"
    assert len(it) == 14                                   # sans réhabilitation : queue retirée
    rehab = next(r for r in c["items"] if r[13] == "0119-0")
    assert rehab[14] == 1993


def test_queue_sans_perdre_les_index_zero():
    """Relecture v0.7.9 : sans référence ni réhabilitation, la classe d'index 0 et un chaînage 0 restent."""
    c = {"lat": 46.0, "lon": -72.0, "lat2": 46.0001, "lon2": -72.0001, "type": "Ponceau transversal", "forme": None,
         "larg": 600, "haut": None, "long": 12.0, "annee": None, "rehab": None, "rtss": "0002005050000G", "ch": 0,
         "classe": "Autoroute", "ref": None}
    it = ponceaux.couche([c])["items"][0]
    assert len(it) == 13 and it[11] == 0 and it[12] == 0
