/* global process */
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import worker from "./index.js"

const officialUrl = "https://jcboseust.ac.in/notice_page?type=all"
const env = {
  APPWRITE_ENDPOINT: "https://appwrite.example/v1",
  APPWRITE_PROJECT_ID: "project",
  APPWRITE_API_KEY: "test-key",
  DATABASE_ID: "database",
  JC_BOSE_UNIVERSITY_ID: "jcbose",
}
const oldNotice = { title: "Cached scholarship notice", category: "Admission" }
const oldFetched = "2025-01-01T00:00:00.000Z"
const oldDocument = { $id: "legacy-cache-id", lastFetched: oldFetched, notices: [JSON.stringify(oldNotice)] }
const table = `
  <table><tr><td><a href="/other.pdf">Unrelated table</a></td><td>Today</td></tr></table>
  <table class="display" id='newtable'>
    <thead><tr><th>Notice</th><th>Date</th></tr></thead>
    <tbody>
      <tr><td><a target="_blank" href = /files/notice.pdf?x=1&amp;y=2>
        <img src="/new.gif"> December <b>exams</b> &amp; results
      </a></td><td><span>Tue, 01 Dec 2026</span></td></tr>
      <tr><td><a href="/files/notice.pdf?x=1&amp;y=2">December exams &amp; results</a></td>
        <td>Tue, 01 Dec 2026</td></tr>
    </tbody>
  </table>`

async function requestNotices(payload = { universityId: "jcbose", noticesUrl: officialUrl }) {
  const background = []
  const response = await worker.fetch(new Request("https://worker.example/", {
    method: "POST",
    body: JSON.stringify(payload),
  }), env, {
    waitUntil: (promise) => background.push(promise),
  })
  await Promise.all(background)
  return { status: response.status, body: await response.json() }
}

test("a fresh legacy Appwrite entry serves notices without contacting the university", async (t) => {
  const fresh = { ...oldDocument, lastFetched: new Date().toISOString() }
  const fetch = t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(new URL(url).hostname, "appwrite.example")
    return Response.json({ documents: [fresh] })
  })
  const result = await requestNotices()
  assert.deepEqual(result, {
    status: 200,
    body: { notices: [oldNotice], lastFetched: fresh.lastFetched, fromCache: true },
  })
  assert.equal(fetch.mock.callCount(), 1)
})

test("an invalid first page retries on the alternate host and updates the legacy document", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (options.method === "PATCH") return Response.json({})
    if (new URL(url).hostname === "appwrite.example") return Response.json({ documents: [oldDocument] })
    if (new URL(url).hostname === "www.jcboseust.ac.in") return new Response("<html>Unavailable</html>")
    return new Response(table)
  })
  const result = await requestNotices()
  assert.equal(result.status, 200)
  assert.equal(result.body.fromCache, false)
  assert.deepEqual(result.body.notices, [{
    title: "December exams & results",
    date: "Tue, 01 Dec 2026",
    url: "https://jcboseust.ac.in/files/notice.pdf?x=1&y=2",
    category: "Examination",
  }])
  const [url, options] = fetch.mock.calls.at(-1).arguments
  assert.match(url, /\/documents\/legacy-cache-id$/)
  assert.equal(options.method, "PATCH")
  assert.deepEqual(JSON.parse(options.body).data.notices.map(JSON.parse), result.body.notices)
})

test("stale cache survives an upstream outage and rejected cache credentials", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (new URL(url).hostname === "appwrite.example") {
      return options.headers["X-Appwrite-Key"]
        ? new Response(null, { status: 401 })
        : Response.json({ documents: [oldDocument] })
    }
    return new Response(null, { status: 503 })
  })
  const result = await requestNotices()
  assert.deepEqual(result, {
    status: 200,
    body: { notices: [oldNotice], lastFetched: oldFetched, fromCache: true, stale: true },
  })
  assert.equal(fetch.mock.callCount(), 4)
  assert.ok(fetch.mock.calls.every(({ arguments: [, options] }) => !options.method))
})

test("an upstream outage without cached data reports an unavailable feed", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => (
    new URL(url).hostname === "appwrite.example"
      ? Response.json({ documents: [] })
      : new Response(null, { status: 503 })
  ))
  const { status } = await requestNotices()
  assert.equal(status, 502)
})

test("an unsupported university is rejected before any network request", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected request"))
  const { status } = await requestNotices({ universityId: "other", noticesUrl: officialUrl })
  assert.equal(status, 400)
  assert.equal(fetch.mock.callCount(), 0)
})

test("a failed cache lookup still returns live data and avoids creating a duplicate", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (url) => (
    new URL(url).hostname === "appwrite.example"
      ? new Response(null, { status: 503 })
      : new Response(table)
  ))
  const { status, body } = await requestNotices()
  assert.equal(status, 200)
  assert.equal(body.fromCache, false)
  assert.equal(body.notices.length, 1)
  assert.equal(fetch.mock.callCount(), 2)
})

test("the captured official notice board returns 25 usable notices", {
  skip: !process.env.UNIZUYA_NOTICES_HTML,
}, async (t) => {
  const html = await readFile(process.env.UNIZUYA_NOTICES_HTML, "utf8")
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (new URL(url).hostname !== "appwrite.example") return new Response(html)
    if (options.method === "POST") return Response.json({})
    return Response.json({ documents: [] })
  })
  const { status, body } = await requestNotices()
  assert.equal(status, 200)
  assert.equal(body.notices.length, 25)
  assert.ok(body.notices.every(({ date, url }) => Number.isFinite(Date.parse(date)) && url.startsWith("http")))
  const [, write] = fetch.mock.calls.at(-1).arguments
  assert.equal(JSON.parse(write.body).documentId, env.JC_BOSE_UNIVERSITY_ID)
  console.info(`Newest notice in captured official HTML: ${body.notices[0].date}`)
})
