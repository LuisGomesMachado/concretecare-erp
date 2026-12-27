// =============================================================================
// ConcreteCare ERP — Emma Email RFQ Triage & Auto-Quote Edge Function
// =============================================================================
// Receives incoming emails (+ PDF/image attachments) from Gmail Apps Script
// on luis@concretecare.pt, scores them against ConcreteCare's Corporate Brain
// using Gemini 4 Hydrogen, and for High-Interest RFQs:
//   1. Auto-creates Client + Contact + Process (PRJ-*) + Draft Quote (O-*)
//   2. Logs decision in public.emma_email_rfq_log (deduped by gmail_thread_id)
//   3. Sends instant WhatsApp summary alert to Luis via +351 914 578 001
// =============================================================================

import { type ErpCallerContext, executeErpAction, sb } from "../_shared/erp-actions.ts";

const GEMINI_MODEL = "gemini-4-hydrogen";
const GEMINI_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1/interactions";
const GRAPH_VERSION = "v22.0";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-emma-rfq-secret",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

function verifySecret(req: Request): boolean {
  const hdrSecret = (req.headers.get("x-emma-rfq-secret") || "").trim();
  const bearer = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const expected = (Deno.env.get("EMMA_EMAIL_RFQ_SECRET") || "").trim();
  const svcKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();

  if (expected && (hdrSecret === expected || bearer === expected)) return true;
  if (svcKey && bearer === svcKey) return true;
  return false;
}

async function loadRfqKnowledge(): Promise<string> {
  const rows = await sb(
    "emma_knowledge_base?select=title,content_md,applies_to&is_active=eq.true&order=priority.asc&limit=30",
  );
  const relevant = (rows || []).filter((r: any) => {
    const scopes: string[] = Array.isArray(r.applies_to) ? r.applies_to : ["all"];
    return scopes.includes("all") || scopes.includes("email_rfq");
  });
  return relevant.map((r: any) => `### ${r.title}\n${r.content_md}`).join("\n\n---\n\n");
}

async function sendWhatsAppAlert(message: string): Promise<boolean> {
  try {
    const accessToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "";
    const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "";
    const notifyPhone = Deno.env.get("EMMA_RFQ_NOTIFY_PHONE") || "351911805231";
    if (!accessToken || !phoneNumberId) return false;

    const r = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: notifyPhone,
        type: "text",
        text: { preview_url: false, body: message.slice(0, 3900) },
      }),
    });
    return r.ok;
  } catch (err) {
    console.error("sendWhatsAppAlert error:", err);
    return false;
  }
}

function extractJsonObject(raw: string): any {
  const cleaned = raw.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("No JSON object found in model output");
  return JSON.parse(cleaned.slice(start, end + 1));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);
  if (!verifySecret(req)) return json({ ok: false, error: "UNAUTHORIZED" }, 401);

  try {
    const body = await req.json();
    const gmailThreadId = String(body.gmailThreadId || body.threadId || "").trim();
    const gmailMessageId = String(body.gmailMessageId || body.messageId || "").trim();
    const inboxEmail = String(body.inboxEmail || "luis@concretecare.pt").trim();
    const fromName = String(body.fromName || "").trim();
    const fromEmail = String(body.fromEmail || "").trim().toLowerCase();
    const subject = String(body.subject || "").trim();
    const bodyText = String(body.bodyText || body.body || "").trim().slice(0, 20000);
    const attachments: Array<{ fileName: string; mimeType: string; base64: string }> = Array.isArray(body.attachments)
      ? body.attachments.slice(0, 3)
      : [];

    if (!gmailThreadId) return json({ ok: false, error: "MISSING_THREAD_ID" }, 400);

    // 1. Idempotency check
    const existing = await sb(
      `emma_email_rfq_log?gmail_thread_id=eq.${encodeURIComponent(gmailThreadId)}&limit=1`,
    );
    if (existing?.[0]) {
      return json({
        ok: true,
        duplicate: true,
        isHighInterest: existing[0].is_high_interest,
        label: existing[0].is_high_interest ? "Emma/RFQ" : "Emma/Checked",
        processId: existing[0].process_id,
        quoteId: existing[0].quote_id,
      });
    }

    // 2. Load Corporate Knowledge Base + live ERP Activity Catalog
    const [kbText, catalog] = await Promise.all([
      loadRfqKnowledge(),
      executeErpAction(
        "getCatalog",
        {},
        { displayName: "Emma Email RFQ", appRole: "admin", financialCloak: false, channel: "email" },
      ),
    ]);

    const compactActivities = (catalog.activities || [])
      .slice(0, 120)
      .map((a: any) => `${a.activity_code} | ${a.name} | ${a.unit} | PVP €${a.pvp_base}`)
      .join("\n");

    const systemInstruction = [
      `You are Emma, ConcreteCare ERP's Email RFQ Triage & Extraction Engine.`,
      `Evaluate the incoming email (and any attached PDFs/BOQs/images) using ConcreteCare's official Knowledge Base and Activity Catalog below.`,
      `CRITICAL EXCLUSIONS: ConcreteCare NO LONGER performs Seal Polyurethane rooftops/terraces or Piscinas Elevadas (elevated pools). Always mark those as isHighInterest=false (interestScore <= 30).`,
      `Return ONLY a valid JSON object (no markdown fences, no commentary) with this exact schema:`,
      `{`,
      `  "isRfq": boolean,`,
      `  "isHighInterest": boolean,`,
      `  "interestScore": number (0-100; >= 70 means high-interest RFQ),`,
      `  "priority": "P0" | "P1" | "P2",`,
      `  "workType": "Tanking" | "Seal" | "Restore" | "Repair" | null,`,
      `  "reason": string (concise 1-2 sentence explanation in Portuguese),`,
      `  "client": { "name": string | null, "nif": string | null, "email": string | null, "phone": string | null, "city": string | null },`,
      `  "contact": { "fullName": string | null, "email": string | null, "phone": string | null, "job_role": string | null },`,
      `  "project": { "name": string | null, "city": string | null, "address": string | null, "notes": string | null },`,
      `  "lines": [{ "activityCode": string | null, "activityName": string, "structuralElement": string | null, "unit": string, "quantity": number }]`,
      `}`,
      `\n=== LIVE ERP ACTIVITY CATALOG ===\n${compactActivities}`,
      `\n=== CONCRETECARE KNOWLEDGE BASE ===\n${kbText}`,
    ].join("\n");

    const inputParts: any[] = [
      {
        type: "text",
        text: [
          `INCOMING EMAIL TO: ${inboxEmail}`,
          `FROM: ${fromName} <${fromEmail}>`,
          `SUBJECT: ${subject}`,
          `ATTACHMENTS: ${attachments.map((a) => `${a.fileName} (${a.mimeType})`).join(", ") || "None"}`,
          `BODY:\n${bodyText}`,
        ].join("\n"),
      },
    ];

    for (const att of attachments) {
      if (!att.base64 || !att.mimeType) continue;
      const cleanB64 = att.base64.includes("base64,") ? att.base64.split("base64,")[1] : att.base64;
      if (att.mimeType.startsWith("image/")) {
        inputParts.push({ type: "image", data: cleanB64, mime_type: att.mimeType });
      } else if (att.mimeType === "application/pdf") {
        inputParts.push({ type: "document", data: cleanB64, mime_type: "application/pdf" });
      }
    }

    const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
    const gemResp = await fetch(GEMINI_INTERACTIONS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        model: GEMINI_MODEL,
        system_instruction: systemInstruction,
        input: inputParts,
        store: false,
      }),
    });
    const gemText = await gemResp.text();
    if (!gemResp.ok) throw new Error(`Gemini ${gemResp.status}: ${gemText.slice(0, 300)}`);
    const gemData = JSON.parse(gemText);

    let modelOut = "";
    for (const step of gemData.steps || []) {
      if (step.type === "model_output" && Array.isArray(step.content)) {
        for (const item of step.content) {
          if (item.type === "text" && item.text) modelOut += item.text;
        }
      }
    }

    const parsed = extractJsonObject(modelOut);
    const interestScore = Math.max(0, Math.min(100, Number(parsed.interestScore || 0)));
    const isRfq = Boolean(parsed.isRfq);
    const isHighInterest = Boolean(parsed.isHighInterest && interestScore >= 70);

    let createdProcess: any = null;
    let createdQuote: any = null;
    let whatsappNotified = false;

    // 3. Auto-create Client + Contact + Process + Draft Quote for High-Interest RFQs
    if (isHighInterest) {
      const ctx: ErpCallerContext = {
        displayName: "Emma Email RFQ",
        appRole: "admin",
        financialCloak: false,
        channel: "email",
      };
      const projName = String(parsed.project?.name || subject || "Novo Pedido de Orçamento").trim();
      const rfqRes = await executeErpAction(
        "createRFQWithDraftQuote",
        {
          client: parsed.client?.name
            ? parsed.client
            : { name: fromName || fromEmail.split("@")[1] || "Cliente Email", email: fromEmail },
          contact: {
            fullName: parsed.contact?.fullName || fromName || fromEmail,
            email: parsed.contact?.email || fromEmail,
            phone: parsed.contact?.phone || null,
            job_role: parsed.contact?.job_role || null,
          },
          project: {
            name: projName,
            city: parsed.project?.city || parsed.client?.city || null,
            address: parsed.project?.address || null,
            priority: parsed.priority || "P1",
            notes: [parsed.reason, parsed.project?.notes].filter(Boolean).join("\n"),
          },
          workType: parsed.workType || undefined,
          lines: Array.isArray(parsed.lines) ? parsed.lines : [],
          emailThreadId: gmailThreadId,
          source: "Emma Email RFQ",
        },
        ctx,
      );

      if (rfqRes?.ok) {
        createdProcess = rfqRes.process;
        createdQuote = rfqRes.quote;

        // 4. Send instant WhatsApp alert to Luis
        const pvpFormatted = Number(createdQuote?.total_pvp || 0).toLocaleString("pt-PT", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        const alertMsg = [
          `📩 *Novo RFQ de Alto Interesse* (Score ${interestScore}/100 · ${parsed.priority || "P1"})`,
          ``,
          `🏢 *Cliente:* ${rfqRes.client?.name || fromName || fromEmail}`,
          `🏗️ *Projeto:* ${createdProcess?.name || projName}${createdProcess?.city ? ` (${createdProcess.city})` : ""}`,
          `🔧 *Linha:* ${parsed.workType || "A definir"}`,
          `📋 *Processo:* ${createdProcess?.process_code || "—"}`,
          `📐 *Orçamento Rascunho:* ${createdQuote?.quote_code || "—"} (${rfqRes.linesCount || 0} linhas · ${pvpFormatted} €)`,
          ``,
          `💡 *Motivo:* ${parsed.reason || "RFQ qualificado via email."}`,
        ].join("\n");

        whatsappNotified = await sendWhatsAppAlert(alertMsg);
      }
    }

    // 5. Record in emma_email_rfq_log
    await sb("emma_email_rfq_log", {
      method: "POST",
      body: [
        {
          gmail_thread_id: gmailThreadId,
          gmail_message_id: gmailMessageId || null,
          inbox_email: inboxEmail,
          from_name: fromName || null,
          from_email: fromEmail || null,
          subject: subject || null,
          is_rfq: isRfq,
          is_high_interest: isHighInterest,
          interest_score: interestScore,
          work_type: parsed.workType || null,
          priority: parsed.priority || null,
          decision_reason: parsed.reason || null,
          extracted_json: parsed,
          process_id: createdProcess?.id || null,
          quote_id: createdQuote?.id || null,
          whatsapp_notified: whatsappNotified,
        },
      ],
    });

    return json({
      ok: true,
      isRfq,
      isHighInterest,
      interestScore,
      priority: parsed.priority || null,
      workType: parsed.workType || null,
      reason: parsed.reason || null,
      label: isHighInterest ? "Emma/RFQ" : "Emma/Checked",
      processCode: createdProcess?.process_code || null,
      quoteCode: createdQuote?.quote_code || null,
      whatsappNotified,
    });
  } catch (err: any) {
    console.error("emma-email-rfq error:", err);
    return json({ ok: false, error: err?.message || String(err) }, 500);
  }
});
