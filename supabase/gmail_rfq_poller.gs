// =============================================================================
// ConcreteCare ERP — Emma Gmail RFQ Poller (for luis@concretecare.pt)
// =============================================================================
// Setup (2 minutes):
//   1. Go to https://script.google.com (signed in as luis@concretecare.pt)
//   2. Click "New project", name it "Emma Email RFQ Poller"
//   3. Paste this entire file into Code.gs and click Save
//   4. Run "installEmmaTrigger" once (grant Gmail + External Request access)
//   Done! Every 5 minutes, Emma scans new inbox emails + PDF attachments,
//   labels them "Emma/RFQ" or "Emma/Checked", creates Draft Quotes in the ERP,
//   and alerts you on WhatsApp for High-Interest RFQs.
// =============================================================================

const EMMA_CONFIG = {
  ENDPOINT: "https://qbxofwtbvicqjpqoenic.supabase.co/functions/v1/emma-email-rfq",
  RFQ_SECRET: "PASTE_EMMA_EMAIL_RFQ_SECRET_HERE",
  INBOX_EMAIL: "luis@concretecare.pt",
  LABEL_CHECKED: "Emma/Checked",
  LABEL_RFQ: "Emma/RFQ",
  MAX_THREADS_PER_RUN: 10,
  MAX_ATTACHMENT_BYTES: 8 * 1024 * 1024, // 8 MB per PDF/image
  LOOKBACK_QUERY: "in:inbox newer_than:2d -label:Emma/Checked -label:Emma/RFQ -from:me",
};

function getOrCreateLabel_(name) {
  let label = GmailApp.getUserLabelByName(name);
  if (!label) label = GmailApp.createLabel(name);
  return label;
}

function parseFrom_(rawFrom) {
  const m = String(rawFrom || "").match(/^(.*?)\s*<([^>]+)>$/);
  if (m) return { name: m[1].replace(/^["']|["']$/g, "").trim(), email: m[2].trim().toLowerCase() };
  return { name: "", email: String(rawFrom || "").trim().toLowerCase() };
}

function pollEmailsForEmma() {
  const checkedLabel = getOrCreateLabel_(EMMA_CONFIG.LABEL_CHECKED);
  const rfqLabel = getOrCreateLabel_(EMMA_CONFIG.LABEL_RFQ);
  const threads = GmailApp.search(EMMA_CONFIG.LOOKBACK_QUERY, 0, EMMA_CONFIG.MAX_THREADS_PER_RUN);

  for (const thread of threads) {
    try {
      const msgs = thread.getMessages();
      const msg = msgs[msgs.length - 1];
      const sender = parseFrom_(msg.getFrom());

      // Collect PDF & image attachments (up to 3, max 8 MB each)
      const attachments = [];
      for (const att of msg.getAttachments({ includeInlineImages: false })) {
        if (attachments.length >= 3) break;
        const mime = String(att.getContentType() || "").toLowerCase();
        if (mime !== "application/pdf" && !mime.startsWith("image/")) continue;
        const bytes = att.getBytes();
        if (bytes.length > EMMA_CONFIG.MAX_ATTACHMENT_BYTES) continue;
        attachments.push({
          fileName: att.getName(),
          mimeType: mime,
          base64: Utilities.base64Encode(bytes),
        });
      }

      const payload = {
        gmailThreadId: thread.getId(),
        gmailMessageId: msg.getId(),
        inboxEmail: EMMA_CONFIG.INBOX_EMAIL,
        fromName: sender.name,
        fromEmail: sender.email,
        subject: msg.getSubject() || "",
        bodyText: (msg.getPlainBody() || "").slice(0, 18000),
        attachments: attachments,
      };

      const resp = UrlFetchApp.fetch(EMMA_CONFIG.ENDPOINT, {
        method: "post",
        contentType: "application/json",
        headers: { "x-emma-rfq-secret": EMMA_CONFIG.RFQ_SECRET },
        payload: JSON.stringify(payload),
        muteHttpExceptions: true,
      });

      const code = resp.getResponseCode();
      const data = JSON.parse(resp.getContentText() || "{}");
      if (code === 200 && data.ok) {
        if (data.isHighInterest) {
          thread.addLabel(rfqLabel);
        } else {
          thread.addLabel(checkedLabel);
        }
        Logger.log(`Thread ${thread.getId()} -> score=${data.interestScore} highInterest=${data.isHighInterest} quote=${data.quoteCode || "-"}`);
      } else {
        Logger.log(`Emma RFQ error HTTP ${code}: ${resp.getContentText().slice(0, 300)}`);
      }
    } catch (err) {
      Logger.log(`Error processing thread ${thread.getId()}: ${err}`);
    }
  }
}

function installEmmaTrigger() {
  // Remove any previous trigger for pollEmailsForEmma to avoid duplicates
  for (const t of ScriptApp.getProjectTriggers()) {
    if (t.getHandlerFunction() === "pollEmailsForEmma") ScriptApp.deleteTrigger(t);
  }
  ScriptApp.newTrigger("pollEmailsForEmma").timeBased().everyMinutes(5).create();
  // Run once immediately to create labels & verify connection
  pollEmailsForEmma();
  Logger.log("Emma Email RFQ Poller installed (every 5 minutes).");
}
