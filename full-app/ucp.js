import https from 'node:https'

// Direct Shopify UCP (Universal Commerce Protocol) — no Prava CLI needed.
// Talks JSON-RPC to catalog.shopify.com/api/ucp/mcp with the agent profile.

const API_HOST = 'catalog.shopify.com'
const API_PATH = '/api/ucp/mcp'
const AGENT_PROFILE = 'https://shopify.dev/ucp/agent-profiles/2026-04-08/valid-with-capabilities.json'

function ucpRequest(body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body)
    const opts = {
      method: 'POST',
      hostname: API_HOST,
      path: API_PATH,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
    }
    const req = https.request(opts, (res) => {
      let data = ''
      res.on('data', (c) => data += c)
      res.on('end', () => {
        try { resolve(JSON.parse(data)) }
        catch { resolve({ error: 'Invalid JSON response', raw: data.slice(0, 500) }) }
      })
    })
    req.on('error', (err) => reject(err))
    req.write(payload)
    req.end()
  })
}

function extractProducts(response) {
  const sc = response?.result?.structuredContent
  if (!sc) return []
  const products = sc.products || []
  return products.map(p => ({
    id: p.id,
    title: p.title,
    description: p.description?.plain || '',
    rating: p.rating ? { value: p.rating.value, count: p.rating.count } : null,
    price_range: p.price_range ? {
      min: (p.price_range.min.amount / 100).toFixed(2),
      max: (p.price_range.max.amount / 100).toFixed(2),
      currency: p.price_range.min.currency,
    } : null,
    media: (p.media || []).map(m => ({ url: m.url, alt: m.alt_text })),
    options: (p.options || []).map(o => ({ name: o.name, values: o.values.map(v => v.label) })),
    variants: (p.variants || []).map(v => ({
      id: v.id,
      title: v.title,
      price: v.price?.amount ? (v.price.amount / 100).toFixed(2) : null,
      currency: v.price?.currency || 'USD',
      available: v.availability?.available ?? false,
      status: v.availability?.status || '',
      options: v.options || [],
      seller: v.seller?.name || '',
      seller_domain: v.seller?.domain || '',
      checkout_url: v.checkout_url || '',
      image: v.media?.[0]?.url || null,
      rating: v.rating ? { value: v.rating.value, count: v.rating.count } : null,
    })),
  }))
}

export async function searchProducts(query, opts = {}) {
  const filters = { available: true }
  if (opts.priceMin || opts.priceMax) {
    filters.price = {}
    if (opts.priceMin) filters.price.min = Math.round(opts.priceMin * 100)
    if (opts.priceMax) filters.price.max = Math.round(opts.priceMax * 100)
  }
  if (opts.shipsTo) filters.ships_to = { country: opts.shipsTo }
  if (opts.categories) filters.categories = opts.categories
  if (opts.attributes) filters.attributes = opts.attributes

  const body = {
    jsonrpc: '2.0',
    method: 'tools/call',
    id: 1,
    params: {
      name: 'search_catalog',
      arguments: {
        meta: { 'ucp-agent': { profile: AGENT_PROFILE } },
        catalog: {
          query,
          filters,
          context: { address_country: opts.shipsTo || 'US' },
          pagination: { limit: opts.limit || 10 },
        },
      },
    },
  }

  try {
    const response = await ucpRequest(body)
    const products = extractProducts(response)
    const pagination = response?.result?.structuredContent?.pagination || {}
    return {
      success: true,
      data: {
        results: products,
        has_more: pagination.has_next_page ?? false,
        total_count: pagination.total_count || 0,
        messages: response?.result?.structuredContent?.messages || [],
      },
    }
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function getProduct(productId, opts = {}) {
  const body = {
    jsonrpc: '2.0',
    method: 'tools/call',
    id: 1,
    params: {
      name: 'get_product',
      arguments: {
        meta: { 'ucp-agent': { profile: AGENT_PROFILE } },
        catalog: {
          id: productId,
          selected: opts.selected || [],
          context: { address_country: opts.shipsTo || 'US' },
        },
      },
    },
  }

  try {
    const response = await ucpRequest(body)
    const sc = response?.result?.structuredContent
    if (!sc?.product) return { success: false, error: 'Product not found' }
    const p = sc.product
    const product = {
      id: p.id,
      title: p.title,
      description: p.description?.plain || '',
      url: p.url || '',
      rating: p.rating ? { value: p.rating.value, count: p.rating.count } : null,
      price_range: p.price_range ? {
        min: (p.price_range.min.amount / 100).toFixed(2),
        max: (p.price_range.max.amount / 100).toFixed(2),
        currency: p.price_range.min.currency,
      } : null,
      media: (p.media || []).map(m => ({ url: m.url, alt: m.alt_text })),
      options: (p.options || []).map(o => ({
        name: o.name,
        values: o.values.map(v => ({ label: v.label, available: v.available })),
      })),
      selected: p.selected || [],
      variants: (p.variants || []).map(v => ({
        id: v.id,
        title: v.title,
        price: v.price?.amount ? (v.price.amount / 100).toFixed(2) : null,
        currency: v.price?.currency || 'USD',
        available: v.availability?.available ?? false,
        status: v.availability?.status || '',
        options: v.options || [],
        seller: v.seller?.name || '',
        seller_domain: v.seller?.domain || '',
        checkout_url: v.checkout_url || '',
        image: v.media?.[0]?.url || null,
        rating: v.rating ? { value: v.rating.value, count: v.rating.count } : null,
      })),
    }
    return { success: true, data: product }
  } catch (err) {
    return { success: false, error: err.message }
  }
}
