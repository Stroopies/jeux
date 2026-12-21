# Jeux — suggestions

Prototype qui reprend l'onglet « Video games » du Google Sheet : suggestions classées par score (note, âge, goûts, durée), séparées en très / assez / peu connus.

- `data/sheet_games.json`, `data/played.json`, `data/upcoming.json` : import du sheet (21/12/2026)
- `data/steam_games.json` : nouvelles sorties Steam, remplies chaque jour par le robot (`.github/workflows/robot.yml`)
- `data/sheet_steam.json` : identifiant Steam et note SteamDB à jour des jeux du sheet
- `config.json` : seuils du robot (jours, avis minimum, note SteamDB minimum…)
- `scoring.js` : formules du sheet

La note SteamDB est recalculée à partir des avis Steam (SteamDB interdit le scraping).
Les notes ajoutées dans la page sont gardées dans le navigateur ; « Exporter » télécharge un `played.json` à remettre dans `data/`.
