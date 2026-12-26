import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { chromium } from 'playwright'

const file = process.argv[2]
assert.ok(file, 'provide a WebM file')
const recording = await readFile(file)
const server = createServer((request, response) => {
  if (request.url === '/video') {
    response.writeHead(200, { 'Content-Type': 'video/webm', 'Content-Length': recording.length })
    response.end(recording)
  } else {
    response.writeHead(200, { 'Content-Type': 'text/html' })
    response.end('<video src="/video" autoplay muted></video>')
  }
})
await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
try {
  const browser = await chromium.launch({ channel: 'msedge' })
  try {
    const page = await browser.newPage()
    await page.goto('http://127.0.0.1:' + server.address().port)
    await page.waitForFunction(() => document.querySelector('video').currentTime > 0.5)
    const result = await page.locator('video').evaluate(async (video) => {
      const duration = video.duration
      await new Promise((ready) => {
        video.addEventListener('seeked', ready, { once: true })
        video.currentTime = Number.isFinite(duration) ? duration - 0.1 : 1e9
      })
      return {
        duration: Number.isFinite(duration) ? duration : video.currentTime,
        width: video.videoWidth, height: video.videoHeight,
      }
    })
    assert.ok(result.duration > 1 && result.width > 0 && result.height > 0)
    console.log(JSON.stringify({ file, bytes: recording.length, ...result }))
  } finally {
    await browser.close()
  }
} finally {
  server.close()
}
