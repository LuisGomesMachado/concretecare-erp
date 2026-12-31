# ConcreteCare ERP — Agent Instructions (`AGENTS.md`)

> Read this file first before exploring or editing code. It defines the active architecture, legacy boundaries, security invariants, and deployment targets for **ConcreteCare ERP** (Portuguese construction / concrete waterproofing & structural repair ERP).

---

## 1. Repository Layout & Source of Truth

| Path | Status | Purpose |
| :--- | :--- | :--- |
| `erp-web/` | **ACTIVE** | Main Web ERP & Client Portal frontend (Vanilla ES Modules, no build step). Deployed to Cloudflare Workers Assets (`erp-web/wrangler.jsonc` → `concretecare-erp`). |
| `field-pwa/` | **ACTIVE** | **Terreno PWA** — offline-first field app for site teams (attendance clock-in with geofencing/late justification, daily work logs, checklists, offline IndexedDB + Supabase sync). Deployed via root `wrangler.jsonc` → `concretecare-terreno`. |
| `supabase/` | **ACTIVE** | PostgreSQL schemas (`*.sql`), RLS & storage policies, and Deno **Edge Functions** (`supabase/functions/`). Project ref: `qbxofwtbvicqjpqoenic`. |
| `supabase/gmail_rfq_poller.gs` | **ACTIVE (Standalone GAS)** | Small standalone Google Apps Script trigger that polls `luis@concretecare.pt` Gmail every 5 minutes and POSTs new RFQs to `emma-email-rfq`. |
| `legacy-gas/` | **READ-ONLY ARCHIVE** | Retired Google Apps Script ERP (`0_Config.js`–`9_Api_FieldSync.js`, `JS_*.html`, `Z_*.js`, etc.). **DO NOT EDIT OR DEPLOY.** Consult it **only** as a reference when porting/fixing business logic or verifying how a legacy workflow worked. |

> **Hard rule:** Never modify files inside `legacy-gas/` unless explicitly instructed to do so. Always implement fixes and features in `erp-web/`, `field-pwa/`, and `supabase/`.

---

## 2. Active Stack & Modules

### A. Web ERP (`erp-web/`)
* **Tech:** Static HTML + CSS + Vanilla ES Modules (`import { createClient } from "https://esm.sh/@supabase/supabase-js@2"`). No bundler/transpiler required.
* **Entry points:**
  * `erp-web/index.html` + `erp-web/app.js` — Main authenticated ERP shell & custom modal/notice system (replaces native `alert`/`confirm`/`prompt`; do **not** introduce native browser `alert()`/`confirm()`/`prompt()`).
  * `erp-web/portal.html` — Public Client Portal (`/?portal=PRJ-...` redirects here).
  * `erp-web/config.js` — Public Supabase URL & anon key (RLS-enforced).
* **Feature modules:**
  * `modules-crm.js` — Clients, Contacts, Processes/Pipeline, Warehouse/Inventory
  * `modules-builders.js` — Quote & Proposal builders (BOQ, lines, PDFs)
  * `modules-ops.js` — Obras (Jobsites), Daily Site Reports (Diário de Obra), Measurements/Autos, Tanking Visits
  * `modules-finance.js` — Invoices, Expenses, Purchase Orders, Indirect Costs, HR/Admin
  * `modules-tools.js` — Interactive ERP tools
  * `modules-wave2d.js`, `modules-sprint3.js` — Incremental wave/sprint modules
  * `modules-emma.js` — In-ERP Emma AI Copilot drawer

### B. Field / Terreno PWA (`field-pwa/`)
* Offline-first PWA (`sw.js`, `db.js`, `sync.js`, `supabase-sync.js`, `app.js`, `worker.js`).
* Key workflows: Attendance clock-in/out (`attendance_punches`, late clock-in >08:10 mandatory justification, 300m geofence warning), `field_work_logs`, checklists, photo uploads.
* Bump cache version in `field-pwa/sw.js` whenever updating cached PWA assets.

### C. Supabase Backend (`supabase/`)
* **Core schema files:**
  * `supabase/schema.sql` — Main ERP tables (`clients`, `contacts`, `processes`, `quotes`, `quote_lines`, `proposals`, `proposal_lines`, `obras`, `obra_zones`, `obra_allocations`, `daily_site_reports`, `field_work_logs`, `attendance_punches`, `concrete_pours`, `measurements`, `measurement_autos`, `extra_works`, `expenses`, `invoices`, `purchase_orders`, `resources`, `stock_movements`, `transport_guides`, `employees`, `job_titles`, `role_module_permissions`, `documents`, `notifications`, etc.).
  * `supabase/rls_and_storage.sql` & `supabase/lifecycle_triggers.sql` — RLS policies, storage buckets, and DB triggers.
  * `supabase/tanking_visits_schema.sql` — Tanking site visits (`tanking_visits`).
  * `supabase/emma_schema.sql`, `supabase/emma_kb_schema.sql`, `supabase/emma_foreman_schema.sql` — Emma conversations, messages, audit log, authorized phones, pending confirmations, knowledge base, email RFQ log, and Foreman daily check-ins.
* **Edge Functions (`supabase/functions/`):**
  * `emma-brain/` — Native AI Agent (Gemini v1 Interactions API + TTS Ogg/Opus voice notes). Serves both WhatsApp (via `service_role`) and the In-ERP Copilot drawer (via user JWT).
  * `whatsapp-webhook/` — Meta WhatsApp Cloud API inbound/outbound handler (text, voice notes, photos, GPS locations, 24h window & `aviso_equipa_emma` template routing).
  * `emma-foreman-cron/` — Scheduled Foreman Mode (daily briefing, Terreno PWA punch cross-checks, 07:50/16:50/18:00 crons, visual QA & EXIF/GPS verification, before/after photo archiving).
  * `emma-email-rfq/` — Processes inbound Gmail RFQs into Draft Quotes and alerts admin on WhatsApp.
  * `client-portal/` — Client Portal backend actions.
  * `drive-vault/` — Google Drive Vault file archiving.
  * `tanking-calendar-sync/` — Google Calendar sync for tanking visits.
  * `lindy-webhook/` — Legacy/external webhook bridge.
  * `_shared/erp-actions.ts` — Single source of truth for Emma's read/write ERP tools, role filtering, `financial_cloak`, and two-step confirmations.
  * `_shared/google-workspace.ts` — Google Workspace actions for `@concretecare.pt` accounts.
  * `_shared/ogg-opus.ts` — Native RFC 7845 Ogg/Opus WASM encoder for WhatsApp voice notes.

---

## 3. Security & Business Invariants

1. **Role-based access & `financial_cloak`:**
   * Roles: `admin` > `office` > `coordenador` > `operacional` > `cliente`.
   * Users with `financial_cloak = true` (e.g., field/operational roles) **must never** see margins, costs, invoice totals, or financial KPIs — enforce this in UI, RLS, and Emma tool filtering (`_shared/erp-actions.ts`).
2. **Two-step confirmation in Emma:**
   * High-impact or financial write actions in `CONFIRM_REQUIRED_ACTIONS` must always require explicit user confirmation via `emma_pending_confirmations`.
3. **Never commit secrets:**
   * `.env`, `.env.local`, `supabase/.env`, and `google-service-account.json` are gitignored — never commit keys or tokens.
4. **Language & UX:**
   * UI copy, labels, notifications, and Emma responses default to **European Portuguese (`pt-PT`)**, matching ConcreteCare's domain terminology (*Obra*, *Processo*, *Orçamento*, *Proposta*, *Diário de Obra*, *Auto de Medição*, *Assiduidade*, *Guia de Transporte*).

---

## 4. Deployment & Verification Commands

> **Auto-Deploy (GitHub Actions):** Pushing or merging to `main` automatically deploys whichever targets changed (`erp-web/`, `field-pwa/`, or `supabase/functions/`) via `.github/workflows/deploy.yml`. SQL schema files (`supabase/*.sql`) are **not** auto-applied. For risky or untested changes (especially from Remote Agents), push to a feature branch and open a Pull Request rather than pushing straight to `main`.

* **Web ERP (`erp-web/`):**
  ```bash
  cd erp-web && npx wrangler deploy
  ```
* **Field / Terreno PWA (`field-pwa/`):**
  ```bash
  npx wrangler deploy
  ```
* **Supabase Edge Functions:**
  ```bash
  npx supabase functions deploy <function-name> --project-ref qbxofwtbvicqjpqoenic
  ```
  *(Use `--no-verify-jwt` only for public webhooks like `whatsapp-webhook`, `client-portal`, `emma-email-rfq`, `emma-foreman-cron` as configured.)*

---

## 5. Working with `legacy-gas/`

When fixing a bug or checking parity with the old system:
1. Search `legacy-gas/` to inspect the original GAS business logic (e.g., `legacy-gas/2_Mod_Financeiro.js`, `legacy-gas/3_Mod_Obras.js`, `legacy-gas/6_Mod_Comercial.js`, `legacy-gas/JS_Main.html`).
2. Implement the fix cleanly in the modern stack (`erp-web/`, `field-pwa/`, or `supabase/`).
3. Leave `legacy-gas/` untouched.
