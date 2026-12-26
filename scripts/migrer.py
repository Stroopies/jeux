"""Copie, une seule fois, les données de Dig de l'ancien projet Firebase (partagé avec Sillons) vers le nouveau (26/12/2026).

Ne supprime rien et n'écrit jamais dans l'ancien projet. Journal public : seulement des nombres, jamais un identifiant, une adresse, un titre ou un nom de document.
Relancé : ne reprend que ce qui a changé dans l'ancien projet depuis la copie, et jamais un document déjà modifié dans le nouveau.
"""
import datetime as dt
import json
import os
import re
import sys

AUTH = "https://identitytoolkit.googleapis.com/v1/projects/{}/accounts:{}"
REPERE = "migration"


def ouvrir(secret):
    from google.auth.transport.requests import AuthorizedSession
    from google.cloud import firestore
    from google.oauth2 import service_account
    info = json.loads(os.environ[secret])
    c = service_account.Credentials.from_service_account_info(info)
    return info["project_id"], firestore.Client(project=info["project_id"], credentials=c), AuthorizedSession(c.with_scopes(["https://www.googleapis.com/auth/cloud-platform"]))


def motif(r):
    """Le code d'erreur de Google en majuscules, sans la phrase qui le suit (elle peut nommer un compte)"""
    try:
        e = r.json().get("error", {})
        return " ".join([str(e.get("status", ""))] + re.findall(r"^[A-Z_]{6,}", str(e.get("message", ""))) + [str(d.get("reason", "")) for d in e.get("details", [])])
    except ValueError:
        return "réponse illisible"


def compte_a_creer(u):
    """Même identifiant et même lien Google : à la connexion, il retrouve son dossier"""
    garder = lambda d, cles: {k: d[k] for k in cles if d.get(k)}
    return {**garder(u, ("localId", "email", "displayName", "photoUrl")), "emailVerified": True,
            "providerUserInfo": [garder(p, ("providerId", "rawId", "email", "displayName", "photoUrl")) for p in u.get("providerUserInfo", []) if p.get("providerId") == "google.com"]}


def a_copier(ancien, nouveau, debut, fin):
    """ancien, nouveau : date de dernière modification (None = absent) ; debut, fin : dates de la copie précédente (None = jamais).
    « copier », « garder » ou « conflit » (modifié des deux côtés depuis la copie)"""
    if nouveau is None:
        return "copier"
    if fin is None:
        return "copier"      # première copie interrompue : on reprend
    if ancien <= debut:
        return "garder"
    return "copier" if nouveau <= fin else "conflit"


def main():
    (pa, va, sa), (pn, vn, sn) = ouvrir("ANCIEN"), ouvrir("NOUVEAU")
    if pa == pn:
        sys.exit("Les deux clés ouvrent le même projet : rien n'est fait.")
    siens = [u for u in va.collection("utilisateurs").list_documents() if u.collection("dig").document("serie_liste").get().exists]
    if len(siens) != 1:
        sys.exit(f"{len(siens)} compte avec des listes, 1 attendu : rien n'est fait.")
    uid = siens[0].id
    r = sa.post(AUTH.format(pa, "lookup"), json={"localId": [uid]})
    comptes = r.json().get("users") if r.ok else None
    if not comptes or not comptes[0].get("email"):
        sys.exit(f"Compte introuvable dans l'ancien projet (code {r.status_code}, {motif(r)}) : rien n'est fait.")
    r = sn.post(AUTH.format(pn, "lookup"), json={"email": [comptes[0]["email"]]})
    deja = (r.json().get("users") or []) if r.ok else sys.exit(f"Comptes du nouveau projet illisibles (code {r.status_code}) : rien n'est fait.")
    if deja and deja[0]["localId"] != uid:
        sys.exit("Le compte existe déjà dans le nouveau projet avec un autre identifiant : rien n'est fait.")
    if not deja:
        r = sn.post(AUTH.format(pn, "batchCreate"), json={"users": [compte_a_creer(comptes[0])]})
        if not r.ok or r.json().get("error"):
            sys.exit(f"Compte non recréé (code {r.status_code}) : rien n'est copié.")
    print("Compte prêt, même identifiant" + (" (déjà fait)" if deja else ""))

    repere = vn.collection("robot_dig").document(REPERE)
    m = repere.get()
    fin, debut = (m.update_time, m.to_dict()["debut"]) if m.exists else (None, None)
    maintenant = dt.datetime.now(dt.timezone.utc)
    dossiers = [(siens[0].collection(c.id), vn.collection("utilisateurs").document(uid).collection(c.id)) for c in siens[0].collections() if c.id in ("dig", "pioche")]
    dossiers.append((va.collection("robot_dig"), vn.collection("robot_dig")))
    total = {"copier": 0, "garder": 0, "conflit": 0}
    faux = octets = 0
    for de, vers in dossiers:
        for ref in list(de.list_documents()):
            s = ref.get()
            if not s.exists:
                continue
            cible = vers.document(ref.id)
            t = cible.get()
            quoi = a_copier(s.update_time, t.update_time if t.exists else None, debut, fin)
            total[quoi] += 1
            if quoi != "copier":
                continue
            d = s.to_dict()
            cible.set(d)
            octets += sum(len(v) for v in d.values() if isinstance(v, bytes))
            faux += cible.get().to_dict() != d
    print(f"Documents copiés : {total['copier']} ({octets / 1e6:.1f} Mo), inchangés : {total['garder']}, en conflit : {total['conflit']}, différents après relecture : {faux}")
    if faux:
        sys.exit("Copie à reprendre : le repère n'est pas posé.")
    repere.set({"debut": maintenant})
    print("Copie vérifiée")


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as e:  # journal public : le message d'erreur pourrait contenir un identifiant
        sys.exit(f"Arrêt : {type(e).__name__} (code {getattr(e, 'code', '?')})")
