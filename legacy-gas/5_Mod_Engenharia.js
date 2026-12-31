// ==========================================
// 🚀 SMART CACHE CHUNKING ENGINE (BYPASS 100KB LIMIT)
// ==========================================
function putCachedChunks(key, jsonString, cacheTime = 21600) {
  const cache = CacheService.getScriptCache();
  const chunkSize = 90000; // 90KB chunks to stay safely under 100KB limit
  
  // 1. Calculate how many chunks we need
  const numChunks = Math.ceil(jsonString.length / chunkSize);
  
  // 2. Save the metadata (how many chunks exist)
  cache.put(key + "_meta", String(numChunks), cacheTime);
  
  // 3. Slice the string and save each chunk
  for (let i = 0; i < numChunks; i++) {
    let chunk = jsonString.substring(i * chunkSize, (i + 1) * chunkSize);
    cache.put(key + "_chunk_" + i, chunk, cacheTime);
  }
}

function getCachedChunks(key) {
  const cache = CacheService.getScriptCache();
  
  // 1. Check if the metadata exists
  const meta = cache.get(key + "_meta");
  if (!meta) return null; // No cache found
  
  const numChunks = parseInt(meta, 10);
  let fullString = "";
  
  // 2. Reassemble all chunks
  for (let i = 0; i < numChunks; i++) {
    let chunk = cache.get(key + "_chunk_" + i);
    if (!chunk) return null; // If a piece expired or went missing, invalidate the whole cache
    fullString += chunk;
  }
  
  return fullString;
}

// =========================================================
// 13. ENGENHARIA & MASTER DATA (PRODUCTS, ACTIVITIES, MOB)
// =========================================================

function getBOMSheet(matriz) {
  let s = matriz.getSheetByName("DB_Recipes") || matriz.getSheetByName("DB-Recipes") || matriz.getSheetByName("DB-Recipies");
  if (s) return s;
  
  const sheets = matriz.getSheets();
  for (let i = 0; i < sheets.length; i++) {
    if (String(sheets[i].getRange("A1").getValue()).toLowerCase().includes("activity id")) return sheets[i];
  }
  return null;
}

function getEngenhariaData() {
  // 🚀 USE THE NEW CHUNKING ENGINE TO BYPASS 100KB LIMIT
  const cachedData = getCachedChunks("engenharia_data_v7"); 
  if (cachedData) {
    return JSON.parse(cachedData);
  }

  // 🚀 THE TANK: Bulletproof number reader
  const safeNum = (val) => {
    if (typeof val === 'number') return val;
    if (!val || String(val).trim() === '') return 0;
    
    let str = String(val).trim();
    str = str.replace(/[^0-9.,-]/g, '');
    
    if (str.includes(',') && str.includes('.')) {
      str = str.replace(/\./g, '').replace(',', '.');
    } else if (str.includes(',')) {
      str = str.replace(',', '.');
    }
    return parseFloat(str) || 0;
  };

  try {
    const matriz = SpreadsheetApp.openById(TABLA_PRECIOS_ID);
    const erp = SpreadsheetApp.openById(DB_SPREADSHEET_ID);

    // 1. Fetch Atividades
    let atividades = [];
    const sheetAtiv = matriz.getSheetByName("DB_Atividades_Master");
    if(sheetAtiv && sheetAtiv.getLastRow() > 1) {
      const data = sheetAtiv.getDataRange().getValues();
      for(let i=1; i<data.length; i++) {
        if(data[i][0]) {
          atividades.push({ 
            cod: String(data[i][0]).trim(), 
            nome: String(data[i][1]).trim(), 
            desc: data[i][2] || "", 
            unit: data[i][3] || "", 
            wt: data[i][4] || "",
            systemId: String(data[i][5] || "").trim(),
            pvpBase: safeNum(data[i][6]),
            // 🚀 NEW: Fetching the Source of Truth Columns
            custoMatBase: safeNum(data[i][7]),
            custoMoBase: safeNum(data[i][8]),
            custoEqpBase: safeNum(data[i][9]),
            custoDiretoTotal: safeNum(data[i][10]),
            margem: safeNum(data[i][11] || 0) // Shifted to 11 if it exists
          });
        }
      }
    }

    // 2. Fetch Master Resources
    let recursos = [];
    const sheetRes = matriz.getSheetByName("DB_Master_Resources");
    
    let globalStockMap = {};
    try {
      let stockResponse = getStockData(); 
      if (stockResponse.success) {
        stockResponse.data.forEach(item => {
          let itemId = String(item.id).trim();
          if (!globalStockMap[itemId]) globalStockMap[itemId] = 0;
          globalStockMap[itemId] += item.qty;
        });
      }
    } catch(e) {
      console.log("Stock fetching error: " + e.message);
    }

    if(sheetRes && sheetRes.getLastRow() > 1) {
      const data = sheetRes.getDataRange().getValues();
      for(let i=1; i<data.length; i++) {
        if(data[i][0]) {
          let rId = String(data[i][0]).trim(); 
          recursos.push({ 
            id: rId, 
            tipo: data[i][1], 
            nome: data[i][2], 
            unit: data[i][3], 
            price: safeNum(data[i][4]),        
            fornecedor: String(data[i][5] || "").trim(), 
            unVenda: String(data[i][6] || "").trim(),    
            unVendaQtd: safeNum(data[i][7]),     
            precoEmb: safeNum(data[i][8]),
            // 🚀 NEW: We now extract Marca and Rendimentos!
            marca: String(data[i][9] || "").trim(),  
            rml: safeNum(data[i][10]),               
            rm2: safeNum(data[i][11]),               
            rm3: safeNum(data[i][12]),               
            stock: globalStockMap[rId] || 0 
          });
        }
      }
    }

    // 3. Fetch Fornecedores
    let fornecedores = [];
    let sheetForn = erp.getSheetByName("DB-Fornecedores");
    if(sheetForn && sheetForn.getLastRow() > 1) {
      const data = sheetForn.getDataRange().getValues();
      for(let i=1; i<data.length; i++) {
        let fNome = String(data[i][1] || "").trim(); 
        if(fNome !== "") {
           fornecedores.push({ 
             id: String(data[i][0] || "S/ID").trim(), nome: fNome, nif: String(data[i][2] || ""), 
             email: String(data[i][3] || ""), tel: String(data[i][4] || ""), cond: String(data[i][5] || ""), idioma: String(data[i][6] || "PT").toUpperCase()
           });
        }
      }
    }

    // 4. Fetch Recipes (BOM)
    let receitas = [];
    const sheetRec = getBOMSheet(matriz);
    if(sheetRec && sheetRec.getLastRow() > 1) {
      const data = sheetRec.getDataRange().getValues();
      for(let i=1; i<data.length; i++) {
        let actId = String(data[i][0] || "").trim();
        let resId = String(data[i][2] || "").trim();
        
        if(actId !== "" && resId !== "") {
           const resInfo = recursos.find(r => r.id === resId);
           
           let rQty = safeNum(data[i][6]);
           let unitCost = 0;
           
           let rName = String(data[i][3] || "").trim();
           let rType = String(data[i][4] || "").trim();
           let rUnit = String(data[i][5] || "").trim();

           // Steal missing data from Master Resources if the Recipe sheet is blank
           if(resInfo) {
             unitCost = resInfo.price * rQty;
             if (rName === "") rName = resInfo.nome;
             if (rType === "") rType = resInfo.tipo;
             if (rUnit === "") rUnit = resInfo.unit;
           }

           receitas.push({ 
             actId: actId, 
             actName: String(data[i][1] || "").trim(), 
             resId: resId, 
             resName: rName, 
             type: rType, 
             unit: rUnit, 
             qty: rQty,
             cost: unitCost 
           });
        }
      }
    }

    // 5. Fetch Tipos de Recurso
    let tiposRecurso = [];
    let sheetTipos = erp.getSheetByName("DB-Tipo_Recurso");
    if(sheetTipos && sheetTipos.getLastRow() > 1) {
      const data = sheetTipos.getDataRange().getValues();
      for(let i=1; i<data.length; i++) {
        if(data[i][0]) {
          tiposRecurso.push({
            id: String(data[i][0]).trim(),
            nome: String(data[i][1]).trim(),
            exigeFinanceiro: String(data[i][2]).trim().toUpperCase() 
          });
        }
      }
    }

    const finalResult = { 
        success: true, 
        atividades: atividades, 
        recursos: recursos, 
        fornecedores: fornecedores, 
        receitas: receitas,
        tiposRecurso: tiposRecurso 
    };
    
    // 🚀 USE THE NEW CHUNKING ENGINE TO SAVE DATA
    putCachedChunks("engenharia_data_v7", JSON.stringify(finalResult), 21600); 
    return finalResult;
  } catch(e) { 
    return { success: false, message: "Erro no Servidor: " + e.message }; 
  }
}

function saveUnifiedEngActivity(payload) {
  try {
    const ss = SpreadsheetApp.openById(typeof TABLA_PRECIOS_ID !== 'undefined' ? TABLA_PRECIOS_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
    const ativSheet = ss.getSheetByName("DB_Atividades_Master");
    const recipesSheet = getBOMSheet(ss); 
    
    if (!ativSheet) throw new Error("Aba DB_Atividades_Master não encontrada na BD de Preços.");
    if (!recipesSheet) throw new Error("Aba de Receitas não encontrada na BD.");

    const ativData = ativSheet.getDataRange().getValues();
    
    // ==========================================
    // 1. HANDLE MAIN ACTIVITY
    // ==========================================
    let minId = 100, maxId = 199;
    const wt = String(payload.wt).toLowerCase();
    
    if (wt.includes("seal")) { minId = 200; maxId = 299; }
    else if (wt.includes("repair")) { minId = 300; maxId = 399; }
    else if (wt.includes("restore")) { minId = 400; maxId = 499; }

    let existingSystemId = payload.systemId || "";
    let finalInternalCode = payload.cod || ""; 
    let rowIndex = -1;

    if (existingSystemId) {
      for (let i = 1; i < ativData.length; i++) {
        if (String(ativData[i][5]).trim() === existingSystemId) { 
          rowIndex = i + 1;
          finalInternalCode = ativData[i][0]; 
          break;
        }
      }
    }

    const columnData = [
      payload.nome,              
      payload.desc,              
      payload.unit,              
      payload.wt,                
      existingSystemId,          
      payload.pvpBase,           
      payload.custoMatBase,      
      payload.custoMoBase,       
      payload.custoEqpBase,      
      payload.custoDiretoTotal,  
      payload.margem || 0,       
      payload.generateMl ? true : false, 
      payload.mlRatio || 80      
    ];

    if (rowIndex === -1) {
      let highestInGroup = minId - 1;
      for (let i = 1; i < ativData.length; i++) {
        let code = parseInt(ativData[i][0]);
        if (!isNaN(code) && code >= minId && code <= maxId) {
          if (code > highestInGroup) highestInGroup = code;
        }
      }
      finalInternalCode = highestInGroup + 1;
      existingSystemId = "ACT-" + new Date().getTime();
      columnData[4] = existingSystemId; 
      
      ativSheet.appendRow([finalInternalCode].concat(columnData));
    } else {
      ativSheet.getRange(rowIndex, 2, 1, 13).setValues([columnData]);
    }

    // ==========================================
    // 2. HANDLE MAIN BOM (RECIPE)
    // ==========================================
    const rData = recipesSheet.getDataRange().getValues();
    for (let i = rData.length - 1; i >= 1; i--) {
      if (String(rData[i][0]).trim() === String(finalInternalCode).trim()) {
        recipesSheet.deleteRow(i + 1);
      }
    }

    if (payload.bom && payload.bom.length > 0) {
      let newBomRows = [];
      payload.bom.forEach(b => {
        newBomRows.push([
          finalInternalCode, payload.nome, b.resId, b.resName, b.type, b.unit, b.qty
        ]);
      });
      recipesSheet.getRange(recipesSheet.getLastRow() + 1, 1, newBomRows.length, 7).setValues(newBomRows);
    }

    // ==========================================
    // 3. HANDLE ML SISTER ACTIVITY (AUTO-GENERATOR)
    // ==========================================
    let sisterCode = "";
    if (payload.generateMl && (String(payload.unit).toLowerCase() === 'm2' || String(payload.unit).toLowerCase() === 'm²')) {
        let mlRatio = parseFloat(payload.mlRatio) / 100 || 0.80;
        let sisterName = payload.nome + " (Até 30cm)";
        let sisterSystemId = existingSystemId + "_ML";
        let sisterRowIndex = -1;

        for (let i = 1; i < ativData.length; i++) {
            if (String(ativData[i][5]).trim() === sisterSystemId) {
                sisterRowIndex = i + 1;
                sisterCode = ativData[i][0];
                break;
            }
        }

        const sisterColumnData = [
          sisterName,                
          payload.desc,              
          "ml",              
          payload.wt,                
          sisterSystemId,          
          (payload.pvpBase * mlRatio).toFixed(2),           
          (payload.custoMatBase * mlRatio).toFixed(2),      
          (payload.custoMoBase * mlRatio).toFixed(2),       
          (payload.custoEqpBase * mlRatio).toFixed(2),      
          (payload.custoDiretoTotal * mlRatio).toFixed(2),
          payload.margem || 0,
          false, 
          0      
        ];

        if (sisterRowIndex === -1) {
          let highestInGroup = minId - 1;
          const refreshedAtivData = ativSheet.getDataRange().getValues();
          for (let i = 1; i < refreshedAtivData.length; i++) {
            let code = parseInt(refreshedAtivData[i][0]);
            if (!isNaN(code) && code >= minId && code <= maxId) {
              if (code > highestInGroup) highestInGroup = code;
            }
          }
          sisterCode = highestInGroup + 1;
          ativSheet.appendRow([sisterCode].concat(sisterColumnData));
        } else {
          ativSheet.getRange(sisterRowIndex, 2, 1, 13).setValues([sisterColumnData]);
        }

        const rDataRefresh = recipesSheet.getDataRange().getValues();
        for (let i = rDataRefresh.length - 1; i >= 1; i--) {
          if (String(rDataRefresh[i][0]).trim() === String(sisterCode).trim()) {
            recipesSheet.deleteRow(i + 1);
          }
        }

        if (payload.bom && payload.bom.length > 0) {
          let sisterBomRows = [];
          payload.bom.forEach(b => {
            sisterBomRows.push([
              sisterCode, sisterName, b.resId, b.resName, b.type, b.unit, b.qty * mlRatio
            ]);
          });
          recipesSheet.getRange(recipesSheet.getLastRow() + 1, 1, sisterBomRows.length, 7).setValues(sisterBomRows);
        }
    }

    SpreadsheetApp.flush();
    
    // ==========================================
    // 4. CLEAR CACHE (UPDATED SMART SWEEPER FOR V7)
    // ==========================================
    const cache = CacheService.getScriptCache();
    
    let keysToRemove = [
        "engenharia_data", 
        "engenharia_data_v5", 
        "engenharia_data_v6", 
        "engenharia_data_v7", 
        "crm_calculator_data_v5", 
        "crm_calculator_data_v6",
        "crm_calculator_data_v7"
    ];

    const chunkBases = ["engenharia_data_v6", "engenharia_data_v7", "crm_calculator_data_v6", "crm_calculator_data_v7"];
    chunkBases.forEach(base => {
        keysToRemove.push(base + "_meta");
        for (let i = 0; i < 20; i++) { 
            keysToRemove.push(base + "_chunk_" + i);
        }
    });

    cache.removeAll(keysToRemove);

    return { 
        success: true, 
        message: "Atividade e receita guardadas com sucesso!" + (sisterCode ? " (Variação ML também gerada)" : "")
    };

  } catch (e) {
    return { success: false, message: e.message };
  }
}

function saveEngResource(p) {
  try {
    const matriz = SpreadsheetApp.openById(TABLA_PRECIOS_ID);
    const sheet = matriz.getSheetByName("DB_Master_Resources");
    if (!sheet) return { success: false, message: "Aba DB_Master_Resources não encontrada." };

    const data = sheet.getDataRange().getValues();
    let rowIndex = -1;
    let resId = p.id;

    if (resId && resId !== "") {
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]).trim() === resId) {
          rowIndex = i + 1;
          break;
        }
      }
    } else {
      let maxId = 0;
      for (let i = 1; i < data.length; i++) {
        let currentId = String(data[i][0]).trim();
        if (currentId.startsWith("REC-")) {
          let num = parseInt(currentId.replace("REC-", ""), 10);
          if (!isNaN(num) && num > maxId) maxId = num;
        }
      }
      resId = "REC-" + String(maxId + 1).padStart(3, '0');
    }

    const rowData = [
      resId,                         // A (0): ID
      p.tipo || "",                  // B (1): Tipo
      p.nome || "",                  // C (2): Nome
      p.unit || "",                  // D (3): Unidade
      parseFloat(p.precoUn) || 0,    // E (4): Preço 
      p.fornecedor || "",            // F (5): Fornecedor
      p.unVenda || "",               // G (6): Un Venda
      parseFloat(p.unVendaQtd) || 1, // H (7): Qtd Embalagem
      parseFloat(p.precoEmb) || 0,   // I (8): Preço Embalagem
      p.marca || "",                 // J (9): Marca / Notas
      parseFloat(p.rendMl) || 0,     // K (10): Rend ML
      parseFloat(p.rendM2) || 0,     // L (11): Rend M2
      parseFloat(p.rendM3) || 0      // M (12): Rend M3
    ];

    if (rowIndex > -1) {
      sheet.getRange(rowIndex, 1, 1, 13).setValues([rowData]); 
    } else {
      sheet.appendRow(rowData); 
    }

    // ==========================================
    // 🚀 CLEAR CACHE (NOW SWEEPS V7!)
    // ==========================================
    const cache = CacheService.getScriptCache();
    
    let keysToRemove = [
        "engenharia_data", "engenharia_data_v5", "engenharia_data_v6", "engenharia_data_v7",
        "crm_calculator_data_v5", "crm_calculator_data_v6", "crm_calculator_data_v7"
    ];

    // Build the list of all possible chunk keys
    const chunkBases = ["engenharia_data_v6", "engenharia_data_v7", "crm_calculator_data_v6", "crm_calculator_data_v7"];
    chunkBases.forEach(base => {
        keysToRemove.push(base + "_meta");
        for (let i = 0; i < 20; i++) { 
            keysToRemove.push(base + "_chunk_" + i);
        }
    });

    cache.removeAll(keysToRemove);

    return { success: true };
  } catch (e) {
    return { success: false, message: "Erro ao guardar recurso: " + e.message };
  }
}

function saveEngRecipeLine(payload) {
  try {
    const matriz = SpreadsheetApp.openById(TABLA_PRECIOS_ID);
    const sheet = getBOMSheet(matriz);
    if(!sheet) throw new Error("Aba de Receitas não encontrada na Base de Dados.");
    sheet.appendRow([payload.actId, payload.actName, payload.resId, payload.resName, payload.type, payload.unit, payload.qty]);
    
    // 🚀 CACHE SYNC: Clear both Engenharia AND Comercial caches!
    CacheService.getScriptCache().remove("engenharia_data");
    CacheService.getScriptCache().remove("engenharia_data_v5");
    CacheService.getScriptCache().remove("crm_calculator_data_v5");
    
    return { success: true };
  } catch(e) { return { success: false, message: e.message }; }
}

function deleteEngRecipeLine(actId, resId) {
  try {
    const matriz = SpreadsheetApp.openById(TABLA_PRECIOS_ID);
    const sheet = getBOMSheet(matriz);
    if(!sheet) throw new Error("Aba de Receitas não encontrada.");
    const data = sheet.getDataRange().getValues();
    
    // 🚀 FIX: Case-insensitive and space-insensitive search to prevent the "Linha da receita não encontrada" error!
    const actIdClean = String(actId).trim().toLowerCase();
    const resIdClean = String(resId).trim().toLowerCase();

    for (let i = data.length - 1; i >= 1; i--) {
      if (String(data[i][0]).trim().toLowerCase() === actIdClean && String(data[i][2]).trim().toLowerCase() === resIdClean) {
        sheet.deleteRow(i + 1);
        
        // 🚀 CACHE SYNC: Clear both Engenharia AND Comercial caches!
        CacheService.getScriptCache().remove("engenharia_data");
        CacheService.getScriptCache().remove("engenharia_data_v5");
        CacheService.getScriptCache().remove("crm_calculator_data_v5");
        
        return { success: true };
      }
    }
    return { success: false, message: "Linha da receita não encontrada na base de dados." };
  } catch(e) { return { success: false, message: e.message }; }
}

function updateEngRecipeLine(actId, resId, newQty) {
  try {
    const matriz = SpreadsheetApp.openById(TABLA_PRECIOS_ID);
    const sheet = getBOMSheet(matriz);
    if(!sheet) throw new Error("Aba de Receitas não encontrada.");

    const data = sheet.getDataRange().getValues();
    let found = false;

    // Case-insensitive search for updating as well
    const actIdClean = String(actId).trim().toLowerCase();
    const resIdClean = String(resId).trim().toLowerCase();

    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim().toLowerCase() === actIdClean && String(data[i][2]).trim().toLowerCase() === resIdClean) {
        sheet.getRange(i + 1, 7).setValue(newQty);
        found = true;
        break;
      }
    }

    if (!found) return { success: false, message: "Linha da receita não encontrada para editar." };

    // 🚀 CACHE SYNC: Clear both Engenharia AND Comercial caches!
    CacheService.getScriptCache().remove("engenharia_data");
    CacheService.getScriptCache().remove("engenharia_data_v5");
    CacheService.getScriptCache().remove("crm_calculator_data_v5");
    
    return { success: true };
  } catch(e) { 
    return { success: false, message: e.message }; 
  }
}

function saveEngFornecedor(payload) {
  try {
    const erp = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
    const sheet = erp.getSheetByName("DB-Fornecedores");
    if (!sheet) throw new Error("Aba DB-Fornecedores não encontrada na BD.");
    
    const newId = (payload.id && payload.id !== "S/ID") ? payload.id : ("FORN-" + new Date().getTime());

    // 🚀 THE FIX: Intercept phone numbers starting with "+" or "=" and prefix with a single quote
    let safeTel = String(payload.tel || '').trim();
    if (safeTel.startsWith('+') || safeTel.startsWith('=')) {
        safeTel = "'" + safeTel;
    }

    const data = sheet.getDataRange().getValues();
    let found = false;
    
    for (let i = 1; i < data.length; i++) {
      if ((payload.id !== "S/ID" && String(data[i][0]) === payload.id) || (String(data[i][1]).trim().toLowerCase() === payload.nome.trim().toLowerCase())) {
        // Use safeTel instead of payload.tel
        sheet.getRange(i + 1, 1, 1, 7).setValues([[newId, payload.nome, payload.nif, payload.email, safeTel, payload.cond, payload.idioma]]);
        found = true;
        break;
      }
    }
    
    if (!found) {
      sheet.appendRow([newId, payload.nome, payload.nif, payload.email, safeTel, payload.cond, payload.idioma]);
    }
    
    // ==========================================
    // 🚀 CLEAR CACHE (SMART SWEEPER FOR V7)
    // ==========================================
    const cache = CacheService.getScriptCache();
    
    let keysToRemove = [
        "engenharia_data", 
        "engenharia_data_v5", 
        "engenharia_data_v6", 
        "engenharia_data_v7", // Missed this previously!
        "crm_calculator_data_v5", 
        "crm_calculator_data_v6",
        "crm_calculator_data_v7" // Missed this previously!
    ];

    const chunkBases = ["engenharia_data_v6", "engenharia_data_v7", "crm_calculator_data_v6", "crm_calculator_data_v7"];
    chunkBases.forEach(base => {
        keysToRemove.push(base + "_meta");
        for (let i = 0; i < 20; i++) { 
            keysToRemove.push(base + "_chunk_" + i);
        }
    });

    cache.removeAll(keysToRemove);

    return { success: true, message: "Fornecedor guardado com sucesso!" };
  } catch(e) { 
    return { success: false, message: e.message }; 
  }
}

function clearMyCache() { 
    const cache = CacheService.getScriptCache();
    let keysToRemove = [
        "engenharia_data", "engenharia_data_v5", "engenharia_data_v6", "engenharia_data_v7",
        "crm_calculator_data_v5", "crm_calculator_data_v6", "crm_calculator_data_v7"
    ];

    const chunkBases = ["engenharia_data_v6", "engenharia_data_v7", "crm_calculator_data_v6", "crm_calculator_data_v7"];
    chunkBases.forEach(base => {
        keysToRemove.push(base + "_meta");
        for (let i = 0; i < 20; i++) { 
            keysToRemove.push(base + "_chunk_" + i);
        }
    });

    cache.removeAll(keysToRemove);
    return { success: true, message: "Cache limpa com sucesso!" };
}

function getConfigTiposRecurso() {
  try {
    const erp = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = erp.getSheetByName("DB-Tipo_Recurso");
    if (!sheet) return { success: false, message: "Aba DB-Tipo_Recurso não encontrada." };
    
    const data = sheet.getDataRange().getValues();
    let tipos = [];
    for (let i = 1; i < data.length; i++) {
      if (data[i][0]) {
        tipos.push({
          id: String(data[i][0]).trim(),
          nome: String(data[i][1]).trim(),
          exigeFinanceiro: String(data[i][2]).trim().toUpperCase()
        });
      }
    }
    return { success: true, data: tipos };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function saveNewTipoRecurso(nome, reqFin) {
  try {
    const erp = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = erp.getSheetByName("DB-Tipo_Recurso");
    if (!sheet) return { success: false, message: "Aba DB-Tipo_Recurso não encontrada." };
    
    // Auto-generate the new ID (ex: TR-001, TR-002)
    const data = sheet.getDataRange().getValues();
    let maxId = 0;
    for (let i = 1; i < data.length; i++) {
      let currentId = String(data[i][0]).trim();
      if (currentId.startsWith("TR-")) {
        let num = parseInt(currentId.replace("TR-", ""), 10);
        if (!isNaN(num) && num > maxId) maxId = num;
      }
    }
    let newId = "TR-" + String(maxId + 1).padStart(3, '0');
    
    // Save to the database
    sheet.appendRow([newId, nome.trim(), reqFin.trim().toUpperCase()]);
    
    // 🚀 Clear cache so the Engenharia form updates instantly!
    const cache = CacheService.getScriptCache();
    cache.remove("engenharia_data");
    
    return { success: true };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function saveStockAdjustment(payload, userEmail) {
  try {
    const ss = SpreadsheetApp.openById(INVENTORY_DB_ID);
    const movSheet = ss.getSheetByName("DB-Movements");
    if (!movSheet) throw new Error("Aba DB-Movements não encontrada no Inventário.");

    const timestamp = new Date();
    const adminEmail = userEmail || "sistema@concretecare.pt"; // 🚀 THE FIX
    const guiaId = "AJUSTE-" + Utilities.formatDate(timestamp, "Europe/Lisbon", "yyyyMMdd-HHmmss");
    
    let origem = "";
    let destino = "";

    // Dynamic Routing based on the chosen Location
    if (payload.tipo === "ENTRADA") {
        origem = "📥 Initial Stock";
        destino = payload.location; 
    } else {
        origem = payload.location;  
        destino = "🗑️ Quebra / Ajuste";
    }

    const rowData = [
      timestamp, origem, destino, payload.id, payload.name, payload.qty, 
      adminEmail, adminEmail, "Administrador", "Ajuste Manual", 
      false, guiaId, "Recebido", payload.obs
    ];

    movSheet.appendRow(rowData);
    
    // Clear cache to force Engenharia screen to show the new number immediately
    CacheService.getScriptCache().remove("engenharia_data");

    return { success: true };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

// 🗑️ Server-Side: Delete Item from Database (SECURE)
function deleteEngItem(type, itemId) {
  try {
    // 🔒 100% SECURE ADMIN CHECK
    const userEmail = Session.getActiveUser().getEmail().toLowerCase();
    const adminEmails = [
        'luis@concretecare.pt', 
        'rafael@concretecare.pt', 
        'paola@concretecare.pt', 
        'michelle@concretecare.pt'
    ];
    
    if (!adminEmails.includes(userEmail)) {
        return { success: false, message: "Apenas administradores têm permissão para apagar registos permanentemente do sistema." };
    }

    let sheet, idColumnIndex;
    let erp = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    let matriz = SpreadsheetApp.openById(TABLA_PRECIOS_ID);

    if (type === 'activity') {
      sheet = matriz.getSheetByName("DB_Atividades_Master");
      idColumnIndex = 0;
    } else if (type === 'resource') {
      sheet = matriz.getSheetByName("DB_Master_Resources");
      idColumnIndex = 0;
    } else if (type === 'vendor') {
      sheet = erp.getSheetByName("DB-Fornecedores");
      idColumnIndex = 0;
    } else {
      return { success: false, message: "Tipo inválido." };
    }

    if (!sheet) return { success: false, message: "Base de dados não encontrada." };

    let data = sheet.getDataRange().getValues();
    let deleted = false;
    
    for (let i = data.length - 1; i >= 1; i--) {
      if (String(data[i][idColumnIndex]).trim() === String(itemId).trim()) {
        sheet.deleteRow(i + 1); 
        deleted = true;
        break; 
      }
    }

    if (deleted) {
      try { removeCachedChunks("engenharia_data_v6"); removeCachedChunks("engenharia_data_v7"); } catch(e) {}
      if (typeof clearMyCache === 'function') clearMyCache();
      
      return { success: true, message: "Registo apagado com sucesso!" };
    } else {
      return { success: false, message: "O ID não foi encontrado na base de dados." };
    }
  } catch (e) {
    return { success: false, message: "Erro no Servidor: " + e.message };
  }
}