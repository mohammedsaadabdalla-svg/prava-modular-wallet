import { pravaCli } from './index.js'

export function searchProducts(query, opts = {}) {
  let args = `shop search --query "${query}" --limit ${opts.limit || 10}`
  if (opts.intent) args += ` --intent "${opts.intent}"`
  if (opts.merchant) args += ` --merchant ${opts.merchant}`
  if (opts.shipsTo) args += ` --ships-to ${opts.shipsTo}`
  if (opts.cursor) args += ` --cursor ${opts.cursor}`

  const r = pravaCli(args)
  if (!r.success) return { success: false, error: r.error }

  return {
    success: true,
    data: r.data,
  }
}

export function getProduct(productId, merchant) {
  const r = pravaCli(`shop product --product-id "${productId}" --merchant ${merchant}`)
  if (!r.success) return { success: false, error: r.error }

  return {
    success: true,
    data: r.data,
  }
}

export function quoteVariant(variantId, merchant, opts = {}) {
  let args = `shop quote --variant-id "${variantId}" --merchant ${merchant} --yes`
  if (opts.quantity) args += ` --quantity ${opts.quantity}`
  if (opts.addressId) args += ` --address-id ${opts.addressId}`

  const r = pravaCli(args)
  if (!r.success) return { success: false, error: r.error }

  return {
    success: true,
    data: r.data,
  }
}

export function doCheckout(checkoutSessionId, token, cryptogram, opts = {}) {
  let args = `shop checkout --checkout-session-id "${checkoutSessionId}" --token ${token} --cryptogram ${cryptogram}`
  if (opts.expiryMonth) args += ` --expiry-month ${opts.expiryMonth}`
  if (opts.expiryYear) args += ` --expiry-year ${opts.expiryYear}`
  args += ' --yes'

  const r = pravaCliRaw(args)
  if (!r.success) return { success: false, error: r.error }

  return {
    success: true,
    data: { raw: r.data },
  }
}

export function listAddresses() {
  const r = pravaCli('shop address list')
  if (!r.success) return { success: false, error: r.error }
  return { success: true, data: r.data }
}

export function addAddress(address) {
  let args = `shop address add --first-name "${address.firstName}" --last-name "${address.lastName}"`
  args += ` --line1 "${address.line1}"`
  if (address.line2) args += ` --line2 "${address.line2}"`
  args += ` --city "${address.city}" --region ${address.region} --postal ${address.postal} --country ${address.country}`
  if (address.phone) args += ` --phone "${address.phone}"`
  if (address.label) args += ` --label "${address.label}"`
  if (address.default) args += ' --default'

  const r = pravaCliRaw(args)
  if (!r.success) return { success: false, error: r.error }
  return { success: true, data: { raw: r.data } }
}
