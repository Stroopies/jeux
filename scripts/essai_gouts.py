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
    for quoi in ("g", "gl", "gc", "gcl"):
        noms = sorted({t for k, _ in d for t in traits(k, quoi)}); M = np.array([[t in traits(k, quoi) for t in noms] for k, _ in d], float)
        for lam in (3, 8, 20):
            for avec in (0, 1):
                Z = np.c_[M, (pub - pub.mean()) * 2 * avec, (v - v.mean()) * avec, (ep - ep.mean()) * avec]
                pred = np.zeros(N)
                for i in range(N):
                    m = np.arange(N) != i; mu = y[m].mean(); A = Z[m]; mm = A.mean(0); A = A - mm
                    w = np.linalg.solve(A.T @ A + lam * np.eye(A.shape[1]), A.T @ (y[m] - mu)); pred[i] = mu + (Z[i] - mm) @ w
                p(f"traits {quoi} lambda {lam}{' + public, votes, longueur' if avec else ''}", pred)
    cos = lambda a, b: len(set(a) & set(b)) / math.sqrt(max(1, len(a) * len(b)))
    T = [traits(k, "gcl") for k, _ in d]
    sim = [sorted((cos(T[i], T[j]) for j in range(N) if j != i and y[j] >= 8), reverse=True)[:3] for i in range(N)]
    p("ressemblance aux 3 plus proches aimées", np.array([sum(s) / 3 for s in sim]))
