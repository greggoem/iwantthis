import { amazonProduct, getItems, resetTokenCache, credsFromEnv, RESOURCES, type Net } from './amazon.ts'
const eq = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} != ${JSON.stringify(b)}`) }

Deno.test('amazonProduct', () => {
  eq(amazonProduct('https://www.amazon.com.be/LEGO/dp/b0cwh4j73z/ref=x?tag=autre-21'), { asin: 'B0CWH4J73Z', store: 'amazon.com.be' })
  eq(amazonProduct('https://amazon.fr/gp/product/B01B134H4Y'), { asin: 'B01B134H4Y', store: 'amazon.fr' })
  eq(amazonProduct('https://www.amazon.de/dp/B01B134H4Y'), null)
  eq(amazonProduct('https://www.amazon.nl/s?k=lego'), null)
  eq(amazonProduct('pas un lien'), null)
})

Deno.test('credsFromEnv', () => {
  eq(credsFromEnv(() => undefined), null)
  eq(credsFromEnv((k) => ({ AMAZON_CREATORS_CLIENT_ID: 'a', AMAZON_CREATORS_CLIENT_SECRET: ' b ' } as Record<string, string>)[k]), { id: 'a', secret: 'b' })
})

Deno.test('getItems : jeton puis getItems, réponse décodée, jeton réutilisé', async () => {
  resetTokenCache()
  const calls: { url: string; body: any; headers: Record<string, string> }[] = []
  const net: Net = { post: async (url, body, headers) => {
    calls.push({ url, body, headers })
    if (url.includes('/auth/o2/token')) return { access_token: 'T', expires_in: 3600 }
    return { itemsResult: { items: [
      { asin: 'B01B134H4Y', itemInfo: { title: { displayValue: 'Caserne' } }, images: { primary: { large: { url: 'https://m.media-amazon.com/images/I/x.jpg' } } },
        offersV2: { listings: [{ price: { money: { amount: 59.49, currency: 'EUR' } } }] } },
      { asin: 'B08R7VGQKY', itemInfo: { title: { displayValue: 'Dobble' } } },
    ] } }
  } }
  const c = { id: 'i', secret: 's' }
  const r = await getItems(['B01B134H4Y', 'B08R7VGQKY'], 'amazon.fr', c, net)
  eq(r.get('B01B134H4Y'), { asin: 'B01B134H4Y', title: 'Caserne', image: 'https://m.media-amazon.com/images/I/x.jpg', price: 59.49, currency: 'EUR' })
  eq(r.get('B08R7VGQKY')?.price, undefined)
  eq(calls[0].url, 'https://api.amazon.co.uk/auth/o2/token')
  eq(calls[0].body.scope, 'creatorsapi::default')
  eq(calls[1].url, 'https://creatorsapi.amazon/catalog/v1/getItems')
  eq(calls[1].headers, { Authorization: 'Bearer T', 'x-marketplace': 'www.amazon.fr' })
  eq([calls[1].body.marketplace, calls[1].body.partnerTag, calls[1].body.itemIdType, calls[1].body.resources], ['www.amazon.fr', 'iwantthis0e2-21', 'ASIN', RESOURCES])
  await getItems(['B01B134H4Y'], 'amazon.com.be', c, net)
  eq(calls.filter((x) => x.url.includes('token')).length, 1)
  eq(calls[2].body.partnerTag, 'iwantthis016-21')
})
