const endpoint = "https://sfo.cloud.appwrite.io/v1"
const project = "695ddb2e00385765c668"
const base = "/databases/695e62c4000049ee04de/collections/"
const day = 86400000
const id = encodeURIComponent
const eq = (attribute, value) => ({method:"equal", attribute, values:[value]})
const stages = [
  ["replies","authorId","reply"], ["threads","authorId","thread"],
  ["votes","userId"], ["bookmarks","userId"], ["follows","followerId"], ["follows","followingId"],
  ["notifications","recipientId"], ["notifications","actorId"], ["push_subscriptions","userId"],
  ["tasks","userId"], ["timetables","userId"], ["cgpa_records","userId"], ["activities","actorId"],
  ["reports","reporterId"], ["reports","targetAuthorId"], ["reports","resolvedBy","audit"],
  ["bans","userId"], ["bans","bannedBy","audit"], ["bans","liftedBy","audit"],
  ["session_tokens","studentId"], ["class_enrollments","studentId"], ["reserved_usernames","userId"],
  ["classes","teacherIds","class"], ["classes","createdBy","audit"], ["update_logs","createdBy","audit"],
  ["contact_messages","user_id"], ["contact_messages","handled_by","audit"],
  ["resources","uploadedBy","audit"], ["users","userId","profile"]
]

async function app(env,method,path,body) {
  const r = await fetch(endpoint+path,{method,redirect:"manual",headers:{
    "X-Appwrite-Project":project,"X-Appwrite-Key":env.APPWRITE_API_KEY.trim(),"Content-Type":"application/json"
  },body:body === undefined ? undefined : JSON.stringify(body)})
  if (r.status===404 && (method==="DELETE" || method==="GET" && path.startsWith("/users/"))) return null
  if (!r.ok) throw new Error("Appwrite "+r.status)
  return r.status===204 ? null : r.json()
}

async function first(env,collection,filter) {
  const qs = new URLSearchParams()
  for (const q of [filter,{method:"limit",values:[8]}]) qs.append("queries[]",JSON.stringify(q))
  return (await app(env,"GET",base+collection+"/documents?"+qs)).documents
}

async function removeTeacher(env,path,uid) {
  const tx = await app(env,"POST","/databases/transactions",{ttl:60})
  const tid = tx.$id
  try {
    const current = await app(env,"GET",path+"?transactionId="+id(tid))
    await app(env,"PATCH",path,{transactionId:tid,data:{teacherIds:current.teacherIds.filter(x=>x!==uid)}})
    await app(env,"PATCH","/databases/transactions/"+id(tid),{commit:true})
  } catch (err) {
    await app(env,"PATCH","/databases/transactions/"+id(tid),{rollback:true}).catch(()=>{})
    throw err
  }
}

async function signature(params,secret) {
  const canonical = Object.keys(params).sort().map(k=>k+"="+params[k]).join("&")
  const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(canonical+secret))
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("")
}

export class DeletionJob {
  constructor(ctx,env) { this.store=ctx.storage; this.env=env; this.ctx=ctx }
  async fetch(req) {
    const {op,receipt,uid,createdAt,key,decision} = await req.json()
    return this.ctx.blockConcurrencyWhile(async()=>{
      let job=await this.store.get("job")
      if(op==="review") {
        if(job?.state!=="media_review") return Response.json({error:"No pending review"},{status:409})
        if(!key) return Response.json({items:Array.from(await this.store.list({prefix:"review:",limit:50}))})
        if(typeof key!=="string" || !key.startsWith("review:") || !["retain-unowned","delete-verified"].includes(decision))
          return Response.json({error:"Invalid decision"},{status:400})
        await this.store.transaction(async tx=>{
          const asset=await tx.get(key)
          if(!asset) return
          if(decision==="delete-verified") await tx.put("owned:"+asset.publicId,true)
          await tx.delete(key)
        })
        if(!(await this.store.list({prefix:"review:",limit:1})).size) {
          job.state="review_cleanup"
          await this.store.transaction(async tx=>{await tx.put("job",job);await tx.setAlarm(Date.now()+100)})
        }
        return Response.json({ok:true})
      }
      if(op==="upload") {
        if(job && job.state!=="prepared") return Response.json({error:"Deletion in progress"},{status:409})
        const publicId="unizuya/accounts/"+uid+"/"+crypto.randomUUID()
        const params={public_id:publicId,overwrite:"false",timestamp:String(Math.floor(Date.now()/1000))}
        const signed=await signature(params,this.env.CLOUDINARY_API_SECRET)
        await this.store.put("owned:"+publicId,Date.now()+65*60000)
        return Response.json({url:"https://api.cloudinary.com/v1_1/"+id(this.env.CLOUDINARY_CLOUD_NAME)+"/image/upload",
          fields:{...params,signature:signed,api_key:this.env.CLOUDINARY_API_KEY}})
      }
      if(op==="prepare" || op==="start") {
        if(!job) {
          job={uid,createdAt,stage:-1,state:"prepared",receipt:crypto.randomUUID()+crypto.randomUUID(),failures:0}
          await this.store.transaction(async tx=>{await tx.put("job",job);await tx.setAlarm(Date.now()+day)})
        }
        if(op==="start" && job.state==="prepared") {
          job.state="pending"
          await this.store.transaction(async tx=>{await tx.put("job",job);await tx.setAlarm(Date.now()+100)})
        }
      } else if(!job || receipt!==job.receipt) return Response.json({error:"Unknown receipt"},{status:404})
      return Response.json({state:job.state, retrying:job.failures>0,receipt:job.receipt,success:job.state==="complete",mediaPending:!!job.mediaPending})
    })
  }
  async alarm() {
    const job=await this.store.get("job")
    if(!job) return
    if(job.state==="prepared") {
      await this.store.transaction(async tx=>{if((await tx.get("job"))?.state==="prepared") await tx.delete("job")})
      return
    }
    if(job.state==="complete" || job.state==="media_review") {
      if(job.state==="complete") await this.store.deleteAll()
      return
    }
    try {
      // Recheck the account generation on each batch; an ID may be reused.
      const user=await app(this.env,"GET","/users/"+id(job.uid))
      if(job.state!=="review_cleanup" && user && user.$createdAt!==job.createdAt) throw new Error("Account generation changed")
      if(job.state!=="review_cleanup" && !user && job.stage<stages.length+1) throw new Error("Account disappeared before cleanup finished")
      if(job.stage===-1) {
        await app(this.env,"PATCH","/users/"+id(job.uid)+"/status",{status:false})
        job.stage++
      } else if(job.stage<stages.length) {
        if(await this.batch(job,stages[job.stage])) job.stage++
      } else if(job.stage===stages.length || job.state==="review_cleanup") {
        const assets=await this.store.list({prefix:"owned:",limit:4})
        for(const [key,expires] of assets) {
          if(typeof expires==="number" && Date.now()<expires) {
            await this.store.setAlarm(expires+1000)
            return
          }
          const publicId=key.slice(6)
          const params={public_id:publicId,timestamp:String(Math.floor(Date.now()/1000)),invalidate:"true"}
          const sig=await signature(params,this.env.CLOUDINARY_API_SECRET)
          const r=await fetch("https://api.cloudinary.com/v1_1/"+id(this.env.CLOUDINARY_CLOUD_NAME)+"/image/destroy",{
            method:"POST",redirect:"manual",body:new URLSearchParams({...params,signature:sig,api_key:this.env.CLOUDINARY_API_KEY})})
          if(!r.ok || !["ok","not found"].includes((await r.json()).result)) throw new Error("Media cleanup failed")
          await this.store.delete(key)
        }
        if(!assets.size) {
          if(job.state==="review_cleanup") {job.mediaPending=false;job.state="complete"}
          else {
            await this.env.STATS_COUNTER.getByName("platform").forgetAccount(job.uid)
            job.stage++
          }
        }
      } else {
        await app(this.env,"DELETE","/users/"+id(job.uid))
        job.state=job.mediaPending ? "media_review" : "complete"
      }
      job.failures=0
    } catch {
      job.failures++
      console.warn("Deletion batch will retry", {stage:job.stage, attempt:job.failures})
    }
    await this.store.transaction(async tx=>{
      await tx.put("job",job)
      if(job.state!=="media_review") await tx.setAlarm(Date.now()+(job.state==="complete"?day:
        job.failures ? Math.min(3600000,1000*2**Math.min(job.failures,12)):100))
    })
  }
  async batch(job,[collection,field,kind]) {
    const filter=eq(field,job.uid)
    if(kind==="class") filter.method="contains"
    const docs=await first(this.env,collection,filter)
    for(const doc of docs) {
      const path=base+collection+"/documents/"+id(doc.$id)
      const media=kind==="reply"?doc.imagePublicId:kind==="profile"?doc.avatarPublicId:null
      if(media && !await this.store.get("owned:"+media)) {
        // Existing uploads lack authenticated ownership. Keep only a review reference.
        await this.store.put("review:"+collection+":"+doc.$id,{publicId:media})
        job.mediaPending=true
        await this.store.put("job",job)
      }
      if(kind==="reply") await app(this.env,"PATCH",path,{data:{authorId:"[deleted]",authorName:"Deleted user",
        content:"[deleted]",deleted:true,imagePublicId:null,imageUrl:null,gifUrl:null}})
      else if(kind==="thread" && (await first(this.env,"replies",eq("threadId",doc.$id))).length)
        await app(this.env,"PATCH",path,{data:{authorId:"[deleted]",authorName:"Deleted user",title:"[deleted]",content:"[deleted]"}})
      else if(kind==="class") await removeTeacher(this.env,path,job.uid)
      else if(kind==="audit") await app(this.env,"PATCH",path,{data:{[field]:"[deleted]",
        ...(field==="bannedBy"?{bannedByUsername:"Deleted user"}:{})}})
      else {
        if(kind==="thread") {
          const marks=await first(this.env,"bookmarks",eq("threadId",doc.$id))
          for(const mark of marks) await app(this.env,"DELETE",base+"bookmarks/documents/"+id(mark.$id))
          if(marks.length) return false
        }
        await app(this.env,"DELETE",path)
      }
    }
    return docs.length===0
  }
}
