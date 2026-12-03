"use client";
/** Browser side of Firebase Cloud Messaging. Firebase is loaded only when push is configured and used. */
import { readRegistration, syncAction } from "./push-registration";
import { supabase } from "./supabase/client";

const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? "",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || undefined,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "",
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || undefined,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? "",
};
const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY ?? "";
const STORAGE = "pp-push-token";
export const SERVICE_WORKER = "/firebase-messaging-sw.js";

export const pushConfigured = Boolean(config.apiKey && config.projectId && config.messagingSenderId && config.appId && vapidKey);

export type PushState = "unconfigured" | "insecure" | "unsupported" | "blocked" | "off" | "on";

const saved = () => readRegistration(localStorage.getItem(STORAGE));

async function supported() {
  if (!("serviceWorker" in navigator) || !("Notification" in window) || !("PushManager" in window)) return false;
  const { isSupported } = await import("firebase/messaging");
  return isSupported();
}

export async function pushState(user: string): Promise<PushState> {
  if (!pushConfigured) return "unconfigured";
  if (!window.isSecureContext) return "insecure";
  if (!(await supported())) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && saved()?.user === user ? "on" : "off";
}

async function messaging() {
  const [{ getApps, initializeApp }, { getMessaging }] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
  return getMessaging(getApps()[0] ?? initializeApp(config));
}

async function deviceToken() {
  const registration = await navigator.serviceWorker.register(SERVICE_WORKER);
  await navigator.serviceWorker.ready;
  const { getToken } = await import("firebase/messaging");
  const token = await getToken(await messaging(), { vapidKey, serviceWorkerRegistration: registration });
  if (!token) throw new Error("Firebase did not return a device token.");
  return token;
}

async function register(user: string, token: string) {
  const { error } = await supabase().rpc("register_push_token", { p_token: token, p_user_agent: navigator.userAgent });
  if (error) throw error;
  localStorage.setItem(STORAGE, JSON.stringify({ token, user }));
}

/** Only ever called from a button: asking for permission without a click is refused by browsers and by us. */
export async function enablePush(user: string) {
  // The permission request comes first, while the click still counts as a user gesture.
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notification permission was not granted.");
  if (!(await supported())) throw new Error("Push is not available in this browser.");
  await register(user, await deviceToken());
}

async function forget() {
  localStorage.removeItem(STORAGE);
  const { deleteToken } = await import("firebase/messaging");
  await deleteToken(await messaging()).catch(() => {});
}

export async function disablePush() {
  const current = saved();
  if (!localStorage.getItem(STORAGE)) return;
  if (current) {
    const { error } = await supabase().from("push_tokens").delete().eq("token", current.token);
    if (error) throw error;
  }
  await forget();
}

/** The registration of this device, so other devices can be removed without losing it. */
export const currentPushToken = () => saved()?.token ?? null;

/** Keeps the registration right: picks up a refreshed token, and drops one left by another account. */
export async function syncPush(user: string) {
  const current = saved();
  if (!current || !pushConfigured || !window.isSecureContext || !(await supported())) return;
  if (current.user !== user) return forget();
  if (Notification.permission !== "granted") return disablePush();
  const token = await deviceToken();
  if (syncAction(current, user, token) === "replace") {
    await register(user, token);
    await supabase().from("push_tokens").delete().eq("token", current.token);
  }
}
