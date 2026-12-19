import { functions } from "@/lib/appwrite";

const CLOUDINARY_FN_ID = "69abd1b6003368be1e41"

export async function deleteCloudinaryImage(publicId) {
  if (!publicId) return;

  try {
    await functions.createExecution(
      CLOUDINARY_FN_ID,
      JSON.stringify({ publicId })
    );
  } catch (err) {
    console.error("Cloudinary delete failed:", err);
  }
}
