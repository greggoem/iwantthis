// Amazon Creators API (remplace la PA-API 5, retirée en mai 2026) : titre, image et prix d'une fiche Amazon
// par l'API officielle, au lieu de lire la page (interdit par le règlement du Programme Partenaires).
//
// INACTIF tant que les secrets AMAZON_CREATORS_CLIENT_ID et AMAZON_CREATORS_CLIENT_SECRET ne sont pas définis
// dans Supabase → Edge Functions → Secrets. Conditions d'Amazon pour obtenir ces identifiants (Associates Central
// → « API Creators ») : compte Partenaires approuvé sur la boutique + au moins 10 ventes qualifiées sur 30 jours.
//
// Docs : https://affiliate-program.amazon.com/creatorsapi/docs/en-us/get-started/using-curl
// Les identifiants sont valables sur toutes les boutiques ; région Europe = jeton chez api.amazon.co.uk.
// Fichier identique dans link-preview/ et refresh-previews/ (garder les deux copies alignées).

export type Net = { post: (url: string, body: unknown, headers: Record<string, string>) => Promise<unknown> }

/** Boutiques couvertes et ID de suivi (publics : ils apparaissent déjà dans chaque lien partenaire) */
export const AMAZON_STORES: Record<string, { marketplace: string; tag: string }> = {
  'amazon.com.be': { marketplace: 'www.amazon.com.be', tag: 'iwantthis016-21' },
  'amazon.fr': { marketplace: 'www.amazon.fr', tag: 'iwantthis0e2-21' },
  'amazon.nl': { marketplace: 'www.amazon.nl', tag: 'iwantthis05-21' },
}

const TOKEN_URL = 'https://api.amazon.co.uk/auth/o2/token'
const API = 'https://creatorsapi.amazon/catalog/v1'
export const RESOURCES = ['itemInfo.title', 'images.primary.large', 'offersV2.listings.price']

/** Lien de fiche Amazon d'une boutique couverte → { asin, store } ; sinon null */
export function amazonProduct(raw: string): { asin: string; store: string } | null {
  let u: URL
  try { u = new URL(raw) } catch { return null }
  const host = u.hostname.toLowerCase().replace(/^(www|smile|m)\./, '')
  if (!AMAZON_STORES[host]) return null
  const m = u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/asin)\/([A-Z0-9]{10})(?:[/?]|$)/i)
  return m ? { asin: m[1].toUpperCase(), store: host } : null
}

export type Creds = { id: string; secret: string }
export function credsFromEnv(get: (k: string) => string | undefined): Creds | null {
  const id = get('AMAZON_CREATORS_CLIENT_ID')?.trim(), secret = get('AMAZON_CREATORS_CLIENT_SECRET')?.trim()
  return id && secret ? { id, secret } : null
}

let cached: { token: string; until: number } | null = null
async function token(c: Creds, net: Net): Promise<string> {
  if (cached && cached.until > Date.now()) return cached.token
  // deno-lint-ignore no-explicit-any
  const r = await net.post(TOKEN_URL, { grant_type: 'client_credentials', client_id: c.id, client_secret: c.secret, scope: 'creatorsapi::default' }, {}) as any
  if (!r?.access_token) throw new Error('Amazon : jeton refusé')
  cached = { token: r.access_token, until: Date.now() + (Number(r.expires_in) || 3600) * 1000 - 120_000 }
  return cached.token
}
export function resetTokenCache() { cached = null }

export type AmazonItem = { asin: string; title?: string; image?: string; price?: number; currency?: string }

/** Lit 1 à 10 fiches d'une même boutique. Les ASIN introuvables sont simplement absents du résultat. */
export async function getItems(asins: string[], store: string, c: Creds, net: Net): Promise<Map<string, AmazonItem>> {
  const s = AMAZON_STORES[store]
  if (!s) throw new Error(`Boutique non couverte : ${store}`)
  const t = await token(c, net)
  // deno-lint-ignore no-explicit-any
  const r = await net.post(`${API}/getItems`, {
    itemIds: asins.slice(0, 10), itemIdType: 'ASIN', marketplace: s.marketplace, partnerTag: s.tag, resources: RESOURCES,
  }, { Authorization: `Bearer ${t}`, 'x-marketplace': s.marketplace }) as any
  const out = new Map<string, AmazonItem>()
  for (const it of r?.itemsResult?.items ?? []) {
    const asin = String(it.asin ?? it.ASIN ?? '').toUpperCase()
    if (!asin) continue
    const money = (it.offersV2?.listings ?? [])[0]?.price?.money
    const amount = Number(money?.amount)
    out.set(asin, {
      asin,
      title: it.itemInfo?.title?.displayValue ?? undefined,
      image: it.images?.primary?.large?.url ?? undefined,
      price: Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : undefined,
      currency: money?.currency ?? undefined,
    })
  }
  return out
}

/** Réseau réel (fetch) */
export const amazonNet: Net = {
  post: async (url, body, headers) => {
    const res = await fetch(url, {
      method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
    })
    const txt = await res.text()
    if (!res.ok) throw new Error(`Amazon ${res.status} : ${txt.slice(0, 200)}`)
    return JSON.parse(txt)
  },
}
