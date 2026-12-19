import { useState, useEffect, useCallback, useRef } from "react";
import { showLocalNotification } from "@/lib/localNotification";
import {
  hasPushSubscription,
  savePushSubscription,
  unsubscribeFromPush,
} from "@/services/notification/pushSubscriptionService";
import { useAuth } from "@/context/AuthContext";
import {
  fetchCloudflareWorker,
  isWorkerUnavailableError,
} from "@/services/shared/cloudflareWorkerClient";

const VAPID_KEY        = import.meta.env.VITE_VAPID_PUBLIC_KEY;
const PUSH_WORKER_URL  = import.meta.env.VITE_PUSH_WORKER_URL;

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64  = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw     = atob(base64);
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}

export function usePushNotifications() {
  const { currentUser, userDocId } = useAuth();
  const userId = userDocId && currentUser?.$id;

  const isLocalhost = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  const isSecure    = location.protocol === "https:" || isLocalhost;

  const supported =
    "serviceWorker" in navigator &&
    "PushManager"   in window    &&
    "Notification"  in window    &&
    isSecure;

  const [channel, setChannel] = useState(null);
  const [permission, setPermission] = useState(() => window.Notification?.permission ?? "unsupported");
  const [loading, setLoading] = useState(false);
  const subscribed = Boolean(userId && channel?.userId === userId && permission === "granted");
  const operation = useRef(0);

  // Use the PWA registration. Only an explicit action may create a subscription.
  useEffect(() => {
    try {
      // Older versions stored subscription keys on disk. PushManager owns them now.
      localStorage.removeItem("unizuya_push_sub");
      localStorage.removeItem("unizuya_push_opted_in");
    } catch { /* Storage may be disabled. */ }
    if (!supported || !userId || Notification.permission !== "granted") return;
    const id = ++operation.current;
    let cancelled = false;
    async function restore() {
      if (isLocalhost) {
        if (localStorage.getItem("unizuya_local_notifications") === userId) setChannel({ userId });
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      if (cancelled || operation.current !== id) return;
      const sub = await reg.pushManager.getSubscription();
      const saved = sub && await hasPushSubscription(userId, sub);
      if (!cancelled && operation.current === id) {
        setChannel(saved ? { userId, sub: sub.toJSON() } : null);
      }
    }
    restore().catch(() => console.warn("[Push] Could not restore this device's subscription"));
    return () => { cancelled = true; };
  }, [supported, userId, isLocalhost]);

  useEffect(() => {
    if (!supported || !navigator.permissions?.query) return;
    let active = true;
    let status;
    const sync = () => {
      setPermission(Notification.permission);
      if (Notification.permission !== "granted") {
        operation.current++;
        setChannel(null);
      }
    };
    navigator.permissions.query({ name: "notifications" }).then(result => {
      if (!active) return;
      status = result;
      status.addEventListener?.("change", sync);
      sync();
    }).catch(() => { /* Safari can expose permissions without a notifications query. */ });
    return () => {
      active = false;
      status?.removeEventListener?.("change", sync);
    };
  }, [supported]);

  const subscribe = useCallback(async () => {
    if (!supported || !userId || loading) return { ok: false, reason: "unsupported" };
    operation.current++;
    setLoading(true);
    try {
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== "granted") return { ok: false, reason: "denied" };

      if (isLocalhost) {
        try { localStorage.setItem("unizuya_local_notifications", userId); } catch { /* Session only. */ }
        setChannel({ userId });
        return { ok: true, localOnly: true };
      }

      const reg = await navigator.serviceWorker.getRegistration("/");
      if (!reg?.active || !VAPID_KEY) return { ok: false, reason: "unavailable" };
      const existing = await reg.pushManager.getSubscription();
      const sub = existing ?? await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_KEY),
      });
      try {
        await savePushSubscription(userId, sub);
      } catch (error) {
        if (!existing) await sub.unsubscribe();
        throw error;
      }
      const subJson = sub.toJSON();
      setChannel({ userId, sub: subJson });
      return { ok: true, sub: subJson };
    } catch {
      return { ok: false, reason: "unavailable" };
    } finally {
      setLoading(false);
    }
  }, [supported, loading, userId, isLocalhost]);

  const unsubscribe = useCallback(async () => {
    if (!supported || loading) return false;
    operation.current++;
    setLoading(true);
    try {
      if (isLocalhost) {
        try { localStorage.removeItem("unizuya_local_notifications"); } catch { /* Session only. */ }
      } else await unsubscribeFromPush();
      setChannel(null);
      return true;
    } catch {
      return false;
    } finally {
      setLoading(false);
    }
  }, [supported, loading, isLocalhost]);

  const sendViaWorker = useCallback(async ({ title, body, url, tag, type, subscription }) => {
    if (!PUSH_WORKER_URL) return false;
    try {
      const sub = subscription ?? (subscribed && channel?.sub);
      if (!sub) return false;
      const res = await fetchCloudflareWorker(`${PUSH_WORKER_URL}/send`, {
        timeoutMs: 8_000,
        workerName: "Push worker",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub, title, body, url, tag, type }),
      });
      return res.ok;
    } catch (err) {
      if (!isWorkerUnavailableError(err)) {
        console.error("[Push] Worker send failed:", err);
      }
      return false;
    }
  }, [subscribed, channel]);

  const sendLocal = useCallback(({ title = "Unizuya", body = "", url = "/dashboard", tag }) => {
    if (subscribed) return showLocalNotification({ title, body, url, tag });
  }, [subscribed]);

  return {
    supported, subscribed, permission, loading, isLocalhost,
    subscribe, unsubscribe, sendLocal, sendViaWorker,
  };
}
