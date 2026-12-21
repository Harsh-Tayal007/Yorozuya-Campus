export { DeletionJob } from "./jobs.js"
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

export default {
  async fetch(request, env) {

    const path = new URL(request.url).pathname
    if (path === "/profile" || path === "/username-login") return handleProfile(request, env)
    if (!["/","/deletion-prepare","/deletion-status","/upload-ticket","/media-review"].includes(path)) return json({ error: "Unknown route" }, 404)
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
    let jwt, targetUserId, reviewInput
    try {
      const body = await request.json()
      if (path === "/deletion-status") {
        if (!/^[a-f0-9]{64}$/.test(body.job || "") || typeof body.receipt !== "string") return json({error:"Invalid receipt"},400)
        const stub=env.DELETIONS.get(env.DELETIONS.idFromString(body.job))
        const status=await stub.fetch("https://job/status",{method:"POST",body:JSON.stringify({op:"status",receipt:body.receipt})})
        return json(await status.json(),status.status)
      }
      if (path === "/media-review") reviewInput = body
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

      if (path === "/media-review") {
        if (!account.labels?.includes("deletion-media-reviewer")) return json({error:"Forbidden"},403)
        const review = reviewInput
        if (!/^[a-f0-9]{64}$/.test(review.job || "")) return json({error:"Invalid job"},400)
        const stub=env.DELETIONS.get(env.DELETIONS.idFromString(review.job))
        const result=await stub.fetch("https://job/review",{method:"POST",body:JSON.stringify({
          op:"review",key:review.key,decision:review.decision,actor:account.$id})})
        return json(await result.json(),result.status)
      }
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

      if (path === "/upload-ticket" && targetUserId) return json({error:"Invalid target"},400)
      let identity=account
      if (targetUserId) {
        const target=await fetch(APPWRITE_ENDPOINT+"/users/"+encodeURIComponent(userId),{redirect:"manual", headers:{
          "X-Appwrite-Project":PROJECT_ID,"X-Appwrite-Key":env.APPWRITE_API_KEY.trim()}})
        if (!target.ok) return json({error:"Unable to find target account"},target.status)
        identity=await target.json()
      }
      if (path === "/upload-ticket" && !(await env.LOGIN_LIMIT.limit({key:"upload:"+userId})).success) return json({error:"Upload limit reached"},429)
      const job=env.DELETIONS.idFromName(userId+"|"+identity.$createdAt)
      const result=await env.DELETIONS.get(job).fetch("https://job/",{method:"POST",body:JSON.stringify({
        op:path==="/upload-ticket"?"upload":path==="/deletion-prepare"?"prepare":"start",uid:userId,createdAt:identity.$createdAt})})
      return json({...await result.json(),job:job.toString()},result.status)
    } catch (err) {
      return json({ success: false, error: err.message === "Media ownership review required" ? err.message : "Account cleanup did not finish. Please retry." }, 500)
    }
  },
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Cache-Control":"no-store",
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
  })
}
