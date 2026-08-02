import https from 'node:https'

// Direct Shopify UCP — poll live product/variant prices for the price monitor.
// Same JSON-RPC client as full-app/ucp.js, focused on get_product price refresh.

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

// Get a product's current variants (prices) via Shopify UCP.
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
    return {
      success: true,
      data: {
        id: p.id,
        title: p.title,
        price_range: p.price_range ? {
          min: (p.price_range.min.amount / 100).toFixed(2),
          max: (p.price_range.max.amount / 100).toFixed(2),
          currency: p.price_range.min.currency,
        } : null,
        media: (p.media || []).map(m => ({ url: m.url, alt: m.alt_text })),
        variants: (p.variants || []).map(v => ({
          id: v.id,
          title: v.title,
          price: v.price?.amount ? (v.price.amount / 100).toFixed(2) : null,
          currency: v.price?.currency || 'USD',
          available: v.availability?.available ?? false,
          seller: v.seller?.name || '',
          seller_domain: v.seller?.domain || '',
          image: v.media?.[0]?.url || null,
        })),
      },
    }
  } catch (err) {
    return { success: false, error: err.message }
  }
}
