"use client";
import { ATTACHMENT_MAX_BYTES } from "./constants";
import { supabase } from "./supabase/client";
import { SUPABASE_KEY, SUPABASE_URL } from "./supabase/env";

const TYPE_BY_EXTENSION: Record<string, string> = { log: "text/plain", txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json", zip: "application/zip" };

export const mimeOf = (file: File) => TYPE_BY_EXTENSION[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? (file.type || "application/octet-stream");

export class UploadCancelled extends Error {
  constructor() { super("Upload cancelled"); }
}

/** Sends bytes to one exact storage path with progress reporting. Never overwrites. */
export async function putObject(bucket: string, path: string, body: Blob, type: string, onProgress?: (percent: number) => void, signal?: AbortSignal) {
  const { data } = await supabase().auth.getSession();
  if (!data.session) throw new Error("Sign in again to upload files.");
  const token = data.session.access_token;
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${SUPABASE_URL}/storage/v1/object/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`);
    xhr.setRequestHeader("authorization", `Bearer ${token}`);
    xhr.setRequestHeader("apikey", SUPABASE_KEY);
    xhr.setRequestHeader("content-type", type);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100)); };
    xhr.onerror = () => reject(new Error("The upload was interrupted. Check your connection."));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let message = xhr.responseText;
      try { message = JSON.parse(xhr.responseText).message ?? message; } catch { /* keep raw text */ }
      reject(new Error(/mime type/i.test(message) ? "This file type is not allowed" : message || "Upload failed"));
    };
    xhr.onabort = () => reject(new UploadCancelled());
    if (signal?.aborted) return reject(new UploadCancelled());
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

/** Reserve, upload, confirm. A failed upload releases its reservation. */
export async function uploadAttachment(target: { type: string; id: string }, file: File, visibility: string | null, onProgress?: (percent: number) => void, signal?: AbortSignal) {
  if (file.size > ATTACHMENT_MAX_BYTES) throw new Error(`${file.name} is larger than 10 MB`);
  const db = supabase();
  const type = mimeOf(file);
  const begun = await db.rpc("begin_upload", { p_entity_type: target.type, p_entity_id: target.id, p_file_name: file.name, p_mime: type, p_size: file.size, p_visibility: visibility });
  if (begun.error) throw new Error(`${file.name}: ${begun.error.message}`);
  const { id, bucket, path } = begun.data as { id: string; bucket: string; path: string };
  try {
    await putObject(bucket, path, file, type, onProgress, signal);
    const done = await db.rpc("finalize_upload", { p_id: id });
    if (done.error) throw done.error;
  } catch (e) {
    await db.storage.from(bucket).remove([path]);
    await db.rpc("abort_upload", { p_id: id });
    throw e;
  }
}
