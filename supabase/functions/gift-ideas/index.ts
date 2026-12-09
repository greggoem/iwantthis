// Edge Function « gift-ideas » : idées de cadeaux sur mesure.
// 1. Claude propose des idées adaptées (pour moi / un enfant / un proche, âge, goûts, budget).
// 2. Chaque idée est reliée à un vrai produit du catalogue bol.com (photo, prix indicatif, lien).
// 3. Sans clé Claude, repli sur nos sélections /idees/ (recherche par mots-clés).
// Secrets : ANTHROPIC_API_KEY, BOL_CATALOG_CLIENT_ID / BOL_CATALOG_CLIENT_SECRET (sinon BOL_CLIENT_ID / BOL_CLIENT_SECRET).
// Réservée aux utilisateurs connectés ; environ 15 demandes par personne et par jour.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const MODEL = 'claude-sonnet-5-5'
const DAILY_LIMIT = 15
const SITE = 'https://iwantthis.gift'
const USAGE = new Map<string, number[]>()

type Who = 'me' | 'child' | 'other'
interface Ask { who: Who; age: number | null; gender: 'h' | 'f' | 'x'; relation: string; likes: string; budget: string; exclude: string[] }
interface Idea { title: string; why: string; search: string; budget?: string }
interface Product { title: string; url: string; image: string | null; price: number | null; shop: string }
export interface Result { title: string; why: string; product: Product | null; searchUrl: string; source: 'ia' | 'selection' }

const clean = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n)

function parseAsk(b: Record<string, unknown>): Ask | string {
  const who = (['me', 'child', 'other'] as const).find(w => w === b.who) ?? 'me'
  const ageN = Number(b.age)
  const age = Number.isFinite(ageN) && ageN >= 0 && ageN <= 110 ? Math.round(ageN) : null
  const gender = (['h', 'f', 'x'] as const).find(g => g === b.gender) ?? 'x'
  const likes = clean(b.likes, 600)
  if (likes.length < 3) return 'Dites en quelques mots ce que la personne aime.'
  return {
    who, age, gender, relation: clean(b.relation, 60), likes,
    budget: clean(b.budget, 20),
    exclude: Array.isArray(b.exclude) ? b.exclude.slice(0, 40).map(x => clean(x, 120)) : [],
  }
}

function describe(a: Ask): string {
  const g = a.gender === 'h' ? 'un homme' : a.gender === 'f' ? 'une femme' : 'une personne'
  const kid = a.gender === 'h' ? 'un garçon' : a.gender === 'f' ? 'une fille' : 'un enfant'
  const age = a.age !== null ? ` de ${a.age} ans` : ''
  const budget = a.budget ? ` Budget par cadeau : ${a.budget === 'plus' ? 'plus de 100 €' : 'jusqu\'à ' + a.budget + ' €'}.` : ''
  const subject = a.who === 'child' ? `${kid}${age}` : `${g}${age}`
  const intro = a.who === 'me'
    ? `Je suis ${subject} et je prépare ma propre liste d'envies.`
    : a.who === 'child'
      ? `Je suis parent et je prépare la liste d'envies de mon enfant, ${subject}.`
      : `Je cherche un cadeau à offrir à ${a.relation ? a.relation + ', ' : ''}${subject}.`
  const ex = a.exclude.length ? ` Déjà dans la liste ou déjà proposé (à éviter) : ${a.exclude.join(' ; ')}.` : ''
  return `${intro} Ce que la personne aime : ${a.likes}.${budget}${ex}`
}

// ---------- Claude ----------
async function askClaude(key: string, a: Ask): Promise<Idea[]> {
  const system = `Tu es le conseiller cadeaux du site belge I Want This (listes d'envies partagées).
Propose 9 idées de cadeaux concrètes, variées (pas 9 fois la même catégorie) et adaptées à l'âge, aux goûts et au budget.
Chaque idée doit correspondre à un produit qu'on trouve facilement en Belgique sur bol.com (marque et modèle quand c'est utile).
Pour un enfant : jouets et livres adaptés à son âge, rien de dangereux. Pas d'alcool, de tabac, d'arme, de médicament ni de cadeau intime.
Réponds UNIQUEMENT avec du JSON, sans texte autour, au format :
{"ideas":[{"title":"nom court du cadeau en français","why":"une phrase qui explique pourquoi ça plaira, en vouvoyant","search":"requête de recherche bol.com en néerlandais, 2 à 5 mots, avec la marque si utile","budget":"ordre de prix, ex. 25 €"}]}`
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: 1800, system, messages: [{ role: 'user', content: describe(a) }] }),
    signal: AbortSignal.timeout(40000),
  })
  if (!res.ok) throw new Error(`Claude : HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
  const j = await res.json()
  const text = (j?.content ?? []).map((c: { text?: string }) => c.text ?? '').join('')
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) throw new Error('Claude : réponse illisible')
  const ideas = (JSON.parse(m[0])?.ideas ?? []) as Idea[]
  return ideas.filter(i => i && i.title && i.search).slice(0, 9).map(i => ({
    title: clean(i.title, 90), why: clean(i.why, 260), search: clean(i.search, 80), budget: clean(i.budget, 20),
  }))
}

// ---------- bol.com (catalogue) ----------
let bolCache: { token: string; until: number } | null = null
async function bolToken(): Promise<string | null> {
  if (bolCache && bolCache.until > Date.now()) return bolCache.token
  // identifiants « Open API » dédiés au catalogue s'ils existent, sinon ceux du relevé des revenus
  const id = (Deno.env.get('BOL_CATALOG_CLIENT_ID') ?? Deno.env.get('BOL_CLIENT_ID'))?.trim()
  const secret = (Deno.env.get('BOL_CATALOG_CLIENT_SECRET') ?? Deno.env.get('BOL_CLIENT_SECRET'))?.trim()
  if (!id || !secret) return null
  const res = await fetch('https://login.bol.com/token?grant_type=client_credentials', {
    method: 'POST', headers: { Accept: 'application/json', Authorization: 'Basic ' + btoa(`${id}:${secret}`) },
  })
  if (!res.ok) return null
  const j = await res.json()
  bolCache = { token: j.access_token, until: Date.now() + (Number(j.expires_in ?? 250) - 30) * 1000 }
  return bolCache.token
}

// deno-lint-ignore no-explicit-any
const pick = (o: any, ...paths: string[]) => {
  for (const p of paths) {
    const v = p.split('.').reduce((x, k) => (x == null ? x : x[k]), o)
    if (v != null && v !== '') return v
  }
  return null
}

async function bolSearch(token: string, q: string, raw = false) {
  const u = new URL('https://api.bol.com/marketing/catalog/v1/products/search')
  u.search = new URLSearchParams({
    'search-term': q, 'country-code': 'BE', 'page-size': '4',
    'include-image': 'true', 'include-offer': 'true', 'include-rating': 'false',
  }).toString()
  const res = await fetch(u, { headers: { Accept: 'application/json', 'Accept-Language': 'nl', Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(12000) })
  if (raw) return { status: res.status, body: (await res.text()).slice(0, 4000) }
  if (!res.ok) return null
  const j = await res.json()
  const list = (j?.results ?? j?.products ?? []) as unknown[]
  for (const r of list) {
    const prod = pick(r, 'product') ?? r
    const url = pick(prod, 'url', 'urls.0.value', 'productUrl') as string | null
    const title = pick(prod, 'title') as string | null
    if (!url || !title) continue
    const image = pick(prod, 'image.url', 'images.0.url', 'image.renditions.0.url', 'imageUrl') as string | null
    const price = Number(pick(r, 'offer.price', 'offer.price.amount', 'bestOffer.price', 'offers.0.price'))
    return { title: clean(title, 160), url, image, price: Number.isFinite(price) ? price : null, shop: 'bol.com' } as Product
  }
  return null
}

const bolSearchUrl = (q: string) => `https://www.bol.com/be/nl/s/?searchtext=${encodeURIComponent(q)}`

// ---------- Repli : nos sélections ----------
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
async function fromSelections(a: Ask): Promise<Result[]> {
  const res = await fetch(`${SITE}/idees/data.json`, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) return []
  // deno-lint-ignore no-explicit-any
  const data = await res.json() as { guides: any[] }
  const words = norm(a.likes).split(/[^a-z0-9]+/).filter(w => w.length > 3)
  const kidGuide = (slug: string) => /3-5|6-8|9-12|ados/.test(slug)
  const scored: { s: number; r: Result }[] = []
  for (const g of data.guides) {
    if (a.who === 'child' ? !kidGuide(g.slug) : kidGuide(g.slug) && (a.age ?? 30) >= 16) continue
    if (a.gender === 'h' && /elle/.test(g.slug)) continue
    if (a.gender === 'f' && /-lui/.test(g.slug)) continue
    for (const s of g.sections) for (const it of s.items) {
      const hay = norm(`${it.name} ${it.text} ${s.title} ${g.title}`)
      const s_ = words.reduce((n, w) => n + (hay.includes(w) ? 2 : 0), 0) + (it.popular ? 1 : 0)
      scored.push({ s: s_, r: { title: it.name, why: it.text, product: { title: it.name, url: it.url, image: it.image, price: null, shop: it.shop }, searchUrl: it.url, source: 'selection' } })
    }
  }
  return scored.filter(x => x.s > 0).sort((x, y) => y.s - x.s).slice(0, 9).map(x => x.r)
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405)

  const auth = req.headers.get('Authorization') ?? ''
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } })
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return json({ error: 'Connectez-vous pour obtenir des idées sur mesure.' }, 401)

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return json({ error: 'Requête invalide' }, 400) }

  // diagnostic : le catalogue bol.com répond-il ? (requête fixe, renvoie seulement le premier produit lu)
  if (body.probe === 'bol') {
    const t = await bolToken()
    const raw = t ? await bolSearch(t, 'lego duplo', true) as { status: number; body: string } : null
    return json({ token: !!t, claude: !!Deno.env.get('ANTHROPIC_API_KEY'), status: raw?.status ?? null,
      parsed: t ? await bolSearch(t, 'lego duplo') : null, sample: raw ? raw.body.slice(0, 1500) : null })
  }

  const ask = parseAsk(body)
  if (typeof ask === 'string') return json({ error: ask }, 400)

  // limite par personne (en mémoire de la fonction : approximative, sans rien enregistrer)
  const now = Date.now()
  const hits = (USAGE.get(user.id) ?? []).filter(t => now - t < 864e5)
  if (hits.length >= DAILY_LIMIT) return json({ error: `Vous avez atteint la limite de ${DAILY_LIMIT} recherches par jour. Revenez demain !` }, 429)
  hits.push(now); USAGE.set(user.id, hits)

  const key = Deno.env.get('ANTHROPIC_API_KEY')?.trim()
  if (!key) {
    const results = await fromSelections(ask)
    return json({ mode: 'selection', results })
  }
  let ideas: Idea[]
  try { ideas = await askClaude(key, ask) } catch (e) {
    const detail = String((e as Error).message).replace(/sk-ant-[\w-]+/g, '…').slice(0, 240)
    console.error('gift-ideas Claude', detail)
    return json({ mode: 'selection', results: await fromSelections(ask), detail, warning: 'Le conseiller est indisponible pour l’instant : voici des idées de nos sélections.' })
  }
  const token = await bolToken()
  const results: Result[] = await Promise.all(ideas.map(async i => ({
    title: i.title, why: i.why, source: 'ia' as const, searchUrl: bolSearchUrl(i.search),
    product: token ? await bolSearch(token, i.search).catch(() => null) as Product | null : null,
  })))
  return json({ mode: 'ia', results })
})
