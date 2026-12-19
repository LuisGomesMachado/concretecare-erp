// Cloudflare Worker entrypoint for ConcreteCare Terreno (Offline Field PWA)
// - Routes /api/sync to Supabase (when USE_SUPABASE=true or header X-CC-Backend: supabase)
//   or falls back to Google Apps Script (GAS) for zero-disruption phased rollout.
// - Serves all static PWA files from /field-pwa via Cloudflare Static Assets

import { handleSupabaseFieldSync } from "./supabase-sync.js";

const DEFAULT_GAS_URL = "https://script.google.com/macros/s/AKfycbwBKmX3a-w4t_TnGw7Q0xEn9t98fMKYGjqt16Jhs4zWasF3YUH8YnFxMPa-ISYg937i3Q/exec";

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

async function handleApiSync(request, env) {
  try {
    const incomingUrl = new URL(request.url);
    const reqBackend = (request.headers.get("X-CC-Backend") || incomingUrl.searchParams.get("backend") || "").toLowerCase();
    const useSupabase = (reqBackend === "supabase") || (reqBackend !== "gas" && String(env?.USE_SUPABASE || "").toLowerCase() === "true");

    if (useSupabase && env?.SUPABASE_URL && env?.SUPABASE_SERVICE_ROLE_KEY) {
      let body = {};
      if (request.method === "POST") {
        try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "INVALID_JSON", message: "Corpo JSON inválido." }, 400); }
      }
      const params = Object.fromEntries(incomingUrl.searchParams.entries());
      const action = String(body.action || params.action || "").trim();
      const data = await handleSupabaseFieldSync(action, body, params, env);
      return jsonResponse(data, data.ok === false && data.error === "SERVER_ERROR" ? 500 : 200);
    }

    const gasBase = (env && env.GAS_WEBAPP_URL) ? env.GAS_WEBAPP_URL : DEFAULT_GAS_URL;

    if (request.method === "GET") {
      const targetUrl = new URL(gasBase);
      incomingUrl.searchParams.forEach((value, key) => {
        targetUrl.searchParams.set(key, value);
      });
      if (env && env.FIELD_SYNC_SECRET) {
        targetUrl.searchParams.set("apiSecret", env.FIELD_SYNC_SECRET);
      }

      const upstream = await fetch(targetUrl.toString(), {
        method: "GET",
        redirect: "follow"
      });
      const text = await upstream.text();
      try {
        return jsonResponse(JSON.parse(text), upstream.ok ? 200 : upstream.status);
      } catch {
        return jsonResponse({
          ok: false,
          error: "UPSTREAM_NON_JSON",
          status: upstream.status,
          message: "O servidor Google Apps Script não devolveu JSON. Verifique se o 9_Api_FieldSync.js foi publicado."
        }, 502);
      }
    }

    if (request.method === "POST") {
      let body = {};
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: "INVALID_JSON", message: "Corpo JSON inválido." }, 400);
      }

      if (env && env.FIELD_SYNC_SECRET) {
        body.apiSecret = env.FIELD_SYNC_SECRET;
      }

      const upstream = await fetch(gasBase, {
        method: "POST",
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: JSON.stringify(body),
        redirect: "follow"
      });
      const text = await upstream.text();
      try {
        return jsonResponse(JSON.parse(text), upstream.ok ? 200 : upstream.status);
      } catch {
        return jsonResponse({
          ok: false,
          error: "UPSTREAM_NON_JSON",
          status: upstream.status,
          message: "O servidor Google Apps Script não devolveu JSON. Verifique se o 9_Api_FieldSync.js foi publicado."
        }, 502);
      }
    }

    return jsonResponse({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);
  } catch (err) {
    return jsonResponse({ ok: false, error: "PROXY_ERROR", message: err.message }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/sync") {
      return handleApiSync(request, env);
    }
    return env.ASSETS.fetch(request);
  }
};
