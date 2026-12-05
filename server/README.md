# Serveur Node.js d'I Want This

Sert le site construit (`dist/`) et personnalise l'aperçu des liens partagés
(WhatsApp, Messenger, e-mail…) :

| Lien partagé | Aperçu |
|---|---|
| `https://iwantthis.gift/?e=CODE` (ou `/e/CODE`) | 💌 Invitation : nom de l'événement, date, image de l'événement |
| `https://iwantthis.gift/?l=TOKEN` (ou `/l/TOKEN`) | 🎁 La liste d'envies de <prénom> |
| `https://iwantthis.gift/?g=TOKEN` (ou `/g/TOKEN`) | 🎁 Cadeau commun pour <prénom> : le cadeau, son image, la date |

Les informations viennent de la fonction Supabase `share_preview` (nom, date et image
de l'événement, ou prénom du propriétaire de la liste — rien d'autre), seulement pour
qui possède le code du lien. Aucune dépendance npm : Node 18 ou plus suffit.

## Déploiement (ordiman)

```bash
npm ci
npm run build      # produit dist/
npm start          # = node server/server.mjs
```

Variables facultatives : `PORT` (défaut 3000), `HOST` (adresse d'écoute, par ex. `172.17.0.1` pour n'écouter que sur le pont Docker derrière Caddy ; défaut : toutes), `STATIC_DIR` (défaut `dist/`),
`SITE_URL` (défaut `https://iwantthis.gift/`), `SUPABASE_URL`, `SUPABASE_ANON_KEY`
(défauts : le projet de production ; la clé anon est publique).

À chaque nouvelle version : `git pull`, `npm ci`, `npm run build`, puis redémarrer l'application.

## IndexNow (Bing, et donc ChatGPT)

Au démarrage, le serveur compare les pages publiques du sitemap (`dist/sitemap.xml`) à la dernière
version signalée et envoie à [IndexNow](https://www.indexnow.org/) la liste de celles qui ont changé.
Bing les reprend alors en quelques heures au lieu d'attendre le passage de son robot.

- Rien à faire : il suffit de redémarrer le serveur après `npm run build`, comme d'habitude.
  Le journal affiche par exemple `IndexNow : 3 page(s) signalée(s) (200) : …` ou `IndexNow : aucune page publique modifiée`.
- Mémoire des envois : `server/.indexnow-derniere.json` (hors Git ; le supprimer renvoie tout au prochain démarrage).
- À la main : `npm run indexnow` (pages modifiées), `node server/indexnow.mjs --tout` (toutes), `--essai` (sans envoyer).
- Clé : fichier `public/dff200f85dd487821d99b6ee85f986aa.txt` (publique par nature, Bing vérifie qu'elle est servie par le site). Ne pas le supprimer.
- Désactiver : `INDEXNOW=0`. Ignoré automatiquement quand `SITE_URL` est une adresse locale.
