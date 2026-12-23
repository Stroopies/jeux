# Pioche (dépôt `jeux`) — règles de travail pour Claude

Appli perso de suggestions de jeux pour Gaylor (et peut-être quelques proches). Statique sur GitHub Pages
(https://stroopies.github.io/jeux), données remplies par un robot GitHub Actions quotidien.
**Contrainte n° 1 : le forfait Claude.** Chaque règle ci-dessous sert à dépenser moins.

## Carte du dépôt (lire SEULEMENT le fichier concerné)
| Chemin | Rôle |
|---|---|
| `index.html`, `style.css` | page et thème (sombre, « mine » : roche, cuivre, pépite) |
| `app.js` | données, état utilisateur (localStorage `pioche.v1`), rendu des 3 onglets, actions |
| `nuage.js` | synchro Firebase (projet de Sillons, doc `utilisateurs/{uid}/pioche/etat`, la modif la plus récente gagne par jeu via `maj`) ; chargé seulement si on se connecte |
| `manifest.webmanifest`, `icon-*.png` | appli installable |
| `series.js` | séries : Découvrir (Populaires / Meilleures / Nouvelles + filtres) / Suivi / Mes séries, fiche, recherche. Modèle pour les futurs médias |
| `scoring.js` | score v7 (PUR, aucun DOM) : note prévue sur 10, plafond par genre |
| `data/*.json` | rempli par le robot (`steam_games` = sorties 60 j, `catalogue_games` = meilleurs jeux de tout Steam, tags en numéros traduits par sa table `tags`, `descriptions` = textes courts, `sheet_steam`, `robot_status`) ou importé du sheet (`sheet_games`, `upcoming`) ; `taxo.json` = genres + filtre adulte |
| `scripts/fetch_steam.py` | robot ; `config.json` = ses seuils ; `data/appid_overrides.json` = corrections manuelles |
| `scripts/fetch_switch.py` → `data/console_games.json` | jeux Switch hors Steam (Wikidata + Wikipédia : note Metacritic ≥ 70, pochette, étiquettes « façon Steam » par `etiquettes`), pochettes des jeux console du sheet, `sur_switch` = appid Steam aussi sur Switch (simple mention ; le filtre Switch ne montre que les jeux sans `ailleurs`, donc ni PC, ni PS4/PS5, ni Xbox récente, ni mobile, demande de Gaylor) ; refait tous les 3 jours ou si le script change ; étape isolée de `robot.yml` |
| `scripts/fetch_series.py`, `.github/workflows/series.yml` | robot des séries (Dig) : lit `dig/serie_liste`, écrit `dig/serie` dans Firestore ; ne journalise que des comptes |
| `tests/` | `test_robot.py` (pytest, fixtures) ; `js/*.test.*` (node --test) |

## Commandes
- Tests JS : `node --test tests/js/*.test.*` (< 1 s, hors ligne)
- Tests robot : `python -m pytest -q` (hors ligne, fixtures)
- Le robot se relance tout seul quand `scripts/fetch_steam.py` ou `config.json` changent (push sur main).
- Robot en essai : `python scripts/fetch_steam.py --limit 5 --dry-run` (l'espace de travail de Claude n'a pas accès à Steam : on teste sur fixtures)
- Aperçu : `python3 -m http.server 8000` + captures Playwright 390 px et 1280 px, seulement si une vue a changé
- Bilan du robot : `git fetch -q origin main && git merge -q --ff-only origin/main && python3 -c "import json;print(json.load(open('data/robot_status.json')))"`

## Règles économes
1. **Jamais d'attente** : ne pas surveiller GitHub Actions ni le déploiement Pages. Pousser, lancer, puis programmer un rappel ; au rappel, une seule commande de vérification.
2. **Petits lots**, tests locaux verts AVANT de pousser. La CI est un filet, pas une étape.
3. **Ne jamais afficher un fichier de `data/` en entier** : requêtes ciblées `python3 -c` / `node -e`.
4. Pas de build, pas de npm, pas de framework.
5. Toute nouvelle source de données = étape isolée du robot, fixture enregistrée, échec non bloquant.

## Invariants
- **Identifiants** : `s<appid>` sinon `t:<titre normalisé>`. Jamais réutilisés. **Chaque note est reliée à un vrai jeu** : lien `sur`, ou `manuel` dans `appid_overrides.json` (appid, `null` = hors Steam, ou `{appid, nom}` pour corriger un nom raccourci). Si un titre change, `suivreAlias` déplace l'ancien identifiant. Un remaster / une édition = **le même jeu** : une seule fiche, celle de la meilleure note SteamDB (`Scoring.fusionnerEditions`, autres versions dans `editions`) ; un jeu fini masque ses autres éditions.
- **Score personnel = navigateur uniquement.** Tout changement de formule : tests à jour et top 20 avant/après montré à Gaylor.
- **Score v5 (23/12/2026, `scoring.js`) = note prévue sur 10, principe dicté par Gaylor** : part × goûts + (1 − part) × avis du public. La part des goûts dépend de la ressemblance du jeu noté le plus proche (20 % -> 30 ; 35 % -> 50 ; 50 % -> 63 ; 95 % -> 82) : **un jeu qui ne ressemble à rien de connu est jugé sur le public, jamais puni.** Goûts = sa moyenne + apports, positifs ou négatifs, de ses jeux notés (processus gaussien, noyau = cosinus TF-IDF au carré : un jeu très proche écrase un jeu peu proche) + test d'envie. Public = rang SteamDB ou Metacritic ramené à son échelle de notes. Un jeu noté ou testé est toujours prévu sans sa propre réponse. Mesuré sur 238 notes et 95 envies : v3 0,20 / 0,54 ; v4 0,30 / 0,48 ; v5 0,28 / 0,48. Essayé et écarté : simple moyenne pondérée des 3 à 10 voisins (0,23 / 0,38), popularité, qualité par tranche d'avis. 20 premiers : au plus 3 par genre et 2 inspirés du même jeu. Aucun curseur.
- **Écart de qualité (v6, idée de Gaylor, 23/12/2026, jeux et séries)** : l'apport positif d'un jeu connu s'efface si le public le note bien mieux que le candidat (copie ratée d'un jeu adoré) ; l'apport négatif s'efface si le public le note bien moins bien (crème d'un genre dont il n'a testé que du moyen). `garde = exp(−max(0, écart − 0,5) / 0,5)`, écart en points de note publique ; jeu connu sans note publique = supposé moyen. Sous les 2 % les plus mal notés, la note publique continue de descendre (0,1 par point SteamDB, non resserré) et ses goûts partent de plus bas (`malus`). Mesuré : jeux 0,28 / 0,51 (v5 0,28 / 0,48 ; règle inversée : nettement pire) ; séries neutre (0,39 -> 0,38 dans l'essai simplifié). Essayé et écarté : apprendre l'écart à la note du public pour tous les jeux (0,17 / 0,32). Il n'a noté aucun jeu sous 78 sur SteamDB : le bas de l'échelle est un choix, pas une mesure.
- **Échelle resserrée (v7, 23/12/2026)** : `AMPLEUR`, `ECART_PUBLIC`, `TOLERANCE`, `DECLIN` divisés par deux. Ses jeux prévus à 9,4 valaient 8,2, ceux à 5,7 valaient 6,6. Même classement, erreur moyenne 1,20 -> 1,04 (jeux normaux ; 18+ et séries non mesurés). Ne pas ré-étaler pour faire joli. « Repose surtout sur X » (`Scoring.pilier`) : un seul jeu fait plus de 70 % du bonus. Suite du test d'envie (`tirerHaut`) : 80 % de questions prises en haut de la liste, 20 % au hasard ; sans ses 95 réponses la précision tombe à 0,23 / 0,33.
- **Catalogue** (refait le 23/12/2026, Gaylor ne voyait que son sheet) : recherche du store triée par avis (`Reviews_DESC`, jusqu'à 500 pages, SteamDB ≥ 75 et 100 avis) + `IStoreBrowseService/GetItems` par 100, sans clé ; meilleurs de chaque taille (`config.json`), refait chaque semaine ou si ses réglages changent. SteamSpy ne sert plus qu'aux durées. Explorer montre par défaut « À découvrir » = hors sheet (`reglages.source`). « Pour toi » = 5 % les mieux classés. `Scoring.intrus` écarte démos, jeux VR et titres non latins.
- **Jeux adultes** (demande de Gaylor, 23/12/2026) : la recherche publique de Steam cache les « adultes seulement » ; `IStoreQueryService/Query` les donne (`update_adultes`, `data/adultes_games.json`, refait tous les 2 jours). Seuils plus bas : 20 avis, SteamDB ≥ 65 ; sous 2 000 avis, qualité comparée entre jeux adultes (tranche « adulte »).
- Robots programmés le soir (19h43 et 20h37 UTC) : GitHub les lance avec des heures de retard.
- Test d'envie : `reglages.test` = `{ids, n: {id: 1-10, 0 = passé}, ordre}`, prolongeable par 30. Les jeux repérés dans le sheet y ont 7,5 de moyenne, les sorties récentes 5,1 : cet écart est isolé dans l'apprentissage et n'est pas utilisé dans le score.
- Un **abandon n'est pas un signal négatif** ; « Pas pour moi » masque sans toucher aux goûts. Un jeu **en pause peut être noté** (il reste en pause, sa note compte dans les goûts, jamais comparé à lui-même). Les 350 jeux du sheet sont du repérage, pas des envies.
- **Jeux normaux et 18+ entièrement séparés** (demande de Gaylor, 23/12/2026) : bascule « Jeux / 18+ » (`S.monde`) sur les trois onglets, notes, test, comparaisons et rangs calculés à part. Adulte = `estAdulte` : classement à la main (`reglages.mondes`), sinon fichier du robot, sinon « hentai »/« nsfw » dans les 8 premières étiquettes. L'accueil ne montre que les jeux normaux. Coop : pas que le lundi.
- Onglet « Mes goûts » : `Scoring.goutsParTag`, écart à sa moyenne par étiquette ; sert à comprendre, n'entre pas dans le score.
- Détail d'une carte : le calcul exact de la prévision (`x.part`, `x.gouts`, `x.public`, `x.a`) et les tags partagés (`res.communs`). Toute nouvelle formule doit rester explicable ainsi. « Comme X » = le jeu noté le plus ressemblant (`a.proche`), pas le mieux noté ; c'est aussi lui que compte la limite de 2 par jeu dans les 20 premiers. « Terrain inconnu » (`x.inconnu`) : aucun jeu noté à plus de 0,4 de ressemblance.
- Ma pile, colonne « Prévu » : `res.estimer(jeu)` = note prévue sans sa propre note. Moyennes prévues : environ 7,7 pour ses 9-10 ; 7,2 pour ses 5 et moins.
- Même origine que Sillons (`stroopies.github.io`) : clés localStorage préfixées `pioche.`.
- Interface et textes en **français**.
- **Notes de Gaylor = privées** : `localStorage pioche.base` + Firestore `utilisateurs/{uid}/pioche/base`, jamais dans ce dépôt public (ni ses listes de films, séries, animés, webtoons). Retirées du dépôt le 22/12/2026, historique git compris.

## Dig (décidé le 22/12/2026 : Pioche s'étend aux autres médias, un à la fois, séries d'abord)
- Nom affiché : Dig (les clés `pioche.*` et l'adresse `/jeux` ne changent pas). Accueil = nouveautés bien notées, un rail par média. Suivi par saison ou chapitre, jamais par épisode. Pas de score de goûts hors jeux avant un test réussi. « jpp » dans le sheet = abandonné.
- Sources, dans leurs conditions d'usage personnel : fichiers officiels IMDb (`datasets.imdbws.com`), TVmaze (dates), API officielle MyAnimeList, TMDB en complément. Leurs données restent dans un espace privé, jamais publiées ici. Pas de scraping, pas d'AniList. Chapitres de webtoon saisis à la main.
- **Pas de second dépôt** : le robot de ce dépôt écrit les listes et les données IMDb/MAL dans Firestore (`utilisateurs/{uid}/dig/<media>`, accès réservé à Gaylor) avec un compte de service en secret GitHub `FIREBASE_SERVICE_ACCOUNT`. Journaux publics : seulement des comptes, jamais un titre, une note, un uid ni un extrait de clé (modèle : `robot/firestore_gouts.py` de Sillons).
- **Navigation (réunion 2, 22/12/2026)** : le média (barre du bas sur téléphone), puis toujours Découvrir / Suivi / Mes … Toucher une carte ouvre la fiche. Jeux à aligner plus tard, avec son accord.
- **Score séries (23/12/2026) = même règle que les jeux** (demande de Gaylor) : note prévue = part × goûts + (1 − part) × public, via `Scoring.apprendre/apports/melanger`, mêmes réglages. Étiquettes = thèmes `th` écrits par le robot (`themes_wiki` : genres, sujets, créateurs, lieux Wikidata + catégories Wikipédia, nettoyés) + leurs mots, présents dans 5 séries au moins, sans ordre (`egal`). Public = (votes × note IMDb + 5 000 × 7) / (votes + 5 000), situé parmi les séries qu'il a notées. Testé sur 84 notes, chaque série sans la sienne : corrélation 0,43 (IMDb seul 0,37 à 0,38 ; ancien ajustement ridge 0,39), erreur 1,15 -> 1,01 ; écart faible, à remesurer à 150 notes. La ressemblance seule ne prédit presque rien (0,1). Moins de 20 notes ou thèmes absents : score public. « Meilleures » : score public ≥ 7,5 (1 000 max).
- **« Populaires »** doit ressembler au classement IMDb (tvmeter, fondé sur les pages vues), dont la copie automatique est interdite : vues Wikipédia en anglais des 7 derniers jours (Wikidata relie les identifiants IMDb). Secours : votes IMDb gagnés, puis poids TVmaze. Seulement les séries ayant sorti un épisode dans la période choisie (`reglages.periode`, 31 jours par défaut ; champ `de` du catalogue).
- **Pendant la construction, rien ne doit attendre le lendemain** (demande de Gaylor, 22/12/2026) : choisir des sources qui ont déjà un historique, relancer le robot tout de suite. L'index TVmaze du jour est gardé en cache GitHub (données publiques seulement).
- **Animés** : tout le genre Animation d'IMDb, occidental compris, sort des séries (il garde ceux déjà dans ses listes en attendant l'onglet Animés). Documentaires : `reglages.docs`. Langues masquées : `reglages.langues`, langues indiennes par défaut.
- Refusé : épisodes cochés, notifications, statistiques, « où regarder », curseurs. Ensuite : « Ce soir » (3 propositions), import des séries de « To Watch ».
