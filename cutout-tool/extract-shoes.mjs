import fs from 'node:fs'
import path from 'node:path'
import https from 'node:https'
import crypto from 'node:crypto'

const API_KEY = process.env.OPENAI_API_KEY || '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'
const MODEL = process.env.IMAGE_MODEL || 'gpt-image-1-mini'
const DATA_DIR = path.resolve(import.meta.dirname, '../data')
const IMG_DIR = path.join(DATA_DIR, 'resized')
const OUT_DIR = path.join(DATA_DIR, 'extracted')
fs.mkdirSync(OUT_DIR, { recursive: true })

function buildForm(imageBuf, filename, prompt) {
  const boundary = '----' + crypto.randomUUID().replace(/-/g, '')
  const ext = path.extname(filename).toLowerCase()
  const ct = ext === '.png' ? 'image/png' : 'image/jpeg'
  const chunks = []
  const addField = (name, value) =>
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`))
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n${MODEL}\r\n`))
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="prompt"\r\n\r\n${prompt}\r\n`))
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="size"\r\n\r\n1024x1024\r\n`))
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="n"\r\n\r\n1\r\n`))
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${filename}"\r\nContent-Type: ${ct}\r\n\r\n`))
  chunks.push(imageBuf)
  chunks.push(Buffer.from('\r\n'))
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  return { boundary, body: Buffer.concat(chunks) }
}

function apiRequest(boundary, body, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      method: 'POST', hostname: 'api.openai.com', path: '/v1/images/edits',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Authorization': 'Bearer ' + API_KEY,
        'Content-Length': body.length,
      },
    }, (res) => {
      let data = ''
      res.on('data', c => data += c)
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }) }
        catch { resolve({ status: res.statusCode, body: data }) }
      })
    })
    req.on('error', reject)
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')))
    req.write(body)
    req.end()
  })
}

async function callWithRetry(boundary, body, attempts = 3) {
  let lastErr
  for (let a = 0; a < attempts; a++) {
    try {
      const r = await apiRequest(boundary, body)
      if (r.status === 200) return r
      lastErr = `HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 150)}`
    } catch (e) {
      lastErr = e.message
    }
    console.log(`    retry ${a + 1}/${attempts} after ${lastErr}...`)
    await new Promise(r => setTimeout(r, 8000))
  }
  return { status: 0, error: lastErr }
}

const files = fs.readdirSync(IMG_DIR).filter(f => /\.(jpg|jpeg|png)$/i.test(f)).sort()

for (let i = 0; i < files.length; i++) {
  const f = files[i]
  const outName = `extracted-${i + 1}.png`
  const outPath = path.join(OUT_DIR, outName)
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 5000) {
    console.log(`[${i + 1}/${files.length}] ${outName} exists, skipping`)
    continue
  }
  const imgBuf = fs.readFileSync(path.join(IMG_DIR, f))
  const prompt = 'Convert this single product photo of a shoe into ONE clean single shoe product image, oriented consistently. ' +
    'Regardless of whether the original photo shows a left shoe or a right shoe, ALWAYS render the shoe in the SAME constant orientation: ' +
    'side profile facing LEFT, toe pointing left, heel on the right, sole on the ground. ' +
    'Show only ONE shoe (never a pair). ' +
    'The shoe must be shown ENTIRELY and completely — if the original photo cropped off any part (toe, heel, top, sole), reconstruct and display the full shoe. ' +
    'Match the original shoe exactly in color, material, laces, and design details. ' +
    'Place it standing upright, centered, on a clean pure white background. ' +
    'Professional studio product photography, soft consistent shadow beneath the shoe, realistic material detail, no background clutter, no props, no text, no cropping of the shoe.'
  const { boundary, body } = buildForm(imgBuf, f, prompt)
  console.log(`[${i + 1}/${files.length}] extracting ${f} → ${outName}...`)
  const r = await callWithRetry(boundary, body)
  if (r.status !== 200) {
    console.error(`  error: ${r.error || JSON.stringify(r.body).slice(0, 200)}`)
    continue
  }
  const item = r.body?.data?.[0]
  if (item?.b64_json) {
    fs.writeFileSync(outPath, Buffer.from(item.b64_json.replace(/^data:image\/\w+;base64,/, ''), 'base64'))
    console.log(`  saved ${outName} (${Math.round(fs.statSync(outPath).size / 1024)} KB)`)
  } else if (item?.url) {
    const data = await new Promise((resolve, reject) => {
      https.get(item.url, (res) => {
        const chunks = []
        res.on('data', c => chunks.push(c))
        res.on('end', () => resolve(Buffer.concat(chunks)))
      }).on('error', reject)
    })
    fs.writeFileSync(outPath, data)
    console.log(`  downloaded ${outName}`)
  } else {
    console.error('  no image in response')
  }
  // small delay between calls
  await new Promise(r => setTimeout(r, 1500))
}

console.log('\nDone. Extracted images in', OUT_DIR)
