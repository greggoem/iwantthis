// Edge Function « refresh-previews » : relit les liens des envies incomplètes (sans image, sans prix, sans titre,
// ou en lien court Google) et complète ce qui manque. Lancée chaque nuit par la base (pg_cron → pg_net)
// avec une clé à usage interne. Ne remplace jamais une image, un prix ou un titre déjà renseignés.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { computePreview } from './core.ts'
import { isShortLink, isJunkImage } from './parse.ts'
import { amazonProduct, credsFromEnv, getItems, amazonNet } from './amazon.ts'

// empreinte SHA-256 de la clé (la clé elle-même n'est pas dans le code)
const KEY_SHA256 = 'bed371204f9155b739062cb45700073b0d2a7fb7ee19d1fed4489cd8ff8f2379'

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } })
const looksLikeHost = (t: string) => /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(t.trim())

type Row = { id: string; url: string; image_url: string | null; title: string | null; price: number | null; preview_checked_at: string | null }

const RETRY_DAYS = 7          // une envie qui reste incomplète est retentée une fois par semaine
const MAX_ITEMS = 30          // par passage (le service d'aperçu gratuit est limité à 50 lectures par jour)
const TIME_BUDGET_MS = 110_000

const missing = (r: Row) => {
  const m: string[] = []
  if (!r.image_url || isJunkImage(r.image_url)) m.push('image')
  if (r.price === null) m.push('price')
  if (!r.title?.trim() || looksLikeHost(r.title)) m.push('title')
  try { if (isShortLink(new URL(r.url))) m.push('url') } catch { return [] }
  return m
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405)
  if (await sha256(req.headers.get('x-refresh-key') ?? '') !== KEY_SHA256) return json({ error: 'Refusé' }, 403)
  let body: { limit?: number; ids?: string[]; force?: boolean } = {}
  try { body = await req.json() } catch { /* défauts */ }
  const limit = Math.min(Math.max(Number(body.limit) || MAX_ITEMS, 1), 60)
  const t0 = Date.now()

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  if ((body as { amazon?: boolean }).amazon) return json(await refreshAmazon(db))
  const { data: rows, error } = await db.from('items').select('id,url,image_url,title,price,preview_checked_at')
    .or('is_group.is.null,is_group.eq.false').not('url', 'is', null).range(0, 5000)
  if (error) return json({ error: error.message }, 500)
  const since = Date.now() - RETRY_DAYS * 86_400_000
  const only = Array.isArray(body.ids) ? new Set(body.ids.map(String)) : null
  const todo = ((rows ?? []) as Row[])
    .filter((r) => missing(r).length > 0)
    .filter((r) => only ? only.has(r.id) : body.force || !r.preview_checked_at || Date.parse(r.preview_checked_at) < since)
    // jamais essayées d'abord, puis les plus anciennes
    .sort((a, b) => (a.preview_checked_at ?? '').localeCompare(b.preview_checked_at ?? ''))
  const batch = todo.slice(0, limit)

  const results: { id: string; changed: string[]; reason?: string }[] = []
  let i = 0
  const worker = async () => {
    while (i < batch.length && Date.now() - t0 < TIME_BUDGET_MS) {
      const it = batch[i++]
      const want = missing(it)
      const p = await computePreview(it.url)
      const patch: Record<string, string | number> = { preview_checked_at: new Date().toISOString() }
      if (p.url && p.url !== it.url && /^https?:\/\//.test(p.url)) patch.url = p.url
      if (want.includes('image') && p.found && p.image && /^https?:\/\//.test(p.image) && !isJunkImage(p.image)) patch.image_url = p.image.replace(/^http:/, 'https:')
      if (want.includes('price') && p.price !== undefined && (!p.currency || p.currency === 'EUR')) patch.price = p.price
      if (want.includes('title') && p.title && !looksLikeHost(p.title)) patch.title = p.title.slice(0, 200)
      await db.from('items').update(patch).eq('id', it.id)
      const changed = Object.keys(patch).filter((k) => k !== 'preview_checked_at')
      results.push({ id: it.id, changed, reason: changed.length ? undefined : p.reason })
    }
  }
  await Promise.all([worker(), worker(), worker()])
  const fixed = results.filter((r) => r.changed.length).length
  const count = (k: string) => results.filter((r) => r.changed.includes(k)).length
  // trace pour l'administration (passages automatiques et lancés à la main)
  await db.from('preview_check_runs').insert({ candidates: todo.length, tried: results.length, fixed, images: count('image_url'), prices: count('price'), titles: count('title') })
  return json({ candidates: todo.length, tried: results.length, fixed, results })
})

// ---------------------------------------------------------------------------------------------
// Mode « amazon » ({ "amazon": true }) : remet à jour image et prix de TOUTES les envies Amazon
// (.com.be / .fr / .nl) par la Creators API, 10 fiches par appel. Amazon exige un prix affiché de moins
// de 24 h : à lancer chaque jour (tâche pg_cron à créer quand les identifiants seront en place).
// Sans identifiants : ne fait rien.
// deno-lint-ignore no-explicit-any
async function refreshAmazon(db: any) {
  const creds = credsFromEnv((k) => Deno.env.get(k))
  if (!creds) return { skipped: 'Identifiants Creators API absents (AMAZON_CREATORS_CLIENT_ID / _SECRET)' }
  const { data, error } = await db.from('items').select('id,url').not('url', 'is', null)
    .or('url.ilike.%amazon.com.be%,url.ilike.%amazon.fr%,url.ilike.%amazon.nl%').range(0, 5000)
  if (error) return { error: error.message }
  const byStore = new Map<string, Map<string, string[]>>()   // boutique → ASIN → ids d'envies
  for (const r of (data ?? []) as { id: string; url: string }[]) {
    const p = amazonProduct(r.url)
    if (!p) continue
    const m = byStore.get(p.store) ?? new Map<string, string[]>()
    m.set(p.asin, [...(m.get(p.asin) ?? []), r.id]); byStore.set(p.store, m)
  }
  let asked = 0, updated = 0, missingAsins = 0
  const errors: string[] = []
  for (const [store, m] of byStore) {
    const asins = [...m.keys()]
    for (let i = 0; i < asins.length; i += 10) {
      const chunk = asins.slice(i, i + 10); asked += chunk.length
      try {
        const got = await getItems(chunk, store, creds, amazonNet)
        for (const asin of chunk) {
          const it = got.get(asin)
          if (!it) { missingAsins++; continue }
          const patch: Record<string, string | number | null> = { preview_checked_at: new Date().toISOString() }
          if (it.image) patch.image_url = it.image
          // prix seulement en euros ; plus d'offre → prix retiré (un prix Amazon affiché doit être à jour)
          patch.price = it.price !== undefined && (!it.currency || it.currency === 'EUR') ? it.price : null
          const { error: e } = await db.from('items').update(patch).in('id', m.get(asin)!)
          if (!e) updated += m.get(asin)!.length
        }
      } catch (e) { errors.push(`${store} : ${e instanceof Error ? e.message : e}`) }
      await new Promise((r) => setTimeout(r, 1100))   // ~1 requête par seconde (quota de départ d'Amazon)
    }
  }
  return { mode: 'amazon', asked, updated, missingAsins, errors }
}
