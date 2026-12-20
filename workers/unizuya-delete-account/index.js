import { handleProfile } from "./profile.js"
/**
 * unizuya-delete-account — Cloudflare Worker
 *
 * Permanently deletes a user's account and all associated data.
 * Preserved: attendance_sessions, attendance_records, classes, daily_stats
 *
 * Request body: { jwt: string, targetUserId?: string }
 *   - jwt: from client's account.createJWT()
 *   - targetUserId: optional, admin-only — deletes that user instead of self
 */

const APPWRITE_ENDPOINT = "https://sfo.cloud.appwrite.io/v1"
const PROJECT_ID = "695ddb2e00385765c668"
const DATABASE_ID = "695e62c4000049ee04de"

const COL = {
  USERS: "users",
  THREADS: "threads",
  REPLIES: "replies",
  VOTES: "votes",
  BOOKMARKS: "bookmarks",
  FOLLOWS: "follows",
  NOTIFICATIONS: "notifications",
  PUSH_SUBSCRIPTIONS: "push_subscriptions",
  TASKS: "tasks",
  TIMETABLES: "timetables",
  CGPA_RECORDS: "cgpa_records",
  REPORTS: "reports",
  BANS: "bans",
}

const Q = {
  equal: (attr, val) => JSON.stringify({ method: "equal", attribute: attr, values: [val] }),
  limit: (n) => JSON.stringify({ method: "limit", values: [n] }),
  cursorAfter: (id) => JSON.stringify({ method: "cursorAfter", values: [id] }),
}

async function aw(env, method, path, body = null) {
  const serialized = body
    ? JSON.stringify(method === "PATCH" ? { data: body } : body)
    : undefined
  const res = await fetch(`${APPWRITE_ENDPOINT}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Appwrite-Project": PROJECT_ID,
      "X-Appwrite-Key": env.APPWRITE_API_KEY,
    },
    ...(serialized ? { body: serialized } : {}),
  })
  if (method === "DELETE" && res.status === 404) return null
  if (!res.ok) {
    const text = await res.text().catch(() => String(res.status))
    throw new Error(`Appwrite ${method} ${path} → ${res.status}: ${text}`)
  }
  if (res.status === 204) return null
  return res.json()
}

async function verifyJwt(jwt) {
  const res = await fetch(`${APPWRITE_ENDPOINT}/account`, {
    headers: {
      "X-Appwrite-Project": PROJECT_ID,
      "X-Appwrite-JWT": jwt,
    },
  })
  if (res.status === 401 || res.status === 403) return null
  if (!res.ok) throw new Error("Identity service unavailable")
  return res.json()
}

async function fetchAll(env, collectionId, filterQueries = []) {
  const docs = []
  let cursor = null
  while (true) {
    const queries = [...filterQueries, Q.limit(100)]
    if (cursor) queries.push(Q.cursorAfter(cursor))
    const qs = queries.map(q => `queries[]=${encodeURIComponent(q)}`).join("&")
    const data = await aw(env, "GET",
      `/databases/${DATABASE_ID}/collections/${collectionId}/documents?${qs}`)
    docs.push(...data.documents)
    if (data.documents.length < 100) break
    cursor = data.documents.at(-1).$id
  }
  return docs
}

async function deleteDocs(env, collectionId, docIds) {
  const BATCH = 10
  for (let i = 0; i < docIds.length; i += BATCH) {
    await Promise.all(
      docIds.slice(i, i + BATCH).map(id =>
        aw(env, "DELETE",
          `/databases/${DATABASE_ID}/collections/${collectionId}/documents/${id}`)
          
      )
    )
  }
}

async function wipeReply(env, docId) {
  await aw(env, "PATCH", `/databases/${DATABASE_ID}/collections/replies/documents/${docId}`, {
    authorId: "[deleted]", authorName: "Deleted user", content: "[deleted]", deleted: true,
    imagePublicId: null, imageUrl: null, gifUrl: null,
  })
}

export default {
  async fetch(request, env) {

    const path = new URL(request.url).pathname
    if (path === "/profile" || path === "/username-login") return handleProfile(request, env)
    if (path !== "/") return json({ error: "Unknown route" }, 404)
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      })
    }

    if (request.method !== "POST") {
      return json({ error: "Method not allowed" }, 405)
    }

    // ── Parse request body ────────────────────────────────────────────────────
    let jwt, targetUserId
    try {
      const body = await request.json()
      jwt = body.jwt
      targetUserId = body.targetUserId ?? null
      if (typeof jwt !== "string" || !jwt) return json({error:"Authentication required"}, 401)
      if (targetUserId !== null && (typeof targetUserId !== "string" ||
          !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(targetUserId))) {
        return json({error:"Invalid account ID"}, 400)
      }
    } catch (e) {
      return json({ error: e.message }, 400)
    }

    // ── Main deletion logic ───────────────────────────────────────────────────
    try {
      // 1. Verify JWT → identify requester
      const account = await verifyJwt(jwt)
      if (!account?.$id) return json({ error: "Please sign in again" }, 401)
      const requesterId = account.$id

      // 2. Determine whose account to delete
      let userId
      if (targetUserId) {
        // Labels are issued by Appwrite's privileged Users API.
        if (!account.labels?.includes("account-deletion-admin")) {
          return json({ error: "Forbidden: admin role required" }, 403)
        }
        if (targetUserId === requesterId) {
          return json({ error: "Use the standard deletion flow to delete your own account" }, 400)
        }
        userId = targetUserId
      } else {
        // Self-deletion path
        userId = requesterId
      }

      // 3. Fetch user doc
      const userDocs = await fetchAll(env, COL.USERS, [Q.equal("userId", userId)])
      // Legacy media IDs were supplied by clients. Preserve them for ownership review.
      if (userDocs.some(doc => doc.avatarPublicId)) throw new Error("Media ownership review required")

      // 4. Wipe user's replies (preserve doc for thread structure integrity)
      const replies = await fetchAll(env, COL.REPLIES, [Q.equal("authorId", userId)])
      if (replies.some(r => r.imagePublicId)) throw new Error("Media ownership review required")
      const BATCH = 10
      for (let i = 0; i < replies.length; i += BATCH) {
        await Promise.all(replies.slice(i, i + BATCH).map(r => wipeReply(env, r.$id)))
      }

      // 5. Delete user's threads + cascade
      const threads = await fetchAll(env, COL.THREADS, [Q.equal("authorId", userId)])
      const threadIds = threads.map(t => t.$id)
      for (const tid of threadIds) {
        const tReplies = await fetchAll(env, COL.REPLIES, [Q.equal("threadId", tid)])
        if (tReplies.some(r => r.imagePublicId)) throw new Error("Media ownership review required")
        const tBookmarks = await fetchAll(env, COL.BOOKMARKS, [Q.equal("threadId", tid)])
        for (const reply of tReplies) {
          const rVotes = await fetchAll(env, COL.VOTES, [Q.equal("replyId", reply.$id)])
          await deleteDocs(env, COL.VOTES, rVotes.map(v => v.$id))
        }
        await Promise.all([
          deleteDocs(env, COL.REPLIES, tReplies.map(r => r.$id)),
          deleteDocs(env, COL.BOOKMARKS, tBookmarks.map(b => b.$id)),
        ])
      }
      await deleteDocs(env, COL.THREADS, threadIds)

      // 6. Delete user's own votes
      const votes = await fetchAll(env, COL.VOTES, [Q.equal("userId", userId)])
      await deleteDocs(env, COL.VOTES, votes.map(v => v.$id))

      // 7. Delete user's bookmarks
      const bookmarks = await fetchAll(env, COL.BOOKMARKS, [Q.equal("userId", userId)])
      await deleteDocs(env, COL.BOOKMARKS, bookmarks.map(b => b.$id))

      // 8. Delete follows (both directions)
      const [asFollower, asFollowing] = await Promise.all([
        fetchAll(env, COL.FOLLOWS, [Q.equal("followerId", userId)]),
        fetchAll(env, COL.FOLLOWS, [Q.equal("followingId", userId)]),
      ])
      await deleteDocs(env, COL.FOLLOWS, [
        ...asFollower.map(f => f.$id),
        ...asFollowing.map(f => f.$id),
      ])

      // 9. Delete notifications (both directions)
      const [notifTo, notifFrom] = await Promise.all([
        fetchAll(env, COL.NOTIFICATIONS, [Q.equal("recipientId", userId)]),
        fetchAll(env, COL.NOTIFICATIONS, [Q.equal("actorId", userId)]),
      ])
      await deleteDocs(env, COL.NOTIFICATIONS, [
        ...notifTo.map(n => n.$id),
        ...notifFrom.map(n => n.$id),
      ])

      // 10. Delete push subscriptions
      const pushSubs = await fetchAll(env, COL.PUSH_SUBSCRIPTIONS, [Q.equal("userId", userId)])
      await deleteDocs(env, COL.PUSH_SUBSCRIPTIONS, pushSubs.map(p => p.$id))

      // 11. Delete tasks
      const tasks = await fetchAll(env, COL.TASKS, [Q.equal("userId", userId)])
      await deleteDocs(env, COL.TASKS, tasks.map(t => t.$id))

      // 12. Delete timetables
      const timetables = await fetchAll(env, COL.TIMETABLES, [Q.equal("userId", userId)])
      await deleteDocs(env, COL.TIMETABLES, timetables.map(t => t.$id))

      // 13. Delete CGPA records
      const cgpaRecords = await fetchAll(env, COL.CGPA_RECORDS, [Q.equal("userId", userId)])
      await deleteDocs(env, COL.CGPA_RECORDS, cgpaRecords.map(c => c.$id))

      // 14. Delete reports filed by user
      const reports = await fetchAll(env, COL.REPORTS, [Q.equal("reporterId", userId)])
      await deleteDocs(env, COL.REPORTS, reports.map(r => r.$id))

      // 15. Delete bans on this user
      const bans = await fetchAll(env, COL.BANS, [Q.equal("userId", userId)])
      await deleteDocs(env, COL.BANS, bans.map(b => b.$id))

      for (const [collection, field] of [
        ["activities", "actorId"], ["session_tokens", "studentId"],
        ["class_enrollments", "studentId"], ["reserved_usernames", "userId"],
      ]) {
        const docs = await fetchAll(env, collection, [Q.equal(field, userId)])
        await deleteDocs(env, collection, docs.map(doc => doc.$id))
      }
      const classes = await fetchAll(env, "classes", [
        JSON.stringify({ method: "contains", attribute: "teacherIds", values: [userId] })
      ])
      for (const cls of classes) {
        await aw(env, "PATCH", `/databases/${DATABASE_ID}/collections/classes/documents/${cls.$id}`, {
          teacherIds: cls.teacherIds.filter(id => id !== userId),
        })
      }
      await deleteDocs(env, COL.USERS, userDocs.map(doc => doc.$id))

      // 18. Delete Appwrite auth account
      await aw(env, "DELETE", `/users/${userId}`)

      return json({ success: true })

    } catch (err) {
      return json({ success: false, error: err.message === "Media ownership review required" ? err.message : "Account cleanup did not finish. Please retry." }, 500)
    }
  },
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
  })
}
