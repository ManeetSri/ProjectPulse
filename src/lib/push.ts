"use client";
/** Browser side of Firebase Cloud Messaging. Firebase is loaded only when push is configured and used. */
import { supabase } from "./supabase/client";

const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? "",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? "",
};
const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY ?? "";
const STORAGE = "pp-push-token";

export const pushConfigured = Boolean(config.apiKey && config.projectId && config.messagingSenderId && config.appId && vapidKey);

async function supported() {
  if (!pushConfigured || !("serviceWorker" in navigator) || !("Notification" in window)) return false;
  const { isSupported } = await import("firebase/messaging");
  return isSupported();
}

export async function pushState() {
  if (!(await supported())) return "unsupported" as const;
  if (Notification.permission === "denied") return "blocked" as const;
  return Notification.permission === "granted" && localStorage.getItem(STORAGE) ? ("on" as const) : ("off" as const);
}

async function messaging() {
  const [{ getApps, initializeApp }, { getMessaging }] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
  return getMessaging(getApps()[0] ?? initializeApp(config));
}

export async function enablePush() {
  if (!(await supported())) throw new Error("Push is not available in this browser.");
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notification permission was not granted.");
  const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js");
  await navigator.serviceWorker.ready;
  const { getToken } = await import("firebase/messaging");
  const token = await getToken(await messaging(), { vapidKey, serviceWorkerRegistration: registration });
  if (!token) throw new Error("Firebase did not return a device token.");
  const { error } = await supabase().rpc("register_push_token", { p_token: token, p_user_agent: navigator.userAgent });
  if (error) throw error;
  localStorage.setItem(STORAGE, token);
}

export async function disablePush() {
  const token = localStorage.getItem(STORAGE);
  if (!token) return;
  const { error } = await supabase().from("push_tokens").delete().eq("token", token);
  if (error) throw error;
  localStorage.removeItem(STORAGE);
  const { deleteToken } = await import("firebase/messaging");
  await deleteToken(await messaging()).catch(() => {});
}
