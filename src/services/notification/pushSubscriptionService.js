import { databases, ID, Query } from "@/lib/appwrite"

const DB  = import.meta.env.VITE_APPWRITE_DATABASE_ID
const COL = import.meta.env.VITE_APPWRITE_PUSH_SUBSCRIPTIONS_COLLECTION_ID

async function findSubscription(endpoint) {
  if (!COL) return null
  const result = await databases.listDocuments(DB, COL, [
    Query.equal("endpoint", endpoint),
    Query.limit(1),
  ])
  return result.documents[0] ?? null
}

// Restoring an existing browser subscription must never enroll another account.
export async function hasPushSubscription(userId, sub) {
  const doc = await findSubscription(sub.endpoint)
  return doc?.userId === userId
}

// Use the same collection that attendance and changelog notifications read.
export async function savePushSubscription(userId, sub) {
  if (!COL || !userId) throw new Error("Push is not configured")
  const { endpoint, keys: { p256dh, auth } } = sub.toJSON()
  const doc = await findSubscription(endpoint)
  if (doc) {
    if (doc.userId !== userId) throw new Error("Subscription belongs to another account")
    return
  }
  await databases.createDocument(DB, COL, ID.unique(), {
    userId, endpoint, p256dh, auth,
  })
}

export async function unsubscribeFromPush() {
  if (!("serviceWorker" in navigator)) return
  // A failed registration must never prevent logout.
  const reg = await navigator.serviceWorker.getRegistration("/")
  const sub = await reg?.pushManager?.getSubscription()
  if (!sub) return
  if (!await sub.unsubscribe()) throw new Error("Could not disable push notifications")

  // A remote cleanup failure cannot re-enable a revoked browser subscription.
  try {
    const doc = await findSubscription(sub.endpoint)
    if (doc) await databases.deleteDocument(DB, COL, doc.$id)
  } catch {
    console.warn("[Push] Could not remove the expired subscription from Appwrite")
  }
}
