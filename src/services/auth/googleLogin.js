import { account } from "@/lib/appwrite"

const stateKey = "uz_google_login_state"

export function startGoogleLogin(failurePath) {
  const state = crypto.randomUUID()
  sessionStorage.setItem(stateKey, state)
  const success = new URL("/oauth/callback", location.origin)
  success.searchParams.set("state", state)
  return account.createOAuth2Token("google", success.href, location.origin + failurePath)
}

export async function finishGoogleLogin() {
  const params = new URLSearchParams(location.search)
  if (params.has("secret") || params.has("userId") || params.has("state")) {
    history.replaceState(history.state, "", location.pathname)
    const expected = sessionStorage.getItem(stateKey)
    sessionStorage.removeItem(stateKey)
    const userId = params.get("userId")
    const secret = params.get("secret")
    if (!expected || params.get("state") !== expected || !userId || !secret) {
      throw new Error("Please start Google sign-in again in this tab.")
    }
    await account.createSession({ userId, secret })
  }
  return account.get()
}
