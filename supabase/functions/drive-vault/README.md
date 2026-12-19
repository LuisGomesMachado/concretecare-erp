# `drive-vault` — ConcreteCare Hybrid Google Drive Edge Function

Keeps all business PDFs, Proposals, Autos, Termos de Entrega, Invoices, Accountant Expense Receipts, and HR Employee folders in your exact Google Drive folder hierarchy while indexing them in `public.documents` (`storage_provider = 'google_drive'`) and **eliminating `ANYONE_WITH_LINK` public sharing**.

## 1. Share Your Root Drive Folders (Editor Access)
Share these 7 Google Drive root folders with **`supabase-etl@concretecare-erp.iam.gserviceaccount.com`** as **Editor** (so the Edge Function can create subfolders & upload PDFs):

1. **Clients Root:** https://drive.google.com/drive/folders/10oRNGSAxFDuKbLZT49opFCOj086TAPgT
2. **Processos Root (`01.04 - Processos`):** https://drive.google.com/drive/folders/1DXrLQsa3S_HowyIoGZddcjGTMqEDzScU
3. **Propostas Root (`01.02 - Propostas Comerciais`):** https://drive.google.com/drive/folders/1rGmpZH53wxuL8ot81qdhnsBFuN22uJa5
4. **Guias de Transporte:** https://drive.google.com/drive/folders/1NNf_HJ_AoV41sa2kZGfMwmDIkRiZmTEq
5. **Despesas (Interno):** https://drive.google.com/drive/folders/1wpi_0PZ2gt_QhaSfrQE8RSCqOX8_887c
6. **Contabilidade (Accountant Root):** https://drive.google.com/drive/folders/1OFHN-pU-JSghvzQhXdxdxs3RgOk5MOxW
7. **Recursos Humanos (Employee Folders):** https://drive.google.com/drive/folders/1xffmpyG6sfl5lxJYDdaYGxWH4zumUsYp

## 2. Set Secret & Deploy (Supabase CLI)
```bash
npx supabase login
npx supabase link --project-ref qbxofwtbvicqjpqoenic
npx supabase secrets set GOOGLE_SERVICE_ACCOUNT_JSON="$(cat google-service-account.json)"
npx supabase functions deploy drive-vault
```

## 3. Usage Examples
- **Upload a Proposal PDF:**
  `POST /functions/v1/drive-vault` with `{ action: "upload", root: "proposals", subPath: ["2026"], fileName: "PC-26600.pdf", mimeType: "application/pdf", fileBase64: "...", entityType: "proposal", entityId: "<uuid>", docCategory: "proposal_pdf" }`
- **Ensure Process Folder Tree:**
  `POST /functions/v1/drive-vault` with `{ action: "ensure_folder", root: "processes", subPath: ["PRJ-26600 - Projeto", "01_Propostas_Comerciais"] }`
- **Authenticated Private Download (RLS-enforced):**
  `POST /functions/v1/drive-vault` with `{ action: "download", documentId: "<uuid>" }`
