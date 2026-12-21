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
    const options = {
      timeoutMs: 12_000, workerName: "Delete-account worker", method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }
    const prep = await fetchCloudflareWorker(new URL("/deletion-prepare", DELETE_ACCOUNT_WORKER_URL), options)
    const receipt = await readJsonSafe(prep)
    if (!prep.ok || !receipt.job || !receipt.receipt) throw new Error(receipt.error || "Could not prepare deletion.")
    // Persist the read-only receipt before the irreversible request.
    sessionStorage.setItem("uz_deletion_receipt", JSON.stringify({job:receipt.job,receipt:receipt.receipt}))
    let res
    try { res = await fetchCloudflareWorker(DELETE_ACCOUNT_WORKER_URL, options) }
    catch (err) {
      const status = await readDeletionStatus().catch(() => null)
      if (status && status.state !== "prepared") return status
      throw err
    }
    const data = await readJsonSafe(res)
    if (!res.ok || !data.receipt || data.job !== receipt.job) throw new Error(data.error || "Account deletion failed.")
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
