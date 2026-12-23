"""Point d'entrée de l'application : `streamlit run streamlit_app.py` (nom attendu par Community Cloud)"""
import streamlit as st

st.set_page_config(page_title="Projet Trail app", page_icon="🏃", layout="wide")

pages = [
    st.Page("vues/carte.py", title="Carte des sentiers", icon=":material/map:", default=True),
    # Phase 1 : st.Page("vues/planifier.py", title="Planifier un parcours", icon=":material/route:"),
]

st.navigation(pages).run()
