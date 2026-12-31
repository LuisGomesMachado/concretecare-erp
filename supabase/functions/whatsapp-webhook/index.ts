// =============================================================================
// ConcreteCare ERP — WhatsApp Business Cloud API Webhook for Emma
// =============================================================================
// Handles:
//   - GET  verification handshake (WHATSAPP_VERIFY_TOKEN)
//   - POST incoming messages with X-Hub-Signature-256 HMAC verification
//   - Text, Voice Notes (OGG/Opus), Receipt Photos (JPEG/PNG), and PDFs
//   - Immediate 200 OK to Meta via EdgeRuntime.waitUntil (zero retry storms)
//   - Concise text reply + optional TTS audio reply via Meta Graph API v22.0
// =============================================================================

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

const GRAPH_VERSION = "v22.0";

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function verifyMetaSignature(rawBody: Uint8Array, sigHeader: string | null): Promise<boolean> {
  const appSecret = (Deno.env.get("WHATSAPP_APP_SECRET") || "").trim();
  if (!appSecret) return false;
  if (!sigHeader || !sigHeader.startsWith("sha256=")) return false;

  const expectedHex = sigHeader.slice(7).toLowerCase();
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, rawBody));
  const actualHex = Array.from(sig)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  if (actualHex.length !== expectedHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actualHex.length; i++) {
    diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  }
  return diff === 0;
}

async function downloadWhatsAppMedia(
  mediaId: string,
  accessToken: string,
): Promise<{ base64: string; mimeType: string } | null> {
  const metaResp = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(mediaId)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!metaResp.ok) {
    console.error("Meta media lookup failed:", metaResp.status, await metaResp.text());
    return null;
  }
  const meta = await metaResp.json();
  if (!meta.url) return null;

  const fileResp = await fetch(meta.url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!fileResp.ok) {
    console.error("Meta media download failed:", fileResp.status);
    return null;
  }
  const buf = new Uint8Array(await fileResp.arrayBuffer());
  // Normalize MIME (Meta sends "audio/ogg; codecs=opus" -> Gemini likes "audio/ogg")
  const rawMime = String(meta.mime_type || fileResp.headers.get("content-type") || "application/octet-stream");
  const cleanMime = rawMime.split(";")[0].trim();
  return { base64: bytesToBase64(buf), mimeType: cleanMime };
}

async function markMessageAsRead(phoneNumberId: string, accessToken: string, messageId: string) {
  try {
    await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        status: "read",
        message_id: messageId,
      }),
    });
  } catch (err) {
    console.warn("markMessageAsRead error:", err);
  }
}

async function sendWhatsAppText(phoneNumberId: string, accessToken: string, to: string, body: string) {
  const text = body.slice(0, 4000);
  const resp = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { preview_url: false, body: text },
    }),
  });
  if (!resp.ok) {
    console.error("sendWhatsAppText failed:", resp.status, await resp.text());
  }
}

async function sendWhatsAppAudio(
  phoneNumberId: string,
  accessToken: string,
  to: string,
  audioBase64: string,
  mimeType: string,
) {
  try {
    const isOgg = mimeType.includes("ogg") || mimeType.includes("opus");
    const waMime = isOgg ? "audio/ogg" : "audio/mpeg";
    const ext = isOgg ? "ogg" : "mp3";
    const bytes = base64ToBytes(audioBase64);
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", waMime);
    form.append("file", new Blob([bytes], { type: waMime }), `emma_reply.${ext}`);

    const up = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    });
    const upJson = await up.json();
    if (!up.ok || !upJson.id) {
      console.error("WhatsApp audio upload failed:", up.status, upJson);
      return;
    }

    const sendResp = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "audio",
        audio: isOgg ? { id: upJson.id, voice: true } : { id: upJson.id },
      }),
    });
    if (!sendResp.ok) {
      console.error("sendWhatsAppAudio failed:", sendResp.status, await sendResp.text());
    }
  } catch (err) {
    console.error("sendWhatsAppAudio error:", err);
  }
}

async function handleIncomingMessage(msg: any, phoneNumberId: string) {
  const accessToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "";
  const supaUrl = Deno.env.get("SUPABASE_URL")!;
  const svcKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  const from = String(msg.from || "").replace(/\D/g, "");
  const messageId = String(msg.id || "");
  const msgType = String(msg.type || "");
  if (!from || !messageId) return;

  // Mark as read immediately so user gets blue ticks
  await markMessageAsRead(phoneNumberId, accessToken, messageId);

  let text = "";
  let media: { base64: string; mimeType: string; fileName?: string } | undefined;
  let wantVoiceReply = false;

  if (msgType === "text") {
    text = String(msg.text?.body || "").trim();
  } else if (msgType === "audio") {
    wantVoiceReply = true;
    const dl = await downloadWhatsAppMedia(String(msg.audio?.id || ""), accessToken);
    if (!dl) {
      await sendWhatsAppText(phoneNumberId, accessToken, from, "Não consegui descarregar a nota de voz. Tenta enviar novamente.");
      return;
    }
    media = dl;
  } else if (msgType === "image") {
    text = String(msg.image?.caption || "").trim();
    const dl = await downloadWhatsAppMedia(String(msg.image?.id || ""), accessToken);
    if (!dl) {
      await sendWhatsAppText(phoneNumberId, accessToken, from, "Não consegui descarregar a imagem. Tenta enviar novamente.");
      return;
    }
    media = dl;
  } else if (msgType === "document") {
    text = String(msg.document?.caption || "").trim();
    const dl = await downloadWhatsAppMedia(String(msg.document?.id || ""), accessToken);
    if (!dl) {
      await sendWhatsAppText(phoneNumberId, accessToken, from, "Não consegui descarregar o documento. Tenta enviar novamente.");
      return;
    }
    media = { ...dl, fileName: msg.document?.filename || "documento.pdf" };
  } else if (msgType === "location") {
    await sendWhatsAppText(
      phoneNumberId,
      accessToken,
      from,
      "📍 Para garantir selfie + GPS ao vivo, o ponto de entrada/saída é registado exclusivamente na app **Terreno**:\nhttps://concretecare-terreno.luis-229.workers.dev\n\nDepois de picares o ponto na app, envia-me aqui a **foto inicial** da zona de trabalho!",
    );
    return;
  } else {
    await sendWhatsAppText(
      phoneNumberId,
      accessToken,
      from,
      "Ainda só processo texto, notas de voz, fotos, documentos PDF e localização GPS.",
    );
    return;
  }

  // Forward to emma-brain
  const brainResp = await fetch(`${supaUrl}/functions/v1/emma-brain`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${svcKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      channel: "whatsapp",
      phoneE164: from,
      channelMessageId: messageId,
      text,
      media,
      wantVoiceReply,
    }),
  });

  if (brainResp.status === 403) {
    console.warn(`Unauthorized WhatsApp sender ignored: ${from}`);
    return;
  }

  let data: any = null;
  const rawRespText = await brainResp.text();
  try {
    data = rawRespText ? JSON.parse(rawRespText) : null;
  } catch {
    data = { ok: false, raw: rawRespText.slice(0, 300) };
  }
  if (!brainResp.ok || !data?.ok) {
    console.error("emma-brain returned error:", brainResp.status, data);
    await sendWhatsAppText(
      phoneNumberId,
      accessToken,
      from,
      "Desculpa, ocorreu um erro momentâneo ao consultar o ERP. Tenta novamente dentro de segundos.",
    );
    return;
  }

  if (data.duplicate) return;

  // Strictly voice-to-voice and text-to-text (fall back to text only if TTS fails)
  if (wantVoiceReply && data.voiceAudio?.base64) {
    await sendWhatsAppAudio(
      phoneNumberId,
      accessToken,
      from,
      data.voiceAudio.base64,
      data.voiceAudio.mimeType || "audio/mp3",
    );
  } else if (data.replyText) {
    await sendWhatsAppText(phoneNumberId, accessToken, from, data.replyText);
  }
}

async function processWebhookPayload(payload: any) {
  const defaultPhoneId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "";
  for (const entry of payload?.entry || []) {
    for (const change of entry?.changes || []) {
      const value = change?.value;
      const phoneNumberId = String(value?.metadata?.phone_number_id || "");
      // Strictly process ONLY Emma's dedicated number (+351 914 578 001), never Lindy's number
      if (defaultPhoneId && phoneNumberId && phoneNumberId !== defaultPhoneId) {
        continue;
      }
      const messages = value?.messages || [];
      for (const msg of messages) {
        try {
          await handleIncomingMessage(msg, phoneNumberId || defaultPhoneId);
        } catch (err) {
          console.error("handleIncomingMessage error:", err);
        }
      }
    }
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  // 1. Meta Webhook Verification Handshake
  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    const expected = (Deno.env.get("WHATSAPP_VERIFY_TOKEN") || "").trim();

    if (mode === "subscribe" && expected && token === expected && challenge) {
      return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    return new Response("Forbidden", { status: 403 });
  }

  // 2. Incoming WhatsApp Events
  if (req.method === "POST") {
    const rawBytes = new Uint8Array(await req.arrayBuffer());
    const sigHeader = req.headers.get("x-hub-signature-256");
    const valid = await verifyMetaSignature(rawBytes, sigHeader);
    if (!valid) {
      console.warn("Invalid X-Hub-Signature-256");
      return new Response("Invalid signature", { status: 401 });
    }

    let payload: any;
    try {
      payload = JSON.parse(new TextDecoder().decode(rawBytes));
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }

    const work = processWebhookPayload(payload);
    if (typeof EdgeRuntime !== "undefined" && typeof EdgeRuntime.waitUntil === "function") {
      EdgeRuntime.waitUntil(work);
    } else {
      await work;
    }

    return new Response("OK", { status: 200 });
  }

  return new Response("Method Not Allowed", { status: 405 });
});
