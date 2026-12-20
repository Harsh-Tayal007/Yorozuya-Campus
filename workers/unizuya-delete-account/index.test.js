import assert from "node:assert/strict"
import test from "node:test"
import worker from "./index.js"

function harness(t, labels = []) {
  const calls = []
  let fail = true
  let taskExists = true
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    const path = new URL(url).pathname.replace("/v1", "")
    calls.push([opts.method || "GET", path])
    if (path === "/account") return Response.json({$id: "fixture", labels})
    if (path.endsWith("/tasks/documents")) return Response.json({documents:taskExists ? [{$id:"task"}] : []})
    if (path.endsWith("/tasks/documents/task")) {
      if (fail) {
        fail = false
        return new Response(null, {status:503})
      }
      taskExists = false
    }
    if (opts.method === "DELETE") return new Response(null, {status:204})
    return Response.json({documents:[]})
  })
  return {calls, run: targetUserId => worker.fetch(new Request("https://example.invalid", {
    method:"POST",body:JSON.stringify({jwt:"synthetic",targetUserId})}), {})}
}

test("cross-account deletion requires a server-managed label", async t => {
  const {calls, run} = harness(t)
  assert.equal((await run("other")).status,403)
  assert.deepEqual(calls,[["GET","/account"]])
})

test("media review requires its own server-managed label",async t=>{
  harness(t)
  const response=await worker.fetch(new Request("https://fixture.invalid/media-review",{
    method:"POST",body:JSON.stringify({jwt:"fixture",job:"0".repeat(64)})}),{})
  assert.equal(response.status,403)
})
