// ConcreteCare Terreno — IndexedDB Offline Store & Client-Side Image Compressor

const DB_NAME = "concretecare_terreno_v1";
const DB_VERSION = 1;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains("kv")) {
        db.createObjectStore("kv", { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains("outbox")) {
        const store = db.createObjectStore("outbox", { keyPath: "event_id" });
        store.createIndex("by_createdAt", "createdAt", { unique: false });
        store.createIndex("by_status", "status", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function kvGet(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readonly");
    const req = tx.objectStore("kv").get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => reject(req.error);
  });
}

export async function kvSet(key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put({ key, value, updatedAt: Date.now() });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function kvDelete(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").delete(key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export function generateUUID() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "evt-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
}

export async function hashPin(nome, pin) {
  const text = `${String(nome).trim().toLowerCase()}::${String(pin).trim()}::cc-terreno`;
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  return btoa(unescape(encodeURIComponent(text)));
}

export async function enqueueOutboxEvent(type, payload) {
  const event = {
    event_id: generateUUID(),
    type,
    recorded_at: new Date().toISOString(),
    createdAt: Date.now(),
    status: "pending", // pending | syncing | synced | failed
    attempts: 0,
    lastError: "",
    payload
  };
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction("outbox", "readwrite");
    tx.objectStore("outbox").put(event);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
  return event;
}

export async function getAllOutboxEvents() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("outbox", "readonly");
    const req = tx.objectStore("outbox").index("by_createdAt").getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function updateOutboxEvent(event) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("outbox", "readwrite");
    tx.objectStore("outbox").put(event);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteOutboxEvent(eventId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("outbox", "readwrite");
    tx.objectStore("outbox").delete(eventId);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearSyncedOutboxEvents() {
  const all = await getAllOutboxEvents();
  const synced = all.filter((e) => e.status === "synced");
  for (const e of synced) {
    await deleteOutboxEvent(e.event_id);
  }
}

/**
 * Compresses a camera/gallery image File into a lightweight JPEG data URL
 * (~80-180 KB) using streaming downscale (createImageBitmap / ObjectURL)
 * so mid-range Android phones never hit OOM on 12MP-50MP camera captures.
 */
export async function compressImageFile(file, maxDimension = 1024, quality = 0.72) {
  if (!file) return "";

  // Fast, low-RAM path: decode & downscale directly in native decoder
  if (typeof createImageBitmap === "function") {
    let bitmap = null;
    try {
      try {
        bitmap = await createImageBitmap(file, {
          resizeWidth: maxDimension,
          resizeQuality: "medium"
        });
      } catch (_) {
        bitmap = await createImageBitmap(file);
      }
      let width = bitmap.width;
      let height = bitmap.height;
      if (width > maxDimension || height > maxDimension) {
        if (width >= height) {
          height = Math.round((height * maxDimension) / width);
          width = maxDimension;
        } else {
          width = Math.round((width * maxDimension) / height);
          height = maxDimension;
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(bitmap, 0, 0, width, height);
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      canvas.width = 0;
      canvas.height = 0;
      return dataUrl;
    } catch (_) {
      // Fall through to ObjectURL path
    } finally {
      if (bitmap && typeof bitmap.close === "function") {
        try { bitmap.close(); } catch (_) {}
      }
    }
  }

  // Fallback path: ObjectURL avoids allocating a multi-MB Base64 FileReader string
  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error("Formato de imagem inválido."));
    };
    img.onload = () => {
      try {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        canvas.width = 0;
        canvas.height = 0;
        resolve(dataUrl);
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    };
    img.src = objUrl;
  });
}
