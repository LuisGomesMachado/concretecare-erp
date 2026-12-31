// =========================================================
// 5. ERP DATA FETCHING FUNCTIONS (CLIENTES, CONTACTOS, PROJETOS)
// =========================================================

function getAuxData() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get("crm_aux");
  if (cached) return JSON.parse(cached);

  const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  
  let titulos = [];
  try {
    const sheetTitulo = ss.getSheetByName('DB-Titulo');
    if (sheetTitulo) {
      const dataT = sheetTitulo.getDataRange().getValues();
      dataT.shift();
      titulos = dataT.map(r => r[1] ? String(r[1]).trim() : "").filter(v => v !== "");
    }
  } catch(e) {}
  
  let cargos = [];
  try {
    const sheetCargo = ss.getSheetByName('DB-Cargos');
    if (sheetCargo) {
      const dataC = sheetCargo.getDataRange().getValues();
      dataC.shift();
      cargos = dataC.map(r => r[1] ? String(r[1]).trim() : "").filter(v => v !== "");
    }
  } catch(e) {}

  let zonas = [];
  try {
    const sheetZona = ss.getSheetByName('DB-Zonas');
    if (sheetZona) {
      const dataZ = sheetZona.getDataRange().getValues();
      dataZ.shift();
      zonas = dataZ.map(r => r[0] ? String(r[0]).trim() : "").filter(v => v !== "");
    }
  } catch(e) {}
  
  const result = { titulos: titulos, cargos: cargos, zonas: zonas };
  try { cache.put("crm_aux", JSON.stringify(result), 21600); } catch(e){}
  return result;
}

function getClientesData() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get("crm_clientes_v3");
  
  if (cached) {
    try {
      const parsed = JSON.parse(cached);
      // 🚀 THE FIX: Intelligent Cache-Buster
      // If the cache exists but is missing our new "categorias" column, DESTROY IT.
      if (parsed.length > 0 && parsed[0].categorias === undefined) {
          cache.remove("crm_clientes_v3");
      } else {
          return parsed;
      }
    } catch(e) {
      cache.remove("crm_clientes_v3");
    }
  }

  const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
  const sheet = ss.getSheetByName('DB-Clientes');
  if (!sheet) throw new Error("A folha 'DB-Clientes' não foi encontrada.");
  
  const data = sheet.getDataRange().getValues();
  data.shift(); 
  
  const result = data.map(row => {
    return {
      id: String(row[0] || "").trim(), 
      codInterno: String(row[1] || "").trim(), 
      nome: String(row[2] || "").trim(), 
      nif: String(row[3] || "").trim(), 
      morada: String(row[4] || "").trim(), 
      cp: String(row[5] || "").trim(), 
      localidade: String(row[6] || "").trim(), 
      email: String(row[7] || "").trim(), 
      telefone: String(row[8] || "").trim(), 
      linkedin: String(row[9] || "").trim(),
      classe: String(row[10] || "").trim(),
      rating: String(row[11] || "").trim(),
      categorias: String(row[12] || "").trim(), // 🚀 Safely loads Column M
      diaFecho: String(row[13] || "").trim(), 
      diaLimite: String(row[14] || "").trim(), 
      condPagamento: String(row[15] || "").trim() 
    };
  }).filter(c => c.id !== ""); 

  try { cache.put("crm_clientes_v3", JSON.stringify(result), 21600); } catch(e){}
  return result;
}

function getContactosData() {
  const cache = CacheService.getScriptCache();
  
  // 🚀 THE FIX: Changed the cache key to v3 to force a fresh database read & heal orphaned quick-added contacts!
  const cached = cache.get("crm_contactos_v3");
  if (cached) return JSON.parse(cached);

  const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
  const sheet = ss.getSheetByName('DB-Contactos');
  if (!sheet) throw new Error("A folha 'DB-Contactos' não foi encontrada.");
  
  const data = sheet.getDataRange().getValues();
  data.shift(); 

  // Build a lookup map of contactName -> B2B company from DB-Projetos so any contact previously saved as "Particular" due to the #cont-entidade bug is automatically healed
  const contactToCompanyMap = {};
  try {
    const projSheet = ss.getSheetByName('DB-Projetos');
    if (projSheet) {
      const pData = projSheet.getDataRange().getValues();
      const normName = s => String(s || "").trim().toLowerCase();
      const addMapping = (comp, cont) => {
        const cStr = String(comp || "").trim();
        const kStr = String(cont || "").trim();
        if (!cStr || !kStr || cStr === "-" || kStr === "-") return;
        const cLow = normName(cStr);
        const kLow = normName(kStr);
        if (cLow === "particular" || cLow === kLow || kLow.includes("selecione") || kLow.includes("nenhum")) return;
        contactToCompanyMap[kLow] = cStr;
      };
      for (let p = 1; p < pData.length; p++) {
        const r = pData[p];
        addMapping(r[2], r[5]);   // cliente -> diretorObra
        addMapping(r[2], r[6]);   // cliente -> encarregado
        addMapping(r[8], r[9]);   // promotor -> contPromotor (only when promotor !== contPromotor)
        addMapping(r[10], r[11]); // arquitetura -> arquiteto
        addMapping(r[12], r[13]); // engenharia -> engenheiro
        addMapping(r[14], r[15]); // fiscalizacao -> engFiscal
      }
    }
  } catch (e) {}
  
  const result = data.map((row, idx) => {
    const nome = String(row[2] || "").trim();
    let empresa = String(row[3] || "").trim();
    const empLow = empresa.toLowerCase();
    if ((!empresa || empLow === "particular") && nome) {
      const healedEmp = contactToCompanyMap[nome.toLowerCase()];
      if (healedEmp) {
        empresa = healedEmp;
        try {
          sheet.getRange(idx + 2, 4).setValue(healedEmp);
        } catch (writeErr) {}
      }
    }
    return {
      id: String(row[0] || "").trim(), 
      titulo: String(row[1] || "").trim(), 
      nome: nome, 
      empresa: empresa, 
      cargo: String(row[4] || "").trim(), 
      email: String(row[5] || "").trim(), 
      telemovel: String(row[6] || "").trim(), 
      linkedin: String(row[7] || "").trim(),
      rating: String(row[8] || "0").trim() 
    };
  }).filter(c => c.id !== "" || c.nome !== "");

  try { 
      // Save fresh data to the new v3 cache key
      cache.put("crm_contactos_v3", JSON.stringify(result), 21600); 
  } catch(e){}
  
  return result;
}

function getProjetosData() {
  const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  const sheet = ss.getSheetByName('DB-Projetos');
  if (!sheet) throw new Error("A folha 'DB-Projetos' não foi encontrada.");
  
  const data = sheet.getDataRange().getValues();
  data.shift(); // Remove header

  const result = data.map(row => {
    let pId = String(row[0] || "").trim();
    if (pId === "") return null;

    // Read the raw values for Urgent (Column AA = Index 26) and Suspenso (Column AB = Index 27)
    let rawUrgente = row[26];
    let rawSuspenso = row[27];

    return {
      id: pId, 
      nomeProjeto: String(row[1] || "").trim(), 
      cliente: String(row[2] || "").trim(), 
      morada: String(row[3] || "").trim(), 
      localidade: String(row[4] || "").trim(), 
      diretorObra: String(row[5] || "").trim(), 
      encarregado: String(row[6] || "").trim(), 
      regiao: String(row[7] || "").trim(),
      
      promotor: String(row[8] || "").trim(),
      contPromotor: String(row[9] || "").trim(),
      arquitetura: String(row[10] || "").trim(),
      arquiteto: String(row[11] || "").trim(),
      engenharia: String(row[12] || "").trim(),
      engenheiro: String(row[13] || "").trim(),
      fiscalizacao: String(row[14] || "").trim(),
      engFiscal: String(row[15] || "").trim(),
      faseStatus: String(row[16] || "Em projeto").trim(), 
      prioridade: String(row[17] || "P2").trim(),
      fonteProcesso: String(row[18] || "").trim(),
      pais: String(row[19] || "").trim(),
      distrito: String(row[20] || "").trim(),
      
      statusKanban: String(row[23] || "Não Iniciadas").trim(), 
      dataCriacao: String(row[24] || "").trim(),

      // 🚀 THE FIX: Properly extract the Checkbox TRUE/FALSE values
      urgente: (rawUrgente === true || String(rawUrgente).toUpperCase() === "TRUE" || String(rawUrgente).toUpperCase() === "SIM"),
      suspenso: (rawSuspenso === true || String(rawSuspenso).toUpperCase() === "TRUE" || String(rawSuspenso).toUpperCase() === "SIM")
    };
  }).filter(p => p !== null);

  result.reverse(); // Newest first

  // 🚀 CACHE BUSTER: Changed the name to force Google to generate fresh data!
  try { CacheService.getScriptCache().put("crm_projetos_v3", JSON.stringify(result), 21600); } catch(e){}
  
  return result;
}

function saveProjeto(payload) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : PIPELINE_DB_ID);
    const sheet = ss.getSheetByName('DB-Projetos');
    
    let processId = payload.id;

    if(!processId) {
      processId = generateUniqueId('PRJ');
      sheet.appendRow([
        processId, payload.nome, payload.empresa, payload.morada, payload.loc, payload.dir, payload.enc, payload.regiao,
        payload.promotor, payload.contPromotor, payload.arquitetura, payload.arquiteto, payload.engenharia, payload.engenheiro,
        payload.fisc, payload.contFisc, payload.faseStatus, payload.prioridade, payload.fonteProcesso, payload.pais,
        payload.distrito, payload.lat, payload.lng, payload.mapsUrl, payload.statusKanban,
        new Date(), // Index 25 (Col 26): Data Criação
        payload.urgente ? true : false,  // Index 26 (Col 27): Urgente
        payload.suspenso ? true : false  // Index 27 (Col 28): Suspenso
      ]);
    } else {
      const data = sheet.getDataRange().getValues();
      let found = false;
      for(let i=1; i<data.length; i++) {
        if(data[i][0] === processId) {
          let originalCreationDate = data[i][25] || ""; 
          
          sheet.getRange(i+1, 2, 1, 27).setValues([[
            payload.nome, payload.empresa, payload.morada, payload.loc, payload.dir, payload.enc, payload.regiao,
            payload.promotor, payload.contPromotor, payload.arquitetura, payload.arquiteto, payload.engenharia, payload.engenheiro,
            payload.fisc, payload.contFisc, payload.faseStatus, payload.prioridade, payload.fonteProcesso, payload.pais,
            payload.distrito, payload.lat, payload.lng, payload.mapsUrl, payload.statusKanban,
            originalCreationDate, 
            payload.urgente ? true : false,
            payload.suspenso ? true : false
          ]]);
          found = true;
          break;
        }
      }
      if (!found) throw new Error("ID do Processo não encontrado na base de dados.");
    }
    
    CacheService.getScriptCache().remove("crm_projetos");
    CacheService.getScriptCache().remove("crm_projetos_v2");
    CacheService.getScriptCache().remove("crm_projetos_v3");
    CacheService.getScriptCache().remove("crm_contactos_v3");
    
    // 🚀 THE FIX: Instantly trigger the Google Drive Folder creation using the Process Name!
    if (typeof getProjectFolder === 'function') {
        getProjectFolder(null, payload.nome);
    }
    
    return { success: true, processId: processId };
  } catch (error) {
    return { success: false, message: error.message };
  }
}

// =========================================================
// 6. SALVAR DADOS (CREATE & UPDATE)
// =========================================================

function generateUniqueId(prefix) {
  return prefix + "-" + new Date().getTime();
}

function saveCliente(payload) {
  const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
  const sheet = ss.getSheetByName('DB-Clientes');
  const data = sheet.getDataRange().getValues();

  // Force string conversion to prevent array objects from corrupting the Google Sheet
  const safeCategorias = String(payload.categorias || "");

  if(!payload.id) {
    let maxCod = 0;
    for(let i = 1; i < data.length; i++) {
       let c = parseInt(data[i][1], 10);
       if(!isNaN(c) && c > maxCod) maxCod = c;
    }
    let newCod = String(maxCod + 1).padStart(3, '0');
    let newId = typeof generateUniqueId === 'function' ? generateUniqueId('CLI') : 'CLI_' + new Date().getTime();

    // Exactly 16 columns matching the Database
    sheet.appendRow([
        newId, 
        newCod, 
        payload.nome, 
        payload.nif, 
        payload.morada, 
        payload.cp, 
        payload.loc, 
        payload.email, 
        payload.tel, 
        payload.link, 
        payload.classe, 
        payload.rating, 
        safeCategorias, 
        payload.diaFecho, 
        payload.diaLimite, 
        payload.condPagamento
    ]);
    
    // 🚀 THE FIX: Drive folder generation hook removed from here
  } else {
    let existingCod = "000"; 
    for(let i = 1; i < data.length; i++) {
      if(String(data[i][0]).trim() === String(payload.id).trim()) {
        existingCod = String(data[i][1]).trim();
        if (!existingCod) existingCod = "000"; 
        
        // UPDATE THE RANGE (15 columns starting from Column 2/B)
        sheet.getRange(i+1, 2, 1, 15).setValues([[
            existingCod, 
            payload.nome, 
            payload.nif, 
            payload.morada, 
            payload.cp, 
            payload.loc, 
            payload.email, 
            payload.tel, 
            payload.link, 
            payload.classe, 
            payload.rating, 
            safeCategorias, 
            payload.diaFecho, 
            payload.diaLimite, 
            payload.condPagamento
        ]]);
        break;
      }
    }
    // 🚀 THE FIX: Drive folder generation hook removed from here
  }
  
  // Nuke the cache so the next load forces a true read from the database
  if (typeof CacheService !== 'undefined') {
      CacheService.getScriptCache().remove("crm_clientes");
      CacheService.getScriptCache().remove("crm_clientes_v3");
  }
  
  return true;
}

function saveContacto(payload) {
  const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  const sheet = ss.getSheetByName('DB-Contactos');
  
  if(!payload.id) {
    const newId = generateUniqueId('CNT');
    // 🚀 APPEND THE NEW RATING FIELD AT THE END
    sheet.appendRow([newId, payload.titulo, payload.nome, payload.empresa, payload.cargo, payload.email, payload.tel, payload.link, payload.rating]);
  } else {
    const data = sheet.getDataRange().getValues();
    for(let i=1; i<data.length; i++) {
      if(data[i][0] === payload.id) {
        // 🚀 UPDATE THE RANGE TO 8 COLUMNS AND ADD THE RATING FIELD
        sheet.getRange(i+1, 2, 1, 8).setValues([[payload.titulo, payload.nome, payload.empresa, payload.cargo, payload.email, payload.tel, payload.link, payload.rating]]);
        break;
      }
    }
  }
  
  CacheService.getScriptCache().remove("crm_contactos");
  CacheService.getScriptCache().remove("crm_contactos_v2");
  CacheService.getScriptCache().remove("crm_contactos_v3");

  return true;
}

function apagarContactoBackend(id) {
  try {
    const ssId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"; 
    const ss = SpreadsheetApp.openById(ssId);
    const sheet = ss.getSheetByName("DB-Contactos"); // Check if your tab is named exactly this!
    
    if (!sheet) return { success: false, message: "Aba DB-Contactos não encontrada." };
    
    const data = sheet.getDataRange().getValues();
    
    // Loop backwards to delete safely
    for (let i = data.length - 1; i >= 1; i--) {
        if (String(data[i][0]).trim() === String(id).trim()) { // Assuming ID is in Column A
            sheet.deleteRow(i + 1);
            try {
              CacheService.getScriptCache().remove("crm_contactos");
              CacheService.getScriptCache().remove("crm_contactos_v2");
              CacheService.getScriptCache().remove("crm_contactos_v3");
            } catch(e) {}
            return { success: true, message: "Apagado com sucesso." };
        }
    }
    
    return { success: false, message: "ID do contacto não encontrado na base de dados." };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function apagarClienteBackend(id) {
  try {
    const ssId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"; 
    const ss = SpreadsheetApp.openById(ssId);
    
    // ⚠️ Replace "DB-Clientes" with your exact tab name if it is different
    const sheet = ss.getSheetByName("DB-Clientes"); 
    
    if (!sheet) return { success: false, message: "Aba DB-Clientes não encontrada." };
    
    const data = sheet.getDataRange().getValues();
    
    // Loop backwards to delete safely
    for (let i = data.length - 1; i >= 1; i--) {
        if (String(data[i][0]).trim() === String(id).trim()) { 
            sheet.deleteRow(i + 1);
            try {
              CacheService.getScriptCache().remove("crm_clientes");
              CacheService.getScriptCache().remove("crm_clientes_v3");
            } catch(e) {}
            return { success: true, message: "Apagado com sucesso." };
        }
    }
    
    return { success: false, message: "ID da entidade não encontrado na base de dados." };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// 🤖 NEW AI HELPER FUNCTION (Paste this right below saveProjeto)
function runSmartPriorityAI(regiao) {
  const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  const sheet = ss.getSheetByName('DB-Projetos');
  const data = sheet.getDataRange().getValues();
  
  let upgradedCount = 0;
  let upgradedNames = [];

  // Loop through all projects to find logistical matches
  for (let i = 1; i < data.length; i++) {
    let pName = String(data[i][1] || "").trim();
    let pRegiao = String(data[i][7] || "").trim(); // Index 7 is Column H (Região)
    let pStatus = String(data[i][16] || "").trim(); // Index 16 is Column Q (Fase)
    let pPrioridade = String(data[i][17] || "").trim(); // Index 17 is Column R (Prioridade)

    // If it's in the same region, is currently P0, and isn't already a finished/active job
    if (pRegiao === regiao && pPrioridade === "P0" && pStatus !== "Concluído" && pStatus !== "Em obra") {
      sheet.getRange(i + 1, 18).setValue("P1"); // Overwrite Prioridade to P1 (Column R)
      upgradedCount++;
      upgradedNames.push(pName);
    }
  }

  if (upgradedCount > 0) {
    CacheService.getScriptCache().remove("crm_projetos");
    CacheService.getScriptCache().remove("crm_projetos_v2");
    CacheService.getScriptCache().remove("crm_projetos_v3");
  }

  return { triggered: true, count: upgradedCount, names: upgradedNames, regiao: regiao };
}

// =========================================================
// 8. DATA FETCHING: ORÇAMENTOS / PROPOSTAS CALCULATOR
// =========================================================

function getCalculatorData() {
  // 🚀 BUMPED TO V8: This forcefully bypasses the old server cache!
  const cachedData = getCachedChunks("crm_calculator_data_v8");
  if (cachedData) {
    return JSON.parse(cachedData);
  }

  // 🚀 UPGRADED NUMERIC CLEANER
  const safeNum = (val) => {
    if (typeof val === 'number') return val;
    if (val === null || val === undefined || String(val).trim() === '') return 0;
    
    // Strip everything except numbers, commas, dots, and minus signs
    let str = String(val).trim().replace(/[^0-9.,-]/g, '');
    
    const lastComma = str.lastIndexOf(',');
    const lastDot = str.lastIndexOf('.');
    
    if (lastComma > lastDot) {
        str = str.replace(/\./g, '').replace(',', '.');
    } else if (lastDot > lastComma) {
        str = str.replace(/,/g, '');
    } else {
        if ((str.match(/\./g) || []).length > 1) str = str.replace(/\./g, '');
        if ((str.match(/,/g) || []).length > 1) str = str.replace(/,/g, '');
        if ((str.match(/,/g) || []).length === 1) str = str.replace(',', '.');
    }
    
    let result = parseFloat(str);
    return isNaN(result) ? 0 : result;
  };

  const crmSs = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"); 
  const finSs = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg");   
  const matrizSs = SpreadsheetApp.openById(typeof TABLA_PRECIOS_ID !== 'undefined' ? TABLA_PRECIOS_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0"); 
  
  let atividades = [];
  try {
    const sheetAtiv = matrizSs.getSheetByName('DB_Atividades_Master');
    if (sheetAtiv) {
      const data = sheetAtiv.getDataRange().getValues();
      for(let i = 1; i < data.length; i++) {
         atividades.push({
           codigo: String(data[i][0]).trim(),
           nome: String(data[i][1]).trim(),
           desc: String(data[i][2]).trim(),
           unit: String(data[i][3]).trim(),
           workType: String(data[i][4]).trim(),
           pvp: safeNum(data[i][6]),
           custoMatBase: safeNum(data[i][7]),
           custoMoBase: safeNum(data[i][8]),
           custoEqpBase: safeNum(data[i][9]),
           custoDiretoTotal: safeNum(data[i][10])
         });
      }
      atividades = atividades.filter(a => a.nome !== "");
    }
  } catch(e) {}

  let recursos = [];
  try {
    const sheetRes = matrizSs.getSheetByName("DB_Master_Resources");
    if(sheetRes) {
      const data = sheetRes.getDataRange().getValues();
      for(let i = 1; i < data.length; i++) {
        if(data[i][0]) {
          recursos.push({ 
            id: String(data[i][0]).trim(),
            tipo: String(data[i][1] || "").trim(),
            nome: String(data[i][2] || "").trim(),
            unit: String(data[i][3] || "").trim(),
            price: safeNum(data[i][4])
          });
        }
      }
    }
  } catch(e) {}

  let receitas = []; 
  try {
    const sheetRecipes = matrizSs.getSheetByName('DB_Recipes') || matrizSs.getSheetByName('DB-Recipes');
    if (sheetRecipes) {
      const data = sheetRecipes.getDataRange().getValues();
      for(let i = 1; i < data.length; i++) {
        let resId = String(data[i][2] || "").trim();
        let unitCost = 0;
        
        let rQty = safeNum(data[i][6]);
        let rName = String(data[i][3] || "").trim();
        let rType = String(data[i][4] || "").trim();
        let rUnit = String(data[i][5] || "").trim();
        
        const resInfo = recursos.find(r => r.id === resId);
        if(resInfo) {
           if (rName === "") rName = resInfo.nome;
           if (rType === "") rType = resInfo.tipo;
           if (rUnit === "") rUnit = resInfo.unit;
           
           let priceToUse = resInfo.price;
           let typeStr = String(rType).toLowerCase();
           
           if (typeStr.includes("equipamento") || typeStr.includes("ferramenta")) {
               priceToUse = priceToUse / 300;
           }
           
           unitCost = priceToUse * rQty;
        }
        
        if (data[i][1]) {
          receitas.push({
            actId: String(data[i][0]).trim(),
            actName: String(data[i][1]).trim(),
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
  } catch(e) {}

  let elementos = ["Fundações", "Muros", "Lajes", "Piscinas", "Fossos", "Tetos", "Colunas"];
  try {
    const sheetElem = crmSs.getSheetByName('DB-Elementos');
    if (sheetElem) {
      const dataE = sheetElem.getDataRange().getValues();
      dataE.shift();
      const dbElementos = dataE.map(r => String(r[0]).trim()).filter(v => v !== "");
      dbElementos.forEach(item => {
        if (!elementos.some(e => e.toLowerCase() === item.toLowerCase())) {
          elementos.push(item);
        }
      });
    }
  } catch(e) {}

  let adminAtividades = { "Tanking": [], "Restore": [], "Seal": [], "Repair": [] };
  try {
    const sheetAdmin = crmSs.getSheetByName('DB-Admin_Atividades');
    if (sheetAdmin) {
      const data = sheetAdmin.getDataRange().getValues();
      for (let i = 1; i < data.length; i++) {
        if(data[i][0]) adminAtividades["Tanking"].push(String(data[i][0]).trim());
        if(data[i][2]) adminAtividades["Restore"].push(String(data[i][2]).trim());
        if(data[i][4]) adminAtividades["Seal"].push(String(data[i][4]).trim());
        if(data[i][6]) adminAtividades["Repair"].push(String(data[i][6]).trim());
      }
    }
  } catch(e) {}

  let pcList = [];
  try {
    const logSheet = finSs.getSheetByName('DB-Orcamentos_Valores');
    if (logSheet && logSheet.getLastRow() > 1) {
      const logData = logSheet.getRange(2, 1, logSheet.getLastRow() - 1, 1).getValues().flat().filter(String);
      pcList = [...new Set(logData)].reverse(); 
    }
  } catch(e) {}

  const result = { atividades: atividades, receitas: receitas, adminAtividades: adminAtividades, pcList: pcList, elementos: elementos };
  
  // 🚀 SAVE TO V8 CACHE
  try { putCachedChunks("crm_calculator_data_v8", JSON.stringify(result), 21600); } catch(e){}
  
  return result;
}

function getQuoteDetails(pcNumber) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const itemsSheet = ss.getSheetByName("DB-Orcamentos_Linhas");
    if (!itemsSheet) throw new Error("Aba DB-Orcamentos_Linhas não encontrada na base de dados do CRM.");
    
    const data = itemsSheet.getDataRange().getValues();
    
    // 🚀 THE FIX: Clean the ID (removes any " - Project Name" trailing text just in case)
    let targetId = String(pcNumber).split(" - ")[0].trim();
    
    // 1. Try Exact Match
    let lines = data.filter(r => r[3] && String(r[3]).trim() === targetId);
    
    // 2. 🚀 THE FIX: Smart Fallback for Revisions
    // If O-26519.02.A.1 is not found, try O-26519.02.A, then try O-26519
    if (lines.length === 0 && targetId.includes('.')) {
        // Try without the sub-revision (e.g., O-26519.02.A)
        let baseId = targetId.substring(0, targetId.lastIndexOf('.'));
        lines = data.filter(r => r[3] && String(r[3]).trim().startsWith(baseId));
        
        // If STILL empty, try the absolute root (e.g., O-26519)
        if (lines.length === 0) {
            let rootId = targetId.split('.')[0];
            lines = data.filter(r => r[3] && String(r[3]).trim().startsWith(rootId));
        }
    }
    
    if (lines.length === 0) return { success: false, message: "Linhas do orçamento não encontradas para a base: " + targetId };
    
    const header = lines[0];

    let recipeCostsMap = {};
    let atividadesMap = {};

    try {
        const matrizSs = SpreadsheetApp.openById(typeof TABLA_PRECIOS_ID !== 'undefined' ? TABLA_PRECIOS_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");

        let recursosMap = {};
        const sheetRes = matrizSs.getSheetByName("DB_Master_Resources");
        if (sheetRes) {
            const resData = sheetRes.getDataRange().getValues();
            for(let i=1; i<resData.length; i++) {
                recursosMap[String(resData[i][0]).trim()] = {
                    price: parseFloat(String(resData[i][5]).replace(',', '.')) || 0,
                    rml: parseFloat(String(resData[i][10]).replace(',', '.')) || 0,
                    rm2: parseFloat(String(resData[i][11]).replace(',', '.')) || 0,
                    rm3: parseFloat(String(resData[i][12]).replace(',', '.')) || 0
                };
            }
        }

        const sheetRecipes = matrizSs.getSheetByName('DB_Recipes') || matrizSs.getSheetByName('DB-Recipes');
        if (sheetRecipes) {
            const recData = sheetRecipes.getDataRange().getValues();
            for(let i=1; i<recData.length; i++) {
                let actName = String(recData[i][1]).trim().toLowerCase();
                let actId = String(recData[i][0]).trim().toLowerCase();
                let resId = String(recData[i][2]).trim();

                let unitCost = 0;
                if(recursosMap[resId]) {
                    let yieldVal = recursosMap[resId].rm2 || recursosMap[resId].rm3 || recursosMap[resId].rml || 1;
                    let rawQty = String(recData[i][6] || '').replace(',', '.');
                    unitCost = (recursosMap[resId].price / yieldVal) * (parseFloat(rawQty) || 0);
                }

                if (!recipeCostsMap[actName]) recipeCostsMap[actName] = 0;
                recipeCostsMap[actName] += unitCost;

                if (!recipeCostsMap[actId]) recipeCostsMap[actId] = 0;
                recipeCostsMap[actId] += unitCost;
            }
        }

        const sheetAtiv = matrizSs.getSheetByName('DB_Atividades_Master');
        if (sheetAtiv) {
            const ativData = sheetAtiv.getDataRange().getValues();
            for(let i=1; i<ativData.length; i++) {
                let nome = String(ativData[i][1]).trim().toLowerCase();
                let cod = String(ativData[i][0]).trim().toLowerCase();
                let pvp = parseFloat(String(ativData[i][6] || '').replace(',', '.')) || 0; 
                atividadesMap[nome] = pvp;
                atividadesMap[cod] = pvp;
            }
        }
    } catch(e) {
        console.error("Erro ao reconstruir finanças para orçamento legado: " + e.message);
    }

    const result = {
      cliente: header[0], projeto: header[1], diretor: header[2], zona: header[4],
      betonagens: header[5], tee: header[6], teo: header[7], foraDistrito: header[9], workType: header[10],
      linhas: lines.map(r => {
         let atividadeOriginal = String(r[11] || '');
         let searchKey = atividadeOriginal.trim().toLowerCase();

         let qty = parseFloat(String(r[13] || '').replace(',', '.')) || 0;
         let ferc = parseFloat(String(r[15] || '').replace(',', '.')) || 1;

         let savedCustoUnit = parseFloat(String(r[19] || '').replace(',', '.'));
         let savedPvpUnit = parseFloat(String(r[20] || '').replace(',', '.'));

         let unitCostFinal = (!isNaN(savedCustoUnit) && savedCustoUnit > 0) ? savedCustoUnit : (recipeCostsMap[searchKey] || 0);
         let unitPvpFinal = (!isNaN(savedPvpUnit) && savedPvpUnit > 0) ? savedPvpUnit : (atividadesMap[searchKey] || unitCostFinal); 

         return {
             atividade: atividadeOriginal,
             unidade: r[12],
             qtd: qty,
             notas: r[14],
             ferc: ferc,
             desc: parseFloat(String(r[16] || '').replace(',', '.')) || 0,
             tempo: r[17],
             elemento: r[18],
             custo: qty * ferc * unitCostFinal, 
             pvp: qty * ferc * unitPvpFinal     
         };
      }),
      cl: {} 
    };

    try {
      const clSheet = ss.getSheetByName("DB-Checklist_Obras");
      if(clSheet && clSheet.getLastRow() > 1) {
         const clData = clSheet.getDataRange().getValues();
         for(let i = clData.length - 1; i >= 1; i--) {
            if(String(clData[i][2]).trim() === targetId) { 
               result.cl = {
                 agua: clData[i][9], eletricidade: clData[i][10], trifasica: clData[i][11],
                 acessos: clData[i][12], acessos_eq: clData[i][13], armazem: clData[i][14],
                 patologias: clData[i][15], betao: clData[i][16], data_inic: clData[i][17],
                 data_mat: clData[i][18], croq_plan: clData[i][19], data_croq: clData[i][20],
                 nf: clData[i][21], prof: clData[i][22], cof: clData[i][23],
                 escav: clData[i][24], muros: clData[i][25], bolhas: clData[i][26],
                 tijes: clData[i][27], perc: clData[i][28], sup_livre: clData[i][29],
                 serv_prev: clData[i][30], pontos_max: clData[i][31], interf: clData[i][32],
                 zonas_demarc: clData[i][33], metragem: clData[i][34], mat_prog: clData[i][35]
               };
               break;
            }
         }
      }
    } catch(e) {} 

    return { success: true, data: result };
  } catch(err) { return { success: false, message: err.message }; }
}

function getOrcamentosPorProcesso(idProjeto, nomeProjeto) {
  // 🛡️ SMART ROUTER: Ensures backward compatibility if the frontend only sends the Name
  let realId = "";
  let realName = "";
  if (nomeProjeto === undefined) {
     realName = String(idProjeto || "").trim();
  } else {
     realId = String(idProjeto || "").trim();
     realName = String(nomeProjeto || "").trim();
  }

  try {
    const ssProp = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    let lista = [];
    
    function cleanText(str) {
      if (!str) return "";
      return String(str).normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
    }
    
    let projBusca = cleanText(realName);
    let searchBase = realName.split(" - ")[0].trim().toLowerCase();

    // Fetch Work Types from DB-Orcamentos_Linhas
    let workTypeMap = {};
    try {
       const ssCRM = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
       const linhasSheet = ssCRM.getSheetByName("DB-Orcamentos_Linhas");
       if (linhasSheet) {
          const linhasData = linhasSheet.getDataRange().getValues();
          for (let i = 1; i < linhasData.length; i++) {
             let pcId = String(linhasData[i][3]).trim(); 
             let wType = String(linhasData[i][10]).trim(); 
             if (pcId && wType) {
                 let pcShortMap = pcId.split(" - ")[0];
                 workTypeMap[pcShortMap] = wType;
             }
          }
       }
    } catch(e) {
       console.log("Aviso: Não foi possível carregar DB-Orcamentos_Linhas para obter os Work Types.");
    }

    // 1. Check DB-Propostas (Historical / Sent)
    const propSheet = ssProp.getSheetByName("DB-Propostas");
    if (propSheet) {
      const pData = propSheet.getDataRange().getValues();
      for (let i = pData.length - 1; i >= 1; i--) {
        let rawPc = String(pData[i][1]).trim();
        let rawProj = String(pData[i][3]).trim();
        
        let pPcNum = cleanText(rawPc); 
        let pProj = cleanText(rawProj);  
        let pPcBase = rawPc.split(" - ")[0].toLowerCase();
        let pProjBase = rawProj.split(" - ")[0].toLowerCase();
        
        // No ID in historical DB usually, so we rely on the robust name matching here
        if (pPcNum === projBusca || pProj === projBusca || pPcBase === searchBase || pProjBase === searchBase || pProj.includes(projBusca)) {
          let pcFull = rawPc; 
          if (!pcFull) continue; 
          let pcShort = pcFull.split(" - ")[0];
          
          if (!pcShort.toUpperCase().startsWith('O-')) continue;

          let rawDate = pData[i][0];
          let dataFormatada = "N/D";
          if (rawDate instanceof Date && !isNaN(rawDate)) {
            dataFormatada = Utilities.formatDate(rawDate, "Europe/Lisbon", "dd/MM/yyyy");
          } else if (rawDate) {
            dataFormatada = String(rawDate).substring(0, 10);
          }
          
          let rawValor = pData[i][7]; 
          let valorFinal = 0;
          if (typeof rawValor === 'number') {
            valorFinal = rawValor;
          } else if (typeof rawValor === 'string') {
            let limpo = rawValor.replace(/[^0-9,.-]/g, '').replace(/\./g, '').replace(',', '.');
            valorFinal = parseFloat(limpo) || 0;
          }

          lista.push({
              pcFull: pcFull,
              pcShort: pcShort,
              nomeOrcamento: "",
              dataStr: dataFormatada,
              valor: valorFinal,
              status: String(pData[i][13] || "Enviada").trim(), 
              autor: "Sistema",
              workType: workTypeMap[pcShort] || "-"
          });
        }
      }
    }

    // 2. Check DB-Orcamentos_Valores (Drafts & Engine Memory)
    const logSheet = ssProp.getSheetByName("DB-Orcamentos_Valores");
    if (logSheet) {
      const data = logSheet.getDataRange().getValues();
      for (let i = data.length - 1; i >= 1; i--) {
        let dbIdProjeto = String(data[i][11] || "").trim(); // 🚀 THE FIX: Target Column L (Index 11)
        let rawLogPc = String(data[i][0]).trim();
        let rawLogProj = String(data[i][2]).trim();

        let logPc = cleanText(rawLogPc);   
        let logProj = cleanText(rawLogProj); 
        let logPcBase = rawLogPc.split(" - ")[0].toLowerCase();
        let logProjBase = rawLogProj.split(" - ")[0].toLowerCase();
        
        // 🛡️ THE BULLETPROOF MATCH: Exact ID Match OR Robust Name Match
        let isIdMatch = (realId !== "" && dbIdProjeto === realId);
        let isNameMatch = (logPc === projBusca || logProj === projBusca || logPcBase === searchBase || logProjBase === searchBase || logProj.includes(projBusca));

        if (isIdMatch || isNameMatch) {
          let pcFull = rawLogPc;
          if (!pcFull) continue;
          let pcShort = pcFull.split(" - ")[0];
          
          if (!pcShort.toUpperCase().startsWith('O-')) continue;

          // Extract quote name from Column Q (Index 16) or JSON payload in Column F (Index 5)
          let nomeOrc = data[i].length > 16 ? String(data[i][16] || "").trim() : "";
          let jsonColStr = String(data[i][5] || "").trim();
          if (jsonColStr && jsonColStr.startsWith("{")) {
            try {
              let parsedOrc = JSON.parse(jsonColStr);
              if (!nomeOrc) nomeOrc = inferQuoteNameFromParsed(parsedOrc);
              if (!workTypeMap[pcShort] && parsedOrc.workType) workTypeMap[pcShort] = parsedOrc.workType;
            } catch (e) {}
          }
          
          let existingItem = lista.find(item => item.pcShort === pcShort);
          if (!existingItem) {
            let rawDate = data[i][6]; 
            let dataFormatada = "Rascunho";
            if (rawDate instanceof Date && !isNaN(rawDate)) {
              dataFormatada = Utilities.formatDate(rawDate, "Europe/Lisbon", "dd/MM/yyyy");
            }

            lista.push({
              pcFull: pcFull,
              pcShort: pcShort,
              nomeOrcamento: nomeOrc,
              dataStr: dataFormatada,
              valor: parseFloat(data[i][3]) || 0, 
              status: String(data[i][4]).trim() || "A Editar", 
              autor: String(data[i][7] || "Sistema").trim(),
              workType: workTypeMap[pcShort] || "-" 
            });
          } else if (nomeOrc && !existingItem.nomeOrcamento) {
            existingItem.nomeOrcamento = nomeOrc;
          }
        }
      }
    }
    
    return { success: true, data: lista };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function inferQuoteNameFromParsed(parsedOrc) {
  if (!parsedOrc || typeof parsedOrc !== "object") return "";
  let explicit = String(
    parsedOrc.nomeOrcamento ||
    parsedOrc.quoteName ||
    parsedOrc.nome ||
    parsedOrc.name ||
    parsedOrc.title ||
    parsedOrc.villa ||
    ""
  ).trim();
  if (explicit) return explicit;

  if (parsedOrc.notas && String(parsedOrc.notas).trim().length > 0 && String(parsedOrc.notas).trim().length <= 60) {
    return String(parsedOrc.notas).trim();
  }

  if (Array.isArray(parsedOrc.linhas) && parsedOrc.linhas.length > 0) {
    const unitRegex = /\b((?:Villa|Moradia|Lote|Bloco|Edif[ií]cio|Fase|Zona|Frac[cç][aã]o|Casa)\s*[A-Za-z0-9_-]+|M\s*\d+[A-Za-z0-9_-]*)\b/i;
    for (let k = 0; k < parsedOrc.linhas.length; k++) {
      let l = parsedOrc.linhas[k] || {};
      let candidates = [l.notas, l.notes, l.elemento, l.element, l.atividade, l.activity];
      for (let c of candidates) {
        if (!c) continue;
        let m = String(c).match(unitRegex);
        if (m && m[1]) return m[1].trim();
      }
    }
    let firstNota = String(parsedOrc.linhas[0].notas || parsedOrc.linhas[0].notes || "").trim();
    if (firstNota) {
      let sepMatch = firstNota.split(/\s*[-:|]\s*/);
      if (sepMatch.length > 1 && sepMatch[0].length >= 2 && sepMatch[0].length <= 35) {
        return sepMatch[0].trim();
      }
    }
  }
  return "";
}

function atualizarNomeOrcamentoRapido(pcFull, novoNome) {
  try {
    const finSs = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg");
    const logSheet = finSs.getSheetByName("DB-Orcamentos_Valores");
    if (!logSheet) return { success: false, message: "Aba DB-Orcamentos_Valores não encontrada." };

    const maxCols = logSheet.getMaxColumns();
    if (maxCols < 17) logSheet.insertColumnsAfter(maxCols, 17 - maxCols);

    const data = logSheet.getDataRange().getValues();
    const targetShort = String(pcFull || "").split(" - ")[0].trim();
    const cleanNome = String(novoNome || "").trim();
    let updated = false;

    for (let i = data.length - 1; i >= 1; i--) {
      let rowPcFull = String(data[i][0] || "").trim();
      let rowPcShort = rowPcFull.split(" - ")[0].trim();
      if (rowPcFull === String(pcFull).trim() || (targetShort && rowPcShort === targetShort)) {
        logSheet.getRange(i + 1, 17).setValue(cleanNome);
        let jsonStr = String(data[i][5] || "").trim();
        if (jsonStr && jsonStr.startsWith("{")) {
          try {
            let parsed = JSON.parse(jsonStr);
            parsed.nomeOrcamento = cleanNome;
            parsed.quoteName = cleanNome;
            logSheet.getRange(i + 1, 6).setValue(JSON.stringify(parsed));
          } catch (e) {}
        }
        updated = true;
      }
    }
    return { success: updated, nomeOrcamento: cleanNome };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

// =========================================================
// 9. SUBMISSÃO DE ORÇAMENTOS (BACK-END)
// =========================================================

function processSubmitOrcamento(payload) {
  try {
    const crmSs = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"); 
    const finSs = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg"); 
    
    const logSheet = finSs.getSheetByName("DB-Orcamentos_Valores");
    const itemsSheet = crmSs.getSheetByName("DB-Orcamentos_Linhas");
    
    let originalPcNumber = payload.pcNumber;
    let pcNumber = payload.pcNumber; 
    if (!pcNumber) throw new Error("CRITICAL: No Quote ID (pcNumber) provided in payload.");

    if (pcNumber.includes(".00.") && payload.workType) {
        const wtCode = getWorkTypeIndexString(payload.workType);
        if (wtCode) {
            pcNumber = pcNumber.replace(".00.", "." + wtCode + ".");
            payload.pcNumber = pcNumber; 
        }
    }

    let totalValue = parseFloat(payload.valor || payload.totalValue || payload.valorTotal || payload.total) || 0; 
    let autorName = "Comercial / Técnico"; 

    // 🚀 THE FIX: Precise Version Extraction
    const getOptionFamilyId = (fullId) => {
        if (!fullId) return "";
        let raw = String(fullId).split(" - ")[0].trim();
        let parts = raw.split(".");
        if (parts.length === 4 && raw.startsWith("O-")) {
            return parts[0] + "." + parts[2]; // e.g., O-26519.A
        }
        return parts[0]; 
    };
    
    const getExactId = (fullId) => String(fullId).split(" - ")[0].trim(); // e.g., O-26519.02.A.2

    const baseIncomingPc = getOptionFamilyId(pcNumber);
    const exactIncomingPc = getExactId(pcNumber);
    const exactOriginalPc = getExactId(originalPcNumber);
    const safeProjMatch = String(payload.projeto).trim();

    // 1. FINANCES SHIELD (Conditional Deletion)
    const logDataFull = logSheet.getDataRange().getValues();
    let inheritedNomeOrc = "";
    for (let i = logDataFull.length - 1; i >= 1; i--) { 
      let rowExactPc = getExactId(logDataFull[i][0]);
      let rowProjName = String(logDataFull[i][2]).trim();   
      
      // ONLY overwrite if it is the EXACT same version (or the original pre-mutated ID)
      if ((rowExactPc === exactIncomingPc || rowExactPc === exactOriginalPc) && exactIncomingPc !== "" && rowProjName === safeProjMatch) { 
          if (!inheritedNomeOrc) {
              inheritedNomeOrc = logDataFull[i].length > 16 ? String(logDataFull[i][16] || "").trim() : "";
              if (!inheritedNomeOrc && logDataFull[i][5]) {
                  try {
                      let prevJson = JSON.parse(String(logDataFull[i][5]));
                      inheritedNomeOrc = String(prevJson.nomeOrcamento || prevJson.quoteName || "").trim();
                  } catch (e) {}
              }
          }
          logSheet.deleteRow(i + 1); 
      }
    }

    if (payload.nomeOrcamento === undefined && payload.quoteName === undefined && inheritedNomeOrc) {
        payload.nomeOrcamento = inheritedNomeOrc;
    } else {
        payload.nomeOrcamento = String(payload.nomeOrcamento || payload.quoteName || "").trim();
    }
    let jsonSaveData = JSON.stringify(payload);
    
    const maxFinCols = logSheet.getMaxColumns();
    if (maxFinCols < 17) { logSheet.insertColumnsAfter(maxFinCols, 17 - maxFinCols); }

    const logi = payload.logistica || {};

    logSheet.appendRow([
      pcNumber, payload.cliente, payload.projeto, totalValue, 
      payload.status || "A Editar / Pendente", jsonSaveData, 
      new Date(), autorName, payload.zona || "", payload.localidade || "", payload.betonagens || "",
      payload.idProjeto || "",
      logi.totalRefeicoes || 0,
      logi.totalNoites || 0,
      logi.totalViagens || 0,
      logi.totalKmCalculado || 0,
      payload.nomeOrcamento || ""
    ]);
    
    // 2. ITEMS SHIELD (Conditional Deletion)
    const itemsDataFull = itemsSheet.getDataRange().getValues();
    for (let i = itemsDataFull.length - 1; i >= 1; i--) { 
      if (itemsDataFull[i][3]) {
         let itemExactPc = getExactId(itemsDataFull[i][3]);
         let rowProjName = String(itemsDataFull[i][1]).trim(); 
         // ONLY overwrite if it is the EXACT same version
         if (itemExactPc === exactIncomingPc && exactIncomingPc !== "" && rowProjName === safeProjMatch) { 
             itemsSheet.deleteRow(i + 1); 
         }
      }
    }
    
    let maxItemsCols = itemsSheet.getMaxColumns();
    if (maxItemsCols < 20) { 
        itemsSheet.insertColumnsAfter(maxItemsCols, 20 - maxItemsCols); 
    }
    if (itemsSheet.getLastColumn() < 20 || !itemsSheet.getRange(1, 20).getValue()) {
        itemsSheet.getRange(1, 20).setValue("Artigo");
    }

    let rowsToAppend = [];
    let quoteActivitiesList = [];
    let emailLines = [];
    const ativSheet = crmSs.getSheetByName("DB-Atividades");
    const ativList = ativSheet ? ativSheet.getDataRange().getValues() : [];

    payload.linhas.forEach(linha => {
        rowsToAppend.push([
            payload.cliente, payload.projeto, payload.diretor, pcNumber, payload.zona, 
            payload.betonagens || "", payload.tee, payload.teo, payload.totalTempo, 
            payload.foraDistrito ? "Sim" : "Não", payload.workType, linha.atividade, linha.unidade, 
            linha.qtd, linha.notas, linha.ferc, linha.desc, linha.tempo, linha.elemento,
            linha.artigo || ""
        ]);
        const match = ativList.find(r => String(r[1]).trim() === linha.atividade);
        emailLines.push({ activity: linha.atividade, ref: match ? match[0].toString() : "", desc: match ? match[2].toString() : linha.atividade, unit: linha.unidade, qty: linha.qtd, notes: linha.notas, ferc: linha.ferc, discount: linha.desc, artigo: linha.artigo || "" });
        quoteActivitiesList.push(linha.atividade.toLowerCase());
    });
    
    if (rowsToAppend.length > 0) itemsSheet.getRange(itemsSheet.getLastRow() + 1, 1, rowsToAppend.length, rowsToAppend[0].length).setValues(rowsToAppend);

    let clSheet = crmSs.getSheetByName("DB-Checklist_Obras");
    if (!clSheet) {
        clSheet = crmSs.insertSheet("DB-Checklist_Obras");
        clSheet.appendRow(["ID_Check_List", "Nome do Projeto", "Check List Number", "Tipo Obra", "Encarregado", "Oficial", "Data Inicio", "Data Fim", "Croquis URL", "Agua", "Eletricidade", "Trifasica", "Necessita_Acessos", "Equipamento_Acesso", "Armazenamento", "Patologias", "Qualidade_Betao", "Data_Inicio_Prevista", "Data_Envio_Materiais", "Croquis_Planeado", "Data_Croquis", "Nivel_Freatico", "Profundidade_NF", "Cofragem", "Estado_Escavacao", "Inicio_Muros", "Bolhas", "Tijes", "Perc_Restauracao", "Superficie_Livre", "Servico_Previo_Obra", "Pontos_S_Resultado_Max", "Interferencia_Equipas", "Zonas_Demarcadas_Croqui", "Metragem_Acordo", "Materiais_Programados"]);
    }
    
    // 3. CHECKLIST SHIELD (Conditional Deletion)
    const clData = clSheet.getDataRange().getValues();
    for (let i = clData.length - 1; i >= 1; i--) { 
      let clExactPc = getExactId(clData[i][2]);
      let rowProjName = String(clData[i][1]).trim(); 
      if (clExactPc === exactIncomingPc && exactIncomingPc !== "" && rowProjName === safeProjMatch) { 
          clSheet.deleteRow(i + 1); 
      } 
    }

    const projectFolder = getProjectFolder(null, payload.projeto);

    let croquisUrl = "";
    if (payload.croquisBase64 && payload.croquisBase64.includes("base64,")) {
      try {
        const decodedImg = Utilities.base64Decode(payload.croquisBase64.split(',')[1]);
        const blob = Utilities.newBlob(decodedImg, 'image/png', `Croquis_V1_${pcNumber.split(' ')[0]}.png`);
        croquisUrl = projectFolder.createFile(blob).getUrl(); 
      } catch(e) {}
    }

    if (payload.fotos && payload.fotos.length > 0) {
      let fotosFolder; 
      const fotoSearch = projectFolder.searchFolders(`title = 'Fotos Terreno'`);
      if (fotoSearch.hasNext()) { fotosFolder = fotoSearch.next(); } 
      else { fotosFolder = projectFolder.createFolder('Fotos Terreno'); }
      
      payload.fotos.forEach((fotoB64, index) => {
         try {
           const splitBase = fotoB64.split(','); 
           const type = splitBase[0].split(';')[0].replace('data:', '');
           const byteCharacters = Utilities.base64Decode(splitBase[1]);
           const blob = Utilities.newBlob(byteCharacters, type, `Visita_${pcNumber.split(' ')[0]}_${index+1}.jpg`);
           fotosFolder.createFile(blob);
         } catch(e){}
      });
    }
    
    const clId = "CL-" + new Date().getTime();
    clSheet.appendRow([
      clId, payload.projeto, pcNumber, payload.workType, "Pendente", "Pendente", "", "", croquisUrl,
      payload.cl.agua || "", payload.cl.eletricidade || "", payload.cl.trifasica || "", 
      payload.cl.acessos || "", payload.cl.acessos_eq || "", payload.cl.armazem || "", 
      payload.cl.patologias || "", payload.cl.betao || "", payload.cl.data_inic || "", 
      payload.cl.data_mat || "", payload.cl.croq_plan || "", payload.cl.data_croq || "",
      payload.cl.nf || "", payload.cl.prof || "", payload.cl.cof || "", payload.cl.escav || "", 
      payload.cl.muros || "", payload.cl.bolhas || "", payload.cl.tijes || "", payload.cl.perc || "",
      payload.cl.sup_livre || "", payload.cl.serv_prev || "", payload.cl.pontos_max || "", 
      payload.cl.interf || "", payload.cl.zonas_demarc || "", payload.cl.metragem || "", payload.cl.mat_prog || ""
    ]);

    try {
      let newKanbanStatus = "Em Estudo orçamental"; 
      if (payload.status === "Aprovada - Enviada ao Cliente") newKanbanStatus = "Enviadas"; 
      else if (payload.status === "Pendente Aprovação") newKanbanStatus = "Em Aprovação Interna";
      else if (payload.status === "Em Revisão") newKanbanStatus = "Em Revisão"; 
      else if (payload.status === "Rascunho" || !payload.status) newKanbanStatus = "Em Estudo orçamental";
      else if (payload.status === "Aprovado (Técnico)") newKanbanStatus = "Aprovados"; 

      let projPrioridade = "P2";
      let projDataContacto = "";
      let projUrgente = false;
      let projSuspenso = false;
      let realLocalidade = payload.zona || "";
      let realMapsUrl = "";

      try {
          const projSheet = crmSs.getSheetByName("DB-Projetos");
          if (projSheet) {
             const projData = projSheet.getDataRange().getValues();
             for(let p = 1; p < projData.length; p++) {
                if (projData[p][1] === payload.projeto || projData[p][0] === payload.projeto) {
                    realLocalidade = projData[p][4] || projData[p][3] || realLocalidade; 
                    projPrioridade = projData[p][17] || "P2"; 
                    projDataContacto = projData[p][25] || ""; 
                    projUrgente = projData[p][26] === true || String(projData[p][26]).toUpperCase() === "TRUE";
                    projSuspenso = projData[p][27] === true || String(projData[p][27]).toUpperCase() === "TRUE";
                    realMapsUrl = projData[p][23] || ""; 
                    if (!realMapsUrl && projData[p][21] && projData[p][22]) {
                        realMapsUrl = "https://www.google.com/maps/search/?api=1&query=" + projData[p][21] + "," + projData[p][22];
                    }
                    projSheet.getRange(p + 1, 25).setValue(newKanbanStatus);
                    break;
                }
             }
          }
      } catch(e) {
          throw new Error("Erro ao ler DB-Projetos: " + e.message);
      }
      
      let combinedLocation = realLocalidade;
      if (realMapsUrl && realMapsUrl !== "") {
          combinedLocation = realLocalidade + "|||" + realMapsUrl;
      }

      const PIPELINE_ID = typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
      const pipeSs = SpreadsheetApp.openById(PIPELINE_ID);
      const pipeSheet = pipeSs.getSheetByName("Pipeline"); 
      
      if (!pipeSheet) throw new Error("Aba 'Pipeline' não encontrada no ID especificado.");

      const maxCols = pipeSheet.getMaxColumns();
      if (maxCols < 22) {
          pipeSheet.insertColumnsAfter(maxCols, 22 - maxCols);
      }

      const pipeData = pipeSheet.getDataRange().getValues();
      let foundInPipeline = false;

      // PIPELINE Logic remains family-based so cards update naturally
      for (let i = 1; i < pipeData.length; i++) {
        let rowPcFull = String(pipeData[i][4]).trim(); 
        let rowBasePc = getOptionFamilyId(rowPcFull);
        let currentKanbanStatus = String(pipeData[i][8]).trim(); 
        let rowProjName = String(pipeData[i][5]).trim(); 
        
        if (rowBasePc === baseIncomingPc && baseIncomingPc !== "" && rowProjName === safeProjMatch) {
           pipeSheet.getRange(i + 1, 5).setValue(pcNumber); 
           pipeSheet.getRange(i + 1, 10).setValue(totalValue); 
           pipeSheet.getRange(i + 1, 7).setValue(combinedLocation); 
           pipeSheet.getRange(i + 1, 14).setValue(projPrioridade);
           pipeSheet.getRange(i + 1, 15).setValue(projDataContacto);
           pipeSheet.getRange(i + 1, 19).setValue(projUrgente);
           pipeSheet.getRange(i + 1, 20).setValue(projSuspenso);
           
           pipeSheet.getRange(i + 1, 22).setValue(payload.idProjeto || "");
           
           const protectedStatuses = ["Eminentes", "Aprovadas", "Adjudicadas", "Caducadas", "Rejeitadas"];
           if (!protectedStatuses.includes(currentKanbanStatus) || newKanbanStatus === "Enviadas") {
               pipeSheet.getRange(i + 1, 9).setValue(newKanbanStatus); 
           }
           foundInPipeline = true;
           break;
        }
      }
      
      if (!foundInPipeline) {
        const now = new Date();
        const ano = now.getFullYear();
        const dia = Utilities.formatDate(now, "Europe/Lisbon", "dd/MM/yyyy");
        
        let newRowData = new Array(22).fill("");
        newRowData[0] = ano;
        newRowData[1] = dia;
        newRowData[2] = "Comercial";
        newRowData[3] = payload.cliente || payload.contacto || "";
        newRowData[4] = pcNumber;
        newRowData[5] = payload.projeto || payload.project || "";
        newRowData[6] = combinedLocation; 
        newRowData[8] = newKanbanStatus; 
        newRowData[9] = totalValue;
        newRowData[13] = projPrioridade; 
        newRowData[14] = projDataContacto; 
        newRowData[18] = projUrgente; 
        newRowData[19] = projSuspenso; 
        newRowData[21] = payload.idProjeto || ""; 
        
        pipeSheet.insertRowBefore(2);
        pipeSheet.getRange(2, 1, 1, newRowData.length).setValues([newRowData]);
      }
      SpreadsheetApp.flush(); 

    } catch(pipeErr) {
        throw new Error("⚠️ FALHA NO PIPELINE: " + pipeErr.message);
    }

    return { success: true, pcNumber: pcNumber };
  } catch(err) { 
    return { success: false, message: err.message }; 
  }
}

// =========================================================
// 11. KANBAN PIPELINE ENGINE & ADJUDICATION FACTORY
// =========================================================

// =========================================================
// 🔄 ADJUDICADAS PIPELINE <-> FINANCEIRO RECONCILIATION ENGINE
// =========================================================

function normSyncText_(str) {
  if (!str) return "";
  return String(str).normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
}

function extractPcBaseSync_(val) {
  if (!val) return "";
  return String(val).trim().split(" - ")[0].trim();
}

function extractPcDigitsSync_(val) {
  if (!val) return "";
  let s = extractPcBaseSync_(val).split(".")[0].split("_")[0].trim();
  s = s.replace(/\s+[vV]\d+.*$/i, "").replace(/-[vV]\d+.*$/i, "").trim();
  return s.replace(/[^0-9]/g, "");
}

function isCorruptedAppAdjRow_(row) {
  if (!row) return false;
  const colB = String(row[1] || "").trim();
  const colK = String(row[10] || "").trim();
  const colV = String(row[21] || "").trim();
  return colB === "Público" || colK === "Normal" || colV === "Desconhecido";
}

function buildUniqueObraNoSync_(pcBase, usedObraIdsLower) {
  let cleanPc = extractPcBaseSync_(pcBase);
  let rootPart = cleanPc.split(".")[0].trim();
  let candidate = "";
  if (/^OBR/i.test(rootPart)) {
    candidate = rootPart.toUpperCase();
  } else if (/^PC-?/i.test(rootPart)) {
    candidate = rootPart.replace(/^PC-?/i, "OBRA-").toUpperCase();
  } else if (/^O-?/i.test(rootPart)) {
    candidate = rootPart.replace(/^O-?/i, "OBRA-").toUpperCase();
  } else if (rootPart) {
    candidate = "OBRA-" + rootPart.toUpperCase();
  } else {
    candidate = "OBRA-" + String(new Date().getTime()).slice(-6);
  }

  let finalId = candidate;
  if (usedObraIdsLower && usedObraIdsLower.has(finalId.toLowerCase())) {
    // Try keeping revision suffix if present (e.g. PC-26593.02 -> OBRA-26593.02)
    let fullCandidate = cleanPc ? cleanPc.replace(/^(PC|O)-?/i, "OBRA-").toUpperCase() : "";
    if (fullCandidate && !usedObraIdsLower.has(fullCandidate.toLowerCase())) {
      finalId = fullCandidate;
    } else {
      let suffix = 2;
      while (usedObraIdsLower.has((candidate + "-" + suffix).toLowerCase())) {
        suffix++;
      }
      finalId = candidate + "-" + suffix;
    }
  }
  if (usedObraIdsLower) usedObraIdsLower.add(finalId.toLowerCase());
  return finalId;
}

/**
 * Synchronizes a status transition in Financial / Obras back to all matching rows in Comercial Pipeline.
 */
function syncObraStatusToComercialPipeline(pcBase, projectName, novoEstado) {
  try {
    const pipeId = typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
    const pipeSs = SpreadsheetApp.openById(pipeId);
    const pipeSheet = pipeSs.getSheetByName("Pipeline");
    if (!pipeSheet) return;

    const pipeData = pipeSheet.getDataRange().getValues();
    const cleanPc = extractPcBaseSync_(pcBase).toLowerCase();
    const cleanDigits = extractPcDigitsSync_(pcBase);
    const cleanProj = normSyncText_(projectName);
    const now = new Date();

    const postAdjStatesLower = new Set([
      "adjudicadas", "adjudicada", "ganha", "auto inicial",
      "proposta auto", "fatura inicial", "enviado a produção", "enviado a producao",
      "em preparação", "em preparacao", "em produção", "em producao", "planeado",
      "em execução", "em execucao", "termo entrega p/ executar", "termo entrega enviado",
      "termo entrega assinado", "auto por enviar", "auto por aprovar", "admin - termo de entrega",
      "auto cliente", "faturas por emitir", "faturas enviadas", "faturado - aguarda pagamento",
      "faturas vencidas", "faturado - vencido", "pago", "terminada", "terminadas",
      "concluída", "concluida", "autos e entregas"
    ]);

    for (let i = 1; i < pipeData.length; i++) {
      let rowPcFull = String(pipeData[i][4] || "").trim();
      if (!rowPcFull) continue;
      let rowPcBase = extractPcBaseSync_(rowPcFull).toLowerCase();
      let rowDigits = extractPcDigitsSync_(rowPcBase);
      let rowProj = normSyncText_(pipeData[i][5]);
      let rowEst = String(pipeData[i][8] || "").trim();
      let rowEstLower = rowEst.toLowerCase();

      let pcMatch = (cleanPc && cleanPc !== "manual/legado" && (rowPcBase === cleanPc || rowPcFull.toLowerCase().includes(cleanPc))) ||
                    (cleanDigits.length >= 4 && rowDigits === cleanDigits);
      let projAdjMatch = (cleanProj.length >= 3 && rowProj === cleanProj && postAdjStatesLower.has(rowEstLower));

      if (pcMatch || projAdjMatch) {
        if (rowEst !== novoEstado) {
          pipeSheet.getRange(i + 1, 9).clearDataValidations();
          pipeSheet.getRange(i + 1, 9).setValue(novoEstado);
          pipeSheet.getRange(i + 1, 17).setValue(now);
        }
      }
    }
  } catch (err) {
    console.warn("Aviso em syncObraStatusToComercialPipeline: " + err.message);
  }
}

/**
 * Ensures 1-to-1 alignment between Comercial Pipeline "Adjudicadas" and Financial Pipeline "1. Adjudicadas" (DB-Obras).
 * - On first run (SYNC_ADJUDICADAS_28_V1 !== "DONE"): treats the curated Comercial Adjudicadas column as authoritative,
 *   normalizing legacy statuses in Pipeline, repairing corrupted processAdjudicationFromApp rows in DB-Obras, creating
 *   any missing DB-Obras rows, and removing orphan DB-Obras "Adjudicadas" cards (like Concretecare Armazem Novo).
 * - On subsequent runs: performs fast self-healing so both Adjudicadas columns always match 1-to-1.
 */
function syncAdjudicadasComercialToFinanceiro(forceAuthoritativeFromComercial) {
  const lock = LockService.getScriptLock();
  let gotLock = false;
  try {
    gotLock = lock.tryLock(15000);
    if (!gotLock) return { skipped: true };

    const props = PropertiesService.getScriptProperties();
    const SYNC_FLAG_KEY = "SYNC_ADJUDICADAS_28_V1";
    const isBaselineRun = Boolean(forceAuthoritativeFromComercial) || (props.getProperty(SYNC_FLAG_KEY) !== "DONE");

    const pipeId = typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
    const dbId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";

    const ssPipe = SpreadsheetApp.openById(pipeId);
    const pipeSheet = ssPipe.getSheetByName("Pipeline");
    const ssMain = SpreadsheetApp.openById(dbId);
    const obrasSheet = ssMain.getSheetByName("DB-Obras");
    if (!pipeSheet || !obrasSheet) return { success: false };

    const pipeLastRow = pipeSheet.getLastRow();
    const pipeLastCol = Math.max(pipeSheet.getLastColumn(), 22);
    const pipeData = pipeLastRow > 0 ? pipeSheet.getRange(1, 1, pipeLastRow, pipeLastCol).getValues() : [];

    // 0. Optional lookup of project Localidade / Zona / Contact from DB-Projetos
    let projLocMap = {};
    try {
      const projSheet = ssMain.getSheetByName("DB-Projetos") || ssMain.getSheetByName("DB-Processos");
      if (projSheet && projSheet.getLastRow() > 1) {
        const pData = projSheet.getDataRange().getValues();
        for (let p = 1; p < pData.length; p++) {
          let pId = String(pData[p][0] || "").trim();
          let pName = normSyncText_(pData[p][1]);
          let pLoc = String(pData[p][4] || "").trim();
          let pDist = String(pData[p][20] || pData[p][5] || "").trim();
          let pZona = String(pData[p][7] || "").trim();
          let cands = [pData[p][2], pData[p][9], pData[p][8], pData[p][5], pData[p][6], pData[p][11], pData[p][13], pData[p][15]];
          let pCli = "";
          for (let c = 0; c < cands.length; c++) {
            let v = String(cands[c] || "").trim();
            let vl = v.toLowerCase();
            if (v && v !== "-" && vl !== "n/d" && vl !== "particular") {
              pCli = v;
              break;
            }
          }
          let info = { loc: pLoc, dist: pDist, zona: pZona, cliente: pCli };
          if (pId) projLocMap[pId.toLowerCase()] = info;
          if (pName) projLocMap[pName] = info;
        }
      }
    } catch (eProj) {}

    // 1. On Baseline Run: capture the exact Comercial "Adjudicadas" cards (including legacy drift states
    //    that were displayed in Comercial Adjudicadas when the user cleaned the board) and normalize to "Adjudicadas".
    const baselineAdjStates = new Set([
      "adjudicadas", "adjudicada", "ganha", "auto inicial", "em execução", "em execucao", "faturas por emitir"
    ]);
    const liveAdjStates = new Set([
      "adjudicadas", "adjudicada", "ganha", "auto inicial"
    ]);
    const targetAdjSet = isBaselineRun ? baselineAdjStates : liveAdjStates;

    const now = new Date();
    const dateFormatted = Utilities.formatDate(now, "Europe/Lisbon", "dd/MM/yyyy HH:mm");

    // Track all Pipeline statuses by PC & Project for orphan resolution
    let pipeStatusByPc = {};
    let pipeStatusByProj = {};

    // Build Master Cards in exact reverse-row order matching getPipelineData() + prepGroupedPipelineData()
    let masterCards = [];
    let masterMap = {};

    for (let i = pipeData.length - 1; i >= 1; i--) {
      let r = pipeData[i];
      let pcFull = String(r[4] || "").trim();
      if (!pcFull) continue;

      let pcBase = extractPcBaseSync_(pcFull);
      let pcDigits = extractPcDigitsSync_(pcBase);
      let cliente = String(r[3] || "").trim();
      let projeto = String(r[5] || "").trim();
      let projNorm = normSyncText_(projeto);
      let zona = String(r[6] || "").trim();
      let localidade = String(r[7] || "").trim();
      let rawEstado = String(r[8] || "").trim();
      let rawEstadoLower = rawEstado.toLowerCase();
      let valor = parseFloat(r[9]) || 0;
      let idProjeto = r.length > 21 ? String(r[21] || "").trim() : "";

      if (pcBase && !pipeStatusByPc[pcBase.toLowerCase()]) pipeStatusByPc[pcBase.toLowerCase()] = rawEstado;
      if (pcDigits.length >= 4 && !pipeStatusByPc["d:" + pcDigits]) pipeStatusByPc["d:" + pcDigits] = rawEstado;
      if (projNorm && !pipeStatusByProj[projNorm]) pipeStatusByProj[projNorm] = rawEstado;

      if (targetAdjSet.has(rawEstadoLower)) {
        // Normalize Pipeline sheet status to exact "Adjudicadas" if it was a legacy/drift variant
        if (rawEstado !== "Adjudicadas") {
          pipeSheet.getRange(i + 1, 9).clearDataValidations();
          pipeSheet.getRange(i + 1, 9).setValue("Adjudicadas");
          pipeData[i][8] = "Adjudicadas";
        }

        let groupKey = "Adjudicadas_" + (projNorm || pcBase.toLowerCase());
        if (!masterMap[groupKey]) {
          masterMap[groupKey] = {
            groupKey: groupKey,
            projeto: projeto || pcBase,
            projNorm: projNorm,
            cliente: cliente,
            primaryPc: pcBase,
            maxValor: valor,
            idProjeto: idProjeto,
            zona: zona,
            localidade: localidade,
            allPcBases: pcBase ? [pcBase.toLowerCase()] : [],
            allPcDigits: pcDigits.length >= 4 ? [pcDigits] : [],
            pipeRows: [i + 1]
          };
          masterCards.push(masterMap[groupKey]);
        } else {
          let m = masterMap[groupKey];
          m.pipeRows.push(i + 1);
          if (pcBase && !m.allPcBases.includes(pcBase.toLowerCase())) m.allPcBases.push(pcBase.toLowerCase());
          if (pcDigits.length >= 4 && !m.allPcDigits.includes(pcDigits)) m.allPcDigits.push(pcDigits);
          if (valor > m.maxValor) {
            m.maxValor = valor;
            if (cliente) m.cliente = cliente;
            if (pcBase) m.primaryPc = pcBase;
          }
          if (!m.idProjeto && idProjeto) m.idProjeto = idProjeto;
          if (!m.zona && zona) m.zona = zona;
          if (!m.localidade && localidade) m.localidade = localidade;
        }
      }
    }

    // 2. Read DB-Obras and reconcile
    const obrasLastRow = obrasSheet.getLastRow();
    const obrasLastCol = Math.max(obrasSheet.getLastColumn(), 24);
    const obrasData = obrasLastRow > 0 ? obrasSheet.getRange(1, 1, obrasLastRow, obrasLastCol).getValues() : [];

    // Collect existing valid Obra IDs to guarantee uniqueness when generating new ones
    let usedObraIdsLower = new Set();
    for (let k = 1; k < obrasData.length; k++) {
      if (!isCorruptedAppAdjRow_(obrasData[k])) {
        let existingObraNo = String(obrasData[k][5] || "").trim();
        if (existingObraNo && (/^OBR/i.test(existingObraNo) || /^O-/i.test(existingObraNo))) {
          usedObraIdsLower.add(existingObraNo.toLowerCase());
        }
      }
    }

    let claimedObraRowIndices = new Set(); // 0-based index into obrasData
    let newObraRowsToAppend = [];

    const downstreamStatesLower = new Set([
      "proposta auto", "fatura inicial", "enviado a produção", "enviado a producao",
      "em preparação", "em preparacao", "em produção", "em producao", "planeado",
      "em execução", "em execucao", "termo entrega p/ executar", "termo entrega enviado",
      "termo entrega assinado", "auto por enviar", "auto por aprovar", "admin - termo de entrega",
      "auto cliente", "faturas por emitir", "faturas enviadas", "faturado - aguarda pagamento",
      "faturas vencidas", "faturado - vencido", "pago", "terminada", "terminadas",
      "concluída", "concluida", "autos e entregas"
    ]);

    for (let mIdx = 0; mIdx < masterCards.length; mIdx++) {
      let m = masterCards[mIdx];
      let matchedIndices = [];

      // Pass 1: Match by PC Base or 4+ digit PC root
      for (let k = 1; k < obrasData.length; k++) {
        if (claimedObraRowIndices.has(k)) continue;
        let rowUid = String(obrasData[k][0] || "").trim();
        let rowObraNo = String(obrasData[k][5] || "").trim();
        if (rowUid.startsWith("GAR-") || rowObraNo.toUpperCase().endsWith("-GAR")) continue;

        let rowPcBase = extractPcBaseSync_(obrasData[k][4]).toLowerCase();
        let rowDigits = extractPcDigitsSync_(rowPcBase) || (!isCorruptedAppAdjRow_(obrasData[k]) ? extractPcDigitsSync_(rowObraNo) : "");

        let exactPc = rowPcBase && m.allPcBases.includes(rowPcBase);
        let exactDigits = rowDigits.length >= 4 && m.allPcDigits.includes(rowDigits);

        if (exactPc || exactDigits) {
          matchedIndices.push(k);
        }
      }

      // Pass 2: Fallback match by ID_Processo (PRJ-) or exact Project Name
      if (matchedIndices.length === 0) {
        for (let k = 1; k < obrasData.length; k++) {
          if (claimedObraRowIndices.has(k)) continue;
          let rowUid = String(obrasData[k][0] || "").trim();
          let rowObraNo = String(obrasData[k][5] || "").trim();
          if (rowUid.startsWith("GAR-") || rowObraNo.toUpperCase().endsWith("-GAR")) continue;

          let corrupted = isCorruptedAppAdjRow_(obrasData[k]);
          let rowProc = !corrupted ? String(obrasData[k][1] || "").trim() : "";
          let rowProjNorm = normSyncText_(corrupted ? obrasData[k][2] : obrasData[k][3]);
          let rowAltProjNorm = normSyncText_(obrasData[k][3]);
          let rowPcBase = extractPcBaseSync_(obrasData[k][4]).toLowerCase();
          let rowDigits = extractPcDigitsSync_(rowPcBase);
          let rowEstLower = String(obrasData[k][20] || "").trim().toLowerCase();

          let prjIdMatch = m.idProjeto && rowProc && m.idProjeto.toLowerCase() === rowProc.toLowerCase();
          let nameMatch = m.projNorm.length >= 3 && (rowProjNorm === m.projNorm || rowAltProjNorm === m.projNorm);

          if (prjIdMatch || nameMatch) {
            // Do not hijack an older finished/unrelated PC row unless PC is empty/legacy or already in Adjudicadas/corrupted
            let hasConflictingPc = rowDigits.length >= 4 && m.allPcDigits.length > 0 && !m.allPcDigits.includes(rowDigits);
            let isFinishedOrActive = ["concluída", "concluida", "terminada", "pago", "em execução", "em execucao"].includes(rowEstLower);
            if (hasConflictingPc && isFinishedOrActive && !isBaselineRun) continue;
            if (hasConflictingPc && ["concluída", "concluida", "terminada", "pago"].includes(rowEstLower)) continue;

            matchedIndices.push(k);
          }
        }
      }

      if (matchedIndices.length > 0) {
        // Prefer row already in "Adjudicadas" or with valid OBRA- ID
        matchedIndices.sort((a, b) => {
          let aAdj = String(obrasData[a][20] || "").trim().toLowerCase() === "adjudicadas" ? 0 : 1;
          let bAdj = String(obrasData[b][20] || "").trim().toLowerCase() === "adjudicadas" ? 0 : 1;
          if (aAdj !== bAdj) return aAdj - bAdj;
          let aCorrupt = isCorruptedAppAdjRow_(obrasData[a]) ? 1 : 0;
          let bCorrupt = isCorruptedAppAdjRow_(obrasData[b]) ? 1 : 0;
          return aCorrupt - bCorrupt;
        });

        let primaryIdx = matchedIndices[0];
        claimedObraRowIndices.add(primaryIdx);

        // Archive any duplicate DB-Obras rows that matched the same Master Card
        for (let d = 1; d < matchedIndices.length; d++) {
          let dupIdx = matchedIndices[d];
          claimedObraRowIndices.add(dupIdx);
          let dupEstLower = String(obrasData[dupIdx][20] || "").trim().toLowerCase();
          if (dupEstLower === "adjudicadas" || dupEstLower === "adjudicada" || dupEstLower === "auto inicial" || isCorruptedAppAdjRow_(obrasData[dupIdx])) {
            obrasSheet.getRange(dupIdx + 1, 21).clearDataValidations();
            obrasSheet.getRange(dupIdx + 1, 21).setValue("Duplicado Arquivado");
            obrasData[dupIdx][20] = "Duplicado Arquivado";
          }
        }

        let row = obrasData[primaryIdx].slice(0, 24);
        while (row.length < 24) row.push("");

        let wasCorrupted = isCorruptedAppAdjRow_(row);
        let rowEst = String(row[20] || "").trim();
        let rowEstLower = rowEst.toLowerCase();

        // Live-run check: if NOT baseline run and NOT a corrupted row, and Financial already moved this Obra downstream,
        // propagate the Financial status to Pipeline instead of pulling it backward to Adjudicadas!
        if (!isBaselineRun && !wasCorrupted && downstreamStatesLower.has(rowEstLower)) {
          m.pipeRows.forEach(pRowNum => {
            pipeSheet.getRange(pRowNum, 9).clearDataValidations();
            pipeSheet.getRange(pRowNum, 9).setValue(rowEst);
          });
          continue;
        }

        let rowChanged = false;
        let locInfo = (m.idProjeto && projLocMap[m.idProjeto.toLowerCase()]) || (m.projNorm && projLocMap[m.projNorm]) || {};

        if (wasCorrupted) {
          let corruptLoc = String(row[5] || "").trim();
          let corruptDate = (row[19] instanceof Date && !isNaN(row[19].getTime()))
            ? Utilities.formatDate(row[19], "Europe/Lisbon", "dd/MM/yyyy HH:mm")
            : dateFormatted;
          let genObraNo = buildUniqueObraNoSync_(m.primaryPc || row[4], usedObraIdsLower);

          row[0] = String(row[0] || "").trim() || ("OBR-" + now.getTime() + "-" + mIdx);
          row[1] = m.idProjeto || "";
          row[2] = m.cliente || locInfo.cliente || String(row[3] || "").trim();
          row[3] = m.projeto || String(row[2] || "").trim();
          row[4] = m.primaryPc || extractPcBaseSync_(row[4]);
          row[5] = genObraNo;
          row[6] = m.zona || locInfo.zona || "";
          row[7] = locInfo.dist || "";
          row[8] = m.localidade || (corruptLoc !== "N/D" ? corruptLoc : "") || locInfo.loc || "";
          row[9] = corruptDate;
          row[10] = "Aguardando Preparação";
          row[11] = "Pendente Assignação";
          row[12] = "Pend. Empresa";
          row[19] = "0%";
          row[20] = "Adjudicadas";
          row[21] = "";
          rowChanged = true;
        } else {
          // Ensure essential fields (Cliente, Projeto, PC Ref, Obra No) are populated cleanly
          let curCliVal = String(row[2] || "").trim();
          if ((!curCliVal || curCliVal === "-" || curCliVal.toLowerCase() === "particular") && (m.cliente || locInfo.cliente)) {
            row[2] = m.cliente || locInfo.cliente;
            rowChanged = true;
          }
          if (!String(row[3] || "").trim() && m.projeto) { row[3] = m.projeto; rowChanged = true; }
          if ((!String(row[4] || "").trim() || String(row[4]).trim() === "MANUAL/LEGADO") && m.primaryPc) {
            row[4] = m.primaryPc;
            rowChanged = true;
          }
          let curObraId = String(row[5] || "").trim();
          if (!curObraId || (!/^OBR/i.test(curObraId) && !/^O-/i.test(curObraId) && !/^PC-/i.test(curObraId))) {
            row[5] = buildUniqueObraNoSync_(m.primaryPc || row[4], usedObraIdsLower);
            rowChanged = true;
          }
          if (row[19] instanceof Date) {
            row[19] = "0%";
            rowChanged = true;
          }
          if (rowEst !== "Adjudicadas") {
            row[20] = "Adjudicadas";
            rowChanged = true;
          }
        }

        if (rowChanged) {
          obrasSheet.getRange(primaryIdx + 1, 20, 1, 2).clearDataValidations();
          obrasSheet.getRange(primaryIdx + 1, 1, 1, 24).setValues([row]);
          obrasData[primaryIdx] = row;
        }
      } else {
        // Create brand-new clean 24-column row in DB-Obras for this Comercial Adjudicadas Master Card
        let locInfo = (m.idProjeto && projLocMap[m.idProjeto.toLowerCase()]) || (m.projNorm && projLocMap[m.projNorm]) || {};
        let newObraNo = buildUniqueObraNoSync_(m.primaryPc, usedObraIdsLower);
        let uniqueId = "OBR-" + (now.getTime() + mIdx);

        newObraRowsToAppend.push([
          uniqueId,                                      // 1: ID_Obra
          m.idProjeto || "",                             // 2: ID_Processo
          m.cliente || locInfo.cliente || "-",           // 3: Cliente
          m.projeto || m.primaryPc,                      // 4: Nome do Projeto
          m.primaryPc || "",                             // 5: PC Referência
          newObraNo,                                     // 6: Obra No
          m.zona || locInfo.zona || "",                  // 7: Zona
          locInfo.dist || "",                            // 8: Distrito
          m.localidade || locInfo.loc || "",             // 9: Localidade
          dateFormatted,                                 // 10: Data Adjudicação
          "Aguardando Preparação",                       // 11: Estado Logística
          "Pendente Assignação",                         // 12: Estado Planeamento
          "Pend. Empresa",                               // 13: Estado SISO
          "",                                            // 14: Encarregado
          "",                                            // 15: Oficial
          "",                                            // 16: Prev Inicio
          "",                                            // 17: Data Inicio
          "",                                            // 18: Prev Conclusão
          "",                                            // 19: Data Conclusão
          "0%",                                          // 20: % Progresso
          "Adjudicadas",                                 // 21: Estado
          "",                                            // 22: GPS Obra
          "",                                            // 23: Observações
          ""                                             // 24: Link Termo Entrega
        ]);
      }
    }

    // 3. Batch-append any newly created DB-Obras rows
    if (newObraRowsToAppend.length > 0) {
      const appendStartRow = obrasSheet.getLastRow() + 1;
      obrasSheet.getRange(appendStartRow, 20, newObraRowsToAppend.length, 2).clearDataValidations();
      obrasSheet.getRange(appendStartRow, 1, newObraRowsToAppend.length, 24).setValues(newObraRowsToAppend);
    }

    // 4. Clean up ANY unclaimed DB-Obras row that currently sits in "Adjudicadas" / "Adjudicada" / "Auto Inicial"
    //    (e.g., "Concretecare Armazem Novo" or removed/rejected cards) + repair any remaining corrupted rows
    for (let k = 1; k < obrasData.length; k++) {
      if (claimedObraRowIndices.has(k)) continue;

      let row = obrasData[k];
      let rowEst = String(row[20] || "").trim();
      let rowEstLower = rowEst.toLowerCase();
      let wasCorrupted = isCorruptedAppAdjRow_(row);
      let isInAdminAdjudicadas = (rowEstLower === "adjudicadas" || rowEstLower === "adjudicada" || rowEstLower === "auto inicial");

      if (isInAdminAdjudicadas || wasCorrupted) {
        let rowPcBase = extractPcBaseSync_(row[4]).toLowerCase();
        let rowDigits = extractPcDigitsSync_(rowPcBase);
        let rowProjNorm = normSyncText_(wasCorrupted ? row[2] : row[3]);

        let pipeEst = (rowPcBase && pipeStatusByPc[rowPcBase]) ||
                      (rowDigits.length >= 4 && pipeStatusByPc["d:" + rowDigits]) ||
                      (rowProjNorm && pipeStatusByProj[rowProjNorm]) || "";
        let pipeEstLower = String(pipeEst || "").trim().toLowerCase();

        let resolvedEst = "Removida do Pipeline";
        if (pipeEstLower.includes("conclu") || pipeEstLower.includes("terminad") || pipeEstLower === "pago") {
          resolvedEst = "Concluída";
        } else if (!isInAdminAdjudicadas && downstreamStatesLower.has(pipeEstLower)) {
          resolvedEst = pipeEst;
        }

        if (wasCorrupted) {
          let fixedRow = row.slice(0, 24);
          while (fixedRow.length < 24) fixedRow.push("");
          let corruptLoc = String(fixedRow[5] || "").trim();
          let corruptDate = (fixedRow[19] instanceof Date && !isNaN(fixedRow[19].getTime()))
            ? Utilities.formatDate(fixedRow[19], "Europe/Lisbon", "dd/MM/yyyy HH:mm")
            : dateFormatted;
          let swappedClient = String(fixedRow[3] || "").trim();
          let swappedProj = String(fixedRow[2] || "").trim();
          fixedRow[1] = "";
          fixedRow[2] = swappedClient;
          fixedRow[3] = swappedProj;
          fixedRow[5] = buildUniqueObraNoSync_(fixedRow[4], usedObraIdsLower);
          fixedRow[8] = corruptLoc !== "N/D" ? corruptLoc : "";
          fixedRow[9] = corruptDate;
          fixedRow[10] = "Aguardando Preparação";
          fixedRow[11] = "Pendente Assignação";
          fixedRow[12] = "Pend. Empresa";
          fixedRow[19] = "0%";
          fixedRow[20] = resolvedEst;
          fixedRow[21] = "";
          obrasSheet.getRange(k + 1, 20, 1, 2).clearDataValidations();
          obrasSheet.getRange(k + 1, 1, 1, 24).setValues([fixedRow]);
        } else {
          obrasSheet.getRange(k + 1, 21).clearDataValidations();
          obrasSheet.getRange(k + 1, 21).setValue(resolvedEst);
        }
      }
    }

    if (isBaselineRun) {
      props.setProperty(SYNC_FLAG_KEY, "DONE");
    }
    try { CacheService.getScriptCache().remove("obras_data"); } catch (ce) {}
    SpreadsheetApp.flush();

    return { success: true, matchedCount: masterCards.length, createdCount: newObraRowsToAppend.length };
  } catch (err) {
    console.error("Erro em syncAdjudicadasComercialToFinanceiro: " + err.message);
    return { success: false, message: err.message };
  } finally {
    if (gotLock) lock.releaseLock();
  }
}

function getPipelineData() {
  try {
    // Ensure one-time baseline alignment has executed so Pipeline & DB-Obras Adjudicadas match 1-to-1
    try {
      if (PropertiesService.getScriptProperties().getProperty("SYNC_ADJUDICADAS_28_V1") !== "DONE") {
        syncAdjudicadasComercialToFinanceiro(true);
      }
    } catch (syncErr) {}

    const ssPipeline = SpreadsheetApp.openById(typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
    const sheet = ssPipeline.getSheetByName("Pipeline");
    if (!sheet) throw new Error("Aba 'Pipeline' não encontrada.");

    // Fetch up to Column V (Column 22) to guarantee we get the new ID Projeto field
    const lastRow = sheet.getLastRow();
    const lastCol = Math.max(sheet.getLastColumn(), 22); 
    const data = lastRow > 0 ? sheet.getRange(1, 1, lastRow, lastCol).getValues() : [];
    
    let cards = [];
    let activeProjects = new Set(); 

    const allowedOrcamentacao = [
      "Não Iniciadas", "Em Estudo orçamental", "Em Revisão", 
      "Em Aprovação Interna", "Aprovados"
    ];
    
    // 🚀 THE CROSS-REFERENCE SHIELD: Find all Obras that are in production
    const ssObras = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheetObras = ssObras.getSheetByName("DB-Obras");
    const dataObras = sheetObras.getDataRange().getValues();
    
    let activeInProductionSet = new Set(); // Stores PC refs that are truly in production (not just adjudicadas)
    let concluidasSet = new Set(); // Stores PC refs that are strictly Concluída/Terminada
    let adjudicadasObrasSet = new Set(); // Protects rows actively in Adjudicadas in DB-Obras
    
    for(let k=1; k<dataObras.length; k++) {
        let opc = String(dataObras[k][4]).trim();
        let opcBase = opc.split(" - ")[0].trim();
        let oproj = String(dataObras[k][3]).trim().toLowerCase();
        let oest = String(dataObras[k][20]).trim().toLowerCase();

        if (oest === "adjudicadas" || oest === "adjudicada" || oest === "auto inicial") {
            if (opc) adjudicadasObrasSet.add(opc);
            if (opcBase) adjudicadasObrasSet.add(opcBase);
            if (oproj) adjudicadasObrasSet.add(oproj);
        }
        
        let inProd = false;
        if (oest && oest !== "adjudicadas" && oest !== "adjudicada" && oest !== "auto inicial" &&
            !oest.includes("removida") && !oest.includes("duplicado") && !oest.includes("cancelada") && !oest.includes("rejeitada")) {
            inProd = true;
        }
        
        if (inProd) {
            if(opc) activeInProductionSet.add(opc);
            if(opcBase) activeInProductionSet.add(opcBase);
            if(oproj) activeInProductionSet.add(oproj);
        }
        
        if(oest.includes("conclu") || oest.includes("terminad") || oest === "pago") {
            if(opc) concluidasSet.add(opc);
            if(opcBase) concluidasSet.add(opcBase);
            if(oproj) concluidasSet.add(oproj);
        }
    }

    const allowedComercial = [
      "A aguardar proposta", "Em Estudo Comercial", "Enviadas", 
      "Eminentes", "Adjudicadas", "Rejeitadas", "Ganha", "Terminada", "Concluída", "Auto Inicial", "Em Preparação", "Em Execução"
    ];

    // Lookup maps for Quote / Proposal Names, Clients & Payment Conditions (from DB-Orcamentos_Valores & DB-Propostas_Valores)
    let orcNamesMap = {};
    let propNamesMap = {};
    let propCondPagMap = {};
    let propClientMap = {};
    try {
      const ssProp = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
      const orcSheet = ssProp.getSheetByName("DB-Orcamentos_Valores");
      if (orcSheet) {
        const orcData = orcSheet.getDataRange().getValues();
        for (let j = 1; j < orcData.length; j++) {
          let rawOrcId = String(orcData[j][0] || "").split(" - ")[0].trim();
          if (!rawOrcId) continue;
          let nOrc = orcData[j].length > 16 ? String(orcData[j][16] || "").trim() : "";
          if (!nOrc && orcData[j][5]) {
            try {
              let pJson = JSON.parse(String(orcData[j][5]));
              nOrc = inferQuoteNameFromParsed(pJson);
            } catch (e) {}
          }
          if (nOrc) {
            orcNamesMap[rawOrcId] = nOrc;
            let parts = rawOrcId.split(".");
            if (parts.length === 4 && rawOrcId.startsWith("O-")) {
              let famId = parts[0] + "." + parts[2];
              if (!orcNamesMap[famId]) orcNamesMap[famId] = nOrc;
            }
          }
        }
      }
      const propSheet = ssProp.getSheetByName("DB-Propostas_Valores");
      var sentProposalsFromDb = [];
      if (propSheet) {
        const propData = propSheet.getDataRange().getValues();
        for (let j = 1; j < propData.length; j++) {
          let rawPropId = String(propData[j][0] || "").split(" - ")[0].trim();
          if (!rawPropId) continue;
          let orcBaseShort = String(propData[j][1] || "").split(" - ")[0].trim();
          let propEstRaw = String(propData[j][4] || "").trim();
          let propEstLow = propEstRaw.toLowerCase();
          let nProp = propData[j].length > 19 ? String(propData[j][19] || "").trim() : "";
          let cPagProp = propData[j].length > 16 ? String(propData[j][16] || "").trim() : "";
          if ((!nProp || !cPagProp) && propData[j][18]) {
            try {
              let pSnap = JSON.parse(String(propData[j][18]));
              if (!nProp) nProp = String(pSnap.nomeProposta || pSnap.nomeOrcamento || pSnap.quoteName || "").trim();
              if (!cPagProp) cPagProp = String(pSnap.condPagamento || "").trim();
            } catch (e) {}
          }
          if (!nProp && orcBaseShort && orcNamesMap[orcBaseShort]) {
            nProp = orcNamesMap[orcBaseShort];
          }
          if (nProp) propNamesMap[rawPropId] = nProp;
          if (cPagProp) propCondPagMap[rawPropId] = cPagProp;
          let cliProp = String(propData[j][5] || "").trim();
          if (cliProp && cliProp !== "-") propClientMap[rawPropId] = cliProp;

          // Collect 2026+ sent proposals so any missing Pipeline cards (e.g. stub-created or multi-lot) are auto-healed into "Enviadas"
          let isSentProp = propEstLow === "aprovada - enviada ao cliente" || propEstLow === "enviadas" || propEstLow === "enviada" || propEstLow === "válidas" || propEstLow === "validas" || propEstLow === "válida" || propEstLow === "valida";
          if (isSentProp && /^PC-2[6-9]/i.test(rawPropId)) {
            sentProposalsFromDb.push({
              pcShort: rawPropId,
              dataCriacao: propData[j][2],
              cliente: String(propData[j][5] || "").trim(),
              projeto: String(propData[j][7] || "").trim(),
              zona: String(propData[j][8] || "").trim(),
              localidade: String(propData[j][10] || "").trim(),
              valor: parseFloat(propData[j][11]) || 0,
              dataMod: propData[j][15],
              idProjeto: propData[j].length > 21 ? String(propData[j][21] || "").trim() : "",
              nomeProposta: nProp,
              condPagamento: cPagProp
            });
          }
        }
      }
    } catch (e) {}

    // 1. FETCH COMMERCIAL CARDS (From Pipeline Sheet)
    let existingPipePcShorts = new Set();
    let healedValidaRows = [];
    for (let i = data.length - 1; i >= 1; i--) {
      let r = data[i];
      let pc = String(r[4] || "").trim();
      let pcBaseKey = pc.split(" - ")[0].trim();
      if (pcBaseKey) existingPipePcShorts.add(pcBaseKey.toLowerCase());
      let projetoName = String(r[5] || "").trim();
      let projLowerKey = projetoName.toLowerCase();
      let rawEstado = String(r[8] || "").trim();
      let rawEstLow = rawEstado.toLowerCase();
      // Auto-heal legacy "Válidas" / "Enviada" status written by older multi-email sends -> canonical "Enviadas"
      if (rawEstLow === "válidas" || rawEstLow === "validas" || rawEstLow === "válida" || rawEstLow === "valida" || rawEstLow === "enviada") {
        rawEstado = "Enviadas";
        healedValidaRows.push(i + 1);
      }
      let pcKey = pc;
      let hasExplicitPc = /^PC-/i.test(pcBaseKey);
      let hasActiveAdjObra = adjudicadasObrasSet.has(pcKey) || adjudicadasObrasSet.has(pcBaseKey) || (!hasExplicitPc && adjudicadasObrasSet.has(projLowerKey));
      let isConcluida = !hasActiveAdjObra && (concluidasSet.has(pcKey) || concluidasSet.has(pcBaseKey) || (!hasExplicitPc && concluidasSet.has(projLowerKey)));
      let inProduction = !hasActiveAdjObra && (activeInProductionSet.has(pcKey) || activeInProductionSet.has(pcBaseKey) || (!hasExplicitPc && activeInProductionSet.has(projLowerKey)));
       
      
      // 🚀 THE FIX: Read the Parent PRJ- ID from Column V (Index 21)
      let idProjeto = r.length > 21 ? String(r[21] || "").trim() : "";

      if (pc !== "") {
        // 🚀 THE SHIELD: Track Active Projects by ID first, fallback to Name for legacy data
        if (idProjeto !== "") {
            activeProjects.add(idProjeto);
        } else {
            activeProjects.add(projetoName.toLowerCase());
        }

        if (allowedComercial.includes(rawEstado) || allowedOrcamentacao.includes(rawEstado) || rawEstado === "Faturas por Emitir") {
          let safeDate = "";
          if (r[14]) {
            try {
              let d = new Date(r[14]);
              if (!isNaN(d.getTime())) safeDate = Utilities.formatDate(d, "GMT", "yyyy-MM-dd");
              else safeDate = String(r[14]).trim(); 
            } catch(e) { safeDate = String(r[14]).trim(); }
          }

          let safeModDate = "";
          if (r[16]) {
            try {
              let md = new Date(r[16]);
              if (!isNaN(md.getTime())) safeModDate = md.toISOString();
              else safeModDate = String(r[16]).trim();
            } catch(e) { safeModDate = String(r[16]).trim(); }
          }

          let isUrgente = (r[18] === true || String(r[18]).trim().toUpperCase() === "TRUE");
          let isSuspenso = (r[19] === true || String(r[19]).trim().toUpperCase() === "TRUE");

          let pcShortKey = pc.split(" - ")[0].trim();
          let altOrcKey = pcShortKey.startsWith("PC-") ? ("O-" + pcShortKey.substring(3)) : pcShortKey;
          let famKey = "";
          let pcParts = altOrcKey.split(".");
          if (pcParts.length === 4 && altOrcKey.startsWith("O-")) {
            famKey = pcParts[0] + "." + pcParts[2];
          }
          let nomeProposta = propNamesMap[pcShortKey] || orcNamesMap[pcShortKey] || orcNamesMap[altOrcKey] || (famKey ? orcNamesMap[famKey] : "") || "";
          let pipeCliente = String(r[3] || "").trim();
          let resolvedCliente = (pcShortKey.startsWith("PC-") && propClientMap[pcShortKey]) ? propClientMap[pcShortKey] : pipeCliente;
          if (pcShortKey.startsWith("PC-") && propClientMap[pcShortKey] && pipeCliente !== propClientMap[pcShortKey]) {
            try { sheet.getRange(i + 1, 4).setValue(propClientMap[pcShortKey]); } catch (eCliSync) {}
          }

          cards.push({
            rowIdx: i + 1, 
            ano: String(r[0] || ""),
            dia: String(r[1] || ""),
            dep: String(r[2] || ""),
            cliente: resolvedCliente,
            pc: pc,
            nomeProposta: nomeProposta,
            nomeOrcamento: nomeProposta,
            projeto: projetoName,
            idProjeto: idProjeto, // 🚀 Expose to Front-End
            zona: String(r[6] || ""),
            localidade: String(r[7] || ""),
            estado: rawEstado, 
            valor: parseFloat(r[9]) || 0,
            interesse: String(r[13] || "").trim(),
            dataContacto: safeDate,
            acao: String(r[15] || "").trim(),
            dataModificacao: safeModDate, 
            comentario: String(r[17] || "").trim(),
            condPagamento: propCondPagMap[pcShortKey] || "",
            isConcluida: isConcluida,
            inProduction: inProduction,
            urgente: isUrgente,   
            suspenso: isSuspenso  
          });
        }
      }
    }

    // 1b. SELF-HEALING: Normalize legacy "Válidas" rows and backfill missing 2026+ sent proposals into Pipeline -> "Enviadas"
    try {
      if (healedValidaRows.length > 0) {
        healedValidaRows.forEach(rNum => {
          sheet.getRange(rNum, 9).clearDataValidations();
          sheet.getRange(rNum, 9).setValue("Enviadas");
        });
      }
      if (typeof sentProposalsFromDb !== "undefined" && sentProposalsFromDb.length > 0) {
        let seenBackfill = new Set();
        let rowsToBackfill = [];
        let nowHeal = new Date();
        sentProposalsFromDb.forEach(sp => {
          let spKey = sp.pcShort.toLowerCase();
          if (existingPipePcShorts.has(spKey) || seenBackfill.has(spKey)) return;
          // Never resurrect proposals already in DB-Obras under this exact PC
          if (adjudicadasObrasSet.has(sp.pcShort) || activeInProductionSet.has(sp.pcShort) || concluidasSet.has(sp.pcShort)) return;
          seenBackfill.add(spKey);
          existingPipePcShorts.add(spKey);

          let dCreated = (sp.dataCriacao instanceof Date && !isNaN(sp.dataCriacao.getTime())) ? sp.dataCriacao : nowHeal;
          let dMod = (sp.dataMod instanceof Date && !isNaN(sp.dataMod.getTime())) ? sp.dataMod : dCreated;
          let displayPc = sp.pcShort + (sp.cliente ? " - " + sp.cliente : "") + (sp.projeto ? " - " + sp.projeto : "");
          let diaStr = Utilities.formatDate(dCreated, "Europe/Lisbon", "dd/MM/yyyy");
          let newPipeRow = [
            dCreated.getFullYear(), diaStr, "Comercial", sp.cliente, displayPc, sp.projeto,
            sp.zona, sp.localidade, "Enviadas", sp.valor, "", "", "", "", "", "", dMod, "", false, false, "", sp.idProjeto
          ];
          rowsToBackfill.push({ rowArr: newPipeRow, sp: sp, displayPc: displayPc, diaStr: diaStr, dCreated: dCreated, dMod: dMod });
        });

        if (rowsToBackfill.length > 0) {
          let startRow = sheet.getLastRow() + 1;
          sheet.getRange(startRow, 1, rowsToBackfill.length, 22).setValues(rowsToBackfill.map(x => x.rowArr));
          rowsToBackfill.forEach((item, idx) => {
            if (item.sp.idProjeto) activeProjects.add(item.sp.idProjeto);
            else if (item.sp.projeto) activeProjects.add(item.sp.projeto.toLowerCase());
            cards.push({
              rowIdx: startRow + idx,
              ano: String(item.dCreated.getFullYear()),
              dia: item.diaStr,
              dep: "Comercial",
              cliente: item.sp.cliente,
              pc: item.displayPc,
              nomeProposta: item.sp.nomeProposta || "",
              nomeOrcamento: item.sp.nomeProposta || "",
              projeto: item.sp.projeto,
              idProjeto: item.sp.idProjeto || "",
              zona: item.sp.zona || "",
              localidade: item.sp.localidade || "",
              estado: "Enviadas",
              valor: item.sp.valor || 0,
              interesse: "",
              dataContacto: "",
              acao: "",
              dataModificacao: item.dMod.toISOString(),
              comentario: "",
              condPagamento: item.sp.condPagamento || "",
              isConcluida: false,
              inProduction: false,
              urgente: false,
              suspenso: false
            });
          });
        }
      }
    } catch (healErr) {
      console.warn("Aviso ao sincronizar propostas enviadas em getPipelineData: " + healErr.message);
    }
    
    // 2. FETCH ENGINEERING CARDS (Ghost Cards from DB-Projetos)
    try {
      const dbIdToUse = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : PIPELINE_DB_ID;
      const ssProjetos = SpreadsheetApp.openById(dbIdToUse);
      const sheetProjetos = ssProjetos.getSheetByName("DB-Projetos");
      
      if (sheetProjetos) {
        const projData = sheetProjetos.getDataRange().getValues();
        for (let j = 1; j < projData.length; j++) {
          let pRow = projData[j];
          let pId = String(pRow[0] || "").trim();
          let pName = String(pRow[1] || "").trim();
          let pStatusKanban = String(pRow[24] || "").trim();

          // 🚀 DOUBLE VERIFICATION: Block Ghost card if EITHER the PRJ- ID or legacy Name is active
          let isAlreadyActive = activeProjects.has(pId) || activeProjects.has(pName.toLowerCase());

          if (pId !== "" && !isAlreadyActive && allowedOrcamentacao.includes(pStatusKanban)) {
            
            let safeCriacaoDate = "";
            if (pRow[25]) {
              try {
                let d = new Date(pRow[25]);
                if (!isNaN(d.getTime())) safeCriacaoDate = Utilities.formatDate(d, "GMT", "yyyy-MM-dd");
                else safeCriacaoDate = String(pRow[25]).trim();
              } catch(e) { safeCriacaoDate = String(pRow[25]).trim(); }
            } else {
              safeCriacaoDate = Utilities.formatDate(new Date(), "GMT", "yyyy-MM-dd");
            }

            let projIsUrgente = (pRow[26] === true || String(pRow[26]).trim().toUpperCase() === "TRUE");
            let projIsSuspenso = (pRow[27] === true || String(pRow[27]).trim().toUpperCase() === "TRUE");

            cards.push({
              rowIdx: "PRJ-" + j,
              ano: new Date().getFullYear().toString(),
              dia: "",
              dep: "",
              cliente: String(pRow[2] || "").trim(),
              pc: pId, 
              projeto: pName,
              idProjeto: pId, // 🚀 Ghost card inherently has the ID
              zona: String(pRow[7] || "").trim(), 
              localidade: String(pRow[4] || "").trim(), 
              estado: pStatusKanban, 
              valor: 0,
              interesse: String(pRow[17] || "P2").trim(), 
              dataContacto: safeCriacaoDate,
              acao: "",
              dataModificacao: "", 
              comentario: "Processo em Fase de Orçamentação",
              urgente: projIsUrgente, 
              suspenso: projIsSuspenso 
            });
          }
        }
      }
    } catch(joinErr) {
      console.log("Aviso: Falha ao juntar processos órfãos: " + joinErr);
    }

    return { success: true, data: cards };
  } catch(err) {
    return { success: false, message: err.message };
  }
}

function updatePipelineCard(payload) {
  // 🔥 Acquire the script lock to prevent concurrency overwrites
  const lock = LockService.getScriptLock();
  
  try {
    lock.waitLock(15000); 

    // 🚀 PHASE 1: ENGINEERING (Ghost Cards from DB-Projetos)
    if (payload.pc.startsWith("PRJ-")) {
        const dbIdToUse = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : PIPELINE_DB_ID;
        const ssProj = SpreadsheetApp.openById(dbIdToUse);
        const sheetProj = ssProj.getSheetByName("DB-Projetos");
        const allDataProj = sheetProj.getRange("A:A").getValues();
        
        let targetRowProj = -1;
        for (let i = 0; i < allDataProj.length; i++) {
            if (String(allDataProj[i][0]).trim() === payload.pc) {
                targetRowProj = i + 1;
                break;
            }
        }
        if (targetRowProj === -1) throw new Error("Projeto Original não encontrado na base de dados.");

        // Atualizar Colunas em DB-Projetos (Strictly saving the new mapped state)
        sheetProj.getRange(targetRowProj, 25).setValue(payload.estado); // Col Y: Kanban Status
        sheetProj.getRange(targetRowProj, 18).setValue(payload.interesse); // Col R: Prioridade
        sheetProj.getRange(targetRowProj, 27).setValue(payload.urgente); // Col AA: Urgente
        sheetProj.getRange(targetRowProj, 28).setValue(payload.suspenso); // Col AB: Suspenso
        
        SpreadsheetApp.flush();
        
        // TODO in Next Step: Automated Bridge -> If estado == "Aprovados", trigger Commercial card creation.
        
        return { success: true, message: "Projeto atualizado com sucesso." };
    }

    // 🚀 PHASE 2: COMMERCIAL (Standard Pipeline Quote Update)
    const ss = SpreadsheetApp.openById(PIPELINE_DB_ID);
    const sheet = ss.getSheetByName("Pipeline");
    
    // Safety check to ensure we are saving to the correct row
    const checkPc = String(sheet.getRange(payload.rowIdx, 5).getValue()).trim();
    let targetRow = payload.rowIdx;
    
    if (checkPc !== payload.pc) {
      const allData = sheet.getRange("E:E").getValues();
      targetRow = -1;
      for (let i = 0; i < allData.length; i++) {
        if (String(allData[i][0]).trim() === payload.pc) {
          targetRow = i + 1;
          break;
        }
      }
      if (targetRow === -1) throw new Error("Proposta não encontrada no Pipeline.");
    }

    // 1. Ler o estado antigo ANTES de gravar os novos dados
    const estadoAntigo = String(sheet.getRange(targetRow, 9).getValue()).trim();
    const estadoNovo = String(payload.estado).trim();

    // 2. Gravar os dados atualizados no Pipeline
    sheet.getRange(targetRow, 9).setValue(payload.estado);
    sheet.getRange(targetRow, 14).setValue(payload.interesse);
    
    if (payload.dataContacto !== "") sheet.getRange(targetRow, 15).setValue(payload.dataContacto);
    if (payload.acao !== "") sheet.getRange(targetRow, 16).setValue(payload.acao);
    
    sheet.getRange(targetRow, 17).setValue(new Date()); 
    sheet.getRange(targetRow, 18).setValue(payload.comentario);
    
    // Gravar os Toggles no DB Pipeline
    sheet.getRange(targetRow, 19).setValue(payload.urgente);
    sheet.getRange(targetRow, 20).setValue(payload.suspenso);

    // Sincronizar Condição de Pagamento acordada (e estado) com DB-Propostas_Valores para o Financeiro
    if (payload.condPagamento && String(payload.condPagamento).trim() !== "") {
      try {
        const ssProp = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
        const sheetVal = ssProp.getSheetByName("DB-Propostas_Valores");
        if (sheetVal) {
          const dataVal = sheetVal.getDataRange().getValues();
          if (dataVal.length > 1) {
            const headers = dataVal[0].map(h => String(h).trim().toLowerCase());
            const cCond = headers.findIndex(h => h.includes('condi')) > -1 ? headers.findIndex(h => h.includes('condi')) : 16;
            const cMod = headers.findIndex(h => h.includes('modifica')) > -1 ? headers.findIndex(h => h.includes('modifica')) : 15;
            const searchPcShort = String(payload.pc || "").split(" - ")[0].trim().toLowerCase();
            for (let i = dataVal.length - 1; i > 0; i--) {
              let rowId = String(dataVal[i][0] || "").split(" - ")[0].trim().toLowerCase();
              if (rowId && rowId === searchPcShort) {
                sheetVal.getRange(i + 1, cCond + 1).setValue(String(payload.condPagamento).trim());
                sheetVal.getRange(i + 1, cMod + 1).setValue(new Date());
                break;
              }
            }
          }
        }
      } catch (errPropCond) {
        console.error("Aviso ao gravar condPagamento em DB-Propostas_Valores: " + errPropCond.message);
      }
    }

    SpreadsheetApp.flush(); // 🔥 Force save to DB before triggering logic

    // 3. LÓGICA DE NOTIFICAÇÃO: Se mudou AGORA para Aprovação Interna, envia o email!
    if (estadoAntigo !== "Em Aprovação Interna" && estadoNovo === "Em Aprovação Interna") {
        const cliente = sheet.getRange(targetRow, 4).getValue(); 
        const projeto = sheet.getRange(targetRow, 6).getValue(); 
        const valor = parseFloat(sheet.getRange(targetRow, 10).getValue()) || 0; 
        
        const emailGestor = "luis@concretecare.pt"; 
        const assunto = `🚨 Aprovação Necessária: Orçamento ${payload.pc}`;
        const corpo = `Olá Luis,\n\nO orçamento ${payload.pc} foi movido para a coluna "Em Aprovação Interna" pela equipa e aguarda a sua revisão.\n\n` +
                      `• Cliente: ${cliente}\n` +
                      `• Obra: ${projeto}\n` +
                      `• Valor Total: € ${valor.toFixed(2)}\n\n` +
                      `Comentários da Equipa:\n"${payload.comentario}"\n\n` +
                      `Por favor, aceda ao portal CONCRETEcare ERP para aprovar.`;
        
        MailApp.sendEmail(emailGestor, assunto, corpo);
    }

    // 🚀 3B. IF CARD MOVED OUT OF ADJUDICADAS IN COMERCIAL, SYNC REVERSAL TO DB-OBRAS
    const antLower = String(estadoAntigo || "").trim().toLowerCase();
    const novLower = String(estadoNovo || "").trim().toLowerCase();
    const wasAdjudicada = (antLower === "adjudicadas" || antLower === "adjudicada" || antLower === "ganha" || antLower === "auto inicial");
    const isNowAdjudicada = (novLower === "adjudicadas" || novLower === "adjudicada" || novLower === "ganha");

    if (wasAdjudicada && !isNowAdjudicada) {
        try {
            syncAdjudicadasComercialToFinanceiro(false);
        } catch (revErr) {
            console.warn("Aviso ao reverter Adjudicadas em DB-Obras: " + revErr.message);
        }
    }

    // 🚀 4. THE REJECTION PATH
    if (estadoNovo === "Rejeitadas") {
         return { success: true, message: "Proposta arquivada como Rejeitada." };
    }

    // 🚀 5. THE ADJUDICADA TRIGGER (Phase 2 -> Phase 3 Handoff)
    // 🔥 FIXED: Matched exact string "Adjudicadas" from the new CSV structure
    if (estadoNovo === "Adjudicadas" || estadoNovo === "Adjudicada") {
       if (!wasAdjudicada) {
           return processAdjudicationFromApp(sheet, targetRow, payload.pc);
       } else {
           // Ensure DB-Obras row exists and is synced even on re-save
           try { syncAdjudicadasComercialToFinanceiro(false); } catch (eSync) {}
       }
    }

    return { success: true, message: "Cartão atualizado com sucesso." };
    
  } catch(err) {
    return { success: false, message: err.message };
  } finally {
    // 🔥 ALWAYS release the lock, even if the script fails
    lock.releaseLock();
  }
}


function processAdjudicationFromApp(sheet, row, targetPc, dStart, dEnd) {
  const lock = LockService.getScriptLock();
  
  try {
    lock.waitLock(30000); 
    
    const maxCol = Math.max(sheet.getLastColumn(), 22);
    const pipelineData = sheet.getRange(row, 1, 1, maxCol).getValues()[0];
    const now = new Date();
    const dateFormatted = Utilities.formatDate(now, "Europe/Lisbon", "dd/MM/yyyy HH:mm");
    
    let clientName = String(pipelineData[3] || "").trim();   
    const pcFullString = String(pipelineData[4] || "").trim(); 
    const projectName = String(pipelineData[5] || "").trim();  
    const zona = String(pipelineData[6] || "").trim();
    const localidadePipeline = String(pipelineData[7] || "").trim(); 
    const idProjeto = pipelineData.length > 21 ? String(pipelineData[21] || "").trim() : "";
    
    const pcBase = extractPcBaseSync_(targetPc || pcFullString); 
    const pcDigits = extractPcDigitsSync_(pcBase);
    const uniqueId = "OBR-" + now.getTime();

    const initialKanbanStatus = "Adjudicadas"; 

    const crmSs = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    
    let clientNIF = "N/D";
    let clientMorada = "N/D";
    let clientDistrito = "";
    let clientLocalidade = localidadePipeline || ""; 
    
    try {
      const projetosSheet = crmSs.getSheetByName("DB-Projetos") || crmSs.getSheetByName("DB-Processos");
      if (projetosSheet) {
        const pData = projetosSheet.getDataRange().getValues();
        for (let i = 1; i < pData.length; i++) {
          let pIdRow = String(pData[i][0] || "").trim();
          let pNameRow = String(pData[i][1] || "").trim();
          if ((idProjeto && pIdRow.toLowerCase() === idProjeto.toLowerCase()) ||
              pNameRow.toLowerCase() === projectName.toLowerCase() ||
              String(pData[i][2] || "").trim().toLowerCase() === projectName.toLowerCase()) {
            clientMorada = String(pData[i][3] || "").trim() || "N/D"; 
            let locFetched = String(pData[i][4] || "").trim();
            let distFetched = String(pData[i][20] || pData[i][5] || "").trim();
            if (locFetched) clientLocalidade = locFetched;
            if (distFetched) clientDistrito = distFetched;
            if (!clientName || clientName === "-" || clientName.toLowerCase() === "n/d" || clientName.toLowerCase() === "particular") {
              let cands = [pData[i][2], pData[i][9], pData[i][8], pData[i][5], pData[i][6], pData[i][11], pData[i][13], pData[i][15]];
              for (let c = 0; c < cands.length; c++) {
                let v = String(cands[c] || "").trim();
                let vl = v.toLowerCase();
                if (v && v !== "-" && vl !== "n/d" && vl !== "particular") {
                  clientName = v;
                  break;
                }
              }
            }
            break;
          }
        }
      }

      const clientesSheet = crmSs.getSheetByName("DB-Clientes");
      if (clientesSheet && clientName) {
        const cData = clientesSheet.getDataRange().getValues();
        for (let i = 1; i < cData.length; i++) {
          if (String(cData[i][1]).trim().toLowerCase() === clientName.toLowerCase() || 
              String(cData[i][2]).trim().toLowerCase() === clientName.toLowerCase()) {
            clientNIF = String(cData[i][3]).trim() || "N/D"; 
            break;
          }
        }
      }
    } catch(errCRM) {
      console.error("Error fetching CRM data: " + errCRM.message);
    }

    let obrasSheet = crmSs.getSheetByName("DB-Obras");
    if(!obrasSheet) throw new Error("Aba 'DB-Obras' não encontrada.");

    const existingObras = obrasSheet.getDataRange().getValues();
    let usedObraIdsLower = new Set();
    let existingMatchIdx = -1;
    const projNorm = normSyncText_(projectName);

    for (let k = 1; k < existingObras.length; k++) {
      let rUid = String(existingObras[k][0] || "").trim();
      let rObraNo = String(existingObras[k][5] || "").trim();
      if (rUid.startsWith("GAR-") || rObraNo.toUpperCase().endsWith("-GAR")) continue;

      if (!isCorruptedAppAdjRow_(existingObras[k]) && rObraNo && (/^OBR/i.test(rObraNo) || /^O-/i.test(rObraNo))) {
        usedObraIdsLower.add(rObraNo.toLowerCase());
      }

      if (existingMatchIdx === -1) {
        let rPcBase = extractPcBaseSync_(existingObras[k][4]).toLowerCase();
        let rDigits = extractPcDigitsSync_(rPcBase);
        let rProjNorm = normSyncText_(isCorruptedAppAdjRow_(existingObras[k]) ? existingObras[k][2] : existingObras[k][3]);
        let rEstLower = String(existingObras[k][20] || "").trim().toLowerCase();

        let hasStrictPcMatch = (pcBase && rPcBase === pcBase.toLowerCase()) ||
                               (pcDigits.length >= 4 && rDigits === pcDigits);
        let hasLegacyProjOnlyMatch = (!pcBase && pcDigits.length < 4 && projNorm.length >= 3 && rProjNorm === projNorm && !["concluída", "concluida", "terminada", "pago"].includes(rEstLower));
        if (hasStrictPcMatch || hasLegacyProjOnlyMatch) {
          existingMatchIdx = k;
        }
      }
    }

    let obraNo = "";
    if (existingMatchIdx > -1) {
      let existingRow = existingObras[existingMatchIdx].slice(0, 24);
      while (existingRow.length < 24) existingRow.push("");
      let curId = !isCorruptedAppAdjRow_(existingRow) ? String(existingRow[5] || "").trim() : "";
      obraNo = (curId && (/^OBR/i.test(curId) || /^O-/i.test(curId))) ? curId : buildUniqueObraNoSync_(pcBase, usedObraIdsLower);

      existingRow[0] = String(existingRow[0] || "").trim() || uniqueId;
      existingRow[1] = idProjeto || (!isCorruptedAppAdjRow_(existingRow) ? existingRow[1] : "") || "";
      existingRow[2] = clientName || existingRow[2];
      existingRow[3] = projectName || existingRow[3];
      existingRow[4] = pcBase || existingRow[4];
      existingRow[5] = obraNo;
      existingRow[6] = zona || existingRow[6];
      existingRow[7] = clientDistrito || existingRow[7];
      existingRow[8] = clientLocalidade || existingRow[8];
      existingRow[9] = existingRow[9] || dateFormatted;
      existingRow[10] = "Aguardando Preparação";
      existingRow[11] = "Pendente Assignação";
      existingRow[12] = "Pend. Empresa";
      if (dStart) existingRow[15] = dStart;
      if (dEnd) existingRow[17] = dEnd;
      if (existingRow[19] instanceof Date || !String(existingRow[19] || "").trim()) existingRow[19] = "0%";
      existingRow[20] = initialKanbanStatus;
      if (isCorruptedAppAdjRow_(existingObras[existingMatchIdx])) existingRow[21] = "";

      obrasSheet.getRange(existingMatchIdx + 1, 20, 1, 2).clearDataValidations();
      obrasSheet.getRange(existingMatchIdx + 1, 1, 1, 24).setValues([existingRow]);
    } else {
      obraNo = buildUniqueObraNoSync_(pcBase, usedObraIdsLower);
      const newRowNum = obrasSheet.getLastRow() + 1;
      obrasSheet.getRange(newRowNum, 20, 1, 2).clearDataValidations();
      // 🚀 EXACT 24-COLUMN DB-OBRAS SCHEMA (Matches Financial & Obras Pipelines)
      obrasSheet.getRange(newRowNum, 1, 1, 24).setValues([[
        uniqueId,                     // 1: ID_Obra
        idProjeto || "",              // 2: ID_Processo
        clientName,                   // 3: Cliente
        projectName,                  // 4: Nome do Projeto
        pcBase,                       // 5: PC Referência
        obraNo,                       // 6: Obra No
        zona,                         // 7: Zona
        clientDistrito,               // 8: Distrito
        clientLocalidade,             // 9: Localidade
        dateFormatted,                // 10: Data Adjudicação
        "Aguardando Preparação",      // 11: Estado Logística
        "Pendente Assignação",        // 12: Estado Planeamento
        "Pend. Empresa",              // 13: Estado SISO
        "",                           // 14: Encarregado
        "",                           // 15: Oficial
        dStart ? dStart : "",         // 16: Prev Inicio
        "",                           // 17: Data Inicio
        dEnd ? dEnd : "",             // 18: Prev Conclusão
        "",                           // 19: Data Conclusão
        "0%",                         // 20: % Progresso
        initialKanbanStatus,          // 21: Estado ("Adjudicadas")
        "",                           // 22: GPS Obra
        "",                           // 23: Observações
        ""                            // 24: Link Termo Entrega
      ]]);
    }

    // CREATE DB-LOCATIONS INVENTORY WAREHOUSE
    try {
      const invSs = SpreadsheetApp.openById(typeof INVENTORY_DB_ID !== 'undefined' ? INVENTORY_DB_ID : "1GZng93vR3Q2cR47P2k08P_H6L-g8bJ8i4PIn2xL2BmA");
      const locSheet = invSs.getSheetByName("DB-Locations");
      
      if (locSheet) {
        const lData = locSheet.getDataRange().getValues();
        let maxJobId = 0;
        for (let i = 1; i < lData.length; i++) {
          let idStr = String(lData[i][0]).trim();
          if (idStr.startsWith("JOB-")) {
            let num = parseInt(idStr.replace("JOB-", ""), 10);
            if (!isNaN(num) && num > maxJobId) maxJobId = num;
          }
        }
        let nextJobId = "JOB-" + (maxJobId + 1);
        locSheet.appendRow([nextJobId, "Job-Site", projectName, "Active", clientName, clientNIF, clientMorada, clientMorada]);
      }
    } catch(errLoc) {
      console.error("Error generating automatic Job-Site location: " + errLoc.message);
    }

    // 3. BATCH DATA BRIDGE: TRANSFER ACTIVITIES TO FIELD APP
    try {
        let safeBaseTechId = pcBase.replace("PC", "O"); 

        const propSs = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg");
        const propSheet = propSs.getSheetByName("DB-Propostas_Valores");
        if (propSheet) {
            const pData = propSheet.getDataRange().getValues();
            for (let i = 1; i < pData.length; i++) {
                let rowPcBase = String(pData[i][0]).split(" - ")[0].trim();
                if (rowPcBase === pcBase) {
                    let orcBaseCol = String(pData[i][1]).trim(); 
                    if (orcBaseCol && orcBaseCol !== "") {
                        safeBaseTechId = orcBaseCol.split(" - ")[0].split(".")[0].trim(); 
                    }
                    break;
                }
            }
        }
        
        const orcLinhasSheet = crmSs.getSheetByName("DB-Orcamentos_Linhas");
        let itensObraSheet = crmSs.getSheetByName("DB-Itens_Obra");
        
        if (orcLinhasSheet && itensObraSheet) {
            const allItems = orcLinhasSheet.getDataRange().getValues();
            let itemsToAppend = []; 
            
            for (let i = 1; i < allItems.length; i++) {
                let rowTechId = String(allItems[i][3]).trim(); 
                let safeRowTechId = rowTechId.split(" - ")[0].split(".")[0].trim();
                
                if (safeRowTechId === safeBaseTechId && safeBaseTechId !== "") { 
                    let atividade = String(allItems[i][11]).trim(); 
                    let unidade = String(allItems[i][12]).trim();   
                    let qtd = parseFloat(allItems[i][13]) || 0;     
                    let elemento = String(allItems[i][18]).trim();  
                    let displayName = elemento ? `${atividade} - ${elemento}` : atividade;
                    
                    if (qtd > 0) {
                        itemsToAppend.push([obraNo, displayName, unidade, qtd, 0, 0, 0, 0]);
                    }
                }
            }
            
            if (itemsToAppend.length > 0) {
                itensObraSheet.getRange(itensObraSheet.getLastRow() + 1, 1, itemsToAppend.length, 8).setValues(itemsToAppend);
            }
        }
    } catch(errBridge) {
        console.error("Erro no Data Bridge de Adjudicação: " + errBridge.message);
    }
    
    try {
      MailApp.sendEmail("hr@concretecare.pt", `⚠️ URGENTE (SISO): Nova Obra Adjudicada - ${obraNo}`, `A proposta para a obra abaixo foi ganha e adjudicada!\n\nDetalhes:\n- Cliente: ${clientName}\n- Projeto: ${projectName}\n- Ref: ${obraNo}\n\nAção: Submeta a documentação SISO no Portal ConcreteCare.`);
    } catch(emailErr) {}

    if (typeof createNotification === 'function') {
        createNotification("Armazém", "Nova Obra Adjudicada", "Preparar materiais para a obra: " + projectName, "armazem");
    }
    
    if (typeof dispararEmailBoasVindas === 'function') {
        dispararEmailBoasVindas(projectName, uniqueId);
    }

    if (typeof notificarAdminFaturacao === 'function') {
        notificarAdminFaturacao(obraNo, clientName, projectName);
    }

    SpreadsheetApp.flush(); 

    return { success: true, message: "Obra Adjudicada! Transferida para Avaliação Financeira." };
    
  } catch (e) { 
    return { success: false, message: "Erro na Adjudicação: " + e.message };
  } finally {
    lock.releaseLock();
  }
}

function calculateBOMFromLinhas(calcSs, pc) {
  const lineSheet = calcSs.getSheetByName("DB-Orcamentos_Items");
  const allLines = lineSheet.getDataRange().getValues();
  const relevantLines = allLines.filter(r => String(r[3]).trim().includes(pc));
  
  const matrizSs = SpreadsheetApp.openById(typeof TABLA_PRECIOS_ID !== 'undefined' ? TABLA_PRECIOS_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
  
  // Safely find Recipes Sheet
  let recipesSheet = matrizSs.getSheetByName("DB_Recipes") || matrizSs.getSheetByName("DB_Receitas") || matrizSs.getSheetByName("DB-Recipes");
  if (!recipesSheet) {
      const sheets = matrizSs.getSheets();
      for (let i = 0; i < sheets.length; i++) {
          if (String(sheets[i].getRange("A1").getValue()).toLowerCase().includes("activity id")) {
              recipesSheet = sheets[i];
              break;
          }
      }
  }
  const recipes = recipesSheet ? recipesSheet.getDataRange().getValues() : [];
  
  // Safely find Activities Sheet to map Names to System_IDs
  const atividadesSheet = matrizSs.getSheetByName("DB_Atividades") || matrizSs.getSheetByName("DB_Atividades_Master") || matrizSs.getSheetByName("DB-Atividades") || matrizSs.getSheetByName("DB Atividades");
  
  let mapNameToId = {};
  if (atividadesSheet) {
      let ativData = atividadesSheet.getDataRange().getValues();
      for(let i = 1; i < ativData.length; i++) {
          let sysId = String(ativData[i][5]).trim().toLowerCase(); // Column F (System_ID)
          let name = String(ativData[i][1]).trim().toLowerCase();  // Column B (Activity Name)
          if (name && sysId) {
              mapNameToId[name] = sysId; 
          }
      }
  }
  
  let pMap = {}; let tMap = {}; let detailedActs = []; let teo = { encarregado: 0, oficial: 0, ajudante: 0 };
  let totalHours = relevantLines.length > 0 ? (Number(relevantLines[0][8]) || 0) : 0;

  const cleanIdStr = (str) => {
      let s = String(str).toLowerCase().trim();
      if (s.startsWith('act-')) s = s.replace('act-', '').trim();
      return s;
  };

  relevantLines.forEach(line => {
    const rawString = String(line[11]).trim();
    
    // 🚀 STRIP the "[+] 456 - " prefix to get the pure name
    let pureName = rawString;
    if (pureName.includes(" - ")) {
       let parts = pureName.split(" - ");
       parts.shift(); // Remove the first chunk before the dash
       pureName = parts.join(" - ").trim().toLowerCase();
    } else {
       pureName = pureName.toLowerCase();
    }

    // 🚀 FIND the true System_ID using the pure name map
    let extractedId = mapNameToId[pureName] ? mapNameToId[pureName] : pureName;
    extractedId = cleanIdStr(extractedId);
    
    const unit = String(line[12]);
    const qty = Number(line[13]);
    
    const recipeRows = recipes.filter(r => {
        let rActId = cleanIdStr(r[0]);
        let rActName = String(r[1]).trim().toLowerCase();
        // Match by the true System_ID or pure name
        return rActId === extractedId || rActName === pureName;
    });
    
    detailedActs.push([recipeRows[0]?.[0] || extractedId, rawString, unit, qty.toString()]);
    
    recipeRows.forEach(r => {
      const type = String(r[4]).trim();
      const total = qty * Number(r[6]);

      if (type === "Produto" || type === "Material") {
        if (!pMap[r[3]]) pMap[r[3]] = { q: 0, u: r[5] };
        pMap[r[3]].q += total;
      } else if (type === "Equipamento" || type === "Ferramenta") {
        if (!tMap[r[3]]) tMap[r[3]] = { q: 0, u: r[5] };
        tMap[r[3]].q += total;
      } else if (type === "Mão de Obra") {
        const role = String(r[3]).toLowerCase();
        if (role.includes("encarregado")) teo.encarregado += total;
        else if (role.includes("oficial")) teo.oficial += total;
        else if (role.includes("ajudante")) teo.ajudante += total;
      }
    });
  });
  
  return { 
    products: Object.keys(pMap).map(k => [k, pMap[k].q.toFixed(2), pMap[k].u]), 
    tools: Object.keys(tMap).map(k => [k, tMap[k].q.toFixed(2), tMap[k].u]), 
    detailedActivities: detailedActs, teoMO: teo, totalHours: totalHours
  };
}

function getSmartClientFolder(code, name) {
  const root = DriveApp.getFolderById(CLIENT_ROOT_FOLDER_ID);
  const searchCode = code === "000" || !code || code.trim() === "" ? "000" : code.padStart(3, '0');
  
  const folders = root.getFolders();
  while (folders.hasNext()) {
    const f = folders.next();
    const fName = f.getName();
    if (fName.includes(" - ")) {
      const folderCode = fName.split(" - ")[0].replace(/^0+/, '');
      const targetCode = searchCode.replace(/^0+/, '');
      if (folderCode === targetCode && folderCode !== "") return f;
    }
  }
  return root.createFolder(searchCode + " - " + name);
}

function getClientDetails(ss, name) {
  const data = ss.getSheetByName("DB-Clientes").getDataRange().getValues();
  const row = data.find(r => String(r[2]).toLowerCase().trim() === name.toLowerCase().trim());
  return row ? { code: String(row[1]).trim(), nif: row[3] } : { code: "000", nif: "N/D" };
}

function getProjectFolder(parent, projectName) {
  // 1. Target the exact Master Process Folder
  const MASTER_PROCESS_FOLDER_ID = "1DXrLQsa3S_HowyIoGZddcjGTMqEDzScU";
  const rootProcessFolder = DriveApp.getFolderById(MASTER_PROCESS_FOLDER_ID);
  
  const folders = rootProcessFolder.getFolders();
  let targetFolder = null;
  
  // 2. Find existing process folder by exact name
  while (folders.hasNext()) {
    const f = folders.next();
    if (f.getName().toLowerCase().trim() === projectName.toLowerCase().trim()) {
        targetFolder = f;
        break;
    }
  }
  
  // 3. If it doesn't exist, create the master project folder
  if (!targetFolder) {
      targetFolder = rootProcessFolder.createFolder(projectName);
  }
  
  // 4. Verify and enforce the sub-folder structure (Even on existing manual folders!)
  const requiredSubFolders = [
      "01_Propostas_Comerciais",
      "02_Plantas_e_Medicoes",
      "03_Fotos_Terreno",
      "04_Autos_e_Termos_Entrega",
      "05_Vistorias"
  ];
  
  // Map out what already exists inside this project folder
  const existingSubFolders = [];
  const subIter = targetFolder.getFolders();
  while (subIter.hasNext()) {
      existingSubFolders.push(subIter.next().getName().trim().toLowerCase());
  }
  
  // Loop through required folders and create ONLY the missing ones
  requiredSubFolders.forEach(folderName => {
      if (!existingSubFolders.includes(folderName.trim().toLowerCase())) {
          targetFolder.createFolder(folderName);
      }
  });
  
  return targetFolder;
}

// ==========================================
// CONFIGURAÇÕES: ZONAS GEOGRÁFICAS
// ==========================================

function getConfigZonas() {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName('DB-Zonas');
    if (!sheet) throw new Error("Aba 'DB-Zonas' não encontrada.");
    
    const data = sheet.getDataRange().getValues();
    data.shift(); // Remove header
    
    // Grab everything in Column A
    const zonas = data.map(r => r[0] ? String(r[0]).trim() : "").filter(v => v !== "");
    
    return { success: true, data: zonas };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function saveNewZona(novaZona) {
  try {
    if (!novaZona || novaZona.trim() === "") throw new Error("Nome da Zona inválido.");
    
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName('DB-Zonas');
    if (!sheet) throw new Error("Aba 'DB-Zonas' não encontrada.");
    
    // Add the new zone to the bottom of the list
    sheet.appendRow([novaZona.trim()]);
    
    // Clear the auxiliary cache so the Processos form instantly gets the new zone
    CacheService.getScriptCache().remove("crm_aux");
    
    return { success: true };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// ==========================================
// CONFIGURAÇÕES: ORÇAMENTOS (SaaS)
// ==========================================

// --- WORK TYPES ---
function getConfigWorkTypes() {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName('DB-WorkTypes');
    if (!sheet) throw new Error("Aba 'DB-WorkTypes' não encontrada.");
    
    const data = sheet.getDataRange().getValues();
    data.shift(); // Remove header
    const result = data.map(r => String(r[0]).trim()).filter(v => v !== "");
    
    return { success: true, data: result };
  } catch(e) { return { success: false, message: e.message }; }
}

function saveWorkType(oldName, newName) {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName('DB-WorkTypes');
    if (!sheet) throw new Error("Aba 'DB-WorkTypes' não encontrada.");
    
    if (!oldName || oldName === "") {
      // Nova entrada
      sheet.appendRow([newName]);
    } else {
      // Editar existente
      const data = sheet.getDataRange().getValues();
      for(let i=1; i<data.length; i++) {
        if(String(data[i][0]).trim() === oldName.trim()) {
          sheet.getRange(i+1, 1).setValue(newName);
          break;
        }
      }
    }
    return { success: true };
  } catch(e) { return { success: false, message: e.message }; }
}

// --- ELEMENTOS ---
function getConfigElementos() {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName('DB-Elementos');
    if (!sheet) throw new Error("Aba 'DB-Elementos' não encontrada.");
    
    const data = sheet.getDataRange().getValues();
    data.shift(); // Remove header if exists
    // Agora apenas lemos a Coluna A (Nome do Elemento)
    const result = data.map(r => ({ nome: String(r[0]).trim() })).filter(e => e.nome !== "");
    
    return { success: true, data: result };
  } catch(e) { return { success: false, message: e.message }; }
}

function saveElemento(oldNome, newNome) {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName('DB-Elementos');
    if (!sheet) throw new Error("Aba 'DB-Elementos' não encontrada.");
    
    if (!oldNome || oldNome === "") {
      // Novo Elemento (apenas 1 coluna)
      sheet.appendRow([newNome]);
    } else {
      // Editar existente
      const data = sheet.getDataRange().getValues();
      for(let i=1; i<data.length; i++) {
        if(String(data[i][0]).trim() === oldNome.trim()) {
          sheet.getRange(i+1, 1).setValue(newNome);
          break;
        }
      }
    }
    return { success: true };
  } catch(e) { return { success: false, message: e.message }; }
}

// ==========================================
// BACKEND: FETCH CONFIG CHECKLIST (DYNAMIC)
// ==========================================
function getConfigChecklist() {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName('DB-Checklist');
    if (!sheet) throw new Error("Aba 'DB-Checklist' não encontrada.");
    
    const data = sheet.getDataRange().getValues();
    data.shift(); // Remove headers
    
    // Extract core columns plus the new Work_Type (Col D) and Alerta_Orcamento (Col E)
    const result = data.map(r => ({ 
        pergunta: String(r[0] || "").trim(), 
        tipo: String(r[1] || "").trim(),
        fase: String(r[2] || "").trim(),
        workType: String(r[3] || "").trim(), // Column D
        alerta: String(r[4] || "").trim()    // Column E
    })).filter(c => c.pergunta !== "");
    
    return { success: true, data: result };
  } catch(e) { 
    return { success: false, message: e.message }; 
  }
}

function saveChecklist(oldPergunta, newPergunta, newTipo, newFase, newWorkType, newAlerta) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName('DB-Checklist');
    if (!sheet) throw new Error("Aba 'DB-Checklist' não encontrada.");
    
    // Ensure we don't write "undefined" to the sheet
    newFase = newFase || "";
    newWorkType = newWorkType || "";
    newAlerta = newAlerta || "";

    if (!oldPergunta || oldPergunta === "") {
      // New Question (Adds all 5 columns: A, B, C, D, E)
      sheet.appendRow([newPergunta, newTipo, newFase, newWorkType, newAlerta]);
    } else {
      // Edit existing
      const data = sheet.getDataRange().getValues();
      for(let i=1; i<data.length; i++) {
        if(String(data[i][0]).trim() === oldPergunta.trim()) {
          // Updates Columns A to E (1 to 5)
          sheet.getRange(i+1, 1, 1, 5).setValues([[newPergunta, newTipo, newFase, newWorkType, newAlerta]]);
          break;
        }
      }
    }
    return { success: true };
  } catch(e) { 
    return { success: false, message: e.message }; 
  }
}

// --- UNIDADES DE MEDIDA ---
function getConfigUnidades() {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName('DB-Unidades');
    if (!sheet) throw new Error("Aba 'DB-Unidades' não encontrada.");
    
    const data = sheet.getDataRange().getValues();
    // Assuming no header, or if there is a header, we can handle it. 
    // Let's assume the first row MIGHT be a header "Unidade", but if they just put "Ml" in A1, we should read it.
    // To be safe, we will just read everything and filter out empty ones and the word "Unidade" if used as a header.
    const result = data.map(r => String(r[0]).trim()).filter(v => v !== "" && v.toLowerCase() !== "unidade" && v.toLowerCase() !== "unidades");
    
    return { success: true, data: result };
  } catch(e) { return { success: false, message: e.message }; }
}

// =========================================================
// 12. APROVAÇÃO E REJEIÇÃO DE ORÇAMENTOS (ADMIN)
// =========================================================

function rejeitarPropostaComercial(pcNumber, idProjeto, motivo, userEmail) {
  try {
    // 🚀 BACKEND SECURITY LOCK: Only Admins can execute this function
    const email = userEmail || "sistema@concretecare.pt"; // 🚀 THE FIX
    const userEmailLower = email.toLowerCase();
    const adminEmails = ["luis@concretecare.pt"]; 
    
    if (!adminEmails.includes(userEmailLower)) {
      throw new Error("Acesso Negado: Apenas a direção pode devolver orçamentos.");
    }
    // --------------------------------------------------------------------

    const targetPc = String(pcNumber).trim();
    const targetIdProjeto = String(idProjeto).trim(); 

    // 1. UPDATE THE QUOTE STATUS IN MAIN DB
    const finSs = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg");    
    const logSheet = finSs.getSheetByName("DB-Orcamentos_Valores");
    const data = logSheet.getDataRange().getValues();
    
    let found = false;
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim() === targetPc) {
        logSheet.getRange(i + 1, 5).setValue("Em Revisão");
        found = true;
        break;
      }
    }
    
    if (!found) return { success: false, message: "Orçamento não encontrado na base de dados financeira." };

    // 2. 🚀 THE BRIDGE: UPDATE THE PIPELINE KANBAN TO MATCH EXACTLY
    try {
      const PIPELINE_ID = typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
      const pipeSs = SpreadsheetApp.openById(PIPELINE_ID);
      const pipeSheet = pipeSs.getSheetByName("Pipeline"); 
      
      if (pipeSheet) {
        const pipeData = pipeSheet.getDataRange().getValues();
        
        for (let i = 1; i < pipeData.length; i++) {
          let rowPcFull = String(pipeData[i][4]).trim(); 
          
          if (rowPcFull === targetPc) {
             pipeSheet.getRange(i + 1, 9).setValue("Em Revisão"); 
             
             if (motivo) {
                 pipeSheet.getRange(i + 1, 18).setValue("🚨 DEVOLVIDO PELA DIREÇÃO: " + motivo);
             }
             break;
          }
        }
      }
    } catch(pipeErr) {
      console.log("Erro a atualizar Pipeline na Rejeição: " + pipeErr.message);
    }

    return { success: true };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// =========================================================
// HELPER FUNCTIONS FOR PDF FORMATTING
// =========================================================
function formatEuro(num) {
  return Number(num).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function getExtenso(num) {
  const units = ["", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove"];
  const teens = ["dez", "onze", "doze", "treze", "catorze", "quinze", "dezasseis", "dezassete", "dezoito", "dezanove"];
  const tens = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
  const hundreds = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];
  
  function toWords(n) {
    if (n === 0) return "";
    if (n === 100) return "cem";
    if (n < 10) return units[n];
    if (n < 20) return teens[n - 10];
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 !== 0 ? " e " + units[n % 10] : "");
    if (n < 1000) return hundreds[Math.floor(n / 100)] + (n % 100 !== 0 ? " e " + toWords(n % 100) : "");
    if (n < 2000) return "mil" + (n % 1000 !== 0 ? " e " + toWords(n % 1000) : "");
    if (n < 1000000) return toWords(Math.floor(n / 1000)) + " mil" + (n % 1000 !== 0 ? (n % 1000 < 100 ? " e " : " ") + toWords(n % 1000) : "");
    return n.toString(); 
  }

  let euros = Math.floor(num);
  let cents = Math.round((num - euros) * 100);
  let ext = euros === 1 ? "Um euro" : (euros === 0 ? "Zero euros" : toWords(euros) + " euros");
  if (cents > 0) ext += " e " + (cents === 1 ? "um cêntimo" : toWords(cents) + " cêntimos");
  return ext.charAt(0).toUpperCase() + ext.slice(1);
}

// =========================================================================
// APPROVAL, PDF AND EMAIL ENGINE
// =========================================================================

function gerarPropostaComercialPDF(payload, userEmail) {
  try {
    Logger.log("========= PAYLOAD START =========");
    Logger.log(JSON.stringify(payload.linhas));
    Logger.log("========= PAYLOAD END =========");

    const email = userEmail || "sistema@concretecare.pt"; 
    const userEmailLower = email.toLowerCase();
    const adminEmails = ["luis@concretecare.pt"]; 
    if (!adminEmails.includes(userEmailLower)) {
      throw new Error("Acesso Negado: Apenas a direção pode gerar propostas.");
    }

    const quoteReq = carregarOrcamentoParaEdicao(payload.orcBase);
    if (!quoteReq.success) throw new Error("Não foi possível carregar detalhes técnicos.");
    const quoteData = quoteReq.data;

    let localidadeReal = payload.localidade || payload.zona || quoteData.localidade || quoteData.zona || "N/D";
    
    if (localidadeReal === "N/D") {
        try {
            const crmSs = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
            const projSheet = crmSs.getSheetByName("DB-Projetos");
            if (projSheet) {
                const projData = projSheet.getDataRange().getValues();
                for (let i = 1; i < projData.length; i++) {
                    if (String(projData[i][1]).trim().toLowerCase() === String(payload.projeto).trim().toLowerCase()) {
                        if (projData[i][4] && String(projData[i][4]).trim() !== "") {
                            localidadeReal = String(projData[i][4]).trim(); 
                        }
                        break;
                    }
                }
            }
        } catch(e) {}
    }

    let ativData = [];
    try {
      const matrizSs = SpreadsheetApp.openById(typeof TABLA_PRECIOS_ID !== 'undefined' ? TABLA_PRECIOS_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
      ativData = matrizSs.getSheetByName("DB_Atividades_Master").getDataRange().getValues();
    } catch(e) {}

    payload.linhas.forEach(l => {
        let match = ativData.find(a => String(a[1]).trim().toLowerCase() === String(l.atividade).trim().toLowerCase());
        l.ref = match ? String(match[0]).trim() : "-";
        l.longDesc = match ? String(match[2]).trim() : l.atividade; 
        if (!l.longDesc || l.longDesc === "") l.longDesc = l.atividade; 
        
        if (match && match[3] && String(match[3]).trim() !== "") {
            l.unidade = String(match[3]).trim();
        }
    });

    const finSs = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg");
    const docData = finSs.getSheetByName("DB-Documentos").getDataRange().getValues();
    const templateName = `TEMPLATE_DOC_${quoteData.workType}`;
    const tplMatch = docData.find(r => r[0] === templateName);
    
    if (!tplMatch) throw new Error("Template de Documento não encontrado para: " + quoteData.workType);
    
    const templateId = tplMatch[1];
    const shortPc = payload.idProposta.split(" - ")[0]; 
    const comFolder = DriveApp.getFolderById("1rGmpZH53wxuL8ot81qdhnsBFuN22uJa5");

    const safeCliente = payload.cliente.replace(/[/\\?%*:|"<>]/g, "-");
    const safeProjeto = payload.projeto.replace(/[/\\?%*:|"<>]/g, "-");
    const rawNomeProposta = String(payload.nomeProposta || payload.nomeOrcamento || quoteData.nomeOrcamento || quoteData.quoteName || "").trim();
    const safeNomeProposta = rawNomeProposta.replace(/[/\\?%*:|"<>]/g, "-");
    const docName = safeNomeProposta ? `${shortPc} - ${safeCliente} - ${safeProjeto} (${safeNomeProposta})` : `${shortPc} - ${safeCliente} - ${safeProjeto}`;
    
    const tempFile = DriveApp.getFileById(templateId).makeCopy(docName, comFolder);
    const doc = DocumentApp.openById(tempFile.getId());
    const body = doc.getBody();

    const header = doc.getHeader();
    if (header) header.replaceText("{{PC_NUMBER}}", shortPc);
    const footer = doc.getFooter();
    if (footer) footer.replaceText("{{PC_NUMBER}}", shortPc);

    const projectDisplay = rawNomeProposta ? `${payload.projeto} — ${rawNomeProposta}` : payload.projeto;
    body.replaceText("{{DIRECTOR}}", payload.contacto || "A/C Direção");
    body.replaceText("{{CLIENT_NAME}}", payload.cliente);
    body.replaceText("{{PROJECT}}", projectDisplay);
    body.replaceText("{{QUOTE_NAME}}", rawNomeProposta);
    body.replaceText("{{PROPOSAL_NAME}}", rawNomeProposta);
    body.replaceText("{{LOCALIDADE}}", localidadeReal); 
    body.replaceText("{{PC_NUMBER}}", shortPc);
    body.replaceText("{{DATE}}", Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy"));
    body.replaceText("{{TEE}}", quoteData.tee || "-");
    body.replaceText("{{TEO}}", quoteData.teo || "-");
    body.replaceText("{{Betonagens}}", quoteData.betonagens || "-");
    body.replaceText("{{OBSERVACOES}}", payload.observacoes || "");

    let textoCondicoes = "Conforme acordado"; 
    
    if (payload.condPagamento && payload.condPagamento.trim() !== "") {
        let rawCond = payload.condPagamento.trim();
        let rawCondClean = rawCond.replace(/\s+/g, '').toLowerCase(); 
        let combinedLongTexts = [];

        try {
            const mapSs = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
            // 🚀 THE FIX: Pointing to the correct Sheet Tab
            const mapSheet = mapSs.getSheetByName("DB_Condicoes_Pagamento"); 
            
            if (mapSheet) {
                const mapData = mapSheet.getDataRange().getValues();
                let matchedSomething = false;
                
                let dbOptions = [];
                for (let i = 1; i < mapData.length; i++) {
                    // 🚀 THE FIX: Column B (Index 1) is Short Text, Column C (Index 2) is Long Text
                    if (String(mapData[i][1]).trim() !== "") {
                        dbOptions.push({
                            shortClean: String(mapData[i][1]).replace(/\s+/g, '').toLowerCase(),
                            longText: String(mapData[i][2]).trim()
                        });
                    }
                }
                
                // Sort by length so longer strings (like 100% a 30 dias) get matched before shorter pieces
                dbOptions.sort((a, b) => b.shortClean.length - a.shortClean.length);

                // Handle multiple payment conditions joined by '|||' from the frontend
                let selectedConditions = rawCond.split('|||').map(s => s.trim()).filter(s => s !== "");
                
                selectedConditions.forEach(cond => {
                     let condClean = cond.replace(/\s+/g, '').toLowerCase();
                     let foundMatch = false;
                     
                     for (let opt of dbOptions) {
                         if (condClean.includes(opt.shortClean) || opt.shortClean.includes(condClean)) {
                             combinedLongTexts.push(opt.longText);
                             foundMatch = true;
                             matchedSomething = true;
                             break; // Move to the next selected condition once found
                         }
                     }
                     if (!foundMatch) combinedLongTexts.push(cond); // Fallback to short text if not found
                });

                if (!matchedSomething) {
                    combinedLongTexts.push(rawCond.replace(/\|\|\|/g, '\n\n')); 
                }
            } else {
                combinedLongTexts.push(rawCond.replace(/\|\|\|/g, '\n\n'));
            }
        } catch(e) {
            combinedLongTexts.push(rawCond.replace(/\|\|\|/g, '\n\n'));
        }

        textoCondicoes = combinedLongTexts.join("\n\n");
    }
    
    let condElement = body.findText("{{CONDICOES}}");
    if (condElement) {
        let p = condElement.getElement().getParent();
        if (p.getType() === DocumentApp.ElementType.PARAGRAPH) {
            let currentIndent = p.asParagraph().getIndentStart() || 0;
            if (currentIndent < 80) { 
                p.asParagraph().setIndentStart(120); 
                p.asParagraph().setIndentFirstLine(120); 
            }
        }
    }

    body.replaceText("{{CONDICOES}}", textoCondicoes);
    
    let quoteTotals = { 
        "Fundações": {m2:0, m3:0, ml:0}, 
        "Muros": {m2:0, m3:0, ml:0}, 
        "Lajes": {m2:0, m3:0, ml:0}, 
        "Piscinas": {m2:0, m3:0, ml:0}, 
        "Fossos": {m2:0, m3:0, ml:0},
        "Tetos": {m2:0, m3:0, ml:0},
        "Colunas": {m2:0, m3:0, ml:0}
    };
    
    let hasCustomPropostaMedicoes = false;

    // 1. Prioridade máxima: Medições confirmadas/editadas no modal ao clicar em "Gerar PDF"
    if (payload.medicoesConfirmadas && typeof payload.medicoesConfirmadas === 'object') {
        hasCustomPropostaMedicoes = true;
        for (let elem in payload.medicoesConfirmadas) {
            if (quoteTotals[elem]) {
                quoteTotals[elem].m2 = parseFloat(payload.medicoesConfirmadas[elem].m2) || 0;
                quoteTotals[elem].m3 = parseFloat(payload.medicoesConfirmadas[elem].m3) || 0;
                quoteTotals[elem].ml = parseFloat(payload.medicoesConfirmadas[elem].ml) || 0;
            }
        }
        try {
            saveMedicoesProposta({
                projeto: payload.projeto,
                elementos: quoteTotals,
                userEmail: userEmail || ""
            });
        } catch(e) {
            console.warn("Aviso ao sincronizar medições confirmadas na proposta: " + e.message);
        }
    }

    // 2. Caso não venha no payload, consultar DB-Medicoes_Proposta
    if (!hasCustomPropostaMedicoes) {
        try {
            const propMedRes = getMedicoesProposta(payload.projeto);
            if (propMedRes && propMedRes.success && propMedRes.hasCustom) {
                hasCustomPropostaMedicoes = true;
                for (let elem in propMedRes.data) {
                    if (quoteTotals[elem]) {
                        quoteTotals[elem].m2 = propMedRes.data[elem].m2 || 0;
                        quoteTotals[elem].m3 = propMedRes.data[elem].m3 || 0;
                        quoteTotals[elem].ml = propMedRes.data[elem].ml || 0;
                    }
                }
            }
        } catch(e) {
            console.warn("Aviso ao ler medições da proposta: " + e.message);
        }
    }

    // 3. Fallback: Calcular a partir das linhas da proposta usando Math.max (nunca somar atividades repetidas no mesmo elemento)
    if (!hasCustomPropostaMedicoes) {
        (payload.linhas || []).forEach(l => {
            if (l.elemento && l.qtd > 0) {
                let e = String(l.elemento).trim();
                let u = String(l.unidade).toLowerCase().trim();
                
                if (e.includes("Piscinas") || e.includes("Reservatórios")) e = "Piscinas";
                if (e.includes("Tetos") || e.includes("Tectos")) e = "Tetos";
                if (e.includes("Colunas") || e.includes("Pilares")) e = "Colunas";
                if (e.includes("Fundaçõe") || e.includes("Fundaçao")) e = "Fundações";
                
                if (quoteTotals[e]) {
                    let qtdNum = Number(l.qtd) || 0;
                    if (u === 'm3' || u === 'm³') quoteTotals[e].m3 = Math.max(quoteTotals[e].m3, qtdNum);
                    else if (u === 'm2' || u === 'm²') quoteTotals[e].m2 = Math.max(quoteTotals[e].m2, qtdNum);
                    else if (u === 'ml') quoteTotals[e].ml = Math.max(quoteTotals[e].ml, qtdNum);
                }
            }
        });
    }

    let repMeds = { 
        "{{F_M2}}": quoteTotals["Fundações"].m2 > 0 ? quoteTotals["Fundações"].m2.toFixed(2) : "-", 
        "{{F_M3}}": quoteTotals["Fundações"].m3 > 0 ? quoteTotals["Fundações"].m3.toFixed(2) : "-", 
        "{{F_ML}}": quoteTotals["Fundações"].ml > 0 ? quoteTotals["Fundações"].ml.toFixed(2) : "-", 
        
        "{{M_M2}}": quoteTotals["Muros"].m2 > 0 ? quoteTotals["Muros"].m2.toFixed(2) : "-", 
        "{{M_M3}}": quoteTotals["Muros"].m3 > 0 ? quoteTotals["Muros"].m3.toFixed(2) : "-", 
        "{{M_ML}}": quoteTotals["Muros"].ml > 0 ? quoteTotals["Muros"].ml.toFixed(2) : "-", 
        
        "{{L_M2}}": quoteTotals["Lajes"].m2 > 0 ? quoteTotals["Lajes"].m2.toFixed(2) : "-", 
        "{{L_M3}}": quoteTotals["Lajes"].m3 > 0 ? quoteTotals["Lajes"].m3.toFixed(2) : "-", 
        "{{L_ML}}": quoteTotals["Lajes"].ml > 0 ? quoteTotals["Lajes"].ml.toFixed(2) : "-", 
        
        "{{P_M2}}": quoteTotals["Piscinas"].m2 > 0 ? quoteTotals["Piscinas"].m2.toFixed(2) : "-", 
        "{{P_M3}}": quoteTotals["Piscinas"].m3 > 0 ? quoteTotals["Piscinas"].m3.toFixed(2) : "-", 
        "{{P_ML}}": quoteTotals["Piscinas"].ml > 0 ? quoteTotals["Piscinas"].ml.toFixed(2) : "-", 
        
        "{{FO_M2}}": quoteTotals["Fossos"].m2 > 0 ? quoteTotals["Fossos"].m2.toFixed(2) : "-", 
        "{{FO_M3}}": quoteTotals["Fossos"].m3 > 0 ? quoteTotals["Fossos"].m3.toFixed(2) : "-", 
        "{{FO_ML}}": quoteTotals["Fossos"].ml > 0 ? quoteTotals["Fossos"].ml.toFixed(2) : "-",
        
        "{{T_M2}}": quoteTotals["Tetos"].m2 > 0 ? quoteTotals["Tetos"].m2.toFixed(2) : "-",
        "{{T_M3}}": quoteTotals["Tetos"].m3 > 0 ? quoteTotals["Tetos"].m3.toFixed(2) : "-",
        "{{T_ML}}": quoteTotals["Tetos"].ml > 0 ? quoteTotals["Tetos"].ml.toFixed(2) : "-",
        
        "{{C_M2}}": quoteTotals["Colunas"].m2 > 0 ? quoteTotals["Colunas"].m2.toFixed(2) : "-",
        "{{C_M3}}": quoteTotals["Colunas"].m3 > 0 ? quoteTotals["Colunas"].m3.toFixed(2) : "-",
        "{{C_ML}}": quoteTotals["Colunas"].ml > 0 ? quoteTotals["Colunas"].ml.toFixed(2) : "-"
    };
    
    for (var tag in repMeds) { body.replaceText(tag, repMeds[tag]); }

    let subTotalBase = 0;
    let descontoTotalEuros = 0;
    const formatEuro = (num) => Number(num || 0).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    
    if (String(quoteData.workType).toUpperCase() === "RESTORE") {
        
        let totalRestoreValue = 0;
        
        for (let i = 0; i < payload.linhas.length; i++) {
            const l = payload.linhas[i];
            let rawQtd = Number(l.qtd) || 0;
            let rawPu = l.precoUnitario !== undefined ? l.precoUnitario : (l.pu !== undefined ? l.pu : (l.preco !== undefined ? l.preco : 0));
            if (typeof rawPu === 'string') rawPu = Number(rawPu.replace(',', '.')) || 0;
            let rawDesc = Number(l.descPerc) || 0;
            let rawTotal = l.totalLinha !== undefined ? l.totalLinha : (l.total !== undefined ? l.total : null);
            if (typeof rawTotal === 'string') rawTotal = Number(rawTotal.replace(',', '.')) || 0;

            if (rawTotal === null || rawTotal === 0) {
                rawTotal = (rawQtd * rawPu) * (1 - (rawDesc / 100));
            }

            let preDiscountLineTotal = rawTotal;
            if (rawDesc > 0 && rawDesc < 100) {
                preDiscountLineTotal = rawTotal / (1 - (rawDesc / 100));
            } else if (rawDesc === 100) {
                preDiscountLineTotal = rawQtd * rawPu; 
            }

            subTotalBase += preDiscountLineTotal;
            totalRestoreValue += rawTotal;
        }

        let cod500Val = Number(payload.cod500) || 0;
        subTotalBase += cod500Val;
        totalRestoreValue += cod500Val;
        
        descontoTotalEuros = subTotalBase - totalRestoreValue;

        const hasArtigos = payload.linhas.some(l => l.artigo && String(l.artigo).trim() !== "");

        const tables = body.getTables();
        let targetTable = null;
        let templateRow = null;
        let templateRowIndex = -1;

        for (let t = 0; t < tables.length; t++) {
          const table = tables[t];
          for (let r = 0; r < table.getNumRows(); r++) {
            let rowText = table.getRow(r).getText();
            if (rowText.includes("{{PU}}") || rowText.includes("{{REF}}") || rowText.includes("{{ARTIGO}}")) {
              targetTable = table;
              templateRow = table.getRow(r);
              templateRowIndex = r;
              break;
            }
          }
          if (targetTable) break;
        }

        if (hasArtigos && targetTable && templateRow) {
            let mapaArtigosMap = {};
            try {
                const mapaRes = getMapaQuantidades(payload.projeto);
                if (mapaRes && mapaRes.success && mapaRes.data) {
                    mapaRes.data.forEach(m => {
                        if (m.artigo) mapaArtigosMap[String(m.artigo).trim().toLowerCase()] = m;
                    });
                }
            } catch(e) {}

            let articleGroups = [];
            let articleMap = {};

            payload.linhas.forEach(l => {
                let artKey = (l.artigo && String(l.artigo).trim() !== "") ? String(l.artigo).trim() : "Outros";
                let artKeyLower = artKey.toLowerCase();

                let rawQtd = Number(l.qtd) || 0;
                let rawPu = l.precoUnitario !== undefined ? l.precoUnitario : (l.pu !== undefined ? l.pu : (l.preco !== undefined ? l.preco : 0));
                if (typeof rawPu === 'string') rawPu = Number(rawPu.replace(',', '.')) || 0;
                let rawDesc = Number(l.descPerc) || 0;
                let rawTotal = l.totalLinha !== undefined ? l.totalLinha : (l.total !== undefined ? l.total : null);
                if (typeof rawTotal === 'string') rawTotal = Number(rawTotal.replace(',', '.')) || 0;
                if (rawTotal === null || rawTotal === 0) {
                    rawTotal = (rawQtd * rawPu) * (1 - (rawDesc / 100));
                }

                let preDiscountLineTotal = rawTotal;
                if (rawDesc > 0 && rawDesc < 100) {
                    preDiscountLineTotal = rawTotal / (1 - (rawDesc / 100));
                } else if (rawDesc === 100) {
                    preDiscountLineTotal = rawQtd * rawPu; 
                }

                if (!articleMap[artKeyLower]) {
                    let grp = {
                        artigo: artKey,
                        lines: [],
                        totalLiquido: 0,
                        totalBruto: 0,
                        unidade: l.unidade || "m2",
                        qtdSoma: 0
                    };
                    articleMap[artKeyLower] = grp;
                    articleGroups.push(grp);
                }

                articleMap[artKeyLower].lines.push(l);
                articleMap[artKeyLower].totalLiquido += rawTotal;
                articleMap[artKeyLower].totalBruto += preDiscountLineTotal;
                articleMap[artKeyLower].qtdSoma += rawQtd;
                if (l.unidade) articleMap[artKeyLower].unidade = l.unidade;
            });

            let insertIndex = templateRowIndex;
            articleGroups.forEach(grp => {
                const newRow = targetTable.insertTableRow(insertIndex++, templateRow.copy());
                const mapaItem = mapaArtigosMap[grp.artigo.toLowerCase()];

                let artQtd = (mapaItem && Number(mapaItem.quantidade) > 0) ? Number(mapaItem.quantidade) : (grp.qtdSoma > 0 ? grp.qtdSoma : 1);
                let artUn = (mapaItem && mapaItem.unidade) ? mapaItem.unidade : (grp.unidade || "m2");
                let artTotal = grp.totalLiquido;
                let artPu = artQtd > 0 ? (artTotal / artQtd) : artTotal;

                newRow.replaceText("{{ARTIGO}}", grp.artigo);
                newRow.replaceText("{{REF}}", "400");
                
                if (newRow.getText().includes("{{DESC}}")) {
                    let artDesc = (mapaItem && mapaItem.descricao) ? mapaItem.descricao : "Sistema Integrado de Preservação e Reparação Estética de Betão Aparente (RESTORE). Tratamento global incluindo limpeza, reparação, coloração e proteção.";
                    newRow.replaceText("{{DESC}}", artDesc);
                }
                newRow.replaceText("{{UN}}", artUn);
                newRow.replaceText("{{QTD}}", artQtd.toString());
                newRow.replaceText("{{PU}}", "€ " + formatEuro(artPu));
                newRow.replaceText("{{D_PERC}}", "-");
                newRow.replaceText("{{TOTAL}}", "€ " + formatEuro(artTotal));

                for (let c = 0; c < newRow.getNumCells(); c++) {
                    let cellText = newRow.getCell(c).editAsText();
                    let textLen = cellText.getText().length;
                    if (textLen > 0) {
                        cellText.setBold(0, textLen - 1, false);
                        cellText.setFontSize(0, textLen - 1, 7);
                    }
                }
            });

            if (payload.cod500 > 0) {
                const r500 = targetTable.insertTableRow(insertIndex++, templateRow.copy());
                r500.replaceText("{{ARTIGO}}", "-");
                r500.replaceText("{{REF}}", "500");
                for (let c = 0; c < r500.getNumCells(); c++) {
                    let cell = r500.getCell(c);
                    if (cell.getText().trim() === "400") {
                        cell.setText("500");
                    }
                }
                r500.replaceText("{{DESC}}", "Transporte, Deslocação, Assistência Técnica e/ou Ajuste Valor Mínimo de Obra.");
                r500.replaceText("{{UN}}", "Glb");
                r500.replaceText("{{QTD}}", "1");
                r500.replaceText("{{PU}}", "€ " + formatEuro(payload.cod500));
                r500.replaceText("{{D_PERC}}", "0%");
                r500.replaceText("{{TOTAL}}", "€ " + formatEuro(payload.cod500));
                for (let c = 0; c < r500.getNumCells(); c++) {
                    let cellText = r500.getCell(c).editAsText();
                    let textLen = cellText.getText().length;
                    if (textLen > 0) {
                        cellText.setBold(0, textLen - 1, false);
                        cellText.setFontSize(0, textLen - 1, 7);
                    }
                }
            }

            targetTable.removeRow(insertIndex);
        } else {
            body.replaceText("{{ARTIGO}}", "-");
            body.replaceText("{{REF}}", "400");
            body.replaceText("{{PU}}", "€ " + formatEuro(subTotalBase));
            body.replaceText("{{D_PERC}}", "-");
            body.replaceText("{{TOTAL}}", "€ " + formatEuro(totalRestoreValue));
        }

    } else {
        const tables = body.getTables();
        let targetTable = null;
        let templateRow = null;
        let templateRowIndex = -1;

        for (let t = 0; t < tables.length; t++) {
          const table = tables[t];
          for (let r = 0; r < table.getNumRows(); r++) {
            if (table.getRow(r).getText().includes("{{REF}}")) {
              targetTable = table;
              templateRow = table.getRow(r);
              templateRowIndex = r;
              break;
            }
          }
          if (targetTable) break;
        }

        if (targetTable && templateRow) {
          let insertIndex = templateRowIndex;

          for (let i = 0; i < payload.linhas.length; i++) {
            const l = payload.linhas[i];
            const newRow = targetTable.insertTableRow(insertIndex++, templateRow.copy());

            let descricaoCompleta = String(l.longDesc).replace(/\n/g, ' ').trim(); 
            if (l.elemento && l.elemento.trim() !== "") descricaoCompleta += " - " + l.elemento.trim();
            if (l.notas && l.notas.trim() !== "") descricaoCompleta += " - " + l.notas.trim();
            descricaoCompleta += ".";

            let rawQtd = Number(l.qtd) || 0;
            let rawPu = l.precoUnitario !== undefined ? l.precoUnitario : (l.pu !== undefined ? l.pu : (l.preco !== undefined ? l.preco : 0));
            if (typeof rawPu === 'string') rawPu = Number(rawPu.replace(',', '.')) || 0;
            let rawDesc = Number(l.descPerc) || 0;
            let rawTotal = l.totalLinha !== undefined ? l.totalLinha : (l.total !== undefined ? l.total : null);
            if (typeof rawTotal === 'string') rawTotal = Number(rawTotal.replace(',', '.')) || 0;

            if (rawTotal === null || rawTotal === 0) {
                rawTotal = (rawQtd * rawPu) * (1 - (rawDesc / 100));
            }

            newRow.replaceText("{{ARTIGO}}", l.artigo || "-");
            newRow.replaceText("{{REF}}", l.ref || "-");
            newRow.replaceText("{{DESC}}", descricaoCompleta);
            newRow.replaceText("{{UN}}", l.unidade || "-");
            newRow.replaceText("{{QTD}}", rawQtd.toString());
            newRow.replaceText("{{PU}}", "€ " + formatEuro(rawPu));
            newRow.replaceText("{{D_PERC}}", rawDesc + "%");
            newRow.replaceText("{{TOTAL}}", "€ " + formatEuro(rawTotal));

            for (let c = 0; c < newRow.getNumCells(); c++) {
                let cellText = newRow.getCell(c).editAsText();
                let textLen = cellText.getText().length;
                if (textLen > 0) {
                    cellText.setBold(0, textLen - 1, false);
                    cellText.setFontSize(0, textLen - 1, 7);
                }
            }

            let preDiscountLineTotal = rawTotal;
            if (rawDesc > 0 && rawDesc < 100) {
                preDiscountLineTotal = rawTotal / (1 - (rawDesc / 100));
            } else if (rawDesc === 100) {
                preDiscountLineTotal = rawQtd * rawPu; 
            }

            subTotalBase += preDiscountLineTotal;
            descontoTotalEuros += (preDiscountLineTotal - rawTotal);
          }
          
          if (payload.cod500 > 0) {
            const r500 = targetTable.insertTableRow(insertIndex++, templateRow.copy());
            r500.replaceText("{{ARTIGO}}", "-");
            r500.replaceText("{{REF}}", "500");
            r500.replaceText("{{DESC}}", "Transporte, Deslocação, Assistência Técnica e/ou Ajuste Valor Mínimo de Obra.");
            r500.replaceText("{{UN}}", "Glb");
            r500.replaceText("{{QTD}}", "1");
            r500.replaceText("{{PU}}", "€ " + formatEuro(payload.cod500));
            r500.replaceText("{{D_PERC}}", "0%");
            r500.replaceText("{{TOTAL}}", "€ " + formatEuro(payload.cod500));
            
            for (let c = 0; c < r500.getNumCells(); c++) {
                let cellText = r500.getCell(c).editAsText();
                let textLen = cellText.getText().length;
                if (textLen > 0) {
                    cellText.setBold(0, textLen - 1, false);
                    cellText.setFontSize(0, textLen - 1, 7);
                }
            }
            
            subTotalBase += payload.cod500;
          }

          targetTable.removeRow(insertIndex);
        }
    }

    let strSubtotal = "€ " + formatEuro(subTotalBase);
    let strDesconto = descontoTotalEuros > 0 ? `€ ${formatEuro(descontoTotalEuros)}` : "-";
    let strTotalPagar = "€ " + formatEuro(payload.valorTotal);

    body.replaceText("{{SUBTOTAL}}", strSubtotal);
    body.replaceText("{{DESCONTO}}", strDesconto);
    body.replaceText("{{TOTAL_PAGAR}}", strTotalPagar);
    body.replaceText("{{TOTAL_EXTENSO}}", getExtenso(payload.valorTotal));
    body.replaceText("{{NOTAS}}", payload.observacoes || "");

    // 🚀 CORPORATE BANNER & PAGE FLOW PROTECTION (Tanking, Restore, Seal)
    // In Restore & Seal, the Page 4 full-bleed left banner (ANCHORED_IMAGE) is anchored to the "5 | ORÇAMENTO"
    // heading (or the paragraph right after it in Tanking). When "5 | ORÇAMENTO" sits at the very bottom of Page 3
    // while its table breaks onto Page 4, Google Docs renders Page 4's banner on Page 3 (stacked on top of Page 3's
    // banner) and leaves Page 4 without any banner!
    // Forcing "5 | ORÇAMENTO" to start at the top of Page 4 guarantees that both the heading, the Orçamento table,
    // and the Page 4 full-bleed left banner stay together on Page 4 with zero margins.
    try {
      for (let c = 0; c < body.getNumChildren(); c++) {
        let ch = body.getChild(c);
        if (ch.getType() === DocumentApp.ElementType.PARAGRAPH) {
          let p = ch.asParagraph();
          let pTxt = p.getText().trim();
          if (/^5\s*\|\s*OR[ÇC]AMENTO/i.test(pTxt)) {
            // Check if there is already an explicit page break right before "5 | ORÇAMENTO"
            let hasBreakBefore = false;
            for (let sub = 0; sub < p.getNumChildren(); sub++) {
              if (p.getChild(sub).getType() === DocumentApp.ElementType.PAGE_BREAK) {
                hasBreakBefore = true;
                break;
              }
            }
            if (!hasBreakBefore && c > 0) {
              let prev = body.getChild(c - 1);
              if (prev.getType() === DocumentApp.ElementType.PAGE_BREAK) {
                hasBreakBefore = true;
              } else if (prev.getType() === DocumentApp.ElementType.PARAGRAPH) {
                let prevP = prev.asParagraph();
                for (let sub = 0; sub < prevP.getNumChildren(); sub++) {
                  if (prevP.getChild(sub).getType() === DocumentApp.ElementType.PAGE_BREAK) {
                    hasBreakBefore = true;
                    break;
                  }
                }
              }
            }
            if (!hasBreakBefore) {
              p.insertPageBreak(0);
            }
            break;
          }
        }
      }
    } catch (bannerErr) {
      console.warn("Aviso ao proteger quebra de página de 5 | ORÇAMENTO: " + bannerErr.message);
    }

    let numChildren = body.getNumChildren();
    let i = numChildren - 1;
    
    while (i >= 0) {
      let child = body.getChild(i);
      if (child.getType() === DocumentApp.ElementType.PARAGRAPH) {
        let p = child.asParagraph();
        let text = p.getText().trim();
        if (text === "") {
            let hasImagesOrElements = (p.getPositionedImages && p.getPositionedImages().length > 0);
            if (!hasImagesOrElements) {
                for (let cIdx = 0; cIdx < p.getNumChildren(); cIdx++) {
                    if (p.getChild(cIdx).getType() !== DocumentApp.ElementType.TEXT) {
                        hasImagesOrElements = true;
                        break;
                    }
                }
            }
            if (hasImagesOrElements || i === numChildren - 1) {
                try {
                    p.setSpacingBefore(0);
                    p.setSpacingAfter(0);
                    p.setLineSpacing(1);
                } catch(e) {}
            } else {
                body.removeChild(child);
                numChildren--; 
            }
        } else {
            break;
        }
      } else {
          break;
      }
      i--;
    }

    // 🚀 THE FIX: Find the tag, replace with "Adjudicar Proposta", and make it clickable
    const basePortalUrl = typeof PUBLIC_PORTAL_URL !== 'undefined' ? PUBLIC_PORTAL_URL : "https://script.google.com/macros/s/AKfycbwBKmX3a-w4t_TnGw7Q0xEn9t98fMKYGjqt16Jhs4zWasF3YUH8YnFxMPa-ISYg937i3Q/exec";
    const portalLink = basePortalUrl + "?portal=" + shortPc;
    
    let linkElement = body.findText("{{LINK_PORTAL}}");
    if (linkElement) {
        let textObj = linkElement.getElement().editAsText();
        textObj.replaceText("{{LINK_PORTAL}}", "Adjudicar Proposta");
        textObj.setLinkUrl(portalLink);
        
        // Force it to look like a button label (White & Bold)
        textObj.setForegroundColor("#ffffff"); 
        textObj.setBold(true);
        textObj.setUnderline(false); // Removes the default link underline
    }

    doc.saveAndClose();

    let rawPdfBlob = tempFile.getAs(MimeType.PDF).setName(docName + ".pdf");
    const pdfBlob = (typeof compressPdfBlobIfConfigured === "function")
      ? compressPdfBlobIfConfigured(rawPdfBlob, docName + ".pdf", payload ? payload._ilovePdf : null)
      : rawPdfBlob;
    const finalPdfFile = comFolder.createFile(pdfBlob).setName(docName + ".pdf");
    tempFile.setTrashed(true);
    const finalPdfUrl = finalPdfFile.getUrl();

    const propSheet = finSs.getSheetByName("DB-Propostas_Valores");
    const pData = propSheet.getDataRange().getValues();
    let rIdx = -1;
    for (let j = 1; j < pData.length; j++) {
        if (String(pData[j][0]).trim() === payload.idProposta) {
            rIdx = j + 1;
            propSheet.getRange(rIdx, 12).setValue(payload.valorTotal); 
            propSheet.getRange(rIdx, 14).setValue(finalPdfUrl);        
            break;
        }
    }

    return { success: true, pdfUrl: finalPdfUrl };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function enviarEmailPropostaCliente(payload, pdfUrl) {
    try {
        // 1. Update Proposal State to show it has been processed
        payload.estado = "Aprovada - Enviada ao Cliente";
        savePropostaBackend(payload);

        // 2. Fetch CRM Data for Client Email
        const crmSs = typeof DB_SPREADSHEET_ID !== 'undefined' ? SpreadsheetApp.openById(DB_SPREADSHEET_ID) : SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
        const cliData = crmSs.getSheetByName("DB-Clientes").getDataRange().getValues();
        const contData = crmSs.getSheetByName("DB-Contactos").getDataRange().getValues();
        const normalizeText = (text) => String(text).trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

        let clientEmail = "";
        let dirTitle = "";
        let dirFirstName = "";

        const targetDirector = payload.contacto;
        const targetClient = payload.cliente;

        if (targetDirector !== "") {
            const dirStr = normalizeText(targetDirector);
            dirFirstName = String(targetDirector).trim().split(" ")[0]; 
            const dirMatch = contData.find(r => r[2] && normalizeText(r[2]).includes(dirStr));
            if (dirMatch && dirMatch[5] && String(dirMatch[5]).trim() !== "") {
                clientEmail = String(dirMatch[5]).trim();
                dirTitle = dirMatch[1] ? String(dirMatch[1]).trim() : "";
            }
        }

        // 🚀 THE FIX: Check targetClient directly in DB-Contactos for Clientes Particulares!
        if (!clientEmail && targetClient !== "" && normalizeText(targetClient) !== "particular") {
            const cliStr = normalizeText(targetClient);
            const contMatch = contData.find(r => r[2] && (normalizeText(r[2]).includes(cliStr) || cliStr.includes(normalizeText(r[2]))) && String(r[5]).includes("@"));
            if (contMatch && contMatch[5] && String(contMatch[5]).trim() !== "") {
                clientEmail = String(contMatch[5]).trim();
                dirTitle = contMatch[1] ? String(contMatch[1]).trim() : "";
                dirFirstName = String(contMatch[2]).trim().split(" ")[0];
            }
        }

        if (!clientEmail && targetClient !== "") {
            const cliStr = normalizeText(targetClient);
            const cliMatch = cliData.find(r => r[2] && normalizeText(r[2]).includes(cliStr));
            if (cliMatch && cliMatch[7] && String(cliMatch[7]).trim() !== "") { 
                clientEmail = String(cliMatch[7]).trim(); 
            }
        }

        if (clientEmail === "") throw new Error(`Email não encontrado no CRM para o destinatário.`);

        // 3. Prepare Base Proposal PDF
        const fileId = pdfUrl.match(/[-\w]{25,}/);
        if(!fileId) throw new Error("URL do PDF inválido.");
        const pdfBlob = DriveApp.getFileById(fileId[0]).getBlob();
        let finalAttachments = [pdfBlob]; 
        let attachedIds = new Set();
        attachedIds.add(fileId[0]); 

        // =========================================================================
        // 🚀 4. INDESTRUCTIBLE DEEP SCAN ENGINE
        // =========================================================================
        const finSs = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg");
        const quoteReq = carregarOrcamentoParaEdicao(payload.orcBase);
        const quoteData = quoteReq.success ? quoteReq.data : null;

        const cleanStr = (str) => String(str).trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

        let activeActivitiesRaw = [];
        let targetPc = payload.idProposta || payload.pcNumber || payload.orcBase;
        if (targetPc) targetPc = String(targetPc).split(" - ")[0].trim();

        if (payload.linhas && Array.isArray(payload.linhas) && payload.linhas.length > 0) {
            activeActivitiesRaw = payload.linhas.map(l => cleanStr(l.atividade));
        } else if (targetPc) {
            const itemsSheet = crmSs.getSheetByName("DB-Orcamentos_Linhas");
            if (itemsSheet) {
                const itemsData = itemsSheet.getDataRange().getValues();
                for (let i = 1; i < itemsData.length; i++) {
                    let rowPc = String(itemsData[i][3]).split(" - ")[0].trim();
                    if (rowPc === targetPc) {
                        let act = String(itemsData[i][11]).trim();
                        if (act) activeActivitiesRaw.push(cleanStr(act));
                    }
                }
            }
        } else if (quoteData && quoteData.linhas) {
            activeActivitiesRaw = quoteData.linhas.map(l => cleanStr(l.atividade));
        }

        let activeActivityIds = [];
        let activeProducts = [...activeActivitiesRaw]; 

        try {
            const PRECIOS_ID = typeof TABLA_PRECIOS_ID !== 'undefined' ? TABLA_PRECIOS_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
            const matrizSs = SpreadsheetApp.openById(PRECIOS_ID);
            let recipesSheet = matrizSs.getSheetByName("DB_Recipes") || matrizSs.getSheetByName("DB-Recipes");
            
            if (recipesSheet) {
                const rData = recipesSheet.getDataRange().getValues();
                for (let i = 1; i < rData.length; i++) {
                    const actName = cleanStr(rData[i][1]); 
                    if (!actName || actName.length < 2) continue;
                    
                    if (activeActivitiesRaw.some(quoteAct => quoteAct.includes(actName) || actName.includes(quoteAct))) {
                        activeActivityIds.push(cleanStr(rData[i][0])); 
                        activeProducts.push(cleanStr(rData[i][3])); 
                        activeProducts.push(cleanStr(rData[i][2])); 
                    }
                }
            }
        } catch (errRec) {
            console.log("Erro Recipes: " + errRec.message);
        }

        let aliases = [];
        activeProducts.forEach(p => {
            if (p.includes("seal plug") || p.includes("tiges")) aliases.push("tampoes");
            if (p.includes("seal ring") || p.includes("aneis")) aliases.push("aneis hidroexpansivos");
            if (p.includes("mws")) aliases.push("junta mws", "mws");
            if (p.includes("epem")) aliases.push("epem");
            if (p.includes("epel")) aliases.push("epel");
            if (p.includes("epdm")) aliases.push("epdm");
        });
        activeProducts.push(...aliases);

        const docsSheet = finSs.getSheetByName("DB-Documentos");
        if (docsSheet) {
            const dData = docsSheet.getDataRange().getValues();
            for (let i = 1; i < dData.length; i++) {
                let docId = String(dData[i][1]).trim();
                if (!docId || attachedIds.has(docId)) continue;

                let triggerType = cleanStr(dData[i][2]).toUpperCase(); 
                let triggerValue = String(dData[i][3]).trim(); 
                let triggers = triggerValue.split(',').map(s => cleanStr(s)); 
                
                let shouldAttach = false;

                if (triggerType === "ALWAYS" || triggerType === "GLOBAL") {
                    shouldAttach = true;
                } else if (triggerType === "WORK TYPE" || triggerType === "WORK_TYPE") {
                    let quoteWt = payload.workType || (quoteData ? quoteData.workType : "");
                    if (quoteWt && triggers.includes(cleanStr(quoteWt))) shouldAttach = true;
                } else if (triggerType === "ACTIVITY") {
                    if (activeActivityIds.some(id => triggers.includes(id))) shouldAttach = true;
                } else if (triggerType === "PRODUCT") {
                    if (activeProducts.some(p => triggers.some(t => p.includes(t) || t.includes(p)))) shouldAttach = true;
                }

                if (shouldAttach) {
                    try {
                        let attachFile = DriveApp.getFileById(docId);
                        finalAttachments.push(attachFile.getBlob());
                        attachedIds.add(docId);
                    } catch(e) {}
                }
            }
        }
        // =========================================================================

        // 5. Compose Email
        const emailDb = finSs.getSheetByName("DB-Email_Bodies").getDataRange().getValues();
        let wt = payload.workType || (quoteData ? quoteData.workType : "");
        const emailMatch = emailDb.find(r => r[0] === wt);
        const shortPc = payload.idProposta.split(" - ")[0];
        
        const subj = emailMatch ? emailMatch[1] : `Proposta Comercial: ${shortPc}`;
        let rawBody = emailMatch ? emailMatch[2] : "Segue em anexo a nossa proposta.";

        let formatDirectorName = dirTitle ? (dirTitle + " " + dirFirstName) : (dirFirstName || "Cliente");
        let formattedBody = rawBody
            .replace(/{{TITULO_DIRECTOR}}/gi, formatDirectorName)
            .replace(/{{PC}}/gi, shortPc)
            .replace(/{{PROJECT}}/gi, payload.projeto || "")
            .replace(/\n/g, '<br>'); 
        
        // 🚀 THE FIX: Inject the bold green HTML button into the email body
        const basePortalUrlEmail = typeof PUBLIC_PORTAL_URL !== 'undefined' ? PUBLIC_PORTAL_URL : "https://script.google.com/macros/s/AKfycbwBKmX3a-w4t_TnGw7Q0xEn9t98fMKYGjqt16Jhs4zWasF3YUH8YnFxMPa-ISYg937i3Q/exec";
        const portalLink = basePortalUrlEmail + "?portal=" + shortPc;
        const htmlButton = `
            <div style="margin: 30px 0;">
                <a href="${portalLink}" style="background-color: #16a34a; color: #ffffff; padding: 14px 28px; text-decoration: none; font-size: 16px; font-weight: bold; border-radius: 6px; display: inline-block;">
                    ✅ Adjudicar Proposta
                </a>
            </div>
        `;

        const HTML_SIGNATURE = `<br><br><div style="font-family: Arial, sans-serif; color: #333; font-size: 14px;"><p>Qualquer questão suplementar, encontro-me ao dispor.</p><p>Cumprimentos,</p><p><strong>Departamento Comercial</strong></p><br><img src="https://concretecare.pt/wp-content/uploads/2022/10/Logo-Concretecare.png" alt="ConcreteCare Logo" style="max-height: 100px; width: auto;"><p><a href="http://www.concretecare.pt" style="color: #0056b3; text-decoration: none;">www.concretecare.pt</a></p></div>`;
        
        let finalHtmlEmail = `<div style="font-family: Arial, sans-serif; font-size: 14px; color: #333;">` + formattedBody + htmlButton + HTML_SIGNATURE + `</div>`;

        // CREATES A DRAFT INSTEAD OF SENDING AUTOMATICALLY!
        let draft = GmailApp.createDraft(clientEmail, subj, "Ative o formato HTML para visualizar este email.", {
            htmlBody: finalHtmlEmail,
            attachments: finalAttachments
        });

        return { success: true, draftLink: `https://mail.google.com/mail/u/0/#drafts?compose=${draft.getMessageId()}` };
    } catch(e) {
        return { success: false, message: e.message };
    }
}

function runDatabaseSyncAndRepair() {
  const ssProp = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
  const propSheet = ssProp.getSheetByName("DB-Propostas");
  const valSheet = ssProp.getSheetByName("DB-Orcamentos_Valores");

  // 1. Get all data from DB-Propostas (The Source of Truth for Sent Quotes)
  const pData = propSheet.getDataRange().getValues();
  
  // 2. Get current data from DB-Orcamentos_Valores
  const vData = valSheet.getDataRange().getValues();

  // 3. Prepare a Map to hold the unified records
  let unifiedMap = new Map();

  // Load existing Drafts/Records from DB-Orcamentos_Valores
  for(let i = 1; i < vData.length; i++) {
     let pc = String(vData[i][0]).trim();
     if(!pc) continue;
     unifiedMap.set(pc, {
         pc: pc,
         client: String(vData[i][1]).trim(),
         project: String(vData[i][2]).trim(),
         value: parseFloat(vData[i][3]) || 0, // In case there was data here
         status: String(vData[i][4]).trim() || "A Editar",
         json: String(vData[i][5]).trim() || "", // The missing JSON payload!
         date: vData[i][6] || new Date()
     });
  }

  // 4. Merge data from DB-Propostas (Overwrite with finalized data & inject missing ones)
  for(let i = 1; i < pData.length; i++) {
     let pc = String(pData[i][1]).trim(); // Col B: PC Number
     if(!pc) continue;

     let client = String(pData[i][2]).trim();
     let project = String(pData[i][3]).trim();
     let rawValor = pData[i][7];
     let value = 0;
     
     // Clean the currency format just in case
     if (typeof rawValor === 'number') { value = rawValor; } 
     else if (typeof rawValor === 'string') {
        let limpo = rawValor.replace(/[^0-9,.-]/g, '').replace(/\./g, '').replace(',', '.');
        value = parseFloat(limpo) || 0;
     }
     
     let status = String(pData[i][13]).trim() || "Enviada";
     let date = pData[i][0] || new Date();

     if(unifiedMap.has(pc)) {
        // Update existing record with finalized truth from DB-Propostas
        let existing = unifiedMap.get(pc);
        existing.client = client || existing.client;
        existing.project = project || existing.project;
        existing.value = value;
        existing.status = status;
        // Keep the json intact if it already existed
        unifiedMap.set(pc, existing);
     } else {
        // Missing completely in DB-Orcamentos_Valores! Inject it.
        unifiedMap.set(pc, {
           pc: pc,
           client: client,
           project: project,
           value: value,
           status: status,
           json: "", // Old sent quotes won't have the engine JSON, which is normal
           date: date
        });
     }
  }

  // 5. Clear and Rebuild DB-Orcamentos_Valores with the correct structure
  valSheet.clear();
  let newHeaders = ["PC Number", "Client", "Project", "Total Value", "Status", "JSON Save Data", "Timestamp"];
  valSheet.appendRow(newHeaders);
  
  // Format Header Row
  valSheet.getRange("A1:G1").setFontWeight("bold").setBackground("#d9ead3");

  // Convert map to array
  let finalRows = [];
  unifiedMap.forEach(record => {
     finalRows.push([record.pc, record.client, record.project, record.value, record.status, record.json, record.date]);
  });

  // Sort alphabetically by PC Number
  finalRows.sort((a,b) => a[0].localeCompare(b[0]));

  // Write the perfect data back to the sheet
  if(finalRows.length > 0) {
     valSheet.getRange(2, 1, finalRows.length, 7).setValues(finalRows);
  }

  Logger.log("Sync Complete! DB-Orcamentos_Valores now has " + finalRows.length + " matched rows and 7 columns.");
}

/**
 * This is the 'Bridge' function. 
 * It takes a PC Number from the HTML list and tells the app to fetch 
 * the saved JSON data so it can open the editor.
 */
/**
 * This is the 'Bridge' function. 
 * It takes a PC Number from the HTML list and tells the app to fetch 
 * the saved JSON data so it can open the editor.
 */

function carregarOrcamentoParaEdicao(pcFull) {
  try {
    const finSs = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg");
    const logSheet = finSs.getSheetByName("DB-Orcamentos_Valores");
    const data = logSheet.getDataRange().getValues();
    
    let quoteData = null; 
    let savedNomeOrc = "";
    let savedRowClient = "";
    let savedRowProject = "";
    let savedRowIdProjeto = "";

    // 1. TRY THE JSON SHIELD
    for (let i = data.length - 1; i >= 1; i--) {
      if (String(data[i][0]).trim() === String(pcFull).trim()) {
        savedRowClient = String(data[i][1] || "").trim();
        savedRowProject = String(data[i][2] || "").trim();
        savedRowIdProjeto = data[i].length > 11 ? String(data[i][11] || "").trim() : "";
        savedNomeOrc = data[i].length > 16 ? String(data[i][16] || "").trim() : "";
        const jsonStr = String(data[i][5]).trim(); 
        
        if (jsonStr && jsonStr !== "undefined" && jsonStr !== "null") {
          let parsedData = JSON.parse(jsonStr);
          if (!savedNomeOrc) {
              savedNomeOrc = inferQuoteNameFromParsed(parsedData);
          }
          
          if (Object.keys(parsedData).length > 0 && Array.isArray(parsedData.linhas)) {
              parsedData.zona = parsedData.zona || String(data[i][8] || "").trim();
              parsedData.localidade = parsedData.localidade || String(data[i][9] || "").trim();
              parsedData.betonagens = parsedData.betonagens || String(data[i][10] || "").trim();
              parsedData.nomeOrcamento = parsedData.nomeOrcamento || parsedData.quoteName || savedNomeOrc || "";
              
              quoteData = parsedData; 
          }
        }
        break; 
      }
    }
    
    let fallbackResult = null;
    // 2. TRIGGER THE FALLBACK IF SHIELD WAS EMPTY
    if (!quoteData) {
        fallbackResult = getQuoteDetails(pcFull);
        if (fallbackResult && fallbackResult.success) {
           quoteData = JSON.parse(JSON.stringify(fallbackResult.data));
           if (savedNomeOrc && !quoteData.nomeOrcamento) quoteData.nomeOrcamento = savedNomeOrc;
        }
        
        // 🚀 THE FIX: If STILL empty, check if it's a known Rascunho in the DB and brute-force initialize it
        if (!quoteData) {
            for (let i = data.length - 1; i >= 1; i--) {
                if (String(data[i][0]).trim() === String(pcFull).trim()) {
                    if (String(data[i][4]).trim() === "Rascunho") {
                        quoteData = { pcNumber: pcFull, linhas: [], status: "Rascunho", nomeOrcamento: savedNomeOrc || "" };
                    }
                    break;
                }
            }
        }
    }

    // 2.5 RESOLVE CLIENT, CONTACT & ALL RELATED PROJECT ENTITIES FROM DB-PROJETOS
    if (quoteData) {
        const isPlaceholderClient = (val) => {
            const s = String(val || "").trim().toLowerCase();
            return !s || s === "-" || s === "interno" || s === "cliente desconhecido" || s === "n/d" || s === "desconhecido" || s === "entidade a definir";
        };
        const isPlaceholderContact = (val) => {
            const s = String(val || "").trim().toLowerCase();
            return !s || s === "-" || s === "comercial / técnico" || s === "comercial / tecnico" || s === "n/d" || s.includes("selecione");
        };

        const rawQuoteHadExplicitContact = !isPlaceholderContact(quoteData.contacto) || !isPlaceholderContact(quoteData.diretor);

        if (isPlaceholderClient(quoteData.cliente) && !isPlaceholderClient(savedRowClient)) {
            quoteData.cliente = savedRowClient;
        }
        if ((!quoteData.projeto || quoteData.projeto === "Desconhecido") && savedRowProject) {
            quoteData.projeto = savedRowProject;
        }
        if (!quoteData.idProjeto && savedRowIdProjeto) {
            quoteData.idProjeto = savedRowIdProjeto;
        }
        if (isPlaceholderContact(quoteData.contacto) && !isPlaceholderContact(quoteData.diretor)) {
            quoteData.contacto = quoteData.diretor;
        }

        try {
            const crmSs = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
            const projSheet = crmSs.getSheetByName("DB-Projetos");
            if (projSheet) {
                const projData = projSheet.getDataRange().getValues();
                let targetProjId = String(quoteData.idProjeto || savedRowIdProjeto || "").trim();
                if (!targetProjId && pcFull) {
                    const mCode = String(pcFull).match(/^O-(\d{5})/i);
                    if (mCode) targetProjId = "PRJ-" + mCode[1];
                }
                const targetProjName = String(quoteData.projeto || savedRowProject || "").trim().toLowerCase();
                for (let p = 1; p < projData.length; p++) {
                    const rowId = String(projData[p][0] || "").trim();
                    const rowName = String(projData[p][1] || "").trim();
                    if ((targetProjId && rowId === targetProjId) || (targetProjName && targetProjName !== "desconhecido" && rowName.toLowerCase() === targetProjName)) {
                        const projEmp = String(projData[p][2] || "").trim();
                        const projDir = String(projData[p][5] || "").trim();
                        const projEnc = String(projData[p][6] || "").trim();
                        const projProm = String(projData[p][8] || "").trim();
                        const projContProm = String(projData[p][9] || "").trim();
                        const projArq = String(projData[p][10] || "").trim();
                        const projContArq = String(projData[p][11] || "").trim();
                        const projEng = String(projData[p][12] || "").trim();
                        const projContEng = String(projData[p][13] || "").trim();
                        const projFisc = String(projData[p][14] || "").trim();
                        const projContFisc = String(projData[p][15] || "").trim();
                        const fonteRaw = String(projData[p][18] || "").trim();
                        const fonte = fonteRaw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

                        if (!quoteData.idProjeto && rowId) quoteData.idProjeto = rowId;
                        if ((!quoteData.projeto || quoteData.projeto === "Desconhecido") && rowName) quoteData.projeto = rowName;

                        quoteData.entidadesProjeto = {
                            id: rowId,
                            nomeProjeto: rowName,
                            fonteProcesso: fonteRaw,
                            cliente: projEmp,
                            diretorObra: projDir,
                            encarregado: projEnc,
                            promotor: projProm,
                            contPromotor: projContProm,
                            arquitetura: projArq,
                            arquiteto: projContArq,
                            engenharia: projEng,
                            engenheiro: projContEng,
                            fiscalizacao: projFisc,
                            engFiscal: projContFisc
                        };

                        // Build ordered entity/contact pairs prioritizing fonteProcesso, then Promotor, Empreiteiro Geral, Arquitetura, Engenharia, Fiscalizacao
                        const pairByFonte = {
                            "cliente": { emp: projEmp, cont: projDir || projEnc, papel: "Empreiteiro Geral" },
                            "empreiteiro": { emp: projEmp, cont: projDir || projEnc, papel: "Empreiteiro Geral" },
                            "promotor": { emp: projProm, cont: projContProm, papel: "Promotor / Dono de Obra" },
                            "dono de obra": { emp: projProm, cont: projContProm, papel: "Promotor / Dono de Obra" },
                            "arquitetura": { emp: projArq, cont: projContArq, papel: "Atelier de Arquitetura" },
                            "engenharia": { emp: projEng, cont: projContEng, papel: "Gabinete de Engenharia" },
                            "fiscalizacao": { emp: projFisc, cont: projContFisc, papel: "Fiscalização" }
                        };
                        const orderedPairs = [];
                        if (fonte && pairByFonte[fonte]) orderedPairs.push(pairByFonte[fonte]);
                        orderedPairs.push(
                            { emp: projProm, cont: projContProm, papel: "Promotor / Dono de Obra" },
                            { emp: projEmp, cont: projDir || projEnc, papel: "Empreiteiro Geral" },
                            { emp: projArq, cont: projContArq, papel: "Atelier de Arquitetura" },
                            { emp: projEng, cont: projContEng, papel: "Gabinete de Engenharia" },
                            { emp: projFisc, cont: projContFisc, papel: "Fiscalização" }
                        );

                        const seenEnts = {};
                        quoteData.entidadesLista = [];
                        orderedPairs.forEach(pr => {
                            if (pr && !isPlaceholderClient(pr.emp)) {
                                const key = String(pr.emp).trim().toLowerCase();
                                if (!seenEnts[key]) {
                                    seenEnts[key] = true;
                                    quoteData.entidadesLista.push({
                                        nome: String(pr.emp).trim(),
                                        contacto: !isPlaceholderContact(pr.cont) ? String(pr.cont).trim() : "",
                                        papel: pr.papel || "Entidade Relacionada"
                                    });
                                }
                            }
                        });

                        // If quote had no explicit contact and Processo Enviado Por (fonte) points to a valid entity, prefer the fonte entity
                        const fontePair = fonte ? pairByFonte[fonte] : null;
                        if (isPlaceholderClient(quoteData.cliente) || (!rawQuoteHadExplicitContact && fontePair && !isPlaceholderClient(fontePair.emp))) {
                            const bestPair = (fontePair && !isPlaceholderClient(fontePair.emp))
                                ? fontePair
                                : orderedPairs.find(pr => !isPlaceholderClient(pr.emp));
                            if (bestPair) {
                                quoteData.cliente = bestPair.emp;
                                if (isPlaceholderContact(quoteData.contacto) && !isPlaceholderContact(bestPair.cont)) {
                                    quoteData.contacto = bestPair.cont;
                                }
                            }
                        }
                        if (isPlaceholderContact(quoteData.contacto)) {
                            // ONLY match contact belonging to the resolved client (never cross-assign another entity's contact)
                            const normS = s => String(s || "").trim().toLowerCase();
                            const matchingPair = orderedPairs.find(pr => !isPlaceholderClient(pr.emp) && normS(pr.emp) === normS(quoteData.cliente) && !isPlaceholderContact(pr.cont));
                            if (matchingPair) {
                                quoteData.contacto = matchingPair.cont;
                            }
                        }
                        if (isPlaceholderContact(quoteData.diretor) && !isPlaceholderContact(quoteData.contacto)) {
                            quoteData.diretor = quoteData.contacto;
                        }
                        break;
                    }
                }
            }
            // If client is known but contact is still placeholder, look up DB-Contactos for a contact belonging to this client
            if (!isPlaceholderClient(quoteData.cliente) && isPlaceholderContact(quoteData.contacto)) {
                const allContacts = getContactosData();
                const cleanC = s => String(s || "").trim().toLowerCase();
                const targetCliLow = cleanC(quoteData.cliente);
                const matchedCont = allContacts.find(c => cleanC(c.empresa) === targetCliLow && !isPlaceholderContact(c.nome));
                if (matchedCont) {
                    quoteData.contacto = matchedCont.nome;
                    if (isPlaceholderContact(quoteData.diretor)) quoteData.diretor = matchedCont.nome;
                }
            }
        } catch (projResolveErr) {
            console.log("Aviso: Falha ao resolver cliente/contacto do projeto - " + projResolveErr.message);
        }
    }

    // 3. PHASE 3: FETCH PAYMENT CONFIGURATION BEFORE RETURNING
    if (quoteData) {
        quoteData.paymentConfig = { disponiveis: [], porDefeito: [] }; 
        
        try {
            let workType = quoteData.tipoObra || quoteData.tipoTrabalho;
            if (!workType && quoteData.linhas && quoteData.linhas.length > 0) {
                workType = quoteData.linhas[0].tipoObra || quoteData.linhas[0].tipoTrabalho || quoteData.linhas[0].atividade; 
            }

            if (workType) {
                const crmSs = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"); 
                const confSheet = crmSs.getSheetByName("Config-Pagamentos");
                
                if (confSheet) {
                    const confData = confSheet.getDataRange().getValues();
                    for (let r = 1; r < confData.length; r++) {
                        if (String(confData[r][0]).trim().toLowerCase() === String(workType).trim().toLowerCase()) {
                            let disp = String(confData[r][1]).split(',').map(s => s.trim()).filter(s => s !== "");
                            let def = String(confData[r][2]).split(',').map(s => s.trim()).filter(s => s !== "");
                            
                            quoteData.paymentConfig.disponiveis = disp;
                            quoteData.paymentConfig.porDefeito = def;
                            break;
                        }
                    }
                }
            }
        } catch (configErr) {
            console.log("Aviso: Falha ao carregar Config-Pagamentos - " + configErr.message);
        }

        // 4. 🚀 PHASE 4: FETCH THE REJECTION JUSTIFICATION FROM PIPELINE
        try {
            const PIPELINE_ID = typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
            const pipeSs = SpreadsheetApp.openById(PIPELINE_ID);
            const pipeSheet = pipeSs.getSheetByName("Pipeline"); 
            
            if (pipeSheet) {
                const pipeData = pipeSheet.getDataRange().getValues();
                const targetPc = String(pcFull).trim();
                
                // Use Family ID matching so it catches versions (.A.2 etc)
                const getFamilyId = (fullId) => {
                    if (!fullId) return "";
                    let raw = String(fullId).split(" - ")[0].trim();
                    let parts = raw.split(".");
                    if (parts.length === 4 && raw.startsWith("O-")) return parts[0] + "." + parts[2]; 
                    return parts[0]; 
                };
                
                const targetBase = getFamilyId(targetPc);
                
                for (let i = 1; i < pipeData.length; i++) {
                    let rowPcFull = String(pipeData[i][4]).trim(); 
                    let rowBasePc = getFamilyId(rowPcFull);
                    
                    if (rowBasePc === targetBase && targetBase !== "") {
                        let statusKanban = String(pipeData[i][8]).trim(); // Col I
                        let comentarios = String(pipeData[i][17]).trim(); // Col R (Index 17)
                        
                        // 🚀 THE FIX: Only attach if it is ACTIVELY in Revision AND has a comment.
                        if (statusKanban.toLowerCase().includes("revis") && comentarios.includes("DEVOLVIDO PELA DIREÇÃO")) {
                            quoteData.motivoRejeicao = comentarios || "Motivo da devolução não especificado.";
                        }
                        break;
                    }
                }
            }
        } catch (pipeErr) {
            console.log("Aviso: Falha ao procurar motivo de rejeição - " + pipeErr.message);
        }

        // Return the fully augmented payload!
        return { success: true, data: quoteData };
    }
    
    // If we reach here, neither the JSON shield nor the fallback worked properly,
    // BUT if we are here we did NOT throw an error.
    return { success: false, message: "Não foi possível reconstruir os dados do orçamento " + pcFull + ". Detalhe: " + (fallbackResult && fallbackResult.message ? fallbackResult.message : "Sem dados.") };

  } catch(e) {
    return { success: false, message: "Erro ao abrir orçamento: " + e.message };
  }
}

function getDigitalTakeoffData(projectName) {
  try {
    const dbId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
    const crmSs = SpreadsheetApp.openById(dbId);
    const medSheet = crmSs.getSheetByName("DB-Medicoes");

    let medicoes = [];
    let latestImageUrl = "";
    let imgBase64 = "";

    // 1. Fetch the data directly from the DB-Medicoes tab
    if (medSheet) {
      const data = medSheet.getDataRange().getValues();
      
      for (let i = 1; i < data.length; i++) {
        let rowProject = String(data[i][1]).trim();
        
        if (rowProject.toLowerCase() === String(projectName).trim().toLowerCase()) {
          medicoes.push({
            categoria: String(data[i][2]),
            descricao: String(data[i][3]),
            m3: parseFloat(data[i][4]) || 0,
            m2: parseFloat(data[i][5]) || 0,
            ml: parseFloat(data[i][6]) || 0
          });
          
          // Since it reads top to bottom, the last row's image link will be the "latest" one
          let link = String(data[i][7]).trim();
          if (link !== "" && link !== "Sem Imagem") {
              latestImageUrl = link;
          }
        }
      }
    }

    // 2. If we have a saved Blueprint image link, convert it to Base64 for the UI Canvas
    if (latestImageUrl) {
        try {
            // Extract the Drive File ID from the URL (e.g., https://drive.google.com/file/d/ID_HERE/view)
            let fileIdMatch = latestImageUrl.match(/[-\w]{25,}/);
            if (fileIdMatch && fileIdMatch[0]) {
                let file = DriveApp.getFileById(fileIdMatch[0]);
                let blob = file.getBlob();
                imgBase64 = "data:" + blob.getContentType() + ";base64," + Utilities.base64Encode(blob.getBytes());
            }
        } catch (imgErr) {
            console.warn("Aviso: Não foi possível converter a imagem da planta.", imgErr);
        }
    }

    return { success: true, medicoes: medicoes, imageBase64: imgBase64 };
    
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// =========================================================================
// 🚀 STUB GENERATOR: Reserves a new O-Number for Technical Quotes
// =========================================================================
function generateQuoteStub(processName) {
  try {
    const ss = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
    const logSheet = ss.getSheetByName("DB-Orcamentos_Valores");

    // 1. Get current Date & 2-Digit Year
    const today = new Date();
    const year2Digit = String(today.getFullYear()).slice(-2);

    // 2. Scan Column A for the highest Sequence of this year
    let maxSeq = 0;
    const ids = logSheet.getRange("A:A").getValues().flat().filter(String);
    
    ids.forEach(idStr => {
      // Looks for O-26XXX
      if (String(idStr).startsWith("O-" + year2Digit)) {
        const seqMatch = String(idStr).match(/O-\d{2}(\d{3})/);
        if (seqMatch) {
          let s = parseInt(seqMatch[1], 10);
          if (s > maxSeq) maxSeq = s;
        }
      }
    });
    
    const nextSeq = maxSeq + 1;
    const seqPadded = ("000" + nextSeq).slice(-3);
    
    // 3. Build the O-Stub String (00 is a placeholder until WorkType is selected)
    const newQuoteNumber = `O-${year2Digit}${seqPadded}.00.A.1`;
    
    // 4. Create the blank draft row in DB-Orcamentos_Valores
    const emptyPayload = {
      cliente: "Interno",
      projeto: processName,
      pcNumber: newQuoteNumber,
      status: "Rascunho",
      linhas: [],
      valorTotal: 0
    };
    
    const newRowData = [
      newQuoteNumber,               // A: PC/O Number
      "Interno",                    // B: Client (Technical quotes are internal)
      processName,                  // C: Project
      0,                            // D: Total Value
      "Rascunho",                   // E: Status
      JSON.stringify(emptyPayload), // F: JSON Save Data
      today,                        // G: Timestamp
      "Sistema (Rascunho)"          // H: Criado por
    ];
    
    logSheet.appendRow(newRowData);
    
    return { success: true, stubId: newQuoteNumber };

  } catch (e) {
    return { success: false, message: e.message };
  }
}

// =========================================================================
// 🚀 HELPER: Get 2-Digit WorkType Index
// =========================================================================
function getWorkTypeIndexString(wtName) {
  if (!wtName) return "00";
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName('DB-WorkTypes');
    if (!sheet) return "00";
    
    const data = sheet.getDataRange().getValues();
    let index = 1;
    for (let i = 1; i < data.length; i++) { // Skip header
      if (String(data[i][0]).trim().toLowerCase() === String(wtName).trim().toLowerCase()) {
        return String(index).padStart(2, '0');
      }
      if (String(data[i][0]).trim() !== "") index++;
    }
  } catch(e) {}
  return "00";
}

// =========================================================================
// 🚀 STUB GENERATOR: Commercial Proposals
// =========================================================================
function generatePropostaStub(userEmail) {
  try {
    const ss = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg");
    const propSheet = ss.getSheetByName("DB-Propostas_Valores");

    const today = new Date();
    const year2Digit = String(today.getFullYear()).slice(-2);

    let maxSeq = 0;
    
    const data = propSheet.getRange("A:A").getValues();
    for (let i = 0; i < data.length; i++) {
        let idStr = String(data[i][0] || "").trim();
        if (idStr.startsWith("PC-" + year2Digit)) {
            const seqMatch = idStr.match(/PC-\d{2}(\d{3})/);
            if (seqMatch) {
                let s = parseInt(seqMatch[1], 10);
                if (s > maxSeq) maxSeq = s;
            }
        }
    }

    const nextSeq = maxSeq + 1;
    const seqPadded = ("000" + nextSeq).slice(-3);
    const newPcNumber = `PC-${year2Digit}${seqPadded}`;
    const user = userEmail || "Sistema"; // 🚀 THE FIX

    propSheet.appendRow([
      newPcNumber,      
      "",               
      new Date(),       
      user,             
      "Rascunho",       
      "",               
      "",               
      "",               
      "",               
      "",               
      "",               
      0,                
      "",               
      "",               
      "",               
      new Date(),       
      "",               
      "",               
      "{}"              
    ]);
    
    SpreadsheetApp.flush();

    return { success: true, pcId: newPcNumber };
  } catch(e) {
    return { success: false, message: "Erro ao gerar ID: " + e.message };
  }
}

function apagarOrcamentoBackend(pcFull) {
  try {
    const finSs = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
    const logSheet = finSs.getSheetByName("DB-Orcamentos_Valores");
    const logData = logSheet.getDataRange().getValues();

    let deleted = false;
    
    // 1. Delete the main quote record from DB-Orcamentos_Valores
    for (let i = logData.length - 1; i >= 1; i--) {
      if (String(logData[i][0]).trim() === String(pcFull).trim()) {
        logSheet.deleteRow(i + 1);
        deleted = true;
        break; // Found and deleted
      }
    }

    if (!deleted) return { success: false, message: "Orçamento não encontrado na base de dados financeira." };

    // 2. Clean up the individual lines in the CRM (DB-Orcamentos_Linhas)
    const crmSs = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const itemsSheet = crmSs.getSheetByName("DB-Orcamentos_Linhas");
    if (itemsSheet) {
        const itemsData = itemsSheet.getDataRange().getValues();
        const baseIncomingPc = String(pcFull).split(" - ")[0].split(".")[0].trim();
        for (let i = itemsData.length - 1; i >= 1; i--) {
          if (itemsData[i][3]) {
             let itemBasePc = String(itemsData[i][3]).split(" - ")[0].split(".")[0].trim();
             if (itemBasePc === baseIncomingPc) { itemsSheet.deleteRow(i + 1); }
          }
        }
    }

    // 3. Clean up the associated Checklist (DB-Checklist_Obras)
    const clSheet = crmSs.getSheetByName("DB-Checklist_Obras");
    if (clSheet) {
        const clData = clSheet.getDataRange().getValues();
        const baseIncomingPc = String(pcFull).split(" - ")[0].split(".")[0].trim();
        for (let i = clData.length - 1; i >= 1; i--) {
          if (clData[i][2]) {
             let clBasePc = String(clData[i][2]).split(" - ")[0].split(".")[0].trim();
             if (clBasePc === baseIncomingPc) { clSheet.deleteRow(i + 1); }
          }
        }
    }

    return { success: true };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function dispararEmailBoasVindas(nomeProcesso, obraId) {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const processosSheet = ss.getSheetByName("DB-Processos");
    const contactosSheet = ss.getSheetByName("DB-Contactos");

    // 1. Find the Process and its Entities
    const pData = processosSheet.getDataRange().getValues();
    let entidades = [];
    
    for (let i = 1; i < pData.length; i++) {
      // Assuming Column B (index 1) is the Process Name in DB-Processos
      if (String(pData[i][1]).trim() === String(nomeProcesso).trim() || String(pData[i][0]).trim() === String(nomeProcesso).trim()) { 
        
        let promotor = pData[i][2];     // Adjust if Promotor is not Col C
        let arquitetura = pData[i][3];  // Adjust if Arquitetura is not Col D
        let fiscalizacao = pData[i][4]; // Adjust if Fiscalização is not Col E
        let engenharia = pData[i][5];   // Adjust if Engenharia is not Col F

        [promotor, arquitetura, fiscalizacao, engenharia].forEach(ent => {
          if (ent && String(ent).trim() !== "" && String(ent).trim() !== "-") {
            entidades.push(String(ent).trim());
          }
        });
        break;
      }
    }

    if (entidades.length === 0) return { success: false, message: "Nenhuma entidade encontrada." };

    // 2. Find the Emails for those Entities
    let emailList = [];
    const cData = contactosSheet.getDataRange().getValues();
    
    for (let i = 1; i < cData.length; i++) {
      let contactEntity = cData[i][1]; // Adjust if Entity Name is not Col B in DB-Contactos
      let contactEmail = cData[i][5];  // Adjust if Email is not Col F in DB-Contactos

      if (entidades.includes(contactEntity) && contactEmail && String(contactEmail).includes("@")) {
        emailList.push(String(contactEmail).trim());
      }
    }

    emailList = [...new Set(emailList)]; // Remove duplicates
    if (emailList.length === 0) return { success: false, message: "Nenhum email válido encontrado." };

    // 3. Prepare the Email content
    const clientPortalUrl = "https://script.google.com/macros/s/AKfycbwqarwLb9MLo2IogGL9_Q2ZQNRBU6JlxN6Cg9eLsdUrQyITSe21EJxS6oYrT_ZFBB-T8w/exec"; // We will update this later
    const link = clientPortalUrl + "?id=" + obraId;
    const subject = `Bem-vindo à ConcreteCare | Diário de Obra Digital: ${nomeProcesso}`;
    
    const htmlBody = `
      <div style="font-family: 'Segoe UI', Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden;">
        <div style="background-color: #1a1a1a; padding: 25px; text-align: center;">
          <h2 style="color: #ffffff; margin: 0; font-size: 22px;">CONCRETECARE</h2>
        </div>
        <div style="padding: 30px; background-color: #ffffff;">
          <p style="font-size: 16px;">Caro parceiro,</p>
          <p style="font-size: 16px; line-height: 1.6;">O projeto <strong>${nomeProcesso}</strong> foi adjudicado com sucesso. A nossa Coordenação já iniciou o planeamento.</p>
          <p style="font-size: 16px; line-height: 1.6;">Acompanhe tudo em tempo real através do seu Diário de Obra Digital exclusivo:</p>
          <div style="text-align: center; margin: 35px 0;">
            <a href="${link}" style="background-color: #0056b3; color: #ffffff; padding: 14px 28px; text-decoration: none; border-radius: 6px; font-weight: bold;">Aceder ao Diário de Obra</a>
          </div>
          <p style="font-size: 13px; color: #777; background: #f8f9fa; padding: 15px; border-left: 4px solid #ffc107;">
            <em>Nota: O portal apresenta o estado "À espera de programação". Assim que o planeamento for concluído, o painel será atualizado.</em>
          </p>
        </div>
      </div>
    `;

    // 4. Send the Email
    GmailApp.sendEmail(emailList[0], subject, "Aceda ao seu diário de obra digital.", {
      htmlBody: htmlBody,
      bcc: emailList.slice(1).join(","), 
      from: "coordenacao@concretecare.pt",
      name: "ConcreteCare Coordenação"
    });

    return { success: true, emailsSentTo: emailList.join(", ") };

  } catch (error) {
    console.error("Erro no dispararEmailBoasVindas: " + error.message);
    return { success: false, message: error.message };
  }
}

function calcularBOMFinanceiro(linhasOrcamento, cod500Valor) {
  try {
    const ssMatriz = SpreadsheetApp.openById(typeof TABLA_PRECIOS_ID !== 'undefined' ? TABLA_PRECIOS_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
    
    const safeNum = (val) => {
      if (typeof val === 'number') return val;
      if (!val || String(val).trim() === '') return 0;
      let str = String(val).trim().replace(/[^0-9.,-]/g, '');
      if (str.includes(',') && str.includes('.')) {
        str = str.replace(/\./g, '').replace(',', '.');
      } else if (str.includes(',')) {
        str = str.replace(',', '.');
      }
      return parseFloat(str) || 0;
    };

    let recipesSheet = ssMatriz.getSheetByName("DB_Recipes") || ssMatriz.getSheetByName("DB_Receitas") || ssMatriz.getSheetByName("DB-Recipes");
    if (!recipesSheet) {
        const sheets = ssMatriz.getSheets();
        for (let i = 0; i < sheets.length; i++) {
            if (String(sheets[i].getRange("A1").getValue()).toLowerCase().includes("activity id")) {
                recipesSheet = sheets[i];
                break;
            }
        }
    }
    if (!recipesSheet) throw new Error("Aba de Receitas não encontrada na BD de Preços.");

    const recipesData = recipesSheet.getDataRange().getValues();
    const resourcesData = ssMatriz.getSheetByName("DB_Master_Resources").getDataRange().getValues();
    
    const atividadesSheet = ssMatriz.getSheetByName("DB_Atividades") || ssMatriz.getSheetByName("DB_Atividades_Master") || ssMatriz.getSheetByName("DB-Atividades") || ssMatriz.getSheetByName("DB Atividades");
    
    // 🚀 THE FIX: Build a dictionary mapping the pure activity Name to its System_ID
    let mapNameToId = {};
    if (atividadesSheet) {
        let ativData = atividadesSheet.getDataRange().getValues();
        for(let i = 1; i < ativData.length; i++) {
            let sysId = String(ativData[i][5]).trim().toLowerCase(); // Column F (System_ID)
            let name = String(ativData[i][1]).trim().toLowerCase();  // Column B (Activity Name)
            if (name && sysId) {
                mapNameToId[name] = sysId; 
            }
        }
    }

    let resDict = {};
    for(let i = 1; i < resourcesData.length; i++) {
       let rId = String(resourcesData[i][0]).trim();
       if(!rId) continue;
       resDict[rId] = {
         nome: resourcesData[i][2],
         tipo: resourcesData[i][1], 
         unidade: resourcesData[i][3], 
         precoUn: safeNum(resourcesData[i][4]), 
         precoAmortizado: safeNum(resourcesData[i][5]) 
       };
    }

    let diretos = { materiais: {}, maoDeObra: {}, equipamento: {}, total: 0 };
    let totalHorasMaoDeObra = 0;

    const cleanIdStr = (str) => {
        let s = String(str).toLowerCase().trim();
        if (s.startsWith('act-')) s = s.replace('act-', '').trim();
        return s;
    };

    linhasOrcamento.forEach(linha => {
       let rawString = String(linha.idAtividade).trim(); // e.g., "[+] 456 - Pigmentação Betão"
       
       // 🚀 STRIP the "[+] 456 - " prefix to get the pure name
       let pureName = rawString;
       if (pureName.includes(" - ")) {
           let parts = pureName.split(" - ");
           parts.shift(); // Remove the first chunk before the dash
           pureName = parts.join(" - ").trim().toLowerCase();
       } else {
           pureName = pureName.toLowerCase();
       }

       // 🚀 FIND the true System_ID using the pure name (e.g., ACT-1787737171357)
       let extractedId = mapNameToId[pureName] ? mapNameToId[pureName] : pureName;
       extractedId = cleanIdStr(extractedId);

       let qtdTotal = safeNum(linha.qtd) * safeNum(linha.ferc); 

       for(let i = 1; i < recipesData.length; i++) {
          let rActId = cleanIdStr(recipesData[i][0]);
          let rActName = String(recipesData[i][1]).trim().toLowerCase();
          
          // Match by the true System_ID or pure name
          if(rActId === extractedId || rActName === pureName) {
             let rResId = String(recipesData[i][2]).trim();
             let rQtdPorUnidade = safeNum(recipesData[i][6]);
             let custoReceita = safeNum(recipesData[i][7]); 

             let resInfo = resDict[rResId];
             if(resInfo) {
                let qtdTotalRecurso = rQtdPorUnidade * qtdTotal; 
                let cat = "materiais";
                let tipoRaw = String(resInfo.tipo).toLowerCase();
                let nomeRaw = String(resInfo.nome).toLowerCase();
                
                if(tipoRaw.includes("obra") || tipoRaw.includes("labor") || nomeRaw.includes("oficial") || nomeRaw.includes("servente")) {
                    cat = "maoDeObra";
                    let chkUnit = String(resInfo.unidade).toLowerCase();
                    if(chkUnit === "min" || (chkUnit === "un" && rQtdPorUnidade > 5)) {
                        qtdTotalRecurso = qtdTotalRecurso / 60;
                        resInfo.unidade = "h";
                    }
                    totalHorasMaoDeObra += qtdTotalRecurso;
                }
                else if(tipoRaw.includes("equip") || tipoRaw.includes("ferramenta") || tipoRaw.includes("maquina") || tipoRaw.includes("acessório") || tipoRaw.includes("acessorio") || tipoRaw.includes("consumível") || tipoRaw.includes("consumivel") || nomeRaw.includes("disco") || nomeRaw.includes("lamina") || nomeRaw.includes("mangueira") || nomeRaw.includes("extensão") || nomeRaw.includes("extensao")) {
                    cat = "equipamento";
                    let chkUnit = String(resInfo.unidade).toLowerCase();
                    if(chkUnit === "min" || (chkUnit === "un" && rQtdPorUnidade > 5)) {
                        qtdTotalRecurso = qtdTotalRecurso / 60;
                        resInfo.unidade = "h";
                    }
                }

                let custoTotalRecurso = 0;
                
                if (custoReceita > 0 && cat !== "equipamento") {
                    custoTotalRecurso = custoReceita * qtdTotal;
                } else {
                    let unitCost = resInfo.precoUn;
                    
                    if (cat === "equipamento") {
                        let lifespanHours = 300; 
                        
                        if (nomeRaw.includes("caixa ferramenta") || tipoRaw.includes("manual")) {
                            lifespanHours = 1500; 
                        } else if (tipoRaw.includes("acessório") || tipoRaw.includes("acessorio") || nomeRaw.includes("mangueira") || nomeRaw.includes("extensão") || nomeRaw.includes("extensao")) {
                            lifespanHours = 500; 
                        } else if (tipoRaw.includes("consumível") || tipoRaw.includes("consumivel") || nomeRaw.includes("disco") || nomeRaw.includes("lamina") || nomeRaw.includes("misturador")) {
                            lifespanHours = 15; 
                        }
                        
                        unitCost = (unitCost / lifespanHours);
                    }
                    
                    custoTotalRecurso = qtdTotalRecurso * unitCost;
                }

                if(!diretos[cat][rResId]) {
                   diretos[cat][rResId] = { 
                       nome: resInfo.nome, 
                       valor: 0, 
                       quantidade: 0, 
                       unidade: resInfo.unidade || "" 
                   };
                }
                
                diretos[cat][rResId].valor += custoTotalRecurso;
                diretos[cat][rResId].quantidade += qtdTotalRecurso;
                diretos.total += custoTotalRecurso;
             }
          }
       }
    });

    let teoDias = Math.ceil(totalHorasMaoDeObra / 8) || 0; 
    let numeroTrabalhadores = 2; 
    let teeDias = Math.ceil(teoDias / numeroTrabalhadores) || 0;
    let custoTransporteEstimado = teeDias * 50.00;

    const formatCat = (catObj) => Object.values(catObj);

    return {
       success: true,
       diretos: {
          materiais: formatCat(diretos.materiais),
          maoDeObra: formatCat(diretos.maoDeObra),
          equipamento: formatCat(diretos.equipamento),
          total: diretos.total
       },
       indiretos: {
          cod500: safeNum(cod500Valor),
          financeiros: 0, 
          sede: 0         
       },
       logistica: {
           totalHoras: totalHorasMaoDeObra,
           teo: teoDias,
           tee: teeDias,
           trabalhadores: numeroTrabalhadores,
           transporteCost: custoTransporteEstimado
       }
    };

  } catch(e) {
    return { success: false, message: e.message };
  }
}

// 🚀 TASK 1.3: REWRITES MEASUREMENTS TABLE BASED ON QUOTE TOTALS
function forceSyncMeasurements(projectName, quoteTotals) {
    try {
        const db = typeof crmSs !== 'undefined' ? crmSs : SpreadsheetApp.openById(DB_SPREADSHEET_ID);
        const sheet = db.getSheetByName("DB-Medicoes");
        if (!sheet) return false;

        // 1. Delete old rows for this project to start with a clean slate
        let data = sheet.getDataRange().getValues();
        for (let i = data.length - 1; i > 0; i--) {
            if (String(data[i][1]).trim() === String(projectName).trim()) {
                sheet.deleteRow(i + 1);
            }
        }

        // 2. Insert new aggregated rows matched perfectly to the Quote
        const now = new Date();
        const dateStr = Utilities.formatDate(now, "Europe/Lisbon", "dd/MM/yyyy");

        Object.keys(quoteTotals).forEach(elem => {
            let m = quoteTotals[elem];
            if (m.m3 > 0 || m.m2 > 0 || m.ml > 0) {
               sheet.appendRow([
                   dateStr,
                   projectName,
                   elem,
                   "Sincronizado via Orçamento", // Sub-Elemento / Notas
                   m.m3 > 0 ? m.m3 : "",
                   m.m2 > 0 ? m.m2 : "",
                   m.ml > 0 ? m.ml : "",
                   "", // kg
                   ""  // un
               ]);
            }
        });
        return true;
    } catch(e) { return false; }
}

function runDatabaseMigrationSweep() {
  const crmSs = SpreadsheetApp.openById(DB_SPREADSHEET_ID); // Your CRM DB ID
  const propostasSs = SpreadsheetApp.openById(PROPOSTAS_DB_ID); // Your Propostas DB ID

  let changedCount = 0;

  // Helper: Converts "PC-2026-300 - Cliente - Obra" into "O-26300.00.A.1"
  function getNewTechnicalId(oldId) {
    if (!oldId) return null;
    let match = String(oldId).match(/PC-(\d{4})-(\d+)/);
    if (match) {
      let yr = match[1].slice(-2); // "26"
      let seq = match[2].padStart(3, '0'); // "300"
      return `O-${yr}${seq}.00.A.1`;
    }
    return null;
  }

  // Helper: Converts "PC-2026-300" into "PC-26300"
  function getNewCommercialId(oldId) {
    if (!oldId) return null;
    let match = String(oldId).match(/PC-(\d{4})-(\d+)/);
    if (match) {
      let yr = match[1].slice(-2);
      let seq = match[2].padStart(3, '0');
      return `PC-${yr}${seq}`;
    }
    return null;
  }

  // =========================================================
  // 1. CLEAN DB-Orcamentos_Valores (The Technical Tab)
  // =========================================================
  const valSheet = propostasSs.getSheetByName("DB-Orcamentos_Valores");
  if (valSheet) {
    const valData = valSheet.getDataRange().getValues();
    for (let i = 1; i < valData.length; i++) {
      let oldId = String(valData[i][0]).trim(); // Col A
      
      if (oldId && oldId.includes("PC-20")) {
        let newO = getNewTechnicalId(oldId);
        if (newO) {
          // Update ID
          valSheet.getRange(i + 1, 1).setValue(newO);
          
          // Update JSON Payload inside Col F
          let jsonStr = valData[i][5];
          if (jsonStr && jsonStr.includes(oldId)) {
            // Replace the full string
            let newJson = jsonStr.replace(new RegExp(oldId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), newO);
            valSheet.getRange(i + 1, 6).setValue(newJson);
          }
          changedCount++;
        }
      }
    }
  }

  // =========================================================
  // 2. CLEAN DB-Orcamentos_Linhas (The BOM Tab)
  // =========================================================
  const linhasSheet = crmSs.getSheetByName("DB-Orcamentos_Linhas");
  if (linhasSheet) {
    const linhasData = linhasSheet.getDataRange().getValues();
    for (let i = 1; i < linhasData.length; i++) {
      let oldId = String(linhasData[i][3]).trim(); // Col D: PC Number
      if (oldId && oldId.includes("PC-20")) {
        let newO = getNewTechnicalId(oldId);
        if (newO) linhasSheet.getRange(i + 1, 4).setValue(newO);
      }
    }
  }

  // =========================================================
  // 3. CLEAN DB-Checklist_Obras
  // =========================================================
  const clSheet = crmSs.getSheetByName("DB-Checklist_Obras");
  if (clSheet) {
    const clData = clSheet.getDataRange().getValues();
    for (let i = 1; i < clData.length; i++) {
      let oldId = String(clData[i][2]).trim(); // Col C: Check List Number
      if (oldId && oldId.includes("PC-20")) {
        let newO = getNewTechnicalId(oldId);
        if (newO) clSheet.getRange(i + 1, 3).setValue(newO);
      }
    }
  }

  // =========================================================
  // 4. CLEAN DB-Obras (Pipeline Links)
  // =========================================================
  const obrasSheet = crmSs.getSheetByName("DB-Obras");
  if (obrasSheet) {
    const obrasData = obrasSheet.getDataRange().getValues();
    for (let i = 1; i < obrasData.length; i++) {
      let oldId = String(obrasData[i][4]).trim(); // Col E: PC Referência
      if (oldId && oldId.includes("PC-20")) {
        let newO = getNewTechnicalId(oldId);
        if (newO) obrasSheet.getRange(i + 1, 5).setValue(newO);
      }
    }
  }

  // =========================================================
  // 5. MIGRATE LEGACY DB-Propostas TO DB-Propostas_Valores
  // =========================================================
  const legacyPropSheet = propostasSs.getSheetByName("DB-Propostas");
  const newPropValSheet = propostasSs.getSheetByName("DB-Propostas_Valores");
  
  if (legacyPropSheet && newPropValSheet) {
    const legacyData = legacyPropSheet.getDataRange().getValues();
    let migratedRows = [];
    
    // We start at i=1 to skip the old headers
    for (let i = 1; i < legacyData.length; i++) {
      let dataProp = legacyData[i][0];
      let oldPcFull = String(legacyData[i][1]).trim();
      
      if(oldPcFull && oldPcFull.includes("PC-20")) {
        let newPcId = getNewCommercialId(oldPcFull) || oldPcFull;
        let baseOId = getNewTechnicalId(oldPcFull) || "";
        
        let cliente = legacyData[i][2];
        let obra = legacyData[i][3];
        let localidade = legacyData[i][4];
        let zona = legacyData[i][5];
        let valor = legacyData[i][7];
        let estado = legacyData[i][13]; 
        
        // Map to the new 14-column layout you provided
        migratedRows.push([
          newPcId,       // ID Proposta (e.g. PC-26300)
          baseOId,       // Orçamento Base (e.g. O-26300.00.A.1)
          dataProp,      // Data Criação
          "Sistema",     // Comercial (Auto-fill)
          estado,        // Estado
          cliente,       // Cliente
          "",            // Contacto
          obra,          // Projeto
          zona,          // Zona
          localidade,    // Localidade
          valor,         // Valor Total (€)
          "Migrado da Base Antiga", // Observações Comerciais
          "",            // Link PDF Proposta
          ""             // Histórico de Envio
        ]);
      }
    }
    
    // Append the mapped data to the new DB-Propostas_Valores tab
    if (migratedRows.length > 0) {
      let lastRow = newPropValSheet.getLastRow();
      newPropValSheet.getRange(lastRow + 1, 1, migratedRows.length, 14).setValues(migratedRows);
      // Optional: legacyPropSheet.setName("DB-Propostas (ARCHIVE)"); // Renames the old tab so it isn't used anymore
    }
  }

  Logger.log("✅ BASE DE DADOS LIMPA E MIGRADA COM SUCESSO!");
}

function getPropostasLinkedToOrcamento(baseOrcamentoId) {
  try {
    const ss = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
    const sheet = ss.getSheetByName("DB-Propostas_Valores");
    if (!sheet) throw new Error("Aba DB-Propostas_Valores não encontrada.");

    const data = sheet.getDataRange().getValues();
    let results = [];

    // Start at i=1 to skip headers
    for (let i = 1; i < data.length; i++) {
      let linkedBaseId = String(data[i][1]).trim(); // Col B: Orçamento Base
      
      if (linkedBaseId === String(baseOrcamentoId).trim()) {
        results.push({
          idProposta: data[i][0],      // Col A
          dataCriacao: data[i][2],     // Col C
          estado: data[i][4],          // Col E
          cliente: data[i][5],         // Col F
          valor: data[i][10],          // Col K
          pdfLink: data[i][12]         // Col M
        });
      }
    }
    return { success: true, data: results };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function getPropostasLinkedToOrcamento(baseOrcamentoId) {
  try {
    const ss = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
    const sheet = ss.getSheetByName("DB-Propostas_Valores");
    if (!sheet) throw new Error("Aba DB-Propostas_Valores não encontrada.");

    const data = sheet.getDataRange().getValues();
    let results = [];

    // Start at i=1 to skip headers
    for (let i = 1; i < data.length; i++) {
      let linkedBaseId = String(data[i][1]).trim(); // Col B: Orçamento Base
      
      if (linkedBaseId === String(baseOrcamentoId).trim()) {
        results.push({
          idProposta: data[i][0],      // Col A
          dataCriacao: data[i][2],     // Col C
          estado: data[i][4],          // Col E
          cliente: data[i][5],         // Col F
          valor: data[i][10],          // Col K
          pdfLink: data[i][12]         // Col M
        });
      }
    }
    return { success: true, data: results };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function getPropostasPorProcesso(idProjeto, nomeProjeto) {
  // 🛡️ SMART ROUTER: Ensures backward compatibility if the frontend only sends the Name
  let realId = "";
  let realName = "";
  if (nomeProjeto === undefined) {
     realName = String(idProjeto || "").trim(); // If only 1 argument is sent, it's the name
  } else {
     realId = String(idProjeto || "").trim();
     realName = String(nomeProjeto || "").trim();
  }

  try {
    const ss = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg");
    const sheet = ss.getSheetByName("DB-Propostas_Valores");
    const data = sheet.getDataRange().getValues();
    
    let propostas = [];
    let searchBase = realName.split(" - ")[0].trim().toLowerCase();
    
    // Build a lookup map of quote names from DB-Orcamentos_Valores for fallback inheritance
    let orcNamesMap = {};
    try {
      const orcSheet = ss.getSheetByName("DB-Orcamentos_Valores");
      if (orcSheet) {
        const orcData = orcSheet.getDataRange().getValues();
        for (let j = 1; j < orcData.length; j++) {
          let rawOrcId = String(orcData[j][0] || "").split(" - ")[0].trim();
          if (!rawOrcId) continue;
          let nOrc = orcData[j].length > 16 ? String(orcData[j][16] || "").trim() : "";
          if (!nOrc && orcData[j][5]) {
            try {
              let pJson = JSON.parse(String(orcData[j][5]));
              nOrc = String(pJson.nomeOrcamento || pJson.quoteName || "").trim();
            } catch (e) {}
          }
          if (nOrc) orcNamesMap[rawOrcId] = nOrc;
        }
      }
    } catch (e) {}

    // Find the index of ID_Processo dynamically from the headers (Row 1)
    const headers = data[0];
    const idProcIndex = headers.findIndex(h => String(h).trim() === "ID_Processo");
    
    for (let i = 1; i < data.length; i++) {
      let dbProjRaw = String(data[i][7]).trim(); // Column H (Projeto)
      let dbBase = dbProjRaw.split(" - ")[0].toLowerCase();
      
      let dbIdProjeto = "";
      if (idProcIndex !== -1 && data[i][idProcIndex]) {
          dbIdProjeto = String(data[i][idProcIndex]).trim();
      } else if (data[i].length >= 22) {
          // Fallback just in case: Column 22 is index 21
          dbIdProjeto = String(data[i][21]).trim();
      }

      // 🛡️ THE BULLETPROOF MATCH: Exact ID Match OR Robust Name Match
      let isIdMatch = (realId !== "" && dbIdProjeto === realId);
      let isNameMatch = (dbProjRaw.toLowerCase() === realName.toLowerCase() || dbBase === searchBase);

      if (isIdMatch || isNameMatch) {
        
        let rawDate = data[i][2];
        let safeDate = "";
        if (rawDate instanceof Date) {
            safeDate = rawDate.toISOString();
        } else if (rawDate) {
            safeDate = String(rawDate);
        }

        let orcBaseStr = String(data[i][1] || "").trim();
        let orcShortKey = orcBaseStr.split(" - ")[0].trim();
        let nomeProposta = data[i].length > 19 ? String(data[i][19] || "").trim() : "";
        if (!nomeProposta && data[i][18]) {
            try {
                let pSnap = JSON.parse(String(data[i][18]));
                nomeProposta = String(pSnap.nomeProposta || pSnap.nomeOrcamento || pSnap.quoteName || "").trim();
            } catch (e) {}
        }
        if (!nomeProposta && orcShortKey && orcNamesMap[orcShortKey]) {
            nomeProposta = orcNamesMap[orcShortKey];
        }

        propostas.push({
          idProposta: data[i][0],     
          orcBase: data[i][1],
          nomeProposta: nomeProposta,
          dataCriacao: safeDate,      
          estado: data[i][4],         
          cliente: data[i][5],        
          projeto: data[i][7],        
          valor: parseFloat(data[i][11]) || 0,       
          pdfLink: String(data[i][13] || "").trim()  
        });
      }
    }
    
    return { success: true, data: propostas.reverse() };
    
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function sweepAndLinkPDFs() {
  const FOLDER_ID = "1rGmpZH53wxuL8ot81qdhnsBFuN22uJa5";
  const ss = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
  const sheet = ss.getSheetByName("DB-Propostas_Valores");
  
  if (!sheet) {
    Logger.log("Erro: Aba DB-Propostas_Valores não encontrada.");
    return;
  }

  const data = sheet.getDataRange().getValues();
  const folder = DriveApp.getFolderById(FOLDER_ID);
  
  let matchCount = 0;

  // Start at i=1 to skip the header row
  for (let i = 1; i < data.length; i++) {
    let currentId = String(data[i][0]).trim();    // Col A: e.g., "PC-26345"
    let currentLink = String(data[i][12]).trim(); // Col M (13th column): Link PDF
    
    // Only process if it has a PC number and DOES NOT have a link yet
    if (currentId.startsWith("PC-") && currentLink === "") {
      
      // Translate PC-26345 into PC-2026-345
      let match = currentId.match(/PC-(\d{2})(\d{3})/);
      if (match) {
        let year = "20" + match[1]; // "20" + "26" = "2026"
        let seq = match[2];         // "345"
        let oldId = `PC-${year}-${seq}`;
        
        // Search the specific Drive Folder for a PDF containing the old ID
        let searchQuery = `title contains '${oldId}' and mimeType = 'application/pdf'`;
        let files = folder.searchFiles(searchQuery);
        
        // If we find a match, grab the URL and write it to the database
        if (files.hasNext()) {
          let file = files.next();
          let fileUrl = file.getUrl();
          
          // Column 13 is 'Link PDF Proposta'
          sheet.getRange(i + 1, 13).setValue(fileUrl);
          matchCount++;
        }
      }
    }
  }
  
  Logger.log("✅ Sweep concluído! Foram encontrados e vinculados " + matchCount + " PDFs.");
}

function getGlobalCommercialKPIs() {
  try {
    const ss = SpreadsheetApp.openById(PROPOSTAS_DB_ID); // Ensure this ID variable is correct for your system
    const sheet = ss.getSheetByName("DB-Propostas_Valores");
    if (!sheet) throw new Error("Aba DB-Propostas_Valores não encontrada.");

    const data = sheet.getDataRange().getValues();

    let metrics = {
      totalPropostas: 0,
      aprovadas: 0,
      valorTotal: 0,
      countRevisao: 0,
      
      sumTempoEstudo: 0, countEstudo: 0,
      sumTempoAprovacao: 0, countAprovacao: 0,
      sumTempoRevisao: 0, countTempoRevisao: 0
    };

    const hoje = new Date();

    // Start at i=1 to skip headers
    for (let i = 1; i < data.length; i++) {
      let id = String(data[i][0]).trim();
      if (!id.startsWith("PC-")) continue; // Skip empty rows

      let dataCriacao = new Date(data[i][2]);
      let estado = String(data[i][4]).trim().toLowerCase();
      let valor = parseFloat(data[i][10]) || 0;

      // Calculate Age in Days
      let dias = 0;
      if (!isNaN(dataCriacao.getTime())) {
        const diffTime = Math.abs(hoje - dataCriacao);
        dias = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      }

      metrics.totalPropostas++;
      metrics.valorTotal += valor;

      // 1. % Aprovações (Win Rate)
      if (estado.includes("aprovada") || estado.includes("adjudicada")) {
         metrics.aprovadas++;
      }
      
      // 2. Processos em Revisão
      if (estado.includes("revisão") || estado.includes("revisao")) {
         metrics.countRevisao++;
         metrics.sumTempoRevisao += dias;
         metrics.countTempoRevisao++;
      }
      
      // 3. Tempo em Estudo
      if (estado.includes("estudo") || estado.includes("rascunho")) {
         metrics.sumTempoEstudo += dias;
         metrics.countEstudo++;
      }
      
      // 4. Tempo em Aprovação (Enviado ao Cliente / Aguardar)
      if (estado.includes("aprovação") || estado.includes("aprovacao") || estado.includes("enviada")) {
         metrics.sumTempoAprovacao += dias;
         metrics.countAprovacao++;
      }
    }

    // Final Math Averages
    let winRate = metrics.totalPropostas > 0 ? ((metrics.aprovadas / metrics.totalPropostas) * 100).toFixed(1) : 0;
    let avgEstudo = metrics.countEstudo > 0 ? Math.round(metrics.sumTempoEstudo / metrics.countEstudo) : 0;
    let avgAprovacao = metrics.countAprovacao > 0 ? Math.round(metrics.sumTempoAprovacao / metrics.countAprovacao) : 0;
    let avgRevisao = metrics.countTempoRevisao > 0 ? Math.round(metrics.sumTempoRevisao / metrics.countTempoRevisao) : 0;

    return {
      success: true,
      data: {
        winRate: winRate,
        valorTotal: metrics.valorTotal,
        revisaoCount: metrics.countRevisao,
        avgEstudo: avgEstudo,
        avgAprovacao: avgAprovacao,
        avgRevisao: avgRevisao
      }
    };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function verificarPropostasAExpirar(userEmail) {
  const EMAIL_GESTOR = "luis@concretecare.pt"; 
  const email = userEmail || "sistema@concretecare.pt"; // 🚀 THE FIX
  const userEmailLower = email.toLowerCase();
  
  // Strict Gatekeeper: If the user is not the commercial manager, abort silently.
  if (userEmailLower !== EMAIL_GESTOR) {
    return { success: true, data: [] };
  }
  
  try {
    const ss = SpreadsheetApp.openById(PROPOSTAS_DB_ID); 
    const sheet = ss.getSheetByName("DB-Propostas_Valores");
    if (!sheet) throw new Error("Aba DB-Propostas_Valores não encontrada.");

    const data = sheet.getDataRange().getValues();
    const hoje = new Date();
    let propostasAExpirar = [];

    for (let i = 1; i < data.length; i++) {
      let pc = String(data[i][0]).trim();
      let dataCriacao = new Date(data[i][2]); 
      let estado = String(data[i][4]).trim().toLowerCase();

      if (!pc || isNaN(dataCriacao.getTime())) continue;

      if (estado.includes("válida") || estado.includes("valida") || estado.includes("enviada")) {
        
        const diffTime = Math.abs(hoje - dataCriacao);
        const dias = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

        if (dias >= 25 && dias <= 30) {
          let cliente = String(data[i][3]).trim();
          let valor = parseFloat(data[i][10]) || 0;
          
          propostasAExpirar.push({ pc: pc, cliente: cliente, valor: valor, dias: dias });
        }
      }
    }

    if (propostasAExpirar.length > 0) {
      let assunto = "🚨 Alerta CRM: Propostas a expirar";
      let corpo = "As seguintes propostas estão a 5 dias ou menos de atingir 30 dias de validade:\n\n";
      
      propostasAExpirar.forEach(p => {
         corpo += `• ${p.pc} | ${p.cliente} | €${p.valor.toFixed(2)} (${p.dias} dias)\n`;
      });
      
      corpo += "\nPor favor, aceda ao Pipeline Comercial para atualizar o estado.";
      
      // Internal system email, does not need alias handling
      MailApp.sendEmail(EMAIL_GESTOR, assunto, corpo);
    }

    return { success: true, data: propostasAExpirar };
  } catch (e) {
    console.error("Erro na verificação de validade: " + e.message);
    return { success: false, message: e.message };
  }
}

function autoExpirarPropostas() {
  try {
    // 1. Get creation dates from the main Proposals Database
    const ssDb = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
    const sheetDb = ssDb.getSheetByName("DB-Propostas_Valores");
    if (!sheetDb) throw new Error("DB-Propostas_Valores não encontrada.");
    const dataDb = sheetDb.getDataRange().getValues();
    
    // Create a quick lookup map for Dates
    let mapDatas = {};
    for (let i = 1; i < dataDb.length; i++) {
      let pc = String(dataDb[i][0]).trim();
      let dataCriacao = new Date(dataDb[i][2]); // Col C contains the creation/send date
      if (pc && !isNaN(dataCriacao.getTime())) {
        mapDatas[pc] = dataCriacao;
      }
    }
    
    // 2. Open Pipeline and check for "Válidas" that are >= 30 days old
    const ssPipe = SpreadsheetApp.openById(PIPELINE_DB_ID);
    const sheetPipe = ssPipe.getSheetByName("Pipeline");
    if (!sheetPipe) throw new Error("Aba Pipeline não encontrada.");
    const dataPipe = sheetPipe.getDataRange().getValues();
    
    const hoje = new Date();
    let changed = false;
    
    for (let i = 1; i < dataPipe.length; i++) {
      let pc = String(dataPipe[i][4]).trim(); // Col E
      let estado = String(dataPipe[i][8]).trim(); // Col I
      
      if (estado === "Válidas" && mapDatas[pc]) {
        const diffTime = Math.abs(hoje - mapDatas[pc]);
        const dias = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        
        if (dias >= 30) {
          // Move automatically to "Caducadas"
          sheetPipe.getRange(i + 1, 9).setValue("Caducadas"); // Col I
          sheetPipe.getRange(i + 1, 17).setValue(new Date()); // Updates Last Modified Timestamp (Col Q)
          changed = true;
        }
      }
    }
    
    if (changed) SpreadsheetApp.flush();
    return { success: true, changed: changed };
  } catch(e) {
    console.error("Erro no auto-expirar: " + e.message);
    return { success: false, message: e.message };
  }
}

function savePropostaBackend(payload, userEmail) {
  try {
    const ss = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg");
    const sheet = ss.getSheetByName("DB-Propostas_Valores");
    const user = userEmail || "Sistema"; 

    let idProposta = payload.idProposta;
    payload.nomeProposta = String(payload.nomeProposta || payload.nomeOrcamento || "").trim();
    let jsonSnapshot = JSON.stringify(payload);
    let rowToUpdate = -1;

    if (idProposta) {
       const data = sheet.getDataRange().getValues();
       for (let i = 1; i < data.length; i++) {
          if (String(data[i][0]).trim() === idProposta.trim()) {
             rowToUpdate = i + 1;
             break;
          }
       }
    } else {
       const today = new Date();
       const year2Digit = String(today.getFullYear()).slice(-2);
       const data = sheet.getDataRange().getValues();
       let maxSeq = 0;
       for (let i = 1; i < data.length; i++) {
           let idStr = String(data[i][0]).trim();
           if (idStr.startsWith("PC-" + year2Digit)) {
               let seqMatch = idStr.match(/PC-\d{2}(\d{3})/);
               if (seqMatch) {
                   let s = parseInt(seqMatch[1], 10);
                   if (s > maxSeq) maxSeq = s;
               }
           }
       }
       idProposta = "PC-" + year2Digit + String(maxSeq + 1).padStart(3, '0');
    }

    let isNewToKanban = false;
    let safeIdProcesso = payload.idProcesso || ""; // 🚀 THE FIX: Safely capture the new ID

    if (rowToUpdate > -1) {
         sheet.getRange(rowToUpdate, 2).setValue(payload.orcBase);         
         sheet.getRange(rowToUpdate, 4).setValue(user);                    
         sheet.getRange(rowToUpdate, 5).setValue(payload.estado);          
         sheet.getRange(rowToUpdate, 6).setValue(payload.cliente);         
         sheet.getRange(rowToUpdate, 7).setValue(payload.contacto);        
         sheet.getRange(rowToUpdate, 8).setValue(payload.projeto);         
         
         sheet.getRange(rowToUpdate, 9).setValue(payload.zona || "");      
         sheet.getRange(rowToUpdate, 11).setValue(payload.localidade || "");
         sheet.getRange(rowToUpdate, 12).setValue(payload.valorTotal);      
         sheet.getRange(rowToUpdate, 13).setValue(payload.observacoes);     
         
         sheet.getRange(rowToUpdate, 16).setValue(new Date());              
         sheet.getRange(rowToUpdate, 17).setValue(payload.condPagamento || ""); 
         sheet.getRange(rowToUpdate, 18).setValue(payload.betonagens || "");
         sheet.getRange(rowToUpdate, 19).setValue(jsonSnapshot); 
         sheet.getRange(rowToUpdate, 20).setValue(payload.nomeProposta || "");
         
         // 🚀 THE FIX: Explicitly save ID_Processo into Column 22 (V)
         if (safeIdProcesso) {
             sheet.getRange(rowToUpdate, 22).setValue(safeIdProcesso);
         }           
    } else {
         isNewToKanban = true;
         // 🚀 THE FIX: Map all 22 columns to ensure ID_Processo lands in the right place!
         sheet.appendRow([
            idProposta,            // 1
            payload.orcBase,       // 2
            new Date(),            // 3
            user,                  // 4
            payload.estado,        // 5
            payload.cliente,       // 6
            payload.contacto,      // 7
            payload.projeto,       // 8
            payload.zona || "",    // 9
            "",                    // 10
            payload.localidade || "", // 11
            payload.valorTotal,    // 12
            payload.observacoes,   // 13
            "",                    // 14 (PDF)
            "",                    // 15
            new Date(),            // 16
            payload.condPagamento || "", // 17
            payload.betonagens || "",    // 18
            jsonSnapshot,          // 19
            payload.nomeProposta || "",  // 20 (Nome / Identificação da Proposta)
            "",                    // 21
            safeIdProcesso         // 22 🚀 Here is the ID!
         ]);
    }

    try {
        const sheetHist = ss.getSheetByName("DB-Propostas");
        if (sheetHist) {
            const histData = sheetHist.getDataRange().getValues();
            let histRowToUpdate = -1;
            
            for (let i = 1; i < histData.length; i++) {
                if (String(histData[i][1]).trim() === idProposta.trim()) { 
                    histRowToUpdate = i + 1;
                    break;
                }
            }
            
            if (histRowToUpdate > -1) {
                sheetHist.getRange(histRowToUpdate, 3).setValue(payload.cliente);         
                sheetHist.getRange(histRowToUpdate, 4).setValue(payload.projeto);         
                sheetHist.getRange(histRowToUpdate, 5).setValue(payload.localidade || "");
                sheetHist.getRange(histRowToUpdate, 6).setValue(payload.zona || "");      
                sheetHist.getRange(histRowToUpdate, 8).setValue(payload.contacto || "");  
                sheetHist.getRange(histRowToUpdate, 9).setValue(payload.valorTotal);      
                sheetHist.getRange(histRowToUpdate, 11).setValue(payload.betonagens || "");
                sheetHist.getRange(histRowToUpdate, 15).setValue(payload.estado); 
                // 🚀 Optional: Add ID_Processo to Hist if needed (Assuming Column 18 based on headers)
                if (safeIdProcesso) {
                     sheetHist.getRange(histRowToUpdate, 18).setValue(safeIdProcesso); 
                }        
            } else {
                sheetHist.appendRow([
                    new Date(),               // 1
                    idProposta,               // 2
                    payload.cliente,          // 3
                    payload.projeto,          // 4
                    payload.localidade || "", // 5
                    payload.zona || "",       // 6
                    "",                       // 7
                    payload.contacto || "",   // 8
                    payload.valorTotal,       // 9
                    "",                       // 10
                    payload.betonagens || "", // 11
                    "",                       // 12
                    "",                       // 13
                    "",                       // 14
                    payload.estado,           // 15
                    payload.workType || "",   // 16
                    "",                       // 17
                    safeIdProcesso            // 18 🚀
                ]);
            }
        }
    } catch(histErr) {
        console.log("Failed to sync with DB-Propostas: " + histErr.message);
    }

    try {
        const PIPELINE_ID = typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
        const pipeSs = SpreadsheetApp.openById(PIPELINE_ID);
        const pipeSheet = pipeSs.getSheetByName("Pipeline");
        if (pipeSheet) {
            const pipeData = pipeSheet.getDataRange().getValues();
            let targetRow = -1;
            const myPcShort = String(idProposta || "").split(" - ")[0].trim().toLowerCase();
            const payloadOrcShort = payload.orcBase ? String(payload.orcBase).split(" - ")[0].trim().toLowerCase() : "";

            // Pass 1: Exact PC- ID match (never overwrite another proposal's row)
            for (let i = 1; i < pipeData.length; i++) {
                let rowPcShort = String(pipeData[i][4] || "").split(" - ")[0].trim().toLowerCase();
                if (myPcShort && rowPcShort === myPcShort) {
                    targetRow = i + 1;
                    break;
                }
            }

            // Pass 2: If no PC- row exists yet, convert the exact matching O- quote row (preserving multi-lot distinctness)
            if (targetRow === -1 && payloadOrcShort) {
                for (let i = 1; i < pipeData.length; i++) {
                    let rowPcShort = String(pipeData[i][4] || "").split(" - ")[0].trim().toLowerCase();
                    if (rowPcShort === payloadOrcShort) {
                        targetRow = i + 1;
                        break;
                    }
                }
            }

            let newKanbanStatus = "Em Estudo Comercial"; 
            if (payload.estado === "Aprovada - Enviada ao Cliente" || payload.estado === "Enviadas") newKanbanStatus = "Enviadas";
            else if (payload.estado === "Pendente Aprovação" || payload.estado === "A aguardar Aprovação") newKanbanStatus = "Em Estudo Comercial"; 
            else if (payload.estado === "Rascunho") newKanbanStatus = "Em Estudo Comercial";

            const displayPc = idProposta + " - " + payload.cliente + " - " + payload.projeto;
            const now = new Date();

            if (targetRow > -1) {
                let curEstLow = String(pipeData[targetRow - 1][8] || "").trim().toLowerCase();
                let isDownstream = curEstLow.includes("adjudic") || curEstLow.includes("produ") || curEstLow.includes("execu") || curEstLow.includes("conclu") || curEstLow.includes("terminad") || curEstLow.includes("fatur") || curEstLow === "ganha";
                pipeSheet.getRange(targetRow, 4).setValue(payload.cliente || pipeData[targetRow - 1][3]);
                pipeSheet.getRange(targetRow, 5).setValue(displayPc); 
                if (!isDownstream) {
                    pipeSheet.getRange(targetRow, 9).clearDataValidations();
                    pipeSheet.getRange(targetRow, 9).setValue(newKanbanStatus);
                }
                pipeSheet.getRange(targetRow, 10).setValue(payload.valorTotal);
                pipeSheet.getRange(targetRow, 17).setValue(now);
                if (payload.zona && !pipeData[targetRow - 1][6]) pipeSheet.getRange(targetRow, 7).setValue(payload.zona);
                if (payload.localidade && !pipeData[targetRow - 1][7]) pipeSheet.getRange(targetRow, 8).setValue(payload.localidade);
                if (safeIdProcesso && (!pipeData[targetRow - 1][21] || String(pipeData[targetRow - 1][21]).trim() === "")) {
                    pipeSheet.getRange(targetRow, 22).setValue(safeIdProcesso);
                }
            } else {
                // Always create the Pipeline card when missing (including proposals pre-created via generatePropostaStub)
                const newRow = [
                    now.getFullYear(), Utilities.formatDate(now, "Europe/Lisbon", "dd/MM/yyyy"),
                    "Comercial", payload.cliente || "", displayPc, payload.projeto || "",
                    payload.zona || "", payload.localidade || "",
                    newKanbanStatus, payload.valorTotal || 0, "", "", "", "", "", "", now, "", false, false, "", safeIdProcesso
                ];
                pipeSheet.insertRowBefore(2);
                pipeSheet.getRange(2, 1, 1, newRow.length).setValues([newRow]);
            }
        }
    } catch(pipeErr) {
        console.log("Failed to sync with Pipeline DB: " + pipeErr.message);
    }

    return { success: true, id: idProposta };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function fixAndSplitPipelineLegacyData() {
  // 🚀 FIXED: Swapped out the old ID for the active Pipeline Database ID
  const targetPipelineId = typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0"; 
  const ss = SpreadsheetApp.openById(targetPipelineId);
  const sheet = ss.getSheetByName("Pipeline") || ss.getSheets()[0];
  
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return Logger.log("Aba vazia.");
  
  let rowsToAppend = [];
  let countUpdated = 0;
  
  for (let i = 1; i < data.length; i++) {
    let row = data[i];
    let oldId = String(row[4]).trim();     // Column E (Index 4): PC/Obra Ref
    let oldEstado = String(row[8]).trim(); // Column I (Index 8): Kanban Status
    
    // Look for legacy format like PC-2026-340
    let match = oldId.match(/PC-20(\d{2})-(\d+)/);
    
    if (match) {
      let yr = match[1]; // "26"
      let seq = match[2].padStart(3, '0'); // "340"
      
      let newPC = `PC-${yr}${seq}`;
      let newO = `O-${yr}${seq}.00.A.1`;
      
      let statusPC = oldEstado; 
      let statusO = "Orçamentos Aprovados"; // Technical work is completed
      
      // Map all legacy and Spanish statuses to the new Commercial rules
      if (oldEstado === "Em Estudo" || oldEstado === "Estudo" || oldEstado === "Valida" || oldEstado === "Válida" || oldEstado === "Enviada") {
        statusPC = "Válidas"; 
      } else if (oldEstado === "Eminente" || oldEstado === "Eminentes") {
        statusPC = "Eminentes";
      } else if (oldEstado === "Caducadas" || oldEstado === "Caducada") {
        statusPC = "Caducadas";
      } else if (oldEstado === "Adjudicadas" || oldEstado === "Adjudicada" || oldEstado === "Ganha") {
        statusPC = "Adjudicadas";
      } else if (oldEstado === "Rejeitadas" || oldEstado === "Rechazada" || oldEstado === "Rejeitada" || oldEstado === "Perdidas") {
        statusPC = "Rejeitadas";
      }
      
      // 🛡️ THE SHIELD: If Google rejects the write due to an invisible lock, ignore it and keep moving!
      try {
        sheet.getRange(i + 1, 5).setValue(newPC);
      } catch(e) {} // Ignores error
      
      try {
        sheet.getRange(i + 1, 9).setValue(statusPC);
      } catch(e) {} // Ignores error
      
      // Prepare the duplicated row (This bypasses cell-level validation entirely because it creates a new row at the bottom)
      let newRow = [...row];
      newRow[4] = newO;
      newRow[8] = statusO;
      
      rowsToAppend.push(newRow);
      countUpdated++;
    }
  }
  
  // Inject duplicates at the bottom
  if (rowsToAppend.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, rowsToAppend.length, data[0].length).setValues(rowsToAppend);
  }
  
  Logger.log("SUCESSO: O script ignorou os bloqueios invisíveis e duplicou " + countUpdated + " propostas no Pipeline!");
}

function getPropostaById(pcId) {
  try {
    SpreadsheetApp.flush();

    let searchId = String(pcId).trim().toUpperCase();

    // 🚀 AUTO-TRANSLATOR: If we receive an OBRA ID, first find its matching Proposal (PC) ID
    if (searchId.includes("OBR") || searchId.includes("O-")) {
        const DB_SPREADSHEET_ID = "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"; 
        const ssObras = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
        const sheetObras = ssObras.getSheetByName("DB-Obras");
        
        if (sheetObras) {
            const oData = sheetObras.getDataRange().getValues();
            let cleanObra = searchId.split(" - ")[0].trim();
            
            for (let i = 1; i < oData.length; i++) {
                let rowObra = String(oData[i][5]).trim().toUpperCase(); // Col F: Obra No
                let rowObraSys = String(oData[i][0]).trim().toUpperCase(); // Col A: ID Obra
                
                if (rowObra.includes(cleanObra) || rowObraSys.includes(cleanObra)) {
                    searchId = String(oData[i][4]).split(" - ")[0].trim().toUpperCase(); // Captures the PC-XXXX
                    break;
                }
            }
        }
    }

    // Now that we have the correct PC ID, search the Proposals database
    searchId = searchId.toLowerCase(); 

    const ss = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4"); 
    const sheet = ss.getSheetByName("DB-Propostas_Valores");
    const data = sheet.getDataRange().getValues();
    
    for (let i = data.length - 1; i > 0; i--) {
      let rowId = String(data[i][0]).trim().toLowerCase();
      if (rowId.includes(' - ')) rowId = rowId.split(' - ')[0].trim();

      if (rowId === searchId) {
        let jsonStr = String(data[i][18] || "").trim();
        let savedPayload = null;
        if (jsonStr.startsWith('{')) {
          try { savedPayload = JSON.parse(jsonStr); } catch(e) {}
        }
        let nomeProposta = data[i].length > 19 ? String(data[i][19] || "").trim() : "";
        if (!nomeProposta && savedPayload) {
          nomeProposta = String(savedPayload.nomeProposta || savedPayload.nomeOrcamento || savedPayload.quoteName || "").trim();
        }

        return {
          success: true,
          data: {
            idProposta: data[i][0],   
            orcBase: data[i][1],
            nomeProposta: nomeProposta,
            estado: data[i][4],        
            cliente: data[i][5],       
            contacto: data[i][6],      
            projeto: data[i][7],       
            valorTotal: data[i][11],   
            observacoes: data[i][12],  
            pdfLink: data[i][13],      
            condPagamento: data[i][16],
            cod500: savedPayload ? savedPayload.cod500 : 0,
            shipmentCost: savedPayload ? (savedPayload.shipmentCost || 0) : 0, 
            linhas: savedPayload && savedPayload.linhas ? savedPayload.linhas : []
          }
        };
      }
    }
    
    return { success: false, message: `The corresponding proposal (${searchId.toUpperCase()}) was not found in the Database.` };
  } catch (e) {
    return { success: false, message: "Server error: " + e.message };
  }
}

function runScannerAguardarProposta() {
  const pipeSs = SpreadsheetApp.openById(PIPELINE_DB_ID);
  const pipeSheet = pipeSs.getSheetByName("Pipeline") || pipeSs.getSheets()[0];
  const pipeData = pipeSheet.getDataRange().getValues();

const orcSs = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");  const orcSheet = orcSs.getSheetByName("DB-Orcamentos_Valores");
  const orcData = orcSheet.getDataRange().getValues();

  const propSs = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
  const propSheet = propSs.getSheetByName("DB-Propostas_Valores");
  const propData = propSheet.getDataRange().getValues();

  // 1. Find all Technical Quotes that ALREADY have a Commercial Proposal
  const usedBases = new Set();
  for (let i = 1; i < propData.length; i++) {
     let orcBase = String(propData[i][1]).split(" - ")[0].split(".")[0].trim();
     if (orcBase) usedBases.add(orcBase);
  }

  let count = 0;

  // 2. Scan the Pipeline for Technical Cards
  for (let i = 1; i < pipeData.length; i++) {
     let rowPcFull = String(pipeData[i][4]).trim();
     let currentState = String(pipeData[i][8]).trim();
     
     // Skip Commercial Proposals (they start with PC-)
     if (rowPcFull.startsWith("PC-")) continue;

     let basePc = rowPcFull.split(" - ")[0].split(".")[0].trim();

     // Check if this Technical Quote is actually marked "Aprovado (Técnico)" in the DB
     let isAprovado = false;
     for (let j = 1; j < orcData.length; j++) {
        let dbPc = String(orcData[j][0]).trim();
        let dbBasePc = dbPc.split(" - ")[0].split(".")[0].trim();
        let dbStatus = String(orcData[j][4]).trim();
        
        if (dbBasePc === basePc && dbStatus === "Aprovado (Técnico)") {
           isAprovado = true;
           break;
        }
     }

     // 3. If it's Approved, BUT has no Commercial Proposal, teleport it!
     if (isAprovado && !usedBases.has(basePc) && currentState !== "A aguardar Proposta") {
        pipeSheet.getRange(i + 1, 9).setValue("A aguardar Proposta");
        count++;
     }
  }
  
  Logger.log("Scanner concluído! " + count + " cartões movidos para 'A aguardar Proposta'.");
}

function runUltimatePipelineSync() {
  const pipeSs = SpreadsheetApp.openById(PIPELINE_DB_ID);
  const pipeSheet = pipeSs.getSheetByName("Pipeline") || pipeSs.getSheets()[0];
  const pipeData = pipeSheet.getDataRange().getValues();

  const orcSs = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
  const orcSheet = orcSs.getSheetByName("DB-Orcamentos_Valores");
  const orcData = orcSheet.getDataRange().getValues();

  // 1. Map existing Pipeline cards to see what we already have
  let pipeMap = {};
  for (let i = 1; i < pipeData.length; i++) {
     let rowPcFull = String(pipeData[i][4]).trim();
     if (rowPcFull.startsWith("O-")) {
         let basePc = rowPcFull.split(" - ")[0].split(".")[0].trim();
         pipeMap[basePc] = i + 1; // Save the exact row number
     }
  }

  let updated = 0;
  let created = 0;
  let newRows = [];

  // 2. Loop through EVERY technical quote in the database
  for (let i = 1; i < orcData.length; i++) {
     let fullPc = String(orcData[i][0]).trim();
     if (!fullPc.startsWith("O-")) continue; // Skip invalid records
     
     let basePc = fullPc.split(" - ")[0].split(".")[0].trim();
     let cliente = String(orcData[i][1]).trim();
     let projeto = String(orcData[i][2]).trim();
     let valor = parseFloat(orcData[i][3]) || 0;
     let rawStatus = String(orcData[i][4]).trim();
     
     // 3. Translate Database Status to Kanban Column Status
     let pipeStatus = "Em Estudo";
     if (rawStatus === "Pendente Aprovação") pipeStatus = "Em Aprovação Interna";
     else if (rawStatus === "Aprovado (Técnico)") pipeStatus = "A aguardar Proposta";
     
     // 4. Update the card if it exists, CREATE IT if it is missing!
     if (pipeMap.hasOwnProperty(basePc)) {
         let targetRow = pipeMap[basePc];
         pipeSheet.getRange(targetRow, 9).setValue(pipeStatus);
         pipeSheet.getRange(targetRow, 10).setValue(valor);
         updated++;
     } else {
         const now = new Date();
         newRows.push([
            now.getFullYear(), Utilities.formatDate(now, "Europe/Lisbon", "dd/MM/yyyy"),
            "Comercial", cliente, fullPc, projeto, "", "",
            pipeStatus, valor, "", "", "", "", "", "", now, ""
         ]);
         created++;
     }
  }

  // 5. Inject all the brand new cards into the Pipeline database at once
  if (newRows.length > 0) {
      pipeSheet.getRange(pipeSheet.getLastRow() + 1, 1, newRows.length, newRows[0].length).setValues(newRows);
  }

  Logger.log("Sync Concluído! Atualizados: " + updated + " | Criados do zero: " + created);
}

function correcaoStatusOrcamentosLegados() {
  try {
    // 1. Open the Database that holds the Technical Quotes
    const propSs = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
    const orcSheet = propSs.getSheetByName("DB-Orcamentos_Valores");
    
    if (!orcSheet) throw new Error("Aba 'DB-Orcamentos_Valores' não encontrada.");
    
    const data = orcSheet.getDataRange().getValues();
    let count = 0;
    
    // 2. The exact official Technical Statuses
    const statusTecnicosValidos = [
      "não iniciadas", 
      "em estudo", 
      "em aprovação interna", 
      "em revisão", 
      "orçamentos aprovados", 
      "envio suspenso"
    ];

    // 3. Sweep the database
    for (let i = 1; i < data.length; i++) {
      let id = String(data[i][0]).trim(); // Index 0: ID Orçamento (Column A)
      let estadoAtual = String(data[i][4]).trim(); // Index 4: Status (Column E)
      
      // If it is a Technical Quote (starts with O-)
      if (id.startsWith("O-") && estadoAtual !== "") {
        // If its current status is NOT in the official Technical list
        if (!statusTecnicosValidos.includes(estadoAtual.toLowerCase())) {
          
          // 🚀 THE FIX: Target Column 5 (E) to update Status. JSON in Column 6 (F) remains untouched.
          orcSheet.getRange(i + 1, 5).setValue("Orçamentos Aprovados");
          count++;
        }
      }
    }
    
    console.log(`Sucesso: ${count} orçamentos antigos foram corrigidos.`);
    return `Sucesso: ${count} orçamentos antigos foram corrigidos.`;
    
  } catch (error) {
    console.error("Erro na correção: " + error.message);
    return "Erro: " + error.message;
  }
}

function correcaoStatusPropostasLegadas() {
  try {
    // 1. Open the Database that holds the Commercial Proposals
    const propSs = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
    const propSheet = propSs.getSheetByName("DB-Propostas_Valores");
    
    if (!propSheet) throw new Error("Aba 'DB-Propostas_Valores' não encontrada.");
    
    const data = propSheet.getDataRange().getValues();
    let count = 0;
    
    // 2. The exact official Commercial Statuses
    const statusComerciaisValidos = [
      "a aguardar proposta",
      "rascunho comercial",
      "válidas",
      "caducadas",
      "eminentes",
      "aprovadas",
      "adjudicadas",
      "rejeitadas"
    ];

    // 3. Sweep the database
    for (let i = 1; i < data.length; i++) {
      let id = String(data[i][0]).trim(); // Column A: ID Proposta
      let estadoAtual = String(data[i][4]).trim(); // Column E: Estado
      
      // If it is a Commercial Proposal (starts with PC-)
      if (id.startsWith("PC-")) {
        // If its current status is NOT in the official Commercial list
        if (!statusComerciaisValidos.includes(estadoAtual.toLowerCase())) {
          
          // Force it to "Em Estudo" for manual review
          propSheet.getRange(i + 1, 5).setValue("Em Estudo");
          count++;
        }
      }
    }
    
    console.log(`Sucesso: ${count} propostas antigas foram marcadas como 'Em Estudo'.`);
    return `Sucesso: ${count} propostas antigas foram marcadas como 'Em Estudo'.`;
    
  } catch (error) {
    console.error("Erro na correção: " + error.message);
    return "Erro: " + error.message;
  }
}

function CLEANUP_DB_OBRAS_PC_REFS() {
  try {
    // 1. Open the CRM Database (DB-Obras)
    const crmSs = typeof DB_SPREADSHEET_ID !== 'undefined' ? SpreadsheetApp.openById(DB_SPREADSHEET_ID) : SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const obrasSheet = crmSs.getSheetByName("DB-Obras");
    const obrasData = obrasSheet.getDataRange().getValues();

    // 2. Open the Commercial Database (DB-Propostas_Valores)
    const finSs = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
    const propSheet = finSs.getSheetByName("DB-Propostas_Valores");
    const propData = propSheet.getDataRange().getValues();

    // 3. Build the Lookup Dictionaries
    const mapByOrcBase = {}; // Links O- ID to PC- ID
    const mapByProject = {}; // Links Project Name to PC- ID

    for (let i = 1; i < propData.length; i++) {
      let pcId = String(propData[i][0]).trim(); // Col A: ID Proposta
      let orcBase = String(propData[i][1]).trim(); // Col B: Orçamento Base
      let project = String(propData[i][7]).trim(); // Col H: Projeto

      if (pcId !== "") {
        if (orcBase !== "") mapByOrcBase[orcBase.toLowerCase()] = pcId;
        if (project !== "") mapByProject[project.toLowerCase()] = pcId;
      }
    }

    // 4. Sweep and Clean DB-Obras (Starting from row 2)
    let countStringsCleaned = 0;
    let countOsFixed = 0;
    let countBlanksFilled = 0;

    for (let i = 1; i < obrasData.length; i++) {
      let colE_Value = String(obrasData[i][4]).trim(); // Index 4 (Col E): PC Referência
      let projectName = String(obrasData[i][3]).trim(); // Index 3 (Col D): Nome do Projeto
      
      // CASE 1: Long String (e.g., "PC-26357 - Client - Project")
      if (colE_Value.startsWith("PC-") && colE_Value.includes(" - ")) {
        let cleanPC = colE_Value.split(" - ")[0].trim();
        obrasSheet.getRange(i + 1, 5).setValue(cleanPC);
        countStringsCleaned++;
      }
      
      // CASE 2: It's a Technical Quote (e.g., "O-26321.00.A.1")
      else if (colE_Value.startsWith("O-")) {
        let matchingPC = mapByOrcBase[colE_Value.toLowerCase()];
        if (matchingPC) {
          obrasSheet.getRange(i + 1, 5).setValue(matchingPC);
          countOsFixed++;
        }
      }
      
      // CASE 3: It is completely blank
      else if (colE_Value === "") {
        let matchingPC = mapByProject[projectName.toLowerCase()];
        if (matchingPC) {
          obrasSheet.getRange(i + 1, 5).setValue(matchingPC);
          countBlanksFilled++;
        }
      }
    }

    let resultMsg = `🧹 CLEANUP SUCCESSFUL:\n- ${countStringsCleaned} long strings chopped.\n- ${countOsFixed} 'O-' IDs converted to 'PC-'.\n- ${countBlanksFilled} blank rows filled with correct 'PC-'.`;
    console.log(resultMsg);
    return resultMsg;

  } catch (e) {
    console.error("Error in Cleanup: " + e.message);
    return "Error: " + e.message;
  }
}

function criarRascunhoEmailMultiplo(pcNumbers) {
  try {
    if (!pcNumbers || pcNumbers.length === 0) throw new Error("Nenhuma proposta selecionada.");

    const ssFin = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg");
    const propSheet = ssFin.getSheetByName("DB-Propostas_Valores");
    const propData = propSheet.getDataRange().getValues();

    const ssCrm = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"); 
    const contSheet = ssCrm.getSheetByName("DB-Contactos");
    const cliSheet = ssCrm.getSheetByName("DB-Clientes");
    const contData = contSheet ? contSheet.getDataRange().getValues() : [];
    const cliData = cliSheet ? cliSheet.getDataRange().getValues() : [];

    const pipeSs = SpreadsheetApp.openById(typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
    const pipeSheet = pipeSs.getSheetByName("Pipeline") || pipeSs.getSheets()[0];
    const pipeData = pipeSheet ? pipeSheet.getDataRange().getValues() : [];

    const cleanStr = (str) => String(str).trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

    let clientName = "";
    let contactName = "";
    let contactTitle = ""; // Grabs "Sr." or "Eng."
    let pdfBlobs = [];
    let projectNames = new Set();
    
    let lcWorkTypes = new Set();
    let lcActivitiesNames = new Set();
    let orcBases = []; 

    // 1. Gather Data, PDFs & Surface Snapshots
    for (let j = 0; j < pcNumbers.length; j++) {
        let pc = pcNumbers[j];
        
        let matchedPropMeta = null;
        for (let i = 1; i < propData.length; i++) {
            if (String(propData[i][0]).trim() === pc.trim()) {
                propSheet.getRange(i + 1, 5).setValue("Aprovada - Enviada ao Cliente");
                matchedPropMeta = {
                    cliente: String(propData[i][5] || "").trim(),
                    projeto: String(propData[i][7] || "").trim(),
                    zona: String(propData[i][8] || "").trim(),
                    localidade: String(propData[i][10] || "").trim(),
                    valor: parseFloat(propData[i][11]) || 0,
                    idProjeto: propData[i].length > 21 ? String(propData[i][21] || "").trim() : ""
                };

                if (!clientName) clientName = propData[i][5];
                if (!contactName) contactName = propData[i][6];
                if (propData[i][7]) projectNames.add(propData[i][7]);
                
                let oBase = String(propData[i][1]).trim();
                if (oBase) orcBases.push(oBase);

                // Pointing to Index 18 (Column 19) for the JSON Snapshot
                let jsonStr = String(propData[i][18]).trim();
                if (jsonStr && jsonStr.startsWith('{')) {
                    try {
                        let snap = JSON.parse(jsonStr);
                        if (snap.workType) lcWorkTypes.add(cleanStr(snap.workType));
                        if (snap.linhas && Array.isArray(snap.linhas)) {
                            snap.linhas.forEach(l => {
                                if (l.atividade) lcActivitiesNames.add(cleanStr(l.atividade));
                            });
                        }
                    } catch(e){}
                }

                // Proposal PDF Fetcher
                let pdfUrl = String(propData[i][13]).trim();
                if (pdfUrl) {
                    try {
                        let fileId = pdfUrl.match(/[-\w]{25,}/);
                        if (fileId) pdfBlobs.push(DriveApp.getFileById(fileId[0]).getAs(MimeType.PDF));
                    } catch(e) {}
                }
                break;
            }
        }

        if (pipeSheet) {
            let myShortPc = pc.split(" - ")[0].trim().toLowerCase();
            let foundPipeRow = false;
            const nowSend = new Date();
            for (let k = 1; k < pipeData.length; k++) {
                let rowShortPc = String(pipeData[k][4] || "").split(" - ")[0].trim().toLowerCase();
                if (rowShortPc === myShortPc) {
                    pipeSheet.getRange(k + 1, 9).clearDataValidations();
                    pipeSheet.getRange(k + 1, 9).setValue("Enviadas");
                    pipeSheet.getRange(k + 1, 17).setValue(nowSend);
                    foundPipeRow = true;
                    break;
                }
            }
            if (!foundPipeRow && matchedPropMeta) {
                let pcCode = pc.split(" - ")[0].trim();
                let displayPc = pcCode + (matchedPropMeta.cliente ? " - " + matchedPropMeta.cliente : "") + (matchedPropMeta.projeto ? " - " + matchedPropMeta.projeto : "");
                let newRow = [
                    nowSend.getFullYear(), Utilities.formatDate(nowSend, "Europe/Lisbon", "dd/MM/yyyy"),
                    "Comercial", matchedPropMeta.cliente, displayPc, matchedPropMeta.projeto,
                    matchedPropMeta.zona, matchedPropMeta.localidade, "Enviadas", matchedPropMeta.valor,
                    "", "", "", "", "", "", nowSend, "", false, false, "", matchedPropMeta.idProjeto
                ];
                pipeSheet.insertRowBefore(2);
                pipeSheet.getRange(2, 1, 1, newRow.length).setValues([newRow]);
                pipeData.splice(1, 0, newRow);
            }
        }
    }

    // 2. Resolve Email Address & Fetch Title
    let emailDestino = "";
    let cleanContact = cleanStr(contactName);
    let cleanClient = cleanStr(clientName);

    // 1. Try finding in contData by contactName
    if (contactName && contactName !== "A/C Direção" && contactName !== "") {
        let matchA = contData.find(r => cleanStr(r[2]) === cleanContact && cleanStr(r[3]) === cleanClient && String(r[5]).includes("@"));
        if (matchA) {
            if (matchA[5]) emailDestino = String(matchA[5]).trim();
            if (matchA[1]) contactTitle = String(matchA[1]).trim();
        }
        
        if (!emailDestino) {
            let matchB = contData.find(r => cleanStr(r[2]) === cleanContact && String(r[5]).includes("@"));
            if (matchB) {
                if (matchB[5]) emailDestino = String(matchB[5]).trim();
                if (matchB[1]) contactTitle = String(matchB[1]).trim();
            }
        }
    }

    // 2. 🚀 CRITICAL FOR PARTICULARES: If clientName is directly in contData as the contact!
    if (!emailDestino && clientName && cleanClient !== "particular") {
        let matchContactAsClient = contData.find(r => cleanStr(r[2]) === cleanClient && String(r[5]).includes("@"));
        if (matchContactAsClient) {
            if (matchContactAsClient[5]) emailDestino = String(matchContactAsClient[5]).trim();
            if (matchContactAsClient[1]) contactTitle = String(matchContactAsClient[1]).trim();
        }
    }
    
    // 3. Fuzzy search in contData by contactName or clientName
    if (!emailDestino) {
        let targets = [cleanContact, cleanClient].filter(t => t && t !== "particular" && t.length > 2);
        for (let t of targets) {
            let matchFuzzy = contData.find(r => {
                let rNome = cleanStr(r[2]);
                return rNome.length > 2 && (rNome.includes(t) || t.includes(rNome)) && String(r[5]).includes("@");
            });
            if (matchFuzzy) {
                if (matchFuzzy[5]) emailDestino = String(matchFuzzy[5]).trim();
                if (matchFuzzy[1]) contactTitle = String(matchFuzzy[1]).trim();
                break;
            }
        }
    }

    // 4. B2B Search: by empresa in contData
    if (!emailDestino && clientName && cleanClient !== "particular") {
        let matchC = contData.find(r => cleanStr(r[3]) === cleanClient && String(r[5]).includes("@"));
        if (matchC) {
            if (matchC[5]) emailDestino = String(matchC[5]).trim();
            if (matchC[1]) contactTitle = String(matchC[1]).trim();
        }
    }
    
    // 5. Check in cliData (DB-Clientes)
    if (!emailDestino && clientName) {
        let matchD = cliData.find(r => cleanStr(r[2]) === cleanClient && String(r[7]).includes("@"));
        if (matchD && matchD[7]) {
            emailDestino = String(matchD[7]).trim(); 
        } else {
            let matchE = cliData.find(r => {
                let dbCli = cleanStr(r[2]);
                return dbCli.length > 3 && (cleanClient.includes(dbCli) || dbCli.includes(cleanClient));
            });
            if (matchE && matchE[7] && String(matchE[7]).includes("@")) emailDestino = String(matchE[7]).trim();
        }
    }
    
    if (!emailDestino) throw new Error(`Não foi possível encontrar o email para a entidade: "${clientName}" (Contacto: "${contactName}").`);

    // --- 3. THE FOOLPROOF DEEP SCAN ENGINE ---
    const orcValSheet = ssFin.getSheetByName("DB-Orcamentos_Valores");
    if (orcValSheet) {
        const orcValData = orcValSheet.getDataRange().getValues();
        orcBases.forEach(ob => {
            let obBase = ob.split(" - ")[0].trim();
            let match = orcValData.find(r => String(r[0]).trim().split(" - ")[0].trim() === obBase);
            if (match && match[11]) lcWorkTypes.add(cleanStr(match[11]));
        });
    }

    const orcLinSheet = ssCrm.getSheetByName("DB-Orcamentos_Linhas");
    if (orcLinSheet) {
        const orcLinData = orcLinSheet.getDataRange().getValues();
        orcLinData.forEach(r => {
            let oId = String(r[3]).trim();
            let baseOrcId = oId.split(" - ")[0].trim();
            if (orcBases.some(ob => ob === oId || ob.split(" - ")[0].trim() === baseOrcId)) {
                let actName = cleanStr(r[11]);
                if (actName) lcActivitiesNames.add(actName);
            }
        });
    }

    let lcActivitiesIds = new Set();
    let lcProducts = new Set();
    const masterSs = SpreadsheetApp.openById(typeof TABLA_PRECIOS_ID !== 'undefined' ? TABLA_PRECIOS_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
    
    // Load DB_Atividades_Master to translate names to codes
    try {
        const ativSheet = masterSs.getSheetByName("DB_Atividades_Master");
        if (ativSheet) {
            const ativData = ativSheet.getDataRange().getValues();
            lcActivitiesNames.forEach(actName => {
                let match = ativData.find(a => cleanStr(a[1]) === actName || cleanStr(a[2]) === actName); 
                if (match && match[0]) {
                    lcActivitiesIds.add(String(match[0]).trim());
                }
            });
        }
    } catch(e) {}

    let recipesSheet = masterSs.getSheetByName("DB_Recipes") || masterSs.getSheetByName("DB-Recipes") || masterSs.getSheetByName("Receitas") || masterSs.getSheetByName("DB_Receitas");
    if (recipesSheet) {
        const recData = recipesSheet.getDataRange().getValues();
        for (let i = 1; i < recData.length; i++) {
            let rActId = cleanStr(recData[i][0]);
            let rActName = cleanStr(recData[i][1]);
            let rResId = cleanStr(recData[i][2]);
            let rResName = cleanStr(recData[i][3]);

            let isMatch = false;
            if (lcActivitiesIds.has(rActId) || lcActivitiesNames.has(rActName)) {
                isMatch = true;
            } else {
                lcActivitiesNames.forEach(quoteAct => {
                    if (rActName && rActName.length >= 2 && (quoteAct.includes(rActName) || rActName.includes(quoteAct))) {
                        isMatch = true;
                    }
                });
            }

            if (isMatch) {
                if (rActId) lcActivitiesIds.add(rActId);
                if (rResId) lcProducts.add(rResId);
                if (rResName) lcProducts.add(rResName); 
            }
        }
    }

    // 🚀 FIXED: Auto-Alias Bridge completely removed. 
    // Only raw activity names are injected to support direct Activity Name triggers in DB-Documentos.
    lcActivitiesNames.forEach(a => lcProducts.add(a));

    // 4. Intelligent Attachments
    const docSheet = ssFin.getSheetByName("DB-Documentos");
    const docData = docSheet ? docSheet.getDataRange().getValues() : [];
    let attachedDocIds = new Set();

    docData.forEach(row => {
        if (row.length < 4) return;
        let docName = String(row[0]).trim();
        let fileId = String(row[1]).trim();
        let triggerType = cleanStr(row[2]).toUpperCase();
        let triggerValues = String(row[3]).split(",").map(s => cleanStr(s));
        
        if (!fileId || attachedDocIds.has(fileId)) return;
        if (docName.startsWith("TEMPLATE_DOC")) return; 

        let shouldAttach = false;

        if (triggerType === "ALWAYS" || triggerType === "GLOBAL") {
            shouldAttach = true;
        } else if (triggerType === "WORK TYPE" || triggerType === "WORK_TYPE") {
            lcWorkTypes.forEach(wt => { if (triggerValues.includes(wt)) shouldAttach = true; });
        } else if (triggerType === "ACTIVITY") {
            lcActivitiesIds.forEach(id => { if (triggerValues.includes(id)) shouldAttach = true; });
            lcActivitiesNames.forEach(name => { if (triggerValues.includes(name)) shouldAttach = true; });
        } else if (triggerType === "PRODUCT") {
            lcProducts.forEach(prod => { 
                if (triggerValues.some(t => prod.includes(t) || t.includes(prod))) shouldAttach = true; 
            });
        }

        if (shouldAttach) {
            try { 
                pdfBlobs.push(DriveApp.getFileById(fileId).getBlob()); 
                attachedDocIds.add(fileId); 
            } catch(e) {
                console.error("Falha ao carregar o anexo: " + docName);
            }
        }
    });

    // 5. Email Body Integration
    const emailSheet = ssFin.getSheetByName("DB-Email_Bodies");
    const emailData = emailSheet ? emailSheet.getDataRange().getValues() : [];
    let emailHtml = "";
    let emailSubject = "";

    let primaryWorkType = Array.from(lcWorkTypes)[0];
    let matchEmail = emailData.find(r => cleanStr(r[0]) === primaryWorkType);
    if (!matchEmail) matchEmail = emailData.find(r => cleanStr(r[0]) === "multi-proposta");
    if (!matchEmail) matchEmail = emailData.find(r => String(r[0]).trim() === "Multi-Proposta");

    if (matchEmail && matchEmail[1] && matchEmail[2]) {
        emailSubject = String(matchEmail[1]).trim(); 
        emailHtml = String(matchEmail[2]).trim().replace(/\n/g, '<br>'); 
    } else {
        emailSubject = `Propostas Comerciais - ${clientName}`;
        emailHtml = `<p>Bom dia {{TITULO_DIRECTOR}},</p><br><p>Em anexo enviamos as propostas comerciais solicitadas.</p>`;
    }

    let displayContactName = contactName || "Direção";
    if (typeof displayContactName === "string") {
        displayContactName = displayContactName.replace(/-- Selecione o Contacto --/gi, "");
        displayContactName = displayContactName.replace(/\([^)]*\)/g, "");
        displayContactName = displayContactName.replace(/-/g, "").trim();
    }
    
    if (contactTitle && displayContactName && displayContactName !== "Direção") {
        displayContactName = contactTitle + " " + displayContactName;
    } else if (!displayContactName) {
        displayContactName = "Direção";
    }

    let joinedProjects = Array.from(projectNames).join(" / ");
    let displayPc = pcNumbers.length === 1 ? pcNumbers[0] : "Múltiplas Referências";

    emailSubject = emailSubject.replace(/{{TITULO_DIRECTOR}}/gi, displayContactName);
    emailSubject = emailSubject.replace(/{{CLIENT_NAME}}/gi, clientName);
    emailSubject = emailSubject.replace(/{{PC}}/gi, displayPc);
    emailSubject = emailSubject.replace(/{{PROJECT}}/gi, joinedProjects);

    emailHtml = emailHtml.replace(/{{TITULO_DIRECTOR}}/gi, displayContactName);
    emailHtml = emailHtml.replace(/{{CLIENT_NAME}}/gi, clientName);
    emailHtml = emailHtml.replace(/{{PC}}/gi, displayPc);
    emailHtml = emailHtml.replace(/{{PROJECT}}/gi, joinedProjects);

    let logoBlob = null;
    try {
        logoBlob = DriveApp.getFileById("1RylDhMk_v1J12jYQuDlhqTOhTWx-Oyzw").getBlob().setName("logoImage");
    } catch(e) {}

    const userSignature = `
    <br><br>
    <div style="font-family: Arial, sans-serif; font-size: 14px; color: #333;">
      <p>Qualquer questão suplementar, encontro-me ao dispor.</p>
      <p>Cumprimentos,</p>
      <p><strong style="font-size: 16px;">Departamento Orçamentação</strong></p>
      <br>
      <img src="cid:logoImage" alt="ConcreteCare Logo" style="max-height: 80px; width: auto; margin-bottom: 15px;">
      
      <table style="width: 100%; max-width: 500px; font-family: Arial, sans-serif; font-size: 11px; color: #555; border-collapse: collapse;">
        <tr>
          <td style="width: 50%; vertical-align: top; padding-bottom: 5px;">
            <strong style="color: #6f42c1;">PT:</strong> +351 910 803 473
          </td>
          <td style="width: 50%; vertical-align: top; padding-bottom: 5px;">
            <strong style="color: #6f42c1;">ES:</strong> +34 624 685 968
          </td>
        </tr>
        <tr>
          <td style="vertical-align: top; padding-bottom: 5px;">Rua Terceira Idade 155 Arm 2</td>
          <td style="vertical-align: top; padding-bottom: 5px;">Paseo Castellana 194</td>
        </tr>
        <tr>
          <td style="vertical-align: top; padding-bottom: 5px;">2645-260 Alcabideche</td>
          <td style="vertical-align: top; padding-bottom: 5px;">28046 Madrid</td>
        </tr>
        <tr>
          <td style="vertical-align: top;">Portugal</td>
          <td style="vertical-align: top;">España</td>
        </tr>
      </table>
      <br>
      <a href="https://concretecare.pt" style="color: #0056b3; text-decoration: none; font-size: 16px;">www.concretecare.pt</a>
    </div>`;
    
    emailHtml += userSignature;

    let draftOptions = {
        htmlBody: emailHtml,
        attachments: pdfBlobs,
        from: "orcamentos@concretecare.pt" 
    };

    if (logoBlob) {
        draftOptions.inlineImages = { logoImage: logoBlob };
    }

    let draft = GmailApp.createDraft(emailDestino, emailSubject, "", draftOptions);

    return { success: true, draftLink: `https://mail.google.com/mail/u/0/#drafts?compose=${draft.getMessageId()}` };
  } catch (err) {
    return { success: false, message: err.message };
  }
}

function getWorkTypeIndexString(wtName) {
  if (!wtName) return "00";
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName('DB-WorkTypes');
    if (!sheet) return "00";
    
    const data = sheet.getDataRange().getValues();
    let index = 1;
    for (let i = 1; i < data.length; i++) { // Skip header
      if (String(data[i][0]).trim().toLowerCase() === String(wtName).trim().toLowerCase()) {
        return String(index).padStart(2, '0');
      }
      if (String(data[i][0]).trim() !== "") index++;
    }
  } catch(e) {}
  return "00";
}

// =========================================================================
// 🚀 PHASE 3: CLIENT PORTAL & AUTOMATED GRAVITY ENGINE (DUAL-DB)
// =========================================================================

const DB_PROPOSTAS_ID = "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4";



function RUN_MY_TEST() {
  const res = testPaymentMatcher("100% Confirming");
  console.log(JSON.stringify(res, null, 2));
}
function testPaymentMatcher(condPagamentoStr) {
  try {
    const mapSs = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const mapSheet = mapSs.getSheetByName("DB-Textos_Pagamento"); 
    
    if (!mapSheet) return { error: "Sheet DB-Textos_Pagamento not found!" };
    
    const mapData = mapSheet.getDataRange().getValues();
    let selectedOptions = condPagamentoStr.split(","); 
    
    let debugLog = {
      inputReceived: condPagamentoStr,
      splitArray: selectedOptions,
      totalRowsInDB: mapData.length,
      dbSampleRow1: { short: mapData[1][0], longLength: String(mapData[1][1]).length },
      matches: []
    };

    selectedOptions.forEach(shortOption => {
        let shortTrimmed = String(shortOption).replace(/\s+/g, '').toLowerCase();
        let foundMatch = false;
        
        for (let i = 1; i < mapData.length; i++) {
            let dbShortText = String(mapData[i][0]).replace(/\s+/g, '').toLowerCase(); 
            let dbLongText = String(mapData[i][1]);  
            
            if (dbShortText === shortTrimmed) {
                debugLog.matches.push({
                    searchedFor: shortTrimmed,
                    foundInDb: dbShortText,
                    success: true,
                    longTextRetrieved: dbLongText
                });
                foundMatch = true;
                break;
            }
        }
        
        if (!foundMatch) {
            debugLog.matches.push({
                searchedFor: shortTrimmed,
                success: false,
                reason: "Did not match any row in column A."
            });
        }
    });

    return debugLog;

  } catch(e) {
    return { error: e.message, stack: e.stack };
  }
}

function bloquearEmEstudoComercial(pcNumber) {
  try {
    const PIPELINE_ID = typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
    const pipeSs = SpreadsheetApp.openById(PIPELINE_ID);
    const pipeSheet = pipeSs.getSheetByName("Pipeline"); 
    
    if (pipeSheet) {
        const pipeData = pipeSheet.getDataRange().getValues();
        const targetPc = String(pcNumber).trim();
        
        // Use Family ID matching so it catches versions (.A.2 etc)
        const getFamilyId = (fullId) => {
            if (!fullId) return "";
            let raw = String(fullId).split(" - ")[0].trim();
            let parts = raw.split(".");
            if (parts.length === 4 && raw.startsWith("O-")) return parts[0] + "." + parts[2]; 
            return parts[0]; 
        };
        
        const targetBase = getFamilyId(targetPc);
        
        for (let i = 1; i < pipeData.length; i++) {
            let rowPcFull = String(pipeData[i][4]).trim(); 
            let rowBasePc = getFamilyId(rowPcFull);
            
            if (rowBasePc === targetBase && targetBase !== "") {
                // Column I (Index 8) is Status
                pipeSheet.getRange(i + 1, 9).setValue("Em Estudo Comercial"); 
                break;
            }
        }
    }
    return { success: true };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function recoveryMissingProposals() {
  const PROPOSTAS_DB_ID = "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4"; 
  const ss = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
  
  const sheetValores = ss.getSheetByName("DB-Propostas_Valores");
  const sheetHist = ss.getSheetByName("DB-Propostas");
  
  if (!sheetValores || !sheetHist) {
    console.error("Uma das folhas não foi encontrada.");
    return;
  }
  
  // 1. Get Data from both sheets
  const valData = sheetValores.getDataRange().getValues();
  const histData = sheetHist.getDataRange().getValues();
  
  const valHeaders = valData[0];
  const histHeaders = histData[0];
  
  // 2. Build an array of existing PC Numbers in DB-Propostas so we don't duplicate
  const existingPCs = [];
  const colHistPc = histHeaders.findIndex(h => String(h).trim() === "PC Number" || String(h).trim() === "ID Proposta");
  if (colHistPc !== -1) {
    for (let i = 1; i < histData.length; i++) {
      existingPCs.push(String(histData[i][colHistPc]).trim());
    }
  }

  // 3. Find column indexes in DB-Propostas_Valores
  const vId = valHeaders.findIndex(h => String(h).trim() === "ID Proposta");
  const vData = valHeaders.findIndex(h => String(h).trim() === "Data Criação");
  const vCliente = valHeaders.findIndex(h => String(h).trim() === "Cliente");
  const vProj = valHeaders.findIndex(h => String(h).trim() === "Projeto");
  const vLoc = valHeaders.findIndex(h => String(h).trim() === "Localidade");
  const vZona = valHeaders.findIndex(h => String(h).trim() === "Zona");
  const vDist = valHeaders.findIndex(h => String(h).trim() === "Distritos");
  const vCont = valHeaders.findIndex(h => String(h).trim() === "Contacto");
  const vValor = valHeaders.findIndex(h => String(h).trim() === "Valor Total (€)");
  const vBeton = valHeaders.findIndex(h => String(h).trim() === "Betonagens");
  const vEst = valHeaders.findIndex(h => String(h).trim() === "Estado");
  const vJson = valHeaders.findIndex(h => String(h).trim() === "JSON Snapshot");

  if (vId === -1) {
    console.error("Coluna ID Proposta não encontrada em DB-Propostas_Valores.");
    return;
  }

  const rowsToInsert = [];

  // 4. Loop through DB-Propostas_Valores and map to the Historical array
  for (let i = 1; i < valData.length; i++) {
    let currentId = String(valData[i][vId]).trim();
    
    // If it has an ID and is NOT already in DB-Propostas
    if (currentId !== "" && !existingPCs.includes(currentId)) {
      
      // Try to extract Work Type from the JSON snapshot
      let workTypeStr = "";
      if (vJson !== -1 && valData[i][vJson]) {
        try {
          let parsedJson = JSON.parse(valData[i][vJson]);
          workTypeStr = parsedJson.workType || "";
        } catch (e) {
          // JSON parse failed, leave work type empty
        }
      }

      // Build the exact row array for DB-Propostas
      let newRow = [
        vData !== -1 ? valData[i][vData] : new Date(), // A: Data Proposta
        currentId,                                     // B: PC Number
        vCliente !== -1 ? valData[i][vCliente] : "",   // C: Cliente
        vProj !== -1 ? valData[i][vProj] : "",         // D: Obra
        vLoc !== -1 ? valData[i][vLoc] : "",           // E: Localidade
        vZona !== -1 ? valData[i][vZona] : "",         // F: Zona
        vDist !== -1 ? valData[i][vDist] : "",         // G: Distritos
        vCont !== -1 ? valData[i][vCont] : "",         // H: Director de Obra
        vValor !== -1 ? valData[i][vValor] : "",       // I: Valor Proposta
        "",                                            // J: Total Desconto
        vBeton !== -1 ? valData[i][vBeton] : "",       // K: Nº Betonagens
        "",                                            // L: TEE
        "",                                            // M: TEO/Dias de Obra
        "",                                            // N: Obra fora de Distrito
        vEst !== -1 ? valData[i][vEst] : "",           // O: Proposal Status
        workTypeStr                                    // P: Work Type
      ];
      
      rowsToInsert.push(newRow);
      existingPCs.push(currentId); // Add to our list so we don't process duplicates
    }
  }

  // 5. Bulk insert the missing rows
  if (rowsToInsert.length > 0) {
    const startRow = sheetHist.getLastRow() + 1;
    sheetHist.getRange(startRow, 1, rowsToInsert.length, rowsToInsert[0].length).setValues(rowsToInsert);
    console.log("SUCESSO: Foram recuperadas e inseridas " + rowsToInsert.length + " propostas em DB-Propostas.");
  } else {
    console.log("Nenhuma proposta em falta. A DB-Propostas já está atualizada.");
  }
}

function apagarPropostaBackend(pcId) {
  try {
    const ss = SpreadsheetApp.openById(typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg");
    
    // 1. Delete from Main Values DB
    const sheetVals = ss.getSheetByName("DB-Propostas_Valores");
    if (sheetVals) {
      const data = sheetVals.getDataRange().getValues();
      for (let i = data.length - 1; i > 0; i--) {
        if (String(data[i][0]).trim() === String(pcId).trim()) {
          sheetVals.deleteRow(i + 1);
          break;
        }
      }
    }

    // 2. Delete from Historical DB
    const sheetHist = ss.getSheetByName("DB-Propostas");
    if (sheetHist) {
      const histData = sheetHist.getDataRange().getValues();
      for (let i = histData.length - 1; i > 0; i--) {
        if (String(histData[i][1]).trim() === String(pcId).trim()) {
          sheetHist.deleteRow(i + 1);
          break;
        }
      }
    }

    // 3. Delete from Kanban Pipeline
    try {
      const PIPELINE_ID = typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
      const pipeSs = SpreadsheetApp.openById(PIPELINE_ID);
      const pipeSheet = pipeSs.getSheetByName("Pipeline");
      if (pipeSheet) {
        const pipeData = pipeSheet.getDataRange().getValues();
        for (let i = pipeData.length - 1; i > 0; i--) {
          let pipePc = String(pipeData[i][4]).trim(); 
          if (pipePc.includes(String(pcId).trim())) {
            pipeSheet.deleteRow(i + 1);
            break;
          }
        }
      }
    } catch(pipeErr) {
      console.log("Aviso: Não foi possível apagar da Pipeline - " + pipeErr.message);
    }

    return { success: true, message: `Proposta ${pcId} apagada com sucesso!` };
  } catch (e) {
    return { success: false, message: "Erro ao apagar: " + e.message };
  }
}

// ==========================================
// MÓDULO: CUSTOS INDIRETOS (CONFIGURAÇÕES)
// ==========================================

function getCustosIndiretosMaster() {
  try {
    // Aponta estritamente para a base de dados de Propostas correta
    const ss = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
    const sheet = ss.getSheetByName("DB-Custos_Indiretos");
    
    if (!sheet) return [];
    
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return []; // Retorna vazio se só tiver o cabeçalho
    
    let results = [];
    
    // Mapeia as colunas exatas da folha DB-Custos_Indiretos
    for (let i = 1; i < data.length; i++) {
      let row = data[i];
      if (!row[0]) continue; // Salta linhas vazias
      
      results.push({
        ID: row[0],
        Nome: row[1],
        Unidade: row[2],
        CustoUnitario: row[3],
        TipoCalculo: row[4],
        Estado: row[5]
      });
    }
    
    return results;
  } catch (err) {
    return []; // Previne bloqueios na UI em caso de erro
  }
}

function saveCustoIndiretoMaster(payload) {
  try {
    // 1. Point to the correct Propostas Database!
    const ss = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
    
    // 2. Use the exact tab name (with the hyphen!)
    let sheet = ss.getSheetByName("DB-Custos_Indiretos");
    
    // Auto-create sheet if it doesn't exist
    if (!sheet) {
      sheet = ss.insertSheet("DB-Custos_Indiretos");
      sheet.appendRow(["ID", "Nome", "Unidade", "Custo Unitario", "Tipo Calculo", "Estado"]);
    }
    
    const data = sheet.getDataRange().getValues();
    let rowIndex = -1;
    
    // Check if updating existing
    if (payload.ID) {
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]) === String(payload.ID)) {
          rowIndex = i + 1; // +1 for 1-based indexing
          break;
        }
      }
    }
    
    // Generate new ID if needed
    if (rowIndex === -1 || !payload.ID) {
      payload.ID = "IND-" + new Date().getTime();
      rowIndex = data.length + 1;
    }
    
    const rowData = [
      payload.ID,
      payload.Nome || "",
      payload.Unidade || "",
      payload.CustoUnitario || 0,
      payload.TipoCalculo || "Fixo",
      payload.Estado || "Ativo"
    ];
    
    if (rowIndex > data.length) {
      sheet.appendRow(rowData);
    } else {
      sheet.getRange(rowIndex, 1, 1, rowData.length).setValues([rowData]);
    }
    
    return { success: true, message: "Custo indireto guardado com sucesso!", id: payload.ID };
  } catch (err) {
    return { success: false, message: err.message };
  }
}

// =========================================================================
// 🚀 PHASE 3: CLIENT PORTAL & AUTOMATED GRAVITY ENGINE
// =========================================================================

function getPropostaDetailsForPortal(pcId, portalOptions) {
  try {
    const searchId = String(pcId || "").trim().toLowerCase();
    const cleanId = (s) => String(s || '').trim().toLowerCase().split(' - ')[0].split('.')[0].replace(/^(obra-|obr-|pc-|o-|prj-)/i, '').trim();
    const searchDigits = cleanId(searchId);
    const opts = portalOptions || {};

    const parseMoney = (val) => {
        if (typeof val === 'number') return isNaN(val) ? 0 : val;
        if (!val) return 0;
        let s = String(val).replace(/[^0-9,.-]/g, '').trim();
        if (s.includes(',') && s.includes('.')) {
            if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
            else s = s.replace(/,/g, '');
        } else if (s.includes(',')) {
            s = s.replace(',', '.');
        }
        let n = parseFloat(s);
        return isNaN(n) ? 0 : n;
    };

    const parseDateObj = (val) => {
        if (!val || val === "-" || val === "N/D" || val === "") return null;
        if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
        let str = String(val).trim();
        if (str.includes('/')) {
            let parts = str.split('/');
            if (parts.length === 3) {
                let day = parseInt(parts[0], 10);
                let month = parseInt(parts[1], 10) - 1;
                let yr = parseInt(parts[2].split(' ')[0], 10);
                if (yr < 100) yr += 2000;
                let d = new Date(yr, month, day);
                if (!isNaN(d.getTime())) return d;
            }
        }
        let parsed = new Date(str);
        return isNaN(parsed.getTime()) ? null : parsed;
    };

    const formatDate = (d) => {
        let date = parseDateObj(d);
        if (!date) return "";
        return Utilities.formatDate(date, "Europe/Lisbon", "dd/MM/yyyy");
    };

    const isMatchPortal = (val) => {
        if (!val) return false;
        let s = String(val).trim().toLowerCase();
        let sBase = s.split(" - ")[0].trim();
        if (s === searchId || sBase === searchId) return true;
        if (searchId.length >= 4 && (s.includes(searchId) || searchId.includes(sBase))) return true;
        let vDigits = cleanId(sBase);
        if (searchDigits && searchDigits.length >= 4 && vDigits && vDigits === searchDigits) return true;
        return false;
    };

    const formatCurrency = (val) => {
        let n = parseMoney(val);
        return new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(n);
    };

    const extractPdfFromRow = (row, preferredCols) => {
        if (!row) return "";
        if (Array.isArray(preferredCols)) {
            for (let c of preferredCols) {
                if (c >= 0 && c < row.length) {
                    let v = String(row[c] || "").trim();
                    if (v.startsWith("http")) return v;
                }
            }
        }
        for (let idx = 0; idx < row.length; idx++) {
            let cell = String(row[idx] || "").trim();
            if (cell.startsWith("http") && (cell.includes("drive.google.com") || cell.includes("docs.google.com") || cell.includes("toconline") || cell.toLowerCase().includes(".pdf"))) {
                return cell;
            }
        }
        return "";
    };

    const isStatusAdjudicated = (st) => {
        let s = String(st || "").trim().toLowerCase();
        return s.includes("adjudic") || s.includes("produ") || s.includes("execu") ||
               s.includes("prep") || s.includes("plane") || s.includes("fatur") ||
               s.includes("conclu") || s.includes("termin") || s.includes("ganh");
    };

    const isStatusVoid = (st) => {
        let s = String(st || "").trim().toLowerCase();
        return s.includes("anulad") || s.includes("eliminad") || s.includes("cancelad") || s.includes("recusad") || s.includes("perdid");
    };

    const isGenericLabel = (str) => {
        let s = String(str || "").trim().toLowerCase();
        return !s || s.length < 3 || ["obra", "geral", "n/d", "sem nome", "teste", "cliente", "obra concretecare", "cliente concretecare", "-"].includes(s);
    };

    // 1. FAST CACHE CHECK
    const props = PropertiesService.getScriptProperties();
    const isCacheLocked = props.getProperty("ADJ_LOCK_" + searchId) === "TRUE";

    // 2. FETCH PROPOSAL DETAILS (DB-Propostas_Valores) & JOB-SITE AGGREGATION
    const ss = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4"); 
    const dbSs = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Propostas_Valores");
    let foundPropRow = null;
    let allPropRows = [];
    let headers = [];

    let estCol = -1, valCol = -1, dateCol = -1, modCol = -1, condCol = -1, cliCol = -1, contCol = -1, projCol = -1, pdfCol = -1, procCol = -1;
    let cEst = 4, cVal = 11, cDate = 2, cMod = 15, cCond = 16, cCli = 5, cCont = 6, cProj = 7, cPdf = 13, cProc = 21;

    if (sheet) {
        allPropRows = sheet.getDataRange().getValues();
        headers = allPropRows[0].map(h => String(h).trim().toLowerCase());
        
        estCol = headers.findIndex(h => h.includes('estado'));
        valCol = headers.findIndex(h => h.includes('total') || h.includes('valor'));
        dateCol = headers.findIndex(h => h === 'data' || h.includes('criação'));
        modCol = headers.findIndex(h => h.includes('modifica') || h.includes('adjudic'));
        condCol = headers.findIndex(h => h.includes('condi'));
        cliCol = headers.findIndex(h => h === 'cliente');
        contCol = headers.findIndex(h => h === 'contacto');
        projCol = headers.findIndex(h => h === 'projeto' || h.includes('projeto') || h.includes('obra'));
        pdfCol = headers.findIndex(h => h.includes('pdf') || h.includes('link'));
        procCol = headers.findIndex(h => h.includes('id_processo') || h.includes('processo'));

        cEst = estCol > -1 ? estCol : 4; 
        cVal = valCol > -1 ? valCol : 11;
        cDate = dateCol > -1 ? dateCol : 2;
        cMod = modCol > -1 ? modCol : 15;
        cCond = condCol > -1 ? condCol : 16;
        cCli = cliCol > -1 ? cliCol : 5;
        cCont = contCol > -1 ? contCol : 6;
        cProj = projCol > -1 ? projCol : 7;
        cPdf = pdfCol > -1 ? pdfCol : 13;
        cProc = procCol > -1 ? procCol : 21;

        // First try exact ID match before broader project/client match
        for (let i = allPropRows.length - 1; i > 0; i--) {
            let rowId = String(allPropRows[i][0]).trim().toLowerCase();
            let rowOrc = String(allPropRows[i][1] || "").trim().toLowerCase();
            if (rowId === searchId || rowId.split(" - ")[0].trim() === searchId || rowOrc === searchId) {
                foundPropRow = allPropRows[i];
                break;
            }
        }
        if (!foundPropRow) {
            for (let i = allPropRows.length - 1; i > 0; i--) {
                let rowId = String(allPropRows[i][0]).trim().toLowerCase();
                let rowProj = String(allPropRows[i][cProj] || "").trim().toLowerCase();
                let rowCli = String(allPropRows[i][cCli] || "").trim().toLowerCase();
                if (isMatchPortal(rowId) || isMatchPortal(rowProj) || isMatchPortal(rowCli)) {
                    foundPropRow = allPropRows[i];
                    break;
                }
            }
        }
    }

    // Check DB-Obras to verify if work is already active/awarded
    let foundObraRow = null;
    let allObraRows = [];
    let oHeaders = [];
    try {
        const oSheet = dbSs.getSheetByName("DB-Obras");
        if (oSheet) {
            allObraRows = oSheet.getDataRange().getValues();
            oHeaders = allObraRows[0].map(h => String(h).trim().toLowerCase());
            for (let k = 1; k < allObraRows.length; k++) {
                let rPc = String(allObraRows[k][4]).trim().toLowerCase();
                let rOid = String(allObraRows[k][5]).trim().toLowerCase();
                let rUniq = String(allObraRows[k][0]).trim().toLowerCase();
                let rProj = String(allObraRows[k][3]).trim().toLowerCase();
                let rCli = String(allObraRows[k][2]).trim().toLowerCase();
                if (isMatchPortal(rPc) || isMatchPortal(rOid) || isMatchPortal(rUniq) || isMatchPortal(rProj) || isMatchPortal(rCli)) {
                    foundObraRow = allObraRows[k];
                    break;
                }
            }
        }
    } catch(errObrasCheck) {}

    let foundProjRow = null;
    try {
        const pSheetPortal = dbSs.getSheetByName("DB-Projetos") || dbSs.getSheetByName("DB-Processos");
        if (pSheetPortal && pSheetPortal.getLastRow() > 1) {
            const pRows = pSheetPortal.getDataRange().getValues();
            for (let p = 1; p < pRows.length; p++) {
                let pId = String(pRows[p][0] || "").trim().toLowerCase();
                let pName = String(pRows[p][1] || "").trim().toLowerCase();
                if (isMatchPortal(pId) || (pName && pName === searchId)) {
                    foundProjRow = pRows[p];
                    break;
                }
            }
            if (foundProjRow && !foundPropRow && !foundObraRow) {
                let resolvedPName = String(foundProjRow[1] || "").trim().toLowerCase();
                if (resolvedPName) {
                    for (let i = allPropRows.length - 1; i > 0; i--) {
                        if (String(allPropRows[i][cProj] || "").trim().toLowerCase() === resolvedPName) {
                            foundPropRow = allPropRows[i];
                            break;
                        }
                    }
                    for (let k = 1; k < allObraRows.length; k++) {
                        if (String(allObraRows[k][3] || "").trim().toLowerCase() === resolvedPName) {
                            foundObraRow = allObraRows[k];
                            break;
                        }
                    }
                }
            }
        }
    } catch (errProjPortal) {}

    if (!foundPropRow && !foundObraRow && !foundProjRow) {
        return { success: false, message: "Proposta ou Processo não encontrado." };
    }

    let projNome = (foundPropRow && foundPropRow[cProj]) ? String(foundPropRow[cProj]).trim() : "";
    if (!projNome && foundObraRow) projNome = String(foundObraRow[3] || "").trim();
    if (!projNome && foundProjRow) projNome = String(foundProjRow[1] || "").trim();

    let cliNome = (foundPropRow && foundPropRow[cCli]) ? String(foundPropRow[cCli]).trim() : "";
    if (!cliNome && foundObraRow) cliNome = String(foundObraRow[2] || "").trim();
    if (!cliNome && foundProjRow) cliNome = String(foundProjRow[2] || foundProjRow[8] || "").trim();

    let contNome = (foundPropRow && foundPropRow[cCont]) ? String(foundPropRow[cCont]).trim() : "";
    if (!contNome && foundProjRow) contNome = String(foundProjRow[5] || foundProjRow[9] || "").trim();
    let procIdTarget = (foundPropRow && foundPropRow.length > cProc) ? String(foundPropRow[cProc] || "").trim().toLowerCase() : "";
    if (!procIdTarget && foundObraRow) procIdTarget = String(foundObraRow[1] || "").trim().toLowerCase();
    if (!procIdTarget && foundProjRow) procIdTarget = String(foundProjRow[0] || "").trim().toLowerCase();

    let projNorm = projNome.toLowerCase();
    let cliNorm = cliNome.toLowerCase();
    let canMatchByJobSiteName = !isGenericLabel(projNorm);

    // Build lookup map of Quote / Proposal Names from DB-Orcamentos_Valores
    let portalOrcNamesMap = {};
    let portalOrcNamesByDigits = {};
    try {
        const orcSheetPortal = ss.getSheetByName("DB-Orcamentos_Valores");
        if (orcSheetPortal && orcSheetPortal.getLastRow() > 1) {
            const orcDataPortal = orcSheetPortal.getDataRange().getValues();
            for (let j = 1; j < orcDataPortal.length; j++) {
                let rawOrcId = String(orcDataPortal[j][0] || "").split(" - ")[0].trim();
                if (!rawOrcId) continue;
                let nOrc = orcDataPortal[j].length > 16 ? String(orcDataPortal[j][16] || "").trim() : "";
                if (!nOrc && orcDataPortal[j][5]) {
                    try {
                        let pJson = JSON.parse(String(orcDataPortal[j][5]));
                        if (typeof inferQuoteNameFromParsed === "function") {
                            nOrc = inferQuoteNameFromParsed(pJson);
                        } else {
                            nOrc = String(pJson.nomeOrcamento || pJson.quoteName || pJson.nome || "").trim();
                        }
                    } catch (e) {}
                }
                if (nOrc) {
                    portalOrcNamesMap[rawOrcId] = nOrc;
                    let parts = rawOrcId.split(".");
                    if (parts.length === 4 && rawOrcId.startsWith("O-")) {
                        let famId = parts[0] + "." + parts[2];
                        if (!portalOrcNamesMap[famId]) portalOrcNamesMap[famId] = nOrc;
                    }
                    let oDig = cleanId(rawOrcId);
                    if (oDig && oDig.length >= 4 && !portalOrcNamesByDigits[oDig]) {
                        portalOrcNamesByDigits[oDig] = nOrc;
                    }
                }
            }
        }
    } catch (eOrcNames) {}

    // 2.1 DISCOVER ALL PROPOSALS FOR THIS JOB-SITE (Supports additional proposals requested for the same job-site)
    let rawJobSiteProposals = [];
    if (allPropRows.length > 1) {
        for (let i = 1; i < allPropRows.length; i++) {
            let r = allPropRows[i];
            let rId = String(r[0] || "").trim();
            let rOrc = String(r[1] || "").trim();
            if (!rId && !rOrc) continue;

            let rProj = String(r[cProj] || "").trim().toLowerCase();
            let rCli = String(r[cCli] || "").trim().toLowerCase();
            let rProc = (r.length > cProc) ? String(r[cProc] || "").trim().toLowerCase() : "";
            let rEst = String(r[cEst] || "").trim();

            let isSameDirect = isMatchPortal(rId.toLowerCase()) || isMatchPortal(rOrc.toLowerCase());
            let isSameProc = procIdTarget && procIdTarget.length >= 4 && rProc === procIdTarget;
            let isSameJobSite = canMatchByJobSiteName && rProj === projNorm &&
                                (isGenericLabel(cliNorm) || isGenericLabel(rCli) || rCli === cliNorm);

            if (isSameDirect || isSameProc || isSameJobSite) {
                let isPrimaryRow = (foundPropRow && r === foundPropRow);
                if (isStatusVoid(rEst) && !isPrimaryRow) continue;

                let pdfUrl = extractPdfFromRow(r, [cPdf, 13, 12]);
                let vNum = parseMoney(r[cVal]);
                let dC = r[cDate];
                let dM = r[cMod];
                let isAdj = isStatusAdjudicated(rEst) || (props.getProperty("ADJ_LOCK_" + rId.toLowerCase()) === "TRUE");
                let nomePropPortal = r.length > 19 ? String(r[19] || "").trim() : "";
                if (!nomePropPortal && r[18]) {
                    try {
                        let pSnap = JSON.parse(String(r[18]));
                        nomePropPortal = String(pSnap.nomeProposta || pSnap.nomeOrcamento || pSnap.quoteName || "").trim();
                        if (!nomePropPortal && typeof inferQuoteNameFromParsed === "function") {
                            nomePropPortal = inferQuoteNameFromParsed(pSnap);
                        }
                    } catch (e) {}
                }
                let rIdShort = rId.split(" - ")[0].trim();
                let rOrcShort = rOrc.split(" - ")[0].trim();
                let altOrcKey = rIdShort.startsWith("PC-") ? ("O-" + rIdShort.substring(3)) : rIdShort;
                let famKey = "";
                let orcCandidate = rOrcShort || altOrcKey;
                let orcParts = orcCandidate.split(".");
                if (orcParts.length === 4 && orcCandidate.startsWith("O-")) {
                    famKey = orcParts[0] + "." + orcParts[2];
                }
                let rDig = cleanId(rIdShort || rOrcShort);
                if (!nomePropPortal) {
                    nomePropPortal = portalOrcNamesMap[rOrcShort] ||
                                     portalOrcNamesMap[altOrcKey] ||
                                     (famKey ? portalOrcNamesMap[famKey] : "") ||
                                     (rDig ? portalOrcNamesByDigits[rDig] : "") || "";
                }

                rawJobSiteProposals.push({
                    rowIndex: i,
                    idProposta: rId || rOrc,
                    idProp: rId || rOrc,
                    orcBase: rOrc,
                    nomeProposta: nomePropPortal,
                    rootDigits: rDig,
                    rawDataCriacao: dC,
                    dataCriacao: formatDate(dC),
                    rawDataAdjudicacao: dM,
                    dataAdjudicacao: formatDate(dM),
                    estado: rEst || "Em Análise",
                    isAdjudicated: isAdj,
                    valorRaw: vNum,
                    valorFormatted: formatCurrency(vNum),
                    pdfUrl: pdfUrl,
                    isPrimary: isPrimaryRow
                });
            }
        }
    }

    // Deduplicate proposals by commercial ID (keep latest row per ID, preserving nomeProposta & pdfUrl)
    let byPropIdMap = {};
    rawJobSiteProposals.forEach(p => {
        let key = String(p.idProposta).split(" - ")[0].trim().toLowerCase();
        if (byPropIdMap[key]) {
            if (!p.nomeProposta && byPropIdMap[key].nomeProposta) p.nomeProposta = byPropIdMap[key].nomeProposta;
            if (!p.pdfUrl && byPropIdMap[key].pdfUrl) p.pdfUrl = byPropIdMap[key].pdfUrl;
            if (byPropIdMap[key].isAdjudicated) p.isAdjudicated = true;
        }
        byPropIdMap[key] = p;
    });
    let dedupedProps = Object.values(byPropIdMap);

    // Group by rootDigits so if a root has multiple internal sub-versions (.01, .02), we keep adjudicated/PDF/latest ones
    let byRootGroups = {};
    dedupedProps.forEach(p => {
        let rk = p.rootDigits || p.idProposta;
        if (!byRootGroups[rk]) byRootGroups[rk] = [];
        byRootGroups[rk].push(p);
    });
    let jobSiteProposals = [];
    Object.keys(byRootGroups).forEach(rk => {
        let group = byRootGroups[rk];
        if (group.length === 1) {
            jobSiteProposals.push(group[0]);
        } else {
            // Keep the latest in the group, plus any other in the group that was explicitly adjudicated or has a distinct PDF sent after adjudication
            let latest = group[group.length - 1];
            group.forEach(item => {
                if (item === latest || item.isAdjudicated || item.isPrimary) {
                    if (!jobSiteProposals.includes(item)) jobSiteProposals.push(item);
                }
            });
        }
    });

    // Sort jobSiteProposals chronologically (oldest to newest)
    jobSiteProposals.sort((a, b) => {
        let dA = parseDateObj(a.rawDataCriacao);
        let dB = parseDateObj(b.rawDataCriacao);
        let tA = dA ? dA.getTime() : 0;
        let tB = dB ? dB.getTime() : 0;
        return (tA - tB) || (a.rowIndex - b.rowIndex);
    });

    // 2.2 DISCOVER ALL KANBAN CARDS (DB-Obras) FOR THIS JOB-SITE
    let jobSiteObras = [];
    if (allObraRows.length > 1) {
        let propIdSet = new Set(jobSiteProposals.map(p => String(p.idProposta).split(" - ")[0].trim().toLowerCase()));
        let propDigitSet = new Set(jobSiteProposals.map(p => p.rootDigits).filter(Boolean));
        for (let k = 1; k < allObraRows.length; k++) {
            let oRow = allObraRows[k];
            let rUniq = String(oRow[0] || "").trim().toLowerCase();
            let rProc = String(oRow[1] || "").trim().toLowerCase();
            let rCli = String(oRow[2] || "").trim().toLowerCase();
            let rProj = String(oRow[3] || "").trim().toLowerCase();
            let rPc = String(oRow[4] || "").trim().toLowerCase();
            let rPcBase = rPc.split(" - ")[0].trim();
            let rOid = String(oRow[5] || "").trim().toLowerCase();
            let rDigits = cleanId(rPcBase || rOid);

            let matchByPortal = isMatchPortal(rPc) || isMatchPortal(rOid) || isMatchPortal(rUniq);
            let matchByProp = (rPcBase && propIdSet.has(rPcBase)) || (rDigits && propDigitSet.has(rDigits));
            let matchByJobSite = canMatchByJobSiteName && rProj === projNorm &&
                                 (isGenericLabel(cliNorm) || isGenericLabel(rCli) || rCli === cliNorm);
            let matchByProc = procIdTarget && procIdTarget.length >= 4 && rProc === procIdTarget;

            if (matchByPortal || matchByProp || matchByJobSite || matchByProc) {
                jobSiteObras.push(oRow);
                let rawOProg = oRow[19];
                let oProgNum = typeof rawOProg === 'number'
                    ? (rawOProg > 1 ? Math.round(rawOProg) : Math.round(rawOProg * 100))
                    : (parseFloat(String(rawOProg || '0').replace('%', '').replace(',', '.')) || 0);
                // Mark corresponding proposal as adjudicated if it has a DB-Obras row
                jobSiteProposals.forEach(p => {
                    let pBase = String(p.idProposta).split(" - ")[0].trim().toLowerCase();
                    if (pBase === rPcBase || (p.rootDigits && p.rootDigits === rDigits)) {
                        p.isAdjudicated = true;
                        p.obraId = String(oRow[5] || "").trim();
                        p.obraProgress = Math.max(0, Math.min(100, Math.round(oProgNum)));
                        p.obraEstado = String(oRow[20] || "Em Execução").trim();
                    }
                });
            }
        }
    }
    if (!foundObraRow && jobSiteObras.length > 0) {
        foundObraRow = jobSiteObras[jobSiteObras.length - 1];
    }

    // Build comprehensive matchIds & matchDigits across the ENTIRE Job-Site
    let matchIds = [searchId, searchId.split(" - ")[0].trim()];
    let matchDigits = [];
    if (searchDigits && searchDigits.length >= 4) matchDigits.push(searchDigits);

    jobSiteProposals.forEach(p => {
        let pId = String(p.idProposta || "").trim().toLowerCase();
        let pBase = pId.split(" - ")[0].trim();
        let pOrc = String(p.orcBase || "").trim().toLowerCase();
        if (pId) matchIds.push(pId, pBase);
        if (pOrc) matchIds.push(pOrc);
        if (p.rootDigits && p.rootDigits.length >= 4) matchDigits.push(p.rootDigits);
    });

    jobSiteObras.forEach(oRow => {
        let oUniq = String(oRow[0] || "").trim().toLowerCase();
        let oPc = String(oRow[4] || "").trim().toLowerCase();
        let oId = String(oRow[5] || "").trim().toLowerCase();
        if (oUniq) matchIds.push(oUniq);
        if (oPc) {
            let pcBase = oPc.split(" - ")[0].trim();
            matchIds.push(oPc, pcBase);
            let pcd = cleanId(pcBase);
            if (pcd && pcd.length >= 4) matchDigits.push(pcd);
        }
        if (oId) {
            matchIds.push(oId);
            let idd = cleanId(oId);
            if (idd && idd.length >= 4) matchDigits.push(idd);
        }
    });

    matchIds = [...new Set(matchIds.filter(k => k && k.length > 1))];
    matchDigits = [...new Set(matchDigits.filter(k => k && k.length >= 4))];

    const isMatchKey = (val) => {
        if (!val) return false;
        let s = String(val).trim().toLowerCase();
        let sBase = s.split(" - ")[0].trim();
        if (matchIds.includes(s) || matchIds.includes(sBase)) return true;
        let sDig = cleanId(sBase);
        if (sDig && sDig.length >= 4 && matchDigits.includes(sDig)) return true;
        return false;
    };

    // 2.3 FETCH ALL INVOICES (DB-Faturacao) FOR THIS JOB-SITE (Prepared for TOConline PDF links)
    let jobSiteInvoices = [];
    let seenInvoiceIds = new Set();
    const collectInvoicesFromSs = (targetSs) => {
        if (!targetSs) return;
        try {
            const fatSheet = targetSs.getSheetByName("DB-Faturacao");
            if (!fatSheet || fatSheet.getLastRow() <= 1) return;
            const fatData = fatSheet.getDataRange().getValues();
            const fHeaders = fatData[0].map(h => String(h || "").trim().toLowerCase());
            const fPdfCol = fHeaders.findIndex(h => h.includes("pdf") || h.includes("link") || h.includes("url") || h.includes("doc") || h.includes("toc"));

            for (let i = 1; i < fatData.length; i++) {
                let fRow = fatData[i];
                let fId = String(fRow[0] || "").trim();
                let fObraRef = String(fRow[1] || "").trim();
                if (!fObraRef) continue;

                if (isMatchKey(fObraRef)) {
                    let dedupKey = (fId || ("row-" + i)) + "__" + fObraRef;
                    if (seenInvoiceIds.has(dedupKey)) continue;
                    seenInvoiceIds.add(dedupKey);

                    let fDesc = String(fRow[2] || "Fatura Emitida").trim();
                    let fValRaw = parseMoney(fRow[3]);
                    let fDataEmi = formatDate(fRow[4]);
                    let fDataVenc = formatDate(fRow[5]);
                    let fEstado = String(fRow[6] || "Emitida").trim();
                    let fPdfUrl = extractPdfFromRow(fRow, [fPdfCol, 7, 8]);

                    jobSiteInvoices.push({
                        idFatura: fId || "FAT-" + i,
                        obraRef: fObraRef,
                        descricao: fDesc,
                        valorRaw: fValRaw,
                        valorFormatted: formatCurrency(fValRaw),
                        rawDataEmissao: fRow[4],
                        dataEmissao: fDataEmi,
                        dataVencimento: fDataVenc,
                        estado: fEstado,
                        pdfUrl: fPdfUrl
                    });
                }
            }
        } catch(eFat) {}
    };
    collectInvoicesFromSs(ss);
    collectInvoicesFromSs(dbSs);

    let rawTerms = foundPropRow ? String(foundPropRow[cCond] || "").trim() : "";
    let termsArray = [];
    if (rawTerms) {
        if (rawTerms.includes('|||')) termsArray = rawTerms.split('|||').map(t => t.trim());
        else if (rawTerms.includes('|')) termsArray = rawTerms.split('|').map(t => t.trim());
        else if (rawTerms.includes(',')) termsArray = rawTerms.split(',').map(t => t.trim());
        else termsArray = [rawTerms];
    }
    termsArray = termsArray.filter(t => t !== "");

    // Calculate total contracted value across adjudicated proposals of the job-site (or primary proposal if not yet adjudicated)
    let adjudicatedProps = jobSiteProposals.filter(p => p.isAdjudicated);
    let pendingProps = jobSiteProposals.filter(p => !p.isAdjudicated);
    let rawValue = foundPropRow ? parseMoney(foundPropRow[cVal]) : 0;
    if (adjudicatedProps.length > 1) {
        let sumAdj = adjudicatedProps.reduce((acc, p) => acc + (p.valorRaw || 0), 0);
        if (sumAdj > 0) rawValue = sumAdj;
    } else if (adjudicatedProps.length === 1 && adjudicatedProps[0].valorRaw > 0) {
        rawValue = adjudicatedProps[0].valorRaw;
    }
    let formattedValue = formatCurrency(rawValue);

    let currentStatus = foundPropRow ? String(foundPropRow[cEst] || "").trim().toLowerCase() : "";
    if (foundObraRow && (!currentStatus || currentStatus === "")) {
        currentStatus = String(foundObraRow[20] || "em execução").trim().toLowerCase();
    }

    let isPrimaryPropAdjudicated = isStatusAdjudicated(currentStatus) || isCacheLocked;
    let isAnyJobSiteAdjudicated = isPrimaryPropAdjudicated || adjudicatedProps.length > 0 || jobSiteObras.length > 0;

    // If the user opened a specific NEW unadjudicated proposal link (?id=PC-NEW), allow them to adjudicate it OR toggle to the job-site timeline
    let specificSearchMatchesUnadjudicatedProp = false;
    if (foundPropRow && !isPrimaryPropAdjudicated) {
        let fIdLower = String(foundPropRow[0] || "").trim().toLowerCase();
        if (fIdLower === searchId || fIdLower.split(" - ")[0].trim() === searchId) {
            specificSearchMatchesUnadjudicatedProp = true;
        }
    }

    let forceTimeline = specificSearchMatchesUnadjudicatedProp ? false : isAnyJobSiteAdjudicated;

    let dataCriacao = foundPropRow ? foundPropRow[cDate] : (foundObraRow ? foundObraRow[8] : new Date());
    let dataAdjudicacao = foundPropRow ? foundPropRow[cMod] : (foundObraRow ? foundObraRow[8] : new Date());
    let primaryPdfUrl = foundPropRow ? extractPdfFromRow(foundPropRow, [cPdf, 13, 12]) : (jobSiteProposals[0] ? jobSiteProposals[0].pdfUrl : "");
    let idReal = foundPropRow ? String(foundPropRow[0] || "").trim() : (jobSiteProposals[0] ? String(jobSiteProposals[0].idProposta || "").trim() : String(pcId || "").trim());
    let orcIdBase = foundPropRow ? String(foundPropRow[1] || "").trim() : (jobSiteProposals[0] ? String(jobSiteProposals[0].orcBase || "").trim() : "N/D");
    let valorAdjudicado = formattedValue || "Sob Consulta";
    let obraNumero = foundObraRow ? String(foundObraRow[5] || "").trim() : (adjudicatedProps[0] && adjudicatedProps[0].obraId ? String(adjudicatedProps[0].obraId).trim() : "");

    let retObj = {
      success: true,
      isAdjudicated: forceTimeline,
      hasActiveJobSite: isAnyJobSiteAdjudicated,
      hasActiveJobSiteTimeline: isAnyJobSiteAdjudicated,
      adjudicatedCount: adjudicatedProps.length,
      pendingCount: pendingProps.length,
      projeto: projNome || "Obra ConcreteCare", 
      cliente: cliNome || "Cliente ConcreteCare", 
      diretor: contNome || "Direção Técnica", 
      valorTotal: formattedValue,
      valorTotalJobSite: formattedValue,
      condicoesPagamento: termsArray,
      estado: forceTimeline ? "Adjudicadas" : (foundPropRow ? String(foundPropRow[cEst]).trim() : "Adjudicadas"), 
      estadoReal: currentStatus,
      dataProposta: formatDate(dataCriacao),
      dataAdjudicacao: (forceTimeline && !dataAdjudicacao) ? formatDate(new Date()) : formatDate(dataAdjudicacao),
      primaryPdfUrl: primaryPdfUrl,
      jobSiteProposals: jobSiteProposals,
      pendingProposals: pendingProps,
      jobSiteInvoices: jobSiteInvoices
    };

    // 3. FETCH PROGRAMMING & GANTT TASKS (DB-ZONAS_OBRA)
    let prog = [];
    try {
        const dbSs = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
        const zSheet = dbSs.getSheetByName("DB-Zonas_Obra");
        if (zSheet) {
            const zData = zSheet.getDataRange().getValues();
            for (let j = 1; j < zData.length; j++) {
                let zOid = String(zData[j][0] || "").trim();
                let zPc = String(zData[j][1] || "").trim();
                if (isMatchKey(zOid) || isMatchKey(zPc)) {
                    prog.push({
                        id: String(zData[j][10] || ("task-" + j)).trim(),
                        obraId: zOid,
                        pcId: zPc,
                        rootDigits: cleanId(zPc || zOid),
                        atividade: String(zData[j][2] || "").trim(),
                        area: String(zData[j][3] || "").trim() || "Geral",
                        qty: parseFloat(zData[j][4]) || 0,
                        un: String(zData[j][5] || "").trim() || "un",
                        oficial: String(zData[j][6] || "").trim(),
                        rawStart: zData[j][7],
                        rawEnd: zData[j][8],
                        start: formatDate(zData[j][7]),
                        end: formatDate(zData[j][8])
                    });
                }
            }
            retObj.programacao = prog;
        }
    } catch(ex) {}

    // 4. FETCH PRODUCTION & PHOTOS (DB-Registo_Obra)
    let latestPercMap = {};
    let photosList = [];
    let fieldLogs = [];
    try {
        const dbSs = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
        const regSheet = dbSs.getSheetByName("DB-Registo_Obra");
        if (regSheet) {
            const rData = regSheet.getDataRange().getValues();
            let producao = [];
            let seenPortalCoordKeys = new Set();
            for (let j = 1; j < rData.length; j++) {
                let rOid = String(rData[j][1]).trim().toLowerCase(); 
                let rObraFull = String(rData[j][2]).trim().toLowerCase();
                
                if (isMatchKey(rOid) || isMatchKey(rObraFull)) {
                    let fotoAntes = String(rData[j][13]).trim();
                    let fotoDepois = String(rData[j][14]).trim();
                    let atividade = String(rData[j][7]).trim();
                    let area = String(rData[j][6]).trim() || "Geral";
                    let dataReg = formatDate(rData[j][3]);
                    let estado = String(rData[j][11]).trim();
                    let percentagem = String(rData[j][12]).trim();
                    let pNum = parseFloat(percentagem) || 0;
                    if (typeof rData[j][12] === 'number' && rData[j][12] > 0 && rData[j][12] <= 1) {
                        pNum = Math.round(rData[j][12] * 100);
                    }
                    let kAct = (atividade + "__" + area).toLowerCase();
                    latestPercMap[kAct] = Math.max(latestPercMap[kAct] || 0, pNum);

                    let qtyOutput = String(rData[j][16]).trim();
                    let notas = String(rData[j][15] || "").trim().replace(/(\[Coordenação\]\s*)+/gi, '[Coordenação] ').trim();
                    let nomeTecnico = String(rData[j][4] || "").trim();
                    let tro = parseFloat(rData[j][10]) || 0;

                    if (nomeTecnico === "Coordenação" && !fotoAntes && !fotoDepois) {
                        let dedupKey = `${atividade.toLowerCase()}__${area.toLowerCase()}__${dataReg}__${pNum}__${notas.toLowerCase()}`;
                        if (seenPortalCoordKeys.has(dedupKey)) continue;
                        seenPortalCoordKeys.add(dedupKey);
                    }

                    let logItem = {
                        obraId: rOid,
                        obraFull: rObraFull,
                        rootDigits: cleanId(rOid || rObraFull),
                        data: dataReg,
                        atividade: atividade,
                        area: area,
                        estado: estado,
                        percentagem: pNum + "%",
                        perc: pNum,
                        qtyOutput: qtyOutput,
                        nome: nomeTecnico,
                        tro: tro,
                        notas: notas,
                        fotoAntes: fotoAntes,
                        fotoDepois: fotoDepois
                    };
                    fieldLogs.push(logItem);

                    if (fotoAntes && fotoAntes.includes("http")) {
                        photosList.push({
                            id: "portal-ph-ant-" + j,
                            obraId: rOid,
                            rootDigits: cleanId(rOid || rObraFull),
                            url: fotoAntes,
                            thumbUrl: fotoAntes,
                            type: "antes",
                            mediaType: "image",
                            source: "terreno",
                            date: dataReg,
                            atividade: atividade,
                            area: area,
                            nome: nomeTecnico,
                            notas: notas
                        });
                    }
                    if (fotoDepois && fotoDepois.includes("http")) {
                        photosList.push({
                            id: "portal-ph-dep-" + j,
                            obraId: rOid,
                            rootDigits: cleanId(rOid || rObraFull),
                            url: fotoDepois,
                            thumbUrl: fotoDepois,
                            type: "depois",
                            mediaType: "image",
                            source: "terreno",
                            date: dataReg,
                            atividade: atividade,
                            area: area,
                            nome: nomeTecnico,
                            notas: notas
                        });
                    }

                    if (fotoAntes || fotoDepois || estado.includes("Conclu")) {
                        producao.push(logItem);
                    }
                }
            }
            retObj.producao = producao.reverse().slice(0, 40);
        }
    } catch (ex) {}

    // 4.1 SCAN GOOGLE DRIVE PROJECT FOLDERS FOR PHOTOS & VIDEOS (CLIENT PORTAL GALLERY)
    try {
        let seenPortalDriveIds = new Set();
        const extractPortalDriveId = (url) => {
            if (!url) return null;
            let s = String(url);
            let m = s.match(/googleusercontent\.com\/d\/([a-zA-Z0-9_-]{15,})/) ||
                    s.match(/\/file\/d\/([a-zA-Z0-9_-]{15,})/) ||
                    s.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
            return m ? m[1] : null;
        };
        photosList.forEach(p => {
            let fid = extractPortalDriveId(p.url);
            if (fid) seenPortalDriveIds.add(fid);
        });

        const rootFolderId = typeof PROCESSOS_ROOT_FOLDER_ID !== 'undefined' ? PROCESSOS_ROOT_FOLDER_ID : "1DXrLQsa3S_HowyIoGZddcjGTMqEDzScU";
        const rootFolder = DriveApp.getFolderById(rootFolderId);
        let matchedFoldersMap = {};
        const addMatchedFolder = (f) => {
            if (f) matchedFoldersMap[f.getId()] = f;
        };

        let exactTitles = [];
        if (projNome) exactTitles.push(String(projNome).trim());
        if (pcId) exactTitles.push(String(pcId).trim());
        if (foundObraRow && foundObraRow[5]) {
            let oIdStr = String(foundObraRow[5]).trim();
            exactTitles.push(oIdStr);
            if (projNome) exactTitles.push(`${oIdStr} - ${String(projNome).trim()}`);
        }
        if (typeof jobSiteProposals !== 'undefined' && Array.isArray(jobSiteProposals)) {
            jobSiteProposals.forEach(p => {
                if (p.idProposta) exactTitles.push(String(p.idProposta).split(" - ")[0].trim());
            });
        }
        exactTitles = [...new Set(exactTitles.filter(Boolean))];

        exactTitles.forEach(title => {
            let safeT = String(title || "").trim().replace(/\\/g, "\\\\").replace(/'/g, "\\'");
            if (!safeT) return;
            try {
                let iter = rootFolder.searchFolders(`title = '${safeT}' and trashed = false`);
                while (iter.hasNext()) addMatchedFolder(iter.next());
            } catch (e) {}
        });

        if (Object.keys(matchedFoldersMap).length === 0) {
            exactTitles.forEach(term => {
                if (!term || term.length < 3) return;
                let safeTerm = String(term).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
                try {
                    let iter = rootFolder.searchFolders(`title contains '${safeTerm}' and trashed = false`);
                    while (iter.hasNext()) addMatchedFolder(iter.next());
                } catch (e) {}
            });
        }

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
        let uncachedShareCalls = 0;
        const ensureFilePublicLink = (file, fileId) => {
            const cacheKey = "drv_pub_" + fileId;
            try {
                if (scriptCache && scriptCache.get(cacheKey)) return;
            } catch (ce) {}

            if (uncachedShareCalls >= 10) return;
            uncachedShareCalls++;

            try {
                if (file.getSharingAccess() !== DriveApp.Access.ANYONE_WITH_LINK) {
                    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
                }
            } catch (shareErr) {
                try {
                    if (typeof Drive !== "undefined" && Drive.Permissions) {
                        Drive.Permissions.insert(
                            { role: "reader", type: "anyone", withLink: true },
                            fileId,
                            { supportsAllDrives: true, supportsTeamDrives: true }
                        );
                    }
                } catch (advErr) {}
            }

            if (scriptCache) {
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
                if (seenPortalDriveIds.has(fileId)) return;
                seenPortalDriveIds.add(fileId);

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
                let areaLabel = "Google Drive";
                if (folderLabel && !/^(1\s*-\s*fotos\s*terreno|03_fotos_terreno|05_vistorias)$/i.test(folderLabel.trim())) {
                    areaLabel = folderLabel.trim();
                }

                photosList.push({
                    id: "portal-drv-" + fileId,
                    fileId: fileId,
                    url: isVideo ? `https://drive.google.com/file/d/${fileId}/preview` : `https://lh3.googleusercontent.com/d/${fileId}`,
                    thumbUrl: isVideo ? `https://drive.google.com/thumbnail?id=${fileId}&sz=w800` : `https://lh3.googleusercontent.com/d/${fileId}`,
                    driveUrl: file.getUrl(),
                    type: pType,
                    mediaType: isVideo ? "video" : "image",
                    source: "drive",
                    date: formatDate(createdDate),
                    atividade: cleanTitle || (isVideo ? "Vídeo de Obra" : "Fotografia de Obra"),
                    area: areaLabel,
                    nome: "Equipa ConcreteCare",
                    notas: rawName
                });
            } catch (fe) {}
        };

        const scanFolderMedia = (folder, label, depth) => {
            if (!folder || depth > 2) return;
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
                        if (subLower.includes("orcamento") || subLower.includes("orçamento") ||
                            subLower.includes("proposta") || subLower.includes("fatura") ||
                            subLower.includes("admin") || subLower.includes("1.1")) {
                            continue;
                        }
                        scanFolderMedia(sub, subName, depth + 1);
                    }
                } catch (e) {}
            }
        };

        Object.values(matchedFoldersMap).forEach(projFolder => {
            try {
                const rootFiles = projFolder.getFiles();
                while (rootFiles.hasNext()) {
                    processDriveMediaFile(rootFiles.next(), "Pasta do Projeto");
                }
            } catch (e) {}

            try {
                const subFolders = projFolder.getFolders();
                while (subFolders.hasNext()) {
                    let sf = subFolders.next();
                    let sfName = String(sf.getName() || "").trim();
                    let sfLower = sfName.toLowerCase();
                    if (sfLower.includes("foto") || sfLower.includes("terreno") ||
                        sfLower.includes("vistoria") || sfLower.includes("galeria") ||
                        sfLower.includes("video") || sfLower.includes("vídeo") ||
                        sfLower.includes("media") || sfLower.includes("imagem") ||
                        sfLower.includes("imagens") || sfLower.includes("antes") ||
                        sfLower.includes("depois") || sfLower.startsWith("03") ||
                        sfLower.startsWith("05")) {
                        scanFolderMedia(sf, sfName, 1);
                    }
                }
            } catch (e) {}
        });
    } catch (drivePortalErr) {
        Logger.log("Aviso ao ler galeria Drive para Portal do Cliente: " + drivePortalErr.message);
    }

    retObj.photos = photosList;

    // 5. FETCH DB-OBRAS & CALCULATE DYNAMIC TIMELINE PROJECTION
    try {
        const parseDateObj = (val) => {
            if (!val || val === "-" || val === "N/D" || val === "") return null;
            if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
            let str = String(val).trim();
            if (str.includes('/')) {
                let parts = str.split('/');
                if (parts.length === 3) {
                    let day = parseInt(parts[0], 10);
                    let month = parseInt(parts[1], 10) - 1;
                    let yr = parseInt(parts[2].split(' ')[0], 10);
                    if (yr < 100) yr += 2000;
                    let d = new Date(yr, month, day);
                    if (!isNaN(d.getTime())) return d;
                }
            }
            let parsed = new Date(str);
            return isNaN(parsed.getTime()) ? null : parsed;
        };

        let dIniVal = null, dBaselineVal = null, dFimRealVal = null, progVal = 0, obraEstado = "", prevIniObra = null;

        let obrasToScan = (typeof jobSiteObras !== 'undefined' && jobSiteObras.length > 0) ? jobSiteObras : (foundObraRow ? [foundObraRow] : []);
        let sumProg = 0, countProg = 0;
        obrasToScan.forEach(oRow => {
            // Col O (idx 14) = Previsão Início saved by Coordination, Col P (idx 15) = Data Início Real
            // Col Q (idx 16) = Previsão Fim saved by Coordination, Col R (idx 17) = Baseline Fim, Col S (idx 18) = Data Fim Real
            let pIni = parseDateObj(oRow[14]);
            let rIni = pIni || parseDateObj(oRow[15]);
            let rBase = parseDateObj(oRow[16]) || parseDateObj(oRow[17]);
            let rFim = parseDateObj(oRow[18]);
            if (pIni && (!prevIniObra || pIni.getTime() < prevIniObra.getTime())) prevIniObra = pIni;
            if (rIni && (!dIniVal || rIni.getTime() < dIniVal.getTime())) dIniVal = rIni;
            if (rBase && (!dBaselineVal || rBase.getTime() > dBaselineVal.getTime())) dBaselineVal = rBase;
            if (rFim && (!dFimRealVal || rFim.getTime() > dFimRealVal.getTime())) dFimRealVal = rFim;
            let rawP = oRow[19];
            let pNum = typeof rawP === 'number' ? (rawP > 1 ? rawP : rawP * 100) : parseFloat(String(rawP || '').replace('%', '').replace(',', '.'));
            if (!isNaN(pNum)) {
                sumProg += (pNum > 1 ? pNum : pNum * 100);
                countProg++;
            }
            if (!obraEstado && oRow[20]) obraEstado = String(oRow[20] || "").trim();
        });
        if (countProg > 0) {
            progVal = sumProg / countProg;
        } else if (foundObraRow) {
            progVal = foundObraRow[19];
        }

        // Pre-fetch DB-Alocacoes so team allocations and planned dates are available for both projection and milestones
        let alocStart = null;
        let alocEnd = null;
        let groupedAloc = {};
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
                for (let a = 1; a < aData.length; a++) {
                    if (isMatchKey(aData[a][0]) || isMatchKey(aData[a][1])) {
                        let rDate = aData[a][6] || aData[a][4];
                        let dStr = formatDate(rDate);
                        let rawW = String(aData[a][2]).trim();
                        let wName = colabMap[rawW] ? `${colabMap[rawW]} (${rawW})` : rawW;
                        let role = String(aData[a][3]).trim();
                        let pS = parseDateObj(aData[a][4]);
                        let pE = parseDateObj(aData[a][5]);
                        if (pS && (!alocStart || pS.getTime() < alocStart.getTime())) alocStart = pS;
                        if (pE && (!alocEnd || pE.getTime() > alocEnd.getTime())) alocEnd = pE;
                        let dIni = formatDate(aData[a][4]);
                        let dFim = formatDate(aData[a][5]);
                        let gk = `${dStr}__${dIni}__${dFim}`;
                        if (!groupedAloc[gk]) {
                            groupedAloc[gk] = { dStr: dStr, workers: [], desc: `Período: ${dIni} a ${dFim}` };
                        }
                        let wLabel = role ? `${wName} (${role})` : wName;
                        if (!groupedAloc[gk].workers.includes(wLabel)) {
                            groupedAloc[gk].workers.push(wLabel);
                        }
                    }
                }
            }
        } catch(eAloc) {}

        let today = new Date();
        today.setHours(0, 0, 0, 0);

        let P = 0;
        if (typeof progVal === 'number') {
            P = progVal > 1 ? progVal : progVal * 100;
        } else if (progVal) {
            let pNum = parseFloat(String(progVal).replace('%', '').replace(',', '.'));
            if (!isNaN(pNum)) P = pNum > 1 ? pNum : pNum * 100;
        }
        if (P === 0 && retObj.producao && retObj.producao.length > 0) {
            let maxP = 0;
            retObj.producao.forEach(pr => {
                let pN = parseFloat(String(pr.percentagem || '').replace('%',''));
                if (!isNaN(pN) && pN > maxP) maxP = pN;
            });
            if (maxP > 0) P = maxP;
        }
        P = Math.max(0, Math.min(100, Math.round(P)));

        let minZoneStart = null;
        let maxZoneEnd = null;
        if (retObj.programacao && retObj.programacao.length > 0) {
            retObj.programacao.forEach(z => {
                let s = parseDateObj(z.rawStart || z.start);
                let e = parseDateObj(z.rawEnd || z.end);
                if (s && (!minZoneStart || s.getTime() < minZoneStart.getTime())) minZoneStart = s;
                if (e && (!maxZoneEnd || e.getTime() > maxZoneEnd.getTime())) maxZoneEnd = e;
            });
        }

        let earliestLogDate = null;
        if (fieldLogs && fieldLogs.length > 0) {
            fieldLogs.forEach(fl => {
                let ld = parseDateObj(fl.data);
                if (ld && (!earliestLogDate || ld.getTime() < earliestLogDate.getTime())) earliestLogDate = ld;
            });
        }

        let dStart = dIniVal || alocStart || minZoneStart || earliestLogDate || parseDateObj(dataAdjudicacao) || parseDateObj(dataCriacao) || today;
        dStart.setHours(0, 0, 0, 0);

        let dBaseline = dBaselineVal || alocEnd || maxZoneEnd;
        if (!dBaseline && retObj.programacao && retObj.programacao.length > 0) {
            let lastProgEnd = retObj.programacao[retObj.programacao.length - 1].end;
            dBaseline = parseDateObj(lastProgEnd);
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
            let pPrev = prevIniObra || alocStart;
            if (pPrev && pPrev.getTime() <= today.getTime()) {
                dStart = new Date(pPrev.getTime());
            } else if (minZoneStart && minZoneStart.getTime() <= today.getTime()) {
                dStart = new Date(minZoneStart.getTime());
            } else if (earliestLogDate && earliestLogDate.getTime() <= today.getTime()) {
                dStart = new Date(earliestLogDate.getTime());
            } else if (dataAdjudicacao && parseDateObj(dataAdjudicacao) && parseDateObj(dataAdjudicacao).getTime() <= today.getTime()) {
                dStart = new Date(parseDateObj(dataAdjudicacao).getTime());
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

        if (P >= 100 || obraEstado.toLowerCase().includes("conclu") || obraEstado.toLowerCase().includes("termin")) {
            dProjected = dFimRealVal || today;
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

        retObj.obraInfo = {
            dataInicio: formatDate(dStart),
            dataInicioIso: dStart.toISOString(),
            dataBaselineFim: formatDate(dBaseline),
            dataBaselineFimIso: dBaseline.toISOString(),
            dataProjectedFim: formatDate(dProjected),
            dataProjectedFimIso: dProjected.toISOString(),
            progresso: P,
            progress: P,
            deltaDays: deltaDays,
            forecastStatus: forecastStatus,
            elapsedDays: elapsedDays,
            remainingDays: remainingDays,
            dailyRate: dailyRate
        };

        // 6. BUILD LIFECYCLE MILESTONES (Pre-award & Operations Setup across Entire Job-Site)
        let milestonesList = [];
        let propsForMilestones = (typeof jobSiteProposals !== 'undefined' && jobSiteProposals.length > 0) ? jobSiteProposals : [{
            idProp: idReal,
            orcBase: orcIdBase || "N/D",
            valorFormatted: valorAdjudicado,
            status: forceTimeline ? "Adjudicada" : "Enviada",
            isAdjudicated: forceTimeline,
            dataCriacao: dataCriacao,
            dataAdjudicacao: dataAdjudicacao,
            pdfUrl: primaryPdfUrl || ""
        }];
        let isMultiProp = propsForMilestones.length > 1;
        let firstPropCria = parseDateObj(propsForMilestones[0].dataCriacao || dataCriacao) || new Date();
        let dProcDate = new Date(firstPropCria.getTime() - 2 * 60 * 60 * 1000);

        milestonesList.push({
            atividade: "Processo Criado",
            data: formatDate(dProcDate),
            nome: "Sistema",
            cargo: "Office",
            area: "Global",
            notas: "O processo comercial da obra foi iniciado no sistema.",
            estado: "Milestone"
        });

        let latestAdjDate = null;
        propsForMilestones.forEach((propItem, pIdx) => {
            let pCria = parseDateObj(propItem.dataCriacao) || new Date(firstPropCria.getTime() + pIdx * 3600000);
            let pTitleTag = propItem.nomeProposta ? `${propItem.nomeProposta} (${propItem.idProp})` : propItem.idProp;
            let suffix = isMultiProp ? ` (${pTitleTag})` : (propItem.nomeProposta ? ` (${propItem.nomeProposta})` : "");
            let orcRefNote = propItem.orcBase && propItem.orcBase !== "N/D" ? ` [Ref: ${propItem.orcBase}]` : "";
            milestonesList.push({
                propId: propItem.idProp,
                rootDigits: propItem.rootDigits || cleanId(propItem.idProp),
                atividade: "Orçamento Técnico" + suffix,
                data: formatDate(pCria),
                nome: "Técnico",
                cargo: "Office",
                area: "Global",
                notas: `O orçamento técnico e mapa de medições foram concluídos${orcRefNote}.`,
                estado: "Milestone"
            });

            let pEnvDate = new Date(pCria.getTime() + 60 * 60 * 1000);
            let propDocLabel = isMultiProp ? `Proposta ${pTitleTag}` : "Proposta Comercial";
            let propNote = isMultiProp
                ? `Proposta comercial <b>${pTitleTag}</b> (${propItem.valorFormatted} + IVA) submetida ao cliente.`
                : `A proposta comercial (${pTitleTag}) foi submetida ao cliente.`;

            milestonesList.push({
                propId: propItem.idProp,
                rootDigits: propItem.rootDigits || cleanId(propItem.idProp),
                atividade: "Proposta Enviada" + suffix,
                data: formatDate(pEnvDate),
                nome: "Comercial",
                cargo: "Office",
                area: "Global",
                notas: propNote,
                estado: "Milestone",
                documents: [{
                    type: "proposta",
                    label: propDocLabel,
                    ref: propItem.idProp,
                    nomeProposta: propItem.nomeProposta || "",
                    orcBase: propItem.orcBase || "N/D",
                    valor: propItem.valorFormatted ? `${propItem.valorFormatted} + IVA` : "Sob Consulta",
                    dataEmissao: formatDate(pEnvDate),
                    status: propItem.isAdjudicated ? "Adjudicada" : (propItem.status || "Enviada"),
                    url: propItem.pdfUrl || "",
                    canAdjudicate: !propItem.isAdjudicated
                }]
            });

            if (propItem.isAdjudicated || (!isMultiProp && forceTimeline)) {
                let pAdjDate = parseDateObj(propItem.dataAdjudicacao || dataAdjudicacao) || new Date(pEnvDate.getTime() + 24 * 60 * 60 * 1000);
                if (!latestAdjDate || pAdjDate.getTime() > latestAdjDate.getTime()) latestAdjDate = pAdjDate;
                milestonesList.push({
                    propId: propItem.idProp,
                    rootDigits: propItem.rootDigits || cleanId(propItem.idProp),
                    atividade: (isMultiProp && pIdx > 0) ? `Proposta Adjudicada (${pTitleTag})` : ("Obra Adjudicada" + suffix),
                    data: formatDate(pAdjDate),
                    nome: "Comercial",
                    cargo: "Office",
                    area: "Global",
                    notas: isMultiProp
                        ? `A proposta <b>${pTitleTag}</b> (${propItem.valorFormatted} + IVA) foi aceite e adjudicada pelo cliente.`
                        : "A proposta foi aceite e adjudicada pelo cliente.",
                    estado: "Milestone"
                });
            }
        });

        if (forceTimeline) {
            let baseAdjDate = latestAdjDate || parseDateObj(dataAdjudicacao) || new Date(firstPropCria.getTime() + 25 * 60 * 60 * 1000);
            let dFatDate = new Date(baseAdjDate.getTime() + 60 * 60 * 1000);

            if (typeof jobSiteInvoices !== 'undefined' && jobSiteInvoices.length > 0) {
                jobSiteInvoices.forEach((fat, fIdx) => {
                    let fatSuffix = jobSiteInvoices.length > 1 ? ` (${fat.idFatura})` : "";
                    milestonesList.push({
                        atividade: "Fatura Emitida" + fatSuffix,
                        data: fat.dataEmissao && fat.dataEmissao !== "-" ? fat.dataEmissao : formatDate(dFatDate),
                        nome: "Financeiro",
                        cargo: "Office",
                        area: "Global",
                        notas: `${fat.descricao || "Faturação do projeto emitida."} • Valor: <b>${fat.valorFormatted}</b>`,
                        estado: "Milestone",
                        documents: [{
                            type: "fatura",
                            label: jobSiteInvoices.length > 1 ? `Fatura ${fat.idFatura}` : "Fatura",
                            ref: fat.idFatura,
                            obraNo: fat.obraNo,
                            desc: fat.descricao,
                            valor: fat.valorFormatted,
                            dataEmissao: fat.dataEmissao || formatDate(dFatDate),
                            dataVencimento: fat.dataVencimento || "-",
                            status: fat.estado || "Pendente no TOConline",
                            url: fat.pdfUrl || ""
                        }]
                    });
                });
            } else {
                let fallbackFatRef = (obraNumero && obraNumero !== "N/D") ? `FAT-${obraNumero}` : `FAT-${idReal}`;
                milestonesList.push({
                    atividade: "Fatura Emitida",
                    data: formatDate(dFatDate),
                    nome: "Financeiro",
                    cargo: "Office",
                    area: "Global",
                    notas: "A faturação inicial do projeto foi registada (integração TOConline).",
                    estado: "Milestone",
                    documents: [{
                        type: "fatura",
                        label: "Fatura",
                        ref: fallbackFatRef,
                        obraNo: obraNumero || idReal,
                        desc: `Faturação de Adjudicação (${idReal})`,
                        valor: valorAdjudicado !== "Sob Consulta" ? `${valorAdjudicado} + IVA` : "Sob Consulta",
                        dataEmissao: formatDate(dFatDate),
                        dataVencimento: formatDate(dFatDate),
                        status: "Pendente no TOConline",
                        url: ""
                    }]
                });
            }

            let dProdDate = new Date(dFatDate.getTime() + 60 * 60 * 1000);
            milestonesList.push({
                atividade: "Enviado para Produção",
                data: formatDate(dProdDate),
                nome: "Operações",
                cargo: "Office",
                area: "Global",
                notas: "Processo validado financeiramente e mobilizado para as equipas técnicas.",
                estado: "Milestone"
            });
        }

        let plannedIniDate = prevIniObra || alocStart;
        if (plannedIniDate) {
            milestonesList.push({
                atividade: "Início Planeado",
                data: formatDate(plannedIniDate),
                nome: "Sistema",
                cargo: "Office",
                area: "Global",
                notas: "A obra foi agendada no painel de Coordenação.",
                estado: "Milestone"
            });
        }

        for (let gk in groupedAloc) {
            milestonesList.push({
                atividade: "Equipa Destacada",
                data: groupedAloc[gk].dStr,
                nome: "Coordenação",
                cargo: "Operações",
                area: "Operações",
                notas: `<b>Equipa:</b> ${groupedAloc[gk].workers.join(' • ')}<br>${groupedAloc[gk].desc}`,
                estado: "Alocação"
            });
        }

        retObj.milestones = milestonesList.reverse();

        // 7. BUILD GANTT TASKS WITH ATTACHED LOGS & PHOTOS
        let ganttTasks = [];
        let minTaskTime = Infinity;
        let maxTaskTime = -Infinity;

        if (prog && prog.length > 0) {
            prog.forEach((p, idx) => {
                let tStart = parseDateObj(p.start);
                if (!tStart) {
                    let offsetDays = Math.min(idx * 2, 20);
                    tStart = new Date(dStart.getTime() + offsetDays * 24 * 60 * 60 * 1000);
                }
                tStart.setHours(0, 0, 0, 0);

                let tEnd = parseDateObj(p.end);
                if (!tEnd) {
                    tEnd = new Date(tStart.getTime() + 7 * 24 * 60 * 60 * 1000);
                }
                tEnd.setHours(0, 0, 0, 0);
                if (tEnd.getTime() < tStart.getTime()) {
                    tEnd = new Date(tStart.getTime() + 24 * 60 * 60 * 1000);
                }

                let kAct = ((p.atividade || '') + '__' + (p.area || '')).toLowerCase();
                let perc = latestPercMap[kAct] || 0;
                let status = "pending";
                if (perc >= 100) status = "completed";
                else if (perc > 0) status = "in_progress";
                else if (today.getTime() > tEnd.getTime()) status = "delayed";
                else status = "pending";

                let durDays = Math.max(1, Math.round((tEnd.getTime() - tStart.getTime()) / (1000 * 60 * 60 * 24)));
                if (tStart.getTime() < minTaskTime) minTaskTime = tStart.getTime();
                if (tEnd.getTime() > maxTaskTime) maxTaskTime = tEnd.getTime();

                // Attach task logs and photos for the Activity modal (matched by BOTH activity and zone)
                let taskLogs = [];
                let taskPhotos = [];
                let pAtivNorm = String(p.atividade || "").trim().toLowerCase();
                let pAreaNorm = String(p.area || "").trim().toLowerCase();
                fieldLogs.forEach(fl => {
                    let flAtivNorm = String(fl.atividade || "").trim().toLowerCase();
                    let flAreaNorm = String(fl.area || "").trim().toLowerCase();
                    let matchAtiv = flAtivNorm && (flAtivNorm === pAtivNorm || flAtivNorm.includes(pAtivNorm));
                    let matchArea = !pAreaNorm || pAreaNorm === "geral" || pAreaNorm === "zona única" || flAreaNorm === pAreaNorm;
                    if (matchAtiv && matchArea) {
                        taskLogs.push(fl);
                        if (fl.fotoAntes && fl.fotoAntes.includes("http")) {
                            taskPhotos.push({ url: fl.fotoAntes, type: "antes", date: fl.data, nome: fl.nome, notas: fl.notas });
                        }
                        if (fl.fotoDepois && fl.fotoDepois.includes("http")) {
                            taskPhotos.push({ url: fl.fotoDepois, type: "depois", date: fl.data, nome: fl.nome, notas: fl.notas });
                        }
                    }
                });

                ganttTasks.push({
                    id: p.id || ("task-" + idx),
                    obraId: p.obraId || "",
                    pcId: p.pcId || "",
                    rootDigits: p.rootDigits || "",
                    name: p.atividade,
                    atividade: p.atividade,
                    zone: p.area,
                    area: p.area,
                    qty: p.qty,
                    un: p.un,
                    oficial: p.oficial || "",
                    startDate: Utilities.formatDate(tStart, "Europe/Lisbon", "yyyy-MM-dd"),
                    endDate: Utilities.formatDate(tEnd, "Europe/Lisbon", "yyyy-MM-dd"),
                    startDisplay: formatDate(tStart),
                    endDisplay: formatDate(tEnd),
                    durationDays: durDays,
                    progressPerc: perc,
                    status: status,
                    logs: taskLogs,
                    photos: taskPhotos
                });
            });
        }

        retObj.ganttTasks = ganttTasks;
        retObj.ganttMinDate = minTaskTime !== Infinity ? formatDate(new Date(minTaskTime)) : formatDate(dStart);
        retObj.ganttMaxDate = maxTaskTime !== -Infinity ? formatDate(new Date(maxTaskTime)) : formatDate(dBaseline);
    } catch(errObraInfo) {
        console.warn("Aviso ao calcular obraInfo para portal: " + errObraInfo.message);
    }

    // 8. ENFORCE ENTITY ACCESS & FINANCIAL VISIBILITY RULES
    try {
        let hideFinancials = (opts && String(opts.viewMode || "").toLowerCase() === "tech");
        let viewerEntity = opts && opts.entityName ? String(opts.entityName).trim() : "";
        let viewerRole = "";

        if (typeof getSavedPortalAccessRulesForProcess === "function") {
            let aclRules = getSavedPortalAccessRulesForProcess(procIdTarget, projNome, searchDigits);
            if (viewerEntity && aclRules) {
                let normEnt = viewerEntity.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
                let matchedRule = aclRules[normEnt] || null;
                if (!matchedRule) {
                    for (let rKey in aclRules) {
                        if (rKey.length >= 4 && normEnt.length >= 4 && (rKey.includes(normEnt) || normEnt.includes(rKey))) {
                            matchedRule = aclRules[rKey];
                            break;
                        }
                    }
                }
                if (matchedRule) {
                    if (matchedRule.authorized === false) {
                        return {
                            success: false,
                            restricted: true,
                            message: "O acesso ao Portal para este processo encontra-se reservado ou restrito para a sua entidade."
                        };
                    }
                    if (matchedRule.showFinancials === false) {
                        hideFinancials = true;
                    }
                    if (matchedRule.papel) viewerRole = matchedRule.papel;
                }
            }
        }

        if (viewerEntity) retObj.viewerEntity = viewerEntity;
        if (viewerRole) retObj.viewerRole = viewerRole;
        retObj.hideFinancials = Boolean(hideFinancials);

        if (hideFinancials) {
            retObj.isAdjudicated = true; // Force timeline view (never show commercial adjudication billing form)
            retObj.valorTotal = "Acesso Técnico";
            retObj.valorTotalJobSite = "Acesso Técnico";
            retObj.jobSiteProposals = [];
            if (Array.isArray(retObj.milestones)) {
                retObj.milestones = retObj.milestones.filter(m => {
                    let act = String(m.atividade || m.title || "").toLowerCase();
                    return !act.includes("fatura") && !act.includes("proposta comercial enviada") && !act.includes("proposta inicial enviada");
                }).map(m => {
                    let copy = Object.assign({}, m);
                    copy.documents = [];
                    if (copy.notas) {
                        copy.notas = String(copy.notas)
                            .replace(/Valor[^<.]*(\+ IVA|€)[^<.]*/gi, "")
                            .replace(/\b\d{1,3}(\.\d{3})*(,\d{2})?\s*€/g, "")
                            .trim();
                    }
                    return copy;
                });
            }
        }
    } catch (aclErr) {
        Logger.log("Aviso ao verificar regras de acesso ao portal: " + aclErr.message);
    }

    return JSON.parse(JSON.stringify(retObj));
  } catch (e) {
    return { success: false, message: "Erro ao ligar ao servidor: " + e.message };
  }
}

function processClientAdjudication(pcId, pTerms, bFlow, dStart, dEnd) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const searchId = String(pcId).trim().toLowerCase();
    
    const props = PropertiesService.getScriptProperties();
    const cacheKey = "ADJ_LOCK_" + searchId;
    if (props.getProperty(cacheKey) === "TRUE") {
        return { success: false, message: "ALREADY_ADJUDICATED" };
    }
    props.setProperty(cacheKey, "TRUE"); // 🚀 LOCKS THE CACHE IMMEDIATELY

    // Always enter "Adjudicadas" so Comercial Pipeline and Financial Pipeline "1. Adjudicadas" stay 1-to-1 matched
    // (Financial "1. Adjudicadas" reads Procedimento Faturação from DB-Propostas_Valores to display the Portal Flow badge)
    let targetStatus = "Adjudicadas";

    const ssProp = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
    const sheetVal = ssProp.getSheetByName("DB-Propostas_Valores");
    const dataVal = sheetVal.getDataRange().getValues();
    
    const headers = dataVal[0].map(h => String(h).trim().toLowerCase());
    const cEst = headers.findIndex(h => h.includes('estado')) > -1 ? headers.findIndex(h => h.includes('estado')) : 4;
    const cMod = headers.findIndex(h => h.includes('modifica')) > -1 ? headers.findIndex(h => h.includes('modifica')) : 15;
    const cCond = headers.findIndex(h => h.includes('condi')) > -1 ? headers.findIndex(h => h.includes('condi')) : 16;
    const cFat = headers.findIndex(h => h.includes('procedimento')) > -1 ? headers.findIndex(h => h.includes('procedimento')) : 19;

    for (let i = dataVal.length - 1; i > 0; i--) {
        let rowId = String(dataVal[i][0]).trim().toLowerCase();
        if (rowId.includes(' - ')) rowId = rowId.split(' - ')[0].trim();
        if (rowId === searchId) {
            sheetVal.getRange(i + 1, cEst + 1).setValue(targetStatus); 
            sheetVal.getRange(i + 1, cMod + 1).setValue(new Date());   
            sheetVal.getRange(i + 1, cCond + 1).setValue(pTerms);       
            sheetVal.getRange(i + 1, cFat + 1).setValue(bFlow === "fatura_direta" ? "Fatura Direta" : "Auto de Medição (Cliente)"); 
            break; 
        }
    }

    SpreadsheetApp.flush(); 

    const pipeSs = SpreadsheetApp.openById("1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
    const pipeSheet = pipeSs.getSheetByName("Pipeline");
    const pipeData = pipeSheet.getDataRange().getValues();
    let targetRow = -1;
    
    for (let i = 1; i < pipeData.length; i++) {
        let rowPcBase = String(pipeData[i][4]).split(" - ")[0].split(".")[0].trim().toLowerCase();
        if (rowPcBase === searchId) {
            targetRow = i + 1;
            break;
        }
    }

    if (targetRow > -1) {
        pipeSheet.getRange(targetRow, 9).setValue(targetStatus); 
        pipeSheet.getRange(targetRow, 17).setValue(new Date());
        SpreadsheetApp.flush(); 
        
        if (typeof processAdjudicationFromApp === 'function') {
            processAdjudicationFromApp(pipeSheet, targetRow, searchId, dStart, dEnd);
        }
    }

    try {
        const ssObras = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
        const sheetObras = ssObras.getSheetByName("DB-Obras");
        if (sheetObras) {
            const obrasData = sheetObras.getDataRange().getValues();
            for(let i = 1; i < obrasData.length; i++) {
                let rowPc = String(obrasData[i][4]).trim().toLowerCase();
                let rowObraId = String(obrasData[i][5]).trim().toLowerCase();
                if(rowPc.includes(searchId) || rowObraId.includes(searchId)) {
                    sheetObras.getRange(i+1, 21).setValue(targetStatus); 
                    break; 
                }
            }
        }
    } catch(e) {}

    try {
        MailApp.sendEmail({
            to: "rafael@concretecare.pt", 
            subject: `🎉 PROPOSTA ADJUDICADA (PORTAL): ${pcId}`,
            body: `O cliente acabou de adjudicar a proposta ${pcId} através do Portal!\n\nCondições: ${pTerms}\nFaturação: ${bFlow === 'fatura_direta' ? 'Fatura Direta' : 'Auto Cliente'}`
        });
    } catch(e) {}

    return { success: true };
    
  } catch (e) {
    return { success: false, message: e.message };
  } finally {
    lock.releaseLock();
  }
}



function processProgrammingFeedback(pcId, feedback) {
    try {
        const searchId = String(pcId).trim().toLowerCase();
        
        let clienteName = "";
        let contatoName = "";
        let projectName = "";
        
        const ssProp = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
        const sheetVal = ssProp.getSheetByName("DB-Propostas_Valores");
        const dataVal = sheetVal.getDataRange().getValues();
        const headers = dataVal[0].map(h => String(h).trim().toLowerCase());
        const cliCol = headers.findIndex(h => h === 'cliente') > -1 ? headers.findIndex(h => h === 'cliente') : 5;
        const contCol = headers.findIndex(h => h === 'contacto') > -1 ? headers.findIndex(h => h === 'contacto') : 6;
        
        for (let i = 1; i < dataVal.length; i++) {
            let rowId = String(dataVal[i][0]).trim().toLowerCase();
            if (rowId.includes(' - ')) rowId = rowId.split(' - ')[0].trim();
            if (rowId === searchId) {
                clienteName = dataVal[i][cliCol];
                contatoName = dataVal[i][contCol];
                projectName = dataVal[i][7];
                break;
            }
        }
        
        // Find client email in DB-Contactos
        let clientEmail = "";
        if (contatoName) {
            const ssErp = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
            const sheetCont = ssErp.getSheetByName("DB-Contactos");
            if (sheetCont) {
                const cData = sheetCont.getDataRange().getValues();
                const cHeaders = cData[0].map(h => String(h).trim().toLowerCase());
                const nameCol = cHeaders.findIndex(h => h.includes('nome')) > -1 ? cHeaders.findIndex(h => h.includes('nome')) : 2;
                const emailCol = cHeaders.findIndex(h => h === 'email') > -1 ? cHeaders.findIndex(h => h === 'email') : 5;
                
                let normName = String(contatoName).toLowerCase().replace(/[^a-z0-9]/g, '');
                for (let i = 1; i < cData.length; i++) {
                    if (String(cData[i][nameCol]).toLowerCase().replace(/[^a-z0-9]/g, '') === normName) {
                        clientEmail = String(cData[i][emailCol]).trim();
                        break;
                    }
                }
            }
        }

        // Fetch preparator email
        let prepEmail = PropertiesService.getScriptProperties().getProperty("PREP_EMAIL_" + searchId);
        if (!prepEmail) prepEmail = PropertiesService.getScriptProperties().getProperty("PREP_EMAIL_" + String(projectName).trim());
        if (!prepEmail) prepEmail = "geral@concretecare.pt"; 
        
        // Fetch areas
        let areasHtml = "<table border='1' cellpadding='5' cellspacing='0' style='border-collapse:collapse; width:100%;'><tr><th>Atividade</th><th>Zona</th><th>Medida</th></tr>";
        try {
            const dbSs = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
            const zSheet = dbSs.getSheetByName("DB-Zonas_Obra");
            if (zSheet) {
                const zData = zSheet.getDataRange().getValues();
                for (let j = 1; j < zData.length; j++) {
                    if (String(zData[j][0]).trim().toLowerCase() === searchId || String(zData[j][1]).trim().toLowerCase() === String(projectName).trim().toLowerCase()) {
                        areasHtml += `<tr><td>${zData[j][2]}</td><td>${zData[j][3]}</td><td>${zData[j][4]} ${zData[j][5]}</td></tr>`;
                    }
                }
            }
        } catch(ex) {}
        areasHtml += "</table>";
        
        let finalRecipients = prepEmail;
        if (clientEmail) finalRecipients += "," + clientEmail;

        if (feedback === 'accept') {
            let body = `
            <p>Caro(a) <strong>${contatoName || clienteName}</strong>,</p>
            <p>Confirmamos a sua aceitação das medições e zonas planeadas para o projeto <strong>${projectName} (${pcId})</strong>.</p>
            <p>As seguintes medidas ficam formalmente aceites e vinculadas ao processo da obra:</p>
            ${areasHtml}
            <br>
            <p>Com os melhores cumprimentos,</p>
            <p><strong>Equipa CONCRETEcare</strong></p>`;
            
            MailApp.sendEmail({
                to: finalRecipients,
                subject: "✅ Medições Confirmadas: " + pcId,
                htmlBody: body
            });
        } else {
            let body = `
            <p>Atenção Coordenação,</p>
            <p>O cliente <strong>${clienteName}</strong> solicitou uma <strong>re-medição</strong> para as áreas submetidas na obra <strong>${projectName} (${pcId})</strong>.</p>
            <p>Por favor, agende uma nova visita de medição com o cliente. As medidas atuais eram:</p>
            ${areasHtml}
            <br>
            <p>Após re-medição, pode voltar a editar e submeter as áreas no sistema para nova validação pelo portal.</p>`;
            
            MailApp.sendEmail({
                to: prepEmail,
                subject: "⚠️ Pedido de Re-Medição: " + pcId,
                htmlBody: body
            });
        }
        return { success: true };
    } catch(e) {
        return { success: false, message: e.message };
    }
}

// ==========================================
// 📋 MAPA DE QUANTIDADES (BILL OF QUANTITIES)
// ==========================================

function saveMapaQuantidades(payload) {
  try {
    const projectName = String(payload.projeto || "").trim();
    if (!projectName) throw new Error("Nome do projeto é obrigatório.");
    const artigos = payload.artigos || [];
    
    const dbId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
    const crmSs = SpreadsheetApp.openById(dbId);
    let mapaSheet = crmSs.getSheetByName("DB-Mapa_Quantidades");
    if (!mapaSheet) {
      mapaSheet = crmSs.insertSheet("DB-Mapa_Quantidades");
      mapaSheet.appendRow(["Data", "Projeto", "Artigo", "Descrição", "Unidade", "Quantidade", "Preço Unitário", "Total", "User"]);
      mapaSheet.getRange("A1:I1").setFontWeight("bold").setBackground("#d9edf7");
      mapaSheet.setFrozenRows(1);
    }
    
    const timestamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd/MM/yyyy HH:mm:ss");
    const userEmail = payload.userEmail || (Session.getActiveUser() ? Session.getActiveUser().getEmail() : "");

    const data = mapaSheet.getDataRange().getValues();
    for (let i = data.length - 1; i >= 1; i--) {
      if (String(data[i][1]).trim().toLowerCase() === projectName.toLowerCase()) {
        mapaSheet.deleteRow(i + 1);
      }
    }

    if (artigos.length > 0) {
      const rowsToAdd = artigos.map(item => [
        timestamp,
        projectName,
        String(item.artigo || "").trim(),
        String(item.descricao || "").trim(),
        String(item.unidade || "").trim(),
        Number(item.quantidade) || 0,
        Number(item.precoUnitario) || 0,
        Number(item.total) || 0,
        userEmail
      ]);
      mapaSheet.getRange(mapaSheet.getLastRow() + 1, 1, rowsToAdd.length, rowsToAdd[0].length).setValues(rowsToAdd);
    }

    return { success: true, count: artigos.length };
  } catch (err) {
    Logger.log("Erro ao guardar mapa de quantidades: " + err.message);
    return { success: false, error: err.message };
  }
}

function getMapaQuantidades(projectName) {
  try {
    const proj = String(projectName || "").trim().toLowerCase();
    if (!proj) return { success: true, data: [] };
    
    const dbId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
    const crmSs = SpreadsheetApp.openById(dbId);
    const mapaSheet = crmSs.getSheetByName("DB-Mapa_Quantidades");
    if (!mapaSheet) return { success: true, data: [] };
    
    const data = mapaSheet.getDataRange().getValues();
    const result = [];
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][1]).trim().toLowerCase() === proj) {
        result.push({
          artigo: String(data[i][2]).trim(),
          descricao: String(data[i][3]).trim(),
          unidade: String(data[i][4]).trim(),
          quantidade: parseFloat(data[i][5]) || 0,
          precoUnitario: parseFloat(data[i][6]) || 0,
          total: parseFloat(data[i][7]) || 0
        });
      }
    }
    return { success: true, data: result };
  } catch (err) {
    Logger.log("Erro ao obter mapa de quantidades: " + err.message);
    return { success: false, error: err.message, data: [] };
  }
}

// ==========================================
// 📐 MEDIÇÕES ESTRUTURAIS DA PROPOSTA (PAGE 3)
// ==========================================

function saveMedicoesProposta(payload) {
  try {
    const projectName = String(payload.projeto || "").trim();
    if (!projectName) throw new Error("Nome do projeto é obrigatório.");
    const items = payload.elementos || {};
    
    const dbId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
    const crmSs = SpreadsheetApp.openById(dbId);
    let sheet = crmSs.getSheetByName("DB-Medicoes_Proposta");
    if (!sheet) {
      sheet = crmSs.insertSheet("DB-Medicoes_Proposta");
      sheet.appendRow(["Data", "Projeto", "Elemento", "M2", "M3", "ML", "User"]);
      sheet.getRange("A1:G1").setFontWeight("bold").setBackground("#d9edf7");
      sheet.setFrozenRows(1);
    }
    
    const timestamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd/MM/yyyy HH:mm:ss");
    const userEmail = payload.userEmail || (Session.getActiveUser() ? Session.getActiveUser().getEmail() : "");

    // Delete existing rows for this project
    const data = sheet.getDataRange().getValues();
    for (let i = data.length - 1; i >= 1; i--) {
      if (String(data[i][1]).trim().toLowerCase() === projectName.toLowerCase()) {
        sheet.deleteRow(i + 1);
      }
    }

    const rowsToAdd = [];
    const elementsList = ["Fundações", "Muros", "Lajes", "Piscinas", "Fossos", "Tetos", "Colunas"];
    elementsList.forEach(elem => {
      const val = items[elem] || { m2: 0, m3: 0, ml: 0 };
      rowsToAdd.push([
        timestamp,
        projectName,
        elem,
        parseFloat(val.m2) || 0,
        parseFloat(val.m3) || 0,
        parseFloat(val.ml) || 0,
        userEmail
      ]);
    });

    if (rowsToAdd.length > 0) {
      sheet.getRange(sheet.getLastRow() + 1, 1, rowsToAdd.length, rowsToAdd[0].length).setValues(rowsToAdd);
    }

    return { success: true, message: "Medições da proposta guardadas com sucesso." };
  } catch (err) {
    Logger.log("Erro ao guardar medições da proposta: " + err.message);
    return { success: false, error: err.message };
  }
}

function getMedicoesProposta(projectName) {
  try {
    const proj = String(projectName || "").trim().toLowerCase();
    const defaultData = {
      "Fundações": { m2: 0, m3: 0, ml: 0 },
      "Muros": { m2: 0, m3: 0, ml: 0 },
      "Lajes": { m2: 0, m3: 0, ml: 0 },
      "Piscinas": { m2: 0, m3: 0, ml: 0 },
      "Fossos": { m2: 0, m3: 0, ml: 0 },
      "Tetos": { m2: 0, m3: 0, ml: 0 },
      "Colunas": { m2: 0, m3: 0, ml: 0 }
    };
    if (!proj) return { success: true, data: defaultData, hasCustom: false };

    const dbId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
    const crmSs = SpreadsheetApp.openById(dbId);
    const sheet = crmSs.getSheetByName("DB-Medicoes_Proposta");
    if (!sheet) return { success: true, data: defaultData, hasCustom: false };

    const data = sheet.getDataRange().getValues();
    let found = false;
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][1]).trim().toLowerCase() === proj) {
        found = true;
        let elem = String(data[i][2]).trim();
        if (elem.includes("Piscinas") || elem.includes("Reservatórios")) elem = "Piscinas";
        if (elem.includes("Tetos") || elem.includes("Tectos")) elem = "Tetos";
        if (elem.includes("Colunas") || elem.includes("Pilares")) elem = "Colunas";
        if (elem.includes("Fundaçõe") || elem.includes("Fundaçao")) elem = "Fundações";

        if (defaultData[elem]) {
          defaultData[elem].m2 = parseFloat(data[i][3]) || 0;
          defaultData[elem].m3 = parseFloat(data[i][4]) || 0;
          defaultData[elem].ml = parseFloat(data[i][5]) || 0;
        }
      }
    }
    return { success: true, data: defaultData, hasCustom: found };
  } catch (err) {
    Logger.log("Erro ao obter medições da proposta: " + err.message);
    return { success: false, error: err.message, data: defaultData, hasCustom: false };
  }
}

// =========================================================================
// 🔐 CONTROLO DE ACESSOS AO PORTAL POR ENTIDADE DO PROCESSO + LOGIN CLIENTE
// =========================================================================
function normPortalEntityKey(s) {
  return String(s || "").trim().toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function defaultShowFinancialsForRole(papel) {
  let p = normPortalEntityKey(papel);
  if (p.includes("arquitetura") || p.includes("engenharia") || p.includes("fiscalizacao")) {
    return false;
  }
  return true;
}

function getSavedPortalAccessRulesForProcess(processId, projectName, rootDigits) {
  let merged = {};
  try {
    const props = PropertiesService.getScriptProperties();
    const keysToTry = [];
    if (rootDigits && String(rootDigits).trim().length >= 4) {
      keysToTry.push("PORTAL_ACL_ROOT_" + String(rootDigits).replace(/[^0-9]/g, ""));
    }
    if (projectName) {
      let nProj = normPortalEntityKey(projectName);
      if (nProj && nProj.length >= 2) keysToTry.push("PORTAL_ACL_PROJ_" + nProj);
    }
    if (processId) {
      let nId = String(processId).trim().toLowerCase().split(" - ")[0].trim();
      if (nId) keysToTry.push("PORTAL_ACL_PRJ_" + nId);
    }

    keysToTry.forEach(k => {
      let raw = props.getProperty(k);
      if (raw) {
        try {
          let parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") {
            Object.assign(merged, parsed);
          }
        } catch (e) {}
      }
    });
  } catch (err) {
    Logger.log("Aviso em getSavedPortalAccessRulesForProcess: " + err.message);
  }
  return merged;
}

function getProcessPortalAccessConfig(queryPayload) {
  try {
    const payload = (typeof queryPayload === "string")
      ? { ref: queryPayload }
      : (queryPayload || {});

    const cleanRootDigits = (val) => {
      let s = String(val || "").trim();
      let beforeDash = s.split(" - ")[0].trim();
      let beforeDot = beforeDash.split(".")[0].trim();
      return beforeDot.replace(/[^0-9]/g, "");
    };

    const isPlaceholder = (v) => {
      let s = normPortalEntityKey(v);
      return !s || s.length < 2 || [
        "n d", "nd", "desconhecido", "s cliente", "sem cliente", "interno",
        "cliente", "particular", "a definir", "selecione", "nenhum"
      ].includes(s);
    };

    let rawRef = String(payload.ref || payload.pcRef || payload.processId || "").trim();
    let targetProcessId = String(payload.processId || "").trim();
    let targetProjectName = String(payload.projectName || "").trim();
    let targetRootDigits = cleanRootDigits(rawRef || targetProcessId);

    const dbId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
    const propDbId = typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4";
    const dbSs = SpreadsheetApp.openById(dbId);
    const propSs = SpreadsheetApp.openById(propDbId);

    const projSheet = dbSs.getSheetByName("DB-Projetos") || dbSs.getSheetByName("DB-Processos");
    const propSheet = propSs.getSheetByName("DB-Propostas_Valores");
    const obraSheet = dbSs.getSheetByName("DB-Obras");

    const projData = (projSheet && projSheet.getLastRow() > 1) ? projSheet.getDataRange().getValues() : [];
    const propData = (propSheet && propSheet.getLastRow() > 1) ? propSheet.getDataRange().getValues() : [];
    const obraData = (obraSheet && obraSheet.getLastRow() > 1) ? obraSheet.getDataRange().getValues() : [];

    // 1. Resolve Process / Project Name & ID across DB-Projetos, DB-Propostas_Valores, DB-Obras
    let matchedProjRow = null;
    for (let i = 1; i < projData.length; i++) {
      let rId = String(projData[i][0] || "").trim();
      let rName = String(projData[i][1] || "").trim();
      let rDig = cleanRootDigits(rId);
      if ((targetProcessId && rId.toLowerCase() === targetProcessId.toLowerCase()) ||
          (rawRef && rId.toLowerCase() === rawRef.toLowerCase()) ||
          (targetProjectName && normPortalEntityKey(rName) === normPortalEntityKey(targetProjectName)) ||
          (targetRootDigits && targetRootDigits.length >= 4 && rDig === targetRootDigits)) {
        matchedProjRow = projData[i];
        if (!targetProcessId && rId) targetProcessId = rId;
        if (!targetProjectName && rName) targetProjectName = rName;
        if (!targetRootDigits && rDig) targetRootDigits = rDig;
        break;
      }
    }

    let propHeaders = propData.length > 0 ? propData[0].map(h => String(h || "").trim().toLowerCase()) : [];
    const findPCol = (terms, fb) => {
      let idx = propHeaders.findIndex(h => terms.some(t => h.includes(t)));
      return idx !== -1 ? idx : fb;
    };
    const cEst = findPCol(["estado", "status"], 4);
    const cCli = findPCol(["cliente", "empresa"], 5);
    const cCont = findPCol(["contacto", "diretor"], 6);
    const cProj = findPCol(["projeto", "obra"], 7);
    const cProc = findPCol(["id_processo", "processo"], 21);

    let bestPortalRef = "";
    let matchedProposals = [];

    for (let i = 1; i < propData.length; i++) {
      let r = propData[i];
      let rId = String(r[0] || "").trim();
      let rOrc = String(r[1] || "").trim();
      let rEst = String(r[cEst] || "").trim();
      let rProj = String(r[cProj] || "").trim();
      let rProc = r.length > cProc ? String(r[cProc] || "").trim() : "";
      let rShort = (rId || rOrc).split(" - ")[0].trim();
      let rDig = cleanRootDigits(rShort);

      let isMatch = false;
      if (rawRef && (rShort.toLowerCase() === rawRef.split(" - ")[0].trim().toLowerCase() || rOrc.toLowerCase() === rawRef.toLowerCase())) isMatch = true;
      if (!isMatch && targetProcessId && rProc && rProc.toLowerCase() === targetProcessId.toLowerCase()) isMatch = true;
      if (!isMatch && targetProjectName && rProj && normPortalEntityKey(rProj) === normPortalEntityKey(targetProjectName)) isMatch = true;
      if (!isMatch && targetRootDigits && targetRootDigits.length >= 4 && rDig === targetRootDigits) isMatch = true;

      if (isMatch) {
        if (!targetProjectName && rProj) targetProjectName = rProj;
        if (!targetProcessId && rProc) targetProcessId = rProc;
        if (!targetRootDigits && rDig) targetRootDigits = rDig;
        matchedProposals.push({
          idProposta: rShort,
          estado: rEst,
          cliente: String(r[cCli] || "").trim(),
          contacto: String(r[cCont] || "").trim()
        });
        if (rShort) bestPortalRef = rShort;
      }
    }

    // If project name was resolved from DB-Propostas_Valores or DB-Obras, try finding DB-Projetos row again
    if (!matchedProjRow && (targetProjectName || targetProcessId || targetRootDigits)) {
      for (let i = 1; i < projData.length; i++) {
        let rId = String(projData[i][0] || "").trim();
        let rName = String(projData[i][1] || "").trim();
        let rDig = cleanRootDigits(rId);
        if ((targetProcessId && rId.toLowerCase() === targetProcessId.toLowerCase()) ||
            (targetProjectName && normPortalEntityKey(rName) === normPortalEntityKey(targetProjectName)) ||
            (targetRootDigits && targetRootDigits.length >= 4 && rDig === targetRootDigits)) {
          matchedProjRow = projData[i];
          if (!targetProcessId && rId) targetProcessId = rId;
          if (!targetProjectName && rName) targetProjectName = rName;
          break;
        }
      }
    }

    let matchedObras = [];
    for (let k = 1; k < obraData.length; k++) {
      let o = obraData[k];
      let oProc = String(o[1] || "").trim();
      let oCli = String(o[2] || "").trim();
      let oProj = String(o[3] || "").trim();
      let oPc = String(o[4] || "").trim().split(" - ")[0].trim();
      let oId = String(o[5] || "").trim();
      let oDig = cleanRootDigits(oPc || oId);

      let isMatch = false;
      if (rawRef && (oId.toLowerCase() === rawRef.toLowerCase() || oPc.toLowerCase() === rawRef.split(" - ")[0].trim().toLowerCase())) isMatch = true;
      if (!isMatch && targetProcessId && oProc && oProc.toLowerCase() === targetProcessId.toLowerCase()) isMatch = true;
      if (!isMatch && targetProjectName && oProj && normPortalEntityKey(oProj) === normPortalEntityKey(targetProjectName)) isMatch = true;
      if (!isMatch && targetRootDigits && targetRootDigits.length >= 4 && oDig === targetRootDigits) isMatch = true;

      if (isMatch) {
        if (!targetProjectName && oProj) targetProjectName = oProj;
        if (!bestPortalRef && (oPc || oId)) bestPortalRef = oPc || oId;
        matchedObras.push({
          obraId: oId,
          pcRef: oPc,
          cliente: oCli
        });
      }
    }

    if (!bestPortalRef) {
      bestPortalRef = rawRef || targetProcessId || "";
    }

    // 2. Collect all entities associated with this process
    let entitiesMap = {};
    const registerEntity = (empName, contName, papelLabel, propRef) => {
      let cleanEmp = !isPlaceholder(empName) ? String(empName).trim() : "";
      let cleanCont = !isPlaceholder(contName) ? String(contName).trim() : "";
      if (!cleanEmp && cleanCont) cleanEmp = cleanCont;
      if (!cleanEmp) return;

      let key = normPortalEntityKey(cleanEmp);
      if (!key) return;

      if (!entitiesMap[key]) {
        entitiesMap[key] = {
          entityKey: key,
          nome: cleanEmp,
          contacto: cleanCont,
          papeis: [],
          propostasRefs: [],
          email: "",
          telemovel: "",
          nif: ""
        };
      } else {
        if (!entitiesMap[key].contacto && cleanCont) {
          entitiesMap[key].contacto = cleanCont;
        }
      }
      if (papelLabel && !entitiesMap[key].papeis.includes(papelLabel)) {
        entitiesMap[key].papeis.push(papelLabel);
      }
      if (propRef && !entitiesMap[key].propostasRefs.includes(propRef)) {
        entitiesMap[key].propostasRefs.push(propRef);
      }
    };

    // 2a. Draft entities passed live from the Ficha do Processo inputs (if open)
    if (Array.isArray(payload.draftEntities)) {
      payload.draftEntities.forEach(de => {
        if (de && (de.nome || de.contacto)) {
          registerEntity(de.nome, de.contacto, de.papel || "Entidade do Processo", "");
        }
      });
    }

    // 2b. Entities from DB-Projetos row
    if (matchedProjRow) {
      registerEntity(matchedProjRow[8], matchedProjRow[9], "Promotor / Dono de Obra", "");
      registerEntity(matchedProjRow[2], matchedProjRow[5] || matchedProjRow[6], "Empreiteiro Geral", "");
      registerEntity(matchedProjRow[10], matchedProjRow[11], "Atelier de Arquitetura", "");
      registerEntity(matchedProjRow[12], matchedProjRow[13], "Gabinete de Engenharia", "");
      registerEntity(matchedProjRow[14], matchedProjRow[15], "Fiscalização", "");
    }

    // 2c. Entities from DB-Propostas_Valores (Bidding Contractors / Proposal Clients)
    matchedProposals.forEach(mp => {
      let stLower = String(mp.estado || "").toLowerCase();
      if (stLower.includes("anulad") || stLower.includes("eliminad")) return;
      let isAdjProp = stLower.includes("adjudic") || stLower.includes("ganh") || stLower.includes("execu");
      let roleLbl = isAdjProp ? "Cliente Adjudicado" : "Entidade a Concurso (Proposta)";
      registerEntity(mp.cliente, mp.contacto, roleLbl, mp.idProposta);
    });

    // 2d. Entities from DB-Obras
    matchedObras.forEach(mo => {
      registerEntity(mo.cliente, "", "Cliente em Obra", mo.pcRef || mo.obraId);
    });

    // 3. Load saved rules & merge any previously saved entities
    const savedRules = getSavedPortalAccessRulesForProcess(targetProcessId, targetProjectName, targetRootDigits);
    Object.keys(savedRules).forEach(sKey => {
      let r = savedRules[sKey];
      if (!entitiesMap[sKey] && r && r.nome) {
        registerEntity(r.nome, r.contacto || "", r.papel || "Entidade Relacionada", "");
      }
    });

    // 4. Enrich with Email, Phone, and NIF from DB-Clientes & DB-Contactos
    try {
      const cliSheet = dbSs.getSheetByName("DB-Clientes");
      if (cliSheet && cliSheet.getLastRow() > 1) {
        const cRows = cliSheet.getDataRange().getValues();
        for (let i = 1; i < cRows.length; i++) {
          let cKey = normPortalEntityKey(cRows[i][2]);
          if (cKey && entitiesMap[cKey]) {
            if (!entitiesMap[cKey].nif && cRows[i][3]) entitiesMap[cKey].nif = String(cRows[i][3]).trim();
            if (!entitiesMap[cKey].email && cRows[i][7]) entitiesMap[cKey].email = String(cRows[i][7]).trim();
            if (!entitiesMap[cKey].telemovel && cRows[i][8]) entitiesMap[cKey].telemovel = String(cRows[i][8]).trim();
          }
        }
      }
      const contSheet = dbSs.getSheetByName("DB-Contactos");
      if (contSheet && contSheet.getLastRow() > 1) {
        const ctRows = contSheet.getDataRange().getValues();
        for (let i = 1; i < ctRows.length; i++) {
          let ctName = String(ctRows[i][2] || "").trim();
          let ctEmp = String(ctRows[i][3] || "").trim();
          let ctEmail = String(ctRows[i][5] || "").trim();
          let ctTel = String(ctRows[i][6] || "").trim();
          let empKey = normPortalEntityKey(ctEmp);
          let nameKey = normPortalEntityKey(ctName);

          Object.values(entitiesMap).forEach(ent => {
            let matchByEmp = empKey && ent.entityKey === empKey;
            let matchByCont = nameKey && (normPortalEntityKey(ent.contacto) === nameKey || ent.entityKey === nameKey);
            if (matchByCont || (matchByEmp && !ent.email)) {
              if (ctEmail && (!ent.email || matchByCont)) ent.email = ctEmail;
              if (ctTel && (!ent.telemovel || matchByCont)) ent.telemovel = ctTel;
              if (!ent.contacto && ctName) ent.contacto = ctName;
            }
          });
        }
      }
    } catch (enrichErr) {}

    // 5. Finalize entity list with authorized & showFinancials flags
    const entitiesList = Object.values(entitiesMap).map(ent => {
      let primaryRole = ent.papeis.length > 0 ? ent.papeis[0] : "Entidade do Processo";
      let allRolesStr = ent.papeis.join(" • ") || "Entidade do Processo";
      let saved = savedRules[ent.entityKey] || null;

      // Default per user requirement:
      // A1: All entities of the process have access active by default (authorized = true)
      // A2: Allow choosing per entity whether they see financial data or technical-only
      let isAuthorized = (saved && typeof saved.authorized === "boolean") ? saved.authorized : true;
      let canSeeFinancials = (saved && typeof saved.showFinancials === "boolean")
        ? saved.showFinancials
        : defaultShowFinancialsForRole(allRolesStr);

      return {
        entityKey: ent.entityKey,
        nome: ent.nome,
        contacto: ent.contacto || "",
        papelPrincipal: primaryRole,
        papeis: ent.papeis,
        papeisLabel: allRolesStr,
        propostasRefs: ent.propostasRefs,
        email: ent.email || "",
        telemovel: ent.telemovel || "",
        nif: ent.nif || "",
        authorized: isAuthorized,
        showFinancials: canSeeFinancials
      };
    });

    const portalBaseUrl = typeof PUBLIC_PORTAL_URL !== 'undefined'
      ? PUBLIC_PORTAL_URL
      : "https://script.google.com/macros/s/AKfycbwBKmX3a-w4t_TnGw7Q0xEn9t98fMKYGjqt16Jhs4zWasF3YUH8YnFxMPa-ISYg937i3Q/exec";

    return {
      success: true,
      processId: targetProcessId,
      projectName: targetProjectName,
      rootDigits: targetRootDigits,
      portalRef: bestPortalRef || targetProcessId || targetProjectName,
      portalBaseUrl: portalBaseUrl,
      entities: entitiesList
    };
  } catch (err) {
    Logger.log("Erro em getProcessPortalAccessConfig: " + err.message);
    return {
      success: false,
      message: err.message,
      entities: []
    };
  }
}

function saveProcessPortalAccessConfig(savePayload) {
  try {
    const payload = savePayload || {};
    const cleanRootDigits = (val) => {
      let s = String(val || "").trim();
      let beforeDash = s.split(" - ")[0].trim();
      let beforeDot = beforeDash.split(".")[0].trim();
      return beforeDot.replace(/[^0-9]/g, "");
    };

    const processId = String(payload.processId || "").trim();
    const projectName = String(payload.projectName || "").trim();
    const portalRef = String(payload.portalRef || payload.pcRef || "").trim();
    const rootDigits = cleanRootDigits(portalRef || processId);
    const rulesInput = payload.rules || {};

    let sanitizedRules = {};
    const nowIso = new Date().toISOString();

    Object.keys(rulesInput).forEach(k => {
      let r = rulesInput[k];
      if (!r) return;
      let cleanKey = normPortalEntityKey(r.nome || k);
      if (!cleanKey) return;
      sanitizedRules[cleanKey] = {
        entityKey: cleanKey,
        nome: String(r.nome || k).trim(),
        contacto: String(r.contacto || "").trim(),
        papel: String(r.papel || "Entidade do Processo").trim(),
        authorized: r.authorized !== false,
        showFinancials: r.showFinancials !== false,
        updatedAt: nowIso
      };
    });

    const jsonStr = JSON.stringify(sanitizedRules);
    const props = PropertiesService.getScriptProperties();

    if (processId) {
      props.setProperty("PORTAL_ACL_PRJ_" + processId.toLowerCase().split(" - ")[0].trim(), jsonStr);
    }
    if (projectName) {
      let nProj = normPortalEntityKey(projectName);
      if (nProj && nProj.length >= 2) {
        props.setProperty("PORTAL_ACL_PROJ_" + nProj, jsonStr);
      }
    }
    if (rootDigits && rootDigits.length >= 4) {
      props.setProperty("PORTAL_ACL_ROOT_" + rootDigits, jsonStr);
    }

    // Also persist to DB-Portal_Acessos sheet for full auditability
    try {
      const dbId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
      const dbSs = SpreadsheetApp.openById(dbId);
      let aclSheet = dbSs.getSheetByName("DB-Portal_Acessos");
      if (!aclSheet) {
        aclSheet = dbSs.insertSheet("DB-Portal_Acessos");
        aclSheet.appendRow([
          "ID_Processo", "Projeto", "Ref_Portal", "Entidade_Key",
          "Entidade_Nome", "Contacto", "Papel", "Acesso_Autorizado",
          "Ver_Financeiro", "Ultima_Atualizacao"
        ]);
      }
      const existing = aclSheet.getDataRange().getValues();
      const targetProjNorm = normPortalEntityKey(projectName);
      const targetIdLower = processId.toLowerCase();

      Object.values(sanitizedRules).forEach(rule => {
        let foundRowIdx = -1;
        for (let i = 1; i < existing.length; i++) {
          let rowProc = String(existing[i][0] || "").trim().toLowerCase();
          let rowProj = normPortalEntityKey(existing[i][1]);
          let rowKey = String(existing[i][3] || "").trim();
          let sameProc = (targetIdLower && rowProc === targetIdLower) || (targetProjNorm && rowProj === targetProjNorm);
          if (sameProc && rowKey === rule.entityKey) {
            foundRowIdx = i + 1;
            break;
          }
        }
        const rowValues = [
          processId || portalRef,
          projectName,
          portalRef,
          rule.entityKey,
          rule.nome,
          rule.contacto,
          rule.papel,
          rule.authorized ? "SIM" : "NAO",
          rule.showFinancials ? "COMPLETO" : "TECNICO",
          new Date()
        ];
        if (foundRowIdx > 0) {
          aclSheet.getRange(foundRowIdx, 1, 1, rowValues.length).setValues([rowValues]);
        } else {
          aclSheet.appendRow(rowValues);
        }
      });
    } catch (sheetErr) {
      Logger.log("Aviso ao gravar em DB-Portal_Acessos: " + sheetErr.message);
    }

    return {
      success: true,
      savedCount: Object.keys(sanitizedRules).length
    };
  } catch (err) {
    Logger.log("Erro em saveProcessPortalAccessConfig: " + err.message);
    return {
      success: false,
      message: err.message
    };
  }
}

function validarLoginCliente(identificador, codigoAcesso) {
  try {
    const rawId = String(identificador || "").trim();
    const rawCod = String(codigoAcesso || "").trim();

    if (!rawId || !rawCod) {
      return {
        success: false,
        message: "Por favor, preencha o seu Email/Telemóvel e o NIF ou Nº da Proposta/Obra."
      };
    }

    const normText = normPortalEntityKey;
    const onlyDigits = (s) => String(s || "").replace(/[^0-9]/g, "");
    const cleanRootDigits = (val) => {
      let s = String(val || "").trim();
      let beforeDash = s.split(" - ")[0].trim();
      let beforeDot = beforeDash.split(".")[0].trim();
      return beforeDot.replace(/[^0-9]/g, "");
    };

    const isEmailInput = rawId.includes("@");
    const emailTarget = rawId.toLowerCase().trim();
    const phoneDigitsInput = onlyDigits(rawId);
    const phoneLast9 = phoneDigitsInput.length >= 9 ? phoneDigitsInput.slice(-9) : phoneDigitsInput;

    if (!isEmailInput && phoneDigitsInput.length < 7) {
      return {
        success: false,
        message: "Introduza um endereço de Email válido ou um Nº de Telemóvel válido."
      };
    }

    const codLower = rawCod.toLowerCase().trim();
    const codBaseLower = codLower.split(" - ")[0].trim();
    const codDigits = onlyDigits(rawCod);
    const codRootDigits = cleanRootDigits(rawCod);

    const dbId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
    const propDbId = typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4";

    const dbSs = SpreadsheetApp.openById(dbId);
    const propSs = SpreadsheetApp.openById(propDbId);

    const matchEmailCell = (cellVal) => {
      if (!isEmailInput || !cellVal) return false;
      let parts = String(cellVal).toLowerCase().split(/[;,/\s]+/).map(x => x.trim()).filter(Boolean);
      return parts.includes(emailTarget) || String(cellVal).toLowerCase().trim() === emailTarget;
    };

    const matchPhoneCell = (cellVal) => {
      if (isEmailInput || !cellVal || phoneLast9.length < 7) return false;
      let d = onlyDigits(cellVal);
      if (d.length < 7) return false;
      let dLast9 = d.length >= 9 ? d.slice(-9) : d;
      return dLast9 === phoneLast9 || d.includes(phoneLast9);
    };

    let matchedCompanyNorms = new Set();
    let matchedCompanyNames = {};
    let matchedNifs = new Set();
    let matchedContactNames = new Set();
    let primaryContactName = "";

    const addCompany = (name, nifVal) => {
      let cleanName = String(name || "").trim();
      if (cleanName && normText(cleanName) !== "particular") {
        let n = normText(cleanName);
        if (n) {
          matchedCompanyNorms.add(n);
          if (!matchedCompanyNames[n]) matchedCompanyNames[n] = cleanName;
        }
      }
      let cleanNif = onlyDigits(nifVal);
      if (cleanNif && cleanNif.length >= 7) {
        matchedNifs.add(cleanNif);
      }
    };

    // 1. Scan DB-Contactos (Col C=2 Nome, Col D=3 Empresa, Col F=5 Email, Col G=6 Tel)
    const contSheet = dbSs.getSheetByName("DB-Contactos");
    if (contSheet && contSheet.getLastRow() > 1) {
      const cData = contSheet.getDataRange().getValues();
      for (let i = 1; i < cData.length; i++) {
        let cNome = String(cData[i][2] || "").trim();
        let cEmpresa = String(cData[i][3] || "").trim();
        let cEmail = String(cData[i][5] || "").trim();
        let cTel = String(cData[i][6] || "").trim();

        if (matchEmailCell(cEmail) || matchPhoneCell(cTel)) {
          if (cNome) {
            matchedContactNames.add(normText(cNome));
            if (!primaryContactName) primaryContactName = cNome;
          }
          if (cEmpresa) addCompany(cEmpresa, "");
        }
      }
    }

    // 2. Scan DB-Clientes (Col C=2 Nome, Col D=3 NIF, Col H=7 Email, Col I=8 Tel)
    const cliSheet = dbSs.getSheetByName("DB-Clientes");
    let allClientsRows = [];
    if (cliSheet && cliSheet.getLastRow() > 1) {
      allClientsRows = cliSheet.getDataRange().getValues();
      for (let i = 1; i < allClientsRows.length; i++) {
        let cliNome = String(allClientsRows[i][2] || "").trim();
        let cliNif = String(allClientsRows[i][3] || "").trim();
        let cliEmail = String(allClientsRows[i][7] || "").trim();
        let cliTel = String(allClientsRows[i][8] || "").trim();

        if (matchEmailCell(cliEmail) || matchPhoneCell(cliTel)) {
          addCompany(cliNome, cliNif);
          if (!primaryContactName && cliNome) primaryContactName = cliNome;
        }
      }

      // Cross-reference: for any company matched in DB-Contactos, pull its NIF from DB-Clientes
      for (let i = 1; i < allClientsRows.length; i++) {
        let cliNome = String(allClientsRows[i][2] || "").trim();
        let cliNorm = normText(cliNome);
        let cliNif = onlyDigits(allClientsRows[i][3]);
        if (cliNorm && matchedCompanyNorms.has(cliNorm) && cliNif.length >= 7) {
          matchedNifs.add(cliNif);
        }
      }
    }

    if (matchedCompanyNorms.size === 0 && matchedContactNames.size === 0) {
      return {
        success: false,
        message: "Não encontrámos nenhum registo de entidade ou contacto associado a esse Email ou Nº de Telemóvel."
      };
    }

    const isSameCompany = (candName) => {
      let cNorm = normText(candName);
      if (!cNorm) return false;
      if (matchedCompanyNorms.has(cNorm)) return true;
      for (let mNorm of matchedCompanyNorms) {
        if (mNorm.length >= 4 && cNorm.length >= 4 && (cNorm.includes(mNorm) || mNorm.includes(cNorm))) {
          return true;
        }
      }
      return false;
    };

    const isSameContact = (candContact) => {
      let cNorm = normText(candContact);
      if (!cNorm) return false;
      if (matchedContactNames.has(cNorm)) return true;
      for (let mCont of matchedContactNames) {
        if (mCont.length >= 4 && cNorm.length >= 4 && (cNorm.includes(mCont) || mCont.includes(cNorm))) {
          return true;
        }
      }
      return false;
    };

    const isCodeMatchingRef = (refVal) => {
      if (!refVal) return false;
      let rLower = String(refVal).trim().toLowerCase();
      let rBase = rLower.split(" - ")[0].trim();
      if (rLower === codLower || rBase === codBaseLower) return true;
      let rRoot = cleanRootDigits(rBase);
      if (codRootDigits && codRootDigits.length >= 4 && rRoot === codRootDigits) return true;
      return false;
    };

    // 3. Load DB-Projetos, DB-Propostas_Valores & DB-Obras
    const projSheet = dbSs.getSheetByName("DB-Projetos") || dbSs.getSheetByName("DB-Processos");
    const propSheet = propSs.getSheetByName("DB-Propostas_Valores");
    const obraSheet = dbSs.getSheetByName("DB-Obras");
    const projData = (projSheet && projSheet.getLastRow() > 1) ? projSheet.getDataRange().getValues() : [];
    const propData = (propSheet && propSheet.getLastRow() > 1) ? propSheet.getDataRange().getValues() : [];
    const obraData = (obraSheet && obraSheet.getLastRow() > 1) ? obraSheet.getDataRange().getValues() : [];

    // Also link any company from DB-Projetos where the contact matched (e.g. Arquiteto, Fiscal, Promotor, Diretor)
    for (let p = 1; p < projData.length; p++) {
      let row = projData[p];
      const pairs = [
        { emp: row[8], cont: row[9] },
        { emp: row[2], cont: row[5] },
        { emp: row[2], cont: row[6] },
        { emp: row[10], cont: row[11] },
        { emp: row[12], cont: row[13] },
        { emp: row[14], cont: row[15] }
      ];
      pairs.forEach(pr => {
        if (pr.cont && isSameContact(pr.cont) && pr.emp) {
          addCompany(pr.emp, "");
        }
      });
    }

    let propHeaders = propData.length > 0 ? propData[0].map(h => String(h || "").trim().toLowerCase()) : [];
    const findPCol = (terms, fb) => {
      let idx = propHeaders.findIndex(h => terms.some(t => h.includes(t)));
      return idx !== -1 ? idx : fb;
    };
    const cEst = findPCol(["estado", "status"], 4);
    const cCli = findPCol(["cliente", "empresa"], 5);
    const cCont = findPCol(["contacto", "diretor"], 6);
    const cProj = findPCol(["projeto", "obra"], 7);
    const cVal = findPCol(["valor", "total"], 11);
    const cDate = findPCol(["data_criacao", "criacao", "data"], 14);
    const cProc = findPCol(["id_processo", "processo"], 21);

    // Check if codigoAcesso matches any Proposal/Obra/Project code of a process where this entity/contact is involved
    let refVerified = false;
    for (let i = 1; i < propData.length; i++) {
      let r = propData[i];
      let rId = String(r[0] || "").trim();
      let rOrc = String(r[1] || "").trim();
      let rCli = String(r[cCli] || "").trim();
      let rCont = String(r[cCont] || "").trim();

      if (isSameCompany(rCli) || isSameContact(rCont)) {
        if (rCli) addCompany(rCli, "");
        if (isCodeMatchingRef(rId) || isCodeMatchingRef(rOrc)) {
          refVerified = true;
        }
      }
    }

    for (let k = 1; k < obraData.length; k++) {
      let o = obraData[k];
      let oUniq = String(o[0] || "").trim();
      let oProc = String(o[1] || "").trim();
      let oCli = String(o[2] || "").trim();
      let oPc = String(o[4] || "").trim();
      let oId = String(o[5] || "").trim();

      if (isSameCompany(oCli)) {
        if (isCodeMatchingRef(oPc) || isCodeMatchingRef(oId) || isCodeMatchingRef(oProc) || isCodeMatchingRef(oUniq)) {
          refVerified = true;
          if (oCli) addCompany(oCli, "");
        }
      }
    }

    for (let p = 1; p < projData.length; p++) {
      let row = projData[p];
      let pId = String(row[0] || "").trim();
      let pName = String(row[1] || "").trim();
      let involved = isSameCompany(row[2]) || isSameContact(row[5]) || isSameContact(row[6]) ||
                     isSameCompany(row[8]) || isSameContact(row[9]) ||
                     isSameCompany(row[10]) || isSameContact(row[11]) ||
                     isSameCompany(row[12]) || isSameContact(row[13]) ||
                     isSameCompany(row[14]) || isSameContact(row[15]);
      if (involved) {
        if (isCodeMatchingRef(pId)) {
          refVerified = true;
        } else if (pName) {
          let pNorm = normText(pName);
          for (let i = 1; i < propData.length; i++) {
            if (normText(propData[i][cProj]) === pNorm && (isCodeMatchingRef(propData[i][0]) || isCodeMatchingRef(propData[i][1]))) {
              refVerified = true;
              break;
            }
          }
          for (let k = 1; k < obraData.length; k++) {
            if (normText(obraData[k][3]) === pNorm && (isCodeMatchingRef(obraData[k][4]) || isCodeMatchingRef(obraData[k][5]))) {
              refVerified = true;
              break;
            }
          }
        }
      }
    }

    // Re-check NIF in case company was discovered via contact on DB-Projetos or DB-Propostas_Valores
    let nifVerified = false;
    if (codDigits.length >= 7) {
      if (matchedNifs.has(codDigits)) {
        nifVerified = true;
      } else if (allClientsRows.length > 1) {
        for (let i = 1; i < allClientsRows.length; i++) {
          let cliNome = String(allClientsRows[i][2] || "").trim();
          let cliNif = onlyDigits(allClientsRows[i][3]);
          if (isSameCompany(cliNome) && cliNif === codDigits) {
            nifVerified = true;
            break;
          }
        }
      }
    }

    if (!nifVerified && !refVerified) {
      return {
        success: false,
        message: "O NIF ou Nº da Proposta/Obra indicado não corresponde aos dados associados ao seu contacto."
      };
    }

    // 4. Collect all active/valid processes for the authenticated entity & enforce Portal Access Rules
    const isVoidStatus = (st) => {
      let s = String(st || "").toLowerCase();
      return s.includes("anulad") || s.includes("rejeitad") || s.includes("cancelad") || s.includes("perdid") || s.includes("substitu");
    };
    const isAdjStatus = (st) => {
      let s = String(st || "").toLowerCase();
      return s.includes("adjudic") || s.includes("aceite") || s.includes("aprovad") ||
             s.includes("execu") || s.includes("curso") || s.includes("planead") ||
             s.includes("prepar") || s.includes("conclu") || s.includes("fatur");
    };
    const parseValNum = (v) => {
      if (typeof v === 'number') return isNaN(v) ? 0 : v;
      let s = String(v || "0").replace(/€/g, "").replace(/\s/g, "");
      if (s.includes(",") && s.includes(".")) {
        if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
        else s = s.replace(/,/g, "");
      } else if (s.includes(",")) {
        s = s.replace(",", ".");
      }
      let n = parseFloat(s.replace(/[^0-9.-]+/g, ""));
      return isNaN(n) ? 0 : n;
    };
    const formatMoney = (v) => {
      let n = parseValNum(v);
      if (isNaN(n) || n <= 0) return "Sob Consulta";
      return n.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
    };
    const formatDt = (d) => {
      if (!d) return "";
      if (d instanceof Date && !isNaN(d.getTime())) {
        return Utilities.formatDate(d, Session.getScriptTimeZone(), "dd/MM/yyyy");
      }
      return String(d).trim().split(" ")[0];
    };

    const props = PropertiesService.getScriptProperties();
    let processMap = {};
    let restrictedProcessCount = 0;

    // Index DB-Obras and DB-Propostas_Valores by rootDigits and normalized project name
    let obraByDigits = {};
    let obraByProj = {};
    for (let k = 1; k < obraData.length; k++) {
      let o = obraData[k];
      let oProj = String(o[3] || "").trim();
      let oPc = String(o[4] || "").trim();
      let oId = String(o[5] || "").trim();
      if (!oId && !oPc) continue;

      let dPc = cleanRootDigits(oPc || oId);
      if (dPc) obraByDigits[dPc] = o;
      if (oProj) obraByProj[normText(oProj)] = o;
    }

    let propByProj = {};
    for (let i = 1; i < propData.length; i++) {
      let r = propData[i];
      let rEst = String(r[cEst] || "").trim();
      if (isVoidStatus(rEst)) continue;
      let rProj = normText(r[cProj]);
      if (rProj) {
        if (!propByProj[rProj] || isAdjStatus(rEst)) {
          propByProj[rProj] = r;
        }
      }
    }

    // Helper to evaluate access permission & financial visibility for an entity on a process
    const evaluateEntityAccess = (procId, projName, rootDig, entityName, defaultRole) => {
      const aclRules = getSavedPortalAccessRulesForProcess(procId, projName, rootDig);
      let matchedRule = null;
      let entNorm = normText(entityName);
      if (entNorm && aclRules[entNorm]) {
        matchedRule = aclRules[entNorm];
      } else {
        for (let rKey in aclRules) {
          if (isSameCompany(rKey) || (entNorm && rKey.length >= 4 && entNorm.length >= 4 && (rKey.includes(entNorm) || entNorm.includes(rKey)))) {
            matchedRule = aclRules[rKey];
            break;
          }
        }
      }
      let authorized = (matchedRule && typeof matchedRule.authorized === "boolean") ? matchedRule.authorized : true;
      let showFinancials = (matchedRule && typeof matchedRule.showFinancials === "boolean")
        ? matchedRule.showFinancials
        : defaultShowFinancialsForRole(defaultRole);
      let papel = (matchedRule && matchedRule.papel) ? matchedRule.papel : defaultRole;
      return { authorized, showFinancials, papel };
    };

    // 4a. Scan DB-Propostas_Valores
    for (let i = 1; i < propData.length; i++) {
      let r = propData[i];
      let rId = String(r[0] || "").trim();
      let rOrc = String(r[1] || "").trim();
      let rEst = String(r[cEst] || "").trim();
      let rCli = String(r[cCli] || "").trim();
      let rCont = String(r[cCont] || "").trim();
      let rProj = String(r[cProj] || "").trim();
      let rProc = r.length > cProc ? String(r[cProc] || "").trim() : "";
      let rVal = r[cVal];
      let rDate = r[cDate];

      if (!rId && !rOrc) continue;
      if (!isSameCompany(rCli) && !isSameContact(rCont)) continue;
      if (isVoidStatus(rEst)) continue;

      let shortPc = (rId || rOrc).split(" - ")[0].trim();
      let rootDig = cleanRootDigits(shortPc);
      let entName = rCli || Object.values(matchedCompanyNames)[0] || primaryContactName || "Cliente ConcreteCare";
      let access = evaluateEntityAccess(rProc, rProj, rootDig, entName, "Cliente / Empreiteiro");

      if (!access.authorized) {
        restrictedProcessCount++;
        continue;
      }

      let linkedObra = (rootDig && obraByDigits[rootDig]) || (rProj && obraByProj[normText(rProj)]) || null;
      let isThisPropAdj = isAdjStatus(rEst) ||
                          (props.getProperty("ADJ_LOCK_" + shortPc.toLowerCase()) === "TRUE") ||
                          Boolean(rootDig && obraByDigits[rootDig]);
      let isAdj = isThisPropAdj || Boolean(linkedObra);

      let obraId = linkedObra ? String(linkedObra[5] || "").trim() : "";
      let obraEstado = linkedObra ? String(linkedObra[20] || "").trim() : "";
      let rawProg = linkedObra ? linkedObra[19] : 0;
      let progNum = typeof rawProg === 'number'
        ? (rawProg > 1 ? Math.round(rawProg) : Math.round(rawProg * 100))
        : (parseFloat(String(rawProg || "0").replace("%", "").replace(",", ".")) || 0);
      if (progNum > 0 && progNum <= 1 && String(rawProg).includes(".")) progNum = Math.round(progNum * 100);

      let groupKey = rProj ? ("proj__" + normText(rProj)) : ("pc__" + (rootDig || shortPc.toLowerCase()));
      let matchedExactCode = isCodeMatchingRef(shortPc) || (obraId && isCodeMatchingRef(obraId));
      let valNum = parseValNum(rVal);

      let existing = processMap[groupKey];
      let adjIds = existing ? (existing.adjudicatedIds || []) : [];
      let pendIds = existing ? (existing.pendingIds || []) : [];
      let adjSum = existing ? (existing.adjudicatedSum || 0) : 0;
      let pendSum = existing ? (existing.pendingSum || 0) : 0;

      if (isThisPropAdj) {
        if (!adjIds.includes(shortPc)) {
          adjIds.push(shortPc);
          adjSum += valNum;
        }
      } else {
        if (!pendIds.includes(shortPc)) {
          pendIds.push(shortPc);
          pendSum += valNum;
        }
      }

      let hasAnyAdj = isAdj || adjIds.length > 0 || (existing && existing.isAdjudicated);
      // Primary portalId should always point to an adjudicated proposal (or obraId) if the process has an active obra, so it opens on the Timeline!
      let bestPortalId = shortPc;
      if (adjIds.length > 0) {
        bestPortalId = adjIds[adjIds.length - 1];
      } else if (obraId) {
        bestPortalId = obraId;
      }

      let displayPropLabel = adjIds.length > 0
        ? adjIds.join(" • ")
        : (pendIds[pendIds.length - 1] || shortPc);
      let effectiveSum = adjSum > 0 ? adjSum : (valNum > 0 ? valNum : pendSum);
      let displayEstado = obraEstado || (hasAnyAdj ? "Em Execução" : (rEst || "Aguarda Adjudicação"));

      processMap[groupKey] = {
        portalId: bestPortalId,
        idProposta: displayPropLabel,
        obraId: obraId || (existing ? existing.obraId : ""),
        projeto: rProj || shortPc,
        cliente: entName,
        papel: access.papel,
        showFinancials: access.showFinancials,
        estado: displayEstado,
        isAdjudicated: hasAnyAdj,
        adjudicatedIds: adjIds,
        pendingIds: pendIds,
        adjudicatedCount: adjIds.length,
        pendingCount: pendIds.length,
        adjudicatedSum: adjSum,
        pendingSum: pendSum,
        progresso: Math.min(100, Math.max(0, Math.round(progNum))),
        valor: access.showFinancials ? formatMoney(effectiveSum) : "Acesso Técnico",
        data: formatDt(rDate) || (existing ? existing.data : ""),
        isMatchedByCode: matchedExactCode || (existing && existing.isMatchedByCode)
      };
    }

    // 4b. Scan DB-Obras
    for (let k = 1; k < obraData.length; k++) {
      let o = obraData[k];
      let oProc = String(o[1] || "").trim();
      let oCli = String(o[2] || "").trim();
      let oProj = String(o[3] || "").trim();
      let oPc = String(o[4] || "").trim().split(" - ")[0].trim();
      let oId = String(o[5] || "").trim();
      if (!isSameCompany(oCli)) continue;
      if (!oPc && !oId) continue;

      let rootDig = cleanRootDigits(oPc || oId);
      let groupKey = oProj ? ("proj__" + normText(oProj)) : ("pc__" + (rootDig || oId.toLowerCase()));
      if (!processMap[groupKey]) {
        let access = evaluateEntityAccess(oProc, oProj, rootDig, oCli, "Empreiteiro Geral");
        if (!access.authorized) {
          restrictedProcessCount++;
          continue;
        }
        let rawProg = o[19];
        let progNum = typeof rawProg === 'number'
          ? (rawProg > 1 ? Math.round(rawProg) : Math.round(rawProg * 100))
          : (parseFloat(String(rawProg || "0").replace("%", "").replace(",", ".")) || 0);
        let portalTarget = oPc || oId;
        processMap[groupKey] = {
          portalId: portalTarget,
          idProposta: oPc || oId,
          obraId: oId,
          projeto: oProj || portalTarget,
          cliente: oCli,
          papel: access.papel,
          showFinancials: access.showFinancials,
          estado: String(o[20] || "Em Execução").trim(),
          isAdjudicated: true,
          progresso: Math.min(100, Math.max(0, Math.round(progNum))),
          valor: access.showFinancials ? formatMoney(o[9]) : "Acesso Técnico",
          data: formatDt(o[8]),
          isMatchedByCode: isCodeMatchingRef(oPc) || isCodeMatchingRef(oId)
        };
      }
    }

    // 4c. Scan DB-Projetos for all related entities (Promotor, Empreiteiro, Arquitetura, Engenharia, Fiscalização)
    for (let p = 1; p < projData.length; p++) {
      let row = projData[p];
      let pId = String(row[0] || "").trim();
      let pName = String(row[1] || "").trim();
      if (!pId && !pName) continue;

      const roleChecks = [
        { emp: row[8], cont: row[9], papel: "Promotor / Dono de Obra" },
        { emp: row[2], cont: row[5] || row[6], papel: "Empreiteiro Geral" },
        { emp: row[10], cont: row[11], papel: "Atelier de Arquitetura" },
        { emp: row[12], cont: row[13], papel: "Gabinete de Engenharia" },
        { emp: row[14], cont: row[15], papel: "Fiscalização" }
      ];

      let matchedRoleObj = null;
      for (let rc of roleChecks) {
        if ((rc.emp && isSameCompany(rc.emp)) || (rc.cont && isSameContact(rc.cont))) {
          matchedRoleObj = rc;
          break;
        }
      }
      if (!matchedRoleObj) continue;

      let entName = String(matchedRoleObj.emp || matchedRoleObj.cont || Object.values(matchedCompanyNames)[0] || primaryContactName).trim();
      let pNorm = normText(pName);
      let rootDig = cleanRootDigits(pId);
      let linkedObra = (pNorm && obraByProj[pNorm]) || (rootDig && obraByDigits[rootDig]) || null;
      let linkedProp = (pNorm && propByProj[pNorm]) || null;

      let resolvedPortalId = "";
      if (linkedObra) {
        resolvedPortalId = String(linkedObra[4] || linkedObra[5] || "").trim().split(" - ")[0].trim();
      }
      if (!resolvedPortalId && linkedProp) {
        resolvedPortalId = String(linkedProp[0] || linkedProp[1] || "").trim().split(" - ")[0].trim();
      }
      if (!resolvedPortalId) resolvedPortalId = pId;

      let fullRootDig = cleanRootDigits(resolvedPortalId) || rootDig;
      let access = evaluateEntityAccess(pId, pName, fullRootDig, entName, matchedRoleObj.papel);
      if (!access.authorized) {
        restrictedProcessCount++;
        let groupKeyToCheck = pNorm ? ("proj__" + pNorm) : ("pc__" + (fullRootDig || pId.toLowerCase()));
        delete processMap[groupKeyToCheck];
        continue;
      }

      let groupKey = pNorm ? ("proj__" + pNorm) : ("pc__" + (fullRootDig || pId.toLowerCase()));
      if (!processMap[groupKey]) {
        let obraId = linkedObra ? String(linkedObra[5] || "").trim() : "";
        let obraEstado = linkedObra ? String(linkedObra[20] || "").trim() : "";
        let rawProg = linkedObra ? linkedObra[19] : 0;
        let progNum = typeof rawProg === 'number'
          ? (rawProg > 1 ? Math.round(rawProg) : Math.round(rawProg * 100))
          : (parseFloat(String(rawProg || "0").replace("%", "").replace(",", ".")) || 0);
        if (progNum > 0 && progNum <= 1 && String(rawProg).includes(".")) progNum = Math.round(progNum * 100);

        let rVal = linkedProp ? linkedProp[cVal] : (linkedObra ? linkedObra[9] : 0);
        let rDate = linkedProp ? linkedProp[cDate] : (linkedObra ? linkedObra[8] : row[24]);
        let isAdj = Boolean(linkedObra) || (linkedProp && isAdjStatus(linkedProp[cEst]));

        processMap[groupKey] = {
          portalId: resolvedPortalId,
          idProposta: resolvedPortalId,
          obraId: obraId,
          projeto: pName || resolvedPortalId,
          cliente: entName,
          papel: access.papel,
          showFinancials: access.showFinancials,
          estado: obraEstado || (isAdj ? "Em Execução" : String(row[16] || "Em Análise").trim()),
          isAdjudicated: isAdj,
          progresso: Math.min(100, Math.max(0, Math.round(progNum))),
          valor: access.showFinancials ? formatMoney(rVal) : "Acesso Técnico",
          data: formatDt(rDate),
          isMatchedByCode: isCodeMatchingRef(pId) || isCodeMatchingRef(resolvedPortalId) || (obraId && isCodeMatchingRef(obraId))
        };
      }
    }

    let processos = Object.values(processMap);
    if (processos.length === 0) {
      if (restrictedProcessCount > 0) {
        return {
          success: false,
          message: "O acesso ao Portal para este processo encontra-se reservado ou restrito para a sua entidade. Por favor contacte a equipa ConcreteCare."
        };
      }
      return {
        success: false,
        message: "Não foram encontrados processos ativos associados à sua entidade."
      };
    }

    // Sort: if a specific process matched the code entered, put it first; then adjudicated/active first
    processos.sort((a, b) => {
      if (a.isMatchedByCode !== b.isMatchedByCode) return a.isMatchedByCode ? -1 : 1;
      if (a.isAdjudicated !== b.isAdjudicated) return a.isAdjudicated ? -1 : 1;
      return String(b.portalId).localeCompare(String(a.portalId));
    });

    const portalBaseUrl = typeof PUBLIC_PORTAL_URL !== 'undefined'
      ? PUBLIC_PORTAL_URL
      : "https://script.google.com/macros/s/AKfycbwBKmX3a-w4t_TnGw7Q0xEn9t98fMKYGjqt16Jhs4zWasF3YUH8YnFxMPa-ISYg937i3Q/exec";

    const displayClientName = procesosFirstClient(processos, matchedCompanyNames);

    return {
      success: true,
      clienteNome: displayClientName,
      contactoNome: primaryContactName || displayClientName,
      portalBaseUrl: portalBaseUrl,
      processos: processos
    };
  } catch (err) {
    Logger.log("Erro em validarLoginCliente: " + err.message);
    return {
      success: false,
      message: "Ocorreu um erro ao validar os seus dados: " + err.message
    };
  }
}

function procesosFirstClient(processos, matchedCompanyNames) {
  if (processos && processos.length > 0 && processos[0].cliente) return processos[0].cliente;
  const vals = Object.values(matchedCompanyNames || {});
  return vals.length > 0 ? vals[0] : "Cliente ConcreteCare";
}



