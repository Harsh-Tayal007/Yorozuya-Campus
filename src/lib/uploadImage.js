import { account } from "./appwrite"

export async function uploadImage(file) {
  const {jwt}=await account.createJWT()
  const ticket=await fetch(new URL("/upload-ticket",import.meta.env.VITE_DELETE_ACCOUNT_WORKER_URL),{
    method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({jwt})})
  if(!ticket.ok) throw new Error("Could not authorize image upload")
  const {url,fields}=await ticket.json()
  const formData=new FormData()
  formData.append("file",file)
  for(const [key,value] of Object.entries(fields)) formData.append(key,value)
  const response=await fetch(url,{method:"POST",body:formData})
  if(!response.ok) throw new Error("Image upload failed")
  const image=await response.json()
  return {url:image.secure_url,publicId:image.public_id}
}
