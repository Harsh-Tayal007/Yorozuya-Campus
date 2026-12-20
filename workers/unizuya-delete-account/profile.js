// The account endpoint uses a public Appwrite client for password verification.
// Privileged requests below are confined to the fixed database and collection.
const endpoint = "https://sfo.cloud.appwrite.io/v1"
const project = "695ddb2e00385765c668"
const documents = "/databases/695e62c4000049ee04de/collections/users/documents"
const publicFields = new Set(["$id","$createdAt","$updatedAt","userId","username","name","bio","avatarUrl","karma","followerCount","followingCount","role"])
const editable = new Set(["name","bio","avatarUrl","avatarPublicId","universityId","programId","branchId","yearOfStudy","profileCompleted"])
const validId = value => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(value)
const deny = (status = 403) => { throw Object.assign(new Error(), {status}) }

async function api(path, method, body, headers) {
  const resp = await fetch(endpoint + path, {method, redirect:"manual",
    headers:{"Content-Type":"application/json","X-Appwrite-Project":project,"X-Appwrite-Response-Format":"1.6.0",...headers},
    body:body === undefined ? undefined : JSON.stringify(body)})
  if (!resp.ok) deny(resp.status)
  return resp.status === 204 ? null : resp.json()
}
function query(path, queries) {
  const qs = new URLSearchParams()
  for (const q of queries) qs.append("queries[]", JSON.stringify(q))
  return path + "?" + qs
}
const eq = (attribute, value) => ({method:"equal",attribute,values:[value]})
const limit = n => ({method:"limit",values:[n]})

const counterFields = new Set(["followingCount","followerCount","karma"])
async function refreshCounters(row, key, fields) {
  const base = documents.slice(0, documents.indexOf("/users/documents"))
  const list = (collection, qs) => api(query(base + "/" + collection + "/documents",qs),"GET",undefined,key)
  const total = async (collection, qs) => (await list(collection,[...qs,limit(1)])).total
  const values = {}
  if (fields.includes("followingCount")) values.followingCount = await total("follows",[eq("followerId",row.userId)])
  if (fields.includes("followerCount") || fields.includes("karma")) values.followerCount = await total("follows",[eq("followingId",row.userId)])
  if (fields.includes("karma")) {
    let score = values.followerCount
    for (const [source,related,field] of [["threads","bookmarks","threadId"],["replies","votes","replyId"]]) {
      let cursor
      do {
        const qs = [eq("authorId",row.userId),limit(50),{method:"select",values:["$id"]}]
        if (cursor) qs.push({method:"cursorAfter",values:[cursor]})
        const {documents:page} = await list(source,qs)
        if (!page.length) break
        const relevant = [{method:"equal",attribute:field,values:page.map(doc=>doc.$id)},
          {method:"notEqual",attribute:"userId",values:[row.userId]}]
        if (related === "bookmarks") score += 2 * await total(related,relevant)
        else {
          const [up,down] = await Promise.all(["up","down"].map(v=>total(related,[...relevant,eq("vote",v)])))
          score += 3 * up - down
        }
        cursor = page.length === 50 ? page.at(-1).$id : null
      } while (cursor)
    }
    values.karma = Math.max(0,score)
  }
  return api(documents+"/"+row.$id,"PATCH",{data:values},key)
}

export async function handleProfile(request, env) {
  const headers = {"Access-Control-Allow-Origin":"*", "Cache-Control":"no-store",
    "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization"}
  const reply = (data, status = 200) => Response.json(data,{status,headers})
  if (request.method === "OPTIONS") return new Response(null,{headers})
  if (request.method !== "POST") return reply({error:"Use POST"},405)
  if (Number(request.headers.get("Content-Length"))>65536) return reply({error:"Request too large"},413)
  const key = {"X-Appwrite-Key":env.APPWRITE_API_KEY?.trim()}
  const login = new URL(request.url).pathname === "/username-login"
  try {
    const data = await request.json()
    if (login) {
      const ip = request.headers.get("CF-Connecting-IP") || "local"
      if (!(await env.LOGIN_LIMIT.limit({key:ip})).success) deny(429)
      const username = String(data.username || "").trim().toLowerCase()
      if (!/^[a-z0-9_.-]{1,64}$/.test(username) || typeof data.password !== "string" || data.password.length > 256) deny(401)
      if (!(await env.LOGIN_LIMIT.limit({key:"username:"+username})).success) deny(429)
      const result = await api(query(documents,[eq("username",username),limit(2)]),"GET",undefined,key)
      const profile = result.documents[0]
      if (result.total !== 1 || !validId(profile.userId)) deny(401)
      const user = await api("/users/"+profile.userId,"GET",undefined,key)
      // Appwrite enforces its native password/session policies, including MFA.
      const session = await api("/account/sessions/email","POST",{email:user.email,password:data.password},{})
      if (session.userId !== user.$id || !validId(session.$id)) deny(401)
      await api("/users/"+user.$id+"/sessions/"+session.$id,"DELETE",undefined,key)
      return reply({email:user.email})
    }
    const bearer = request.headers.get("Authorization")
    const user = bearer ? await api("/account","GET",undefined,{"X-Appwrite-JWT":bearer.replace(/^Bearer /,"")}) : null
    const admin = user?.labels?.includes("profile-admin")
    const view = row => admin || (user && row.userId === user.$id)
      ? row : Object.fromEntries(Object.entries(row).filter(([k])=>publicFields.has(k)))
    if (data.op === "list") {
      if (!Array.isArray(data.queries) || data.queries.length > 40) deny(400)
      const qs = data.queries.map(q=>JSON.parse(q)).filter(q=>q.method !== "select")
      for (const q of qs) {
        if (["limit","offset","cursorAfter","cursorBefore"].includes(q.method)) continue
        if (!["equal","notEqual","search","orderAsc","orderDesc","contains","startsWith"].includes(q.method)) deny()
        if (!publicFields.has(q.attribute) && !admin &&
            !(q.method === "equal" && q.attribute === "email" && user && q.values?.length === 1 && q.values[0] === user.email)) deny()
      }
      const list = await api(query(documents,qs),"GET",undefined,key)
      return reply({total:list.total,documents:list.documents.map(view)})
    }
    if (!validId(data.id) && data.op !== "create") deny(400)
    if (data.op === "get") return reply(view(await api(documents+"/"+data.id,"GET",undefined,key)))
    if (!user) deny(401)
    const patch = data.data
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) deny(400)
    if (data.op === "create") {
      if (patch.userId !== user.$id) deny()
      const existing = await api(query(documents,[eq("userId",user.$id),limit(1)]),"GET",undefined,key)
      if (existing.total) deny(409)
      const safe = Object.fromEntries(Object.entries(patch).filter(([k])=>editable.has(k)))
      if (typeof patch.username !== "string" || !/^[a-z0-9_.-]{1,64}$/.test(patch.username)) deny(400)
      if ((await api(query(documents,[eq("username",patch.username),limit(1)]),"GET",undefined,key)).total) deny(409)
      return reply(await api(documents,"POST",{documentId:user.$id,data:{...safe,userId:user.$id,email:user.email,
        username:patch.username,role:"user",accountType:user.labels?.includes("teacher") ? "teacher" : "student",
        emailVerified:user.emailVerification === true},permissions:[]},key))
    }
    if (data.op !== "update") deny(400)
    const row = await api(documents+"/"+data.id,"GET",undefined,key)
    const fields = Object.keys(patch)
    if (fields.length && fields.every(k=>counterFields.has(k))) return reply(view(await refreshCounters(row,key,fields)))
    if (admin && fields.every(k=>["role","ui_prefs_locked","ui_prefs_reset_at"].includes(k))) {
      if ("role" in patch && (row.userId === user.$id || !["user","moderator","teacher","admin"].includes(patch.role))) deny()
    } else {
      if (row.userId !== user.$id) deny()
      if (!fields.every(k=>editable.has(k) || k === "accountType" || k === "emailVerified")) deny()
      if ("emailVerified" in patch) patch.emailVerified = user.emailVerification === true
      if ("accountType" in patch && !(patch.accountType === "student" || (patch.accountType === "teacher" && (user.labels?.includes("teacher") || row.role === "teacher")))) deny()
    }
    return reply(await api(documents+"/"+data.id,"PATCH",{data:patch},key))
  } catch (err) {
    if (!err.status || err.status >= 500) console.error("Profile service failure", err.name, err.status || "internal", err.stack?.split("\n").slice(1,3).map(line=>line.match(/[a-zA-Z0-9_.-]+\.js:\d+:\d+/)?.[0] || "runtime"))
    const status = err.status === 429 ? 429 : login ? 401 : err.status || 503
    return reply({error:status === 429 ? "Too many attempts. Please try later." : login ? "Invalid username or password." : "Profile request could not be completed."},status)
  }
}
