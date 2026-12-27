// ConcreteCare ERP — Sprint 1 Interactive Engineering Tools
// 1) pdf.js Digital Measuring Tool (Scale Calibration, Linear ml, Polygon Area m² -> public.measurements)
// 2) Interactive Croquis Drawing Canvas (Freehand, Line, Rect, Circle, Text, Erase, Undo, BG Photo -> Google Drive)
// 3) Google Maps Places Autocomplete for Process Address (captures lat, lng, maps_url)

const $ = (id) => document.getElementById(id);

export function initInteractiveTools(supabase, coreState) {
  // =========================================================================
  // 1. PDF.JS DIGITAL MEASURING TOOL
  // =========================================================================
  const pdfState = {
    doc: null,
    pageNum: 1,
    zoom: 1.25,
    pxPerMeter: null,
    mode: "line", // 'calibrate' | 'line' | 'area'
    points: [],
    shapes: [], // { mode, points, meters, areaM2, perimMl, label }
    lastMeasure: null
  };

  function getPdfCanvases() {
    return {
      pdfCnv: $("pdf-measure-canvas"),
      drawCnv: $("pdf-draw-canvas")
    };
  }

  async function renderPdfPage() {
    if (!pdfState.doc) return;
    const { pdfCnv, drawCnv } = getPdfCanvases();
    if (!pdfCnv || !drawCnv) return;
    const page = await pdfState.doc.getPage(pdfState.pageNum);
    const vp = page.getViewport({ scale: pdfState.zoom });
    pdfCnv.width = drawCnv.width = Math.round(vp.width);
    pdfCnv.height = drawCnv.height = Math.round(vp.height);
    await page.render({ canvasContext: pdfCnv.getContext("2d"), viewport: vp }).promise;
    if ($("pdf-page-lbl")) $("pdf-page-lbl").textContent = `Pág. ${pdfState.pageNum} / ${pdfState.doc.numPages}`;
    redrawPdfOverlay();
  }

  function distPx(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  function polyAreaPx2(pts) {
    let area = 0;
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      area += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
    }
    return Math.abs(area) / 2;
  }

  function redrawPdfOverlay() {
    const { drawCnv } = getPdfCanvases();
    if (!drawCnv) return;
    const ctx = drawCnv.getContext("2d");
    ctx.clearRect(0, 0, drawCnv.width, drawCnv.height);

    const drawPoly = (pts, color, fill, closed) => {
      if (!pts.length) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      if (closed && pts.length > 2) {
        ctx.closePath();
        if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      }
      ctx.stroke();
      for (const p of pts) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    for (const s of pdfState.shapes) {
      drawPoly(s.points, s.mode === "area" ? "#16a34a" : "#0056b3", "rgba(22,163,74,0.18)", s.mode === "area");
      if (s.label && s.points.length) {
        ctx.save();
        ctx.font = "bold 12px Inter, sans-serif";
        const p = s.points[0];
        ctx.fillStyle = "#0f172a";
        ctx.fillRect(p.x + 6, p.y - 18, ctx.measureText(s.label).width + 10, 18);
        ctx.fillStyle = "#fff";
        ctx.fillText(s.label, p.x + 11, p.y - 5);
        ctx.restore();
      }
    }

    if (pdfState.points.length) {
      const col = pdfState.mode === "calibrate" ? "#dc2626" : pdfState.mode === "area" ? "#16a34a" : "#0056b3";
      drawPoly(pdfState.points, col, "rgba(22,163,74,0.12)", false);
    }
  }

  function updatePdfStatus(msg) {
    if ($("pdf-measure-status")) $("pdf-measure-status").textContent = msg;
  }

  $("pdf-local-file")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file || !window.pdfjsLib) return;
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const buf = await file.arrayBuffer();
    pdfState.doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    pdfState.pageNum = 1;
    pdfState.points = [];
    pdfState.shapes = [];
    pdfState.pxPerMeter = null;
    $("pdf-viewer-wrap").hidden = false;
    updatePdfStatus("PDF carregado. Clique em '📏 Calibrar Escala' e marque 2 pontos de uma cota conhecida.");
    await renderPdfPage();
  });

  $("pdf-prev")?.addEventListener("click", () => { if (pdfState.doc && pdfState.pageNum > 1) { pdfState.pageNum--; renderPdfPage(); } });
  $("pdf-next")?.addEventListener("click", () => { if (pdfState.doc && pdfState.pageNum < pdfState.doc.numPages) { pdfState.pageNum++; renderPdfPage(); } });
  $("pdf-zoom-in")?.addEventListener("click", () => { pdfState.zoom = Math.min(3, pdfState.zoom + 0.25); renderPdfPage(); });
  $("pdf-zoom-out")?.addEventListener("click", () => { pdfState.zoom = Math.max(0.5, pdfState.zoom - 0.25); renderPdfPage(); });

  document.querySelectorAll("[data-pdf-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      pdfState.mode = btn.dataset.pdfMode;
      pdfState.points = [];
      document.querySelectorAll("[data-pdf-mode]").forEach((b) => {
        b.className = b.dataset.pdfMode === pdfState.mode ? "btn-dark" : "btn-secondary";
      });
      if (pdfState.mode === "calibrate") updatePdfStatus("Clique em 2 pontos de uma distância conhecida na planta.");
      else if (pdfState.mode === "line") updatePdfStatus("Clique em 2 ou mais pontos para medir comprimento (ml). Duplo-clique para terminar.");
      else updatePdfStatus("Clique nos vértices do polígono para medir área (m²). Duplo-clique para fechar.");
      redrawPdfOverlay();
    });
  });

  function finishCurrentPdfShape() {
    if (!pdfState.pxPerMeter) { alert("Calibre primeiro a escala (📏 Calibrar Escala)."); pdfState.points = []; redrawPdfOverlay(); return; }
    if (pdfState.mode === "line" && pdfState.points.length >= 2) {
      let px = 0;
      for (let i = 1; i < pdfState.points.length; i++) px += distPx(pdfState.points[i - 1], pdfState.points[i]);
      const ml = Number((px / pdfState.pxPerMeter).toFixed(2));
      const shape = { mode: "line", points: [...pdfState.points], perimMl: ml, areaM2: 0, label: `${ml} ml` };
      pdfState.shapes.push(shape);
      pdfState.lastMeasure = shape;
      pdfState.points = [];
      updatePdfStatus(`Medição Linear: ${ml} ml — clique em "Guardar em Medições" para gravar no processo.`);
      redrawPdfOverlay();
    } else if (pdfState.mode === "area" && pdfState.points.length >= 3) {
      const areaPx = polyAreaPx2(pdfState.points);
      let perimPx = 0;
      for (let i = 0; i < pdfState.points.length; i++) {
        perimPx += distPx(pdfState.points[i], pdfState.points[(i + 1) % pdfState.points.length]);
      }
      const areaM2 = Number((areaPx / (pdfState.pxPerMeter * pdfState.pxPerMeter)).toFixed(2));
      const perimMl = Number((perimPx / pdfState.pxPerMeter).toFixed(2));
      const shape = { mode: "area", points: [...pdfState.points], areaM2, perimMl, label: `${areaM2} m² (${perimMl} ml)` };
      pdfState.shapes.push(shape);
      pdfState.lastMeasure = shape;
      pdfState.points = [];
      updatePdfStatus(`Medição Área: ${areaM2} m² (Perímetro: ${perimMl} ml) — clique em "Guardar em Medições".`);
      redrawPdfOverlay();
    }
  }

  $("pdf-draw-canvas")?.addEventListener("click", async (e) => {
    const cnv = e.currentTarget;
    const rect = cnv.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (cnv.width / rect.width);
    const y = (e.clientY - rect.top) * (cnv.height / rect.height);
    pdfState.points.push({ x, y });

    if (pdfState.mode === "calibrate" && pdfState.points.length === 2) {
      const px = distPx(pdfState.points[0], pdfState.points[1]);
      const ans = await window.erpPrompt("Qual é a distância real entre estes 2 pontos (em metros)?", "5.0", "Calibrar Escala");
      const realMeters = parseFloat(ans || "");
      if (isFinite(realMeters) && realMeters > 0) {
        pdfState.pxPerMeter = px / realMeters;
        updatePdfStatus(`✓ Escala calibrada: ${pdfState.pxPerMeter.toFixed(1)} px/m. Já pode medir Comprimento (ml) ou Área (m²)!`);
      }
      pdfState.points = [];
    }
    redrawPdfOverlay();
  });

  $("pdf-draw-canvas")?.addEventListener("dblclick", finishCurrentPdfShape);
  $("pdf-finish-shape")?.addEventListener("click", finishCurrentPdfShape);
  $("pdf-undo")?.addEventListener("click", () => {
    if (pdfState.points.length) pdfState.points.pop();
    else pdfState.shapes.pop();
    redrawPdfOverlay();
  });
  $("pdf-clear")?.addEventListener("click", () => { pdfState.points = []; pdfState.shapes = []; redrawPdfOverlay(); });

  $("pdf-save-measure")?.addEventListener("click", async () => {
    const pid = $("prj-id")?.value?.trim();
    if (!pid) { alert("Guarde primeiro o Processo antes de gravar medições."); return; }
    if (!pdfState.shapes.length) { alert("Faça pelo menos uma medição no PDF primeiro."); return; }
    const elem = $("pdf-elem-name")?.value?.trim() || "Medição Digital PDF";
    const totalArea = pdfState.shapes.reduce((s, x) => s + (x.areaM2 || 0), 0);
    const totalMl = pdfState.shapes.reduce((s, x) => s + (x.perimMl || 0), 0);
    const { error } = await supabase.from("measurements").insert({
      process_id: pid,
      measurement_kind: "takeoff",
      structural_element: elem,
      description: `Takeoff PDF (${pdfState.shapes.length} zonas)`,
      area_m2: Number(totalArea.toFixed(2)),
      perimeter_ml: Number(totalMl.toFixed(2)),
      created_by: coreState.employee?.id || null
    });
    if (error) { alert("Erro ao guardar medição: " + error.message); return; }
    alert(`✓ Medição guardada (${totalArea.toFixed(2)} m² / ${totalMl.toFixed(2)} ml)!`);
  });

  // =========================================================================
  // 2. INTERACTIVE CROQUIS DRAWING CANVAS (VISTORIAS)
  // =========================================================================
  const crq = {
    mode: "draw", // draw | line | rect | circle | text | erase
    color: "#0056b3",
    size: 3,
    drawing: false,
    startX: 0,
    startY: 0,
    snapshot: null,
    history: []
  };

  function getCrq() {
    const cnv = $("vist-croquis-canvas");
    return cnv ? { cnv, ctx: cnv.getContext("2d") } : null;
  }

  function pushCrqHistory() {
    const g = getCrq();
    if (!g) return;
    if (crq.history.length > 25) crq.history.shift();
    crq.history.push(g.ctx.getImageData(0, 0, g.cnv.width, g.cnv.height));
  }

  function initCrqWhite() {
    const g = getCrq();
    if (!g) return;
    g.ctx.fillStyle = "#ffffff";
    g.ctx.fillRect(0, 0, g.cnv.width, g.cnv.height);
    crq.history = [];
    pushCrqHistory();
  }
  initCrqWhite();

  document.querySelectorAll("[data-crq-tool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      crq.mode = btn.dataset.crqTool;
      document.querySelectorAll("[data-crq-tool]").forEach((b) => {
        b.className = b.dataset.crqTool === crq.mode ? "btn-dark" : "btn-secondary";
      });
    });
  });

  $("crq-color")?.addEventListener("input", (e) => { crq.color = e.target.value; });
  $("crq-size")?.addEventListener("input", (e) => { crq.size = Number(e.target.value || 3); });
  $("crq-undo")?.addEventListener("click", () => {
    const g = getCrq();
    if (!g || crq.history.length <= 1) return;
    crq.history.pop();
    g.ctx.putImageData(crq.history[crq.history.length - 1], 0, 0);
  });
  $("crq-clear")?.addEventListener("click", initCrqWhite);
  $("crq-bg-file")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    const g = getCrq();
    if (!file || !g) return;
    const img = new Image();
    img.onload = () => {
      g.ctx.fillStyle = "#ffffff";
      g.ctx.fillRect(0, 0, g.cnv.width, g.cnv.height);
      const ratio = Math.min(g.cnv.width / img.width, g.cnv.height / img.height);
      const w = img.width * ratio, h = img.height * ratio;
      g.ctx.drawImage(img, (g.cnv.width - w) / 2, (g.cnv.height - h) / 2, w, h);
      pushCrqHistory();
    };
    img.src = URL.createObjectURL(file);
  });

  function crqPos(e, cnv) {
    const r = cnv.getBoundingClientRect();
    const cx = e.touches ? e.touches[0].clientX : e.clientX;
    const cy = e.touches ? e.touches[0].clientY : e.clientY;
    return { x: (cx - r.left) * (cnv.width / r.width), y: (cy - r.top) * (cnv.height / r.height) };
  }

  const crqCnv = $("vist-croquis-canvas");
  if (crqCnv) {
    crqCnv.addEventListener("pointerdown", async (e) => {
      const g = getCrq();
      const pos = crqPos(e, g.cnv);
      if (crq.mode === "text") {
        const txt = await window.erpPrompt("Texto a inserir no croquis:", "", "Inserir Texto");
        if (txt) {
          g.ctx.fillStyle = crq.color;
          g.ctx.font = `bold ${Math.max(14, crq.size * 4)}px Inter, sans-serif`;
          g.ctx.fillText(txt, pos.x, pos.y);
          pushCrqHistory();
        }
        return;
      }
      crq.drawing = true;
      crq.startX = pos.x;
      crq.startY = pos.y;
      crq.snapshot = g.ctx.getImageData(0, 0, g.cnv.width, g.cnv.height);
      g.ctx.beginPath();
      g.ctx.moveTo(pos.x, pos.y);
    });

    crqCnv.addEventListener("pointermove", (e) => {
      if (!crq.drawing) return;
      const g = getCrq();
      const pos = crqPos(e, g.cnv);
      g.ctx.strokeStyle = crq.mode === "erase" ? "#ffffff" : crq.color;
      g.ctx.lineWidth = crq.mode === "erase" ? 22 : crq.size;
      g.ctx.lineCap = "round";

      if (crq.mode === "draw" || crq.mode === "erase") {
        g.ctx.lineTo(pos.x, pos.y);
        g.ctx.stroke();
      } else {
        g.ctx.putImageData(crq.snapshot, 0, 0);
        g.ctx.beginPath();
        if (crq.mode === "line") {
          g.ctx.moveTo(crq.startX, crq.startY);
          g.ctx.lineTo(pos.x, pos.y);
        } else if (crq.mode === "rect") {
          g.ctx.rect(crq.startX, crq.startY, pos.x - crq.startX, pos.y - crq.startY);
        } else if (crq.mode === "circle") {
          const rad = Math.hypot(pos.x - crq.startX, pos.y - crq.startY);
          g.ctx.arc(crq.startX, crq.startY, rad, 0, Math.PI * 2);
        }
        g.ctx.stroke();
      }
    });

    const stopDraw = () => {
      if (!crq.drawing) return;
      crq.drawing = false;
      pushCrqHistory();
    };
    crqCnv.addEventListener("pointerup", stopDraw);
    crqCnv.addEventListener("pointerleave", stopDraw);
  }

  // Export helper for Vistorias save
  window.getVistoriaCroquisDataUrl = () => {
    const g = getCrq();
    if (!g || crq.history.length <= 1) return null;
    return g.cnv.toDataURL("image/png");
  };
  window.resetVistoriaCroquis = initCrqWhite;

  // =========================================================================
  // 3. GOOGLE MAPS PLACES AUTOCOMPLETE (PROCESSO ADDRESS -> LAT/LNG/MAPS_URL)
  // =========================================================================
  window.initErpMapsAutocomplete = () => {
    const input = $("prj-address");
    if (!input || !window.google?.maps?.places) return;
    if (input.dataset.mapsAcInit === "1") return;
    input.dataset.mapsAcInit = "1";

    const ac = new window.google.maps.places.Autocomplete(input, {
      componentRestrictions: { country: ["pt", "es", "fr"] },
      fields: ["formatted_address", "geometry", "name", "url"]
    });

    const dlg = $("dlg-process");
    let repositioning = false;
    const syncPacPosition = () => {
      const pac = document.querySelector(".pac-container");
      if (!pac || !dlg || repositioning) return;
      repositioning = true;
      try {
        if (dlg.open && pac.parentElement !== dlg) dlg.appendChild(pac);
        const rect = input.getBoundingClientRect();
        if (rect.width > 0) {
          pac.style.top = `${rect.bottom}px`;
          pac.style.left = `${rect.left}px`;
          pac.style.width = `${rect.width}px`;
        }
      } finally {
        repositioning = false;
      }
    };

    const watchPac = (pac) => {
      if (!pac || pac.dataset.erpPacWatched === "1") return;
      pac.dataset.erpPacWatched = "1";
      new MutationObserver(() => syncPacPosition()).observe(pac, {
        attributes: true,
        attributeFilter: ["style"],
        childList: true
      });
      syncPacPosition();
    };

    const existingPac = document.querySelector(".pac-container");
    if (existingPac) watchPac(existingPac);
    new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node instanceof HTMLElement && node.classList.contains("pac-container")) {
            watchPac(node);
          }
        }
      }
    }).observe(document.body, { childList: true });

    input.addEventListener("focus", syncPacPosition);
    input.addEventListener("input", () => {
      if ($("prj-lat")) $("prj-lat").value = "";
      if ($("prj-lng")) $("prj-lng").value = "";
      if ($("prj-maps-url")) $("prj-maps-url").value = "";
      syncPacPosition();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const pac = document.querySelector(".pac-container");
        if (pac && pac.style.display !== "none" && pac.children.length > 0) {
          e.preventDefault();
        }
      }
    });
    dlg?.querySelector(".dlg-body")?.addEventListener("scroll", syncPacPosition, { passive: true });

    ac.addListener("place_changed", () => {
      const place = ac.getPlace();
      if (!place?.geometry?.location) return;
      const lat = place.geometry.location.lat();
      const lng = place.geometry.location.lng();
      if ($("prj-lat")) $("prj-lat").value = String(lat);
      if ($("prj-lng")) $("prj-lng").value = String(lng);
      if ($("prj-maps-url")) $("prj-maps-url").value = place.url || `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
    });
  };

  if (window.__erpMapsReady || window.google?.maps?.places) {
    window.initErpMapsAutocomplete();
  }
}
