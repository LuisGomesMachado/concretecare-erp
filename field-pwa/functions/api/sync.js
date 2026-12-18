// Cloudflare Pages Function: /api/sync
// Proxies requests from the Field PWA to Google Apps Script (GAS) cleanly,
// avoiding browser CORS issues on GAS 302 redirects and injecting FIELD_SYNC_SECRET server-side.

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

export async function onRequestGet({ request, env }) {
  try {
    const gasBase = (env && env.GAS_WEBAPP_URL) ? env.GAS_WEBAPP_URL : DEFAULT_GAS_URL;
    const incomingUrl = new URL(request.url);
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
        message: "O servidor Google Apps Script não devolveu JSON. Verifique o deploy."
      }, 502);
    }
  } catch (err) {
    return jsonResponse({ ok: false, error: "PROXY_ERROR", message: err.message }, 502);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const gasBase = (env && env.GAS_WEBAPP_URL) ? env.GAS_WEBAPP_URL : DEFAULT_GAS_URL;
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
  } catch (err) {
    return jsonResponse({ ok: false, error: "PROXY_ERROR", message: err.message }, 502);
  }
}
