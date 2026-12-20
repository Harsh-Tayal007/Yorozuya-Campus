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

    if (!res.ok || !data.success) {
      throw new Error(data.error ?? "Account deletion failed")
    }

    return data
  } catch (err) {
    if (isWorkerUnavailableError(err)) {
      throw new Error("Account deletion service is temporarily unavailable. Please try again shortly.")
    }
    throw err
  }
}
