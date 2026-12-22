"""Essai ponctuel : les notes d'un utilisateur prédisent-elles ses goûts en séries ? N'affiche que des statistiques globales (journal public)."""
import gzip, json, math, sys, pathlib
import numpy as np
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from fetch_series import connexion


def rang(x):
    x = np.asarray(x, float); o = x.argsort(kind="stable"); r = np.empty(len(x)); r[o] = np.arange(len(x))
    for v in np.unique(x):
        r[x == v] = r[x == v].mean()
    return r


rho = lambda a, b: float(np.corrcoef(rang(a), rang(b))[0, 1]) if np.std(a) > 0 else 0.0
db = connexion()
for u in db.collection("utilisateurs").list_documents():
    c = u.collection("dig"); l = c.document("serie_liste").get()
    if not l.exists:
        continue
    e = c.document("serie_etat").get(); etat = (e.to_dict() or {}).get("series", {}) if e.exists else {}
    fiches = {f["cle"]: f for f in c.document("serie").get().to_dict()["fiches"]}
    cat = {k["id"]: k for k in json.loads(gzip.decompress(c.document("serie_catalogue").get().to_dict()["gz"]))}
    X = []
    vus = {}
    for t in l.to_dict()["titres"]:
        f = fiches.get(t["cle"]) or {}
        if f.get("serie") and f["confiance"] != "doute" and t.get("n") is not None:
            vus[f["serie"]["id"]] = t.get("n2", t["n"])
    for i, x in etat.items():
        if x.get("n") is not None and x.get("s") == "fini": vus[i] = x["n"]
        elif i in vus and x.get("s") not in (None, "fini"): vus.pop(i)
    d = [(cat[i], n) for i, n in vus.items() if i in cat]
    y = np.array([n for _, n in d], float); pub = np.array([k["c"] for k, _ in d]); brut = np.array([k["n"] for k, _ in d]); v = np.array([math.log10(k["v"]) for k, _ in d])
    ep = np.array([math.log1p(k.get("ep", 8)) for k, _ in d]); an = np.array([k.get("a") or 2015 for k, _ in d])
    N = len(y); print(f"{N} séries notées, moyenne {y.mean():.2f}, écart-type {y.std():.2f}")
    p = lambda nom, z: print(f"  {nom:42s} rho {rho(z, y):+.2f}  erreur {np.abs(z - y).mean():.2f}" if abs(np.mean(z) - y.mean()) < 1.5 else f"  {nom:42s} rho {rho(z, y):+.2f}")
    p("score public", pub); p("note IMDb brute", brut); p("popularité (votes)", v); p("nombre d'épisodes", ep); p("année", an)
    p("moyenne constante (hasard)", np.full(N, y.mean()))
    def traits(k, quoi):
        t = []
        if "g" in quoi: t += ["g:" + g for g in k.get("g", [])]
        if "c" in quoi and k.get("ch"): t.append("c:" + k["ch"])
        if "l" in quoi: t += ["l:" + (k.get("l") or "?"), "m" if k.get("m") else "s"]
        return t
    for quoi in ("cl", "gcl"):
        for lam in (5, 8, 12):
            for borne in (0.5, 0.8):
                for k_ in (1, 1.5, 2):
                    z = np.zeros(N)
                    for i in range(N):
                        m = [j for j in range(N) if j != i]
                        nb = {}
                        for j in m:
                            for t in traits(d[j][0], quoi): nb[t] = nb.get(t, 0) + 1
                        noms = sorted(t for t in nb if nb[t] >= 2)
                        A = np.array([[t in traits(d[j][0], quoi) for t in noms] + [2 * pub[j], v[j], ep[j]] for j in m], float); mm = A.mean(0); A = A - mm
                        w = np.linalg.solve(A.T @ A + lam * np.eye(A.shape[1]), A.T @ (y[m] - y[m].mean()))
                        a = sum(w[q] * ((t in traits(d[i][0], quoi)) - mm[q]) for q, t in enumerate(noms))
                        z[i] = pub[i] + max(-borne, min(borne, k_ * a))
                    p(f"public + ajustement {quoi} lambda {lam} x{k_} borne {borne}", z)
