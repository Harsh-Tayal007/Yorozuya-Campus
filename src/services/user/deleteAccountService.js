import { account } from "@/lib/appwrite"
import {
  fetchCloudflareWorker,
  isWorkerUnavailableError,
  readJsonSafe,
} from "@/services/shared/cloudflareWorkerClient"

const DELETE_ACCOUNT_WORKER_URL = import.meta.env.VITE_DELETE_ACCOUNT_WORKER_URL

/**
 * Calls the Cloudflare Worker to permanently delete an account.
 *
 * @param {string} [targetUserId] - If provided, deletes that user (admin action).
 *                                   If omitted, deletes the currently signed-in user.
 */
export const deleteAccountPermanently = async (targetUserId = null) => {
  const { jwt } = await account.createJWT()

  const body = { jwt }
  if (targetUserId) body.targetUserId = targetUserId

  try {
    const res = await fetchCloudflareWorker(DELETE_ACCOUNT_WORKER_URL, {
      timeoutMs: 12_000,
      workerName: "Delete-account worker",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })

    const data = await readJsonSafe(res)

    if (!res.ok || !data.receipt || !data.job) {
      throw new Error(data.error ?? "Account deletion failed")
    }

    try { sessionStorage.setItem("uz_deletion_receipt",JSON.stringify({job:data.job,receipt:data.receipt})) } catch { /* cleanup is already queued */ }
    return data
  } catch (err) {
    if (isWorkerUnavailableError(err)) {
      throw new Error("Account deletion service is temporarily unavailable. Please try again shortly.")
    }
    throw err
  }
}

export async function readDeletionStatus() {
  const saved = JSON.parse(sessionStorage.getItem("uz_deletion_receipt") || "null")
  if (!saved) throw new Error("No receipt")
  const response = await fetch(new URL("/deletion-status",DELETE_ACCOUNT_WORKER_URL),{
    method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(saved)})
  if (!response.ok) throw new Error("Status unavailable")
  return response.json()
}
