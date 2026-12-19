// ConcreteCare ERP — Sprint 1 Part 2: Technical Quote Builder & Commercial Proposal Builder
// Persists to public.quotes / quote_lines & public.proposals / proposal_lines (triggers lifecycle_triggers.sql)

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmtEur = (v) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" }).format(Number(v || 0));

export function initQuoteAndProposalBuilders(supabase, coreState) {
  const b = {
    workTypes: [],
    activities: [],
    recipes: [],
    clients: [],
    paymentTerms: [],
    qbLines: [],
    pbLines: [],
    loaded: false
  };

  async function ensureCatalogLoaded() {
    if (b.loaded) return;
    const [wtRes, actRes, recRes, clRes, ptRes] = await Promise.all([
      supabase.from("work_types").select("id,code,name").eq("is_active", true).order("sort_order"),
      supabase.from("activities").select("id,activity_code,work_type_id,name,unit,cost_direct_total,pvp_base").eq("is_active", true).order("activity_code"),
      supabase.from("activity_recipes").select("activity_id,qty_per_unit,resources(name,unit,unit_cost,category)").limit(2500),
      supabase.from("clients").select("id,name,nif,city").order("name"),
      supabase.from("payment_terms").select("id,code,short_label,long_clause_text").order("code")
    ]);
    b.workTypes = wtRes.data || [];
    b.activities = actRes.data || [];
    b.recipes = recRes.data || [];
    b.clients = clRes.data || [];
    b.paymentTerms = ptRes.data || [];
    b.loaded = true;
  }

  // =========================================================================
  // 1. TECHNICAL QUOTE BUILDER (ORÇAMENTOS)
  // =========================================================================
  function getFilteredActivities() {
    const wtId = $("qb-wt")?.value || "";
    return wtId ? b.activities.filter((a) => a.work_type_id === wtId) : b.activities;
  }

  function renderQbLines() {
    const acts = getFilteredActivities();
    const actOpts = `<option value="">— Selecionar Atividade —</option>` +
      acts.map((a) => `<option value="${a.id}">${esc(a.activity_code || "")} ${esc(a.name)}</option>`).join("");

    $("qb-lines-tbody").innerHTML = b.qbLines.map((ln, idx) => {
      const qty = Number(ln.quantity || 0);
      const ferc = Number(ln.ferc_factor || 1);
      const linePvp = qty * Number(ln.unit_pvp || 0) * ferc;
      return `<tr data-qb-idx="${idx}">
        <td style="min-width:220px;">
          <select class="qb-act-sel" style="width:100%;padding:4px 6px;font-size:12px;">
            ${actOpts}
          </select>
        </td>
        <td><input class="qb-inp" data-k="structural_element" value="${esc(ln.structural_element || "")}" placeholder="Laje, Muro..." style="width:110px;padding:4px 6px;font-size:12px;"></td>
        <td><input class="qb-inp" data-k="unit" value="${esc(ln.unit || "m2")}" style="width:52px;padding:4px 6px;font-size:12px;"></td>
        <td><input class="qb-inp" data-k="quantity" type="number" step="0.01" value="${qty}" style="width:74px;padding:4px 6px;font-size:12px;"></td>
        <td><input class="qb-inp" data-k="ferc_factor" type="number" step="0.05" value="${ferc}" style="width:64px;padding:4px 6px;font-size:12px;"></td>
        <td><input class="qb-inp" data-k="unit_cost" type="number" step="0.01" value="${Number(ln.unit_cost || 0)}" style="width:78px;padding:4px 6px;font-size:12px;"></td>
        <td><input class="qb-inp" data-k="unit_pvp" type="number" step="0.01" value="${Number(ln.unit_pvp || 0)}" style="width:78px;padding:4px 6px;font-size:12px;"></td>
        <td><strong>${fmtEur(linePvp)}</strong></td>
        <td><button type="button" class="icon-action icon-del" data-qb-del="${idx}" title="Remover"><span class="material-symbols-outlined">delete</span></button></td>
      </tr>`;
    }).join("") || `<tr><td colspan="9" class="muted" style="text-align:center;padding:14px;">Clique em "+ Adicionar Atividade" ou "Importar do Mapa (BOQ)".</td></tr>`;

    // Set selected activity value on each row
    document.querySelectorAll("#qb-lines-tbody tr[data-qb-idx]").forEach((tr) => {
      const idx = Number(tr.dataset.qbIdx);
      const sel = tr.querySelector(".qb-act-sel");
      if (sel && b.qbLines[idx]?.activity_id) sel.value = b.qbLines[idx].activity_id;
    });

    recalcQbTotals();
  }

  function recalcQbTotals() {
    let totCost = 0, totPvp = 0;
    const bomByRes = new Map();

    for (const ln of b.qbLines) {
      const qty = Number(ln.quantity || 0);
      const ferc = Number(ln.ferc_factor || 1);
      totCost += qty * Number(ln.unit_cost || 0) * ferc;
      totPvp += qty * Number(ln.unit_pvp || 0) * ferc;

      if (ln.activity_id && qty > 0) {
        for (const r of b.recipes.filter((x) => x.activity_id === ln.activity_id)) {
          const rName = r.resources?.name || "Recurso";
          const rKey = `${r.resources?.category || "material"}|${rName}|${r.resources?.unit || "un"}`;
          const cur = bomByRes.get(rKey) || { cat: r.resources?.category || "material", name: rName, unit: r.resources?.unit || "un", qty: 0, cost: 0 };
          const addQty = qty * Number(r.qty_per_unit || 0) * ferc;
          cur.qty += addQty;
          cur.cost += addQty * Number(r.resources?.unit_cost || 0);
          bomByRes.set(rKey, cur);
        }
      }
    }

    const margin = totPvp > 0 ? Math.round(((totPvp - totCost) / totPvp) * 100) : 0;
    $("qb-tot-cost").textContent = fmtEur(totCost);
    $("qb-tot-pvp").textContent = fmtEur(totPvp);
    $("qb-tot-margin").textContent = `${margin}%`;

    const bomRows = Array.from(bomByRes.values()).sort((a, c) => c.cost - a.cost);
    $("qb-bom-preview").innerHTML = bomRows.length
      ? `<table class="data-table"><thead><tr><th>Categoria</th><th>Recurso</th><th>Qtd Estimada</th><th>Custo Est.</th></tr></thead><tbody>` +
        bomRows.slice(0, 40).map((r) => `<tr><td>${esc(r.cat)}</td><th>${esc(r.name)}</th><td>${r.qty.toFixed(2)} ${esc(r.unit)}</td><td>${fmtEur(r.cost)}</td></tr>`).join("") +
        `</tbody></table>`
      : `<span class="muted">Adicione atividades com receita (BOM) para ver o cálculo de materiais/equipamentos/mão de obra.</span>`;
  }

  async function openQuoteBuilder({ processId, quoteId = null, processName = "", clientId = null, city = "" }) {
    await ensureCatalogLoaded();
    $("qb-wt").innerHTML = `<option value="">— Todos os Work Types —</option>` +
      b.workTypes.map((wt) => `<option value="${wt.id}">${esc(wt.code)} — ${esc(wt.name)}</option>`).join("");

    $("qb-id").value = quoteId || "";
    $("qb-process-id").value = processId || "";
    $("qb-sub").textContent = processName ? `Processo: ${processName}` : "";

    if (quoteId) {
      const [{ data: q }, { data: lines }] = await Promise.all([
        supabase.from("quotes").select("*").eq("id", quoteId).single(),
        supabase.from("quote_lines").select("*").eq("quote_id", quoteId).order("sort_order")
      ]);
      $("qb-title").textContent = `Editar Orçamento — ${q?.quote_code || ""}`;
      $("qb-name").value = q?.quote_name || "";
      $("qb-wt").value = q?.work_type_id || "";
      $("qb-opt").value = q?.option_code || "A";
      $("qb-rev").value = q?.revision_number || 1;
      $("qb-team").value = q?.team_size || 2;
      $("qb-teo").value = q?.teo_days || 0;
      $("qb-tee").value = q?.tee_days || 0;
      $("qb-pours").value = q?.concrete_pours_cnt || 0;
      b.qbLines = (lines || []).map((l) => ({ ...l }));
    } else {
      $("qb-title").textContent = "Novo Orçamento Técnico";
      $("qb-name").value = processName ? `Orçamento ${processName}` : "";
      $("qb-wt").value = "";
      $("qb-opt").value = "A";
      $("qb-rev").value = 1;
      $("qb-team").value = 2;
      $("qb-teo").value = 0;
      $("qb-tee").value = 0;
      $("qb-pours").value = 0;
      b.qbLines = [{ activity_id: "", activity_name: "", structural_element: "", unit: "m2", quantity: 0, ferc_factor: 1, unit_cost: 0, unit_pvp: 0 }];
    }

    b.activeContext = { processId, processName, clientId, city };
    renderQbLines();
    $("dlg-quote-builder").showModal();
  }

  $("qb-wt")?.addEventListener("change", renderQbLines);
  $("btn-qb-add-line")?.addEventListener("click", () => {
    b.qbLines.push({ activity_id: "", activity_name: "", structural_element: "", unit: "m2", quantity: 0, ferc_factor: 1, unit_cost: 0, unit_pvp: 0 });
    renderQbLines();
  });

  $("btn-qb-import-boq")?.addEventListener("click", async () => {
    const pid = $("qb-process-id").value;
    if (!pid) return;
    const { data: boqs } = await supabase.from("boq_items").select("*").eq("process_id", pid).order("created_at");
    if (!boqs?.length) { alert("Este processo ainda não tem artigos no Mapa de Quantidades (BOQ)."); return; }
    for (const item of boqs) {
      b.qbLines.push({
        activity_id: null,
        article_ref: item.article_ref || null,
        activity_name: item.description,
        structural_element: item.article_ref || "",
        unit: item.unit || "un",
        quantity: Number(item.quantity || 0),
        ferc_factor: 1,
        unit_cost: 0,
        unit_pvp: Number(item.unit_price || 0)
      });
    }
    renderQbLines();
  });

  $("qb-lines-tbody")?.addEventListener("change", (e) => {
    const tr = e.target.closest("tr[data-qb-idx]");
    if (!tr) return;
    const idx = Number(tr.dataset.qbIdx);
    if (e.target.classList.contains("qb-act-sel")) {
      const act = b.activities.find((a) => a.id === e.target.value);
      if (act) {
        b.qbLines[idx].activity_id = act.id;
        b.qbLines[idx].activity_name = act.name;
        b.qbLines[idx].unit = act.unit || "m2";
        b.qbLines[idx].unit_cost = Number(act.cost_direct_total || 0);
        b.qbLines[idx].unit_pvp = Number(act.pvp_base || 0);
        renderQbLines();
      }
    }
  });

  $("qb-lines-tbody")?.addEventListener("input", (e) => {
    if (!e.target.classList.contains("qb-inp")) return;
    const tr = e.target.closest("tr[data-qb-idx]");
    if (!tr) return;
    const idx = Number(tr.dataset.qbIdx);
    const k = e.target.dataset.k;
    b.qbLines[idx][k] = e.target.type === "number" ? Number(e.target.value || 0) : e.target.value;
    const qty = Number(b.qbLines[idx].quantity || 0);
    const ferc = Number(b.qbLines[idx].ferc_factor || 1);
    tr.cells[7].innerHTML = `<strong>${fmtEur(qty * Number(b.qbLines[idx].unit_pvp || 0) * ferc)}</strong>`;
    recalcQbTotals();
  });

  $("qb-lines-tbody")?.addEventListener("click", (e) => {
    const del = e.target.closest("[data-qb-del]");
    if (!del) return;
    b.qbLines.splice(Number(del.dataset.qbDel), 1);
    renderQbLines();
  });

  document.querySelectorAll("[data-qb-save]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const status = btn.dataset.qbSave;
      const editId = $("qb-id").value.trim();
      const pid = $("qb-process-id").value.trim() || null;
      const name = $("qb-name").value.trim();
      if (!name) { alert("Indique o nome do orçamento."); return; }

      const validLines = b.qbLines.filter((l) => (l.activity_name || "").trim() || l.activity_id);
      const totCost = validLines.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unit_cost || 0) * Number(l.ferc_factor || 1), 0);
      const totPvp = validLines.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unit_pvp || 0) * Number(l.ferc_factor || 1), 0);

      const opt = ($("qb-opt").value.trim() || "A").toUpperCase();
      const rev = Number($("qb-rev").value || 1);
      const payload = {
        process_id: pid,
        client_id: b.activeContext?.clientId || null,
        project_name: b.activeContext?.processName || name,
        city: b.activeContext?.city || null,
        work_type_id: $("qb-wt").value || null,
        option_code: opt,
        revision_number: rev,
        quote_name: name,
        status,
        team_size: Number($("qb-team").value || 2),
        teo_days: Number($("qb-teo").value || 0),
        tee_days: Number($("qb-tee").value || 0),
        concrete_pours_cnt: Number($("qb-pours").value || 0),
        total_cost: Number(totCost.toFixed(2)),
        total_pvp: Number(totPvp.toFixed(2)),
        author_id: coreState.employee?.id || null
      };

      let quoteId = editId;
      if (editId) {
        const { error } = await supabase.from("quotes").update(payload).eq("id", editId);
        if (error) { alert("Erro ao atualizar orçamento: " + error.message); return; }
        await supabase.from("quote_lines").delete().eq("quote_id", editId);
      } else {
        const yr = new Date().getFullYear().toString().slice(-2);
        const code = `O-${yr}${Date.now().toString().slice(-4)}.${opt}.${rev}`;
        const { data: qRow, error } = await supabase.from("quotes").insert({ quote_code: code, ...payload }).select("id").single();
        if (error) { alert("Erro ao criar orçamento: " + error.message); return; }
        quoteId = qRow.id;
      }

      if (validLines.length) {
        const lineRows = validLines.map((l, i) => ({
          quote_id: quoteId,
          sort_order: i + 1,
          article_ref: l.article_ref || null,
          activity_id: l.activity_id || null,
          activity_name: l.activity_name || "Atividade",
          structural_element: l.structural_element || null,
          unit: l.unit || "m2",
          quantity: Number(l.quantity || 0),
          ferc_factor: Number(l.ferc_factor || 1),
          unit_cost: Number(l.unit_cost || 0),
          unit_pvp: Number(l.unit_pvp || 0)
        }));
        const { error: lErr } = await supabase.from("quote_lines").insert(lineRows);
        if (lErr) { alert("Orçamento criado, mas erro nas linhas: " + lErr.message); }
      }

      $("dlg-quote-builder").close();
      await coreState.refreshAll?.();
      window.refreshActiveProcessModal?.();
    });
  });

  // =========================================================================
  // 2. COMMERCIAL PROPOSAL BUILDER (PROPOSTAS)
  // =========================================================================
  function calcPbTotals() {
    const subtotal = b.pbLines.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unit_pvp || 0), 0);
    const discPct = Number($("pb-disc")?.value || 0);
    const ship = Number($("pb-ship")?.value || 0);
    const afterDisc = subtotal * (1 - discPct / 100) + ship;
    const useVmo = Boolean($("pb-vmo")?.checked);
    const vmo = useVmo && afterDisc > 0 && afterDisc < 1800 ? Number((1800 - afterDisc).toFixed(2)) : 0;
    const total = Number((afterDisc + vmo).toFixed(2));
    if ($("pb-tot-final")) $("pb-tot-final").textContent = fmtEur(total);
    return { subtotal: Number(subtotal.toFixed(2)), discPct, ship, vmo, total };
  }

  function renderPbLines() {
    $("pb-lines-tbody").innerHTML = b.pbLines.map((ln, idx) => {
      const tot = Number(ln.quantity || 0) * Number(ln.unit_pvp || 0);
      return `<tr data-pb-idx="${idx}">
        <td><input class="pb-inp" data-k="activity_name" value="${esc(ln.activity_name || "")}" placeholder="Descrição do trabalho..." style="width:240px;padding:4px 6px;font-size:12px;"></td>
        <td><input class="pb-inp" data-k="structural_element" value="${esc(ln.structural_element || "")}" placeholder="Elemento..." style="width:110px;padding:4px 6px;font-size:12px;"></td>
        <td><input class="pb-inp" data-k="unit" value="${esc(ln.unit || "m2")}" style="width:52px;padding:4px 6px;font-size:12px;"></td>
        <td><input class="pb-inp" data-k="quantity" type="number" step="0.01" value="${Number(ln.quantity || 0)}" style="width:74px;padding:4px 6px;font-size:12px;"></td>
        <td><input class="pb-inp" data-k="unit_pvp" type="number" step="0.01" value="${Number(ln.unit_pvp || 0)}" style="width:82px;padding:4px 6px;font-size:12px;"></td>
        <td><strong>${fmtEur(tot)}</strong></td>
        <td><button type="button" class="icon-action icon-del" data-pb-del="${idx}" title="Remover"><span class="material-symbols-outlined">delete</span></button></td>
      </tr>`;
    }).join("") || `<tr><td colspan="7" class="muted" style="text-align:center;padding:14px;">Selecione um Orçamento Base ou clique em "+ Adicionar Linha".</td></tr>`;
    calcPbTotals();
  }

  async function openProposalBuilder({ processId, proposalId = null, processName = "", clientId = null, city = "" }) {
    await ensureCatalogLoaded();
    $("pb-client").innerHTML = `<option value="">— Selecionar Cliente —</option>` +
      b.clients.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
    $("pb-pay-sel").innerHTML = `<option value="">— Selecionar Condição —</option>` +
      b.paymentTerms.map((pt) => `<option value="${pt.code}">${esc(pt.short_label)}</option>`).join("");

    // Load process quotes for import dropdown
    const qQuery = processId
      ? supabase.from("quotes").select("id,quote_code,quote_name,total_pvp").eq("process_id", processId).order("created_at", { ascending: false })
      : supabase.from("quotes").select("id,quote_code,quote_name,total_pvp").order("created_at", { ascending: false }).limit(40);
    const { data: qList } = await qQuery;
    $("pb-quote").innerHTML = `<option value="">— Manual / Sem Orçamento —</option>` +
      (qList || []).map((q) => `<option value="${q.id}">${esc(q.quote_code)} — ${esc(q.quote_name || "")} (${fmtEur(q.total_pvp)})</option>`).join("");

    $("pb-id").value = proposalId || "";
    $("pb-process-id").value = processId || "";
    $("pb-sub").textContent = processName ? `Processo: ${processName}` : "";

    if (proposalId) {
      const [{ data: pr }, { data: lines }] = await Promise.all([
        supabase.from("proposals").select("*").eq("id", proposalId).single(),
        supabase.from("proposal_lines").select("*").eq("proposal_id", proposalId).order("sort_order")
      ]);
      $("pb-title").textContent = `Editar Proposta — ${pr?.proposal_code || ""}`;
      $("pb-code").value = pr?.proposal_code || "";
      $("pb-name").value = pr?.proposal_name || "";
      $("pb-client").value = pr?.client_id || clientId || "";
      $("pb-quote").value = pr?.quote_id || "";
      $("pb-disc").value = pr?.discount_pct || 0;
      $("pb-ship").value = pr?.shipment_cost || 0;
      $("pb-vmo").checked = Number(pr?.vmo_cod500_value || 0) > 0;
      $("pb-valid").value = pr?.valid_until ? String(pr.valid_until).slice(0, 10) : "";
      $("pb-pay-text").value = pr?.payment_terms_text || "";
      b.pbLines = (lines || []).map((l) => ({ ...l }));
    } else {
      const yr = new Date().getFullYear().toString().slice(-2);
      $("pb-title").textContent = "Nova Proposta Comercial";
      $("pb-code").value = `PC-${yr}${Date.now().toString().slice(-3)}`;
      $("pb-name").value = processName ? `Proposta ${processName}` : "";
      $("pb-client").value = clientId || "";
      $("pb-quote").value = "";
      $("pb-disc").value = 0;
      $("pb-ship").value = 0;
      $("pb-vmo").checked = true;
      const d30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
      $("pb-valid").value = d30;
      $("pb-pay-text").value = "";
      b.pbLines = [];
    }

    b.activePropContext = { processId, processName, clientId, city };
    renderPbLines();
    $("dlg-proposal-builder").showModal();
  }

  $("pb-quote")?.addEventListener("change", async (e) => {
    const qid = e.target.value;
    if (!qid) return;
    const { data: lines } = await supabase.from("quote_lines").select("*").eq("quote_id", qid).order("sort_order");
    if (lines?.length) {
      b.pbLines = lines.map((l) => ({
        quote_line_id: l.id,
        activity_id: l.activity_id,
        activity_name: l.activity_name,
        structural_element: l.structural_element || "",
        unit: l.unit || "m2",
        quantity: Number(l.quantity || 0),
        unit_pvp: Number((Number(l.unit_pvp || 0) * Number(l.ferc_factor || 1)).toFixed(2))
      }));
      renderPbLines();
    }
  });

  $("pb-pay-sel")?.addEventListener("change", (e) => {
    const pt = b.paymentTerms.find((x) => x.code === e.target.value);
    if (pt) $("pb-pay-text").value = pt.long_clause_text;
  });

  ["pb-disc", "pb-ship", "pb-vmo"].forEach((id) => $(id)?.addEventListener("input", calcPbTotals));
  $("pb-vmo")?.addEventListener("change", calcPbTotals);

  $("btn-pb-add-line")?.addEventListener("click", () => {
    b.pbLines.push({ activity_name: "", structural_element: "", unit: "m2", quantity: 1, unit_pvp: 0 });
    renderPbLines();
  });

  $("pb-lines-tbody")?.addEventListener("input", (e) => {
    if (!e.target.classList.contains("pb-inp")) return;
    const tr = e.target.closest("tr[data-pb-idx]");
    if (!tr) return;
    const idx = Number(tr.dataset.pbIdx);
    const k = e.target.dataset.k;
    b.pbLines[idx][k] = e.target.type === "number" ? Number(e.target.value || 0) : e.target.value;
    tr.cells[5].innerHTML = `<strong>${fmtEur(Number(b.pbLines[idx].quantity || 0) * Number(b.pbLines[idx].unit_pvp || 0))}</strong>`;
    calcPbTotals();
  });

  $("pb-lines-tbody")?.addEventListener("click", (e) => {
    const del = e.target.closest("[data-pb-del]");
    if (!del) return;
    b.pbLines.splice(Number(del.dataset.pbDel), 1);
    renderPbLines();
  });

  document.querySelectorAll("[data-pb-save]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const status = btn.dataset.pbSave;
      const editId = $("pb-id").value.trim();
      const code = $("pb-code").value.trim();
      const name = $("pb-name").value.trim();
      if (!code || !name) { alert("Indique o código PC e o nome da proposta."); return; }

      const { subtotal, discPct, ship, vmo, total } = calcPbTotals();
      const stageMap = {
        em_estudo_comercial: "Em Estudo Comercial",
        enviada: "Enviadas",
        adjudicada: "Adjudicadas"
      };
      const payload = {
        proposal_code: code,
        process_id: $("pb-process-id").value.trim() || null,
        quote_id: $("pb-quote").value || null,
        client_id: $("pb-client").value || null,
        project_name: b.activePropContext?.processName || name,
        city: b.activePropContext?.city || null,
        proposal_name: name,
        status,
        kanban_stage: stageMap[status] || "Em Estudo Comercial",
        subtotal_value: subtotal,
        discount_pct: discPct,
        vmo_cod500_value: vmo,
        shipment_cost: ship,
        total_value: total,
        payment_terms_text: $("pb-pay-text").value.trim() || null,
        valid_until: $("pb-valid").value || null,
        commercial_owner_id: coreState.employee?.id || null
      };

      let propId = editId;
      if (editId) {
        const { error } = await supabase.from("proposals").update(payload).eq("id", editId);
        if (error) { alert("Erro ao atualizar proposta: " + error.message); return; }
        await supabase.from("proposal_lines").delete().eq("proposal_id", editId);
      } else {
        const { data: pRow, error } = await supabase.from("proposals").insert(payload).select("id").single();
        if (error) { alert("Erro ao criar proposta: " + error.message); return; }
        propId = pRow.id;
      }

      const validLines = b.pbLines.filter((l) => (l.activity_name || "").trim());
      if (validLines.length) {
        const rows = validLines.map((l, i) => ({
          proposal_id: propId,
          quote_line_id: l.quote_line_id || null,
          sort_order: i + 1,
          activity_id: l.activity_id || null,
          activity_name: l.activity_name.trim(),
          structural_element: l.structural_element || null,
          unit: l.unit || "m2",
          quantity: Number(l.quantity || 0),
          unit_pvp: Number(l.unit_pvp || 0)
        }));
        await supabase.from("proposal_lines").insert(rows);
      }

      $("dlg-proposal-builder").close();
      await coreState.refreshAll?.();
      window.refreshActiveProcessModal?.();
    });
  });

  // Generate Real Google Drive PDF from TEMPLATE_DOC_* via drive-vault Edge Function
  $("btn-pb-drive-pdf")?.addEventListener("click", async () => {
    const propId = $("pb-id").value.trim();
    if (!propId) {
      alert("Guarde primeiro a Proposta (Rascunho ou Enviada) antes de gerar o PDF no Google Drive.");
      return;
    }
    const btn = $("btn-pb-drive-pdf");
    btn.disabled = true;
    btn.textContent = "A gerar PDF...";
    try {
      const { data, error } = await supabase.functions.invoke("drive-vault", {
        body: {
          action: "generate_proposal_pdf",
          proposalId: propId,
          templateName: $("pb-tpl-sel")?.value || ""
        }
      });
      if (error || !data?.ok) throw new Error(error?.message || data?.message || data?.error || "Falha ao gerar PDF.");
      if (data.driveUrl) window.open(data.driveUrl, "_blank", "noopener");
      alert(`✓ PDF gerado com ${data.templateUsed} e arquivado no Google Drive!`);
    } catch (err) {
      alert("Erro ao gerar PDF no Drive: " + (err.message || err));
    } finally {
      btn.disabled = false;
      btn.textContent = "📄 Gerar PDF (Drive)";
    }
  });

  // Branded Printable Proposal Preview
  $("btn-pb-preview")?.addEventListener("click", () => {
    const cli = b.clients.find((c) => c.id === $("pb-client").value);
    const { subtotal, discPct, ship, vmo, total } = calcPbTotals();
    const w = window.open("", "_blank", "width=900,height=750");
    if (!w) return;
    w.document.write(`<!doctype html><html lang="pt"><head><meta charset="utf-8"><title>${esc($("pb-code").value)} — Proposta ConcreteCare</title>
      <style>body{font-family:Inter,Arial,sans-serif;color:#111827;margin:36px;line-height:1.45;}header{display:flex;justify-content:space-between;border-bottom:4px solid #0056b3;padding-bottom:14px;margin-bottom:24px;}h1{margin:0;color:#0056b3;font-size:22px;}table{width:100%;border-collapse:collapse;margin:18px 0;font-size:13px;}th,td{border:1px solid #cbd5e1;padding:8px 10px;text-align:left;}th{background:#f1f5f9;} .num{text-align:right;} .tot{font-size:18px;font-weight:800;color:#15803d;text-align:right;margin-top:10px;} .box{background:#f8fafc;border:1px solid #e2e8f0;padding:12px;border-radius:6px;margin-top:18px;font-size:12px;}</style></head><body>
      <header><div><h1>CONCRETECARE</h1><div>Proposta Comercial • <strong>${esc($("pb-code").value)}</strong></div></div>
      <div style="text-align:right;font-size:12px;"><strong>Data:</strong> ${new Date().toLocaleDateString("pt-PT")}<br><strong>Validade:</strong> ${esc($("pb-valid").value || "30 dias")}</div></header>
      <p><strong>Cliente:</strong> ${esc(cli?.name || "—")} ${cli?.nif ? `(NIF ${esc(cli.nif)})` : ""}<br><strong>Projeto:</strong> ${esc(b.activePropContext?.processName || $("pb-name").value)}</p>
      <table><thead><tr><th>#</th><th>Descrição dos Trabalhos</th><th>Elemento</th><th>Un</th><th class="num">Qtd</th><th class="num">P. Unit.</th><th class="num">Total</th></tr></thead><tbody>
      ${b.pbLines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.activity_name)}</td><td>${esc(l.structural_element || "—")}</td><td>${esc(l.unit)}</td><td class="num">${Number(l.quantity || 0)}</td><td class="num">${fmtEur(l.unit_pvp)}</td><td class="num">${fmtEur(Number(l.quantity || 0) * Number(l.unit_pvp || 0))}</td></tr>`).join("")}
      </tbody></table>
      <div class="num">Subtotal: ${fmtEur(subtotal)}${discPct ? ` • Desconto (${discPct}%)` : ""}${ship ? ` • Transporte: ${fmtEur(ship)}` : ""}${vmo ? ` • Ajuste VMO (COD 500): ${fmtEur(vmo)}` : ""}</div>
      <div class="tot">TOTAL (acresce IVA à taxa legal): ${fmtEur(total)}</div>
      ${$("pb-pay-text").value ? `<div class="box"><strong>Condições de Pagamento:</strong><br>${esc($("pb-pay-text").value)}</div>` : ""}
      <script>setTimeout(()=>window.print(), 300);</script></body></html>`);
    w.document.close();
  });

  window.openQuoteBuilder = openQuoteBuilder;
  window.openProposalBuilder = openProposalBuilder;
}
