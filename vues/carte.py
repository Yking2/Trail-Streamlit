"""Page « Carte des sentiers » : la carte truc5 dans Streamlit."""
import streamlit as st

from composants.carte_maplibre import carte_trail

st.title("Carte des sentiers")

# --- Réglages du filtre : ils vivent maintenant côté Python (barre latérale) ---
with st.sidebar:
    st.header("Filtre des petits tronçons")
    filtrer = st.toggle("Activer le filtre", value=True)
    seuil_bati = st.slider("Réseau minimal en zone bâtie (m)", 100, 3000, 600, step=50)
    seuil_hors = st.slider("Réseau minimal hors zone bâtie (m)", 0, 2000, 300, step=50)
    sortie = st.slider("Sortie minimale hors zone bâtie (m)", 0, 500, 150, step=25)
    batiments = st.checkbox("Repérer aussi le bâti par les bâtiments", value=True)
    voir_masques = st.checkbox("Montrer les tronçons masqués", value=False)

reglages = {                      # noms identiques à CFG_DEFAUT dans carte.js
    "filtrer": filtrer,
    "seuilReseau": seuil_bati,
    "seuilHorsBati": seuil_hors,
    "sortieMin": sortie,
    "utiliserBatiments": batiments,
    "voirMasques": voir_masques,
}

resultat = carte_trail(reglages, key="carte")

# --- Retour de la carte vers Python ---
# .clic n'existe que pendant la relance déclenchée par le clic : on le garde en mémoire.
if resultat.clic:
    st.session_state["dernier_clic"] = resultat.clic

clic = st.session_state.get("dernier_clic")
if clic:
    st.subheader("Dernier clic reçu par Python")
    st.json(clic)
else:
    st.caption("Clique sur la carte : le point (et le tronçon cliqué) s'affichera ici, côté Python.")
