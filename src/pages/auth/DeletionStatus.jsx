import { useEffect, useState } from "react"
import { readDeletionStatus } from "@/services/user/deleteAccountService"

export default function DeletionStatus() {
  const [message,setMessage] = useState("Checking account deletion…")
  useEffect(()=>{
    let closed=false, timer
    const poll=async()=>{
      try {
        const result=await readDeletionStatus()
        if(closed) return
        if(result.state==="prepared") return setMessage("Deletion has not started. Return to account settings to submit the request.")
        if(result.state==="complete") return setMessage("Your account deletion is complete. Attendance history is preserved.")
        if(result.state==="media_review") return setMessage("Your account and profile have been removed. Older media is awaiting ownership review.")
        setMessage("Account cleanup is in progress. It will continue if you close this page.")
      } catch {
        if(closed) return
        setMessage("The deletion receipt is unavailable or has expired. If you already submitted a request, cleanup continues on the server.")
      }
      if(!closed) timer=setTimeout(poll,4000)
    }
    poll()
    return ()=>{closed=true;clearTimeout(timer)}
  },[])
  return <main className="mx-auto max-w-xl px-6 py-16"><h1 className="text-2xl font-semibold">Account deletion</h1><p role="status" className="mt-3">{message}</p></main>
}
