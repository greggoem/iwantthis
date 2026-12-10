// Edge Function « gift-ideas » : idées de cadeaux sur mesure.
// 1. Claude propose des idées adaptées (pour moi / un enfant / un proche, âge, goûts, budget).
// 2. L'IA choisit le magasin (bol, Amazon, Coolblue, DreamLand, Decathlon…). Chaque idée est reliée à une vraie page produit :
//    chez bol par son catalogue (photo, prix) ; ailleurs par une recherche web (Serper), photo du même produit prise chez bol.
//    Seuls les produits très bien notés par les acheteurs (≥ 4,4/5) sont gardés : étoiles Google de la page du magasin,
//    sinon note du même produit chez bol ; sans note sûre, l'idée est retirée.
// 3. Inspiration : pour les adultes, objets repérés récemment sur des sites de design (flux RSS de Yanko Design),
//    filtrés comme le reste (vraie page produit en Belgique, très bien notée).
// 4. Sans clé Claude, repli sur nos sélections /idees/ (recherche par mots-clés).
// Secrets : ANTHROPIC_API_KEY, SERPER_API_KEY (pages produit hors bol), BOL_CATALOG_CLIENT_ID / BOL_CATALOG_CLIENT_SECRET (sinon BOL_CLIENT_ID / BOL_CLIENT_SECRET).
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
interface Ask { who: Who; age: number | null; gender: 'h' | 'f' | 'x'; relation: string; likes: string; categories: string[]; budget: string; exclude: string[] }
interface Idea { title: string; why: string; search: string; shop: string; q: string; budget?: string }
interface Product { title: string; url: string; image: string | null; price: number | null; shop: string; rating?: number | null; reviews?: number | null; ean?: string | null }

// Seuls les produits très bien notés par les acheteurs sont proposés (note moyenne sur 5, et nombre d'avis quand il est connu)
const MIN_RATING = 4.4
const MIN_REVIEWS = 10
export interface Result { title: string; why: string; product: Product | null; searchUrl: string; source: 'ia' | 'selection' }

const clean = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n)

function parseAsk(b: Record<string, unknown>): Ask | string {
  const who = (['me', 'child', 'other'] as const).find(w => w === b.who) ?? 'me'
  const ageN = Number(b.age)
  const age = Number.isFinite(ageN) && ageN >= 0 && ageN <= 110 ? Math.round(ageN) : null
  const gender = (['h', 'f', 'x'] as const).find(g => g === b.gender) ?? 'x'
  // « J'aime… » et les catégories sont facultatifs : sans rien, on part sur les tendances
  const likes = clean(b.likes, 600)
  const categories = Array.isArray(b.categories) ? b.categories.slice(0, 6).map(x => clean(x, 40)).filter(Boolean) : []
  return {
    who, age, gender, relation: clean(b.relation, 60), likes, categories,
    budget: clean(b.budget, 20),
    exclude: Array.isArray(b.exclude) ? b.exclude.slice(0, 40).map(x => clean(x, 120)) : [],
  }
}

function describe(a: Ask, trending: string[] = [], design: string[] = []): string {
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
  const cats = a.categories.length ? ` Catégories qui l'intéressent : ${a.categories.join(', ')}.` : ''
  const likes = a.likes ? ` Ce que la personne aime : ${a.likes}.` : ''
  const trend = a.likes
    ? ''
    : (a.categories.length
      ? ' Pas de goûts plus précis : dans ces catégories, propose les cadeaux tendance du moment et les valeurs sûres.'
      : ' Aucun goût précisé : propose les cadeaux les plus tendance et les plus offerts en ce moment pour ce profil, des valeurs sûres variées.')
      + (trending.length ? ` Pour t'inspirer, envies souvent ajoutées en ce moment par les membres du site (n'en reprends que celles qui conviennent) : ${trending.join(' ; ')}.` : '')
  const insp = design.length
    ? ` Pour l'esprit « objet design et malin », voici des objets repérés récemment sur des sites de design (souvent des concepts ou des objets non vendus ici) : ${design.join(' ; ')}. Tu peux t'en inspirer pour 2 ou 3 idées, mais seulement avec des produits réellement vendus en Belgique et très bien notés.`
    : ''
  return `${intro}${cats}${likes}${budget}${trend}${insp}${ex}`
}

// ---------- Claude ----------
// Réponse en « JSON Lines » (une idée par ligne) et en flux : chaque idée est utilisable dès qu'elle est écrite.
function parseIdea(line: string): Idea | null {
  const l = line.trim().replace(/^[\[,]+|[\],]+$/g, '').trim()
  if (!l.startsWith('{')) return null
  try {
    const i = JSON.parse(l) as Idea
    if (!i?.title || !i?.search) return null
    const shop = SHOPS[clean(i.shop, 20).toLowerCase()] ? clean(i.shop, 20).toLowerCase() : 'bol'
    return { title: clean(i.title, 90), why: clean(i.why, 260), search: clean(i.search, 80), shop, q: clean(i.q || i.title, 80), budget: clean(i.budget, 20) }
  } catch { return null }
}

async function* claudeStream(key: string, a: Ask, trending: string[] = [], design: string[] = []): AsyncGenerator<Idea> {
  const month = new Date().toLocaleDateString('fr-BE', { month: 'long', year: 'numeric' })
  const system = `Tu es le conseiller cadeaux du site belge I Want This (listes d'envies partagées). Nous sommes en ${month}.
Propose exactement 12 idées de cadeaux concrètes, variées (pas 12 fois la même catégorie) et adaptées à l'âge, aux goûts et au budget.
Ne propose que des produits connus pour être très bien notés par les acheteurs (en moyenne 4,5/5 ou plus, avec beaucoup d'avis) : des valeurs sûres, pas des nouveautés sans avis.
Pour chaque idée, choisis le magasin en ligne belge où on la trouve le plus naturellement, parmi : ${Object.keys(SHOPS).join(', ')}.
Varie les magasins : jouets → dreamland, sport → decathlon, high-tech → coolblue ou mediamarkt, livres/BD/musique/jeux → fnac, LEGO → lego, maison → ikea, mode → zalando ; environ 3 idées sur 12 chez amazon et 3 chez bol.
Nomme un produit précis qu'on trouve dans ce magasin (marque et modèle quand c'est utile) ; les marques propres d'un magasin (Decathlon : Quechua, Domyos, Oxelo, Perfly… ; IKEA) restent chez ce magasin.
Le titre, « q » et « search » désignent exactement le même produit.
Pour un enfant : jouets et livres adaptés à son âge, rien de dangereux. Pas d'alcool, de tabac, d'arme, de médicament ni de cadeau intime.
Réponds UNIQUEMENT avec 12 lignes, une idée par ligne, chacune un objet JSON complet sur une seule ligne, sans tableau ni texte autour :
{"title":"nom court du cadeau en français","why":"une phrase courte qui explique pourquoi ça plaira, en vouvoyant","shop":"un des magasins de la liste","q":"recherche en français dans ce magasin, 2 à 5 mots, marque et modèle","search":"la même recherche en néerlandais pour bol.com, 2 à 5 mots","budget":"ordre de prix, ex. 25 €"}`
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    // pas de réflexion préalable (inutile ici et 10 s d'attente) ; effort « low » recommandé pour les usages sensibles au délai
    body: JSON.stringify({ model: MODEL, max_tokens: 2600, stream: true, thinking: { type: 'between_tools' }, output_config: { effort: 'low' }, system, messages: [{ role: 'user', content: describe(a, trending, design) }] }),
    signal: AbortSignal.timeout(45000),
  })
  if (!res.ok || !res.body) throw new Error(`Claude : HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let sse = '', text = '', n = 0
  const take = function* (final = false) {
    let k: number
    while ((k = text.indexOf('\n')) >= 0 || (final && text.trim())) {
      const line = k >= 0 ? text.slice(0, k) : text
      text = k >= 0 ? text.slice(k + 1) : ''
      const idea = parseIdea(line)
      if (idea && n < 12) { n++; yield idea }
    }
  }
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    sse += value
    let k: number
    while ((k = sse.indexOf('\n')) >= 0) {
      const line = sse.slice(0, k).trim(); sse = sse.slice(k + 1)
      if (!line.startsWith('data:')) continue
      // deno-lint-ignore no-explicit-any
      let ev: any
      try { ev = JSON.parse(line.slice(5)) } catch { continue }
      if (ev.type === 'error') throw new Error(`Claude : ${ev.error?.message ?? 'erreur'}`)
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') { text += ev.delta.text; yield* take() }
    }
  }
  yield* take(true)
  if (n === 0) throw new Error('Claude : réponse illisible')
}

async function askClaude(key: string, a: Ask, trending: string[] = [], design: string[] = []): Promise<Idea[]> {
  const out: Idea[] = []
  for await (const i of claudeStream(key, a, trending, design)) out.push(i)
  return out
}

/** Au plus `n` tâches à la fois (le catalogue bol limite le nombre de requêtes) */
function limiter(n: number) {
  let active = 0
  const queue: (() => void)[] = []
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= n) await new Promise<void>(r => queue.push(r))
    active++
    try { return await fn() } finally { active--; queue.shift()?.() }
  }
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
/** Références de modèle d'une recherche (mots avec un chiffre : « ch720n », « 1000xm5 ») : le produit trouvé doit toutes les porter,
    sinon c'est un autre modèle (ou un accessoire pour ce modèle) */
const packs = (s: string) => norm(s).replace(/(\d+)\s*-?\s*(?:in|en|op)\s*-?\s*(\d+)/g, '$1in$2')   // « 7-en-1 », « 7 in 1 » → « 7in1 »
const models = (q: string) => packs(q).split(/[^a-z0-9]+/).filter(w => /\d/.test(w) && /[a-z]/.test(w) && w.length >= 3)
const sameModel = (q: string, t: string) => { const n = packs(t).replace(/[^a-z0-9]+/g, ''); return models(q).every(m => n.includes(m.replace(/^(\d+)en(\d+)$/, '$1in$2'))) }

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

async function bolSearch(token: string, q: string, raw = false, maxPrice: number | null = null, strict = false, rated = false) {
  const u = new URL('https://api.bol.com/marketing/catalog/v1/products/search')
  u.search = new URLSearchParams({
    'search-term': q, 'country-code': 'BE', 'page-size': '10',
    'include-image': 'true', 'include-offer': 'true', 'include-rating': 'true',
  }).toString()
  const res = await fetch(u, { headers: { Accept: 'application/json', 'Accept-Language': 'nl', Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(12000) })
  if (raw) return { status: res.status, body: (await res.text()).slice(0, 4000) }
  if (!res.ok) return null
  const j = await res.json()
  const list = (j?.results ?? j?.products ?? []) as unknown[]
  // on choisit le résultat qui ressemble le plus à l'idée (et pas un accessoire : housse, chargeur…)
  const words = norm(q).split(/[^a-z0-9]+/).filter(w => w.length > 1)
  const ACCESSORY = /\b(hoes|hoesje|case|beschermhoes|oplader|kabel|adapter|onderdeel|reserve|vervang\w*|oorkussens?|sticker|houder voor|geschikt voor|compatibel\w*|screenprotector)\b/
  let best: { r: unknown; prod: unknown; score: number } | null = null
  for (const r of list) {
    const prod = pick(r, 'product') ?? r
    const title = norm(String(pick(prod, 'title') ?? ''))
    if (!title || !pick(prod, 'url')) continue
    if (!sameModel(q, title)) continue                                // autre modèle que celui de l'idée
    if (ACCESSORY.test(title) && !ACCESSORY.test(norm(q))) continue    // jamais un accessoire à la place du produit
    const score = words.reduce((n, w) => n + (title.includes(w) ? 1 : 0), 0)
    const p = Number(pick(r, 'offer.price'))
    if (maxPrice && Number.isFinite(p) && p > maxPrice) continue   // hors budget (+20 % de tolérance) : on passe au suivant
    if (rated && (bolRating(r) ?? 0) < MIN_RATING) continue          // produit proposé : seulement s'il est très bien noté
    if (!best || score > best.score) best = { r, prod, score }
  }
  // strict (photo d'un produit vendu ailleurs) : la plupart des mots doivent correspondre, sinon pas de photo plutôt qu'une mauvaise
  // sinon (produit proposé tel quel) : au moins la moitié des mots, pour ne pas montrer un autre produit de la même marque
  if (!best || best.score < (strict ? Math.max(2, Math.ceil(words.length * 0.6)) : Math.max(1, Math.ceil(words.length * 0.5)))) return null
  const { r, prod } = best
  const url = pick(prod, 'url', 'urls.0.value', 'productUrl') as string
  const title = pick(prod, 'title') as string
  const image = pick(prod, 'image.url', 'images.0.url', 'image.renditions.0.url', 'imageUrl') as string | null
  const ean = pick(prod, 'ean') as string | null
  const price = Number(pick(r, 'offer.price', 'offer.price.amount', 'bestOffer.price', 'offers.0.price'))
  return { title: clean(title, 160), url, image, price: Number.isFinite(price) && price > 0 ? price : null, shop: 'bol.com', rating: bolRating(r), reviews: null, ean } as Product
}

/** Note moyenne bol (sur 5) d'un résultat de recherche, ou null si le produit n'a pas d'avis */
function bolRating(r: unknown): number | null {
  const v = Number(pick(r, 'rating', 'rating.averageRating', 'rating.average', 'product.rating', 'averageRating'))
  if (!Number.isFinite(v) || v <= 0) return null
  return Math.round((v > 5 ? v / 10 : v) * 10) / 10
}

/** La recherche ne donne qu'une vignette de 250 px : on prend la première photo du produit en ~550 px
    (réponse /media : { images: [{ order, renditions: [{ width, height, url }] }] }) */
async function bolBigImage(token: string, ean: string, tries = 0): Promise<string | null> {
  if (tries < 0) return null
  const res = await fetch(`https://api.bol.com/marketing/catalog/v1/products/${encodeURIComponent(ean)}/media`, {
    headers: { Accept: 'application/json', 'Accept-Language': 'nl', Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000),
  })
  if (res.status === 429) { await new Promise(r => setTimeout(r, 600)); return bolBigImage(token, ean, tries + 1 > 2 ? -99 : tries + 1) }
  if (!res.ok) return null
  const j = await res.json() as { images?: { order?: number; renditions?: { width?: number; url?: string }[] }[] }
  const img = (j.images ?? []).slice().sort((x, y) => (x.order ?? 0) - (y.order ?? 0))[0]
  const r = (img?.renditions ?? []).filter(x => x.url && x.width)
  if (!r.length) return null
  const good = r.filter(x => x.width! >= 400 && x.width! <= 900).sort((x, y) => x.width! - y.width!)[0]
  return (good ?? r.sort((x, y) => y.width! - x.width!)[0]).url!
}

const bolSearchUrl = (q: string) => `https://www.bol.com/be/nl/s/?searchtext=${encodeURIComponent(q)}`

/** Magasins proposés par le conseiller : nom, domaine (pour la recherche web) et forme d'une vraie page produit.
    bol.com passe par son catalogue (photo, prix, lien) ; les autres par une recherche web (Serper, clé SERPER_API_KEY)
    qui donne la page produit du magasin. Jamais de lien vers une page de recherche. */
const SHOPS: Record<string, { name: string; site: string; product: RegExp; pages?: string }> = {
  bol: { name: 'bol.com', site: 'bol.com', product: /bol\.com\/be\/(nl|fr)\/p\// },
  amazon: { name: 'Amazon.com.be', site: 'amazon.com.be', product: /amazon\.com\.be\/(?:.*\/)?(?:dp|gp\/product)\/[A-Z0-9]{10}/ },
  coolblue: { name: 'Coolblue', site: 'coolblue.be', pages: 'coolblue.be/fr/produit', product: /coolblue\.be\/(fr\/produit|nl\/product)\/\d+/ },
  mediamarkt: { name: 'MediaMarkt', site: 'mediamarkt.be', pages: 'mediamarkt.be/fr/product', product: /mediamarkt\.be\/(fr|nl)\/product\/.+\.html/ },
  fnac: { name: 'Fnac', site: 'fr.fnac.be', product: /fnac\.be\/(?:.*\/)?a\d+(?:\/[^/?#]*)?$/ },
  dreamland: { name: 'DreamLand', site: 'dreamland.be', pages: 'dreamland.be/fr/produits', product: /dreamland\.be\/(fr\/produits|nl\/producten)\/.+\/\d+/ },
  decathlon: { name: 'Decathlon', site: 'decathlon.be', pages: 'decathlon.be/fr/p', product: /decathlon\.be\/(fr|nl)\/p\// },
  lego: { name: 'LEGO', site: 'lego.com/fr-be', pages: 'lego.com/fr-be/product', product: /lego\.com\/[a-z-]+\/product\// },
  ikea: { name: 'IKEA', site: 'ikea.com/be', pages: 'ikea.com/be/fr/p', product: /ikea\.com\/be\/(fr|nl)\/p\// },
  zalando: { name: 'Zalando', site: 'zalando.be', product: /zalando\.be\/[^/?#]+\.html$/ },
}

/** Page produit d'un magasin via une recherche web (Google, par Serper) ; null si aucune vraie page produit.
    D'abord dans la partie « fiches produit » du site (Google y renvoie sinon surtout des catégories), puis dans tout le site. */
async function shopProduct(key: string, shop: string, q: string): Promise<{ url: string; title: string; price: number | null; rating: number | null; reviews: number | null } | null> {
  const s = SHOPS[shop]
  const words = norm(q).split(/[^a-z0-9]+/).filter(w => w.length > 2)
  // le titre de la page reprend au moins une partie de la recherche (pas un autre produit du magasin)
  const close = (t: string) => { const n = norm(t); const k = words.filter(w => n.includes(w)).length; return k >= Math.max(1, Math.ceil(words.length * 0.4)) }
  // étoiles affichées par Google sous le lien (avis des acheteurs sur la page du magasin)
  const stars = (o: { rating?: number | string; ratingCount?: number | string }) => {
    const r = Number(String(o.rating ?? '').replace(',', '.')), c = Number(String(o.ratingCount ?? '').replace(/[^\d]/g, ''))
    return { rating: Number.isFinite(r) && r > 0 ? r : null, reviews: Number.isFinite(c) && c > 0 ? c : null }
  }
  // écarte les pages mal notées ; une page sans étoiles reste possible (la note du même produit chez bol est vérifiée ensuite)
  const notBad = (o: { rating?: number | string; ratingCount?: number | string }) => { const st = stars(o); return st.rating === null || (st.rating >= MIN_RATING && (st.reviews === null || st.reviews >= MIN_REVIEWS)) }
  for (const site of s.pages ? [s.pages, s.site] : [s.site]) {
    const res = await fetch('https://google.serper.dev/search', {
      method: 'POST', headers: { 'X-API-KEY': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: `${q} site:${site}`, gl: 'be', hl: 'fr', num: 10 }), signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) { console.warn('gift-ideas serper', shop, res.status); return null }
    const j = await res.json() as { organic?: { link?: string; title?: string; price?: number | string; rating?: number | string; ratingCount?: number | string }[] }
    const hit = (j.organic ?? []).find(o => o.link && s.product.test(o.link.split('?')[0]) && !/\/avis$/.test(o.link) && close(`${o.title ?? ''} ${o.link}`) && sameModel(q, `${o.title ?? ''} ${o.link}`) && notBad(o))
    if (!hit) continue
    let url = hit.link!.split('#')[0]
    // Amazon : adresse courte et propre (le tag partenaire est ajouté au clic, s'il existe)
    const asin = shop === 'amazon' ? url.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/)?.[1] : null
    url = asin ? `https://www.amazon.com.be/dp/${asin}` : url.split('?')[0]
    const title = clean(String(hit.title ?? '').replace(/\s*[|:–-]\s*(Amazon|Coolblue|MediaMarkt|Fnac|Dreamland|DreamLand|Decathlon|LEGO|IKEA|Zalando)[^|]*$/i, ''), 160)
    const price = Number(String(hit.price ?? '').replace(',', '.').replace(/[^\d.]/g, ''))
    return { url, title, price: Number.isFinite(price) && price > 0 ? price : null, ...stars(hit) }
  }
  console.warn('gift-ideas serper sans page produit', shop, q)
  return null
}

/** Relie une idée à un vrai produit (jamais une page de recherche) :
    - magasin choisi par l'IA : sa page produit (recherche web), avec la photo du même produit prise chez bol si elle correspond bien ;
    - sinon (magasin bol, pas de clé Serper ou rien trouvé) : le produit du catalogue bol ;
    - sinon null : l'idée n'est pas affichée. */
async function resolve(token: string | null, i: Idea, maxPrice: number | null): Promise<Product | null> {
  const serper = Deno.env.get('SERPER_API_KEY')?.trim()
  if (i.shop !== 'bol' && serper) {
    const p = await shopProduct(serper, i.shop, i.q).catch(() => null)
    if (p) {
      const photo = token ? await bolSearch(token, i.search, false, null, true).catch(() => null) as Product | null : null
      // note : étoiles Google de la page du magasin, sinon note du même produit chez bol ; sans note sûre, on n'en veut pas
      const rating = p.rating ?? photo?.rating ?? null
      if (rating !== null && rating >= MIN_RATING) {
        const image = photo?.ean ? (await bolBigImage(token!, photo.ean).catch(() => null)) ?? photo.image : photo?.image ?? null
        return { title: p.title || i.title, url: p.url, image, price: p.price, shop: SHOPS[i.shop].name, rating, reviews: p.rating !== null ? p.reviews : null }
      }
    }
  }
  // repli sur bol pour une idée prévue ailleurs : seulement le même produit (correspondance stricte), sinon l'idée est retirée
  const bol = token ? await bolSearch(token, i.search, false, maxPrice, i.shop !== 'bol', true).catch(() => null) as Product | null : null
  if (!bol) return null
  if (bol.ean) bol.image = (await bolBigImage(token!, bol.ean).catch(() => null)) ?? bol.image
  delete bol.ean
  return bol
}

// ---------- Inspiration : sites de design (flux RSS) ----------
// Titres des objets repérés récemment, donnés au conseiller comme source d'inspiration (jamais affichés tels quels).
const INSPIRATION_FEEDS = [
  { name: 'Yanko Design', url: 'https://www.yankodesign.com/feed/' },
]
// rubriques qui parlent d'objets (pas d'offres d'emploi, d'architecture ni de rumeurs de téléphones)
const OBJECT_CATS = /product design|gadget|technology|accessor|kitchen|home|outdoor|lighting|edc|everyday carry|travel|furniture|toys|audio|gaming|shop|deals|watches|bags|pets|bikes|cycling/i
const SKIP_CATS = /job board|architecture|interiors|automotive|concept car|phones|rumou?r/i
let designCache: { at: number; titles: string[] } | null = null
const decode = (t: string) => t.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&#8217;|&rsquo;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/<[^>]+>/g, '').trim()
async function designIdeas(): Promise<string[]> {
  if (designCache && Date.now() - designCache.at < 6 * 3600e3) return designCache.titles
  const titles: string[] = []
  for (const f of INSPIRATION_FEEDS) {
    const res = await fetch(f.url, { headers: { 'User-Agent': 'IWantThis/1.0 (+https://iwantthis.gift)' }, signal: AbortSignal.timeout(5000) }).catch(() => null)
    if (!res?.ok) continue
    const xml = await res.text()
    for (const item of xml.split('<item>').slice(1)) {
      const title = decode(item.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '')
      const cats = [...item.matchAll(/<category>([\s\S]*?)<\/category>/g)].map(m => decode(m[1])).join(' | ')
      if (title && OBJECT_CATS.test(cats) && !SKIP_CATS.test(cats)) titles.push(clean(title, 110))
      if (titles.length >= 15) break
    }
  }
  designCache = { at: Date.now(), titles }
  return titles
}

// ---------- Repli : nos sélections ----------
// deno-lint-ignore no-explicit-any
async function siteData(): Promise<{ guides: any[] } | null> {
  const res = await fetch(`${SITE}/idees/data.json`, { signal: AbortSignal.timeout(8000) }).catch(() => null)
  return res?.ok ? await res.json() : null
}
const kidGuide = (slug: string) => /3-5|6-8|9-12|ados/.test(slug)

/** Tendances du site : envies ajoutées par plusieurs comptes, adaptées au profil (enfant ou adulte) */
// deno-lint-ignore no-explicit-any
function trendingFor(a: Ask, data: { guides: any[] } | null): string[] {
  if (!data) return []
  const out = new Set<string>()
  for (const g of data.guides) {
    if ((a.who === 'child') !== kidGuide(g.slug)) continue
    for (const s of g.sections) for (const it of s.items) if (it.popular) out.add(clean(it.name, 70))
  }
  return [...out].slice(0, 15)
}

async function fromSelections(a: Ask): Promise<Result[]> {
  const data = await siteData()
  if (!data) return []
  const words = norm(`${a.likes} ${a.categories.join(' ')}`).split(/[^a-z0-9]+/).filter(w => w.length > 3)
  const scored: { s: number; r: Result }[] = []
  for (const g of data.guides) {
    if (a.who === 'child' ? !kidGuide(g.slug) : kidGuide(g.slug) && (a.age ?? 30) >= 16) continue
    if (a.gender === 'h' && /elle/.test(g.slug)) continue
    if (a.gender === 'f' && /-lui/.test(g.slug)) continue
    for (const s of g.sections) for (const it of s.items) {
      const hay = norm(`${it.name} ${it.text} ${s.title} ${g.title}`)
      // sans goûts ni catégories : les envies populaires (tendances du site)
      const s_ = words.reduce((n, w) => n + (hay.includes(w) ? 2 : 0), 0) + (it.popular ? 1 : 0) + (words.length ? 0 : 0.5)
      scored.push({ s: s_, r: { title: it.name, why: it.text, product: { title: it.name, url: it.url, image: it.image, price: null, shop: it.shop }, searchUrl: it.url, source: 'selection' } })
    }
  }
  const seen = new Set(a.exclude.map(norm))
  return scored.filter(x => x.s > 0 && !seen.has(norm(x.r.title))).sort((x, y) => y.s - x.s).slice(0, 10).map(x => x.r)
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

  // diagnostic : titres retenus dans les flux d'inspiration design
  if (body.probe === 'design') return json({ titles: await designIdeas() })

  // diagnostic : que renvoie la recherche web pour un magasin ? (liens seulement, jamais la clé)
  if (body.probe === 'serper' && typeof body.shop === 'string' && SHOPS[body.shop] && typeof body.q === 'string') {
    const k = Deno.env.get('SERPER_API_KEY')?.trim()
    if (!k) return json({ serper: false })
    const r = await fetch('https://google.serper.dev/search', {
      method: 'POST', headers: { 'X-API-KEY': k, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: `${clean(body.q, 80)} site:${SHOPS[body.shop].site}`, gl: 'be', hl: 'fr', num: 10 }),
    })
    const t = await r.json().catch(() => null) as { organic?: { link?: string; title?: string }[]; message?: string } | null
    return json({ serper: true, status: r.status, message: t?.message ?? null, links: (t?.organic ?? []).map(o => [o.link, o.title, (o as { rating?: unknown }).rating ?? null, (o as { ratingCount?: unknown }).ratingCount ?? null]),
      found: await shopProduct(k, body.shop, clean(body.q, 80)) })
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
  const [trending, design] = await Promise.all([
    ask.likes ? Promise.resolve([] as string[]) : siteData().then(d => trendingFor(ask, d)),
    // inspiration design pour les adultes (objets malins) ; les enfants ont leurs propres repères
    ask.who === 'child' ? Promise.resolve([] as string[]) : designIdeas().catch(() => [] as string[]),
  ])
  const maxPrice = /^\d+$/.test(ask.budget) ? Number(ask.budget) * 1.2 : null

  // Mode flux (nouvelle page Idées) : une ligne JSON par événement, envoyée dès qu'elle est prête
  //   {type:'idea', i, title, why, searchUrl} → {type:'product', i, product|null} → … → {type:'done'}
  //   repli si Claude ne répond pas : {type:'fallback', results, warning}
  if (body.stream === true) {
    const enc = new TextEncoder()
    const stream = new ReadableStream({
      async start(ctrl) {
        const send = (o: unknown) => ctrl.enqueue(enc.encode(JSON.stringify(o) + '\n'))
        const tokenP = bolToken().catch(() => null)
        const limit = limiter(4)
        const jobs: Promise<void>[] = []
        let n = 0
        try {
          for await (const idea of claudeStream(key, ask, trending, design)) {
            const i = n++
            send({ type: 'idea', i, title: idea.title, why: idea.why, searchUrl: '', shop: SHOPS[idea.shop].name })
            jobs.push(limit(async () => send({ type: 'product', i, product: await resolve(await tokenP, idea, maxPrice) })))
          }
          await Promise.all(jobs)
          send({ type: 'done' })
        } catch (e) {
          const detail = String((e as Error).message).replace(/sk-ant-[\w-]+/g, '…').slice(0, 240)
          console.error('gift-ideas flux', detail)
          await Promise.allSettled(jobs)
          if (n === 0) send({ type: 'fallback', results: await fromSelections(ask), detail, warning: 'Le conseiller est indisponible pour l’instant : voici des idées de nos sélections.' })
          else send({ type: 'done', warning: 'La recherche s’est arrêtée en cours de route : voici les idées déjà trouvées.' })
        }
        ctrl.close()
      },
    })
    return new Response(stream, { headers: { ...CORS, 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' } })
  }

  let ideas: Idea[]
  try { ideas = await askClaude(key, ask, trending, design) } catch (e) {
    const detail = String((e as Error).message).replace(/sk-ant-[\w-]+/g, '…').slice(0, 240)
    console.error('gift-ideas Claude', detail)
    return json({ mode: 'selection', results: await fromSelections(ask), detail, warning: 'Le conseiller est indisponible pour l’instant : voici des idées de nos sélections.' })
  }
  const token = await bolToken()
  const limit = limiter(4)   // le catalogue bol limite le nombre de requêtes
  const results: Result[] = await Promise.all(ideas.map(i => limit(async () => ({
    title: i.title, why: i.why, source: 'ia' as const, searchUrl: '', product: await resolve(token, i, maxPrice),
  }))))
  // sans vrai produit, l'idée n'est pas montrée (pas de lien vers une page de recherche)
  return json({ mode: 'ia', results: results.filter(r => r.product) })
})
