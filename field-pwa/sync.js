// ConcreteCare Terreno — Pluggable Sync Adapter
// Currently points to Cloudflare Pages Proxy (/api/sync) -> GAS 9_Api_FieldSync.js.
// When migrating to Supabase later, only this file's API calls need to be updated.

import { getAllOutboxEvents, updateOutboxEvent } from "./db.js";

const API_ENDPOINT = "/api/sync";

// Wave 1 Feature Flag: append ?backend=supabase (or ?backend=gas) to URL to toggle backend per-device safely
function getSelectedBackend() {
  try {
    const sp = new URLSearchParams(window.location.search);
    const fromUrl = (sp.get("backend") || "").toLowerCase();
    if (fromUrl === "supabase" || fromUrl === "gas") {
      localStorage.setItem("cc_terreno_backend", fromUrl);
      return fromUrl;
    }
    return localStorage.getItem("cc_terreno_backend") || "";
  } catch {
    return "";
  }
}

function backendHeaders(extra = {}) {
  const b = getSelectedBackend();
  return b ? { ...extra, "X-CC-Backend": b } : extra;
}

async function apiPost(body) {
  const res = await fetch(API_ENDPOINT, {
    method: "POST",
    headers: backendHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

async function apiGet(params) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${API_ENDPOINT}?${qs}`, { method: "GET", headers: backendHeaders() });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export const SyncAdapter = {
  async fetchNames() {
    return apiGet({ action: "field_names" });
  },

  async login(nome, pin, deviceId) {
    return apiPost({ action: "field_login", nome, pin, deviceId });
  },

  async send2SV(nome, deviceId, channel) {
    return apiPost({ action: "field_send_2sv", nome, deviceId, channel });
  },

  async verify2SV(nome, deviceId, code) {
    return apiPost({ action: "field_verify_2sv", nome, deviceId, code });
  },

  async changePin(nome, currentPin, newPin) {
    return apiPost({ action: "field_change_pin", nome, currentPin, newPin });
  },

  async bootstrap(user) {
    return apiPost({
      action: "field_bootstrap",
      nome: user.nome,
      email: user.email
    });
  },

  async pushEvent(event, userName = "") {
    return apiPost({
      action: "field_push",
      event_id: event.event_id,
      type: event.type,
      recorded_at: event.recorded_at,
      userName: userName || event.payload?.nome || event.payload?.colab || "",
      payload: event.payload
    });
  }
};

let syncInFlight = false;

/**
 * Drains the IndexedDB outbox strictly FIFO (one event at a time)
 * so dependent events (Entrada -> Saída, TASK_START -> TASK_FINISH) stay in order.
 */
export async function syncOutbox(onProgress, userName = "") {
  if (syncInFlight || !navigator.onLine) {
    return { skipped: true, syncedCount: 0, failedCount: 0 };
  }
  syncInFlight = true;
  let syncedCount = 0;
  let failedCount = 0;

  try {
    const events = await getAllOutboxEvents();
    const queue = events.filter((e) => e.status === "pending" || e.status === "failed");

    for (const evt of queue) {
      if (!navigator.onLine) break;

      evt.status = "syncing";
      evt.attempts = (evt.attempts || 0) + 1;
      await updateOutboxEvent(evt);
      if (onProgress) onProgress();

      try {
        const res = await SyncAdapter.pushEvent(evt, userName);
        if (res && res.ok) {
          evt.status = "synced";
          evt.lastError = "";
          evt.syncedAt = new Date().toISOString();
          evt.serverResult = res.result || {};
          // Free IndexedDB & RAM by stripping large base64 images once synced
          if (evt.payload && typeof evt.payload === "object") {
            for (const k of [
              "guide_photo_base64", "fotoBase64", "fotoAntes", "fotoDepois",
              "signature_base64", "fotoPerfilBase64", "fotoDocFrenteBase64",
              "fotoDocVersoBase64", "docArFicheiroBase64", "docEmFicheiroBase64"
            ]) {
              if (evt.payload[k]) evt.payload[k] = "[synced]";
            }
          }
          await updateOutboxEvent(evt);
          syncedCount++;
        } else {
          evt.status = "failed";
          evt.lastError = (res && (res.message || res.result?.message || res.error)) || "Erro ao sincronizar.";
          await updateOutboxEvent(evt);
          failedCount++;
          // Stop FIFO drain if a blocking error occurs on a dependent event
          if (evt.type === "TASK_START" || evt.type === "PUNCH") {
            break;
          }
        }
      } catch (netErr) {
        evt.status = "pending";
        evt.lastError = netErr.message || "Sem ligação ao servidor.";
        await updateOutboxEvent(evt);
        failedCount++;
        break; // Network dropped mid-sync; retry later
      }

      if (onProgress) onProgress();
    }
  } finally {
    syncInFlight = false;
    if (onProgress) onProgress();
  }

  return { skipped: false, syncedCount, failedCount };
}
