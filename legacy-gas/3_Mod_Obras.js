// =========================================================
// OBRAS DASHBOARD (LIVE FEED & KANBAN)
// =========================================================
function getObrasDashboardData() {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const obrasSheet = ss.getSheetByName("DB-Obras");
    if (!obrasSheet) throw new Error("Aba 'DB-Obras' não encontrada.");

    const data = obrasSheet.getDataRange().getValues();
    let obras = [];

    // Lookup map from DB-Projetos to resolve contact/client for private processes (without entity)
    let projContactMapById = {};
    let projContactMapByName = {};
    let propClientMapByPc = {};
    const normKey = (s) => String(s || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const isPlaceholderCli = (s) => {
      const k = normKey(s);
      return !k || k === "-" || k === "n/d" || k === "particular" || k === "cliente desconhecido" || k === "desconhecido";
    };
    try {
      const ssPropCli = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
      const sPropCli = ssPropCli.getSheetByName("DB-Propostas_Valores");
      if (sPropCli && sPropCli.getLastRow() > 1) {
        const dPropCli = sPropCli.getDataRange().getValues();
        for (let p = 1; p < dPropCli.length; p++) {
          let pPc = String(dPropCli[p][0] || "").split(" - ")[0].trim().toLowerCase();
          let pOrc = String(dPropCli[p][1] || "").split(" - ")[0].trim().toLowerCase();
          let pCli = String(dPropCli[p][5] || "").trim();
          if (!isPlaceholderCli(pCli)) {
            if (pPc) propClientMapByPc[pPc] = pCli;
            if (pOrc && !propClientMapByPc[pOrc]) propClientMapByPc[pOrc] = pCli;
          }
        }
      }
    } catch (ePropCli) {}
    try {
      const projSheet = ss.getSheetByName("DB-Projetos") || ss.getSheetByName("DB-Processos");
      if (projSheet && projSheet.getLastRow() > 1) {
        const pData = projSheet.getDataRange().getValues();
        for (let p = 1; p < pData.length; p++) {
          let pId = String(pData[p][0] || "").trim();
          let pName = String(pData[p][1] || "").trim();
          let candidates = [
            pData[p][2],  // cliente (Empreiteiro)
            pData[p][9],  // contPromotor (Contacto Dono de Obra / Particular)
            pData[p][8],  // promotor (Dono de Obra / Particular)
            pData[p][5],  // diretorObra (Contacto Empreiteiro)
            pData[p][6],  // encarregado
            pData[p][11], // arquiteto
            pData[p][10], // arquitetura
            pData[p][13], // engenheiro
            pData[p][12], // engenharia
            pData[p][15], // engFiscal
            pData[p][14]  // fiscalizacao
          ];
          let resolvedCli = "";
          let resolvedCont = "";
          for (let c = 0; c < candidates.length; c++) {
            let val = String(candidates[c] || "").trim();
            if (!isPlaceholderCli(val)) {
              resolvedCli = val;
              break;
            }
          }
          let contCandidates = [pData[p][9], pData[p][5], pData[p][6], pData[p][11], pData[p][13], pData[p][15], pData[p][8]];
          for (let c = 0; c < contCandidates.length; c++) {
            let val = String(contCandidates[c] || "").trim();
            if (!isPlaceholderCli(val)) {
              resolvedCont = val;
              break;
            }
          }
          let info = { cliente: resolvedCli, contacto: resolvedCont };
          if (pId) projContactMapById[pId.toLowerCase()] = info;
          if (pName) projContactMapByName[normKey(pName)] = info;
        }
      }
    } catch (eProj) {}
    
    // 🚀 NEW: Memory set to store teams that are mathematically delayed
    let delayedTeams = new Set(); 
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // 🚀 FOOLPROOF DATE PARSER (Preserved 100%)
    const parseAndFormatDate = (cellValue) => {
      if (!cellValue || cellValue === "") return null;
      
      let d;
      if (Object.prototype.toString.call(cellValue) === '[object Date]') {
        if (isNaN(cellValue.getTime())) return null;
        d = cellValue;
      } else {
        let str = String(cellValue).trim();
        if (str === "-") return null;
        
        if (str.includes('/')) {
          let parts = str.split('/');
          if (parts.length === 3) {
            d = new Date(parts[2], parts[1] - 1, parts[0]); 
          } else {
            d = new Date(str);
          }
        } else {
          d = new Date(str);
        }
      }

      if (!d || isNaN(d.getTime())) return null;

      return {
        raw: Utilities.formatDate(d, "Europe/Lisbon", "yyyy-MM-dd"),
        pt: Utilities.formatDate(d, "Europe/Lisbon", "dd/MM/yyyy"),
        dateObj: d // 🚀 NEW: Added to allow mathematical timeline calculations
      };
    };

    // --- PASS 1: PARSE DATA AND CALCULATE DELAYS ---
    for (let i = 1; i < data.length; i++) {
      let id = String(data[i][5]).trim() || String(data[i][0]).trim(); // Check F, fallback to A
      
      if (id) {
        // 🚀 BULLETPROOF PERCENTAGE PARSER (Preserved & Enhanced for Date cells)
        let rawProg = data[i][19]; // Index 19: %
        let progresso = 0;
        
        if (rawProg instanceof Date && !isNaN(rawProg.getTime())) {
           let h = rawProg.getHours(), m = rawProg.getMinutes(), s = rawProg.getSeconds();
           progresso = (h * 3600 + m * 60 + s) / 86400;
        } else if (typeof rawProg === 'number') {
           progresso = rawProg;
        } else if (rawProg) {
           let progStr = String(rawProg).replace(/%/g, '').replace(/,/g, '.').trim();
           progresso = parseFloat(progStr) || 0;
        }
        
        if (progresso > 1) {
            progresso = progresso / 100;
        } else if (progresso < 0) {
            progresso = 0; 
        }

        let equipaStr = "";
        if (data[i][13] && !(data[i][13] instanceof Date)) equipaStr += String(data[i][13]).trim();
        if (data[i][14] && !(data[i][14] instanceof Date) && !/^\d{4}-\d{2}-\d{2}/.test(String(data[i][14]).trim()) && !String(data[i][14]).includes("GMT")) {
          equipaStr += (equipaStr ? " / " : "") + String(data[i][14]).trim();
        }

        let pInicio = parseAndFormatDate(data[i][15]) || ((data[i][14] instanceof Date) ? parseAndFormatDate(data[i][14]) : null);
        let pFim = parseAndFormatDate(data[i][17]) || parseAndFormatDate(data[i][16]);
        let estadoStr = String(data[i][20]).trim() || "Por Iniciar";
        let estLowerChk = estadoStr.toLowerCase();
        if (estLowerChk.includes("removida") || estLowerChk.includes("duplicado") || estLowerChk.includes("cancelada") || estLowerChk.includes("rejeitada")) {
          continue;
        }
        let percFront = progresso * 100;

        // 🚀 THE PREDICTIVE DELAY MATH (10% Tolerance)
        if (estadoStr === "Em Execução" && equipaStr && pInicio && pFim) {
           let tMs = pFim.dateObj.getTime() - pInicio.dateObj.getTime();
           let elMs = today.getTime() - pInicio.dateObj.getTime();
           
           if (tMs > 0) {
               let expectedPerc = (elMs / tMs) * 100;
               if (expectedPerc > 100) expectedPerc = 100;
               if (expectedPerc < 0) expectedPerc = 0;
               
               // If they are 10% or more behind the expected progress timeline
               if ((expectedPerc - percFront) >= 10) {
                   // Split multiple teams if they work together and flag them all
                   equipaStr.split('/').forEach(t => delayedTeams.add(t.trim()));
               }
           } else if (tMs <= 0 && today > pFim.dateObj && percFront < 100) {
               // Safety: If it is already past the end date and they are not at 100%
               equipaStr.split('/').forEach(t => delayedTeams.add(t.trim()));
           }
        }

        let rawIdProc = String(data[i][1] || "").trim();
        let rawCli = String(data[i][2] || "").trim();
        let rawProj = String(data[i][3] || "").trim();
        let rawPcShort = String(data[i][4] || "").split(" - ")[0].trim().toLowerCase();
        let derivedPcLower = rawPcShort || (/^obra?-\d{4,7}/i.test(id) ? ("pc-" + id.replace(/^(obra-|obr-)/i, "").split(".")[0].toLowerCase()) : "");
        let propResolvedCli = (rawPcShort && propClientMapByPc[rawPcShort]) || (derivedPcLower && propClientMapByPc[derivedPcLower]) || "";
        let projInfo = (rawIdProc && projContactMapById[rawIdProc.toLowerCase()]) || (rawProj && projContactMapByName[normKey(rawProj)]) || null;
        let finalCliente = propResolvedCli || rawCli;
        if (propResolvedCli && normKey(rawCli) !== normKey(propResolvedCli)) {
          try { obrasSheet.getRange(i + 1, 3).setValue(propResolvedCli); } catch (eCliObraSync) {}
        }
        if (isPlaceholderCli(finalCliente) && projInfo && (projInfo.cliente || projInfo.contacto)) {
          finalCliente = projInfo.cliente || projInfo.contacto;
        }

        obras.push({
          idProcesso: rawIdProc,
          cliente: finalCliente,
          contacto: projInfo ? (projInfo.contacto || projInfo.cliente || "") : "",
          projeto: rawProj,
          pcRef: String(data[i][4]),       
          obraId: id,
          rowIdx: i + 1,
          zona: String(data[i][6]),
          distrito: String(data[i][7]),             
          localidade: String(data[i][8]),    
          
          estadoLogistica: String(data[i][10]) || "Por Planear",
          estadoPlaneamento: String(data[i][11]) || "Por Iniciar",
          estadoSISO: String(data[i][12]) || "Pendente",

          equipa: equipaStr,
          
          prevInicio: pInicio ? pInicio.raw : "-",
          prevInicioPT: pInicio ? pInicio.pt : "-",
          prevFim: pFim ? pFim.raw : "-",
          prevFimPT: pFim ? pFim.pt : "-",
          
          progresso: percFront, 
          perc: String(data[i][19]).trim(), 
          estado: estadoStr, 
          gps: String(data[i][21]),          
          obs: String(data[i][22]),          
          termoLink: String(data[i][23])     
        });
      }
    }

    // --- PASS 2: THE RIPPLE EFFECT (Flagging future jobs) ---
    obras.forEach(obra => {
        obra.riscoAtraso = false;
        obra.mensagemRisco = "";

        if ((obra.estado === "Em Preparação" || obra.estado === "Planeado") && obra.equipa) {
            let teamsInObra = obra.equipa.split('/').map(t => t.trim());
            
            // Check if any team assigned to this future job is currently in the delayed list
            let hasDelayedTeam = teamsInObra.some(t => delayedTeams.has(t));
            
            if (hasDelayedTeam) {
                obra.riscoAtraso = true;
                obra.mensagemRisco = `⚠️ Risco: A equipa atribuída está atrasada numa obra em curso.`;
            }
        }
    });

    return { success: true, data: obras };
  } catch (err) {
    return { success: false, message: err.message };
  }
}

function getObraTimeline(obraId) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");

    // --- 0. Helper for robust date parsing ---
    const parseDateHelper = (val) => {
        if (!val || val === "-" || val === "N/D" || val === "") return null;
        if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
        let str = String(val).trim();
        if (!str || str === "-") return null;
        if (str.includes('/')) {
            let p = str.split('/');
            if (p.length === 3) {
                let yr = parseInt(p[2].split(' ')[0], 10);
                if (yr < 100) yr += 2000;
                let d = new Date(yr, parseInt(p[1], 10) - 1, parseInt(p[0], 10));
                if (!isNaN(d.getTime())) return d;
            }
        }
        if (str.includes('-')) {
            let p = str.split('T')[0].split('-');
            if (p.length === 3 && p[0].length === 4) {
                let d = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10));
                if (!isNaN(d.getTime())) return d;
            }
        }
        let pDate = new Date(str);
        return isNaN(pDate.getTime()) ? null : pDate;
    };

    // --- 1. Fetch Obras details for Milestones & Name Matching ---
    const obrasSheet = ss.getSheetByName("DB-Obras");
    let dataAdj = null, prevIni = null, pcRef = "", projName = "", estadoKanban = "";
    let dIniVal = null, dBaselineVal = null, dFimRealVal = null, progVal = 0;
    if (obrasSheet) {
       const oData = obrasSheet.getDataRange().getValues();
       const oHeaders = oData[0].map(h => String(h).trim().toLowerCase());

       let hProg = -1, hEstado = -1, hDataAdj = -1;
       for (let c = 0; c < oHeaders.length; c++) {
           let h = oHeaders[c];
           if (h.includes('progresso') || h === '%') hProg = c;
           else if (h === 'estado' || h.includes('kanban')) hEstado = c;
           else if (h.includes('adjudica')) hDataAdj = c;
       }

       for(let i=1; i<oData.length; i++) {
          let rowObraId = String(oData[i][5]).trim();
          let rowPc = String(oData[i][4]).trim();
          let rowUniq = String(oData[i][0]).trim();
          let rowProj = String(oData[i][3]).trim();
          let sTarget = String(obraId).trim().toLowerCase();

          if (rowObraId === String(obraId).trim() || 
              rowPc.toLowerCase().includes(sTarget) || 
              rowUniq.toLowerCase() === sTarget ||
              rowProj.toLowerCase().includes(sTarget)) {
             
             projName = rowProj;
             pcRef = rowPc;
             dataAdj = (hDataAdj !== -1) ? oData[i][hDataAdj] : oData[i][9];  
             
             // In DB-Obras: Col O (idx 14) or Col P (idx 15) holds Planned Start Date;
             // Col Q (idx 16) or Col R (idx 17) holds Planned End Date; Col S (idx 18) holds Actual End Date.
             let pIni = parseDateHelper(oData[i][14]) || parseDateHelper(oData[i][15]);
             let pFim = parseDateHelper(oData[i][16]) || parseDateHelper(oData[i][17]);
             let dFim = parseDateHelper(oData[i][18]);

             prevIni = pIni;
             dIniVal = pIni;
             dBaselineVal = pFim || dFim;
             dFimRealVal = dFim;
             progVal = (hProg !== -1) ? oData[i][hProg] : oData[i][19];
             estadoKanban = (hEstado !== -1) ? String(oData[i][hEstado]).trim() : String(oData[i][20]).trim();
             break;
          }
       }
    }

    // --- 2. Fetch Proposal details for Quote Creation & Proposal PDF Milestone ---
    let dataCria = null;
    let propPdfUrl = "";
    let propValStr = "";
    let propOrcBase = "";
    let basePc = pcRef ? pcRef.split(" - ")[0].trim() : "";
    if (pcRef && !pcRef.includes("MANUAL")) {
       try {
          const propSs = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
          const propSheet = propSs.getSheetByName("DB-Propostas_Valores");
          if (propSheet) {
             const pData = propSheet.getDataRange().getValues();
             for(let i=1; i<pData.length; i++) {
                if (String(pData[i][0]).includes(basePc)) {
                   dataCria = pData[i][2];
                   propOrcBase = String(pData[i][1] || "").trim();
                   let rawV = parseFloat(String(pData[i][5] || "").replace(/[^0-9.,-]/g, '').replace(',', '.')) || 0;
                   if (rawV > 0) propValStr = "€ " + rawV.toLocaleString('pt-PT', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + " + IVA";
                   let candCells = [pData[i][13], pData[i][12], pData[i][11], pData[i][14]];
                   for (let c = 0; c < candCells.length; c++) {
                      let cs = String(candCells[c] || "").trim();
                      if (cs.startsWith("http://") || cs.startsWith("https://")) { propPdfUrl = cs; break; }
                   }
                   if (!propPdfUrl) {
                      for (let c = 0; c < pData[i].length; c++) {
                         let cs = String(pData[i][c] || "").trim();
                         if ((cs.startsWith("http://") || cs.startsWith("https://")) && (cs.includes("drive.google.com") || cs.includes("docs.google.com") || cs.includes(".pdf"))) {
                            propPdfUrl = cs; break;
                         }
                      }
                   }
                   break;
                }
             }
          }
       } catch(e) { console.warn("Aviso ao ler DB-Propostas: " + e.message); }
    }

    // --- 2.5 Fetch Fatura details for Invoice Milestone (TOConline ready) ---
    let dataFatura = null;
    let faturasList = [];
    const scanFaturacaoSheet = (targetSs) => {
        if (!targetSs) return;
        const fatSheet = targetSs.getSheetByName("DB-Faturacao");
        if (!fatSheet || fatSheet.getLastRow() <= 1) return;
        const fatData = fatSheet.getDataRange().getValues();
        for (let i = 1; i < fatData.length; i++) {
            let fObra = String(fatData[i][1] || "").trim();
            let fDesc = String(fatData[i][2] || "").trim();
            if (fObra === String(obraId).trim() || (basePc && (fObra === basePc || fDesc.includes(basePc)))) {
                let fId = String(fatData[i][0] || ("FAT-" + i)).trim();
                if (faturasList.some(x => x.ref === fId)) continue;
                if (!dataFatura && fatData[i][4]) dataFatura = fatData[i][4];
                let rawFv = parseFloat(String(fatData[i][3] || "0").replace(/[^0-9.,-]/g, '').replace(',', '.')) || 0;
                let fValStr = rawFv > 0 ? ("€ " + rawFv.toLocaleString('pt-PT', {minimumFractionDigits: 2, maximumFractionDigits: 2})) : "Sob Consulta";
                let fPdf = "";
                for (let c = 7; c < fatData[i].length; c++) {
                    let cs = String(fatData[i][c] || "").trim();
                    if (cs.startsWith("http://") || cs.startsWith("https://")) { fPdf = cs; break; }
                }
                faturasList.push({
                    type: "fatura",
                    label: "Fatura",
                    ref: fId,
                    obraNo: fObra || obraId,
                    desc: fDesc || `Faturação da Obra ${obraId}`,
                    valor: fValStr,
                    dataEmissao: fatData[i][4] instanceof Date ? Utilities.formatDate(fatData[i][4], "Europe/Lisbon", "dd/MM/yyyy") : String(fatData[i][4] || "-"),
                    dataVencimento: fatData[i][5] instanceof Date ? Utilities.formatDate(fatData[i][5], "Europe/Lisbon", "dd/MM/yyyy") : String(fatData[i][5] || "-"),
                    status: String(fatData[i][6] || "Pendente no TOConline").trim(),
                    url: fPdf
                });
            }
        }
    };
    try {
        const fatSs = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
        scanFaturacaoSheet(fatSs);
    } catch(e) {}
    try {
        scanFaturacaoSheet(ss);
    } catch(e2) {}

    const zonasSheet = ss.getSheetByName("DB-Zonas_Obra");
    let progressMap = {};
    let rawZonas = [];
    if (zonasSheet && zonasSheet.getLastRow() > 1) {
       const zData = zonasSheet.getDataRange().getValues();
       for (let i = 1; i < zData.length; i++) {
          let zOid = String(zData[i][0]).trim();
          let zPc = String(zData[i][1]).trim();
          let basePc = pcRef ? pcRef.split(" - ")[0].trim() : "";
          if (zOid === String(obraId).trim() || (basePc && zPc.includes(basePc))) {
             let ativ = String(zData[i][2]).trim();
             let area = String(zData[i][3]).trim() || "Geral";
             let key = `${ativ} - ${area}`;
             if (!progressMap[key]) {
                progressMap[key] = { planned: 0, executed: 0, un: String(zData[i][5]).trim() || "un", latestPerc: 0, acumulado: 0 };
             }
             progressMap[key].planned += (parseFloat(zData[i][4]) || 0);
             rawZonas.push({
                id: String(zData[i][10] || ("task-" + i)).trim(),
                atividade: ativ,
                area: area,
                qty: parseFloat(zData[i][4]) || 0,
                un: String(zData[i][5] || "").trim() || "un",
                oficial: String(zData[i][6] || "").trim(),
                start: zData[i][7],
                end: zData[i][8]
             });
          }
       }
    }

    const formatTime = (val) => {
        if (!val) return "00:00";
        if (val instanceof Date) return Utilities.formatDate(val, "Europe/Lisbon", "HH:mm");
        try {
            let d = new Date(val);
            if (!isNaN(d.getTime())) return Utilities.formatDate(d, "Europe/Lisbon", "HH:mm");
        } catch(e) {}
        return String(val).trim();
    };

    const formatDateOnly = (val) => {
        if (!val) return "";
        if (val instanceof Date) return Utilities.formatDate(val, "Europe/Lisbon", "dd/MM/yyyy");
        try {
            let d = new Date(val);
            if (!isNaN(d.getTime())) return Utilities.formatDate(d, "Europe/Lisbon", "dd/MM/yyyy");
        } catch(e) {}
        return String(val).substring(0,10).trim();
    };

    const extractDriveFileId = (url) => {
        if (!url) return "";
        let s = String(url).trim();
        if (s.includes("file/d/")) return s.split("file/d/")[1].split("/")[0].split("?")[0];
        if (s.includes("googleusercontent.com/d/")) return s.split("googleusercontent.com/d/")[1].split("/")[0].split("?")[0].replace(/^\$+/, "");
        let m = s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
        return m ? m[1] : "";
    };

    const getDirectUrl = (url) => {
        if (!url) return "";
        let fid = extractDriveFileId(url);
        if (fid) return `https://lh3.googleusercontent.com/d/${fid}`;
        return url;
    };

    let logs = [];

    const addMilestone = (dateObj, title, desc, stageOrder, documents) => {
        if (!dateObj || dateObj === "-") return;
        let timestamp = 0;
        if (dateObj instanceof Date && !isNaN(dateObj.getTime())) {
            timestamp = dateObj.getTime();
        } else {
            let p = parseDateHelper(dateObj);
            if (p) timestamp = p.getTime();
            else {
                try { timestamp = new Date(dateObj).getTime(); } catch(e) { return; }
            }
        }
        if(isNaN(timestamp) || timestamp === 0) return;

        logs.push({
           rowId: "sys-" + (stageOrder || 99) + "-" + timestamp, 
           timestamp: timestamp, 
           stageOrder: stageOrder || 99,
           data: formatDateOnly(dateObj),
           nome: "Sistema",
           cargo: "Automático",
           area: "Global",
           atividade: title,
           horaIn: "--:--",
           horaOut: "--:--",
           tro: 0,
           estado: "Milestone",
           perc: 0,
           volPoured: 0,
           fotoAntes: "",
           fotoDepois: "",
           notas: desc,
           documents: documents || []
        });
    };

    // 🚀 SMART MILESTONE ENGINE (Handles missing dates gracefully)
    const getValidDate = (d, fallback) => {
        if (!d || d === "-") return fallback;
        let parsed = parseDateHelper(d);
        return parsed ? parsed : fallback;
    };

    let dCria = getValidDate(dataCria, new Date());
    let dProcesso = new Date(dCria); dProcesso.setHours(dProcesso.getHours() - 2);
    
    addMilestone(dProcesso, "Processo Criado", `O processo foi iniciado no sistema.`, 1);
    addMilestone(dCria, "Orçamento Técnico", `O orçamento técnico foi concluído.`, 2);
    
    let dProposta = new Date(dCria); dProposta.setHours(dProposta.getHours() + 1);
    let propDocs = [{
        type: "proposta",
        label: "Proposta Comercial",
        ref: basePc || obraId,
        orcBase: propOrcBase || "N/D",
        valor: propValStr || "Sob Consulta",
        dataEmissao: formatDateOnly(dProposta),
        status: "Enviada",
        url: propPdfUrl || ""
    }];
    addMilestone(dProposta, "Proposta Enviada", `A proposta comercial foi enviada ao cliente.`, 3, propDocs);
    
    // Normalize Kanban Status to check where the card currently is
    const safeEstado = estadoKanban.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    
    const prodStatuses = [
        "adjudicadas", "fatura inicial", "proposta auto", 
        "enviado a producao", "em preparacao", "planeado", "em execucao", "em producao", 
        "termo entrega p/ executar", "termo entrega enviado", "termo entrega assinado", 
        "auto por enviar", "auto por aprovar", "faturas por emitir", "faturas enviadas", 
        "faturas vencidas", "concluida", "terminada", "pago"
    ];

    let isAdjudicated = prodStatuses.includes(safeEstado) || dataAdj;

    if (isAdjudicated) {
        let dAdj = getValidDate(dataAdj, new Date(dProposta.getTime() + 24*60*60*1000));
        addMilestone(dAdj, "Obra Adjudicada", `O processo foi ganho e transferido para a Produção.`, 4);
        
        let dFat = getValidDate(dataFatura, new Date(dAdj.getTime() + 60*60*1000));
        let fatDocs = faturasList.length > 0 ? faturasList : [{
            type: "fatura",
            label: "Fatura",
            ref: `FAT-${obraId}`,
            obraNo: obraId,
            desc: `Faturação da Obra ${obraId}`,
            valor: propValStr || "Sob Consulta",
            dataEmissao: formatDateOnly(dFat),
            dataVencimento: formatDateOnly(dFat),
            status: "Pendente no TOConline",
            url: ""
        }];
        addMilestone(dFat, "Fatura Emitida", `A fatura inicial foi processada.`, 5, fatDocs);
        
        const opsStatuses = [
            "enviado a producao", "em preparacao", "planeado", "em execucao", "em producao", 
            "termo entrega p/ executar", "termo entrega enviado", "termo entrega assinado", 
            "auto por enviar", "auto por aprovar", "faturas por emitir", "faturas enviadas", 
            "faturas vencidas", "concluida", "terminada", "pago"
        ];
        
        if (opsStatuses.includes(safeEstado)) {
            let dProd = new Date(dFat.getTime() + 60*60*1000);
            addMilestone(dProd, "Enviado para Produção", `O processo foi validado financeiramente e libertado para a equipa de operações.`, 6);
        }
    }
    
    if (prevIni && prevIni !== "-") {
        addMilestone(getValidDate(prevIni, new Date()), "Início Planeado", `A obra foi agendada no painel de Coordenação.`, 7);
    }

    // --- 4. Fetch DB-Registo_Obra (Field Logs) ---
    const regSheet = ss.getSheetByName("DB-Registo_Obra");
    if (regSheet && regSheet.getLastRow() > 1) {
      const regData = regSheet.getDataRange().getValues();
      let seenCoordLogKeys = new Set();
      for (let i = 1; i < regData.length; i++) {
        if (String(regData[i][1]).trim() === String(obraId).trim()) {
          
          let ativ = String(regData[i][7]).trim();
          let area = String(regData[i][6]).trim();
          let perc = parseFloat(regData[i][12]) || 0;
          let notas = String(regData[i][15]).trim();
          // Normalize repeated [Coordenação] prefixes
          notas = notas.replace(/(\[Coordenação\]\s*)+/gi, '[Coordenação] ').trim();
          let qtdProduzida = String(regData[i][16] || "").trim();
          let materiais = String(regData[i][17] || "").trim();
          
          if (materiais && materiais !== "") {
              notas += (notas ? "\n" : "") + "🛠️ Materiais: " + materiais;
          }
          let key = `${ativ} - ${area}`;
          let volPoured = 0; 
          
          let rawDate = regData[i][0]; 
          let timestamp = rawDate instanceof Date ? rawDate.getTime() : new Date(rawDate).getTime();
          if (isNaN(timestamp)) timestamp = 0;

          if (progressMap[key]) {
              progressMap[key].latestPerc = Math.max(progressMap[key].latestPerc, perc);

              let isAtc = key.toLowerCase().includes("aditivo");
              if (isAtc && notas) {
                  let match = notas.match(/Volume Aplicado:\s*([\d.]+)/);
                  if (match) {
                      volPoured = parseFloat(match[1]);
                      progressMap[key].acumulado += volPoured;
                  }
              }
          }

          let dataStr = String(regData[i][3]).trim();
          let nomeStr = String(regData[i][4]).trim();
          let fAntes = getDirectUrl(String(regData[i][13]).trim());
          let fDepois = getDirectUrl(String(regData[i][14]).trim());

          // Deduplicate identical auto-saved Coordenação entries on the same day for the same activity & area
          if (nomeStr === "Coordenação" && !fAntes && !fDepois) {
              let dedupKey = `${ativ.toLowerCase()}__${area.toLowerCase()}__${dataStr}__${perc}__${notas.toLowerCase()}`;
              if (seenCoordLogKeys.has(dedupKey)) continue;
              seenCoordLogKeys.add(dedupKey);
          }

          logs.push({
            rowId: i + 1, 
            timestamp: timestamp, 
            data: dataStr,
            nome: nomeStr,
            cargo: String(regData[i][5]).trim(),
            area: area,
            atividade: ativ,
            horaIn: formatTime(regData[i][8]), 
            horaOut: formatTime(regData[i][9]),
            tro: parseFloat(regData[i][10]) || 0,
            estado: String(regData[i][11]).trim(),
            qtdProduzida: qtdProduzida,
            perc: perc,
            volPoured: volPoured, 
            fotoAntes: fAntes,
            fotoDepois: fDepois,
            notas: notas
          });
        }
      }
    }

    // --- 5. Fetch DB-Movements (Material Delivery from Inventory DB) ---
    if (projName !== "") {
        try {
            const invSs = SpreadsheetApp.openById(typeof INVENTORY_DB_ID !== 'undefined' ? INVENTORY_DB_ID : "1k16wNPCdje8kqTyFKxEl6CsWpcyfuJ1UZxec_L9mrsg");
            const movSheet = invSs.getSheetByName("DB-Movements");
            
            if (movSheet && movSheet.getLastRow() > 1) {
                const movData = movSheet.getDataRange().getValues();
                for (let i = 1; i < movData.length; i++) {
                    let destino = String(movData[i][2]).trim(); 
                    let status = String(movData[i][12]).trim(); 
                    
                    if (destino.toLowerCase() === projName.toLowerCase() && status === "Recebido") {
                        let rawDate = movData[i][0]; 
                        let timestamp = rawDate instanceof Date ? rawDate.getTime() : new Date(rawDate).getTime();
                        if (isNaN(timestamp)) timestamp = 0;
                        
                        let itemId = String(movData[i][3]).trim(); 
                        let itemName = String(movData[i][4]).trim(); 
                        let qty = parseFloat(movData[i][5]) || 0; 
                        let numGuia = String(movData[i][11]).trim(); 
                        
                        let desc = `Receção de Material: ${qty}x ${itemName} (${itemId}) | Guia: ${numGuia}`;

                        logs.push({
                            rowId: "mov-" + timestamp + "-" + i,
                            timestamp: timestamp,
                            data: formatDateOnly(rawDate),
                            nome: "Logística",
                            cargo: "Armazém",
                            area: "Estaleiro",
                            atividade: "Chegada de Material",
                            horaIn: formatTime(rawDate),
                            horaOut: formatTime(rawDate),
                            tro: 0,
                            estado: "Logística", 
                            perc: 0,
                            volPoured: 0,
                            fotoAntes: "",
                            fotoDepois: "",
                            notas: desc
                        });
                    }
                }
            }
        } catch(e) { console.warn("Aviso DB-Movements: " + e.message); }
    }

    // 🚀 6. UPDATED: Fetch DB-Betonagens with exact DB row ID for Popups
    try {
        const betoSheet = ss.getSheetByName("DB-Betonagens");
        if (betoSheet && betoSheet.getLastRow() > 1) {
            const betoData = betoSheet.getDataRange().getValues();
            for (let i = 1; i < betoData.length; i++) {
                if (String(betoData[i][1]).trim() === String(obraId).trim()) { 
                    let rawDate = betoData[i][0]; 
                    let timestamp = rawDate instanceof Date ? rawDate.getTime() : new Date(rawDate).getTime();
                    if (isNaN(timestamp)) timestamp = 0;
                    
                    let plate = String(betoData[i][5]).trim(); 
                    let vol = parseFloat(betoData[i][6]) || 0; 
                    let desc = `Descarga de Betão | Matrícula: ${plate} | Volume: ${vol} m³`;

                    logs.push({
                        rowId: i + 1, // 🚀 Exact row number in DB-Betonagens
                        timestamp: timestamp,
                        data: formatDateOnly(rawDate),
                        nome: "Betão",
                        cargo: "Camião",
                        area: "Frente de Obra",
                        atividade: "Betonagem",
                        horaIn: formatTime(rawDate),
                        horaOut: formatTime(rawDate),
                        tro: 0,
                        estado: "Betonagem", // Triggers special popup in frontend
                        perc: 0,
                        volPoured: vol,
                        fotoAntes: "",
                        fotoDepois: "",
                        notas: desc
                    });
                }
            }
        }
    } catch(e) { console.warn("Aviso DB-Betonagens: " + e.message); }

    let progressArr = Object.keys(progressMap).map(k => {
       let p = progressMap[k];
       let isAtc = k.toLowerCase().includes("aditivo");
       let executed = 0;
       let finalPerc = 0;

       if (isAtc) {
           executed = p.acumulado;
           finalPerc = p.planned > 0 ? (executed / p.planned) * 100 : (executed > 0 ? 100 : 0);
           if (finalPerc > 100) finalPerc = 100;
       } else {
           executed = p.planned * (p.latestPerc / 100);
           finalPerc = p.latestPerc;
       }

       return {
          task: k,
          planned: parseFloat(p.planned.toFixed(2)),
          executed: parseFloat(executed.toFixed(2)),
          un: p.un,
          perc: parseFloat(finalPerc.toFixed(0))
       };
    });

    
    // --- 6.5 NEW: Fetch DB-Alocacoes (Team Allocation) ---
    let alocStart = null;
    let alocEnd = null;
    try {
        const alocacoesSS = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"); 
        const alocacoesSheet = alocacoesSS.getSheetByName("DB-Alocacoes");
        const colabSheet = alocacoesSS.getSheetByName("DB-Colaboradores");
        let colabMap = {};
        if (colabSheet && colabSheet.getLastRow() > 1) {
            const cData = colabSheet.getDataRange().getValues();
            for (let c = 1; c < cData.length; c++) {
                let cId = String(cData[c][0] || "").trim();
                let cNome = String(cData[c][1] || "").trim();
                if (cId && cNome) colabMap[cId] = cNome;
            }
        }
        if (alocacoesSheet && alocacoesSheet.getLastRow() > 1) {
            const aData = alocacoesSheet.getDataRange().getValues();
            // Group allocations by date + period so a team appears as 1 consolidated event
            let groupedAlocacoes = {};
            for (let i = 1; i < aData.length; i++) {
                if (String(aData[i][0]).trim() === String(obraId).trim()) {
                    let rawDate = aData[i][6]; // Timestamp created
                    let timestamp = rawDate instanceof Date ? rawDate.getTime() : new Date(rawDate).getTime();
                    if (isNaN(timestamp) || timestamp === 0) timestamp = new Date(aData[i][4]).getTime(); // fallback to start date
                    if (isNaN(timestamp)) timestamp = 1;
                    
                    let rawWorker = String(aData[i][2]).trim();
                    let workerName = colabMap[rawWorker] ? `${colabMap[rawWorker]} (${rawWorker})` : rawWorker;
                    let role = String(aData[i][3]).trim();
                    let pStart = parseDateHelper(aData[i][4]);
                    let pEnd = parseDateHelper(aData[i][5]);
                    if (pStart && (!alocStart || pStart.getTime() < alocStart.getTime())) alocStart = pStart;
                    if (pEnd && (!alocEnd || pEnd.getTime() > alocEnd.getTime())) alocEnd = pEnd;

                    let dIni = formatDateOnly(aData[i][4]);
                    let dFim = formatDateOnly(aData[i][5]);
                    let dateStr = formatDateOnly(rawDate);
                    let groupKey = `${dateStr}__${dIni}__${dFim}`;
                    
                    if (!groupedAlocacoes[groupKey]) {
                        groupedAlocacoes[groupKey] = {
                            timestamp: timestamp,
                            dateStr: dateStr,
                            workers: [],
                            desc: `Período: ${dIni} a ${dFim}`
                        };
                    }
                    let workerLabel = role ? `${workerName} (${role})` : workerName;
                    if (!groupedAlocacoes[groupKey].workers.includes(workerLabel)) {
                        groupedAlocacoes[groupKey].workers.push(workerLabel);
                    }
                }
            }
            
            let alocIdx = 0;
            for (let gk in groupedAlocacoes) {
                let g = groupedAlocacoes[gk];
                let workersList = g.workers.join(" • ");
                logs.push({
                    rowId: "aloc-" + g.timestamp + "-" + (alocIdx++),
                    timestamp: g.timestamp,
                    stageOrder: 8,
                    data: g.dateStr,
                    nome: "Coordenação",
                    cargo: "Office",
                    area: "Operações",
                    atividade: "Equipa Destacada",
                    horaIn: "",
                    horaOut: "",
                    tro: 0,
                    estado: "Alocação", // Special state for timeline
                    perc: 0,
                    volPoured: 0,
                    fotoAntes: "",
                    fotoDepois: "",
                    notas: `<b>Equipa:</b> ${workersList}<br>${g.desc}`
                });
            }
        }
    } catch(e) { console.warn("Aviso DB-Alocacoes: " + e.message); }

    // Ensure Início Planeado milestone is added if prevIni was empty in DB-Obras but present in DB-Alocacoes
    if ((!prevIni || prevIni === "-") && alocStart) {
        addMilestone(alocStart, "Início Planeado", `A obra foi agendada no painel de Coordenação.`, 7);
    }

    // --- 7. Master Chronological Sort! (Newest events at the top) ---
    logs.sort((a, b) => b.timestamp - a.timestamp);

    // --- 8. Build Milestones for Tab 1 (Pre-award & Operations Setup - Newest to Oldest) ---
    let milestones = logs.filter(l => l.estado === "Milestone" || l.estado === "Alocação" || (l.rowId && (String(l.rowId).startsWith("sys-") || String(l.rowId).startsWith("aloc-"))));
    milestones.sort((a, b) => ((b.stageOrder || 0) - (a.stageOrder || 0)) || (b.timestamp - a.timestamp));

    // --- 9. Build Photo & Video Gallery for Tab 3 (DB-Registo_Obra + Google Drive Folder) ---
    let photos = [];
    let seenDriveIds = new Set();

    logs.forEach((l, idx) => {
        if (l.fotoAntes && l.fotoAntes.includes("http")) {
            let fid = extractDriveFileId(l.fotoAntes);
            if (fid) seenDriveIds.add(fid);
            photos.push({
                id: "ph-ant-" + (l.rowId || idx),
                fileId: fid || "",
                url: l.fotoAntes,
                thumbUrl: l.fotoAntes,
                type: "antes",
                mediaType: "image",
                source: "terreno",
                timestamp: l.timestamp || 0,
                date: l.data || "",
                atividade: l.atividade || "Geral",
                area: l.area || "Geral",
                nome: l.nome || "",
                notas: l.notas || ""
            });
        }
        if (l.fotoDepois && l.fotoDepois.includes("http")) {
            let fid = extractDriveFileId(l.fotoDepois);
            if (fid) seenDriveIds.add(fid);
            photos.push({
                id: "ph-dep-" + (l.rowId || idx),
                fileId: fid || "",
                url: l.fotoDepois,
                thumbUrl: l.fotoDepois,
                type: "depois",
                mediaType: "image",
                source: "terreno",
                timestamp: l.timestamp || 0,
                date: l.data || "",
                atividade: l.atividade || "Geral",
                area: l.area || "Geral",
                nome: l.nome || "",
                notas: l.notas || ""
            });
        }
    });

    // --- 9.5 Scan Project Google Drive Folder (01.04 - Processos) for Dropped Photos & Videos ---
    try {
        const rootFolderId = typeof PROCESSOS_ROOT_FOLDER_ID !== 'undefined' ? PROCESSOS_ROOT_FOLDER_ID : "1DXrLQsa3S_HowyIoGZddcjGTMqEDzScU";
        const rootFolder = DriveApp.getFolderById(rootFolderId);
        let matchedFoldersMap = {};

        const addMatchedFolder = (f) => {
            if (f) matchedFoldersMap[f.getId()] = f;
        };

        // 1. Try exact title matches first (fast index lookup)
        let exactTitles = [];
        if (projName) exactTitles.push(projName);
        if (pcRef) exactTitles.push(pcRef);
        if (obraId && projName) exactTitles.push(`${obraId} - ${projName}`);
        if (obraId) exactTitles.push(String(obraId).trim());

        exactTitles.forEach(title => {
            let safeT = String(title || "").trim().replace(/\\/g, "\\\\").replace(/'/g, "\\'");
            if (!safeT) return;
            try {
                let iter = rootFolder.searchFolders(`title = '${safeT}' and trashed = false`);
                while (iter.hasNext()) addMatchedFolder(iter.next());
            } catch (e) {}
        });

        // 2. Fallback to partial 'title contains' matches if no exact folder title matched
        if (Object.keys(matchedFoldersMap).length === 0) {
            let partialTerms = [];
            if (projName && projName.trim().length >= 3) partialTerms.push(projName.trim());
            if (basePc && basePc.trim().length >= 3) partialTerms.push(basePc.trim());
            if (obraId && String(obraId).trim().length >= 3) partialTerms.push(String(obraId).trim());

            partialTerms.forEach(term => {
                let safeTerm = String(term).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
                try {
                    let iter = rootFolder.searchFolders(`title contains '${safeTerm}' and trashed = false`);
                    while (iter.hasNext()) addMatchedFolder(iter.next());
                } catch (e) {}
            });
        }

        // 3. Fallback: direct child scan (handles trailing spaces/case) or global Drive folder match
        if (Object.keys(matchedFoldersMap).length === 0) {
            let targetNamesLower = exactTitles.map(t => String(t || "").trim().toLowerCase()).filter(Boolean);
            try {
                let allSub = rootFolder.getFolders();
                while (allSub.hasNext()) {
                    let f = allSub.next();
                    let fNameLower = String(f.getName() || "").trim().toLowerCase();
                    if (targetNamesLower.includes(fNameLower)) {
                        addMatchedFolder(f);
                    }
                }
            } catch (e) {}

            if (Object.keys(matchedFoldersMap).length === 0) {
                exactTitles.forEach(title => {
                    let safeT = String(title || "").trim().replace(/\\/g, "\\\\").replace(/'/g, "\\'");
                    if (!safeT || safeT.length < 3) return;
                    try {
                        let gIter = DriveApp.searchFolders(`title = '${safeT}' and trashed = false`);
                        while (gIter.hasNext()) addMatchedFolder(gIter.next());
                    } catch (e) {}
                });
            }
        }

        const scriptCache = CacheService.getScriptCache();

        const ensureFolderViewable = (folder) => {
            try {
                if (folder.getSharingAccess() !== DriveApp.Access.ANYONE_WITH_LINK) {
                    folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
                }
            } catch (e) {}
        };

        const ensureFilePublicLink = (file, fileId) => {
            const cacheKey = "drv_pub_" + fileId;
            try {
                if (scriptCache && scriptCache.get(cacheKey)) return;
            } catch (ce) {}

            let sharedOk = false;
            try {
                if (file.getSharingAccess() === DriveApp.Access.ANYONE_WITH_LINK) {
                    sharedOk = true;
                } else {
                    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
                    sharedOk = true;
                }
            } catch (shareErr) {
                // Fallback for Google Shared Drives (Drives Partilhados) using Advanced Drive API v2
                try {
                    if (typeof Drive !== "undefined" && Drive.Permissions) {
                        Drive.Permissions.insert(
                            { role: "reader", type: "anyone", withLink: true },
                            fileId,
                            { supportsAllDrives: true, supportsTeamDrives: true }
                        );
                        sharedOk = true;
                    }
                } catch (advErr) {}
            }

            if (sharedOk && scriptCache) {
                try { scriptCache.put(cacheKey, "1", 21600); } catch (ce) {}
            }
        };

        const processDriveMediaFile = (file, folderLabel) => {
            try {
                let mime = String(file.getMimeType() || "").toLowerCase();
                let rawName = String(file.getName() || "").trim();
                let nameLower = rawName.toLowerCase();
                let isImage = mime.startsWith("image/") || /\.(jpg|jpeg|png|gif|webp|bmp|heic|heif|svg)$/i.test(nameLower);
                let isVideo = mime.startsWith("video/") || /\.(mp4|mov|avi|mkv|webm|3gp|m4v)$/i.test(nameLower);
                if (!isImage && !isVideo) return;

                let fileId = file.getId();
                if (seenDriveIds.has(fileId)) return;
                seenDriveIds.add(fileId);

                ensureFilePublicLink(file, fileId);

                let folderLower = String(folderLabel || "").toLowerCase();

                let cleanTitle = rawName.replace(/\.[a-zA-Z0-9]{2,5}$/, "").replace(/[_-]+/g, " ").trim();
                if (/^(antes|depois)\s*\d+$/i.test(cleanTitle)) {
                    cleanTitle = "Registo Fotográfico (Drive)";
                } else if (/^foto\s*local\s*\d+/i.test(cleanTitle)) {
                    cleanTitle = "Fotografia de Vistoria / Local";
                }

                let pType = "drive";
                if (nameLower.includes("antes") || folderLower.includes("antes")) {
                    pType = "antes";
                } else if (nameLower.includes("depois") || folderLower.includes("depois")) {
                    pType = "depois";
                } else if (isVideo) {
                    pType = "video";
                }

                let createdDate = file.getDateCreated();
                let createdTs = createdDate instanceof Date ? createdDate.getTime() : 0;

                let areaLabel = "Google Drive";
                if (folderLabel && !/^(1\s*-\s*fotos\s*terreno|03_fotos_terreno|05_vistorias)$/i.test(folderLabel.trim())) {
                    areaLabel = folderLabel.trim();
                }

                photos.push({
                    id: "drv-" + fileId,
                    fileId: fileId,
                    url: isVideo ? `https://drive.google.com/file/d/${fileId}/preview` : `https://lh3.googleusercontent.com/d/${fileId}`,
                    thumbUrl: isVideo ? `https://drive.google.com/thumbnail?id=${fileId}&sz=w800` : `https://lh3.googleusercontent.com/d/${fileId}`,
                    driveUrl: file.getUrl(),
                    type: pType,
                    mediaType: isVideo ? "video" : "image",
                    source: "drive",
                    timestamp: createdTs,
                    date: formatDateOnly(createdDate),
                    atividade: cleanTitle || (isVideo ? "Vídeo de Obra" : "Fotografia de Obra"),
                    area: areaLabel,
                    nome: "Google Drive",
                    notas: rawName
                });
            } catch (fe) {}
        };

        const scanFolderMedia = (folder, label, depth) => {
            if (!folder || depth > 2) return;
            ensureFolderViewable(folder);
            try {
                const fIter = folder.getFiles();
                while (fIter.hasNext()) {
                    processDriveMediaFile(fIter.next(), label);
                }
            } catch (e) {}

            if (depth < 2) {
                try {
                    const subIter = folder.getFolders();
                    while (subIter.hasNext()) {
                        let sub = subIter.next();
                        let subName = String(sub.getName() || "").trim();
                        let subLower = subName.toLowerCase();
                        // Skip administrative/document folders (Plantas, Propostas, Autos, Faturas)
                        if (subLower.includes("planta") || subLower.includes("proposta") || subLower.includes("auto") || subLower.includes("termo") || subLower.includes("fatura") || subLower.includes("orcamento") || subLower.includes("orçamento")) {
                            continue;
                        }
                        scanFolderMedia(sub, subName, depth + 1);
                    }
                } catch (e) {}
            }
        };

        Object.keys(matchedFoldersMap).forEach(fId => {
            let pFolder = matchedFoldersMap[fId];
            scanFolderMedia(pFolder, "Google Drive", 0);
        });
    } catch (driveErr) {
        console.warn("Aviso ao ler pasta Google Drive da obra: " + driveErr.message);
    }

    // Sort gallery newest first
    photos.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    // --- 10. Mathematical Projection Engine (Dynamic End Date Calculation) ---
    let today = new Date();
    today.setHours(0, 0, 0, 0);

    let P = 0;
    if (typeof progVal === 'number') {
        P = progVal > 1 ? progVal : progVal * 100;
    } else if (progVal) {
        let pNum = parseFloat(String(progVal).replace('%', '').replace(',', '.'));
        if (!isNaN(pNum)) P = pNum > 1 ? pNum : pNum * 100;
    }
    if (P === 0 && progressArr.length > 0) {
        let sumPerc = 0;
        progressArr.forEach(p => { sumPerc += (p.perc || 0); });
        P = Math.round(sumPerc / progressArr.length);
    }
    P = Math.max(0, Math.min(100, Math.round(P)));

    let minZoneStart = null;
    let maxZoneEnd = null;
    rawZonas.forEach(z => {
        let s = parseDateHelper(z.start);
        let e = parseDateHelper(z.end);
        if (s && (!minZoneStart || s.getTime() < minZoneStart.getTime())) minZoneStart = s;
        if (e && (!maxZoneEnd || e.getTime() > maxZoneEnd.getTime())) maxZoneEnd = e;
    });

    let earliestLogDate = null;
    logs.forEach(l => {
        if (l.estado !== "Milestone" && l.estado !== "Alocação" && l.timestamp > 0) {
            let ld = new Date(l.timestamp);
            if (!isNaN(ld.getTime()) && (!earliestLogDate || ld.getTime() < earliestLogDate.getTime())) {
                earliestLogDate = ld;
            }
        }
    });

    let dStart = parseDateHelper(dIniVal) || parseDateHelper(prevIni) || alocStart || minZoneStart || earliestLogDate || parseDateHelper(dataAdj) || parseDateHelper(dataCria) || today;
    dStart.setHours(0, 0, 0, 0);

    let dBaseline = parseDateHelper(dBaselineVal) || alocEnd || maxZoneEnd;
    if (!dBaseline && rawZonas.length > 0) {
        let lastEnd = rawZonas[rawZonas.length - 1].end;
        dBaseline = parseDateHelper(lastEnd);
    }
    if (!dBaseline) {
        dBaseline = new Date(dStart.getTime() + 14 * 24 * 60 * 60 * 1000);
    }
    dBaseline.setHours(0, 0, 0, 0);

    // Defensive Swap: If start date is after baseline finish date, swap them
    if (dStart.getTime() > dBaseline.getTime()) {
        let tmp = dStart;
        dStart = dBaseline;
        dBaseline = tmp;
    }

    // If progress has occurred (P > 0), the job cannot have started in the future
    if (P > 0 && dStart.getTime() > today.getTime()) {
        let pPrev = parseDateHelper(prevIni) || alocStart;
        if (pPrev && pPrev.getTime() <= today.getTime()) {
            dStart = new Date(pPrev.getTime());
        } else if (minZoneStart && minZoneStart.getTime() <= today.getTime()) {
            dStart = new Date(minZoneStart.getTime());
        } else if (earliestLogDate && earliestLogDate.getTime() <= today.getTime()) {
            dStart = new Date(earliestLogDate.getTime());
        } else if (dataAdj && parseDateHelper(dataAdj) && parseDateHelper(dataAdj).getTime() <= today.getTime()) {
            dStart = new Date(parseDateHelper(dataAdj).getTime());
        } else {
            dStart = new Date(today.getTime());
        }
        dStart.setHours(0, 0, 0, 0);
    }

    if (dBaseline.getTime() <= dStart.getTime()) {
        dBaseline = new Date(dStart.getTime() + 14 * 24 * 60 * 60 * 1000);
        dBaseline.setHours(0, 0, 0, 0);
    }

    let elapsedDays = Math.max(1, Math.round((today.getTime() - dStart.getTime()) / (1000 * 60 * 60 * 24)));
    let dProjected = null;
    let deltaDays = 0;
    let forecastStatus = "on_track";
    let remainingDays = 0;
    let dailyRate = 0;

    let safeEstadoStr = (estadoKanban || "").toLowerCase();
    if (P >= 100 || safeEstadoStr.includes("conclu") || safeEstadoStr.includes("termin")) {
        dProjected = parseDateHelper(dFimRealVal) || today;
        dProjected.setHours(0, 0, 0, 0);
        deltaDays = Math.round((dBaseline.getTime() - dProjected.getTime()) / (1000 * 60 * 60 * 24));
        forecastStatus = deltaDays >= 0 ? "completed_ahead" : "completed_delayed";
        dailyRate = elapsedDays > 0 ? parseFloat((100 / elapsedDays).toFixed(1)) : 0;
    } else if (P > 0) {
        dailyRate = parseFloat((P / elapsedDays).toFixed(2));
        if (dailyRate > 0) {
            let remainingP = 100 - P;
            remainingDays = Math.max(1, Math.round(remainingP / dailyRate));
            dProjected = new Date(today.getTime() + remainingDays * 24 * 60 * 60 * 1000);
            dProjected.setHours(0, 0, 0, 0);
            deltaDays = Math.round((dBaseline.getTime() - dProjected.getTime()) / (1000 * 60 * 60 * 24));
            if (deltaDays > 0) {
                forecastStatus = "ahead";
            } else if (deltaDays < 0) {
                forecastStatus = "delayed";
            } else {
                forecastStatus = "on_track";
            }
        } else {
            dProjected = new Date(dBaseline.getTime());
            forecastStatus = "on_track";
        }
    } else {
        dProjected = new Date(dBaseline.getTime());
        forecastStatus = "planned";
        deltaDays = 0;
    }

    let obraInfo = {
        dataInicio: formatDateOnly(dStart),
        dataInicioIso: dStart.toISOString(),
        dataBaselineFim: formatDateOnly(dBaseline),
        dataBaselineFimIso: dBaseline.toISOString(),
        dataProjectedFim: formatDateOnly(dProjected),
        dataProjectedFimIso: dProjected.toISOString(),
        progresso: P,
        deltaDays: deltaDays,
        forecastStatus: forecastStatus,
        elapsedDays: elapsedDays,
        remainingDays: remainingDays,
        dailyRate: dailyRate
    };

    // --- 11. Build Gantt Tasks with Attached Logs & Photos for Modal Popup ---
    let ganttTasks = [];
    let minTaskTime = Infinity;
    let maxTaskTime = -Infinity;

    let tasksSource = rawZonas.length > 0 ? rawZonas : progressArr.map((pa, idx) => {
        let parts = pa.task.split(" - ");
        return {
            id: "prog-" + idx,
            atividade: parts[0] || pa.task,
            area: parts[1] || "Geral",
            qty: pa.planned || 0,
            un: pa.un || "un",
            oficial: "",
            start: dStart,
            end: dBaseline
        };
    });

    tasksSource.forEach((t, idx) => {
        let tStart = parseDateHelper(t.start);
        if (!tStart) {
            let offset = Math.min(idx * 2, 20);
            tStart = new Date(dStart.getTime() + offset * 24 * 60 * 60 * 1000);
        }
        tStart.setHours(0, 0, 0, 0);

        let tEnd = parseDateHelper(t.end);
        if (!tEnd) {
            tEnd = new Date(tStart.getTime() + 7 * 24 * 60 * 60 * 1000);
        }
        tEnd.setHours(0, 0, 0, 0);
        if (tEnd.getTime() < tStart.getTime()) {
            tEnd = new Date(tStart.getTime() + 24 * 60 * 60 * 1000);
        }

        if (tStart.getTime() < minTaskTime) minTaskTime = tStart.getTime();
        if (tEnd.getTime() > maxTaskTime) maxTaskTime = tEnd.getTime();

        let kAct = `${t.atividade} - ${t.area}`;
        let progObj = progressMap[kAct] || {};
        let perc = progObj.latestPerc !== undefined ? progObj.latestPerc : 0;
        if (perc === 0 && P >= 100) perc = 100;

        let status = "pending";
        if (perc >= 100) status = "completed";
        else if (perc > 0) status = "in_progress";
        else if (today.getTime() > tEnd.getTime()) status = "delayed";
        else status = "pending";

        let durDays = Math.max(1, Math.round((tEnd.getTime() - tStart.getTime()) / (1000 * 60 * 60 * 24)));

        // Match field logs and photos for this activity AND zone
        let taskLogs = [];
        let taskPhotos = [];
        let tAtivNorm = String(t.atividade || "").trim().toLowerCase();
        let tAreaNorm = String(t.area || "").trim().toLowerCase();
        logs.forEach(l => {
            if (l.estado !== "Milestone" && l.estado !== "Alocação") {
                let lAtivNorm = String(l.atividade || "").trim().toLowerCase();
                let lAreaNorm = String(l.area || "").trim().toLowerCase();
                let matchAtiv = lAtivNorm && (lAtivNorm === tAtivNorm || lAtivNorm.includes(tAtivNorm));
                let matchArea = !tAreaNorm || tAreaNorm === "geral" || tAreaNorm === "zona única" || lAreaNorm === tAreaNorm;
                if (matchAtiv && matchArea) {
                    taskLogs.push(l);
                    if (l.fotoAntes && l.fotoAntes.includes("http")) {
                        taskPhotos.push({ url: l.fotoAntes, type: "antes", date: l.data, nome: l.nome, notas: l.notas });
                    }
                    if (l.fotoDepois && l.fotoDepois.includes("http")) {
                        taskPhotos.push({ url: l.fotoDepois, type: "depois", date: l.data, nome: l.nome, notas: l.notas });
                    }
                }
            }
        });

        ganttTasks.push({
            id: t.id || ("task-" + idx),
            name: t.atividade,
            atividade: t.atividade,
            zone: t.area,
            area: t.area,
            qty: t.qty,
            un: t.un,
            oficial: t.oficial || "",
            startDate: Utilities.formatDate(tStart, "Europe/Lisbon", "yyyy-MM-dd"),
            endDate: Utilities.formatDate(tEnd, "Europe/Lisbon", "yyyy-MM-dd"),
            startDisplay: formatDateOnly(tStart),
            endDisplay: formatDateOnly(tEnd),
            durationDays: durDays,
            progressPerc: perc,
            status: status,
            logs: taskLogs,
            photos: taskPhotos
        });
    });

    const responsePayload = { 
        success: true, 
        obraInfo: obraInfo, 
        ganttTasks: ganttTasks, 
        ganttMinDate: minTaskTime !== Infinity ? formatDateOnly(new Date(minTaskTime)) : formatDateOnly(dStart),
        ganttMaxDate: maxTaskTime !== -Infinity ? formatDateOnly(new Date(maxTaskTime)) : formatDateOnly(dBaseline),
        milestones: milestones,
        photos: photos,
        logs: logs, 
        progress: progressArr 
    };
    return JSON.parse(JSON.stringify(responsePayload));
  } catch (e) { 
    return { success: false, message: e.message }; 
  }
}

// =========================================================
// 🚀 NEW: TIMELINE ADMIN EDIT FUNCTION
// =========================================================
function updateDiarioLog(rowId, newTro, newPerc, newEstado) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const regSheet = ss.getSheetByName("DB-Registo_Obra");
    
    if (!regSheet) throw new Error("Aba DB-Registo_Obra não encontrada.");
    
    let row = parseInt(rowId, 10);
    if (isNaN(row) || row < 2) throw new Error("ID de linha inválido.");

    // Update the exact columns based on DB structure
    // Col K (11) = TRO, Col L (12) = Estado, Col M (13) = Perc
    regSheet.getRange(row, 11).setValue(parseFloat(newTro) || 0);
    regSheet.getRange(row, 12).setValue(String(newEstado).trim());
    regSheet.getRange(row, 13).setValue(parseFloat(newPerc) || 0);

    return { success: true };
  } catch (error) {
    return { success: false, message: error.message };
  }
}

// =========================================================
// 🚀 ATIVIDADES & PROGRESSO DA OBRA (MODAL COORDENAÇÃO)
// =========================================================

function getAtividadesProgressoData(obraId) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const obrasSheet = ss.getSheetByName("DB-Obras");
    const zonasSheet = ss.getSheetByName("DB-Zonas_Obra");
    const regSheet = ss.getSheetByName("DB-Registo_Obra");
    const colabSheet = ss.getSheetByName("DB-Colaboradores");

    const normId = (val) => String(val || "").trim().toLowerCase().replace(/^(obra-|obr-|pc-)/i, "");
    const isIdMatch = (a, b) => {
      let na = normId(a);
      let nb = normId(b);
      return na && nb && (na === nb || na.includes(nb) || nb.includes(na));
    };

    // 1. Obra Info
    let obraInfo = null;
    if (obrasSheet) {
      const oData = obrasSheet.getDataRange().getValues();
      for (let i = 1; i < oData.length; i++) {
        let rId = String(oData[i][5] || oData[i][0] || "").trim();
        if (isIdMatch(rId, obraId)) {
          let rawProg = oData[i][19];
          let progNum = 0;
          if (rawProg instanceof Date && !isNaN(rawProg.getTime())) {
            let h = rawProg.getHours(), m = rawProg.getMinutes(), s = rawProg.getSeconds();
            progNum = Math.round(((h * 3600 + m * 60 + s) / 86400) * 100);
          } else if (typeof rawProg === 'number') {
            progNum = rawProg > 1 ? rawProg : rawProg * 100;
          } else if (rawProg) {
            progNum = parseFloat(String(rawProg).replace(/%/g, '').replace(/,/g, '.')) || 0;
          }

          let equipaStr = "";
          if (oData[i][13]) equipaStr += oData[i][13];
          if (oData[i][14]) equipaStr += (equipaStr ? " / " : "") + oData[i][14];

          obraInfo = {
            obraId: rId,
            cliente: String(oData[i][2] || "").trim(),
            projeto: String(oData[i][3] || "").trim(),
            pcRef: String(oData[i][4] || "").trim(),
            equipa: equipaStr,
            progresso: Math.round(progNum),
            estado: String(oData[i][20] || "Em Execução").trim()
          };
          break;
        }
      }
    }

    if (!obraInfo) {
      obraInfo = { obraId: obraId, cliente: "-", projeto: "Obra " + obraId, pcRef: "-", equipa: "-", progresso: 0, estado: "Em Execução" };
    }

    // Build comprehensive ID aliases (OBRA-, PC-, O-, raw digits)
    let targetIds = new Set();
    [obraId, obraInfo.obraId, obraInfo.pcRef].forEach(v => {
      if (!v) return;
      let s = String(v).trim().toLowerCase();
      targetIds.add(s);
      let clean = s.split(" - ")[0].split(".")[0].trim();
      targetIds.add(clean);
      let digits = clean.replace(/^(obra-|obr-|pc-|o-)/i, '').trim();
      if (digits) {
        targetIds.add(digits);
        targetIds.add("obra-" + digits);
        targetIds.add("pc-" + digits);
        targetIds.add("o-" + digits);
      }
    });

    const isMatchAny = (val) => {
      if (!val) return false;
      let s = String(val).trim().toLowerCase();
      let clean = s.split(" - ")[0].split(".")[0].trim();
      let digits = clean.replace(/^(obra-|obr-|pc-|o-)/i, '').trim();
      if (targetIds.has(s) || targetIds.has(clean)) return true;
      if (digits && targetIds.has(digits)) return true;
      if (digits && digits.length >= 4) {
        for (let tid of targetIds) {
          if (tid.length >= 4 && (tid.includes(digits) || digits.includes(tid))) return true;
        }
      }
      return false;
    };

    // 2. Colaboradores for official select dropdown
    let colaboradores = [];
    if (colabSheet) {
      const cData = colabSheet.getDataRange().getValues();
      for (let i = 1; i < cData.length; i++) {
        let cId = String(cData[i][0] || "").trim();
        let cNome = String(cData[i][1] || "").trim();
        let cCargo = String(cData[i][2] || "").trim();
        let cAtivo = cData[i][4] !== false && String(cData[i][4]).toLowerCase() !== "inativo";
        if (cNome && cAtivo) {
          colaboradores.push({ id: cId, nome: cNome, cargo: cCargo });
        }
      }
    }

    // 3. Field Reports from DB-Registo_Obra (latest report per activity + area)
    let fieldReports = {};
    if (regSheet && regSheet.getLastRow() > 1) {
      const rData = regSheet.getDataRange().getValues();
      for (let i = 1; i < rData.length; i++) {
        let rOid = String(rData[i][1] || "").trim();
        if (isMatchAny(rOid)) {
          let rArea = String(rData[i][6] || "").trim();
          let rAtiv = String(rData[i][7] || "").trim();
          let rPerc = parseFloat(rData[i][12]) || 0;
          let rEstado = String(rData[i][11] || "").trim();
          let rWorker = String(rData[i][4] || "").trim();
          let rDataStr = String(rData[i][3] || "").trim();
          let rFotoAntes = String(rData[i][13] || "").trim();
          let rFotoDepois = String(rData[i][14] || "").trim();
          let rNotas = String(rData[i][15] || "").trim();
          // Strip auto-prepended [Coordenação] prefix and default status text so it doesn't accumulate on re-saves
          rNotas = rNotas.replace(/^(\[Coordenação\]\s*)+/i, "").trim();
          if (/^progresso atualizado para \d+(\.\d+)?%$/i.test(rNotas)) {
            rNotas = "";
          }
          let rQtd = String(rData[i][16] || "").trim();

          let key = `${rAtiv.toLowerCase()}__${rArea.toLowerCase()}`;
          let existing = fieldReports[key];

          let finalFotoAntes = rFotoAntes || (existing ? existing.fotoAntes : "");
          let finalFotoDepois = rFotoDepois || (existing ? existing.fotoDepois : "");

          // Protect previous real progress from accidental 0% overwrites
          let isDummyZeroOverwrite = existing && existing.perc > 0 && rPerc === 0 && rWorker === 'Coordenação' && (!rNotas || rNotas.includes('0%'));

          if (!isDummyZeroOverwrite) {
            fieldReports[key] = {
              perc: rPerc,
              estado: rEstado || (rPerc >= 100 ? "Concluída" : (rPerc > 0 ? "Em Curso" : "Por Iniciar")),
              worker: rWorker,
              data: rDataStr,
              notas: rNotas,
              qtdProduzida: rQtd,
              fotoAntes: finalFotoAntes,
              fotoDepois: finalFotoDepois,
              rowId: i + 1
            };
          } else {
            if (finalFotoAntes) existing.fotoAntes = finalFotoAntes;
            if (finalFotoDepois) existing.fotoDepois = finalFotoDepois;
          }
        }
      }
    }

    // Helper to format dates YYYY-MM-DD
    const formatDateInput = (val) => {
      if (!val || val === "-") return "";
      if (val instanceof Date && !isNaN(val.getTime())) {
        return Utilities.formatDate(val, "Europe/Lisbon", "yyyy-MM-dd");
      }
      try {
        let d = new Date(val);
        if (!isNaN(d.getTime())) return Utilities.formatDate(d, "Europe/Lisbon", "yyyy-MM-dd");
      } catch(e) {}
      let s = String(val).trim();
      if (s.includes("/")) {
        let p = s.split("/");
        if (p.length === 3) return `${p[2]}-${String(p[1]).padStart(2,'0')}-${String(p[0]).padStart(2,'0')}`;
      }
      return s.length === 10 ? s : "";
    };

    // 4. Tasks from DB-Zonas_Obra
    let tasks = [];
    let matchedKeys = new Set();
    let uniqueAtividades = new Set();

    if (zonasSheet && zonasSheet.getLastRow() > 1) {
      const zData = zonasSheet.getDataRange().getValues();
      let seenKeys = new Set();
      for (let i = 1; i < zData.length; i++) {
        let actName = String(zData[i][2] || "").trim();
        if (actName) uniqueAtividades.add(actName);

        let zOid = String(zData[i][0] || "").trim();
        if (isMatchAny(zOid)) {
          let tId = String(zData[i][10] || "").trim() || ("task-" + i);
          let area = String(zData[i][3] || "").trim() || "Zona Única";
          let key = `${actName.toLowerCase()}__${area.toLowerCase()}`;

          // DEDUPLICATE: Skip duplicate rows for same activity & zone
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          matchedKeys.add(key);

          let qty = parseFloat(zData[i][4]) || 0;
          let un = String(zData[i][5] || "").trim() || "un";
          let oficial = String(zData[i][6] || "").trim();
          let start = formatDateInput(zData[i][7]);
          let end = formatDateInput(zData[i][8]);
          let zCroquis = String(zData[i][9] || "").trim();

          let rep = fieldReports[key] || null;
          if (!rep) {
            for (let fKey in fieldReports) {
              if (fKey.startsWith(actName.toLowerCase() + "__")) {
                rep = fieldReports[fKey];
                break;
              }
            }
          }

          let perc = rep ? rep.perc : 0;
          let estado = rep ? rep.estado : (perc >= 100 ? "Concluída" : (perc > 0 ? "Em Curso" : "Por Iniciar"));

          tasks.push({
            id: tId,
            atividade: actName,
            area: area,
            qty: qty,
            un: un,
            oficial: oficial,
            start: start,
            end: end,
            perc: perc,
            estado: estado,
            notas: rep ? rep.notas : "",
            fotoAntes: rep ? (rep.fotoAntes || "") : (zCroquis.includes("http") ? zCroquis : ""),
            fotoDepois: rep ? (rep.fotoDepois || "") : "",
            lastReport: rep ? {
              worker: rep.worker,
              data: rep.data,
              perc: rep.perc,
              estado: rep.estado,
              notas: rep.notas,
              qtdProduzida: rep.qtdProduzida
            } : null
          });
        }
      }
    }

    // 4b. Fallback: If DB-Zonas_Obra has no tasks yet, load items from DB-Itens_Obra!
    const itensSheet = ss.getSheetByName("DB-Itens_Obra");
    if (tasks.length === 0 && itensSheet && itensSheet.getLastRow() > 1) {
      const itData = itensSheet.getDataRange().getValues();
      for (let i = 1; i < itData.length; i++) {
        let itOid = String(itData[i][0] || "").trim();
        if (isMatchAny(itOid)) {
          let actName = String(itData[i][1] || "").trim();
          if (!actName) continue;
          uniqueAtividades.add(actName);

          let un = String(itData[i][2] || "").trim() || "un";
          let qty = parseFloat(itData[i][3]) || 0;
          let rawProg = itData[i][7]; // Col H: Progresso %
          let perc = 0;
          if (typeof rawProg === 'number') perc = rawProg > 1 ? rawProg : rawProg * 100;
          else if (rawProg) perc = parseFloat(String(rawProg).replace('%', '').replace(',', '.')) || 0;
          perc = Math.min(100, Math.max(0, Math.round(perc)));

          let key = `${actName.toLowerCase()}__zona única`;
          matchedKeys.add(key);
          let rep = fieldReports[key] || null;
          if (!rep) {
            for (let fKey in fieldReports) {
              if (fKey.startsWith(actName.toLowerCase() + "__")) {
                rep = fieldReports[fKey];
                break;
              }
            }
          }

          if (rep && typeof rep.perc === 'number') {
            perc = rep.perc;
          }

          let estado = rep ? rep.estado : (perc >= 100 ? "Concluída" : (perc > 0 ? "Em Curso" : "Por Iniciar"));

          tasks.push({
            id: "item-" + i,
            atividade: actName,
            area: "Zona Única",
            qty: qty,
            un: un,
            oficial: "",
            start: "",
            end: "",
            perc: perc,
            estado: estado,
            notas: rep ? rep.notas : "",
            fotoAntes: rep ? (rep.fotoAntes || "") : "",
            fotoDepois: rep ? (rep.fotoDepois || "") : "",
            lastReport: rep ? {
              worker: rep.worker,
              data: rep.data,
              perc: rep.perc,
              estado: rep.estado,
              notas: rep.notas,
              qtdProduzida: rep.qtdProduzida
            } : null
          });
        }
      }
    }

    // 4c. Secondary Fallback: If still no tasks, load lines from DB-Orcamentos_Linhas
    if (tasks.length === 0) {
      const orcSheet = ss.getSheetByName("DB-Orcamentos_Linhas");
      if (orcSheet && orcSheet.getLastRow() > 1) {
        const orcData = orcSheet.getDataRange().getValues();
        let seenAtiv = new Set();
        for (let i = 1; i < orcData.length; i++) {
          let orcId = String(orcData[i][3] || "").trim(); // Col D: ID Proposta / Orçamento
          if (isMatchAny(orcId)) {
            let actName = String(orcData[i][11] || "").trim(); // Col L: Atividade
            let elemento = String(orcData[i][18] || "").trim(); // Col S: Elemento
            let displayAct = elemento ? `${actName} - ${elemento}` : actName;
            if (!displayAct || seenAtiv.has(displayAct.toLowerCase())) continue;
            seenAtiv.add(displayAct.toLowerCase());
            uniqueAtividades.add(displayAct);

            let un = String(orcData[i][12] || "").trim() || "un";
            let qty = parseFloat(orcData[i][13]) || 0;

            tasks.push({
              id: "orc-" + i,
              atividade: displayAct,
              area: elemento || "Zona Única",
              qty: qty,
              un: un,
              oficial: "",
              start: "",
              end: "",
              perc: 0,
              estado: "Por Iniciar",
              notas: "",
              fotoAntes: "",
              fotoDepois: "",
              lastReport: null
            });
          }
        }
      }
    }

    // 5. Also include any field reports from DB-Registo_Obra that had no task in DB-Zonas_Obra / DB-Itens_Obra
    for (let fKey in fieldReports) {
      if (!matchedKeys.has(fKey)) {
        let rep = fieldReports[fKey];
        let parts = fKey.split("__");
        let ativGuess = parts[0] ? (parts[0].charAt(0).toUpperCase() + parts[0].slice(1)) : "Atividade Terreno";
        let areaGuess = parts.slice(1).join(" ") || "Zona Única";
        uniqueAtividades.add(ativGuess);

        tasks.push({
          id: "rep-" + (rep.rowId || Utilities.getUuid()),
          atividade: ativGuess,
          area: areaGuess,
          qty: parseFloat(rep.qtdProduzida) || 0,
          un: "un",
          oficial: rep.worker,
          start: formatDateInput(rep.data),
          end: formatDateInput(rep.data),
          perc: rep.perc,
          estado: rep.estado,
          notas: rep.notas,
          fotoAntes: rep.fotoAntes || "",
          fotoDepois: rep.fotoDepois || "",
          lastReport: {
            worker: rep.worker,
            data: rep.data,
            perc: rep.perc,
            estado: rep.estado,
            notas: rep.notas,
            qtdProduzida: rep.qtdProduzida
          }
        });
      }
    }

    // Standard activity suggestions
    const defaultActivities = [
      "Preparação de Suporte", "Fresagem", "Lixagem de Betão", "Betonagem",
      "Polimento de Betão", "Aplicação de Selante", "Reparação de Fissuras",
      "Tratamento de Juntas", "Pintura Epóxi", "Limpeza e Acabamentos"
    ];
    defaultActivities.forEach(a => uniqueAtividades.add(a));

    return {
      success: true,
      obra: obraInfo,
      tasks: tasks,
      colaboradores: colaboradores,
      catalogoAtividades: Array.from(uniqueAtividades)
    };

  } catch(e) {
    return { success: false, message: e.message };
  }
}

function saveAtividadesProgressoBackend(payload) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch(e) {
    return { success: false, message: "O sistema está ocupado. Por favor tente novamente." };
  }

  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const obrasSheet = ss.getSheetByName("DB-Obras");
    const zonasSheet = ss.getSheetByName("DB-Zonas_Obra");
    const regSheet = ss.getSheetByName("DB-Registo_Obra");
    const itensSheet = ss.getSheetByName("DB-Itens_Obra");

    if (!payload || !payload.obraId) throw new Error("ID da obra não fornecido.");
    const obraId = payload.obraId;
    const pcRef = payload.pcRef || "";
    let rawTasks = payload.tasks || [];

    // Deduplicate tasks by atividade + area
    const tasks = [];
    const seenTaskKeys = new Set();
    for (let t of rawTasks) {
      let key = `${(t.atividade || '').trim().toLowerCase()}__${(t.area || '').trim().toLowerCase()}`;
      if (!seenTaskKeys.has(key)) {
        seenTaskKeys.add(key);
        tasks.push(t);
      }
    }

    // Process photo uploads
    tasks.forEach(t => {
      if (t.newFotoAntes && typeof t.newFotoAntes === 'string' && t.newFotoAntes.includes('base64,')) {
        try {
          let url = uploadTerrenoPhoto(t.newFotoAntes, obraId, payload.projeto || obraId, "ANTES");
          if (url && !url.startsWith("Erro")) {
            t.fotoAntes = url;
          }
        } catch(e) {
          Logger.log("Error uploading fotoAntes: " + e.message);
        }
      }
      if (t.newFotoDepois && typeof t.newFotoDepois === 'string' && t.newFotoDepois.includes('base64,')) {
        try {
          let url = uploadTerrenoPhoto(t.newFotoDepois, obraId, payload.projeto || obraId, "DEPOIS");
          if (url && !url.startsWith("Erro")) {
            t.fotoDepois = url;
          }
        } catch(e) {
          Logger.log("Error uploading fotoDepois: " + e.message);
        }
      }
    });

    // Build comprehensive ID aliases (OBRA-, PC-, O-, raw digits)
    let targetIds = new Set();
    [obraId, pcRef].forEach(v => {
      if (!v) return;
      let s = String(v).trim().toLowerCase();
      targetIds.add(s);
      let clean = s.split(" - ")[0].split(".")[0].trim();
      targetIds.add(clean);
      let digits = clean.replace(/^(obra-|obr-|pc-|o-)/i, '').trim();
      if (digits) {
        targetIds.add(digits);
        targetIds.add("obra-" + digits);
        targetIds.add("pc-" + digits);
        targetIds.add("o-" + digits);
      }
    });

    const isMatchAny = (val) => {
      if (!val) return false;
      let s = String(val).trim().toLowerCase();
      let clean = s.split(" - ")[0].split(".")[0].trim();
      let digits = clean.replace(/^(obra-|obr-|pc-|o-)/i, '').trim();
      if (targetIds.has(s) || targetIds.has(clean)) return true;
      if (digits && targetIds.has(digits)) return true;
      if (digits && digits.length >= 4) {
        for (let tid of targetIds) {
          if (tid.length >= 4 && (tid.includes(digits) || digits.includes(tid))) return true;
        }
      }
      return false;
    };

    // 1. Calculate overall job progress
    let totalQty = 0;
    let completedQty = 0;
    let sumPerc = 0;

    tasks.forEach(t => {
      let q = parseFloat(t.qty) || 0;
      let p = Math.min(100, Math.max(0, parseFloat(t.perc) || 0));
      sumPerc += p;
      if (q > 0) {
        totalQty += q;
        completedQty += (q * (p / 100));
      }
    });

    let overallProgress = 0;
    if (tasks.length > 0) {
      if (totalQty > 0) {
        overallProgress = Math.round((completedQty / totalQty) * 100);
      } else {
        overallProgress = Math.round(sumPerc / tasks.length);
      }
    }
    if (typeof payload.globalProgress === 'number' && !isNaN(payload.globalProgress)) {
      overallProgress = Math.min(100, Math.max(0, Math.round(payload.globalProgress)));
    }

    // 2. Sync DB-Zonas_Obra
    if (zonasSheet) {
      const zData = zonasSheet.getDataRange().getValues();
      let existingRows = [];
      for (let i = zData.length - 1; i >= 1; i--) {
        if (isMatchAny(zData[i][0])) {
          existingRows.push({
            index: i + 1,
            id: String(zData[i][10] || "").trim(),
            atividade: String(zData[i][2] || "").trim(),
            area: String(zData[i][3] || "").trim(),
            matched: false
          });
        }
      }

      tasks.forEach(t => {
        let tId = String(t.id || "").trim();
        if (!tId || tId.startsWith("task-") || tId.startsWith("rep-") || tId.startsWith("item-") || tId.startsWith("orc-")) {
          tId = Utilities.getUuid();
          t.id = tId;
        }

        let rowData = [
          obraId,
          payload.projeto || "",
          t.atividade || "",
          t.area || "Zona Única",
          parseFloat(t.qty) || 0,
          t.un || "un",
          t.oficial || "",
          t.start || "",
          t.end || "",
          t.fotoAntes || "", // croquis / foto antes
          tId
        ];

        let match = existingRows.find(r => r.id && String(r.id).toLowerCase() === tId.toLowerCase() && !r.matched);
        if (!match) {
          match = existingRows.find(r => {
            return !r.matched &&
                   String(r.atividade).trim().toLowerCase() === String(t.atividade).trim().toLowerCase() &&
                   String(r.area).trim().toLowerCase() === String(t.area).trim().toLowerCase();
          });
        }

        if (match) {
          match.matched = true;
          zonasSheet.getRange(match.index, 1, 1, 11).setValues([rowData]);
        } else {
          zonasSheet.appendRow(rowData);
        }
      });

      // Remove deleted tasks if coordinator removed them
      let toDelete = existingRows.filter(r => !r.matched).map(r => r.index).sort((a, b) => b - a);
      toDelete.forEach(idx => zonasSheet.deleteRow(idx));
    }

    // 3. Log progress in DB-Registo_Obra (only when task progress/notes/photos changed)
    const now = new Date();
    const dateStr = Utilities.formatDate(now, "Europe/Lisbon", "dd/MM/yyyy");
    const timeStr = Utilities.formatDate(now, "Europe/Lisbon", "HH:mm");

    if (regSheet) {
      let latestRegMap = {};
      if (regSheet.getLastRow() > 1) {
        const existingReg = regSheet.getDataRange().getValues();
        for (let i = 1; i < existingReg.length; i++) {
          if (isMatchAny(existingReg[i][1])) {
            let eArea = String(existingReg[i][6] || "").trim().toLowerCase();
            let eAtiv = String(existingReg[i][7] || "").trim().toLowerCase();
            let eEstado = String(existingReg[i][11] || "").trim();
            let ePerc = parseFloat(existingReg[i][12]) || 0;
            let eF1 = String(existingReg[i][13] || "").trim();
            let eF2 = String(existingReg[i][14] || "").trim();
            let eNotas = String(existingReg[i][15] || "").trim().replace(/^(\[Coordenação\]\s*)+/i, "").trim();
            if (/^progresso atualizado para \d+(\.\d+)?%$/i.test(eNotas)) eNotas = "";
            latestRegMap[`${eAtiv}__${eArea}`] = {
              perc: ePerc,
              estado: eEstado,
              notas: eNotas,
              f1: eF1,
              f2: eF2
            };
          }
        }
      }

      tasks.forEach(t => {
        let perc = Math.min(100, Math.max(0, parseFloat(t.perc) || 0));
        let estado = t.estado || (perc >= 100 ? "Concluída" : (perc > 0 ? "Em Curso" : "Por Iniciar"));
        let rawNota = (t.notas || "").trim().replace(/^(\[Coordenação\]\s*)+/i, "").trim();
        if (/^progresso atualizado para \d+(\.\d+)?%$/i.test(rawNota)) rawNota = "";
        let logNota = rawNota ? `[Coordenação] ${rawNota}` : `[Coordenação] Progresso atualizado para ${perc}%`;
        let fotoAntesUrl = t.fotoAntes || "";
        let fotoDepoisUrl = t.fotoDepois || "";

        let rKey = `${String(t.atividade || "").trim().toLowerCase()}__${String(t.area || "Zona Única").trim().toLowerCase()}`;
        let prev = latestRegMap[rKey];
        let isUnchanged = prev &&
          Math.round(prev.perc) === Math.round(perc) &&
          prev.estado === estado &&
          prev.notas === rawNota &&
          prev.f1 === fotoAntesUrl &&
          prev.f2 === fotoDepoisUrl;

        // Also skip logging brand-new untouched 0% tasks with no notes/photos
        let isUntouchedZero = !prev && perc === 0 && !rawNota && !fotoAntesUrl && !fotoDepoisUrl;

        if (!isUnchanged && !isUntouchedZero) {
          regSheet.appendRow([
            now,                                          // A: Timestamp
            obraId,                                       // B: Obra ID
            `${obraId} - ${payload.projeto || 'Obra'}`,    // C: Obra Full
            dateStr,                                      // D: Data
            "Coordenação",                                // E: Responsável
            "Coordenação",                                // F: Cargo
            t.area || "Zona Única",                       // G: Área
            t.atividade || "",                            // H: Atividade
            timeStr,                                      // I: Hora In
            timeStr,                                      // J: Hora Out
            0,                                            // K: TRO
            estado,                                       // L: Estado
            perc,                                         // M: Perc %
            fotoAntesUrl,                                 // N: Foto Antes
            fotoDepoisUrl,                                // O: Foto Depois
            logNota,                                      // P: Notas
            t.qty || "",                                  // Q: Qtd Produzida
            ""                                            // R: Materiais
          ]);
        }
      });
    }

    // 4. Update DB-Itens_Obra if present
    if (itensSheet && itensSheet.getLastRow() > 1) {
      const itData = itensSheet.getDataRange().getValues();
      for (let i = 1; i < itData.length; i++) {
        if (isMatchAny(itData[i][0])) {
          let iAtiv = String(itData[i][1] || "").trim().toLowerCase();
          let matchedTask = tasks.find(t => {
            let tAtiv = String(t.atividade || "").trim().toLowerCase();
            return tAtiv === iAtiv || tAtiv.includes(iAtiv) || iAtiv.includes(tAtiv);
          });
          if (matchedTask) {
            itensSheet.getRange(i + 1, 8).setValue(parseFloat(matchedTask.perc) || 0); // Col H: Progresso %
          }
        }
      }
    }

    // 5. Update DB-Obras Col 20 (Col T: % Progresso) and Col 21 (Col U: Estado)
    let movedToEmExecucao = false;
    let newEstado = null;
    if (obrasSheet) {
      const oData = obrasSheet.getDataRange().getValues();
      for (let i = 1; i < oData.length; i++) {
        let rId = String(oData[i][0] || "").trim();
        let rPc = String(oData[i][4] || "").trim();
        let rOf = String(oData[i][5] || "").trim();
        if (isMatchAny(rId) || isMatchAny(rPc) || isMatchAny(rOf)) {
          obrasSheet.getRange(i + 1, 20).clearDataValidations();
          obrasSheet.getRange(i + 1, 20).setNumberFormat("0%");
          obrasSheet.getRange(i + 1, 20).setValue(overallProgress / 100);

          let currentEstado = String(oData[i][20] || "").trim();
          let currentEstadoLower = currentEstado.toLowerCase();

          // Rule: If progress changed from 0 to >0 (or any task has perc > 0),
          // and currently it is in "Planeado" (or "Em preparação" / "Por Planear"),
          // move the card to "Em Execução"!
          let hasNonZeroActivity = tasks.some(t => (parseFloat(t.perc) || 0) > 0);
          if ((overallProgress > 0 || hasNonZeroActivity) &&
              (currentEstadoLower.includes("planea") || currentEstadoLower.includes("prepara") || currentEstadoLower.includes("planear") || currentEstadoLower === "adjudicadas" || currentEstadoLower === "adjudicada")) {
            obrasSheet.getRange(i + 1, 21).setValue("Em Execução");
            obrasSheet.getRange(i + 1, 12).setValue("Em Execução");
            newEstado = "Em Execução";
            movedToEmExecucao = true;
          } else {
            newEstado = currentEstado;
          }
          break;
        }
      }
    }

    // 6. Clear cache
    CacheService.getScriptCache().remove("obras_data");

    return {
      success: true,
      message: "Progresso das atividades atualizado com sucesso!",
      newProgress: overallProgress,
      newEstado: newEstado,
      movedToEmExecucao: movedToEmExecucao,
      tasks: tasks
    };

  } catch(e) {
    return { success: false, message: e.message };
  } finally {
    lock.releaseLock();
  }
}

function saveManualObraLegacy(payload) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    let sheet = ss.getSheetByName("DB-Obras");
    if(!sheet) return { success: false, message: "Aba DB-Obras não encontrada no sistema." };
    
    const progressoStr = (payload.progresso !== undefined ? payload.progresso : 0) + "%";
    let rowIndex = -1;

    if (payload.rowIdx && !isNaN(parseInt(payload.rowIdx))) {
        rowIndex = parseInt(payload.rowIdx);
    }
    
    if (rowIndex <= 1 && payload.obraId && payload.obraId !== "") {
      const data = sheet.getDataRange().getValues();
      const searchId = String(payload.obraId).trim().toLowerCase();
      
      for(let i = 0; i < data.length; i++) {
        let colA = String(data[i][0]).trim().toLowerCase(); 
        let colF = String(data[i][5]).trim().toLowerCase(); 
        if(colA === searchId || colF === searchId) {
          rowIndex = i + 1; 
          break;
        }
      }
    }

    if(rowIndex > 1) {
      let clienteToSave = String(payload.cliente || "").trim();
      if (!clienteToSave) {
        let existingCli = String(sheet.getRange(rowIndex, 3).getValue() || "").trim();
        if (existingCli && existingCli !== "-" && existingCli.toLowerCase() !== "n/d") {
          clienteToSave = existingCli;
        } else {
          try {
            const projSheet = ss.getSheetByName("DB-Projetos") || ss.getSheetByName("DB-Processos");
            if (projSheet && projSheet.getLastRow() > 1) {
              const idProcRow = String(sheet.getRange(rowIndex, 2).getValue() || "").trim().toLowerCase();
              const projNameTarget = String(payload.nome || "").trim().toLowerCase();
              const pData = projSheet.getDataRange().getValues();
              for (let p = 1; p < pData.length; p++) {
                let pId = String(pData[p][0] || "").trim().toLowerCase();
                let pName = String(pData[p][1] || "").trim().toLowerCase();
                if ((idProcRow && pId === idProcRow) || (projNameTarget && pName === projNameTarget)) {
                  let cands = [pData[p][2], pData[p][9], pData[p][8], pData[p][5], pData[p][6], pData[p][11], pData[p][13], pData[p][15]];
                  for (let c = 0; c < cands.length; c++) {
                    let v = String(cands[c] || "").trim();
                    let vl = v.toLowerCase();
                    if (v && v !== "-" && vl !== "n/d" && vl !== "particular") {
                      clienteToSave = v;
                      break;
                    }
                  }
                  break;
                }
              }
            }
          } catch (eFallback) {}
        }
      }
      // 🚀 THE FIX: Updating the row mapping to exactly match the 24 columns
      sheet.getRange(rowIndex, 3).setValue(clienteToSave);        // 3: Cliente
      sheet.getRange(rowIndex, 4).setValue(payload.nome);         // 4: Nome do Projeto
      sheet.getRange(rowIndex, 7).setValue(payload.zona);         // 7: Zona
      sheet.getRange(rowIndex, 9).setValue(payload.loc);          // 9: Localidade
      
      sheet.getRange(rowIndex, 20).clearDataValidations();        
      sheet.getRange(rowIndex, 20).setValue(progressoStr);        // 20: % Progresso
      
      sheet.getRange(rowIndex, 21).setValue(payload.estado);      // 21: Estado
      sheet.getRange(rowIndex, 22).setValue(payload.gps);         // 22: GPS Obra
      sheet.getRange(rowIndex, 23).setValue(payload.obs);         // 23: Observações
      
      SpreadsheetApp.flush(); 
      return { success: true, message: "Obra atualizada com sucesso!" };
    } 
    
    else {
      const dateFormatted = Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy HH:mm");
      const obraNo = "O-MAN-" + new Date().getTime().toString().slice(-6); 
      const uniqueId = "OBR-" + new Date().getTime();
      
      // 🚀 THE FIX: Exactly 24 elements mapped to the 24 DB-Obras headers!
      sheet.appendRow([
        uniqueId,               // 1: ID_Obra
        "",                     // 2: priority
        payload.cliente,        // 3: Cliente
        payload.nome,           // 4: Nome do Projeto
        "MANUAL/LEGADO",        // 5: PC Referência
        obraNo,                 // 6: Obra No
        payload.zona,           // 7: Zona
        "",                     // 8: Distrito
        payload.loc,            // 9: Localidade
        dateFormatted,          // 10: Data Adjudicação
        "Aguardando Preparação",// 11: Estado Logística
        "Pendente Assignação",  // 12: Estado Planeamento
        "N/A",                  // 13: Estado SISO
        "",                     // 14: Encarregado
        "",                     // 15: Oficial
        "",                     // 16: Prev Inicio
        "",                     // 17: Data Inicio
        "",                     // 18: Prev Conclusão
        "",                     // 19: Data Conclusão
        progressoStr,           // 20: % Progresso
        payload.estado,         // 21: Estado
        payload.gps,            // 22: GPS Obra
        payload.obs,            // 23: Observações
        ""                      // 24: Link Termo Entrega
      ]);
      
      sheet.getRange(sheet.getLastRow(), 20).clearDataValidations();
      
      SpreadsheetApp.flush(); 
      return { success: true, message: "Nova Obra manual criada com sucesso!" };
    }
  } catch(e) {
        return { 
            success: true, 
            microTasks: [{
               atividade: "ERROR CAUGHT",
               area: "Msg: " + e.message,
               obraId: "ERROR",
               nomeObra: "ERROR",
               morada: e.stack,
               localidade: ""
            }], 
            todayJobs: [], 
            isLeader: false 
        };
    }
}

// =========================================================
// 26. DIÁRIO DE OBRA E GATEKEEPER DE ASSIDUIDADE
// =========================================================

function checkTasksAndGetDiarioData(nome, obraDropdownVal) {
  try {
    const erpSs = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const regSheet = erpSs.getSheetByName("DB-Registo_Obra");
    const todayStr = Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy");

    const obraId = obraDropdownVal.split(" - ")[0].trim(); // Extracts OBRA-2025-001
    
    // 1. GATEKEEPER: Check if user completed tasks with photos today
    const regData = regSheet.getDataRange().getValues();
    let validTasks = [];
    let hasCompletedAny = false;

    for (let i = 1; i < regData.length; i++) {
      let rDate = String(regData[i][3]).trim();
      let rNome = String(regData[i][4]).trim();
      let rObraId = String(regData[i][1]).trim();
      let rFotoDepois = String(regData[i][14]).trim();
      let rAtiv = String(regData[i][7]).trim();

      if (rDate === todayStr && rNome === nome && rObraId === obraId) {
         if (rFotoDepois !== "") {
            hasCompletedAny = true; // They uploaded a photo! Pass the gate.
         }
         if (rAtiv && !validTasks.includes(rAtiv)) {
            validTasks.push(rAtiv); // Save the activity so they can update the %
         }
      }
    }

    if (!hasCompletedAny) {
       return { success: false, blocked: true, message: "Acesso Negado. Tem de reportar pelo menos uma atividade (com Foto Depois) no separador 'Terreno' antes de terminar o turno nesta obra." };
    }

    // 2. Fetch inventory items for the Materials consumed dropdown
    const masterSheet = SpreadsheetApp.openById(TABLA_PRECIOS_ID).getSheetByName("DB_Master_Resources");
    let materials = [];
    const mData = masterSheet.getDataRange().getValues();
    for(let i = 1; i < mData.length; i++) {
        if(String(mData[i][1]).includes("Material") || String(mData[i][1]).includes("Produto")) {
            materials.push({ id: mData[i][0], name: mData[i][2], unit: mData[i][3] });
        }
    }

    return { success: true, atividades: validTasks, materials: materials, obraId: obraId };
  } catch(e) { return { success: false, message: e.message }; }
}

function submitDiarioObra(payload) {
  try {
     const erpSs = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
     const invSs = SpreadsheetApp.openById(INVENTORY_DB_ID);
     const now = new Date();

     // 1. Save to DB-Diario_Obra
     const diarioSheet = erpSs.getSheetByName("DB-Diario_Obra");
     diarioSheet.appendRow([
        now, payload.obraFull, payload.nome, payload.tempoManha, payload.tempoTarde,
        "Calculado Automaticamente", 
        JSON.stringify(payload.atividades),
        JSON.stringify(payload.materiais),
        payload.ocorrencias,
        payload.motivoParagem
     ]);

     // 2. Auto-Math: Update DB-Itens_Obra Progress & Calculate Total Job Weight
     const itensSheet = erpSs.getSheetByName("DB-Itens_Obra");
     const itensData = itensSheet.getDataRange().getValues();
     let totalEst = 0;
     let totalCompleted = 0;

     for (let i = 1; i < itensData.length; i++) {
        let iObra = String(itensData[i][0]).trim();
        if (iObra === payload.obraId) {
            let iAtiv = String(itensData[i][1]).trim();
            let tempoEst = parseFloat(itensData[i][5]) || 0; // Col F: Tempo Est (h)
            let currentProg = parseFloat(itensData[i][7]) || 0; // Col H: Progresso %

            // Update this specific activity if they reported a new % today
            let updatedAtiv = payload.atividades.find(a => a.nome === iAtiv);
            if (updatedAtiv) {
                currentProg = parseFloat(updatedAtiv.perc) || currentProg;
                itensSheet.getRange(i + 1, 8).setValue(currentProg); 
            }

            totalEst += tempoEst;
            totalCompleted += (tempoEst * (currentProg / 100));
        }
     }

     // 3. Update DB-Obras Total Progress
     let finalJobProgress = totalEst > 0 ? (totalCompleted / totalEst) * 100 : 0;
     const obrasSheet = erpSs.getSheetByName("DB-Obras");
     const obrasData = obrasSheet.getDataRange().getValues();
     for (let i = 1; i < obrasData.length; i++) {
        if (String(obrasData[i][5]).trim() === payload.obraId) { 
            obrasSheet.getRange(i + 1, 20).setValue(finalJobProgress / 100); // Update the giant TV progress bar!
            break;
        }
     }

     // 4. Deduct Consumed Materials from Inventory
     if (payload.materiais && payload.materiais.length > 0) {
         const movSheet = invSs.getSheetByName("DB-Movements");
         let movRows = [];
         payload.materiais.forEach(m => {
            movRows.push([
               now, payload.obraName, "Aplicado/Consumido", m.id, m.name, m.qty, payload.nome, "", "", "", false, "DIARIO-" + now.getTime(), "Recebido", ""
            ]);
         });
         if (movRows.length > 0) {
             const lastRow = movSheet.getLastRow();
             movSheet.getRange(lastRow + 1, 1, movRows.length, movRows[0].length).setValues(movRows);
             movSheet.getRange(lastRow + 1, 11, movRows.length, 1).insertCheckboxes();
         }
     }

     // 5. FINALLY: Clock the user out!
     return registerPunch({ nome: payload.nome, pin: payload.pin, obra: payload.obraFull, evento: "Saída", lat: payload.lat, lng: payload.lng, alocacao: "Diário Submetido" });

  } catch (e) { return { success: false, message: e.message }; }
}

// =========================================================
// 15. COORDENAÇÃO EMBEDDED - UPDATED TO NEW DB
// =========================================================
function getCoordDetailsForObras(obraId) {
  try {
    const erpSs = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const ativasSheet = erpSs.getSheetByName("DB-Obras");
    let pcRef = ""; let cliente = ""; let projeto = ""; let rowIndexAtivas = -1;
    let savedEnc = "", savedOfi = "", savedInicio = "", savedFim = ""; 

    const normId = (id) => String(id || "").replace(/^(OBRA|OBR)-/i, '').trim().toLowerCase();
    const isIdMatch = (a, b) => {
      let sa = String(a || "").trim();
      let sb = String(b || "").trim();
      if (!sa || !sb) return false;
      if (sa.toLowerCase() === sb.toLowerCase()) return true;
      let na = normId(sa);
      let nb = normId(sb);
      return na !== "" && na === nb;
    };

    const safeFormatDate = (val) => {
      if (!val || val === "" || val === "-") return "";
      let d;
      if (Object.prototype.toString.call(val) === '[object Date]') {
        if (isNaN(val.getTime())) return "";
        d = val;
      } else {
        let str = String(val).trim();
        if (!str || str === "-") return "";
        if (str.includes('/')) {
          let parts = str.split('/');
          if (parts.length === 3) d = new Date(parts[2], parts[1] - 1, parts[0]);
          else d = new Date(str);
        } else {
          d = new Date(str);
        }
      }
      if (!d || isNaN(d.getTime())) return "";
      try {
        return Utilities.formatDate(d, "Europe/Lisbon", "yyyy-MM-dd");
      } catch(e) {
        return "";
      }
    };

    if (ativasSheet) {
      const ativasData = ativasSheet.getDataRange().getValues();
      for (let i = 1; i < ativasData.length; i++) {
        let colF = ativasData[i][5];
        let colA = ativasData[i][0];
        if (isIdMatch(colF, obraId) || isIdMatch(colA, obraId)) { 
          cliente = ativasData[i][2];
          projeto = ativasData[i][3];
          pcRef = String(ativasData[i][4]).trim();
          rowIndexAtivas = i + 1;
          
          savedEnc = String(ativasData[i][12] || "").trim(); 
          savedOfi = String(ativasData[i][13] || "").trim(); 
          savedInicio = safeFormatDate(ativasData[i][14]); 
          savedFim = safeFormatDate(ativasData[i][16]); 
          break;
        }
      }
    }

    // --- FETCH COLABORADORES (For gamified mapping) ---
    const colabSheet = erpSs.getSheetByName("DB-Colaboradores");
    let encarregados = [], oficiais = [];
    let colabMap = {}; // memory map for quick lookup
    if (colabSheet && colabSheet.getLastRow() > 1) {
      const colabData = colabSheet.getDataRange().getValues();
      for (let i = 1; i < colabData.length; i++) {
        let id = String(colabData[i][0]).trim();
        let nome = String(colabData[i][1]).trim(); 
        let cat = String(colabData[i][2]).toLowerCase().trim(); 
        let atp = String(colabData[i][37] || "N/A").trim();
        let perf = String(colabData[i][39] || "N/A").trim();
        
        if (nome) {
          colabMap[id] = { id: id, nome: nome, rank: atp, perf: perf };
          colabMap[nome] = { id: id, nome: nome, rank: atp, perf: perf }; // fallback mapping

          if (cat.includes("encarregado") || cat.includes("coordenador") || cat.includes("admin")) {
              encarregados.push(nome);
          } else if (cat.includes("oficial") || cat.includes("ajudante")) {
              oficiais.push(nome);
          }
        }
      }
    }

    // --- NEW: FETCH DB-ALOCACOES (The Relational Team) ---
    let savedTeam = [];
    try {
        const alocacoesSS = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
        const alocacoesSheet = alocacoesSS.getSheetByName("DB-Alocacoes");
        if (alocacoesSheet && alocacoesSheet.getLastRow() > 1) {
            const aData = alocacoesSheet.getDataRange().getValues();
            for (let i = 1; i < aData.length; i++) {
                if (isIdMatch(aData[i][0], obraId)) {
                    let workerIdOrName = String(aData[i][2]).trim();
                    let role = String(aData[i][3]).trim();
                    let isLeader = (role === "Líder de Equipa");
                    
                    let wInfo = colabMap[workerIdOrName] || { id: workerIdOrName, nome: workerIdOrName, rank: "N/A", perf: "N/A" };
                    if (wInfo.nome && wInfo.nome !== "[object Object]" && wInfo.nome.toLowerCase() !== "undefined") {
                        savedTeam.push({
                            id: wInfo.id,
                            nome: wInfo.nome,
                            isLeader: isLeader,
                            rank: wInfo.rank,
                            perf: wInfo.perf
                        });
                    }
                }
            }
        }
    } catch(e) { Logger.log("Erro ao ler DB-Alocacoes: " + e.message); }

    // --- NEW: FETCH DB-Checklists_Obra (The Answers) ---
    let savedChecklist = {};
    const chkSheet = erpSs.getSheetByName("DB-Checklists_Obra");
    if (chkSheet && projeto && chkSheet.getLastRow() > 1) {
        const cData = chkSheet.getDataRange().getValues();
        for (let i = 1; i < cData.length; i++) {
            if (String(cData[i][0]).trim() === String(projeto).trim() && 
                String(cData[i][2]).trim() === "Equipa Coordenação") {
                try {
                    savedChecklist = JSON.parse(cData[i][1]); // Parse the JSON string
                } catch(e) {}
                break;
            }
        }
    }

    let atividades = [];
    if (pcRef && pcRef !== "MANUAL/LEGADO") {
        const itensObraSheet = erpSs.getSheetByName("DB-Itens_Obra");
        if (itensObraSheet && itensObraSheet.getLastRow() > 1) {
            const iData = itensObraSheet.getDataRange().getValues();
            for (let i = 1; i < iData.length; i++) {
                if (isIdMatch(iData[i][0], obraId)) { 
                    let displayName = String(iData[i][1]).trim(); 
                    let unit = String(iData[i][2]).trim();
                    let qty = parseFloat(iData[i][3]) || 0;

                    if (displayName && qty > 0) {
                        let existing = atividades.find(a => a.nome === displayName);
                        if(existing) {
                            existing.total += qty;
                        } else {
                            atividades.push({ nome: displayName, un: unit, total: qty });
                        }
                    }
                }
            }
        }
    }

    let existingTasks = [];
    const zoneSheet = erpSs.getSheetByName("DB-Zonas_Obra");
    if (zoneSheet && zoneSheet.getLastRow() > 1) {
       const zData = zoneSheet.getDataRange().getValues();
       for(let i = 1; i < zData.length; i++) {
          if(isIdMatch(zData[i][0], obraId)) {
             let colKId = String(zData[i][10] || "").trim();
             let rawOficial = String(zData[i][6] || "").trim();
             if (rawOficial === "[object Object]" || rawOficial.toLowerCase() === "undefined" || rawOficial.toLowerCase() === "null") {
                 rawOficial = "";
             }
             existingTasks.push({
                id: colKId !== "" ? colKId : Utilities.getUuid(),
                atividade: String(zData[i][2] || "").trim(), 
                area: String(zData[i][3] || "").trim(),      
                qty: parseFloat(zData[i][4]) || 0,     
                un: String(zData[i][5] || "").trim() || "un",
                oficial: rawOficial,   
                start: safeFormatDate(zData[i][7]),
                end: safeFormatDate(zData[i][8]),
                croquis: String(zData[i][9] || "").trim(),
                fotoAntes: zData[i].length > 11 ? String(zData[i][11] || "").trim() : ""
             });
          }
       }
    }

    // --- AUTO-POPULATE / DISCOVER TEAM MEMBERS IF MISSING FROM DB-ALOCACOES ---
    let teamNames = new Set(savedTeam.map(m => String(m.nome || "").toLowerCase().trim()));

    // 1. From DB-Zonas_Obra (existingTasks)
    if (existingTasks && existingTasks.length > 0) {
        existingTasks.forEach(et => {
            let name = String(et.oficial || "").trim();
            if (name && name !== "[object Object]" && name.toLowerCase() !== "undefined" && !teamNames.has(name.toLowerCase())) {
                let wInfo = colabMap[name] || { id: name, nome: name, rank: "N/A", perf: "N/A" };
                savedTeam.push({
                    id: wInfo.id,
                    nome: wInfo.nome,
                    isLeader: (savedTeam.length === 0),
                    rank: wInfo.rank,
                    perf: wInfo.perf
                });
                teamNames.add(name.toLowerCase());
            }
        });
    }

    // 2. From DB-Obras (savedEnc & savedOfi)
    [savedEnc, savedOfi].forEach(raw => {
        if (!raw) return;
        raw.split(",").forEach(n => {
            let name = n.trim();
            if (name && name !== "[object Object]" && name.toLowerCase() !== "undefined" && !teamNames.has(name.toLowerCase())) {
                let wInfo = colabMap[name] || { id: name, nome: name, rank: "N/A", perf: "N/A" };
                savedTeam.push({
                    id: wInfo.id,
                    nome: wInfo.nome,
                    isLeader: (savedTeam.length === 0),
                    rank: wInfo.rank,
                    perf: wInfo.perf
                });
                teamNames.add(name.toLowerCase());
            }
        });
    });

    if (savedTeam.length > 0 && !savedTeam.some(m => m.isLeader)) {
        savedTeam[0].isLeader = true;
    }

    return { 
        success: true, obraId: obraId, cliente: cliente, projeto: projeto, 
        pcRef: pcRef, rowIndexAtivas: rowIndexAtivas, 
        savedEnc: savedEnc, savedOfi: savedOfi, savedInicio: savedInicio, savedFim: savedFim, 
        savedTeam: savedTeam,             // 🚀 RELATIONAL TEAM
        savedChecklist: savedChecklist,   // 🚀 JSON CHECKLIST
        encarregados: encarregados.sort(), oficiais: oficiais.sort(),
        atividades: atividades, existingTasks: existingTasks 
    };
  } catch (e) { return { success: false, message: e.message }; }
}

function saveCoordinationData(payload) {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const cfg = ss.getSheetByName("Config");
    if(cfg) cfg.getRange(1, 22).setValue(JSON.stringify(payload.tasks, null, 2));
    const ativasSheet = ss.getSheetByName("DB-Obras");
    const zonasSheet = ss.getSheetByName("DB-Zonas_Obra");
    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    const chkSheet = ss.getSheetByName("DB-Checklists_Obra"); // YOUR NATIVE CHECKLIST DB
    
    // NEW GAMIFIED ALLOCATIONS DB
    const alocacoesSS = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const alocacoesSheet = alocacoesSS.getSheetByName("DB-Alocacoes") || alocacoesSS.getSheets()[0];

    // Helper functions for safe ID comparison across formats (OBRA-xxx vs xxx)
    const normId = (id) => String(id || "").replace(/^(OBRA|OBR)-/i, '').trim().toLowerCase();
    const isIdMatch = (a, b) => {
      let sa = String(a || "").trim();
      let sb = String(b || "").trim();
      if (!sa || !sb) return false;
      if (sa.toLowerCase() === sb.toLowerCase()) return true;
      let na = normId(sa);
      let nb = normId(sb);
      return na !== "" && na === nb;
    };

    // ==========================================
    // 0. AUTO-RECOVER TEAM IF MISSING BUT WORKERS ASSIGNED IN TASKS
    // ==========================================
    if (!payload.team) payload.team = {};
    if (!payload.team.membros || !Array.isArray(payload.team.membros) || payload.team.membros.length === 0) {
        let recoveredMembers = [];
        let seen = new Set();
        if (payload.tasks && Array.isArray(payload.tasks)) {
            payload.tasks.forEach(t => {
                let name = (typeof t.oficial === 'object' && t.oficial) ? (t.oficial.nome || t.oficial.name || "") : String(t.oficial || "").trim();
                if (name && name !== "[object Object]" && name.toLowerCase() !== "undefined" && !seen.has(name.toLowerCase())) {
                    seen.add(name.toLowerCase());
                    recoveredMembers.push({
                        id: name,
                        nome: name,
                        isLeader: recoveredMembers.length === 0
                    });
                }
            });
        }
        if (recoveredMembers.length > 0) {
            payload.team.membros = recoveredMembers;
        }
    }

    // ==========================================
    // 1. UPDATE MAIN OBRAS TABLE (WITH BULLETPROOF ID TARGETING)
    // ==========================================
    let rowIndex = -1;
    const oData = ativasSheet.getDataRange().getValues();

    // Priority 1: Direct rowIndex if verified against obraId
    if (payload.rowIndex && parseInt(payload.rowIndex) > 1) {
        let r = parseInt(payload.rowIndex);
        if (r <= oData.length) {
            let colA = String(oData[r - 1][0]).trim();
            let colF = String(oData[r - 1][5]).trim();
            if (!payload.obraId || isIdMatch(colA, payload.obraId) || isIdMatch(colF, payload.obraId)) {
                rowIndex = r;
            }
        }
    }

    // Priority 2: Match strictly by obraId across all rows (Col A ID_Obra or Col F Obra No)
    if (rowIndex === -1 && payload.obraId) {
        for (let i = 1; i < oData.length; i++) {
            let colA = String(oData[i][0]).trim();
            let colF = String(oData[i][5]).trim();
            if (isIdMatch(colA, payload.obraId) || isIdMatch(colF, payload.obraId)) {
                rowIndex = i + 1;
                break;
            }
        }
    }

    // Priority 3: Match strictly by pcRef (Col E PC Referência or Col A)
    if (rowIndex === -1 && payload.pcRef) {
        let cleanPc = String(payload.pcRef).split(" - ")[0].trim();
        for (let i = 1; i < oData.length; i++) {
            let colE = String(oData[i][4]).trim();
            let colA = String(oData[i][0]).trim();
            if (colE.includes(cleanPc) || isIdMatch(colE, payload.pcRef) || isIdMatch(colA, payload.pcRef)) {
                rowIndex = i + 1;
                break;
            }
        }
    }

    if (rowIndex > 1) {
      let leaderName = "";
      let others = [];
      if (payload.team && Array.isArray(payload.team.membros)) {
          payload.team.membros.forEach(m => {
              let mName = (typeof m === 'object' && m) ? (m.nome || m.name || "") : String(m || "").trim();
              if (mName && mName !== "[object Object]" && mName.toLowerCase() !== "undefined") {
                  if (m.isLeader) leaderName = mName;
                  else others.push(mName);
              }
          });
      }
      if (!leaderName && others.length > 0) {
          leaderName = others.shift();
      }

      // 🚀 THE FIX: Update Col 21 (Estado ERP / Kanban card), Col 12 (Planeamento) and Col 11 (Logística)
      ativasSheet.getRange(rowIndex, 21).setValue(payload.status || "Planeado"); 
      ativasSheet.getRange(rowIndex, 12).setValue(payload.status || "Planeado"); 
      ativasSheet.getRange(rowIndex, 11).setValue(payload.status || "Planeado"); 
      if (leaderName || others.length > 0) {
          ativasSheet.getRange(rowIndex, 13).setValue(leaderName); // Col M: Encarregado (Legacy Leader)
          ativasSheet.getRange(rowIndex, 14).setValue(others.join(", ")); // Col N: Oficial (Legacy Others)
      }
      if (payload.team.dataInicio) ativasSheet.getRange(rowIndex, 15).setValue(payload.team.dataInicio); // Col O: Prev Inicio
      if (payload.team.dataFim) ativasSheet.getRange(rowIndex, 17).setValue(payload.team.dataFim); // Col Q: Prev Conclusão
    }

    // ==========================================
    // 2. SAVE GAMIFIED TEAM TO DB-ALOCACOES
    // ==========================================
    if (alocacoesSheet && payload.team && Array.isArray(payload.team.membros) && payload.team.membros.length > 0) {
        let validMembers = payload.team.membros.filter(m => {
            let mName = (typeof m === 'object' && m) ? (m.nome || m.name || m.id) : String(m || "").trim();
            return mName && mName !== "[object Object]" && mName.toLowerCase() !== "undefined";
        });

        if (validMembers.length > 0) {
            let aData = alocacoesSheet.getDataRange().getValues();
            let aRowsToDelete = [];
            for (let i = aData.length - 1; i >= 1; i--) {
                if (isIdMatch(aData[i][0], payload.obraId)) aRowsToDelete.push(i + 1);
            }
            aRowsToDelete.forEach(r => alocacoesSheet.deleteRow(r));

            validMembers.forEach(m => {
                let mName = (typeof m === 'object' && m) ? (m.nome || m.name || m.id) : String(m || "").trim();
                let mId = (typeof m === 'object' && m && m.id) ? m.id : mName;
                let role = m.isLeader ? "Líder de Equipa" : "Operacional";
                alocacoesSheet.appendRow([
                    payload.obraId, payload.projeto, mId, role, payload.team.dataInicio || "", payload.team.dataFim || "", new Date()
                ]);
            });
        }
    }

    // ==========================================
    // 3. SAVE CHECKLIST TO DB-Checklists_Obra (JSON NATIVE)
    // ==========================================
    if (chkSheet && payload.checklist && payload.checklist.length > 0) {
        // Convert the UI answers array into your DB's native JSON dictionary format
        let chkObj = {};
        payload.checklist.forEach(ans => {
            chkObj[ans.pergunta] = ans.resposta;
        });
        let chkJsonStr = JSON.stringify(chkObj);
        
        let cData = chkSheet.getDataRange().getValues();
        let foundRow = -1;
        
        // Look for an existing prep row for this specific project
        for (let i = 1; i < cData.length; i++) {
            if (String(cData[i][0]).trim() === String(payload.projeto).trim() && 
                String(cData[i][2]).trim() === "Equipa Coordenação") {
                foundRow = i + 1;
                break;
            }
        }
        
        if (foundRow > -1) {
            // Update the existing row
            chkSheet.getRange(foundRow, 2).setValue(chkJsonStr); // Col B: JSON
            chkSheet.getRange(foundRow, 4).setValue(new Date()); // Col D: Data_Hora
        } else {
            // Append a new row
            chkSheet.appendRow([
                payload.projeto,      // Processo_Ref
                chkJsonStr,           // Respostas_JSON
                "Equipa Coordenação", // Modificado_Por
                new Date()            // Data_Hora
            ]);
        }
    }

    // ==========================================
    // 4. SAVE ACTIVITY DISTRIBUTION TO DB-ZONAS_OBRA
    // ==========================================
    let workerTasks = {}; 
    if (zonasSheet && payload.tasks && payload.tasks.length > 0) {
      // ----------------------------------------------------
      // 🚀 THE FIX: PROPER UUID-BASED CRUD FOR ZONAS_OBRA
      // ----------------------------------------------------
      if (zonasSheet.getMaxColumns() < 12) {
        zonasSheet.insertColumnsAfter(zonasSheet.getMaxColumns(), 12 - zonasSheet.getMaxColumns());
      }
      if (!zonasSheet.getRange(1, 12).getValue()) {
        zonasSheet.getRange(1, 12).setValue("Foto_Inicial");
      }

      const zData = zonasSheet.getDataRange().getValues();
      let existingRows = [];
      
      for (let i = zData.length - 1; i >= 1; i--) {
        if (isIdMatch(zData[i][0], payload.obraId)) {
            existingRows.push({
                index: i + 1,
                id: String(zData[i][10] || "").trim(),
                atividade: String(zData[i][2] || "").trim(),
                area: String(zData[i][3] || "").trim(),
                fotoAntes: zData[i].length > 11 ? String(zData[i][11] || "").trim() : "",
                matched: false
            });
        }
      }
      
      payload.tasks.forEach(st => {
          let stId = String(st.id || "").trim() || Utilities.getUuid();
          let stAtividade = String(st.atividade || "").trim();
          let stArea = String(st.area || "").trim();
          let stOficial = (typeof st.oficial === 'object' && st.oficial) ? (st.oficial.nome || st.oficial.name || "") : String(st.oficial || "").trim();
          if (stOficial === "[object Object]" || stOficial.toLowerCase() === "undefined" || stOficial.toLowerCase() === "null") {
              stOficial = "";
          }
          
          // Force match strictly by ID if available
          // 1. By exact ID
          let match = existingRows.find(r => r.id && String(r.id).toLowerCase() === String(stId).toLowerCase() && !r.matched);
          
          // 2. By Area + Exact Normalized Activity Name (prevent cross-matching Piso 1 vs Piso -1 or LQ-2 vs LQ-3)
          if (!match) {
             match = existingRows.find(r => {
                 let dbAct = String(r.atividade).toLowerCase().replace(/<[^>]*>?/gm, '').replace(/\s+/g, ' ').trim();
                 let uiAct = String(stAtividade).toLowerCase().replace(/<[^>]*>?/gm, '').replace(/\s+/g, ' ').trim();
                 let dbArea = String(r.area).toLowerCase().replace(/\s+/g, ' ').trim();
                 let uiArea = String(stArea).toLowerCase().replace(/\s+/g, ' ').trim();
                 return dbAct === uiAct && dbArea === uiArea && !r.matched;
             });
          }

          let stFotoAntes = String(st.fotoAntes || "").trim();
          if (stFotoAntes.includes("base64,")) {
              stFotoAntes = uploadTerrenoPhoto(stFotoAntes, payload.obraId, payload.projeto, "ANTES_" + (stArea || "ZONA"));
          } else if (!stFotoAntes && match && match.fotoAntes) {
              stFotoAntes = match.fotoAntes;
          }

          let rowData = [
             payload.obraId, payload.projeto, st.atividade, st.area, st.qty, st.un,
             stOficial, st.start, st.end, st.croquisBase64 || "", stId, stFotoAntes
          ];
          
          if (match) {
              match.matched = true;
              zonasSheet.getRange(match.index, 1, 1, 12).setValues([rowData]);
          } else {
              zonasSheet.appendRow(rowData);
          }
          
          if (stOficial && stOficial.trim() !== "") {
            let w = stOficial.trim();
            if (!workerTasks[w]) workerTasks[w] = [];
            workerTasks[w].push(`${st.atividade} (${st.qty} ${st.un}) - Zona: ${st.area}`);
          }
      });
      
      // Safety Shield: Only delete rows if the payload is NOT an unverified fallback
      // If the incoming payload consists solely of 'Zona Única' fallback tasks while DB had multiple detailed zones,
      // prevent the destructive deletion of existing detailed work!
      let isFallbackOnly = payload.tasks.length > 0 && payload.tasks.every(t => String(t.area || "").trim().toLowerCase() === "zona única");
      let hadDetailedZones = existingRows.length > payload.tasks.length;
      
      if (isFallbackOnly && hadDetailedZones) {
          console.warn("SAFETY SHIELD TRIGGERED: Retained existing detailed zones in DB-Zonas_Obra because payload appeared to be default fallback!");
      } else {
          let rowsToDeleteSorted = existingRows.filter(r => !r.matched).map(r => r.index).sort((a, b) => b - a);
          rowsToDeleteSorted.forEach(r => zonasSheet.deleteRow(r));
      }
    }

    // ==========================================
    // 5. 🚀 SEND NOTIFICATION EMAILS & WHATSAPP
    // ==========================================
    if (colabSheet && !payload.skipNotifications && (payload.status === "Planeado" || payload.status === "Preparada" || payload.status === "Em Execução")) { 
      const cData = colabSheet.getDataRange().getValues();
      let contactDict = {};
      
      // Build a dictionary of Emails and Phones indexed by name and ID (case-insensitive)
      for (let i = 1; i < cData.length; i++) {
         let id = String(cData[i][0]).trim();
         let nome = String(cData[i][1]).trim();
         let info = {
             nome: nome,
             email: String(cData[i][4]).trim(), // Col E
             telefone: String(cData[i][6]).trim() // Col G
         };
         if (nome) {
             contactDict[nome] = info;
             contactDict[nome.toLowerCase()] = info;
         }
         if (id) {
             contactDict[id] = info;
             contactDict[id.toLowerCase()] = info;
         }
      }

      for (let workerKey in workerTasks) {
         let workerInfo = contactDict[workerKey] || contactDict[workerKey.toLowerCase()];
         let workerDisplayName = (workerInfo && workerInfo.nome) ? workerInfo.nome : workerKey;
         if (workerInfo) {
            let subject = `Nova Atribuição: Obra ${payload.projeto}`;
            
            // 🚀 THE FIX: Build the tasks string for the WhatsApp Template
            let tasksString = "";
            workerTasks[workerKey].forEach(t => tasksString += `✅ ${t}\n`);
            
            let body = `Olá ${workerDisplayName},\n\nFoste atribuído às seguintes tarefas na obra *${payload.projeto}*:\n\n${tasksString}\nBom trabalho!`;
            
            // 1. Send Email (Fallback/Record)
            if (workerInfo.email && workerInfo.email.includes("@")) {
                try { MailApp.sendEmail(workerInfo.email, subject, body.replace(/\*/g, '')); } catch(e){}
            }
            
            // 2. Send WhatsApp (The primary method)
            if (workerInfo.telefone && workerInfo.telefone.length >= 9) {
                try {
                    sendWhatsAppMessage(workerInfo.telefone, workerDisplayName, payload.projeto, tasksString);
                } catch(e) {
                    console.error("Erro WhatsApp para " + workerDisplayName + ": " + e.message);
                }
            }
         }
      }
    }

    return { success: true, message: "Dados guardados com sucesso!" };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function getFieldAppData(userEmail) {
  try {
    const email = userEmail; // 🚀 THE FIX
    if (!email) throw new Error("Acesso Negado: Utilizador não identificado.");
    
    const erpSs = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const colabSheet = erpSs.getSheetByName("DB-Colaboradores");
    let myName = ""; let myRole = "";
    
    if (colabSheet && colabSheet.getLastRow() > 1) {
      const colabData = colabSheet.getDataRange().getValues();
      for (let i = 1; i < colabData.length; i++) {
        if (String(colabData[i][4]).toLowerCase().trim() === email.toLowerCase().trim() || 
            String(colabData[i][5]).toLowerCase().trim() === email.toLowerCase().trim()) {
          myName = String(colabData[i][1]).trim(); 
          myRole = String(colabData[i][2]).trim(); 
          break;
        }
      }
    }
    
    if(!myName) return { success: false, message: "Acesso Negado: Email não registado." };
    const isAdmin = myRole.toLowerCase().includes("admin") || myRole.toLowerCase().includes("dire");

    const obrasSheet = erpSs.getSheetByName("DB-Obras");
    let obraMap = {};
    if (obrasSheet && obrasSheet.getLastRow() > 1) {
      const oData = obrasSheet.getDataRange().getValues();
      for(let i = 1; i < oData.length; i++) {
        let status = String(oData[i][19] || "").trim(); 
        if (status !== "Concluída" && status !== "Terminada") {
           let oId = String(oData[i][5] || "").trim();
           obraMap[oId] = {
            id: oId, 
            projeto: String(oData[i][3] || "").trim(), 
            nome: String(oData[i][3] || "").trim(),
            pcRef: String(oData[i][4] || "").trim(),
            isGlobalLeader: (isAdmin || String(oData[i][12] || "").trim() === myName || String(oData[i][13] || "").trim() === myName),
            progresso: parseFloat(String(oData[i][18] || "").replace('%', '')) || 0,
            gps: String(oData[i][20] || "").trim() 
        };
        }
      }
    }

    const orcSheet = erpSs.getSheetByName("DB-Orcamentos");
    let orcFotosMap = {};
    if (orcSheet && orcSheet.getLastRow() > 1) {
       const orcData = orcSheet.getDataRange().getValues();
       for(let i=1; i<orcData.length; i++) {
           let ref = String(orcData[i][2] || "").trim(); 
           let fotos = [];
           for(let c=5; c<30; c++) {
               let cellVal = String(orcData[i][c] || "").trim();
               if (cellVal.startsWith("http") || cellVal.startsWith("data:image")) {
                   fotos.push(cellVal);
               }
           }
           if(fotos.length > 0) orcFotosMap[ref] = fotos.join(',');
       }
    }

    const regSheet = erpSs.getSheetByName("DB-Registo_Obra");
    let taskStates = {};
    if (regSheet && regSheet.getLastRow() > 1) {
       const regData = regSheet.getDataRange().getValues();
       for(let i=1; i<regData.length; i++) {
           let rOid = String(regData[i][1]).trim();
           let rArea = String(regData[i][6]).trim();
           let rAtiv = String(regData[i][7]).trim();
           let rEst = String(regData[i][11]).trim(); 
           let rPerc = parseFloat(regData[i][12]) || 0; 
           
           if (rOid) {
               taskStates[`${rOid}_${rArea}_${rAtiv}`] = { estado: rEst, perc: rPerc };
           }
       }
    }

    const zoneSheet = erpSs.getSheetByName("DB-Zonas_Obra");
    let myPlaylist = [];
    let myObrasMap = {};

    for (let key in obraMap) {
        if (obraMap[key].isGlobalLeader) {
            myObrasMap[key] = obraMap[key];
        }
    }

    if (zoneSheet && zoneSheet.getLastRow() > 1) {
       const zData = zoneSheet.getDataRange().getValues();
       for(let i=1; i<zData.length; i++) {
          let oId = String(zData[i][0] || "").trim();
          let assignedWorker = String(zData[i][6] || "").trim();
          
          if(obraMap[oId]) { 
              if (assignedWorker === myName || (obraMap[oId].isGlobalLeader && assignedWorker === "")) {
                  let ref = obraMap[oId].pcRef;
                  let ativNome = String(zData[i][2] || "").trim();
                  let areaNome = String(zData[i][3] || "").trim();
                  let tState = taskStates[`${oId}_${areaNome}_${ativNome}`] || { estado: "Por Iniciar", perc: 0 };

                  myPlaylist.push({
                   obraId: oId,
                   obraNome: obraMap[oId].nome,
                   atividade: ativNome,
                   zona: areaNome,
                   qty: parseFloat(zData[i][4]) || 0,
                   un: String(zData[i][5] || "").trim(),
                   croquis: String(zData[i][9] || "").trim(),
                   comercialFotos: orcFotosMap[ref] || "",
                   estado: tState.estado,
                   perc: tState.perc,
                   gps: obraMap[oId].gps
               });
                  myObrasMap[oId] = obraMap[oId]; 
              }
          }
       }
    }

    const rawPayload = { 
      success: true, 
      nome: myName, 
      cargo: myRole, 
      playlist: myPlaylist,
      obras: Object.values(myObrasMap)
    };
    
    return JSON.parse(JSON.stringify(rawPayload));

  } catch(e) { return { success: false, message: "Erro no Servidor: " + e.message }; }
}

function processClientDelayEmail(obraId, userEmail) {
  try {
    const erpSs = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const obrasSheet = erpSs.getSheetByName("DB-Obras");
    const obrasData = obrasSheet.getDataRange().getValues();
    
    let cliente = ""; let projeto = ""; let pcref = "";
    for(let i=1; i<obrasData.length; i++) {
        if(String(obrasData[i][5]).trim() === obraId) {
            cliente = String(obrasData[i][2]);
            projeto = String(obrasData[i][3]);
            pcref = String(obrasData[i][4]);
            break;
        }
    }

    if(!cliente) throw new Error("Obra não encontrada na Base de Dados.");

    const projSheet = erpSs.getSheetByName("DB-Projetos");
    let diretorNome = "";
    if (projSheet) {
        const pData = projSheet.getDataRange().getValues();
        for(let i=1; i<pData.length; i++) {
            if(String(pData[i][1]).trim() === projeto && String(pData[i][2]).trim() === cliente) {
                diretorNome = String(pData[i][5]); 
                break;
            }
        }
    }

    let clientEmail = "";
    if (diretorNome) {
        const contSheet = erpSs.getSheetByName("DB-Contactos");
        if (contSheet) {
            const cData = contSheet.getDataRange().getValues();
            for(let i=1; i<cData.length; i++) {
                if(String(cData[i][2]).trim() === diretorNome && String(cData[i][3]).trim() === cliente) {
                    clientEmail = String(cData[i][5]); 
                    break;
                }
            }
        }
    }

    if (!clientEmail) {
        throw new Error("Não foi possível encontrar o email do Diretor de Obra. Atualize os Contactos no CRM primeiro.");
    }

    const subject = `Atualização de Planeamento - Obra: ${projeto}`;
    const bodyHtml = `
      <div style="font-family: Arial, sans-serif; color: #333; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
         <h2 style="color: #0056b3; margin-top: 0;">Atualização de Planeamento</h2>
         <p>Estimado(a) <strong>${diretorNome}</strong>,</p>
         <p>Esperamos que se encontre bem.</p>
         <p>Vimos por este meio informar que, por motivos de ajustes operacionais nas nossas equipas de terreno, prevemos um ligeiro reajuste na data de início da obra <strong>${projeto}</strong>.</p>
         <p>O nosso Coordenador irá entrar em contacto telefónico consigo com a maior brevidade possível para articularmos a nova data exata de mobilização.</p>
         <p>Agradecemos desde já a sua compreensão e colaboração habitual.</p>
         <br>
         <p>Com os melhores cumprimentos,<br><strong>Direção de Obra e Planeamento</strong><br>ConcreteCare, Lda.</p>
      </div>
    `;

    // 🚀 THE FIX: Clean Professional SaaS Email Routing
    MailApp.sendEmail({
      to: clientEmail,
      subject: subject,
      htmlBody: bodyHtml,
      name: "ConcreteCare - Direção de Obra", 
      replyTo: "operacoes@concretecare.pt" // 🚀 Updated to 'operacoes' as requested
    });

    return { success: true };
  } catch(e) {
        return { 
            success: true, 
            microTasks: [{
               atividade: "ERROR CAUGHT",
               area: "Msg: " + e.message,
               obraId: "ERROR",
               nomeObra: "ERROR",
               morada: e.stack,
               localidade: ""
            }], 
            todayJobs: [], 
            isLeader: false 
        };
    }
}

// --- APP DE TERRENO: FOTOS & TRACKING ---
function uploadTerrenoPhoto(base64Data, obraId, projectName, photoType) {
    try {
        // 1. Point directly to the new 01.04 - Processos Root Folder
        const rootFolder = DriveApp.getFolderById(typeof PROCESSOS_ROOT_FOLDER_ID !== 'undefined' ? PROCESSOS_ROOT_FOLDER_ID : "1DXrLQsa3S_HowyIoGZddcjGTMqEDzScU");
        let projectFolder = null;
        
        // 2. Find or Create the Process Folder
        const safeProjectName = projectName.replace(/'/g, "\\'");
        const processSearch = rootFolder.searchFolders(`title = '${safeProjectName}' and trashed = false`);
        
        if (processSearch.hasNext()) { 
            projectFolder = processSearch.next(); 
        } else { 
            projectFolder = rootFolder.createFolder(projectName); 
        }

        // 3. Ensure all 3 required subfolders exist
        const subFoldersToEnsure = ["1 - Fotos Terreno", "2 - Plantas e Medições", "3 - Autos e Entregas"];
        let fotosFolder = null;

        subFoldersToEnsure.forEach(folderName => {
          let search = projectFolder.searchFolders(`title = '${folderName}' and trashed = false`);
          let foundFolder = null;
          if (search.hasNext()) {
            foundFolder = search.next();
          } else {
            foundFolder = projectFolder.createFolder(folderName);
          }
          if (folderName === "1 - Fotos Terreno") {
            fotosFolder = foundFolder;
            fotosFolder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
          }
        });

        // 4. Save the Photo
        const splitBase = base64Data.split(',');
        const type = splitBase[0].split(';')[0].replace('data:', '');
        const byteCharacters = Utilities.base64Decode(splitBase[1]);
        const blob = Utilities.newBlob(byteCharacters, type, `${photoType}_${new Date().getTime()}.jpg`);
        
        const newFile = fotosFolder.createFile(blob);
        newFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

        return newFile.getUrl();
    } catch(e) { 
        return "Erro no upload: " + e.message; 
    }
}

function startTaskRow(data) {
  try {
    const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID); 
    const sheet = db.getSheetByName("DB-Registo_Obra");
    if(!sheet) throw new Error("Aba DB-Registo_Obra não encontrada.");
    
    let photoUrl = "";
    if (data.fotoAntes && data.fotoAntes.includes("base64,")) {
        photoUrl = uploadTerrenoPhoto(data.fotoAntes, data.obraId, data.obraName, "ANTES");
    } else if (data.fotoAntes && String(data.fotoAntes).trim().startsWith("http")) {
        photoUrl = String(data.fotoAntes).trim();
    }

    const now = new Date();
    const dateStr = Utilities.formatDate(now, "Europe/Lisbon", "dd/MM/yyyy");
    const timeStr = Utilities.formatDate(now, "Europe/Lisbon", "HH:mm");

    // 1. Save the task in Terreno
    sheet.appendRow([
      now, data.obraId, data.obraName, dateStr, data.nome, data.cargo, 
      data.area, data.atividade, timeStr, "", "", "Em Curso", "", photoUrl, "", ""
    ]);

    // 🚀 2. THE NEW RULE: Auto-move Job to "Em Execução" in the Kanban board
    const obrasSheet = db.getSheetByName("DB-Obras");
    if (obrasSheet) {
      const oData = obrasSheet.getDataRange().getValues();
      const normId = (val) => String(val || "").trim().toLowerCase().replace(/^(obra-|obr-|pc-)/i, "");
      const targetId = normId(data.obraId);

      for(let i = 1; i < oData.length; i++) {
        let rIdColF = normId(oData[i][5]);
        let rIdColA = normId(oData[i][0]);
        if(rIdColF === targetId || rIdColA === targetId) {
            let currentState = String(oData[i][20] || oData[i][19] || "").trim().toLowerCase();
            
            // If the job is in planning or preparation, the worker starting forces it to "Em Execução"!
            if (currentState.includes("planea") || currentState.includes("planear") || currentState.includes("prepara") || currentState.includes("suspens") || currentState === "adjudicadas" || currentState === "adjudicada") {
                obrasSheet.getRange(i + 1, 21).setValue("Em Execução"); // Col U (21): Estado ERP
                obrasSheet.getRange(i + 1, 12).setValue("Em Execução"); // Col L (12): estadoPlaneamento
            }
            break;
        }
      }
      try { CacheService.getScriptCache().remove("obras_data"); } catch(ce){}
    }

    // 3. Send Notification to Coordinator
    createNotification(
      "coord", 
      "🟢 Terreno: Atividade Iniciada", 
      `${data.nome} iniciou os trabalhos na obra ${data.obraName}.\nAtividade: ${data.atividade} (${data.area}).`, 
      "obras"
    );

    return { success: true, rowIndex: sheet.getLastRow(), startTime: now.getTime() };
  } catch(e) { return { success: false, message: e.message }; }
}

function finishTaskRow(data) {
  try {
    const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID); 
    const sheet = db.getSheetByName("DB-Registo_Obra");
    
    let photoUrl = "";
    if (data.fotoDepois && data.fotoDepois.includes("base64,")) {
        photoUrl = uploadTerrenoPhoto(data.fotoDepois, data.obraId, data.obraName, "DEPOIS");
    }

    const now = new Date();
    // Time for DB-Registo_Obra (just the clock time)
    const timeOnlyStr = Utilities.formatDate(now, "Europe/Lisbon", "HH:mm");
    // Full date and time for the Truck Registry
    const fullDateStr = Utilities.formatDate(now, "Europe/Lisbon", "dd/MM/yyyy HH:mm");

    let finalPerc = parseFloat(data.percentagem) || 0;
    let finalEstado = data.estado;

    if (data.atividade && data.area) {
        let ativName = String(data.atividade);
        let isAtc = ativName.toLowerCase().includes("aditivo");

        let highestPreviousPerc = 0;
        let accumVol = 0;
        const rData = sheet.getDataRange().getValues();

        for (let i = 1; i < rData.length; i++) {
            if (String(rData[i][1]).trim() === String(data.obraId).trim() &&
                String(rData[i][6]).trim() === String(data.area).trim() &&
                String(rData[i][7]).trim() === String(data.atividade).trim()) {

                if (i + 1 !== data.rowIndex) { 
                    let prevPerc = parseFloat(rData[i][12]) || 0;
                    if (prevPerc > highestPreviousPerc) highestPreviousPerc = prevPerc;

                    if (isAtc) {
                        let n = String(rData[i][15] || "");
                        let m = n.match(/Volume Aplicado:\s*([\d.]+)/);
                        if (m) accumVol += parseFloat(m[1]);
                    }
                }
            }
        }

        if (isAtc && data.notas && data.notas.includes("Volume Aplicado:")) {
            let currM = data.notas.match(/Volume Aplicado:\s*([\d.]+)/);
            if (currM) accumVol += parseFloat(currM[1]);

            let planned = 0;
            const zData = db.getSheetByName("DB-Zonas_Obra").getDataRange().getValues();
            for(let i=1; i<zData.length; i++) {
                if (String(zData[i][0]).trim() === String(data.obraId).trim() &&
                    String(zData[i][2]).trim() === String(data.atividade).trim() &&
                    String(zData[i][3]).trim() === String(data.area).trim()) {
                    planned = parseFloat(zData[i][4]) || 0;
                    break;
                }
            }

            let newPerc = planned > 0 ? (accumVol / planned) * 100 : (accumVol > 0 ? 100 : 0);
            if (newPerc > 100) newPerc = 100;

            finalPerc = Math.max(parseFloat(newPerc.toFixed(0)), highestPreviousPerc);
            if (finalPerc >= 100) finalEstado = "Concluída";

        } else {
            finalPerc = Math.max(finalPerc, highestPreviousPerc);
        }
    }

    // Write standard progress to DB-Registo_Obra
    sheet.getRange(data.rowIndex, 10).setValue(timeOnlyStr); 
    sheet.getRange(data.rowIndex, 12).setValue(finalEstado); 
    sheet.getRange(data.rowIndex, 13).setValue(finalPerc); 
    if (photoUrl) sheet.getRange(data.rowIndex, 15).setValue(photoUrl); 
    if (data.notas) sheet.getRange(data.rowIndex, 16).setValue(data.notas); 

    try {
        let startObj = sheet.getRange(data.rowIndex, 1).getValue(); 
        let startMs = new Date(startObj).getTime();
        let endMs = now.getTime();
        let diffHours = (endMs - startMs) / (1000 * 60 * 60);
        sheet.getRange(data.rowIndex, 11).setValue(diffHours.toFixed(2));
    } catch(e){}

    // 🚀 NEW: SAVE EVERY TRUCK TO DB-Betonagens
    if (data.trucks && data.trucks.length > 0) {
        const truckSheet = db.getSheetByName("DB-Betonagens");
        if (truckSheet) {
            data.trucks.forEach(t => {
                if (t.state === 'done') {
                    // Uploads the Guia Photo to Google Drive if the worker attached one
                    let guiaUrl = "";
                    if (t.fotoGuia && t.fotoGuia.includes("base64,")) {
                        guiaUrl = uploadTerrenoPhoto(t.fotoGuia, data.obraId, data.obraName, "GUIA_" + (t.plate || "CAMIAO"));
                    }
                    
                    // Writes the exact 20 columns to your new registry
                    truckSheet.appendRow([
                        fullDateStr,               // A: Timestamp
                        data.obraId,               // B: Obra ID
                        data.atividade,            // C: Atividade
                        data.area,                 // D: Área / Zona
                        data.nome,                 // E: Registado por
                        t.plate || "",             // F: Matrícula
                        t.vol || 0,                // G: Volume
                        t.tipoBetao || "",         // H: Tipo Betão
                        t.horaSaida || "",         // I: Hora Saída
                        t.horaChegada || "",       // J: Hora Chegada
                        t.inicioDesc || "",        // K: Início Descarga
                        t.fimDesc || "",           // L: Fim Descarga
                        t.tipoDesc || "",          // M: Tipo Descarga
                        t.temp || "",              // N: Temperatura
                        t.slumpAntes || "",        // O: Slump
                        t.provetesAntes || "",     // P: Provetes
                        t.amostrasAntes || "",     // Q: Amostras
                        guiaUrl,                   // R: Foto Guia
                        t.aditivo || "",           // S: Aditivo Adicionado
                        t.horaAditivacao || ""     // T: Hora Aditivação
                    ]);
                }
            });
        }
    }

    // Notifications
    let safeNome = data.nome || "Equipa";
    let safeAtiv = data.atividade || "Atividade Desconhecida";
    if (finalEstado === "Suspensa") {
       createNotification("coord", "⚠️ Atividade Suspensa no Terreno", `A equipa (${safeNome}) SUSPENDEU os trabalhos na obra ${data.obraName}.\nAtividade: ${safeAtiv}.\nMotivo: ${data.notas || 'Não especificado.'}`, "obras");
    } else if (finalEstado === "Concluída" || finalEstado === "Terminada") {
       createNotification("admin", "🏁 Obra Pronta para Faturação", `Trabalhos concluídos na obra ${data.obraName} (${safeAtiv}). Pode dar início ao processo de Auto de Medição / Faturação.`, "obras");
       createNotification("coord", "🔍 Verificar Qualidade (Obra Concluída)", `A equipa concluiu a atividade: ${safeAtiv} na obra ${data.obraName}. Por favor verifique o relatório e as fotos finais para aprovação.`, "obras");
    }

    // 🚀 Ensure DB-Obras moves to "Em Execução" if it was still in planning/preparation
    if (data.obraId) {
      try {
        const obrasSheet = db.getSheetByName("DB-Obras");
        if (obrasSheet) {
          const oData = obrasSheet.getDataRange().getValues();
          const normId = (val) => String(val || "").trim().toLowerCase().replace(/^(obra-|obr-|pc-)/i, "");
          const targetId = normId(data.obraId);
          for(let i = 1; i < oData.length; i++) {
            let rIdColF = normId(oData[i][5]);
            let rIdColA = normId(oData[i][0]);
            if(rIdColF === targetId || rIdColA === targetId) {
              let currentState = String(oData[i][20] || "").trim().toLowerCase();
              if (currentState.includes("planea") || currentState.includes("planear") || currentState.includes("prepara") || currentState === "adjudicadas" || currentState === "adjudicada") {
                obrasSheet.getRange(i + 1, 21).setValue("Em Execução");
                obrasSheet.getRange(i + 1, 12).setValue("Em Execução");
              }
              break;
            }
          }
          CacheService.getScriptCache().remove("obras_data");
        }
      } catch(oe){}
    }

    return { success: true };
  } catch(e) { return { success: false, message: e.message }; }
}

// =========================================================
// 27. GERADOR DE PDF: TERMO DE ENTREGA (TERRENO)
// =========================================================

function getTermoEntregaData(rawInput) {
    try {
        const crmDbId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"; 
        const finDbId = typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg";
        const ss = SpreadsheetApp.openById(crmDbId);
        
        // 🚀 THE DATA HUNTER
        const PRECIOS_ID = typeof TABLA_PRECIOS_ID !== 'undefined' ? TABLA_PRECIOS_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
        const matrizSs = SpreadsheetApp.openById(PRECIOS_ID);
        const masterSheet = matrizSs.getSheetByName("DB_Atividades_Master");
        let masterMap = {};
        if (masterSheet) {
            const mData = masterSheet.getDataRange().getValues();
            for (let m = 1; m < mData.length; m++) {
                let actName = String(mData[m][1]).trim().toLowerCase();
                if (actName) {
                    masterMap[actName] = {
                        codigo: String(mData[m][0]).trim(),
                        longDesc: String(mData[m][2]).trim() || String(mData[m][1]).trim()
                    };
                }
            }
        }
        
        let cleanInput = String(rawInput).split(" - ")[0].trim().toLowerCase();
        let coreId = cleanInput;
        if (cleanInput.includes(".")) coreId = cleanInput.split(".")[0].trim(); 
        
        const obrasSheet = ss.getSheetByName("DB-Obras");
        const obrasData = obrasSheet.getDataRange().getValues();
        let cliente = "Cliente Desconhecido", projeto = "Projeto Desconhecido";
        let possibleIds = [cleanInput, coreId]; 
        
        for (let i = 1; i < obrasData.length; i++) {
            let col0 = String(obrasData[i][0]).trim().toLowerCase(); 
            let col4 = String(obrasData[i][4]).trim().toLowerCase(); 
            let col5 = String(obrasData[i][5]).trim().toLowerCase(); 
            
            if (col0.includes(coreId) || col4.includes(coreId) || col5.includes(coreId)) {
                cliente = String(obrasData[i][2]).trim(); projeto = String(obrasData[i][3]).trim();
                if (obrasData[i][0]) possibleIds.push(String(obrasData[i][0]).trim().toLowerCase());
                if (obrasData[i][4]) possibleIds.push(String(obrasData[i][4]).split(" - ")[0].trim().toLowerCase());
                if (obrasData[i][5]) possibleIds.push(String(obrasData[i][5]).split(" - ")[0].trim().toLowerCase());
                break;
            }
        }

        // 🚀 THE NEW FIX: BRIDGING PC- to O- + Fetch budgeted indirect costs
        // Because DB-Orcamentos_Linhas uses O- IDs, but DB-Obras uses PC- IDs!
        let custosIndiretosPrevistos = 0;
        try {
            const propSs = SpreadsheetApp.openById(finDbId);
            const propSheet = propSs.getSheetByName("DB-Propostas_Valores");
            if (propSheet) {
                const propData = propSheet.getDataRange().getValues();
                for (let p = 1; p < propData.length; p++) {
                    let pcId = String(propData[p][0]).trim().toLowerCase();
                    let oId = String(propData[p][1]).trim().toLowerCase();
                    
                    let basePcId = pcId.split(" - ")[0];
                    if (possibleIds.includes(pcId) || possibleIds.includes(basePcId)) {
                        if (oId) {
                            possibleIds.push(oId);
                            possibleIds.push(oId.split(" - ")[0]);
                            possibleIds.push(oId.split(".")[0]); // e.g. o-26346
                        }
                        if (propData[p].length > 18 && String(propData[p][18] || "").trim().startsWith("{")) {
                            try {
                                let pJson = JSON.parse(String(propData[p][18]));
                                let ciVal = (parseFloat(pJson.cod500) || 0) + (parseFloat(pJson.shipmentCost) || 0);
                                if (ciVal > 0) custosIndiretosPrevistos = Math.round(ciVal * 100) / 100;
                            } catch (eJsonCi) {}
                        }
                    }
                }
            }
        } catch(e) {}
        
        // Absolute Fallback: Hard convert PC to O just in case!
        let extraTechIds = [];
        possibleIds.forEach(id => {
            if (id.startsWith("pc-")) {
                let match = id.match(/pc-(\d{2})(\d{3})/);
                if (match) extraTechIds.push(`o-${match[1]}${match[2]}`);
            }
        });
        possibleIds = possibleIds.concat(extraTechIds);
        
        const itensSheet = ss.getSheetByName("DB-Itens_Obra");
        const itensData = itensSheet.getDataRange().getValues();
        let itemsMap = {}; // DEDUPLICATOR MAP
        
        for (let i = 1; i < itensData.length; i++) {
            let rawRowId = String(itensData[i][0]).trim().toLowerCase();
            let baseRowId = rawRowId.split(" - ")[0].trim();
            
            if (possibleIds.includes(rawRowId) || possibleIds.includes(baseRowId)) {
                let shortNameRaw = String(itensData[i][1]).trim();
                let parts = shortNameRaw.split(" - ");
                let cleanShortName = parts[0].trim();
                let elemento = parts.length > 1 ? parts.slice(1).join(" - ").trim() : "";
                
                let lookup = masterMap[cleanShortName.toLowerCase()];
                let finalDesc = lookup ? lookup.longDesc : shortNameRaw;
                if (elemento && lookup) finalDesc += " - " + elemento; 

                let dedupKey = shortNameRaw.toLowerCase();
                if (!itemsMap[dedupKey]) {
                    itemsMap[dedupKey] = {
                        codigo: lookup ? lookup.codigo : "-",
                        desc: shortNameRaw,        
                        longDesc: finalDesc,       
                        un: String(itensData[i][2]).trim(),              
                        qtdContratada: parseFloat(itensData[i][3]) || 0, 
                        qtdExecutada: parseFloat(itensData[i][4]) || 0   
                    };
                }
            }
        }
        
        if (Object.keys(itemsMap).length === 0) {
            const orcSheet = ss.getSheetByName("DB-Orcamentos_Linhas");
            const orcData = orcSheet.getDataRange().getValues();
            for (let i = 1; i < orcData.length; i++) {
                let orcId = String(orcData[i][3]).trim().toLowerCase();
                let baseOrcId = orcId.split(" - ")[0].trim();
                let safeOrcIdBase = baseOrcId.split(".")[0]; // Extremos: "o-26346"

                if (possibleIds.includes(orcId) || possibleIds.includes(baseOrcId) || possibleIds.includes(safeOrcIdBase)) {
                    let qtd = parseFloat(orcData[i][13]) || 0;
                    let shortNameRaw = String(orcData[i][11]).trim();
                    let elemento = String(orcData[i][18]).trim(); 
                    
                    let lookup = masterMap[shortNameRaw.toLowerCase()];
                    let finalDesc = lookup ? lookup.longDesc : shortNameRaw;
                    if (elemento && lookup) finalDesc += " - " + elemento;
                    let displayShort = shortNameRaw + (elemento ? " - " + elemento : "");

                    let dedupKey = displayShort.toLowerCase();
                    if (!itemsMap[dedupKey]) {
                        itemsMap[dedupKey] = {
                            codigo: lookup ? lookup.codigo : "-",
                            desc: displayShort,        
                            longDesc: finalDesc,       
                            un: String(orcData[i][12]).trim(),     
                            qtdContratada: qtd, 
                            qtdExecutada: qtd 
                        };
                    }
                }
            }
        }

        // 🚀 THE RELAXED SHIELD: Allows items without an official Master Code to pass through!
        let finalItems = Object.values(itemsMap);

        // Fetch any previously saved executed indirect costs for this Obra
        let custosIndiretosExecutados = custosIndiretosPrevistos;
        let custosIndiretosObs = "";
        try {
            const ciSheet = ss.getSheetByName("DB-Custos_Indiretos_Obra");
            if (ciSheet && ciSheet.getLastRow() > 1) {
                const ciData = ciSheet.getDataRange().getValues();
                for (let c = ciData.length - 1; c >= 1; c--) {
                    let rowId = String(ciData[c][0] || "").trim().toLowerCase();
                    let rowBaseId = rowId.split(" - ")[0].trim();
                    if (possibleIds.includes(rowId) || possibleIds.includes(rowBaseId)) {
                        let savedExec = parseFloat(ciData[c][3]);
                        if (!isNaN(savedExec)) custosIndiretosExecutados = Math.round(savedExec * 100) / 100;
                        let savedPrev = parseFloat(ciData[c][2]);
                        if (custosIndiretosPrevistos <= 0 && !isNaN(savedPrev) && savedPrev > 0) {
                            custosIndiretosPrevistos = Math.round(savedPrev * 100) / 100;
                        }
                        custosIndiretosObs = String(ciData[c][4] || "").trim();
                        break;
                    }
                }
            }
        } catch (eCiRead) {}
        
        return {
            success: true,
            cliente: cliente,
            projeto: projeto,
            items: finalItems,
            custosIndiretosPrevistos: custosIndiretosPrevistos,
            custosIndiretosExecutados: custosIndiretosExecutados,
            custosIndiretosObs: custosIndiretosObs
        };
    } catch (error) {
        return { success: false, message: "Erro ao carregar dados do Termo: " + error.toString() };
    }
}

function generateTermoEntregaPDF(payload) {
  try {
    const TEMPLATE_ID = "1sofYIJf-XUshE7KIJLDMYeleTLpplECobMcc3dKTL0g"; 
    
    // 1. Locate the correct Database
    const crmSs = typeof DB_SPREADSHEET_ID !== 'undefined' ? SpreadsheetApp.openById(DB_SPREADSHEET_ID) : SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    
    // 2. Fetch all missing tags from the CRM
    let dataEntrega = "";
    const obrasSheet = crmSs.getSheetByName("DB-Obras");
    if (obrasSheet) {
        const obrasData = obrasSheet.getDataRange().getValues();
        for (let i = 1; i < obrasData.length; i++) {
            if (String(obrasData[i][5]).trim() === String(payload.obraId).trim() || 
                String(obrasData[i][0]).trim() === String(payload.obraId).trim()) {
                let rawDate = obrasData[i][17]; // Data Conclusão (Col R)
                if (rawDate && rawDate instanceof Date) {
                    dataEntrega = Utilities.formatDate(rawDate, "Europe/Lisbon", "dd/MM/yyyy");
                } else if (rawDate) {
                    dataEntrega = String(rawDate);
                }
                break;
            }
        }
    }
    if (!dataEntrega) dataEntrega = Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy"); 

    let morada = "N/D", localidade = "N/D";
    const projSheet = crmSs.getSheetByName("DB-Projetos");
    if (projSheet) {
        const projData = projSheet.getDataRange().getValues();
        for (let i = 1; i < projData.length; i++) {
            if (String(projData[i][1]).trim().toLowerCase() === String(payload.projeto).trim().toLowerCase()) {
                morada = String(projData[i][3]).trim() || "N/D"; 
                localidade = String(projData[i][4]).trim() || "N/D"; 
                break;
            }
        }
    }

    let doEmail = "N/D", doPhone = "N/D";
    const contSheet = crmSs.getSheetByName("DB-Contactos");
    if (contSheet) {
        const contData = contSheet.getDataRange().getValues();
        for (let i = 1; i < contData.length; i++) {
            if (String(contData[i][2]).trim().toLowerCase() === String(payload.diretorObra).trim().toLowerCase()) {
                doEmail = String(contData[i][5]).trim() || "N/D"; 
                doPhone = String(contData[i][6]).trim() || "N/D"; 
                break;
            }
        }
    }

    // 3. Safe Folder Locator
    let getFolder = function(parent, name) {
        let folders = parent.searchFolders("title = '" + name.replace(/'/g, "\\'") + "'");
        return folders.hasNext() ? folders.next() : parent.createFolder(name);
    };
    
    const rootFolder = DriveApp.getFolderById("10oRNGSAxFDuKbLZT49opFCOj086TAPgT");
    const clientFolder = getFolder(rootFolder, payload.cliente);
    const projectFolder = getFolder(clientFolder, payload.projeto);
    const autosFolder = getFolder(projectFolder, "Autos e Termos");

    // 4. Make a temporary copy of the Template
    const docName = `Termo_Entrega_${payload.obraId}_${Utilities.formatDate(new Date(), "GMT", "yyyyMMdd")}`;
    const tempFile = DriveApp.getFileById(TEMPLATE_ID).makeCopy(docName, autosFolder);
    const doc = DocumentApp.openById(tempFile.getId());
    const body = doc.getBody();
    
    // SCAN BOTH HEADER AND FOOTER FOR TE_NO
    const header = doc.getHeader();
    if (header) header.replaceText("{{TE_NO}}", payload.obraId);
    
    const footer = doc.getFooter();
    if (footer) footer.replaceText("{{TE_NO}}", payload.obraId);

    // 5. Inject the base tags in the Body
    body.replaceText("{{CLIENTE}}", payload.cliente);
    body.replaceText("{{OBRA}}", payload.projeto);
    body.replaceText("{{OBRA_NO}}", payload.obraId);
    body.replaceText("{{TE_NO}}", payload.obraId);
    body.replaceText("{{DIRECAO_OBRA}}", payload.diretorObra);
    body.replaceText("{{DATA}}", Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy"));
    body.replaceText("{{MORADA}}", morada);
    body.replaceText("{{LOCALIDADE}}", localidade);
    body.replaceText("{{DO_EMAIL}}", doEmail);
    body.replaceText("{{DO_PHONE}}", doPhone);
    body.replaceText("{{Date_Entrega}}", dataEntrega);

    // 6. Handle the dynamic Table
    const tables = body.getTables();
    let targetTable = null;
    let templateRow = null;

    for (let i = 0; i < tables.length; i++) {
      let tableText = tables[i].getText();
      if (tableText.includes("{{TABELA_ITENS}}") || tableText.includes("{{TABLE_ITENS}}")) {
        targetTable = tables[i];
        for (let r = 0; r < targetTable.getNumRows(); r++) {
          let rowText = targetTable.getRow(r).getText();
          if (rowText.includes("{{TABELA_ITENS}}") || rowText.includes("{{TABLE_ITENS}}")) {
            templateRow = targetTable.getRow(r);
            break;
          }
        }
        break;
      }
    }

    if (targetTable && templateRow) {
      const rowIndex = targetTable.getChildIndex(templateRow);
      payload.items.forEach((item, index) => {
        let newRow = targetTable.insertTableRow(rowIndex + index + 1, templateRow.copy());
        newRow.replaceText("{{TABELA_ITENS}}", "");
        newRow.replaceText("{{TABLE_ITENS}}", ""); 
        
        // 🚀 THE FIX: Correct Column Mapping & Forced Size 9 Font
        // Column 0: Item Code
        newRow.getCell(0).setText(item.codigo || "-");
        newRow.getCell(0).editAsText().setFontSize(9);
        
        // Column 1: Long Description
        newRow.getCell(1).setText(item.longDesc || item.desc || "-"); 
        newRow.getCell(1).editAsText().setFontSize(8); // 🚀 THE FIX: Dropped to size 8 to prevent word-wrapping!
        
        // Column 2: Unit
        newRow.getCell(2).setText(item.un || "-");
        newRow.getCell(2).editAsText().setFontSize(9);
        
        // Column 3: Contracted Qty
        newRow.getCell(3).setText(item.qtdContratada ? item.qtdContratada.toString() : "0");
        newRow.getCell(3).editAsText().setFontSize(9);
        
        // Column 4: Executed Qty
        newRow.getCell(4).setText(item.qtdExecutada ? item.qtdExecutada.toString() : "0");
        newRow.getCell(4).editAsText().setFontSize(9);
      });
      targetTable.removeRow(rowIndex); 
    }

    // 7. ABSOLUTE SIZING (Hardcoded to 100x40 to prevent page stretch)
    const sigElement = body.findText("{{ASSINATURA}}");
    if (sigElement && payload.assinaturaBase64) {
      let textObj = sigElement.getElement();
      textObj.asText().setText("");
      
      let splitBase = payload.assinaturaBase64.split(',');
      let decodedSig = Utilities.base64Decode(splitBase[1]);
      let blob = Utilities.newBlob(decodedSig, 'image/png', 'signature.png');
      
      let parent = textObj.getParent();
      let img = parent.asParagraph().insertInlineImage(0, blob);
      
      img.setWidth(100); 
      img.setHeight(40); 
    }

    doc.saveAndClose();

    // 8. Convert to PDF and Trash the raw Google Doc
    let rawPdfBlob = tempFile.getAs(MimeType.PDF).setName(`${docName}.pdf`);
    const pdfBlob = (typeof compressPdfBlobIfConfigured === "function")
      ? compressPdfBlobIfConfigured(rawPdfBlob, `${docName}.pdf`, payload ? payload._ilovePdf : null)
      : rawPdfBlob;
    const finalPdf = autosFolder.createFile(pdfBlob).setName(`${docName}.pdf`);
    tempFile.setTrashed(true); 

    const finalUrl = finalPdf.getUrl();

    // 9. THE LINK SAVE
    const obrasDataForSave = obrasSheet.getDataRange().getValues();
    for (let i = 1; i < obrasDataForSave.length; i++) {
        if (String(obrasDataForSave[i][5]).trim() === String(payload.obraId).trim() || 
            String(obrasDataForSave[i][0]).trim() === String(payload.obraId).trim()) {
            obrasSheet.getRange(i + 1, 23).setValue(finalUrl); 
            break;
        }
    }

    CacheService.getScriptCache().remove("obras_data");

    return { success: true, pdfUrl: finalUrl };
  } catch (err) {
    return { success: false, message: err.message };
  }
}

// =========================================================
// TRABALHOS EXTRAS & SCOPE CREEP (TERRENO)
// =========================================================
function reportExtraWork(payload) {
  try {
    const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    
    // 1. Create or open the DB-Trabalhos_Extra sheet
    let extraSheet = db.getSheetByName("DB-Trabalhos_Extra");
    if (!extraSheet) {
        extraSheet = db.insertSheet("DB-Trabalhos_Extra");
        extraSheet.appendRow(["Timestamp", "ID Obra", "Obra", "Atividade", "Área", "Reportado Por", "Qtd Extra", "Notas", "Foto URL"]);
    }

    // 2. Process Photo (if attached)
    let photoUrl = "";
    if (payload.fotoBase64 && payload.fotoBase64.includes("base64,")) {
        photoUrl = uploadTerrenoPhoto(payload.fotoBase64, payload.obraId, payload.obraName, "EXTRA");
    }

    const now = new Date();

    // 3. Save the Extra Work Record
    extraSheet.appendRow([
        now, payload.obraId, payload.obraName, payload.atividade, payload.area, 
        payload.nome, payload.qty, payload.notas, photoUrl
    ]);

    // 4. Send Urgent Notification to the Coordinator
    createNotification(
        "coord", 
        "⚠️ Trabalho Extra Reportado", 
        `O Oficial ${payload.nome} reportou trabalho extra (+${payload.qty}) na Obra ${payload.obraName}.\nAtividade: ${payload.atividade}\nMotivo: ${payload.notas || 'Nenhum motivo especificado.'}`, 
        "obras"
    );

    return { success: true };
  } catch (e) {
    return { success: false, message: e.message };
  }
}


// =========================================================
// 🚀 WORKFLOW DE AVALIAÇÃO DE FIM DE OBRA
// =========================================================

function saveAvaliacaoWorkflow(obraId, clienteNome, ratingObra, ratingCliente) {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    
    // 1. UPDATE THE CLIENT'S RANKING IN DB-CLIENTES
    if (clienteNome) {
      const sheetCli = ss.getSheetByName('DB-Clientes');
      if (sheetCli) {
        const dataCli = sheetCli.getDataRange().getValues();
        for (let i = 1; i < dataCli.length; i++) {
          // If the client name matches, update Column 12 (L) which is the Rating column
          if (String(dataCli[i][2]).trim().toLowerCase() === String(clienteNome).trim().toLowerCase()) {
            sheetCli.getRange(i + 1, 12).setValue(ratingCliente);
            break;
          }
        }
      }
    }
    
    // 2. SAVE THE JOB-SITE (OBRA) RATING IN DB-OBRAS
    if (obraId) {
      const sheetObras = ss.getSheetByName('DB-Obras');
      if (sheetObras) {
        const dataObras = sheetObras.getDataRange().getValues();
        for (let i = 1; i < dataObras.length; i++) {
          // If the Obra ID matches, update Column 23 (W) with the Stars
          if (String(dataObras[i][0]).trim() === String(obraId).trim()) {
            sheetObras.getRange(i + 1, 23).setValue(ratingObra + " Estrelas");
            break;
          }
        }
      }
    }
    
    // Wipe caches so the new stars show up immediately on the screen
    CacheService.getScriptCache().remove("crm_clientes");
    CacheService.getScriptCache().remove("crm_obras");
    
    return { success: true };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function getChecklistParaObra(pcRef) {
  try {
    // 1. Get the base questions from the Configurações
    const baseReq = getConfigChecklist(); 
    if (!baseReq.success) throw new Error("Erro ao carregar checklist base: " + baseReq.message);
    const baseQuestions = baseReq.data;

    // 2. Try to find existing answers for this Processo
    const erpSs = SpreadsheetApp.openById(DB_SPREADSHEET_ID); 
    let sheet = erpSs.getSheetByName("DB-Checklists_Obra");

    let savedAnswers = {};
    if (sheet && sheet.getLastRow() > 1) {
      const data = sheet.getDataRange().getValues();
      for(let i=1; i<data.length; i++) {
        if (String(data[i][0]).trim() === String(pcRef).trim()) {
          savedAnswers = JSON.parse(data[i][1] || "{}");
          break;
        }
      }
    }

    // 3. Merge them together!
    const finalChecklist = baseQuestions.map(q => {
      return {
        pergunta: q.pergunta,
        tipo: q.tipo,
        resposta: savedAnswers[q.pergunta] || ""
      };
    });

    return { success: true, data: finalChecklist };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function saveChecklistRespostas(pcRef, answersObj, modificadoPor) {
  try {
    const erpSs = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    let sheet = erpSs.getSheetByName("DB-Checklists_Obra");

    // Create the sheet automatically if it doesn't exist yet! (Keeps the DB clean)
    if (!sheet) {
      sheet = erpSs.insertSheet("DB-Checklists_Obra");
      sheet.appendRow(["Processo_Ref", "Respostas_JSON", "Modificado_Por", "Data_Hora"]);
      sheet.getRange("A1:D1").setFontWeight("bold").setBackground("#d9ead3");
      sheet.setFrozenRows(1);
    }

    const jsonStr = JSON.stringify(answersObj);
    const timestamp = new Date();

    // 🚀 THE FIX: We completely removed the 'rowIndex' loop. 
    // Now, every time a Vistoria is submitted, it logs a NEW row, building the timeline!
    sheet.appendRow([pcRef, jsonStr, modificadoPor, timestamp]);

    return { success: true };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function getTruckHistory(obraId) {
    try {
        const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
        const truckSheet = db.getSheetByName("DB-Betonagens");
        if (!truckSheet) return { success: true, data: [] };
        
        const tData = truckSheet.getDataRange().getValues();
        let trucks = [];
        
        for(let i = 1; i < tData.length; i++) {
            if (String(tData[i][1]).trim() === String(obraId).trim()) {
                trucks.push({
                    data: String(tData[i][0]).substring(0, 16), // Cleans the timestamp
                    plate: String(tData[i][5]),
                    vol: parseFloat(tData[i][6]) || 0,
                    guiaUrl: String(tData[i][17])
                });
            }
        }
        return { success: true, data: trucks.reverse() }; // Newest first
    } catch(e) { return { success: false, message: e.message }; }
}

function atualizarEstadoObraBackend(obraId, novoEstado) {
  try {
    const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = db.getSheetByName("DB-Obras");
    if (!sheet) throw new Error("Aba 'DB-Obras' não encontrada.");

    const data = sheet.getDataRange().getValues();
    let found = false;
    let projectName = "";
    let clientName = "";
    let rowIndex = -1;

    // 1. Locate the Obra
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][5]).trim() === obraId || String(data[i][0]).trim() === obraId) { 
        rowIndex = i + 1;
        clientName = String(data[i][2]).trim();
        projectName = String(data[i][3]).trim();
        found = true;
        break;
      }
    }

    if (!found) throw new Error("Obra não encontrada na base de dados.");

    // 🚀 2. THE COMMERCIAL INTERCEPTOR (Mapped to True Flow)
    if (novoEstado === "Aprovada") {
      let requiresUpfront = false;
      
      // Look up the Payment Conditions in DB-Propostas_Valores
      const propSheet = db.getSheetByName("DB-Propostas_Valores");
      if (propSheet) {
        const propData = propSheet.getDataRange().getValues();
        for (let p = 1; p < propData.length; p++) {
          // Match by Obra/Projeto name
          if (String(propData[p][7]).trim() === projectName) {
            let paymentCond = String(propData[p][15]).toLowerCase(); // Column P (Index 15)
            // Rule: Does it mention upfront or anticipado?
            if (paymentCond.includes("upfront") || paymentCond.includes("anticipado")) {
              requiresUpfront = true;
            }
            break;
          }
        }
      }

      // 🚀 TRUE FLOW: Route the card based on the exact CSV column names
      if (requiresUpfront) {
        novoEstado = "Fatura Inicial"; 
      } else {
        novoEstado = "Adjudicadas";
      }
    }

    // 3. Save the Final Status
    sheet.getRange(rowIndex, 21).clearDataValidations();
    sheet.getRange(rowIndex, 21).setValue(novoEstado); // Col 21 is Estado ERP

    // Keep Comercial Pipeline in sync
    try {
      let pcRefSync = String(data[rowIndex - 1][4] || "").split(" - ")[0].trim();
      if (typeof syncObraStatusToComercialPipeline === 'function') {
        syncObraStatusToComercialPipeline(pcRefSync, projectName, novoEstado);
      }
    } catch (eSync) {}
    
    // Attempt to clear cache if it exists
    try { CacheService.getScriptCache().remove("obras_data"); } catch(e){}

    // 🚀 4. Trigger Email to Admin (Mapped to True Flow)
    // We notify the Admin when jobs require invoicing actions.
    if (novoEstado === "Fatura Inicial" || novoEstado === "Auto por Enviar" || novoEstado === "Proposta Auto") {
       try { notificarAdminFaturacao(obraId, clientName, projectName); } catch(e) {}
    }

    return { success: true, message: `Estado atualizado para: ${novoEstado}` };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function dailyAutosCheck() {
  try {
    const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const obrasSheet = db.getSheetByName("DB-Obras");
    const clientesSheet = db.getSheetByName("DB-Clientes");
    const colabSheet = db.getSheetByName("DB-Colaboradores");

    if (!obrasSheet || !clientesSheet || !colabSheet) return;

    const obrasData = obrasSheet.getDataRange().getValues();
    const clientesData = clientesSheet.getDataRange().getValues();
    const colabData = colabSheet.getDataRange().getValues();

    // 1. Calculate Target Day (Today + 2 days to get the 48h warning)
    const today = new Date();
    const targetDate = new Date(today);
    targetDate.setDate(targetDate.getDate() + 2);
    const targetDay = targetDate.getDate();

    // 2. Map Client -> Dia Fecho
    let clientFechoMap = {};
    for (let i = 1; i < clientesData.length; i++) {
      let clientName = String(clientesData[i][2]).trim(); // Nome is in Col C (Index 2)
      let diaFechoStr = String(clientesData[i][13]).trim(); // Dia Fecho is in Col N (Index 13)
      let diaFecho = parseInt(diaFechoStr, 10);
      
      if (!isNaN(diaFecho)) {
        clientFechoMap[clientName] = diaFecho;
      }
    }

    // 3. Scan Produção Pipeline
    for (let i = 1; i < obrasData.length; i++) {
      let currentState = String(obrasData[i][19]).trim(); // Kanban State Col 20
      let clientName = String(obrasData[i][2]).trim();

      // If job is running and we are 48h away from the Client's closing day
      if (currentState === "Em Curso" && clientFechoMap[clientName] === targetDay) {
        let obraId = String(obrasData[i][5]).trim();
        let projetoName = String(obrasData[i][3]).trim();
        let equipaStr = String(obrasData[i][12]).trim(); // Encarregado Col 13

        // A. Move to Autos e Entregas
        obrasSheet.getRange(i + 1, 21).setValue("Autos e Entregas");

        // B. Find the Encarregado's Email
        let encarregadoFirstName = equipaStr.split('/')[0].trim();
        let encarregadoEmail = "";

        if (encarregadoFirstName) {
          for (let j = 1; j < colabData.length; j++) {
            let colabName = String(colabData[j][1]).trim(); 
            if (colabName.toLowerCase().includes(encarregadoFirstName.toLowerCase())) {
               encarregadoEmail = String(colabData[j][4]).trim(); // Email Col E
               break;
            }
          }
        }

        let msg = `A obra ${projetoName} entra em fecho de faturação no dia ${targetDay}. Por favor, prepare os Autos de Medição nas próximas 48 horas.`;

        // C. Send Direct Email
        if (encarregadoEmail) {
           try {
             MailApp.sendEmail({
               to: encarregadoEmail,
               subject: `⚠️ 48H: Fecho de Autos - ${projetoName}`,
               body: `Olá,\n\n${msg}\n\nObrigado,\nSistema ConcreteCare`
             });
           } catch(e) { console.error("Falha ao enviar email Autos: " + e.message); }
        }

        // D. Send In-App Notification (Visible to Coord/Encarregado)
        if (typeof createNotification === 'function') {
           createNotification("coord", "⏳ Fecho de Autos (48h)", msg, "obras");
        }
      }
    }

    // Force Kanban board refresh
    CacheService.getScriptCache().remove("obras_data");

  } catch (e) {
    console.error("Erro no dailyAutosCheck: " + e.message);
  }
}

function criarGarantiaBackend(obraId) {
  try {
    const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const obrasSheet = db.getSheetByName("DB-Obras");
    if (!obrasSheet) throw new Error("Aba 'DB-Obras' não encontrada.");

    const oData = obrasSheet.getDataRange().getValues();
    let originalObra = null;

    // Find the original job
    for (let i = 1; i < oData.length; i++) {
      if (String(oData[i][5]).trim() === obraId) { // Col 6 is Obra No
        originalObra = oData[i];
        break;
      }
    }

    if (!originalObra) throw new Error("Obra original não encontrada.");

    const uniqueId = "GAR-" + new Date().getTime();
    const novaObraNo = originalObra[5] + "-GAR";
    const novoProjeto = originalObra[3] + " (GARANTIA)";
    const novaData = Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy HH:mm");

    // 1. Create the new job in DB-Obras
    obrasSheet.appendRow([
      uniqueId,                 // 1. ID_Obra
      originalObra[1],          // 2. Priority
      originalObra[2],          // 3. Cliente
      novoProjeto,              // 4. Nome do Projeto
      originalObra[4],          // 5. PC Referência
      novaObraNo,               // 6. Obra No
      originalObra[6],          // 7. Zona
      originalObra[7],          // 8. Localidade
      novaData,                 // 9. Data Adjudicação
      "Aguardando Preparação",  // 10. Estado Logística
      "Pendente Assignação",    // 11. Estado Planeamento
      "Pend. Empresa",          // 12. Estado SISO
      "",                       // 13. Encarregado (Reset to empty)
      "",                       // 14. Oficial (Reset to empty)
      "-",                      // 15. Prev Inicio
      "",                       // 16. Data Inicio
      "-",                      // 17. Prev Conclusão
      "",                       // 18. Data Conclusão
      "0",                      // 19. % (Reset to 0)
      "Por Planear",            // 20. Estado (Kanban) -> Goes to first column!
      originalObra[20],         // 21. GPS Obra (Keep the same coordinates)
      "GARANTIA"                // 22. Observações (Triggers the RED BADGE)
    ]);

    // 2. Duplicate the tasks in DB-Itens_Obra so the field app has activities to track
    const itensSheet = db.getSheetByName("DB-Itens_Obra");
    if (itensSheet) {
      const iData = itensSheet.getDataRange().getValues();
      for(let k = 1; k < iData.length; k++) {
         if(String(iData[k][0]).trim() === originalObra[5]) {
             // Copy the item but link it to the new novaObraNo, and reset execution values
             itensSheet.appendRow([novaObraNo, iData[k][1], iData[k][2], iData[k][3], 0, 0, 0, 0]);
         }
      }
    }

    // Clear cache to refresh Kanban immediately
    CacheService.getScriptCache().remove("obras_data");

    return { success: true, message: "A Garantia " + novaObraNo + " foi gerada e enviada para 'Por Planear'." };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function getProducaoKPIs() {
  try {
    const erpSs = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const obrasSheet = erpSs.getSheetByName("DB-Obras");
    if (!obrasSheet) throw new Error("Aba DB-Obras não encontrada.");
    
    // Connect to PROPOSTAS_DB to get the Work Type securely
    let workTypeMap = {};
    try {
        const propSs = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4"); 
        const propSheet = propSs.getSheetByName("DB-Propostas");
        if (propSheet) {
            const pData = propSheet.getDataRange().getValues();
            for(let i = 1; i < pData.length; i++) {
                let pc = String(pData[i][1]).trim(); // Col B (PC Number)
                let wt = String(pData[i][14]).trim(); // Col O (Work Type)
                if(pc) workTypeMap[pc] = wt;
            }
        }
    } catch(err) { console.error("Aviso: Não foi possível carregar WorkTypes. " + err.message); }

    const obrasData = obrasSheet.getDataRange().getValues();
    
    let leadTimeSum = 0, leadTimeCount = 0;
    let execTimeSum = 0, execTimeCount = 0;
    let totalAvaliadas = 0;
    
    // Helper to read dates regardless of whether they are strings or true Date objects
    function parseDateSafely(val) {
        if (!val || val === "-" || val === "") return null;
        if (val instanceof Date) return val;
        let str = String(val).trim().split(" ")[0]; // Remove Time if present
        let p = str.split("/");
        if (p.length === 3) return new Date(p[2], p[1]-1, p[0]);
        return null;
    }

    for (let i = 1; i < obrasData.length; i++) {
        let pcRef = String(obrasData[i][4]).trim();
        let basePc = pcRef.split(" - ")[0]; 
        let wt = workTypeMap[basePc] || workTypeMap[pcRef] || "";
        
        // 🚀 THE EXCLUSION RULE: Drop "Tanking" jobs completely
        if (wt.toLowerCase().includes("tanking")) continue;

        let dAdj = parseDateSafely(obrasData[i][8]);  // Col 9: Data Adjudicação
        let dIni = parseDateSafely(obrasData[i][15]); // Col 16: Data Início
        let dCon = parseDateSafely(obrasData[i][17]); // Col 18: Data Conclusão
        
        let evaluated = false;

        // KPI 1: Lead Time (Adjudicação -> Início)
        if (dAdj && dIni) {
            let diff = (dIni - dAdj) / (1000 * 60 * 60 * 24);
            if (diff >= 0) {
                leadTimeSum += diff;
                leadTimeCount++;
                evaluated = true;
            }
        }
        
        // KPI 2: Execution Time (Início -> Concluída)
        if (dIni && dCon) {
            let diff = (dCon - dIni) / (1000 * 60 * 60 * 24);
            if (diff >= 0) {
                execTimeSum += diff;
                execTimeCount++;
                evaluated = true;
            }
        }

        if (evaluated) totalAvaliadas++;
    }
    
    return { 
        success: true, 
        leadTime: leadTimeCount > 0 ? Math.round(leadTimeSum / leadTimeCount) : "--", 
        execTime: execTimeCount > 0 ? Math.round(execTimeSum / execTimeCount) : "--", 
        count: totalAvaliadas 
    };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// ==========================================
// BACKEND: FETCH ADMIN PIPELINE DATA
// ==========================================
function getAdminPipelineData() {
  try {
    // Reconcile "Adjudicadas" with Comercial Pipeline so both boards match 1-to-1
    if (typeof syncAdjudicadasComercialToFinanceiro === 'function') {
      syncAdjudicadasComercialToFinanceiro(false);
    }

    const db = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const obrasSheet = db.getSheetByName("DB-Obras");
    if (!obrasSheet) throw new Error("Aba DB-Obras não encontrada.");

    const data = obrasSheet.getDataRange().getValues();
    
    // 🚀 Load CRM Clients to get Base Payment Terms
    const crmSheet = db.getSheetByName("DB-Clientes");
    const crmClientes = crmSheet ? crmSheet.getDataRange().getValues() : [];
    
    const parseAdminNum_ = (v) => {
      if (typeof v === "number") return isNaN(v) ? 0 : v;
      let s = String(v || "0").replace(/[€$\s%]/g, "");
      if (s.includes(",") && s.includes(".")) {
        if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
        else s = s.replace(/,/g, "");
      } else if (s.includes(",")) {
        s = s.replace(",", ".");
      }
      let n = parseFloat(s);
      return isNaN(n) ? 0 : n;
    };
    const extractAdminSeqDigits_ = (val) => {
      if (!val) return "";
      let s = String(val).trim().split(" - ")[0].split(".")[0].split("_")[0].trim();
      if (!s || /^o-man-/i.test(s) || /manual|legado/i.test(s)) return "";
      let d = s.replace(/[^0-9]/g, "");
      return (d.length >= 4 && d.length <= 7) ? d : "";
    };

    // 🚀 Load Proposals (DB-Propostas_Valores + legacy DB-Propostas) & Invoices (DB-Faturacao)
    let propValores = [];
    let legacyPropValMap = {};
    let cPropCond = 16;
    let cPropFat = 19;
    let ssPropRef = null;
    try {
      ssPropRef = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
      const propSheet = ssPropRef.getSheetByName("DB-Propostas_Valores");
      if (propSheet && propSheet.getLastRow() > 0) {
        propValores = propSheet.getDataRange().getValues();
        const pHeaders = (propValores[0] || []).map(h => String(h || "").trim().toLowerCase());
        const idxCond = pHeaders.findIndex(h => h.includes("condi"));
        const idxFat = pHeaders.findIndex(h => h.includes("procedimento"));
        if (idxCond > -1) cPropCond = idxCond;
        if (idxFat > -1) cPropFat = idxFat;
      }
      const histSheet = ssPropRef.getSheetByName("DB-Propostas");
      if (histSheet && histSheet.getLastRow() > 1) {
        const hData = histSheet.getDataRange().getValues();
        for (let h = 1; h < hData.length; h++) {
          let hPc = String(hData[h][1] || "").split(" - ")[0].trim().toLowerCase();
          let hVal = parseAdminNum_(hData[h][8]);
          if (hPc && hVal > 0 && !legacyPropValMap[hPc]) {
            legacyPropValMap[hPc] = hVal;
            let hSeq = extractAdminSeqDigits_(hPc);
            if (hSeq && !legacyPropValMap["seq:" + hSeq]) legacyPropValMap["seq:" + hSeq] = hVal;
          }
        }
      }
    } catch (eProp) {}

    // Load DB-Faturacao (unpaid / overdue invoice totals per Obra/PC)
    let fatStatsByKey = {};
    try {
      const todayFat = new Date();
      todayFat.setHours(0, 0, 0, 0);
      let seenFatIds = new Set();

      const indexFaturacaoSheet_ = (ssTarget) => {
        if (!ssTarget) return;
        const sFat = ssTarget.getSheetByName("DB-Faturacao");
        if (!sFat || sFat.getLastRow() <= 1) return;
        const dFat = sFat.getDataRange().getValues();
        for (let f = 1; f < dFat.length; f++) {
          let idFat = String(dFat[f][0] || "").trim();
          let refObra = String(dFat[f][1] || "").trim();
          if (!idFat && !refObra) continue;
          let desc = String(dFat[f][2] || "").trim();
          let val = parseAdminNum_(dFat[f][3]);
          let dedupKey = (idFat ? idFat.toLowerCase() : `${refObra.toLowerCase()}_${desc.toLowerCase()}_${val}`);
          if (seenFatIds.has(dedupKey)) continue;
          seenFatIds.add(dedupKey);

          let stLower = String(dFat[f][6] || "Aguardando Pagamento").trim().toLowerCase();
          let isPaid = (stLower === "pago" || stLower === "paga" || stLower === "recebido");
          let isOverdue = false;
          if (!isPaid) {
            if (stLower.includes("vencid")) {
              isOverdue = true;
            } else if (dFat[f][5]) {
              let dV = (dFat[f][5] instanceof Date) ? new Date(dFat[f][5].getTime()) : new Date(dFat[f][5]);
              if (!isNaN(dV.getTime())) {
                dV.setHours(0, 0, 0, 0);
                if (dV < todayFat) isOverdue = true;
              }
            }
          }

          let refShort = refObra.split(" - ")[0].trim().toLowerCase();
          let refSeq = extractAdminSeqDigits_(refShort);
          let keysToUpdate = [];
          if (refShort) keysToUpdate.push(refShort);
          if (refSeq) keysToUpdate.push("seq:" + refSeq);

          keysToUpdate.forEach(kKey => {
            if (!fatStatsByKey[kKey]) fatStatsByKey[kKey] = { hasFaturas: false, pendente: 0, vencido: 0 };
            fatStatsByKey[kKey].hasFaturas = true;
            if (!isPaid) {
              fatStatsByKey[kKey].pendente += val;
              if (isOverdue) fatStatsByKey[kKey].vencido += val;
            }
          });
        }
      };

      indexFaturacaoSheet_(ssPropRef);
      indexFaturacaoSheet_(db);
    } catch (eFat) {}

    let adminJobs = [];
    let seenAdjudicadasKeys = new Set();

    const adminStatusesLower = new Set([
      "adjudicadas",
      "adjudicada",
      "proposta auto",
      "fatura inicial",
      "enviado a produção",
      "enviado a producao",
      "em preparação",
      "em preparacao",
      "em produção",
      "em producao",
      "termo entrega p/ executar",
      "termo entrega enviado",
      "auto por enviar",
      "auto por aprovar",
      "faturas por emitir",
      "faturas enviadas",
      "faturas vencidas",
      "auto inicial",
      "admin - termo de entrega",
      "auto cliente",
      "faturado - aguarda pagamento",
      "faturado - vencido",
      "terminadas",
      "terminada",
      "concluída",
      "concluida",
      "pago",
      "autos e entregas"
    ]);

    for (let i = 1; i < data.length; i++) {
      let estado = String(data[i][20] || "").trim(); 
      let estLower = estado.toLowerCase();

      if (adminStatusesLower.has(estLower)) {
        let rowUid = String(data[i][0] || "").trim();
        let obraIdVal = String(data[i][5] || "").trim() || rowUid;
        let clientName = String(data[i][2] || "").trim();
        let projectName = String(data[i][3] || "").trim();
        if (!obraIdVal && !projectName) continue;
        if (rowUid.startsWith("GAR-") || obraIdVal.toUpperCase().endsWith("-GAR")) continue;
        let pcRefFull = String(data[i][4] || "").trim(); 
        let pcRefBase = pcRefFull.split(" - ")[0].trim();

        // Guard against duplicate cards in 1. Adjudicadas (key by PC/Obra ID so multi-lot projects like Azure can have multiple adjudicated houses)
        if (estLower === "adjudicadas" || estLower === "adjudicada" || estLower === "auto inicial") {
          let adjKey = String(pcRefBase || obraIdVal || projectName).normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
          if (seenAdjudicadasKeys.has(adjKey)) continue;
          seenAdjudicadasKeys.add(adjKey);
        }

        // 1. Fetch Payment Terms, Contracted Proposal Value & Authoritative Client (Proposal first, fallback to DB-Obras / CRM)
        let crmPaymentTerm = "";
        let portalBillingFlow = "";
        let valorContratado = 0;
        let pcRefLower = pcRefBase.toLowerCase();
        let obraSeq = extractAdminSeqDigits_(pcRefBase) || extractAdminSeqDigits_(obraIdVal);
        if (!pcRefLower && obraSeq) {
          pcRefLower = "pc-" + obraSeq;
        }

        if (pcRefLower || obraSeq) {
          for (let p = propValores.length - 1; p >= 1; p--) {
            let rowPcBase = String(propValores[p][0] || "").split(" - ")[0].trim().toLowerCase();
            let rowOrcBase = String(propValores[p][1] || "").split(" - ")[0].trim().toLowerCase();
            let rowSeq = extractAdminSeqDigits_(rowPcBase);
            if ((pcRefLower && (rowPcBase === pcRefLower || (rowOrcBase && rowOrcBase === pcRefLower))) ||
                (obraSeq && rowSeq && rowSeq === obraSeq)) {
              let propCond = propValores[p].length > cPropCond ? String(propValores[p][cPropCond] || "").trim() : "";
              let propFlow = propValores[p].length > cPropFat ? String(propValores[p][cPropFat] || "").trim() : "";
              let propCli = String(propValores[p][5] || "").trim();
              if (propCli && propCli !== "-" && propCli.toLowerCase() !== "n/d" && propCli.toLowerCase() !== "particular") {
                if (clientName !== propCli) {
                  clientName = propCli;
                  try { obrasSheet.getRange(i + 1, 3).setValue(propCli); } catch (eSyncCli) {}
                }
              }
              let vColL = parseAdminNum_(propValores[p][11]);
              // Handle 2025 migrated rows where Col L has "Migrado da Base Antiga" and value was shifted into Col K
              if (vColL <= 0 && String(propValores[p][11] || "").toLowerCase().includes("migrado")) {
                vColL = parseAdminNum_(propValores[p][10]);
              }
              if (vColL <= 0 && propValores[p].length > 18 && String(propValores[p][18] || "").trim().startsWith("{")) {
                try { vColL = parseAdminNum_(JSON.parse(String(propValores[p][18])).valorTotal); } catch (eJ) {}
              }
              if (vColL > 0) valorContratado = vColL;
              if (propCond) crmPaymentTerm = propCond;
              if (propFlow === "Fatura Direta" || propFlow === "Auto de Medição (Cliente)") {
                portalBillingFlow = propFlow;
              }
              break;
            }
          }
        }

        if (valorContratado <= 0) {
          valorContratado = (pcRefLower && legacyPropValMap[pcRefLower]) || (obraSeq && legacyPropValMap["seq:" + obraSeq]) || 0;
        }

        // Resolve unpaid/overdue invoice balances for this Obra/PC
        let fatStat = fatStatsByKey[obraIdVal.toLowerCase()] ||
                      (pcRefLower && fatStatsByKey[pcRefLower]) ||
                      (obraSeq && fatStatsByKey["seq:" + obraSeq]) ||
                      null;

        if (!crmPaymentTerm && clientName) {
          let cliLower = clientName.toLowerCase();
          for (let c = 1; c < crmClientes.length; c++) {
            if (String(crmClientes[c][2] || "").trim().toLowerCase() === cliLower ||
                String(crmClientes[c][1] || "").trim().toLowerCase() === cliLower) {
              crmPaymentTerm = String(crmClientes[c][15] || "").trim(); // Index 15 = Column 16 (CondPagamento)
              break;
            }
          }
        }

        adminJobs.push({
          obraId: obraIdVal,  
          pcRef: pcRefBase,
          cliente: clientName, 
          projeto: projectName, 
          estado: estado,
          perc: String(data[i][19] || "").trim() || "0%",
          crmTerm: crmPaymentTerm,
          portalFlow: portalBillingFlow,
          valorContratado: Number((valorContratado || 0).toFixed(2)),
          valorPendente: fatStat ? Number(fatStat.pendente.toFixed(2)) : 0,
          valorVencido: fatStat ? Number(fatStat.vencido.toFixed(2)) : 0,
          hasFaturas: Boolean(fatStat && fatStat.hasFaturas)
        });
      }
    }

    return { success: true, data: adminJobs };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function getFaturasDaObra(obraId) {
  try {
    // Uses PROPOSTAS_DB_ID since you created DB-Faturacao in that file
    const ss = SpreadsheetApp.openById(PROPOSTAS_DB_ID); 
    const sheet = ss.getSheetByName("DB-Faturacao");
    if (!sheet) throw new Error("Aba DB-Faturacao não encontrada no ficheiro de propostas.");

    const data = sheet.getDataRange().getValues();
    let faturas = [];

    // Loop through the data starting from row 2 (skipping headers)
    for (let i = 1; i < data.length; i++) {
      let currentObraId = String(data[i][1]).trim(); // Column B (Index 1) is Obra No
      
      if (currentObraId === String(obraId).trim()) {
        faturas.push({
          idFatura: String(data[i][0]).trim(),       // Col A
          descricao: String(data[i][2]).trim(),      // Col C
          valor: data[i][3] || 0,                    // Col D
          dataEmissao: String(data[i][4]).trim(),    // Col E
          dataVencimento: String(data[i][5]).trim(), // Col F
          estado: String(data[i][6]).trim()          // Col G
        });
      }
    }

    return { success: true, data: faturas };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function saveFaturaBackend(payload) {
  try {
    const ss = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
    const sheet = ss.getSheetByName("DB-Faturacao");
    if (!sheet) throw new Error("Aba DB-Faturacao não encontrada no ficheiro de propostas.");

    const today = new Date();
    
    // Format the emission date as YYYY-MM-DD
    const dd = String(today.getDate()).padStart(2, '0');
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const yyyy = today.getFullYear();
    const dataEmissao = `${yyyy}-${mm}-${dd}`;

    // Append to DB-Faturacao (7 Columns)
    // [A] ID Fatura, [B] Obra No, [C] Descrição, [D] Valor, [E] Data Emissão, [F] Data Vencimento, [G] Estado
    sheet.appendRow([
      payload.idFatura || "-",
      payload.obraId,
      payload.descricao,
      payload.valor,
      dataEmissao,
      payload.dataVencimento,
      payload.estado
    ]);

    return { success: true };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function verificarFaturasVencidas() {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0); // Ignore time for date comparison
    
    // 1. Open the Invoices Database
    const ssPropostas = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
    const sheetFaturas = ssPropostas.getSheetByName("DB-Faturacao");
    if (!sheetFaturas) throw new Error("DB-Faturacao tab not found.");
    
    const dadosFaturas = sheetFaturas.getDataRange().getValues();
    let obrasVencidas = []; // Array to store Obra IDs that need status updates

    // Loop through invoices (skip header)
    for (let i = 1; i < dadosFaturas.length; i++) {
      let dataVenc = new Date(dadosFaturas[i][5]); // Column F (Index 5)
      let estadoFatura = String(dadosFaturas[i][6]).trim(); // Column G (Index 6)
      let obraId = String(dadosFaturas[i][1]).trim(); // Column B (Index 1)
      
      // If the date has passed AND the status is not "Pago" or "Vencido"
      if (dataVenc < today && estadoFatura !== "Pago" && estadoFatura !== "Vencido") {
        sheetFaturas.getRange(i + 1, 7).setValue("Vencido"); // Update invoice status to Vencido
        if (obraId && !obrasVencidas.includes(obraId)) {
          obrasVencidas.push(obraId); // Save the Obra No to update later
        }
      }
    }

    // 2. Update the Obra status in the main DB (if there are overdue invoices)
    if (obrasVencidas.length > 0) {
      const ssPrincipal = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
      const sheetObras = ssPrincipal.getSheetByName("DB-Obras");
      if (sheetObras) {
        const dadosObras = sheetObras.getDataRange().getValues();
        
        for (let j = 1; j < dadosObras.length; j++) {
          let currentObraNo = String(dadosObras[j][5]).trim(); // Column F (Index 5) is Obra No
          
          if (obrasVencidas.includes(currentObraNo)) {
            // Update Estado in Column T (Index 19 -> Column 20)
            sheetObras.getRange(j + 1, 21).setValue("Faturado - Vencido");
          }
        }
      }
    }
    
    return { success: true, message: "Check complete. " + obrasVencidas.length + " jobs updated." };
  } catch (e) {
    console.error("Error in verificarFaturasVencidas: " + e.message);
    return { success: false, message: e.message };
  }
}

function saveFechoObra(obraId, items, finalState = "Concluída", indirectCosts = null) {
    try {
        const crmDbId = "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"; 
        const ss = SpreadsheetApp.openById(crmDbId);
        
        const obrasSheet = ss.getSheetByName("DB-Obras");
        const obrasData = obrasSheet.getDataRange().getValues();
        
        let foundObraRow = -1;
        let officialObraNo = obraId; 
        
        let cleanId = String(obraId).split(" - ")[0].trim().toLowerCase();
        let coreId = cleanId;
        if (cleanId.includes(".")) coreId = cleanId.split(".")[0].trim();
        
        // 🚀 THE SAFE MATCHER: Exact match on Column A/F first, fallback to coreId
        for (let i = 1; i < obrasData.length; i++) {
            let colA = String(obrasData[i][0]).trim().toLowerCase();
            let colF = String(obrasData[i][5]).trim().toLowerCase();
            
            if (colA === cleanId || colF === cleanId) {
                foundObraRow = i + 1;
                officialObraNo = String(obrasData[i][5]).trim() || String(obrasData[i][4]).trim() || String(obrasData[i][0]).trim();
                break;
            }
        }
        if (foundObraRow === -1 && coreId !== cleanId) {
            for (let i = 1; i < obrasData.length; i++) {
                let colA = String(obrasData[i][0]).trim().toLowerCase();
                let colF = String(obrasData[i][5]).trim().toLowerCase();
                
                if (colA === coreId || colF === coreId) {
                    foundObraRow = i + 1;
                    officialObraNo = String(obrasData[i][5]).trim() || String(obrasData[i][4]).trim() || String(obrasData[i][0]).trim();
                    break;
                }
            }
        }

        if (foundObraRow === -1) {
             return { success: false, message: `Erro: Não conseguimos encontrar o ID "${coreId}" em nenhuma linha da DB-Obras.` };
        }

        const itensSheet = ss.getSheetByName("DB-Itens_Obra");
        const itensData = itensSheet.getDataRange().getValues();
        const updatedItems = {};
        
        for (let i = 1; i < itensData.length; i++) {
            let rowObraId = String(itensData[i][0]).trim().toLowerCase();
            if (rowObraId.includes(coreId)) {
                let rowAtividade = String(itensData[i][1]).trim().toLowerCase();
                items.forEach(item => {
                    let submittedAct = String(item.desc).trim().toLowerCase();
                    if (rowAtividade === submittedAct) {
                        itensSheet.getRange(i + 1, 4).setValue(item.qtdContratada);
                        itensSheet.getRange(i + 1, 5).setValue(item.qtdExecutada);
                        updatedItems[submittedAct] = true;
                    }
                });
            }
        }

        const rowsToAppend = [];
        items.forEach(item => {
            let submittedAct = String(item.desc).trim().toLowerCase();
            if (!updatedItems[submittedAct]) {
                rowsToAppend.push([
                    officialObraNo,        
                    item.desc,             
                    item.un,               
                    item.qtdContratada,    
                    item.qtdExecutada,     
                    0,                     
                    0,                     
                    100                    
                ]);
            }
        });

        if (rowsToAppend.length > 0) {
            itensSheet.getRange(itensSheet.getLastRow() + 1, 1, rowsToAppend.length, rowsToAppend[0].length).setValues(rowsToAppend);
        }

        // Save executed indirect costs in DB-Custos_Indiretos_Obra
        if (indirectCosts && typeof indirectCosts === 'object') {
            try {
                let ciSheet = ss.getSheetByName("DB-Custos_Indiretos_Obra");
                if (!ciSheet) {
                    ciSheet = ss.insertSheet("DB-Custos_Indiretos_Obra");
                    ciSheet.appendRow(["ID_Obra", "Projeto", "Custos_Indiretos_Previstos (€)", "Custos_Indiretos_Executados (€)", "Observações", "Data_Registo"]);
                }
                let projNomeCi = String(obrasData[foundObraRow - 1][3] || "").trim();
                let prevVal = Math.round((parseFloat(indirectCosts.previstos) || 0) * 100) / 100;
                let execVal = Math.round((parseFloat(indirectCosts.executados) || 0) * 100) / 100;
                let obsVal = String(indirectCosts.obs || "").trim();
                let dataReg = Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy HH:mm");

                const ciData = ciSheet.getDataRange().getValues();
                let existingCiRow = -1;
                let targetIdLower = String(officialObraNo).trim().toLowerCase();
                for (let c = 1; c < ciData.length; c++) {
                    let rowCiId = String(ciData[c][0] || "").trim().toLowerCase();
                    if (rowCiId === targetIdLower || rowCiId === cleanId) {
                        existingCiRow = c + 1;
                        break;
                    }
                }
                if (existingCiRow > -1) {
                    ciSheet.getRange(existingCiRow, 1, 1, 6).setValues([[officialObraNo, projNomeCi, prevVal, execVal, obsVal, dataReg]]);
                } else {
                    ciSheet.appendRow([officialObraNo, projNomeCi, prevVal, execVal, obsVal, dataReg]);
                }
            } catch (eCiSave) {
                console.warn("Aviso ao guardar DB-Custos_Indiretos_Obra:", eCiSave);
            }
        }

        obrasSheet.getRange(foundObraRow, 21).clearDataValidations();
        obrasSheet.getRange(foundObraRow, 21).setValue(finalState); // Column 21 is Estado ERP
        obrasSheet.getRange(foundObraRow, 20).setValue(1); // Set 100% in Col 20 (Col T)

        let pcSync = String(obrasData[foundObraRow - 1][4] || "").split(" - ")[0].trim();
        let projSync = String(obrasData[foundObraRow - 1][3] || "").trim();
        if (typeof syncObraStatusToComercialPipeline === 'function') {
            syncObraStatusToComercialPipeline(pcSync, projSync, finalState);
        }

        return { success: true, message: "Quantidades guardadas e estado atualizado com sucesso." };

    } catch (error) {
        return { success: false, message: "Erro no backend: " + error.toString() + " | Stack: " + error.stack };
    }
}

function notificarAdminFaturacao(obraId, cliente, projeto) {
  const emailDestino = "paola@concretecare.pt";
  const assunto = `[Ação Necessária] Termo de Entrega Aprovado: ${projeto}`;
  
  const mensagem = `Olá Paola,
  
O Termo de Entrega da obra ${projeto} (${cliente}) foi assinado e aprovado pelo Coordenador no terreno.

O cartão encontra-se agora na coluna "Termo de Entrega" do seu painel financeiro.
Por favor, aceda ao ERP para associar os valores (PVPs) e gerar a Proposta de Auto.

Obrigado,
ConcreteCare ERP`;

  try {
    MailApp.sendEmail(emailDestino, assunto, mensagem);
  } catch (e) {
    console.error("Erro ao enviar email para Paola: " + e.message);
  }
}

// =========================================================
// 🚀 NEW: FETCH TECHNICAL PASSPORT DATA
// =========================================================
function getPassaporteBetonagem(rowId) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Betonagens");
    if (!sheet) throw new Error("Aba DB-Betonagens não encontrada.");

    let row = parseInt(rowId, 10);
    if (isNaN(row) || row < 2) throw new Error("ID de linha inválido.");

    // Fetch the exact row data
    let data = sheet.getRange(row, 1, 1, 20).getValues()[0];

    const formatTime = (val) => {
        if (!val) return "--:--";
        if (val instanceof Date) return Utilities.formatDate(val, "Europe/Lisbon", "HH:mm");
        try {
            let d = new Date(val);
            if (!isNaN(d.getTime())) return Utilities.formatDate(d, "Europe/Lisbon", "HH:mm");
        } catch(e) {}
        return String(val).trim();
    };

    const getDirectUrl = (url) => {
        if (!url) return "";
        if (url.includes("file/d/")) {
            let id = url.split("file/d/")[1].split("/")[0].split("?")[0];
            return `https://lh3.googleusercontent.com/d/${id}`;
        }
        return url;
    };

    let result = {
        timestamp: formatTime(data[0]),
        registadoPor: String(data[4]),
        matricula: String(data[5]),
        volume: parseFloat(data[6]) || 0,
        tipoBetao: String(data[7]),
        saidaCentral: formatTime(data[8]),
        chegadaObra: formatTime(data[9]),
        fimDescarga: formatTime(data[11]),
        tipoDescarga: String(data[12]),
        temperatura: String(data[13]),
        slump: String(data[14]),
        provetes: String(data[15]),
        fotoGuia: getDirectUrl(String(data[17])),
        aditivo: String(data[18]),
        horaAditivo: formatTime(data[19])
    };

    return { success: true, data: result };
  } catch (error) {
    return { success: false, message: error.message };
  }
}

function fixAdjudicationMisalignment() {
  // 1. Connect to the Database
  const DB_SPREADSHEET_ID = "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"; 
  const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  const sheet = ss.getSheetByName("DB-Obras");
  
  if (!sheet) {
    console.error("DB-Obras sheet not found.");
    return;
  }
  
  const data = sheet.getDataRange().getValues();
  let correctedLogisticsCount = 0;
  let correctedObsCount = 0;
  
  // 2. Loop through all rows safely (starting from row 2)
  for (let i = 1; i < data.length; i++) {
    let row = data[i];
    let rowIndex = i + 1; // Actual Google Sheet row number
    
    // --- FIX 1: The Logistics/Date Block Shift ---
    // If Column J (Index 9) has "Aguardando Preparação", the data shifted left!
    if (String(row[9]).trim() === "Aguardando Preparação" && String(row[10]).trim() === "Pendente Assignação") {
      
      let valDistrito = "";                 // Belongs in Col H (Index 7)
      let valLocalidade = row[7];           // Was pushed to Distrito, belongs in Localidade (Col I)
      let valDataAdj = row[8];              // Was pushed to Localidade, belongs in Data (Col J)
      let valEstLog = row[9];               // Was pushed to Data, belongs in Est Logística (Col K)
      let valEstPlan = row[10];             // Was pushed to Est Logística, belongs in Est Planeamento (Col L)
      let valEstSiso = row[11];             // Was pushed to Est Planeamento, belongs in Est SISO (Col M)
      
      // Surgically overwrite only columns H through M for this specific row
      sheet.getRange(rowIndex, 8, 1, 6).setValues([[ valDistrito, valLocalidade, valDataAdj, valEstLog, valEstPlan, valEstSiso ]]);
      correctedLogisticsCount++;
    }
    
    // --- FIX 2: The GPS/Observations Block Shift ---
    // If Column V (Index 21) has "Nova Adjudicação", the data shifted left!
    if (String(row[21]).trim() === "Nova Adjudicação") {
      
      let valGps = "";                      // Belongs in Col V (Index 21)
      let valObs = row[21];                 // Was pushed to GPS, belongs in Observações (Col W)
      
      // Surgically overwrite only columns V and W for this specific row
      sheet.getRange(rowIndex, 22, 1, 2).setValues([[ valGps, valObs ]]);
      correctedObsCount++;
    }
  }
  
  // Force Google Sheets to visually update immediately
  SpreadsheetApp.flush();
  console.log(`SUCCESS: Fixed ${correctedLogisticsCount} Logistics blocks and ${correctedObsCount} Observation blocks.`);
}

// ==========================================
// BACKEND: FETCH DOSSIER DA OBRA (PREPARAÇÃO)
// ==========================================
function getPreparacaoDossierData(obraId) {
    try {
        // 1. Open the Local CRM Database
        const ssCRM = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"); 
        
        // 2. Open the External Proposals Database using the ID you just provided!
        const ssPropostas = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");

        let payload = {
            obraId: obraId, projeto: "", cliente: "", pcRef: "", localidade: "",
            workType: "",
            lat: "", lng: "",
            diretor: { nome: "Não Definido", email: "", tel: "" },
            encarregadoCli: { nome: "Não Definido", email: "", tel: "" },
            vistoria: { croquisUrl: "", fotosUrls: [], anexos: [], respostas: {} },
            existingGuias: [],
            shippedTotals: {},
            originLocations: [],
            bom: { 
                atividades: [], 
                totalHoras: 0, 
                teoDias: 0, 
                equipaPrevista: 0,
                precisaHotel: false,
                logistica: { totalRefeicoes: 0, totalNoites: 0, totalViagens: 0, totalKmCalculado: 0 } 
            }
        };

        // 1. Get Base Obra Info & The Winning Proposal ID (PC-XXXX) from CRM DB
        const normIdLocal = (id) => String(id || "").replace(/^(OBRA|OBR)-/i, '').trim().toLowerCase();
        const isIdMatchLocal = (a, b) => {
          let sa = String(a || "").trim();
          let sb = String(b || "").trim();
          if (!sa || !sb) return false;
          if (sa.toLowerCase() === sb.toLowerCase()) return true;
          let na = normIdLocal(sa);
          let nb = normIdLocal(sb);
          return na !== "" && na === nb;
        };

        const oData = ssCRM.getSheetByName("DB-Obras").getDataRange().getValues();
        for (let i = 1; i < oData.length; i++) {
            let colA = String(oData[i][0]).trim();
            let colF = String(oData[i][5]).trim();
            if (isIdMatchLocal(colF, obraId) || isIdMatchLocal(colA, obraId)) {
                payload.cliente = String(oData[i][2]).trim();
                payload.projeto = String(oData[i][3]).trim();
                payload.pcRef = String(oData[i][4]).split(" - ")[0].trim(); // Grabs "PC-XXXX"
                payload.localidade = String(oData[i][8]).trim();
                payload.currentEstado = String(oData[i][20] || oData[i][11] || "").trim();
                payload.rowIndexAtivas = i + 1;
                break;
            }
        }
        if (!payload.projeto) throw new Error("Obra não encontrada.");

        // 2. Get Contacts & GPS from CRM DB
        const pData = ssCRM.getSheetByName("DB-Projetos").getDataRange().getValues();
        for (let i = 1; i < pData.length; i++) {
            if (String(pData[i][1]).trim() === payload.projeto || String(pData[i][0]).trim() === payload.projeto) {
                payload.diretor.nome = String(pData[i][5]).trim();
                payload.encarregadoCli.nome = String(pData[i][6]).trim();
                payload.lat = String(pData[i][21]).trim(); 
                payload.lng = String(pData[i][22]).trim(); 
                if(!payload.localidade) payload.localidade = String(pData[i][3]).trim(); 
                break;
            }
        }

        const cData = ssCRM.getSheetByName("DB-Contactos").getDataRange().getValues();
        for (let i = 1; i < cData.length; i++) {
            let nomeContato = String(cData[i][2]).trim();
            if (nomeContato && nomeContato === payload.diretor.nome) {
                payload.diretor.email = String(cData[i][5]).trim();
                payload.diretor.tel = String(cData[i][6]).trim();
            }
            if (nomeContato && nomeContato === payload.encarregadoCli.nome) {
                payload.encarregadoCli.email = String(cData[i][5]).trim();
                payload.encarregadoCli.tel = String(cData[i][6]).trim();
            }
        }

        // 🚀 THE BULLETPROOF LINK: Look up DB-Propostas_Valores in the EXTERNAL PROPOSALS DB!
        let exactQuoteId = "";
        if (payload.pcRef && payload.pcRef.startsWith("PC-")) {
            try {
                const propValData = ssPropostas.getSheetByName("DB-Propostas_Valores").getDataRange().getValues();
                for (let i = 1; i < propValData.length; i++) {
                    if (String(propValData[i][0]).trim() === payload.pcRef) {
                        exactQuoteId = String(propValData[i][1]).trim(); // Extracts the exact O-XXXX.XX.X.X
                        break;
                    }
                }
            } catch(e) {
                console.error("Error reading DB-Propostas_Valores:", e.message);
            }
        }
        
        // Fallback just in case the link is missing
        if (!exactQuoteId && payload.pcRef) {
            exactQuoteId = payload.pcRef.replace("PC-", "O-");
        }

        // 2.5: Grab Logistics Quantities & Estimated Team Size from DB-Orcamentos_Valores in the EXTERNAL PROPOSALS DB!
        try {
            if (exactQuoteId) {
                const finData = ssPropostas.getSheetByName("DB-Orcamentos_Valores").getDataRange().getValues();
                for (let i = 1; i < finData.length; i++) {
                    if (String(finData[i][0]).split(" - ")[0].trim() === exactQuoteId) {
                        payload.bom.logistica.totalRefeicoes = parseFloat(finData[i][12]) || 0;
                        payload.bom.logistica.totalNoites = parseFloat(finData[i][13]) || 0;
                        payload.bom.logistica.totalViagens = parseFloat(finData[i][14]) || 0;
                        payload.bom.logistica.totalKmCalculado = parseFloat(finData[i][15]) || 0;
                        if (finData[i][5] && String(finData[i][5]).trim().startsWith("{")) {
                            try {
                                const orcJson = JSON.parse(String(finData[i][5]));
                                const estTeam = parseInt(
                                    (orcJson.logistica && orcJson.logistica.equipa) ||
                                    orcJson.equipa ||
                                    orcJson.numTrabalhadores ||
                                    0,
                                    10
                                ) || 0;
                                if (estTeam > 0) payload.bom.equipaPrevista = estTeam;
                                if (!payload.workType && orcJson.workType) {
                                    payload.workType = String(orcJson.workType).trim();
                                }
                            } catch (eJsonTeam) {}
                        }
                        break;
                    }
                }
            }
        } catch (e) {}

        // 3. Get BOM Activities purely by exactQuoteId from the CRM DB
        let calcTotalHoras = 0;
        const orcLinhasData = ssCRM.getSheetByName("DB-Orcamentos_Linhas").getDataRange().getValues();
        
        for (let i = 1; i < orcLinhasData.length; i++) {
            let itemPcFull = String(orcLinhasData[i][3]).trim();
            
            // 🚀 PURE ID MATCHING: Ignore Project Name completely
            if (exactQuoteId && itemPcFull.includes(exactQuoteId)) {
                payload.bom.precisaHotel = String(orcLinhasData[i][9]).trim().toLowerCase() === "sim";
                if (!payload.workType && orcLinhasData[i][10]) {
                    payload.workType = String(orcLinhasData[i][10]).trim();
                }
                payload.bom.teoDias = parseFloat(orcLinhasData[i][7]) || payload.bom.teoDias;
                payload.bom.totalHoras = parseFloat(orcLinhasData[i][8]) || payload.bom.totalHoras;
                
                let atividade = String(orcLinhasData[i][11]).trim();
                let un = String(orcLinhasData[i][12]).trim();
                let qtd = parseFloat(orcLinhasData[i][13]) || 0;
                let notas = String(orcLinhasData[i][14] || "").trim();
                let horas = parseFloat(orcLinhasData[i][17]) || 0; 
                let elemento = String(orcLinhasData[i][18] || "").trim(); 
                let artigo = orcLinhasData[i].length > 19 ? String(orcLinhasData[i][19] || "").trim() : "";
                
                let displayName = elemento ? `${atividade} <span style="color:#888; font-size:11px;">(${elemento})</span>` : atividade;
                let rendimento = horas > 0 ? (qtd / (horas / 8)).toFixed(2) : "N/D";                
                calcTotalHoras += horas;

                if (qtd > 0) {
                    payload.bom.atividades.push({
                        nome: displayName,
                        atividade: atividade,
                        elemento: elemento,
                        notas: notas,
                        artigo: artigo,
                        un: un,
                        qtd: qtd,
                        horas: horas,
                        rendimentoHora: rendimento
                    });
                }
            }
        }
        
        if (payload.bom.totalHoras === 0) payload.bom.totalHoras = parseFloat(calcTotalHoras.toFixed(2));
        if (!payload.bom.teoDias || payload.bom.teoDias <= 0) {
            payload.bom.teoDias = payload.bom.totalHoras > 0 ? Math.ceil(payload.bom.totalHoras / 8) : 0;
        }

        // 4. Get Vistoria Checklist from the CRM DB
        const chkData = ssCRM.getSheetByName("DB-Checklist_Obras").getDataRange().getValues();
        let headers = chkData[0];
        let exactFam = exactQuoteId ? exactQuoteId.split(".").slice(0, 2).join(".") : null;
        let targetProject = String(payload.projeto).trim().toLowerCase();
        
        for (let i = chkData.length - 1; i >= 1; i--) {
            let rowBasePc = String(chkData[i][2]).trim();
            let rowFam = rowBasePc.split(".").slice(0, 2).join(".");
            
            if ((exactFam && rowFam === exactFam) || (!exactFam && String(chkData[i][1]).trim().toLowerCase() === targetProject)) {
                payload.vistoria.croquisUrl = String(chkData[i][8]).trim();
                for (let j = 9; j < 36; j++) {
                    if (headers[j] && chkData[i][j]) payload.vistoria.respostas[headers[j]] = chkData[i][j];
                }
                break;
            }
        }

        // 5. Get Vistoria Photos
        try {
            const rootFolder = DriveApp.getFolderById("1DXrLQsa3S_HowyIoGZddcjGTMqEDzScU");
            const safeProjectName = payload.projeto.replace(/'/g, "\\'");
            const projSearch = rootFolder.searchFolders(`title = '${safeProjectName}' and trashed = false`);
            if (projSearch.hasNext()) {
                const pFolder = projSearch.next();
                const fotoSearch = pFolder.searchFolders(`title = '1 - Fotos Terreno' and trashed = false`);
                if (fotoSearch.hasNext()) {
                    const fFolder = fotoSearch.next();
                    const files = fFolder.getFiles();
                    while (files.hasNext()) {
                        let file = files.next();
                        let mt = String(file.getMimeType() || "").toLowerCase();
                        if (mt.includes("image/") || mt === "application/pdf") {
                            let url = file.getUrl();
                            if (mt.includes("image/")) payload.vistoria.fotosUrls.push(url);
                            payload.vistoria.anexos.push({ url: url, name: file.getName(), mimeType: mt });
                        }
                    }
                }
            }
        } catch (e) {}

        // 6. Get Origin Locations & Existing Guias de Transporte for this Obra (Partial Shipment Tracking)
        try {
            if (typeof INVENTORY_DB_ID !== 'undefined' && INVENTORY_DB_ID) {
                const invSs = SpreadsheetApp.openById(INVENTORY_DB_ID);
                const locSheet = invSs.getSheetByName("DB-Locations");
                if (locSheet && locSheet.getLastRow() > 1) {
                    const locData = locSheet.getDataRange().getValues();
                    let armazens = [];
                    let outros = [];
                    for (let l = 1; l < locData.length; l++) {
                        let lName = String(locData[l][2] || "").trim();
                        let lState = String(locData[l][3] || "").trim();
                        if (lName && lState !== "Closed") {
                            if (lName.toLowerCase().includes("armaz")) armazens.push(lName);
                            else outros.push(lName);
                        }
                    }
                    payload.originLocations = armazens.concat(outros);
                }

                const movSheet = invSs.getSheetByName("DB-Movements");
                if (movSheet && movSheet.getLastRow() > 1) {
                    const movData = movSheet.getDataRange().getValues();
                    const projLower = String(payload.projeto || "").trim().toLowerCase();
                    const pcLower = String(payload.pcRef || "").trim().toLowerCase();
                    const obraLower = String(payload.obraId || "").trim().toLowerCase();
                    let guiasMap = {};
                    let guiasOrder = [];

                    for (let m = movData.length - 1; m >= 1; m--) {
                        let destStr = String(movData[m][2] || "").trim();
                        let destLower = destStr.toLowerCase();
                        let matchDest = (projLower && (destLower === projLower || destLower.includes(projLower))) ||
                                        (pcLower && destLower.includes(pcLower)) ||
                                        (obraLower && destLower.includes(obraLower));
                        if (!matchDest) continue;

                        let gId = String(movData[m][11] || "").trim() || ("GT-ROW-" + m);
                        let itemId = String(movData[m][3] || "").trim();
                        let itemName = String(movData[m][4] || "").trim();
                        let itemQty = parseFloat(movData[m][5]) || 0;
                        let status = String(movData[m][12] || "Em Trânsito").trim();
                        let pdfUrl = String(movData[m][13] || "").trim();
                        let dtStr = "";
                        try {
                            dtStr = movData[m][0] ? Utilities.formatDate(new Date(movData[m][0]), "Europe/Lisbon", "dd/MM/yyyy HH:mm") : "";
                        } catch (eDt) {
                            dtStr = String(movData[m][0] || "");
                        }

                        if (!guiasMap[gId]) {
                            guiasMap[gId] = {
                                guiaId: gId,
                                data: dtStr,
                                origem: String(movData[m][1] || "").trim(),
                                destino: destStr,
                                status: status,
                                pdfUrl: pdfUrl,
                                items: []
                            };
                            guiasOrder.push(gId);
                        }
                        guiasMap[gId].items.push({ id: itemId, name: itemName, qty: itemQty });

                        if (itemName) {
                            let kName = itemName.toLowerCase();
                            payload.shippedTotals[kName] = Math.round(((payload.shippedTotals[kName] || 0) + itemQty) * 100) / 100;
                        }
                        if (itemId) {
                            let kId = itemId.toLowerCase();
                            payload.shippedTotals[kId] = Math.round(((payload.shippedTotals[kId] || 0) + itemQty) * 100) / 100;
                        }
                    }

                    payload.existingGuias = guiasOrder.map(id => guiasMap[id]);
                }
            }
        } catch (eInv) {
            console.warn("Aviso ao ler Guias de Transporte em getPreparacaoDossierData:", eInv);
        }

        return { success: true, data: payload };

    } catch (e) {
        return { success: false, message: e.message };
    }
}

// ==========================================
// BACKEND: EMITIR GUIA DE TRANSPORTE FROM PREPARAÇÃO (TANKING / PARTIAL SHIPMENTS)
// ==========================================
function emitirGuiaFromPreparacao(payload) {
    try {
        if (!payload || !payload.origem || !payload.destino || !Array.isArray(payload.items) || payload.items.length === 0) {
            return { success: false, message: "Preencha a origem, destino e pelo menos um material com quantidade > 0." };
        }

        // Resolve official P- / F- resource IDs from DB_Master_Resources when possible
        let masterNameToId = {};
        try {
            const masterSheet = SpreadsheetApp.openById(TABLA_PRECIOS_ID).getSheetByName("DB_Master_Resources");
            if (masterSheet && masterSheet.getLastRow() > 1) {
                const mData = masterSheet.getDataRange().getValues();
                for (let i = 1; i < mData.length; i++) {
                    let id = String(mData[i][0] || "").trim();
                    let name = String(mData[i][2] || "").trim().toLowerCase();
                    if (id && name && !masterNameToId[name]) {
                        masterNameToId[name] = id;
                    }
                }
            }
        } catch (eMaster) {}

        const cleanItems = payload.items
            .map(it => {
                let name = String(it.name || "").trim();
                let qty = Math.round((parseFloat(it.qty) || 0) * 100) / 100;
                let id = String(it.id || "").trim();
                if (!id || id === "MAT") {
                    id = masterNameToId[name.toLowerCase()] || "MAT";
                }
                return { id: id, name: name, qty: qty };
            })
            .filter(it => it.name && it.qty > 0);

        if (cleanItems.length === 0) {
            return { success: false, message: "Nenhuma quantidade válida (> 0) selecionada para envio." };
        }

        const dispatchRes = processDispatch({
            origem: String(payload.origem).trim(),
            destino: String(payload.destino).trim(),
            entreguePor: String(payload.entreguePor || "ConcreteCare").trim(),
            transportadoPor: String(payload.transportadoPor || "Transporte Próprio").trim(),
            driverSignature: "",
            items: cleanItems
        });

        if (!dispatchRes || !dispatchRes.success) {
            return { success: false, message: (dispatchRes && dispatchRes.message) || "Erro ao emitir Guia de Transporte." };
        }

        // Move Tanking Obra from Pre-Production / Preparation to "Em Execução" if applicable
        if (payload.obraId) {
            try {
                const ssCRM = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
                const obrasSheet = ssCRM.getSheetByName("DB-Obras");
                if (obrasSheet && obrasSheet.getLastRow() > 1) {
                    const oData = obrasSheet.getDataRange().getValues();
                    const targetLower = String(payload.obraId).trim().toLowerCase();
                    for (let i = 1; i < oData.length; i++) {
                        let colA = String(oData[i][0] || "").trim().toLowerCase();
                        let colF = String(oData[i][5] || "").trim().toLowerCase();
                        if (colA === targetLower || colF === targetLower) {
                            let curEst = String(oData[i][20] || "").trim().toLowerCase();
                            if (curEst === "enviado a produção" || curEst === "enviado a producao" || curEst === "em preparação" || curEst === "em preparacao" || curEst === "planeado" || curEst === "adjudicadas" || curEst === "fatura inicial") {
                                obrasSheet.getRange(i + 1, 21).clearDataValidations();
                                obrasSheet.getRange(i + 1, 21).setValue("Em Execução");
                                let pcSync = String(oData[i][4] || "").split(" - ")[0].trim();
                                let projSync = String(oData[i][3] || "").trim();
                                if (typeof syncObraStatusToComercialPipeline === 'function') {
                                    syncObraStatusToComercialPipeline(pcSync, projSync, "Em Execução");
                                }
                            }
                            break;
                        }
                    }
                }
            } catch (eStatus) {
                console.warn("Aviso ao atualizar estado da Obra Tanking:", eStatus);
            }
        }

        return {
            success: true,
            guiaId: dispatchRes.guiaId,
            pdfUrl: dispatchRes.pdfUrl,
            data: Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy HH:mm"),
            items: cleanItems
        };
    } catch (err) {
        return { success: false, message: "Erro ao emitir Guia: " + err.message };
    }
}

// ==========================================
// BACKEND: UPLOAD PREPARATION TASK INITIAL PHOTO (FOTO ANTES)
// ==========================================
function uploadPrepTaskInitialPhoto(obraId, projeto, areaName, base64Data) {
    try {
        if (!base64Data || !base64Data.includes("base64,")) {
            return { success: false, message: "Imagem inválida." };
        }
        const safeTag = "ANTES_" + String(areaName || "ZONA").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 30);
        const url = uploadTerrenoPhoto(base64Data, obraId, projeto, safeTag);
        if (!url) return { success: false, message: "Falha ao guardar imagem no Drive." };
        return { success: true, url: url };
    } catch (err) {
        return { success: false, message: "Erro ao carregar foto inicial: " + err.message };
    }
}

// ==========================================
// BACKEND: UPLOAD PREPARATION PHOTO OR PDF SKETCH TO DRIVE
// ==========================================
function uploadPrepAttachmentToDrive(projeto, fileName, mimeType, dataUrl) {
    try {
        if (!projeto || !dataUrl || !dataUrl.includes("base64,")) {
            return { success: false, message: "Ficheiro ou projeto inválido." };
        }
        const rootFolder = DriveApp.getFolderById("1DXrLQsa3S_HowyIoGZddcjGTMqEDzScU");
        const safeProj = String(projeto).trim().replace(/'/g, "\\'");
        const projSearch = rootFolder.searchFolders(`title = '${safeProj}' and trashed = false`);
        const pFolder = projSearch.hasNext() ? projSearch.next() : rootFolder.createFolder(String(projeto).trim());

        const fotoSearch = pFolder.searchFolders(`title = '1 - Fotos Terreno' and trashed = false`);
        const fFolder = fotoSearch.hasNext() ? fotoSearch.next() : pFolder.createFolder("1 - Fotos Terreno");

        const base64Body = dataUrl.split("base64,")[1];
        const decoded = Utilities.base64Decode(base64Body);
        const safeMime = mimeType || (String(fileName).toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/jpeg");
        const safeName = String(fileName || ("Anexo_" + new Date().getTime())).trim();
        const blob = Utilities.newBlob(decoded, safeMime, safeName);
        const created = fFolder.createFile(blob);

        return {
            success: true,
            url: created.getUrl(),
            name: created.getName(),
            mimeType: safeMime
        };
    } catch (err) {
        return { success: false, message: "Erro ao carregar ficheiro: " + err.message };
    }
}

// ==========================================
// BACKEND: GET COLABORADORES LIST
// ==========================================
function getColaboradoresList() {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    if (!colabSheet) throw new Error("Aba DB-Colaboradores não encontrada.");

    const data = colabSheet.getDataRange().getValues();
    let workers = [];

    // Loop starts at row 2 (index 1) to skip the header row
    for (let i = 1; i < data.length; i++) {
        let id = String(data[i][0] || "").trim();           // Col A [0]: ID
        let nome = String(data[i][1] || "").trim();         // Col B [1]: Nome Completo
        
        // Only add valid workers who have both an ID and a Name
        if (id !== "" && nome !== "") {
            workers.push({
                id: id,
                nome: nome,
                cargo: String(data[i][2] || "S/ Cargo").trim(),      // Col C [2]: Cargo / Categoria
                foto: String(data[i][13] || "").trim(),              // Col N [13]: Foto_Perfil_URL
                kpi_atp: String(data[i][37] || "N/A").trim(),        // Col AL [37]: ATP_Pontuacao_Global
                kpi_assid: String(data[i][38] || "N/A").trim(),      // Col AM [38]: KPI_Assiduidade
                kpi_perf: String(data[i][39] || "N/A").trim()        // Col AN [39]: KPI_Performance
            });
        }
    }

    // Sort alphabetically by name so it is easy to find in the popup list
    workers.sort((a, b) => a.nome.localeCompare(b.nome));

    return { success: true, data: workers };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

// ==========================================
// BACKEND: FETCH RECIPES FOR DASHBOARD
// ==========================================
function getBOMRecipes() {
  try {
    // 🚀 THE FIX: Hardcoding the exact ID, completely ignoring the old global variable!
    const ss = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
    
    const sheet = ss.getSheetByName("DB-Recipes");
    
    if (!sheet) {
      return { success: false, message: "ERRO: Não encontrei a aba 'DB-Recipes'. Verifique se apagou a aba acidentalmente." }; 
    }

    const data = sheet.getDataRange().getValues();
    if (data.length < 2) return { success: true, data: [] }; 

    let recipes = [];
    let headers = data[0].map(h => String(h).trim()); 
    
    let idxActName = headers.indexOf("Activity Name");
    let idxResName = headers.indexOf("Resource Name");
    let idxType = headers.indexOf("Type");
    let idxUnit = headers.indexOf("Unit");
    let idxQty = headers.indexOf("Qty/Unit");

    if (idxActName === -1 || idxResName === -1) {
        return { success: false, message: `ERRO: Colunas não encontradas. Verifique a Linha 1 do Excel.` };
    }

    for (let i = 1; i < data.length; i++) {
        let act = String(data[i][idxActName]).trim();
        if (act !== "") {
            recipes.push({
                atividade: act,
                recurso: String(data[i][idxResName]).trim(),
                tipo: idxType !== -1 ? String(data[i][idxType]).trim() : "",
                un: idxUnit !== -1 ? String(data[i][idxUnit]).trim() : "un",
                qtdPorUnidade: idxQty !== -1 ? (parseFloat(String(data[i][idxQty]).replace(',', '.')) || 0) : 0
            });
        }
    }
    
    return { success: true, data: recipes };
  } catch (e) {
    return { success: false, message: "Erro Servidor: " + e.message };
  }
}

function testRecipes() {
  const ss = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
  const tabNames = ss.getSheets().map(s => s.getName());
  console.log("ABAS ENCONTRADAS:", tabNames);
}

function getWorkerAllocations() {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const alocacoesSS = ss;

    const alocacoesSheet = alocacoesSS.getSheetByName("DB-Alocacoes");
    const zonasSheet = ss.getSheetByName("DB-Zonas_Obra");
    const obrasSheet = ss.getSheetByName("DB-Obras");
    const colabSheet = ss.getSheetByName("DB-Colaboradores");

    let workerData = {};
    const ensureWorker = (key) => {
      if (!workerData[key]) {
        workerData[key] = { macro_jobs: [], micro_tasks: [] };
      }
    };

    const safeDateIso = (val) => {
      if (!val || val === "-" || val === "N/D") return "";
      if (val instanceof Date) return isNaN(val.getTime()) ? "" : val.toISOString();
      let str = String(val).trim();
      if (!str || str === "-") return "";
      if (str.includes('/')) {
        let p = str.split('/');
        if (p.length === 3) {
          let yr = parseInt(p[2].split(' ')[0], 10);
          if (yr < 100) yr += 2000;
          let d = new Date(yr, parseInt(p[1], 10) - 1, parseInt(p[0], 10));
          if (!isNaN(d.getTime())) return d.toISOString();
        }
      }
      let d = new Date(str);
      return isNaN(d.getTime()) ? "" : d.toISOString();
    };

    const normObraKey = (id) => String(id || "").trim().toUpperCase().replace(/^OBRA-/, "");

    // 1. SMART TRANSLATOR: Map Worker Names to IDs (For legacy data compatibility)
    let nameToIdMap = {};
    let firstNameToIdMap = {};
    if (colabSheet) {
      const cData = colabSheet.getDataRange().getValues();
      for (let i = 1; i < cData.length; i++) {
        let cId = String(cData[i][0]).trim();     
        let cName = String(cData[i][1]).trim();   
        if (cId !== "" && cName !== "") {
          nameToIdMap[cName] = cId;
          nameToIdMap[cName.toLowerCase()] = cId;
          let first = cName.split(' ')[0].trim().toLowerCase();
          if (first && !firstNameToIdMap[first]) firstNameToIdMap[first] = cId;
        }
      }
    }

    const resolveWorkerId = (raw) => {
      let s = String(raw || "").trim();
      if (!s) return "";
      return nameToIdMap[s] || nameToIdMap[s.toLowerCase()] || firstNameToIdMap[s.toLowerCase()] || s;
    };

    // 2. DICTIONARY: Map ID_Obra to Nome do Projeto & Details
    let obrasDict = {};
    if (obrasSheet) {
      const oData = obrasSheet.getDataRange().getValues();
      for (let i = 1; i < oData.length; i++) {
        let oId = String(oData[i][0]).trim();     
        let oId2 = String(oData[i][5] || "").trim();
        let canonicalId = oId2 || oId;
        let oName = String(oData[i][3]).trim();
        let morada = String(oData[i][6] || "").trim();
        let localidade = String(oData[i][8] || oData[i][7] || "").trim();
        let estado = String(oData[i][20] || oData[i][19] || "").trim();
        let pIni = safeDateIso(oData[i][15] || oData[i][14]);
        let pFim = safeDateIso(oData[i][17] || oData[i][16] || oData[i][18]);

        let info = {
          id: canonicalId,
          nome: oName,
          morada: morada,
          localidade: localidade,
          estado: estado,
          prevInicio: pIni,
          prevFim: pFim
        };

        if (oId !== "") {
          obrasDict[oId] = info;
          obrasDict[normObraKey(oId)] = info;
        }
        if (oId2 !== "") {
          obrasDict[oId2] = info;
          obrasDict[normObraKey(oId2)] = info;
        }

        // Also capture direct team assignments in DB-Obras (Cols M/N/O -> indices 12, 13, 14) for active obras
        let estLower = estado.toLowerCase();
        if (canonicalId && oName && !estLower.includes("conclu") && !estLower.includes("terminad") && !estLower.includes("cancelad")) {
          [
            { raw: oData[i][12], papel: "Encarregado / Equipa" },
            { raw: oData[i][13], papel: "Equipa em Obra" }
          ].forEach(slot => {
            if (!slot.raw) return;
            String(slot.raw).split(/[\/,]/).forEach(part => {
              let wName = part.trim();
              if (!wName || wName === "-" || !isNaN(Date.parse(wName))) return;
              let tId = resolveWorkerId(wName);
              if (tId) {
                ensureWorker(tId);
                workerData[tId].macro_jobs.push({
                  obraId: canonicalId,
                  projeto: oName,
                  morada: morada,
                  localidade: localidade,
                  papel: slot.papel,
                  job_start: pIni,
                  job_end: pFim,
                  estado: estado
                });
              }
            });
          });
        }
      }
    }

    const lookupObra = (obraId) => obrasDict[obraId] || obrasDict[normObraKey(obraId)] || null;

    // 3. READ MACRO SCHEDULE (DB-Alocacoes)
    if (alocacoesSheet && alocacoesSheet.getLastRow() > 1) {
      const aData = alocacoesSheet.getDataRange().getValues();
      for (let i = 1; i < aData.length; i++) {
        let obraId = String(aData[i][0]).trim(); // Col A: Obra ID
        let projName = String(aData[i][1]).trim(); // Col B: Project Name
        let colabIdRaw = String(aData[i][2]).trim(); // Col C: Worker ID or Name
        let papel = String(aData[i][3]).trim() || "Operacional";
        
        let startStr = safeDateIso(aData[i][4]);
        let endStr = safeDateIso(aData[i][5]);

        let targetColabId = resolveWorkerId(colabIdRaw);
        let oInfo = lookupObra(obraId);

        if (targetColabId !== "" && obraId !== "") {
          ensureWorker(targetColabId);
          workerData[targetColabId].macro_jobs.push({
            obraId: oInfo ? oInfo.id : obraId,
            projeto: oInfo ? oInfo.nome : (projName || obraId),
            morada: oInfo ? oInfo.morada : "",
            localidade: oInfo ? oInfo.localidade : "",
            papel: papel,
            job_start: startStr || (oInfo ? oInfo.prevInicio : ""),
            job_end: endStr || (oInfo ? oInfo.prevFim : ""),
            estado: oInfo ? oInfo.estado : ""
          });
        }
      }
    }

    // 4. READ MICRO SCHEDULE (DB-Zonas_Obra)
    if (zonasSheet && zonasSheet.getLastRow() > 1) {
      const zData = zonasSheet.getDataRange().getValues();
      for (let i = 1; i < zData.length; i++) {
        let obraId = String(zData[i][0]).trim();
        let atividade = String(zData[i][2]).trim();
        let area = String(zData[i][3]).trim();
        let qty = parseFloat(zData[i][4]) || 0;
        let un = String(zData[i][5] || "").trim();
        let workerIdentifier = String(zData[i][6]).trim(); 
        
        let startStr = safeDateIso(zData[i][7]);
        let endStr = safeDateIso(zData[i][8]);
        let temFotoAntes = (zData[i][9] && String(zData[i][9]).length > 10) ? true : false;

        let targetId = resolveWorkerId(workerIdentifier);
        let oInfo = lookupObra(obraId);
        let canonicalObraId = oInfo ? oInfo.id : obraId;
        let nomeObra = oInfo ? oInfo.nome : obraId;

        if (targetId !== "" && obraId !== "" && atividade !== "") {
          ensureWorker(targetId);
          workerData[targetId].micro_tasks.push({
            obraId: canonicalObraId,
            nomeObra: nomeObra,
            morada: oInfo ? oInfo.morada : "",
            localidade: oInfo ? oInfo.localidade : "",
            atividade: atividade,
            area: area || "Geral",
            qty: qty,
            un: un,
            task_start: startStr,
            task_end: endStr,
            fotoAntes: temFotoAntes
          });

          // Ensure a corresponding macro_job exists so the Obra shows up in the worker's job list
          workerData[targetId].macro_jobs.push({
            obraId: canonicalObraId,
            projeto: nomeObra,
            morada: oInfo ? oInfo.morada : "",
            localidade: oInfo ? oInfo.localidade : "",
            papel: `${atividade} (${area || 'Geral'})`,
            job_start: startStr || (oInfo ? oInfo.prevInicio : ""),
            job_end: endStr || (oInfo ? oInfo.prevFim : ""),
            estado: oInfo ? oInfo.estado : ""
          });
        }
      }
    }

    return { success: true, data: workerData };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function salvarDiarioESaidaKiosk(payload) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");

    // 1. Process and Save the Photo to Google Drive (if provided)
    let fotoUrl = "";
    if (payload.fotoBase64 && payload.fotoBase64.includes("base64,")) {
      let base64Data = payload.fotoBase64.split("base64,")[1];
      let blob = Utilities.newBlob(Utilities.base64Decode(base64Data), 'image/jpeg', payload.colab + "_Diario_" + new Date().getTime() + ".jpg");

      let folders = DriveApp.getFoldersByName("Fotos_Diario_Obra");
      let folder = folders.hasNext() ? folders.next() : DriveApp.createFolder("Fotos_Diario_Obra");

      let file = folder.createFile(blob);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      fotoUrl = file.getUrl();
    }

    // 2. Fetch Email and Cargo from DB-Colaboradores
    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    let emailColab = "N/A";
    let cargoColab = "N/A";
    if (colabSheet) {
      const colabData = colabSheet.getDataRange().getValues();
      for (let i = 1; i < colabData.length; i++) {
        if (String(colabData[i][1]).trim() === payload.colab) {
          cargoColab = String(colabData[i][2]).trim();
          emailColab = String(colabData[i][4]).trim();
          break;
        }
      }
    }

    let now = new Date();
    let timestampStr = Utilities.formatDate(now, "GMT+1", "MM/dd/yyyy HH:mm:ss");
    let dateStr = Utilities.formatDate(now, "GMT+1", "dd/MM/yyyy");
    let horaStr = Utilities.formatDate(now, "GMT+1", "HH:mm");

    // 3. Save Production to DB-Registo_Obra
    const regObraSheet = ss.getSheetByName("DB-Registo_Obra");
    regObraSheet.appendRow([
      timestampStr,       // 1. Timestamp
      "",                 // 2. ID Obra (Left blank for auto-generation later if needed)
      payload.obra,       // 3. Obra
      dateStr,            // 4. Data
      payload.colab,      // 5. Nome
      cargoColab,         // 6. Cargo
      "",                 // 7. Area
      payload.atividade,  // 8. Atividade
      "",                 // 9. Hora IN
      horaStr,            // 10. Hora OUT
      "",                 // 11. TRO
      payload.quantidade && payload.quantidade.includes("Curso") ? "Em Curso" : "Concluída", // 12. Estado
      "",                 // 13. % Concluída (Replaced by Quantidade)
      "",                 // 14. Foto Antes
      fotoUrl,            // 15. Foto Depois
      payload.notas || "",// 16. Notas (Justificação do atraso)
      payload.quantidade, // 17. Quantidade Produzida (e.g. Concluída ou Em Curso (X%))
      payload.materiais,  // 18. Materiais Consumidos
      payload.encarregado // 19. Encarregado Validador
    ]);

    // 4. Save Clock-Out to DB-Registos (Assiduidade)
    const pontoSheet = ss.getSheetByName("DB-Registos");
    pontoSheet.appendRow([
      timestampStr,          // Data/Hora
      payload.colab,         // Colaborador
      emailColab,            // Email
      payload.obra,          // Obra
      "Saída",               // Evento
      "Terminal Kiosk",      // Coordenadas
      "N/A",                 // Link Mapa
      "N/A",                 // Distância
      "✅ Validado Kiosk",    // Status
      "",                    // Alocação Diária
      fotoUrl,               // Foto Validação (Shows the progress photo as proof of exit)
      payload.encarregado    // Registado Por
    ]);

    return { success: true };
  } catch (e) {
    throw new Error(e.message);
  }
}

function getVistoriasPorProcesso(pcRef) {
  try {
    // Make sure this ID matches your actual database spreadsheet!
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Checklists_Obra");
    
    // If the tab doesn't exist yet, return an empty array safely
    if (!sheet) return { success: true, data: [] }; 

    const data = sheet.getDataRange().getValues();
    data.shift(); // Remove headers

    const historico = [];

    // Search the database for visits matching this Project Name
    data.forEach((row, index) => {
      if (String(row[0]).trim() === String(pcRef).trim()) {
        let respostas = {};
        try { respostas = JSON.parse(row[1] || "{}"); } catch(e) {}
        
        // 🚀 THE FIX: Convert the Google Sheet Date object into a simple text string!
        let safeDate = row[3] ? new Date(row[3]).toISOString() : new Date().toISOString();
        
        historico.push({
          id: "VISTORIA_" + (index + 2), 
          fase: respostas["_Fase"] || "Vistoria Antiga", 
          workType: respostas["_WorkType"] || "Geral",
          modificadoPor: row[2] || "Desconhecido",
          dataHora: safeDate, // Safe string!
          respostas: respostas
        });
      }
    });

    // Reverse so the newest visit is at the top of the list
    historico.reverse();

    return { success: true, data: historico };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// ==========================================
// APAGAR VISTORIA (BACKEND)
// ==========================================
function deleteVistoriaBackend(rowId) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Checklists_Obra");
    
    if (!sheet) return { success: false, message: "A aba 'DB-Checklists_Obra' não existe." };
    
    // Safety check: Make sure the ID format is correct
    if (!rowId || !rowId.startsWith("VISTORIA_")) {
      return { success: false, message: "ID de vistoria inválido." };
    }

    // Extract the row number from the ID (e.g., "VISTORIA_15" -> 15)
    const rowIndex = parseInt(rowId.replace("VISTORIA_", ""), 10);
    
    // Safety check: Prevent deleting headers or out-of-bounds rows
    if (isNaN(rowIndex) || rowIndex < 2 || rowIndex > sheet.getLastRow()) {
       return { success: false, message: "A linha solicitada não é válida ou já foi apagada." };
    }
    
    // Optional but highly recommended: 
    // If there are Drive URLs stored in this row, we could theoretically delete the files here too,
    // but for safety and audit trails, it's standard practice to just delete the row and leave the files orphaned.
    
    // Delete the row permanently
    sheet.deleteRow(rowIndex);
    
    return { success: true };
    
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function getOrCreateVistoriaAnexosFolder_() {
  const folderName = "CONCRETEcare_Vistorias_Anexos";
  const folders = DriveApp.getFoldersByName(folderName);
  return folders.hasNext() ? folders.next() : DriveApp.createFolder(folderName);
}

function shareVistoriaDriveFile_(file, fileId) {
  const targetId = fileId || (file && typeof file.getId === "function" ? file.getId() : "");
  try {
    const f = file || DriveApp.getFileById(targetId);
    f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return;
  } catch (e) {
    try {
      if (typeof Drive !== "undefined" && Drive.Permissions && targetId) {
        Drive.Permissions.insert(
          { role: "reader", type: "anyone", withLink: true },
          targetId,
          { supportsAllDrives: true, supportsTeamDrives: true }
        );
      }
    } catch (advErr) {}
  }
}

function findExistingVistoriaFileInDriveBackend(pcRef, fileName, fileSize, isVideo) {
  try {
    const rawName = String(fileName || "").trim();
    if (!rawName) return { success: true, foundInDrive: false };

    const baseName = rawName.replace(/\.[^.]+$/, "").trim();
    const targetSize = Number(fileSize) || 0;
    let bestId = "";
    let bestUrl = "";
    let bestScore = 0;

    // 1. Search across My Drive + Shared Drives via Drive API v2
    if (typeof Drive !== "undefined" && Drive.Files && typeof Drive.Files.list === "function") {
      const escRaw = rawName.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
      const escBase = baseName.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
      const q = "(title = '" + escRaw + "' or title contains '" + escBase + "') and trashed = false";
      let listRes = null;
      try {
        listRes = Drive.Files.list({
          q: q,
          maxResults: 25,
          supportsAllDrives: true,
          includeItemsFromAllDrives: true,
          corpora: "allDrives"
        });
      } catch (eAll) {
        try {
          listRes = Drive.Files.list({
            q: q,
            maxResults: 25,
            supportsAllDrives: true,
            includeItemsFromAllDrives: true
          });
        } catch (eDef) {}
      }

      const items = (listRes && listRes.items) ? listRes.items : [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (!it || !it.id) continue;
        const itTitle = String(it.title || "").trim();
        const itBase = itTitle.replace(/\.[^.]+$/, "").trim();
        const itMime = String(it.mimeType || "").toLowerCase();
        if (itMime === "application/vnd.google-apps.folder") continue;

        let score = 0;
        if (itTitle.toLowerCase() === rawName.toLowerCase()) score += 100;
        else if (baseName && itBase.toLowerCase() === baseName.toLowerCase()) score += 60;
        else continue;

        const itSize = Number(it.fileSize) || 0;
        if (targetSize > 0 && itSize > 0) {
          if (itSize === targetSize) score += 200;
          else if (Math.abs(itSize - targetSize) < 4096) score += 100;
        }
        if (isVideo && (itMime.startsWith("video/") || /\.(mp4|mov|m4v|webm)$/i.test(itTitle))) {
          score += 30;
        }

        if (score > bestScore) {
          bestScore = score;
          bestId = it.id;
          bestUrl = it.alternateLink || ("https://drive.google.com/file/d/" + it.id + "/view?usp=drivesdk");
        }
      }
    }

    // 2. Fallback to DriveApp.getFilesByName if not found above
    if (!bestId) {
      try {
        const filesIter = DriveApp.getFilesByName(rawName);
        while (filesIter.hasNext()) {
          const f = filesIter.next();
          const fId = f.getId();
          const fSize = f.getSize();
          bestId = fId;
          bestUrl = f.getUrl();
          if (targetSize > 0 && fSize === targetSize) break;
        }
      } catch (eDrv) {}
    }

    if (bestId) {
      shareVistoriaDriveFile_(null, bestId);
      const cleanUrl = bestUrl || ("https://drive.google.com/file/d/" + bestId + "/view?usp=drivesdk");
      const finalUrl = isVideo ? (cleanUrl + "#video") : cleanUrl;
      return {
        success: true,
        foundInDrive: true,
        fileId: bestId,
        url: finalUrl,
        cleanUrl: cleanUrl,
        isVideo: !!isVideo
      };
    }

    return { success: true, foundInDrive: false };
  } catch (e) {
    return { success: false, foundInDrive: false, message: e.message };
  }
}

function uploadAnexoVistoriaBackend(pcRef, b64Data, fileName, mimeTypeHint) {
  try {
    if (!b64Data) return { success: false, message: "Ficheiro vazio." };
    const folder = getOrCreateVistoriaAnexosFolder_();
    const timestamp = new Date().getTime();
    const header = b64Data.includes(",") ? (b64Data.split(",")[0] || "") : "";
    const base64Payload = b64Data.includes(",") ? b64Data.split(",")[1] : b64Data;
    const rawName = String(fileName || "").trim();
    const isVideo =
      header.includes("data:video") ||
      (mimeTypeHint && String(mimeTypeHint).toLowerCase().startsWith("video/")) ||
      /\.(mp4|mov|m4v|webm)$/i.test(rawName);

    let mimeType = "image/jpeg";
    let ext = ".jpg";
    let prefix = "_foto_";
    if (isVideo) {
      prefix = "_video_";
      if (header.includes("video/quicktime") || /\.mov$/i.test(rawName) || mimeTypeHint === "video/quicktime") {
        mimeType = "video/quicktime";
        ext = ".mov";
      } else if (header.includes("video/webm") || /\.webm$/i.test(rawName) || mimeTypeHint === "video/webm") {
        mimeType = "video/webm";
        ext = ".webm";
      } else {
        mimeType = "video/mp4";
        ext = ".mp4";
      }
    } else if (header.includes("image/png") || /\.png$/i.test(rawName)) {
      mimeType = "image/png";
      ext = ".png";
    } else if (header.includes("image/webp") || /\.webp$/i.test(rawName)) {
      mimeType = "image/webp";
      ext = ".webp";
    }

    const safePc = String(pcRef || "Vistoria").replace(/[^a-zA-Z0-9_-]/g, "_");
    const outName = safePc + prefix + timestamp + ext;
    const blob = Utilities.newBlob(Utilities.base64Decode(base64Payload), mimeType, outName);
    const file = folder.createFile(blob);
    const fileId = file.getId();
    shareVistoriaDriveFile_(file, fileId);
    const rawUrl = file.getUrl();
    const finalUrl = isVideo ? (rawUrl + "#video") : rawUrl;
    return {
      success: true,
      fileId: fileId,
      url: finalUrl,
      cleanUrl: rawUrl,
      isVideo: isVideo
    };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function initChunkedVistoriaUploadBackend(pcRef, fileName, mimeType, totalBytes) {
  try {
    const folder = getOrCreateVistoriaAnexosFolder_();
    const folderId = folder.getId();
    const timestamp = new Date().getTime();
    const rawName = String(fileName || "").trim();
    const isVideo =
      (mimeType && String(mimeType).toLowerCase().startsWith("video/")) ||
      /\.(mp4|mov|m4v|webm)$/i.test(rawName);

    let safeMime = mimeType || (isVideo ? "video/mp4" : "image/jpeg");
    let ext = ".jpg";
    let prefix = "_foto_";
    if (isVideo) {
      prefix = "_video_";
      if (/\.mov$/i.test(rawName) || safeMime === "video/quicktime") {
        safeMime = "video/quicktime";
        ext = ".mov";
      } else if (/\.webm$/i.test(rawName) || safeMime === "video/webm") {
        safeMime = "video/webm";
        ext = ".webm";
      } else {
        safeMime = "video/mp4";
        ext = ".mp4";
      }
    }
    const safePc = String(pcRef || "Vistoria").replace(/[^a-zA-Z0-9_-]/g, "_");
    const outName = safePc + prefix + timestamp + ext;

    const initUrl = "https://www.googleapis.com/upload/drive/v2/files?uploadType=resumable&supportsAllDrives=true";
    const metadata = {
      title: outName,
      mimeType: safeMime,
      parents: [{ id: folderId }]
    };
    const headers = {
      Authorization: "Bearer " + ScriptApp.getOAuthToken(),
      "X-Upload-Content-Type": safeMime
    };
    if (totalBytes && totalBytes > 0) {
      headers["X-Upload-Content-Length"] = String(totalBytes);
    }

    const resp = UrlFetchApp.fetch(initUrl, {
      method: "post",
      contentType: "application/json; charset=UTF-8",
      headers: headers,
      payload: JSON.stringify(metadata),
      muteHttpExceptions: true
    });

    const code = resp.getResponseCode();
    if (code < 200 || code >= 300) {
      return { success: false, message: "Falha ao iniciar sessão Drive (" + code + "): " + resp.getContentText() };
    }
    const respHeaders = resp.getAllHeaders();
    const uploadUrl = respHeaders["Location"] || respHeaders["location"];
    if (!uploadUrl) {
      return { success: false, message: "URL de sessão Drive não devolvido." };
    }
    return {
      success: true,
      uploadUrl: uploadUrl,
      isVideo: isVideo
    };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function uploadChunkVistoriaBackend(uploadUrl, base64Chunk, startByte, endByte, totalBytes, isVideo) {
  try {
    const cleanB64 = base64Chunk.includes(",") ? base64Chunk.split(",")[1] : base64Chunk;
    const bytes = Utilities.base64Decode(cleanB64);
    const resp = UrlFetchApp.fetch(uploadUrl, {
      method: "put",
      headers: {
        "Content-Range": "bytes " + startByte + "-" + endByte + "/" + totalBytes
      },
      payload: bytes,
      muteHttpExceptions: true
    });

    const code = resp.getResponseCode();
    if (code === 308) {
      return { success: true, done: false };
    }
    if (code === 200 || code === 201) {
      const data = JSON.parse(resp.getContentText() || "{}");
      const fileId = data.id;
      shareVistoriaDriveFile_(null, fileId);
      const rawUrl = data.alternateLink || ("https://drive.google.com/file/d/" + fileId + "/view?usp=drivesdk");
      const finalUrl = isVideo ? (rawUrl + "#video") : rawUrl;
      return {
        success: true,
        done: true,
        fileId: fileId,
        url: finalUrl,
        cleanUrl: rawUrl,
        isVideo: !!isVideo
      };
    }
    return { success: false, message: "Erro ao enviar bloco (" + code + "): " + resp.getContentText() };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function salvarNovaVistoriaBackend(pcRef, respostasJSON, croquiBase64, fotosBase64, vistoriaId) { // Added vistoriaId parameter
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Checklists_Obra");
    
    if (!sheet) return { success: false, message: "A aba 'DB-Checklists_Obra' não existe na base de dados." };

    let folder = null;
    const ensureFolder = () => {
      if (!folder) folder = getOrCreateVistoriaAnexosFolder_();
      return folder;
    };
    let timestamp = new Date().getTime();

    // 1. Process Croquis
    if (croquiBase64 && croquiBase64.includes('data:image')) {
       const blob = Utilities.newBlob(Utilities.base64Decode(croquiBase64.split(',')[1]), 'image/jpeg', pcRef + '_croqui_' + timestamp + '.jpg');
       const file = ensureFolder().createFile(blob);
       shareVistoriaDriveFile_(file, file.getId());
       respostasJSON["_CroquiURL"] = file.getUrl();
    }

    // 2. Process NEW Photos & Videos (.mp4, .mov, etc.)
    if (fotosBase64 && fotosBase64.length > 0) {
       let newUrls = [];
       fotosBase64.forEach((b64, idx) => {
           if (!b64) return;
           if (b64.startsWith('http://') || b64.startsWith('https://')) {
               newUrls.push(b64);
               return;
           }
           if (b64.includes(',')) {
               const header = b64.split(',')[0] || '';
               const base64Data = b64.split(',')[1];
               const isVideo = header.includes('data:video');
               let mimeType = 'image/jpeg';
               let ext = '.jpg';
               let prefix = '_foto_';
               if (isVideo) {
                   prefix = '_video_';
                   if (header.includes('video/quicktime')) {
                       mimeType = 'video/quicktime';
                       ext = '.mov';
                   } else if (header.includes('video/webm')) {
                       mimeType = 'video/webm';
                       ext = '.webm';
                   } else {
                       mimeType = 'video/mp4';
                       ext = '.mp4';
                   }
               }
               const blob = Utilities.newBlob(Utilities.base64Decode(base64Data), mimeType, pcRef + prefix + timestamp + '_' + idx + ext);
               const file = ensureFolder().createFile(blob);
               shareVistoriaDriveFile_(file, file.getId());
               const rawUrl = file.getUrl();
               newUrls.push(isVideo ? (rawUrl + '#video') : rawUrl);
           }
       });
       
       // Append to existing URLs if they exist (so we don't erase history)
       if (newUrls.length > 0) {
           if (respostasJSON["_FotosURLs"]) {
               respostasJSON["_FotosURLs"] = respostasJSON["_FotosURLs"] + " | " + newUrls.join(" | ");
           } else {
               respostasJSON["_FotosURLs"] = newUrls.join(" | "); 
           }
       }
    }

    const userEmail = Session.getActiveUser().getEmail() || "Utilizador Desconhecido";
    const dataHora = new Date();
    const respostasString = JSON.stringify(respostasJSON);

    // 🚀 THE FIX: Update existing row if we are in Edit Mode!
    if (vistoriaId && vistoriaId.startsWith("VISTORIA_")) {
        const rowIndex = parseInt(vistoriaId.replace("VISTORIA_", ""), 10);
        
        if (!isNaN(rowIndex) && rowIndex >= 2 && rowIndex <= sheet.getLastRow()) {
            // Overwrite the specific row data (Columns A to D)
            sheet.getRange(rowIndex, 1, 1, 4).setValues([[pcRef, respostasString, userEmail, dataHora]]);
            return { success: true };
        }
    }

    // Otherwise, it is a brand new Vistoria -> Append it to the bottom
    sheet.appendRow([pcRef, respostasString, userEmail, dataHora]);
    return { success: true };

  } catch(e) {
    return { success: false, message: e.message };
  }
}

// ==========================================
// BUSCAR CHECKLIST BASE DINÂMICA
// ==========================================
function getDynamicChecklistBase() {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Checklist"); 
    
    if (!sheet) return { success: false, message: "Aba 'DB-Checklist' não encontrada na base de dados." };

    const data = sheet.getDataRange().getValues();
    data.shift(); // Remove the header row

    const questions = [];
    
    data.forEach(row => {
      if (row[0] && String(row[0]).trim() !== "") { // Ignore empty rows
        questions.push({
          pergunta: String(row[0]).trim(),
          tipo: row[1] ? String(row[1]).trim() : "Texto Livre",
          fase: row[2] ? String(row[2]).trim() : "Todos",
          workType: row[3] ? String(row[3]).trim() : "Todos" // Looks for Column D (Work_Type)
        });
      }
    });

    return { success: true, data: questions };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function getTeamDashboardData(obraId) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const normKey = (v) => String(v || "").trim().toUpperCase().replace(/^OBRA-/, "");
    const rawInput = String(obraId || "").trim();
    const prefixPart = rawInput.includes(' - ') ? rawInput.split(' - ')[0].trim() : rawInput;
    let targetNorm = normKey(prefixPart);
    const targetNameLower = rawInput.toLowerCase();

    // Map Colaborador IDs -> Names
    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    let idToName = {};
    if (colabSheet && colabSheet.getLastRow() > 1) {
      const cData = colabSheet.getDataRange().getValues();
      for (let i = 1; i < cData.length; i++) {
        let cId = String(cData[i][0] || "").trim();
        let cName = String(cData[i][1] || "").trim();
        if (cId && cName) idToName[cId] = cName;
      }
    }
    
    // 1. Get Obra Details
    const obrasSheet = ss.getSheetByName("DB-Obras");
    const obrasData = obrasSheet.getDataRange().getValues();
    let obraInfo = null;
    for(let i=1; i<obrasData.length; i++) {
        let idColF = String(obrasData[i][5] || "").trim();
        let idColA = String(obrasData[i][0] || "").trim();
        let nomeColD = String(obrasData[i][3] || "").trim();
        let isIdMatch = (idColF === obraId || idColA === obraId || (targetNorm && (normKey(idColF) === targetNorm || normKey(idColA) === targetNorm)));
        let isNameMatch = (targetNameLower && nomeColD && (nomeColD.toLowerCase() === targetNameLower || rawInput.toLowerCase().endsWith(' - ' + nomeColD.toLowerCase())));
        if (isIdMatch || isNameMatch) {
            let rawProg = obrasData[i][19];
            let progVal = 0;
            if (typeof rawProg === 'number') {
                progVal = rawProg <= 1 && rawProg > 0 ? Math.round(rawProg * 100) : Math.round(rawProg);
            } else {
                progVal = parseFloat(String(rawProg || "0").replace('%','').replace(',','.')) || 0;
            }
            let rawFim = obrasData[i][17] || obrasData[i][18];
            let prevFimStr = "N/D";
            if (rawFim instanceof Date && !isNaN(rawFim.getTime())) {
                prevFimStr = Utilities.formatDate(rawFim, "Europe/Lisbon", "dd/MM/yyyy");
            } else if (rawFim && String(rawFim).trim() !== "" && String(rawFim).trim() !== "-") {
                let dFim = new Date(rawFim);
                prevFimStr = !isNaN(dFim.getTime()) ? Utilities.formatDate(dFim, "Europe/Lisbon", "dd/MM/yyyy") : String(rawFim).trim();
            }
            obraInfo = {
                id: idColF || idColA,
                nome: String(obrasData[i][3] || "").trim(),
                morada: String(obrasData[i][6] || "").trim(),
                localidade: String(obrasData[i][8] || obrasData[i][7] || "").trim(),
                progresso: progVal,
                estado: String(obrasData[i][20] || "Em Execução").trim(),
                prevFim: prevFimStr
            };
            break;
        }
    }
    if(!obraInfo) throw new Error("Obra não encontrada (" + obraId + ").");
    targetNorm = normKey(obraInfo.id) || targetNorm;

    // 2. Get Clocked-in Team (Today)
    const regSheet = ss.getSheetByName("DB-Registos");
    const todayStr = Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy");
    let teamMap = {}; 
    if (regSheet && regSheet.getLastRow() > 1) {
        const regData = regSheet.getDataRange().getValues();
        for(let i=1; i<regData.length; i++) {
            let rDate = regData[i][0];
            let rDateStr = rDate instanceof Date ? Utilities.formatDate(rDate, "Europe/Lisbon", "dd/MM/yyyy") : String(rDate).substring(0,10);
            if(rDateStr === todayStr || rDateStr.includes(todayStr)) {
                let rObra = String(regData[i][3] || "").trim();
                let rObraIdPart = rObra.split(' - ')[0].trim();
                if(rObra.includes(obraId) || rObra.includes(obraInfo.id) || (targetNorm && normKey(rObraIdPart) === targetNorm)) {
                    let rNome = String(regData[i][1] || "").trim();
                    let rEvento = String(regData[i][4] || "").trim();
                    if (rNome) teamMap[rNome] = rEvento; // Keeps the latest event (Entrada or Saída)
                }
            }
        }
    }
    // Filter only those whose last event was "Entrada"
    let activeTeam = Object.keys(teamMap).filter(nome => teamMap[nome] === "Entrada");

    // 2.5 Get Allocated Team for this Obra (from DB-Alocacoes)
    let allocatedTeam = [];
    const alocSheet = ss.getSheetByName("DB-Alocacoes");
    if (alocSheet && alocSheet.getLastRow() > 1) {
        const aData = alocSheet.getDataRange().getValues();
        for (let i = 1; i < aData.length; i++) {
            let aObra = String(aData[i][0] || "").trim();
            if (aObra === obraId || aObra === obraInfo.id || (targetNorm && normKey(aObra) === targetNorm)) {
                let wRaw = String(aData[i][2] || "").trim();
                let wName = idToName[wRaw] || wRaw;
                if (wName && !allocatedTeam.includes(wName)) allocatedTeam.push(wName);
            }
        }
    }

    // 3. Get Tasks for this Obra
    const zonasSheet = ss.getSheetByName("DB-Zonas_Obra");
    let tasks = [];
    if (zonasSheet && zonasSheet.getLastRow() > 1) {
        const zonasData = zonasSheet.getDataRange().getValues();
        for(let i=1; i<zonasData.length; i++) {
            let zObra = String(zonasData[i][0] || "").trim();
            if(zObra === obraId || zObra === obraInfo.id || (targetNorm && normKey(zObra) === targetNorm)) {
                let rawOficial = String(zonasData[i][6] || "").trim();
                let oficialName = idToName[rawOficial] || rawOficial;
                let sDate = zonasData[i][7];
                let eDate = zonasData[i][8];
                let fotoColL = zonasData[i].length > 11 ? String(zonasData[i][11] || "").trim() : "";
                let croquisColJ = String(zonasData[i][9] || "").trim();
                let fotoInicialUrl = (fotoColL.length > 10 ? fotoColL : "") || (croquisColJ.includes("http") ? croquisColJ : "");
                tasks.push({
                    atividade: String(zonasData[i][2] || "").trim(),
                    area: String(zonasData[i][3] || "Geral").trim(),
                    qty: parseFloat(zonasData[i][4]) || 0,
                    un: String(zonasData[i][5] || "").trim(),
                    oficial: oficialName,
                    start: (sDate instanceof Date && !isNaN(sDate.getTime())) ? Utilities.formatDate(sDate, "Europe/Lisbon", "dd/MM/yyyy") : String(sDate || ""),
                    end: (eDate instanceof Date && !isNaN(eDate.getTime())) ? Utilities.formatDate(eDate, "Europe/Lisbon", "dd/MM/yyyy") : String(eDate || ""),
                    temFotoInicial: Boolean(fotoInicialUrl) || (croquisColJ.length > 10),
                    fotoInicialUrl: fotoInicialUrl,
                    id: String(zonasData[i][10] || "").trim()
                });
            }
        }
    }

    return { success: true, obra: obraInfo, team: activeTeam, allocatedTeam: allocatedTeam, tasks: tasks };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// =========================================================
// 🚀 META WHATSAPP API INTEGRATION (TEMPLATE MODE)
// =========================================================
function sendWhatsAppMessage(phoneNumber, workerName, projectName, tasksString) {
  // ⚠️ CONFIGURAÇÃO META API ⚠️
  const META_TOKEN = "EAAUBuUZBBE74BSqK9yh17NGQKMbSoBJaWyGxhMVHROQR4BQ4SedITZB5R0buRyJZCnn36CcqbSJjvjxmw3p7HudsYqYtBs5tWQavCrrjzrMnGZCYoYGd4tDRJZB2bZAV30ZAKd5hut6d5E67ThemlZBETBSA57w3LQGu63lkDFZAJhWD9E7ZAbkY4bj5JdZATokHEZAGnrg4Tyuh9mgsWtXRbgYNjU7mZBQnr82R4oGipMJqpozBKgEJURn8rGZAFzgSSJ05b1EZCnFhRFo1ejToGTVpPHaJAZDZD"; 
  const PHONE_NUMBER_ID = "991537684045567"; 
  
  if (META_TOKEN === "COLE_AQUI_O_SEU_ACCESS_TOKEN_PERMANENTE") {
      console.log("WhatsApp API não configurada. Mensagem ignorada.");
      return;
  }

  // Limpar o número de telefone (remover espaços, +, etc)
  let cleanPhone = String(phoneNumber).replace(/\D/g, '');
  
  // Assumir indicativo de Portugal (+351) se o número tiver 9 dígitos
  if (cleanPhone.length === 9) {
      cleanPhone = "351" + cleanPhone;
  }

  const url = `https://graph.facebook.com/v17.0/${PHONE_NUMBER_ID}/messages`;
  
  // 🚀 THE FIX: Using the official Template structure required by Meta
  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: cleanPhone,
    type: "template",
    template: {
      name: "ordem_servico_equipa", // Must match the name you created in Meta exactly
      language: {
        code: "pt_PT" // Use "pt_PT" for Portuguese (Portugal) or "pt" for general Portuguese
      },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: workerName },       // Maps to {{1}}
            { type: "text", text: projectName },      // Maps to {{2}}
            { type: "text", text: tasksString }       // Maps to {{3}}
          ]
        }
      ]
    }
  };

  const options = {
    method: "post",
    contentType: "application/json",
    headers: {
      "Authorization": `Bearer ${META_TOKEN}`
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  try {
    const response = UrlFetchApp.fetch(url, options);
    console.log("WhatsApp Response: " + response.getContentText());
  } catch (e) {
    console.error("Erro ao enviar WhatsApp: " + e.message);
  }
}

function getWorkerDashboardJobs(workerNameOrId) {
    // Gets Macro Jobs (split into Today & Upcoming), Micro Tasks, and Team Presence for the Worker Dashboard
    try {
        const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
        const workerDataResult = getWorkerAllocations();
        if (!workerDataResult.success) {
            return { 
                success: false, 
                message: workerDataResult.message,
                microTasks: [], 
                todayJobs: [], 
                upcomingJobs: [],
                teamSummary: [],
                isLeader: false 
            };
        }
        
        const workerData = workerDataResult.data;
        let rawMicroTasks = [];
        let rawMacroJobs = [];
        let isLeader = false;
        
        // Find by exact name OR ID
        let targetId = workerNameOrId;
        const colabSheet = ss.getSheetByName("DB-Colaboradores");
        let allWorkers = [];
        let idToName = {};
        let idToCargo = {};
        
        if (colabSheet && colabSheet.getLastRow() > 1) {
            const cData = colabSheet.getDataRange().getValues();
            for (let i = 1; i < cData.length; i++) {
                let cId = String(cData[i][0]).trim();
                let cName = String(cData[i][1]).trim();
                let cCargo = String(cData[i][2] || "").trim();
                if (cId && cName) {
                    allWorkers.push({ id: cId, name: cName, cargo: cCargo });
                    idToName[cId] = cName;
                    idToCargo[cName] = cCargo;
                }
                if (cName === workerNameOrId || cName.split(' ')[0] === workerNameOrId) {
                    targetId = cId;
                }
            }
        }
        
        // Aggregate tasks from ANY key that could possibly refer to this worker
        let matchedKeys = [targetId, workerNameOrId];
        allWorkers.forEach(w => {
            if (w.id === targetId || w.name.split(' ')[0] === workerNameOrId) {
                matchedKeys.push(w.name);
                matchedKeys.push(w.name.split(' ')[0]);
            }
        });
        matchedKeys = [...new Set(matchedKeys.filter(Boolean))];
        
        matchedKeys.forEach(key => {
            let foundData = workerData[key];
            if (foundData) {
                if (foundData.micro_tasks) rawMicroTasks = rawMicroTasks.concat(foundData.micro_tasks);
                if (foundData.macro_jobs) rawMacroJobs = rawMacroJobs.concat(foundData.macro_jobs);
            }
        });

        // Parse date helper (normalized to local midnight)
        const parseDay = (val) => {
            if (!val) return null;
            let d = (val instanceof Date) ? new Date(val.getTime()) : new Date(val);
            if (isNaN(d.getTime())) return null;
            d.setHours(0, 0, 0, 0);
            return d;
        };

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        // Check if worker is currently clocked into an Obra today
        let clockedObraId = "";
        let clockedObraFull = "";
        try {
            if (typeof getUserStatus === 'function') {
                let st = getUserStatus(workerNameOrId);
                if (st && st.status === "Entrada" && st.obra && st.obra !== "Estaleiro / Sede") {
                    clockedObraFull = st.obra;
                    clockedObraId = st.obra.split(' - ')[0].trim();
                }
            }
        } catch (stErr) {}

        let todayJobsMap = {};
        let upcomingJobsMap = {};

        rawMacroJobs.forEach(job => {
            if (!job.obraId) return;
            let sDate = parseDay(job.job_start);
            let eDate = parseDay(job.job_end);
            let isClockedHere = clockedObraId && (job.obraId === clockedObraId || job.obraId.includes(clockedObraId));

            if (sDate && sDate > today && !isClockedHere) {
                // Future job -> Upcoming (Agenda)
                let upKey = `${job.obraId}_${sDate.toISOString().split('T')[0]}`;
                if (!upcomingJobsMap[upKey]) {
                    upcomingJobsMap[upKey] = {
                        obraId: job.obraId,
                        projeto: job.projeto,
                        morada: job.morada || "",
                        localidade: job.localidade || "",
                        papel: job.papel || "Operacional",
                        start: sDate.toISOString(),
                        end: eDate ? eDate.toISOString() : ""
                    };
                }
            } else if (isClockedHere || (!sDate && !eDate) || (sDate && sDate <= today && (!eDate || eDate >= today))) {
                // Active Today job
                if (!todayJobsMap[job.obraId]) {
                    todayJobsMap[job.obraId] = {
                        obraId: job.obraId,
                        projeto: job.projeto,
                        morada: job.morada || "",
                        localidade: job.localidade || "",
                        papel: job.papel || "Operacional",
                        start: sDate ? sDate.toISOString() : "",
                        end: eDate ? eDate.toISOString() : ""
                    };
                }
            }
        });

        // If worker is clocked into an Obra not in their allocations, still include it in todayJobs
        if (clockedObraId && !todayJobsMap[clockedObraId]) {
            let parts = clockedObraFull.split(' - ');
            todayJobsMap[clockedObraId] = {
                obraId: clockedObraId,
                projeto: parts.slice(1).join(' - ').trim() || clockedObraFull,
                morada: "",
                localidade: "",
                papel: "Em Obra (Ponto Ativo)",
                start: today.toISOString(),
                end: ""
            };
        }

        let todayJobs = Object.values(todayJobsMap);
        let upcomingJobs = Object.values(upcomingJobsMap).sort((a, b) => new Date(a.start) - new Date(b.start));

        // Filter and deduplicate microTasks for Today vs Upcoming
        let todayObraIds = new Set(todayJobs.map(j => j.obraId));
        let seenTasks = new Set();
        let microTasks = [];

        rawMicroTasks.forEach(t => {
            let tKey = `${t.obraId}_${t.atividade}_${t.area}`;
            if (seenTasks.has(tKey)) return;
            let sDate = parseDay(t.task_start);
            let eDate = parseDay(t.task_end);
            if (sDate && sDate > today && !todayObraIds.has(t.obraId)) {
                // Skip strictly future tasks from Today's mission list
                return;
            }
            if (eDate && eDate < today && !todayObraIds.has(t.obraId)) {
                return;
            }
            seenTasks.add(tKey);
            microTasks.push(t);
        });

        if (todayJobs.length > 0) {
            isLeader = true;
        }

        // Build Team Summary for active Obras today (for the #wd-tab-team Equipa view)
        let teamSummary = [];
        try {
            const regSheet = ss.getSheetByName("DB-Registos");
            const alocSheet = ss.getSheetByName("DB-Alocacoes");
            const todayStr = Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy");
            let regData = (regSheet && regSheet.getLastRow() > 1) ? regSheet.getDataRange().getValues() : [];
            let alocData = (alocSheet && alocSheet.getLastRow() > 1) ? alocSheet.getDataRange().getValues() : [];

            todayJobs.forEach(job => {
                let oid = job.obraId;
                let normOid = oid.toUpperCase().replace(/^OBRA-/, "");
                let statusByWorker = {};

                // 1. Check allocated workers on this Obra
                for (let i = 1; i < alocData.length; i++) {
                    let aObra = String(alocData[i][0] || "").trim();
                    if (aObra === oid || aObra.toUpperCase().replace(/^OBRA-/, "") === normOid) {
                        let wRaw = String(alocData[i][2] || "").trim();
                        let wName = idToName[wRaw] || wRaw;
                        let wRole = String(alocData[i][3] || idToCargo[wName] || "Equipa").trim();
                        if (wName && !statusByWorker[wName]) {
                            statusByWorker[wName] = { nome: wName, cargo: wRole, status: "Alocado (Sem Ponto)", hora: "-" };
                        }
                    }
                }

                // 2. Check today's attendance on this Obra
                for (let i = 1; i < regData.length; i++) {
                    let rDate = regData[i][0];
                    let rDateStr = rDate instanceof Date ? Utilities.formatDate(rDate, "Europe/Lisbon", "dd/MM/yyyy") : String(rDate).substring(0, 10);
                    if (rDateStr === todayStr || rDateStr.includes(todayStr)) {
                        let rObra = String(regData[i][3] || "").trim();
                        if (rObra.includes(oid) || (normOid && rObra.toUpperCase().includes(normOid))) {
                            let rNome = String(regData[i][1] || "").trim();
                            let rEvento = String(regData[i][4] || "").trim();
                            let rHora = rDate instanceof Date ? Utilities.formatDate(rDate, "Europe/Lisbon", "HH:mm") : "";
                            if (rNome) {
                                statusByWorker[rNome] = {
                                    nome: rNome,
                                    cargo: idToCargo[rNome] || (statusByWorker[rNome] ? statusByWorker[rNome].cargo : "Equipa"),
                                    status: rEvento,
                                    hora: rHora
                                };
                            }
                        }
                    }
                }

                teamSummary.push({
                    obraId: oid,
                    projeto: job.projeto,
                    members: Object.values(statusByWorker)
                });
            });
        } catch (teamErr) {}
        
        return {
            success: true,
            microTasks: microTasks,
            todayJobs: todayJobs,
            upcomingJobs: upcomingJobs,
            teamSummary: teamSummary,
            isLeader: isLeader
        };
    } catch(e) {
        return { success: false, message: e.message };
    }
}

/**
 * Returns the employee's programmed job for today and all active jobs assigned to them
 * for the Smart Gate proactive clock-in prompt.
 */
function getSmartGateJobData(workerNameOrId) {
    try {
        const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
        const allocRes = getWorkerAllocations();
        if (!allocRes || !allocRes.success || !allocRes.data) {
            return { success: true, programmedToday: null, assignedJobs: [] };
        }

        const workerData = allocRes.data;
        const queryStr = String(workerNameOrId || "").trim();
        if (!queryStr) return { success: true, programmedToday: null, assignedJobs: [] };

        let targetId = queryStr;
        let allWorkers = [];
        const colabSheet = ss.getSheetByName("DB-Colaboradores");
        if (colabSheet && colabSheet.getLastRow() > 1) {
            const cData = colabSheet.getDataRange().getValues();
            for (let i = 1; i < cData.length; i++) {
                let cId = String(cData[i][0] || "").trim();
                let cName = String(cData[i][1] || "").trim();
                if (cId && cName) allWorkers.push({ id: cId, name: cName });
                if (cName === queryStr || cName.toLowerCase() === queryStr.toLowerCase() || cName.split(' ')[0].toLowerCase() === queryStr.toLowerCase()) {
                    targetId = cId;
                }
            }
        }

        let matchedKeys = [targetId, queryStr];
        allWorkers.forEach(w => {
            if (w.id === targetId || w.name.toLowerCase() === queryStr.toLowerCase() || w.name.split(' ')[0].toLowerCase() === queryStr.toLowerCase()) {
                matchedKeys.push(w.name);
                matchedKeys.push(w.name.split(' ')[0]);
            }
        });
        matchedKeys = [...new Set(matchedKeys.filter(Boolean))];

        let rawMacroJobs = [];
        let rawMicroTasks = [];
        matchedKeys.forEach(key => {
            let found = workerData[key];
            if (found) {
                if (found.macro_jobs) rawMacroJobs = rawMacroJobs.concat(found.macro_jobs);
                if (found.micro_tasks) rawMicroTasks = rawMicroTasks.concat(found.micro_tasks);
            }
        });

        const parseDay = (val) => {
            if (!val) return null;
            let d = (val instanceof Date) ? new Date(val.getTime()) : new Date(val);
            if (isNaN(d.getTime())) return null;
            d.setHours(0, 0, 0, 0);
            return d;
        };

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const isClosedState = (est) => {
            let s = String(est || "").toLowerCase();
            return s.includes("conclu") || s.includes("terminad") || s.includes("cancelad");
        };

        let jobsById = {};
        const upsertJob = (obraId, projeto, morada, localidade, isTodayDated, isTodayUndated) => {
            let oid = String(obraId || "").trim();
            let proj = String(projeto || "").trim();
            if (!oid && !proj) return;
            let key = oid || proj;
            let label = (oid && proj && !proj.startsWith(oid)) ? (oid + " - " + proj) : (proj || oid);

            if (!jobsById[key]) {
                jobsById[key] = {
                    obraId: oid,
                    projeto: proj || oid,
                    label: label,
                    morada: String(morada || "").trim(),
                    localidade: String(localidade || "").trim(),
                    isTodayDated: Boolean(isTodayDated),
                    isTodayUndated: Boolean(isTodayUndated)
                };
            } else {
                if (isTodayDated) jobsById[key].isTodayDated = true;
                if (isTodayUndated) jobsById[key].isTodayUndated = true;
                if (!jobsById[key].morada && morada) jobsById[key].morada = String(morada).trim();
                if (!jobsById[key].localidade && localidade) jobsById[key].localidade = String(localidade).trim();
            }
        };

        rawMacroJobs.forEach(job => {
            if (!job || isClosedState(job.estado)) return;
            let sDate = parseDay(job.job_start);
            let eDate = parseDay(job.job_end);
            let isTodayDated = Boolean(sDate && sDate <= today && (!eDate || eDate >= today));
            let isTodayUndated = Boolean(!sDate && !eDate);
            upsertJob(job.obraId, job.projeto, job.morada, job.localidade, isTodayDated, isTodayUndated);
        });

        rawMicroTasks.forEach(t => {
            if (!t) return;
            let sDate = parseDay(t.task_start);
            let eDate = parseDay(t.task_end);
            let isTodayDated = Boolean(sDate && sDate <= today && (!eDate || eDate >= today));
            upsertJob(t.obraId, t.nomeObra || t.obraId, "", "", isTodayDated, false);
        });

        let allAssigned = Object.values(jobsById);
        // Sort: explicitly dated for today first, then undated active today, then other assigned jobs alphabetically
        allAssigned.sort((a, b) => {
            const score = j => j.isTodayDated ? 2 : (j.isTodayUndated ? 1 : 0);
            if (score(b) !== score(a)) return score(b) - score(a);
            return a.label.localeCompare(b.label);
        });

        let programmedToday = allAssigned.find(j => j.isTodayDated) || allAssigned.find(j => j.isTodayUndated) || null;

        return {
            success: true,
            programmedToday: programmedToday,
            assignedJobs: allAssigned.map(j => ({
                obraId: j.obraId,
                projeto: j.projeto,
                label: j.label,
                morada: j.morada,
                localidade: j.localidade,
                isToday: Boolean(j.isTodayDated || j.isTodayUndated)
            }))
        };
    } catch (e) {
        console.error("Erro em getSmartGateJobData: " + e.message);
        return { success: false, programmedToday: null, assignedJobs: [], message: e.message };
    }
}
