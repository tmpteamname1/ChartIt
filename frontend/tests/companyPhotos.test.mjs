// Regression tests for the in-memory photo mock (#214) until #211 replaces it.
// Run from frontend with npm test after npx playwright install --only-shell chromium.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { build } from 'vite'

const origin = 'http://localhost:5173'
let browser
let moduleCode

before(async () => {
  // No screen uses the photo mock yet, so bundle only the module and call it in a real browser,
  // which provides File, createImageBitmap and object URLs.
  const bundle = await build({
    logLevel: 'silent',
    build: {
      write: false,
      lib: { entry: 'src/api/mocks/company-photos.ts', formats: ['es'], fileName: 'photos' },
    },
  })
  moduleCode = [bundle].flat()[0].output[0].code
  browser = await chromium.launch()
})
after(async () => browser?.close())

async function setup(t) {
  const page = await browser.newPage({ baseURL: origin })
  t.after(() => page.close())
  await page.route('**/*', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/photos.js')
      return route.fulfill({ contentType: 'text/javascript', body: moduleCode })
    // The mock checks access through the real company vessel endpoint first.
    if (path.startsWith('/api/company/vessels/')) return route.fulfill({ json: {} })
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
  })
  await page.goto('/')
  return page
}

test('a file with an image name and type but no image content is rejected with 400 on image', async (t) => {
  const page = await setup(t)
  const result = await page.evaluate(async () => {
    const { photoMock } = await import('/photos.js')
    const before = photoMock.list(1)
    const file = new File(['abc'], 'test.jpg', { type: 'image/jpeg' })
    const error = await photoMock.upload(1, file).catch((e) => e)
    return { status: error.status, errors: error.errors, before, after: photoMock.list(1) }
  })
  assert.equal(result.status, 400)
  assert.deepEqual(result.errors, { image: ['Datoteka nije ispravna slika.'] })
  assert.deepEqual(result.after, result.before)
})

test('uploaded photos get ids unique across vessels and can be reordered and removed', async (t) => {
  const page = await setup(t)
  const result = await page.evaluate(async () => {
    const { photoMock } = await import('/photos.js')
    // A valid 1×1 PNG.
    const canvas = new OffscreenCanvas(1, 1)
    canvas.getContext('2d').fillRect(0, 0, 1, 1)
    const png = await canvas.convertToBlob({ type: 'image/png' })
    const file = () => new File([png], 'slika.png', { type: 'image/png' })
    // Vessel 90 used to start with photo 9001, the first id given to an upload.
    const seeded = photoMock.list(90).map((photo) => photo.id)
    const first = await photoMock.upload(90, file())
    const second = await photoMock.upload(91, file())
    const ids = photoMock.list(90).map((photo) => photo.id)
    const reordered = await photoMock.reorder(90, [...ids].reverse())
    await photoMock.remove(90, first.id)
    let revoked = false
    await fetch(first.image).catch(() => (revoked = true))
    return {
      seeded,
      ids,
      allIds: [...ids, ...photoMock.list(91).map((photo) => photo.id), second.id],
      reordered: reordered.map((photo) => photo.id),
      remaining: photoMock.list(90).map((photo) => photo.id),
      first: first.id,
      revoked,
    }
  })
  assert.deepEqual(result.ids, [...result.seeded, result.first])
  assert.equal(new Set(result.ids).size, result.ids.length)
  // The second upload appears once in vessel 91 and once as the returned photo.
  assert.equal(new Set(result.allIds).size, result.allIds.length - 1)
  assert.deepEqual(result.reordered, [...result.ids].reverse())
  assert.deepEqual(result.remaining, [...result.seeded].reverse())
  assert(result.revoked, 'the removed photo should release its object URL')
})
