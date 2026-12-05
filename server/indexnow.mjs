// IndexNow : prévient Bing (et Yandex, Seznam, Naver…) quand une page publique change.
// Bing alimente aussi ChatGPT : une page signalée est reprise bien plus vite qu'en attendant le passage du robot.
//
// - Lit les adresses de dist/sitemap.xml et compare chaque page construite à la dernière version signalée
//   (empreintes gardées dans server/.indexnow-derniere.json, hors Git).
// - N'envoie que les pages nouvelles ou modifiées : un simple redémarrage ne renvoie rien.
// - Appelé au démarrage du serveur (server.mjs) ; aussi utilisable à la main :
//     node server/indexnow.mjs            → signale les pages modifiées
//     node server/indexnow.mjs --tout     → signale toutes les pages du sitemap
//     node server/indexnow.mjs --essai    → affiche ce qui serait envoyé, sans rien envoyer
// Désactiver : variable d'environnement INDEXNOW=0.
//
// La clé est publique par nature : Bing vérifie qu'elle est servie à https://iwantthis.gift/<clé>.txt
// (fichier public/<clé>.txt). Pour la changer : nouveau fichier public/<clé>.txt + INDEXNOW_KEY ci-dessous.

import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const INDEXNOW_KEY = 'dff200f85dd487821d99b6ee85f986aa'
const ETAT = path.join(HERE, '.indexnow-derniere.json')
const ENDPOINT = 'https://api.indexnow.org/indexnow'

// /             → dist/index.html
// /tirage-au-sort/ → dist/tirage-au-sort/index.html
// /presse.html  → dist/presse.html
function fichierDe(root, pathname) {
  const p = decodeURIComponent(pathname)
  return path.join(root, p.endsWith('/') ? p + 'index.html' : p)
}

// Empreinte d'une page, sans ce qui change à chaque construction sans changer le contenu
// (noms des fichiers JS/CSS avec leur hachage).
function empreinte(html) {
  const stable = html.replace(/\/assets\/[^"')\s]+/g, '/assets/x')
  return createHash('sha256').update(stable).digest('hex').slice(0, 16)
}

export async function signalerPagesModifiees({ root, site = 'https://iwantthis.gift/', tout = false, essai = false, log = console.log } = {}) {
  if (process.env.INDEXNOW === '0') return { envoyees: [], raison: 'désactivé (INDEXNOW=0)' }
  const base = new URL(site)
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(base.hostname) || base.hostname.endsWith('.local'))
    return { envoyees: [], raison: `site local (${base.hostname}) : rien à signaler` }

  const sitemap = await readFile(path.join(root, 'sitemap.xml'), 'utf8').catch(() => null)
  if (!sitemap) return { envoyees: [], raison: 'pas de sitemap.xml dans ' + root }
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim())
    .filter(u => { try { return new URL(u).host === base.host } catch { return false } })

  const avant = JSON.parse(await readFile(ETAT, 'utf8').catch(() => '{}'))
  const apres = {}
  const aEnvoyer = []
  for (const u of urls) {
    const html = await readFile(fichierDe(root, new URL(u).pathname), 'utf8').catch(() => null)
    if (html == null) continue // page absente du build : on ne la signale pas
    apres[u] = empreinte(html)
    if (tout || avant[u] !== apres[u]) aEnvoyer.push(u)
  }
  if (!aEnvoyer.length) return { envoyees: [], raison: 'aucune page publique modifiée' }
  if (essai) return { envoyees: aEnvoyer, raison: 'essai : rien envoyé' }

  const corps = {
    host: base.host,
    key: INDEXNOW_KEY,
    keyLocation: new URL(`${INDEXNOW_KEY}.txt`, base).href,
    urlList: aEnvoyer,
  }
  const r = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(corps),
    signal: AbortSignal.timeout(15000),
  })
  // 200 = reçu, 202 = reçu (clé en cours de vérification) ; 4xx = clé introuvable, adresses refusées…
  if (r.status !== 200 && r.status !== 202) {
    const texte = await r.text().catch(() => '')
    throw new Error(`IndexNow a répondu ${r.status} ${texte.slice(0, 200)}`)
  }
  // on garde les empreintes de toutes les pages vues (y compris inchangées) pour la prochaine fois
  await writeFile(ETAT, JSON.stringify({ ...avant, ...apres }, null, 2))
  log?.(`IndexNow : ${aEnvoyer.length} page(s) signalée(s) (${r.status}) : ${aEnvoyer.join(', ')}`)
  return { envoyees: aEnvoyer, statut: r.status }
}

// Utilisation en ligne de commande
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const root = path.resolve(process.env.STATIC_DIR || path.join(HERE, '..', 'dist'))
  const site = (process.env.SITE_URL || 'https://iwantthis.gift/').replace(/\/?$/, '/')
  signalerPagesModifiees({ root, site, tout: args.includes('--tout'), essai: args.includes('--essai') })
    .then(r => console.log(r.raison ? `IndexNow : ${r.raison}${r.envoyees.length ? ' — ' + r.envoyees.join(', ') : ''}` : 'IndexNow : terminé'))
    .catch(e => { console.error(e.message); process.exitCode = 1 })
}
