import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { runInNewContext } from "node:vm"

const source = readFileSync(new URL("../../public/push-sw.js", import.meta.url), "utf8")
const origin = "https://campus.example"

function worker(t, windows = []) {
  const handlers = {}
  const show = t.mock.fn()
  const open = t.mock.fn()
  const close = t.mock.fn()
  const self = {
    location: new URL(origin),
    clients: { matchAll: async () => windows, openWindow: open },
    registration: { showNotification: show },
    addEventListener: (type, fn) => { handlers[type] = fn },
  }
  runInNewContext(source, { self, URL })
  function dispatch(type, fields) {
    let pending
    handlers[type]({ ...fields, waitUntil: result => { pending = result } })
    return pending
  }
  const click = (url, action = "") => dispatch("notificationclick", {
    notification: { close, data: { url } }, action,
  })
  return { handlers, show, open, close, dispatch, click }
}

test("push handlers leave activation and fetch to Workbox and display both payload formats", async t => {
  const { handlers, show, dispatch } = worker(t)
  assert.deepEqual(Object.keys(handlers).sort(), ["notificationclick", "push"])
  await dispatch("push", { data: { json: () => ({ title: "Release", type: "changelog", url: "/updates" }) } })
  const [title, options] = show.mock.calls[0].arguments
  assert.equal(title, "Release")
  assert.equal(options.tag, "unizuya-changelog")
  assert.equal(options.data.url, "/updates")
  await dispatch("push", { data: { json: () => { throw new SyntaxError() }, text: () => "Class reminder" } })
  assert.equal(show.mock.calls[1].arguments[1].body, "Class reminder")
})

test("notification clicks focus the exact route and leave other open tabs untouched", async t => {
  const focus = t.mock.fn()
  const { click, open, close } = worker(t, [{ url: origin + "/dashboard/tasks", focus }])
  await click("/dashboard/tasks", "open")
  await click("/forum/thread#reply-1")
  await click("/updates", "dismiss")
  assert.equal(close.mock.callCount(), 3)
  assert.equal(focus.mock.callCount(), 1)
  assert.equal(open.mock.callCount(), 1)
  assert.equal(open.mock.calls[0].arguments[0], origin + "/forum/thread#reply-1")
})

test("invalid and off-site notification targets fall back to the dashboard", async t => {
  const { click, open } = worker(t)
  for (const url of ["https://elsewhere.example/", "//other.example/", "http://[", "data:text/plain,hi"]) {
    await click(url)
  }
  assert.equal(open.mock.callCount(), 4)
  for (const call of open.mock.calls) assert.equal(call.arguments[0], origin + "/dashboard")
})
