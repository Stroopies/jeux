# Pioche — suggestions de jeux

Score v2 : 50 % qualité (note SteamDB comparée aux jeux qui ont un nombre d'avis similaire) + 50 % ressemblance avec les jeux notés 8 ou plus ; au plus 3 jeux d'un même genre dans les 20 premiers. Statuts (envie, en cours, en pause, fini, pas pour moi) gardés dans le navigateur. Règles de travail : CLAUDE.md.

Prototype qui reprend l'onglet « Video games » du Google Sheet : suggestions classées par score (note, âge, goûts, durée), séparées en très / assez / peu connus.

- `data/sheet_games.json`, `data/played.json`, `data/upcoming.json` : import du sheet (21/12/2026)
- `data/steam_games.json` : nouvelles sorties Steam, remplies chaque jour par le robot (`.github/workflows/robot.yml`)
- `data/sheet_steam.json` : identifiant Steam et note SteamDB à jour des jeux du sheet
- `config.json` : seuils du robot (jours, avis minimum, note SteamDB minimum…)
- `scoring.js` : formules du sheet

La note SteamDB est recalculée à partir des avis Steam (SteamDB interdit le scraping).
Les notes ajoutées dans la page sont gardées dans le navigateur ; « Exporter » télécharge un `played.json` à remettre dans `data/`.

## Robot : vérifier sans rien surveiller
- Chaque passage écrit `data/robot_status.json` ; l'onglet Nouveautés l'affiche (point vert / rouge sur l'onglet).
- Si rien n'est récupéré, le passage échoue et GitHub envoie un mail.
- Liens Steam douteux ou introuvables : listés dans Nouveautés › « Liens Steam à vérifier » ; corriger dans `data/appid_overrides.json`.
- Lancer à la main : onglet Actions › Robot Steam › Run workflow (option « limit » pour tester sur quelques jeux, « dry run » pour ne rien enregistrer).
- Tests hors ligne : `python -m pytest -q` (aucun accès à Steam nécessaire).
