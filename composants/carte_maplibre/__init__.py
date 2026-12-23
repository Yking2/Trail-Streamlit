"""Composant carte des sentiers (MapLibre) pour Streamlit, basé sur truc5.

Le HTML, le CSS et le JavaScript sont lus depuis les fichiers de ce dossier.
Après une modification de carte.js / carte.html / carte.css, il faut
REDÉMARRER Streamlit (Ctrl+C puis `streamlit run streamlit_app.py`) pour la voir.
"""
from pathlib import Path

import streamlit as st

_DOSSIER = Path(__file__).parent


def _lire(nom: str) -> str:
    return (_DOSSIER / nom).read_text(encoding="utf-8")


# Enregistrement (une fois, à l'import du module)
_carte = st.components.v2.component(
    "carte_trail",
    html=_lire("carte.html"),
    css=_lire("carte.css"),
    js=_lire("carte.js"),
)


def carte_trail(
    reglages: dict | None = None,
    *,
    centre: tuple[float, float] = (2.65, 48.40),
    zoom: float = 14,
    hauteur: int = 650,
    key: str = "carte",
):
    """Affiche la carte et renvoie le résultat du composant.

    reglages : réglages du filtre, avec les noms utilisés dans carte.js
        (filtrer, seuilReseau, seuilHorsBati, sortieMin, utiliserBatiments, voirMasques).
    centre, zoom : position de départ (utilisée seulement au premier affichage).

    Le résultat expose `.clic` : un dict {lon, lat, couche, type, sous_type, reseau_m, raison}
    au moment du clic, puis None à la relance suivante (c'est un « trigger »).
    """
    return _carte(
        data={
            "reglages": reglages or {},
            "centre": list(centre),
            "zoom": zoom,
            "hauteur": hauteur,
        },
        key=key,          # indispensable : sans key, la carte serait recréée à chaque relance
        height=hauteur,
        on_clic_change=lambda: None,  # garantit que l'attribut .clic existe
    )
