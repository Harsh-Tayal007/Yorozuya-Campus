import test from "node:test"
import assert from "node:assert/strict"
import { DeletionJob } from "./jobs.js"

function store() {
  const entries=new Map()
  return {
    get: async k=>structuredClone(entries.get(k)),
    put: async(k,v)=>entries.set(k,structuredClone(v)), delete:async k=>entries.delete(k),
    list:async({prefix,limit})=>new Map([...entries].filter(([k])=>k.startsWith(prefix)).slice(0,limit)),
    transaction(fn){return fn(this)},setAlarm:async()=>{}, deleteAll:async()=>entries.clear()
  }
}

test("a persisted deletion survives failure and a restart; attendance and unverified media survive",async t=>{
  const db={users:[{$id:"profile",userId:"fixture",avatarPublicId:"legacy-avatar"}],
    tasks:[{$id:"task",userId:"fixture"}], replies:[{$id:"note",threadId:"th",authorId:"other"}],
    threads:[{$id:"th",authorId:"fixture"}], session_tokens:[{$id:"token",studentId:"fixture"}],
    attendance_sessions:[{$id:"history",teacherId:"fixture"}],attendance_records:[{$id:"record",studentId:"fixture"}]}
  const ctx={storage:store(),blockConcurrencyWhile:fn=>fn()}
  const env={APPWRITE_API_KEY:"fixture",STATS_COUNTER:{getByName:()=>({forgetAccount:async uid=>assert.equal(uid,"fixture")})}}
  const fresh=()=>new DeletionJob(ctx,env)
  const call=async data=>(await fresh().fetch(new Request("https://fixture.invalid",{method:"POST",body:JSON.stringify(data)}))).json()
  let identity={$id:"fixture",$createdAt:"generation",status:true}, retries=0, destroyed=0
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    const u=new URL(url), p=u.pathname
    assert.equal(u.hostname,"sfo.cloud.appwrite.io")
    const json=Response.json
    if(p==="/v1/users/fixture/status"){identity.status=false;return json(identity)}
    if(p==="/v1/users/fixture"){
      if(opts.method==="DELETE"){identity=null;destroyed++;return new Response(null,{status:204})}
      return identity?json(identity):new Response(null,{status:404})
    }
    const [,col,doc]=p.match(/collections\/([^/]+)\/documents(?:\/([^/]+))?$/)||[]
    assert.ok(col)
    assert.ok(!col.startsWith("attendance_"))
    const rows=db[col]||[]
    if(opts.method==="GET"){
      const q=JSON.parse(u.searchParams.get("queries[]"))
      return json({documents:rows.filter(row=>row[q.attribute]===q.values[0])})
    }
    const item=rows.find(row=>row.$id===doc)
    if(opts.method==="PATCH"){Object.assign(item,JSON.parse(opts.body).data);return json(item)}
    assert.equal(opts.method,"DELETE")
    if(col==="tasks" && ++retries===1)return new Response(null,{status:503})
    db[col]=rows.filter(row=>row!==item)
    return new Response(null,{status:204})
  })
  const start={op:"start",uid:"fixture",createdAt:"generation"}
  const prepared=await call({...start,op:"prepare"})
  assert.equal(prepared.state,"prepared")
  assert.equal(identity.status,true)
  const result=await call(start)
  assert.equal(result.receipt,prepared.receipt)
  assert.equal((await call(start)).receipt,result.receipt)
  assert.equal((await call({op:"status",receipt:"wrong"})).error,"Unknown receipt")
  for(let i=0;i<80 && identity;i++)await fresh().alarm()
  assert.equal(retries,2)
  assert.equal(destroyed,1)
  assert.equal(db.threads[0].authorId,"[deleted]")
  assert.equal(db.replies[0].authorId,"other")
  assert.equal(db.session_tokens.length,0)
  assert.equal(db.attendance_records.length,1)
  assert.equal(db.attendance_sessions.length,1)
  assert.equal((await call({op:"status",receipt:result.receipt})).state,"media_review")
  const review=await call({op:"review"})
  assert.equal(review.items[0][1].publicId,"legacy-avatar")
  await call({op:"review",key:review.items[0][0],decision:"retain-unowned"})
  await fresh().alarm()
  assert.equal((await call({op:"status",receipt:result.receipt})).state,"complete")
  assert.equal(destroyed,1)
})
