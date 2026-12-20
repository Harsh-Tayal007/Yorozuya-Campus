// Route only the private profile collection through the server. Other collections
// continue to use the Appwrite SDK with the caller's own permissions.
export function withPrivateProfiles(database, account) {
  const collection = import.meta.env.VITE_APPWRITE_USERS_COLLECTION_ID || "users"
  const db = import.meta.env.VITE_APPWRITE_DATABASE_ID
  const operations = {listDocuments:"list",getDocument:"get",createDocument:"create",updateDocument:"update"}
  for (const [name, op] of Object.entries(operations)) {
    const native = database[name].bind(database)
    database[name] = async (...args) => {
      const [databaseId, collectionId, idOrQueries, data] = args
      if (databaseId !== db || collectionId !== collection) return native(...args)
      let jwt
      try { jwt = (await account.createJWT()).jwt }
      catch (err) { if (err.code !== 401 || !["get","list"].includes(op)) throw err }
      const response = await fetch(new URL("/profile", import.meta.env.VITE_DELETE_ACCOUNT_WORKER_URL), {
        method:"POST", cache:"no-store", redirect:"error",
        headers:{"Content-Type":"application/json", ...(jwt ? {Authorization:"Bearer "+jwt} : {})},
        body:JSON.stringify(op === "list" ? {op,queries:idOrQueries || []} : {op,id:idOrQueries,data}),
      })
      const body = await response.json()
      if (!response.ok) throw Object.assign(new Error(body.error || "Profile service unavailable."),{code:response.status})
      return body
    }
  }
  return database
}
