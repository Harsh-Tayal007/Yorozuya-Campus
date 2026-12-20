import test from "node:test"
import assert from "node:assert/strict"
import {handleProfile} from "./profile.js"

function setup(t, dispatch) {
  const calls = []
  t.mock.method(globalThis,"fetch",async (url, opts) => {
    const path = new URL(url).pathname
    calls.push({path,opts})
    const out = await dispatch(path,opts)
    return out instanceof Response ? out : Response.json(out)
  })
  return {calls, run:(path, data, jwt) => handleProfile(new Request("https://fixture.invalid/"+path,{
    method:"POST",headers:jwt ? {Authorization:"Bearer fixture"} : {},body:JSON.stringify(data)
  }),{APPWRITE_API_KEY:"mock",LOGIN_LIMIT:{limit:async()=>({success:true})}})}
}
test("public profile view excludes private fields and rejects email filters",async t=>{
  const {run,calls}=setup(t,()=>({total:1,documents:[{name:"A",email:"a@example.invalid",avatarPublicId:"asset"}]}))
  const r=await run("profile",{op:"list",queries:[]})
  assert.deepEqual((await r.json()).documents,[{name:"A"}])
  assert.equal((await run("profile",{op:"list",queries:[JSON.stringify({method:"equal",attribute:"email",values:["a@example.invalid"]})]})).status,403)
  assert.equal(calls.length,1)
})
test("profile writes require ownership and reject protected fields",async t=>{
  const {run,calls}=setup(t,path=>path.endsWith("/account") ? {$id:"me"} : {userId:"me"})
  assert.equal((await run("profile",{op:"update",id:"mine",data:{role:"admin"}},true)).status,403)
  assert.equal(calls.filter(c=>c.opts.method==="PATCH").length,0)
})
test("username lookup releases the address only after native authentication and session cleanup",async t=>{
  let valid=false
  const {run,calls}=setup(t,(path,opts)=>{
    if(path.endsWith("/documents"))return {total:1,documents:[{userId:"me"}]}
    if(path.endsWith("/users/me"))return {$id:"me",email:"me@example.invalid"}
    if(path.endsWith("/sessions/email")){
      assert.equal(opts.headers["X-Appwrite-Key"],undefined)
      return valid ? {$id:"proof",userId:"me"} : new Response(null,{status:401})
    }
    assert.equal(opts.method,"DELETE")
    return new Response(null,{status:204})
  })
  const params={username:"fixture",password:"test-password"}
  const no=await run("username-login",params)
  assert.equal(no.status,401)
  assert.equal((await no.json()).email,undefined)
  valid=true
  assert.deepEqual(await (await run("username-login",params)).json(),{email:"me@example.invalid"})
  assert.match(calls.at(-1).path,/sessions\/proof$/)
})
