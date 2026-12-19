import assert from "node:assert/strict"
import { test } from "node:test"
import { QueryClient, dehydrate, hydrate } from "@tanstack/react-query"
import { shouldPersistQuery } from "./queryPersistence.js"

function roundTrip(client) {
  const snapshot = dehydrate(client, { shouldDehydrateQuery: shouldPersistQuery })
  const restored = new QueryClient()
  // The async storage persister serializes the snapshot as JSON before writing it to IndexedDB.
  hydrate(restored, JSON.parse(JSON.stringify(snapshot)))
  return restored
}

test("reloading during a fetch restores completed results without pending promises", (t) => {
  const client = new QueryClient()
  t.after(() => client.clear())
  client.setQueryData(["universities"], ["Example University"])
  client.prefetchQuery({ queryKey: ["programs"], queryFn: () => new Promise(() => {}) })
  assert.equal(client.getQueryState(["programs"]).status, "pending")

  const restored = roundTrip(client)
  assert.deepEqual(restored.getQueryData(["universities"]), ["Example University"])
  assert.equal(restored.getQueryState(["programs"]), undefined)
})

test("failed queries and forum data stay out of persisted storage", async () => {
  const client = new QueryClient()
  await client.prefetchQuery({
    queryKey: ["public-stats"],
    retry: false,
    queryFn: async () => { throw new Error("Offline") },
  })
  assert.equal(client.getQueryState(["public-stats"]).status, "error")
  for (const key of ["threads", "thread", "replies"]) {
    client.setQueryData([key, "example"], ["forum content"])
  }

  assert.equal(roundTrip(client).getQueryCache().getAll().length, 0)
})
