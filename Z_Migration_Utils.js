/**
 * ==============================================================================
 * SCRIPT: DB-Contactos ID Backfill
 * PURPOSE: Maps text-based 'Empresa' and 'Cargo' to Relational IDs
 * ==============================================================================
 */

function runBackfillContactos() {
  // 1. Load the Sheets explicitly by File ID (Bypassing the 'null' error)
  const ss = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
  
  const sheetContactos = ss.getSheetByName("DB-Contactos");
  const sheetClientes = ss.getSheetByName("DB-Clientes");
  const sheetCargos = ss.getSheetByName("DB-Cargos");
  
  if (!sheetContactos || !sheetClientes || !sheetCargos) {
    SpreadsheetApp.getUi().alert("❌ Erro: Uma das sheets (Contactos, Clientes ou Cargos) não foi encontrada no ficheiro especificado.");
    return;
  }

  // ==============================================================================
  // 2. BUILD LOOKUP DICTIONARIES (To make the script run in milliseconds)
  // ==============================================================================
  
  // -- Build Clientes Map --
  const clientesData = sheetClientes.getDataRange().getValues();
  const clientesHeaders = clientesData[0];
  const idxCliID = clientesHeaders.indexOf("ID_Cliente"); 
  const idxCliName = clientesHeaders.indexOf("Nome Empresa");
  
  const mapClientes = {};
  for (let i = 1; i < clientesData.length; i++) {
    let id = clientesData[i][idxCliID];
    let name = String(clientesData[i][idxCliName]).trim().toLowerCase();
    if (id && name) mapClientes[name] = id;
  }

  // -- Build Cargos Map --
  const cargosData = sheetCargos.getDataRange().getValues();
  const cargosHeaders = cargosData[0];
  const idxCargoID = cargosHeaders.indexOf("ID");
  const idxCargoName = cargosHeaders.indexOf("Cargo");
  
  const mapCargos = {};
  for (let i = 1; i < cargosData.length; i++) {
    let id = cargosData[i][idxCargoID];
    let name = String(cargosData[i][idxCargoName]).trim().toLowerCase();
    if (id && name) mapCargos[name] = id;
  }

  // ==============================================================================
  // 3. PROCESS THE TARGET SHEET (DB-Contactos)
  // ==============================================================================
  
  const contactosRange = sheetContactos.getDataRange();
  const contactosData = contactosRange.getValues();
  const contactosHeaders = contactosData[0];
  
  // Find target read columns
  const idxTargetEmpresaText = contactosHeaders.indexOf("Empresa");
  const idxTargetCargoText = contactosHeaders.indexOf("Cargo");
  
  // Find target write columns (the new ones at the end)
  const idxWriteIDEntidade = contactosHeaders.indexOf("ID_Entidade");
  const idxWriteIDCargo = contactosHeaders.indexOf("ID_Cargo");
  
  if (idxWriteIDEntidade === -1 || idxWriteIDCargo === -1) {
    SpreadsheetApp.getUi().alert("❌ Erro: Colunas 'ID_Entidade' ou 'ID_Cargo' não encontradas em DB-Contactos.");
    return;
  }

  // Arrays to hold the new IDs we are going to paste
  let newEntidadeIDs = [];
  let newCargoIDs = [];
  
  let matchCount = 0;

  // Loop through every contact (skipping header row)
  for (let i = 1; i < contactosData.length; i++) {
    let row = contactosData[i];
    let textEmpresa = String(row[idxTargetEmpresaText]).trim().toLowerCase();
    let textCargo = String(row[idxTargetCargoText]).trim().toLowerCase();
    
    // Lookup the IDs from our dictionaries (Returns "" if not found)
    let foundEntidadeID = mapClientes[textEmpresa] || ""; 
    let foundCargoID = mapCargos[textCargo] || "";
    
    // Push the results to our writing arrays
    newEntidadeIDs.push([foundEntidadeID]);
    newCargoIDs.push([foundCargoID]);
    
    if (foundEntidadeID !== "" || foundCargoID !== "") matchCount++;
  }

  // ==============================================================================
  // 4. BATCH WRITE TO THE SHEET
  // ==============================================================================
  
  // Paste the new IDs exactly into the designated columns, starting at Row 2
  if (newEntidadeIDs.length > 0) {
    sheetContactos.getRange(2, idxWriteIDEntidade + 1, newEntidadeIDs.length, 1).setValues(newEntidadeIDs);
    sheetContactos.getRange(2, idxWriteIDCargo + 1, newCargoIDs.length, 1).setValues(newCargoIDs);
  }
  
  // Since we are running this from the editor and might not have a UI context, 
  // we use Logger to ensure we see the result even if the alert fails.
  const successMsg = `✅ Sucesso! O script processou ${contactosData.length - 1} contactos e encontrou/preencheu IDs para ${matchCount} deles.`;
  Logger.log(successMsg);
  
  try {
    SpreadsheetApp.getUi().alert(successMsg);
  } catch (e) {
    // Ignore UI alert error if run directly from the editor without a bound document open
  }
}

/**
 * ==============================================================================
 * SCRIPT: DB-Projetos ID Backfill
 * PURPOSE: Maps Entities, Contacts, and Internal Staff to Relational IDs
 * ==============================================================================
 */

function runBackfillProjetos() {
  // 1. Load the Sheets explicitly by File ID
  const ss = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
  
  const sheetProjetos = ss.getSheetByName("DB-Projetos");
  const sheetClientes = ss.getSheetByName("DB-Clientes");
  const sheetContactos = ss.getSheetByName("DB-Contactos");
  const sheetColab = ss.getSheetByName("DB-Colaboradores");
  
  if (!sheetProjetos || !sheetClientes || !sheetContactos || !sheetColab) {
    SpreadsheetApp.getUi().alert("❌ Erro: Faltam sheets necessárias (Projetos, Clientes, Contactos ou Colaboradores).");
    return;
  }

  // ==============================================================================
  // 2. BUILD THE DICTIONARIES (Loading the Master Lists)
  // ==============================================================================
  
  // Helper function to build dictionaries quickly
  const buildDict = (sheet, idHeader, nameHeader) => {
    const data = sheet.getDataRange().getValues();
    const headers = data[0];
    const idxID = headers.indexOf(idHeader);
    const idxName = headers.indexOf(nameHeader);
    const map = {};
    
    if (idxID === -1 || idxName === -1) return map; // Fail silently if headers mismatch
    
    for (let i = 1; i < data.length; i++) {
      let id = data[i][idxID];
      let name = String(data[i][idxName]).trim().toLowerCase();
      if (id && name) map[name] = id;
    }
    return map;
  };

  // Build the 3 memory dictionaries based EXACTLY on your txt mapping headers
  const mapClientes = buildDict(sheetClientes, "ID_Cliente", "Nome Empresa"); 
  const mapContactos = buildDict(sheetContactos, "ID_Contacto", "Nome Completo"); 
  const mapColab = buildDict(sheetColab, "ID", "Nome Completo");

  // ==============================================================================
  // 3. SETUP COLUMN MAPPINGS
  // ==============================================================================
  
  const projetosRange = sheetProjetos.getDataRange();
  const projetosData = projetosRange.getValues();
  const projetosHeaders = projetosData[0];
  
  // This tells the script exactly which text column to read, and which new ID column to write to
  const colMappings = {
    // Entities
    "ID_Cliente_Final": { read: "Cliente", dict: mapClientes },
    "ID_Promotor_Empresa": { read: "Promotor", dict: mapClientes },
    "ID_Arquitetura_Empresa": { read: "Arquitetura", dict: mapClientes },
    "ID_Engenharia_Empresa": { read: "Engenharia", dict: mapClientes },
    "ID_Fiscalizacao_Empresa": { read: "Fiscalização", dict: mapClientes },
    
    // Contacts
    "ID_Promotor_Contacto": { read: "Contacto Promotor", dict: mapContactos },
    "ID_Arquiteto_Contacto": { read: "Arquiteto", dict: mapContactos },
    "ID_Engenheiro_Contacto": { read: "Engenheiro", dict: mapContactos },
    "ID_Fiscal_Contacto": { read: "Eng. Fiscal", dict: mapContactos },
    
    // Internal Staff
    "ID_Diretor_Obra": { read: "Director de Obra", dict: mapColab },
    "ID_Encarregado": { read: "Encarregado", dict: mapColab }
  };

  // Validate that you actually created all the new columns
  let missingColumns = [];
  let mapIndexes = []; 
  
  for (let writeHeader in colMappings) {
    let readHeader = colMappings[writeHeader].read;
    let dict = colMappings[writeHeader].dict;
    
    let idxWrite = projetosHeaders.indexOf(writeHeader);
    let idxRead = projetosHeaders.indexOf(readHeader);
    
    if (idxWrite === -1) {
      missingColumns.push(writeHeader);
    } else if (idxRead !== -1) {
      mapIndexes.push({ idxWrite: idxWrite, idxRead: idxRead, dict: dict, writeHeader: writeHeader });
    }
  }

  // STOP the script if you forgot to add a column!
  if (missingColumns.length > 0) {
    const errorMsg = "❌ Erro: As seguintes colunas não foram encontradas no fim de DB-Projetos:\n\n" + missingColumns.join("\n");
    Logger.log(errorMsg);
    try { SpreadsheetApp.getUi().alert(errorMsg); } catch (e) {}
    return;
  }

  // ==============================================================================
  // 4. PROCESS THE DATA IN MEMORY
  // ==============================================================================
  
  let outputData = {};
  for (let map of mapIndexes) {
    outputData[map.writeHeader] = []; // Initialize empty arrays for every column
  }
  
  let rowsUpdated = 0;

  for (let i = 1; i < projetosData.length; i++) {
    let rowMatched = false;
    
    // Check every mapping rule against this single row
    for (let map of mapIndexes) {
      let textValue = String(projetosData[i][map.idxRead]).trim().toLowerCase();
      let foundID = map.dict[textValue] || "";
      
      outputData[map.writeHeader].push([foundID]);
      
      if (foundID !== "") rowMatched = true;
    }
    
    if (rowMatched) rowsUpdated++;
  }

  // ==============================================================================
  // 5. BATCH WRITE (Lightning Fast)
  // ==============================================================================
  
  for (let map of mapIndexes) {
    let writeArray = outputData[map.writeHeader];
    if (writeArray.length > 0) {
      sheetProjetos.getRange(2, map.idxWrite + 1, writeArray.length, 1).setValues(writeArray);
    }
  }

  const successMsg = `✅ Sucesso Total! O script processou ${projetosData.length - 1} projetos.\nPreencheu IDs (parcial ou totalmente) em ${rowsUpdated} linhas.`;
  Logger.log(successMsg);
  
  try {
    SpreadsheetApp.getUi().alert(successMsg);
  } catch (e) {}
}

/**
 * ==============================================================================
 * SCRIPT: DB-Obras ID Backfill
 * PURPOSE: Maps execution job sites to their Parent Processo and HR Team
 * ==============================================================================
 */

function runBackfillObras() {
  // 1. Load the Sheets explicitly by File ID
  const ss = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
  
  const sheetObras = ss.getSheetByName("DB-Obras");
  const sheetProjetos = ss.getSheetByName("DB-Projetos");
  const sheetColab = ss.getSheetByName("DB-Colaboradores");
  
  if (!sheetObras || !sheetProjetos || !sheetColab) {
    SpreadsheetApp.getUi().alert("❌ Erro: Faltam sheets necessárias (Obras, Projetos, ou Colaboradores).");
    return;
  }

  // ==============================================================================
  // 2. BUILD THE DICTIONARIES
  // ==============================================================================
  
  const buildDict = (sheet, idHeader, nameHeader) => {
    const data = sheet.getDataRange().getValues();
    const headers = data[0];
    const idxID = headers.indexOf(idHeader);
    const idxName = headers.indexOf(nameHeader);
    const map = {};
    
    if (idxID === -1 || idxName === -1) return map;
    
    for (let i = 1; i < data.length; i++) {
      let id = data[i][idxID];
      let name = String(data[i][idxName]).trim().toLowerCase();
      if (id && name) map[name] = id;
    }
    return map;
  };

  // Build the Processos map
  // Note: Your DB-Projetos ID header is just "ID" according to your mapping file.
  const mapProjetos = buildDict(sheetProjetos, "ID", "Nome do Projeto"); 
  
  // Build the HR map
  const mapColab = buildDict(sheetColab, "ID", "Nome Completo");

  // ==============================================================================
  // 3. SETUP COLUMN MAPPINGS FOR DB-OBRAS
  // ==============================================================================
  
  const obrasRange = sheetObras.getDataRange();
  const obrasData = obrasRange.getValues();
  const obrasHeaders = obrasData[0];
  
  const colMappings = {
    // The Master Link
    "ID_Processo": { read: "Nome do Projeto", dict: mapProjetos },
    // The HR Link
    "ID_Encarregado_Obra": { read: "Encarregado", dict: mapColab }
  };

  let missingColumns = [];
  let mapIndexes = []; 
  
  for (let writeHeader in colMappings) {
    let readHeader = colMappings[writeHeader].read;
    let dict = colMappings[writeHeader].dict;
    
    let idxWrite = obrasHeaders.indexOf(writeHeader);
    let idxRead = obrasHeaders.indexOf(readHeader);
    
    if (idxWrite === -1) {
      missingColumns.push(writeHeader);
    } else if (idxRead !== -1) {
      mapIndexes.push({ idxWrite: idxWrite, idxRead: idxRead, dict: dict, writeHeader: writeHeader });
    }
  }

  // STOP the script if you forgot to add a column
  if (missingColumns.length > 0) {
    const errorMsg = "❌ Erro: As seguintes colunas não foram encontradas no fim de DB-Obras:\n\n" + missingColumns.join("\n");
    Logger.log(errorMsg);
    try { SpreadsheetApp.getUi().alert(errorMsg); } catch (e) {}
    return;
  }

  // ==============================================================================
  // 4. PROCESS THE DATA IN MEMORY
  // ==============================================================================
  
  let outputData = {};
  for (let map of mapIndexes) {
    outputData[map.writeHeader] = []; 
  }
  
  let rowsUpdated = 0;

  for (let i = 1; i < obrasData.length; i++) {
    let rowMatched = false;
    
    for (let map of mapIndexes) {
      let textValue = String(obrasData[i][map.idxRead]).trim().toLowerCase();
      let foundID = map.dict[textValue] || "";
      
      outputData[map.writeHeader].push([foundID]);
      
      if (foundID !== "") rowMatched = true;
    }
    
    if (rowMatched) rowsUpdated++;
  }

  // ==============================================================================
  // 5. BATCH WRITE TO TARGET SHEET
  // ==============================================================================
  
  for (let map of mapIndexes) {
    let writeArray = outputData[map.writeHeader];
    if (writeArray.length > 0) {
      sheetObras.getRange(2, map.idxWrite + 1, writeArray.length, 1).setValues(writeArray);
    }
  }

  const successMsg = `✅ Sucesso Total! O script processou ${obrasData.length - 1} Obras.\nEncontrou correspondências e preencheu IDs em ${rowsUpdated} linhas.`;
  Logger.log(successMsg);
  
  try {
    SpreadsheetApp.getUi().alert(successMsg);
  } catch (e) {}
}

/**
 * ==============================================================================
 * SCRIPT: DB-Propostas_Valores ID Backfill (Pillar 2)
 * PURPOSE: Maps Proposals to their Processo, Client, and Sales Rep
 * ==============================================================================
 */

function runBackfillPropostas() {
  // 1. Load the Sheets explicitly by File ID
  const ssCRM = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"); // For Master Dicts
  const ssFinance = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4"); // Target DB
  
  const sheetPropostas = ssFinance.getSheetByName("DB-Propostas_Valores");
  const sheetProjetos = ssCRM.getSheetByName("DB-Projetos");
  const sheetClientes = ssCRM.getSheetByName("DB-Clientes");
  const sheetColab = ssCRM.getSheetByName("DB-Colaboradores");
  
  if (!sheetPropostas || !sheetProjetos || !sheetClientes || !sheetColab) {
    SpreadsheetApp.getUi().alert("❌ Erro: Faltam sheets necessárias (Propostas, Projetos, Clientes ou Colab).");
    return;
  }

  // ==============================================================================
  // 2. BUILD THE DICTIONARIES
  // ==============================================================================
  
  const buildDict = (sheet, idHeader, nameHeader) => {
    const data = sheet.getDataRange().getValues();
    const headers = data[0];
    const idxID = headers.indexOf(idHeader);
    const idxName = headers.indexOf(nameHeader);
    const map = {};
    
    if (idxID === -1 || idxName === -1) return map;
    
    for (let i = 1; i < data.length; i++) {
      let id = data[i][idxID];
      let name = String(data[i][idxName]).trim().toLowerCase();
      if (id && name) map[name] = id;
    }
    return map;
  };

  const mapProjetos = buildDict(sheetProjetos, "ID", "Nome do Projeto"); 
  const mapClientes = buildDict(sheetClientes, "ID_Cliente", "Nome Empresa");
  const mapColab = buildDict(sheetColab, "ID", "Nome Completo");

  // ==============================================================================
  // 3. SETUP COLUMN MAPPINGS FOR DB-PROPOSTAS_VALORES
  // ==============================================================================
  
  const propRange = sheetPropostas.getDataRange();
  const propData = propRange.getValues();
  const propHeaders = propData[0];
  
  const colMappings = {
    "ID_Processo": { read: "Projeto", dict: mapProjetos },
    "ID_Cliente_Faturacao": { read: "Cliente", dict: mapClientes },
    "ID_Colaborador_Comercial": { read: "Comercial", dict: mapColab }
  };

  let missingColumns = [];
  let mapIndexes = []; 
  
  for (let writeHeader in colMappings) {
    let readHeader = colMappings[writeHeader].read;
    let dict = colMappings[writeHeader].dict;
    
    let idxWrite = propHeaders.indexOf(writeHeader);
    let idxRead = propHeaders.indexOf(readHeader);
    
    if (idxWrite === -1) {
      missingColumns.push(writeHeader);
    } else if (idxRead !== -1) {
      mapIndexes.push({ idxWrite: idxWrite, idxRead: idxRead, dict: dict, writeHeader: writeHeader });
    }
  }

  // STOP the script if you forgot to add a column
  if (missingColumns.length > 0) {
    const errorMsg = "❌ Erro: As seguintes colunas não foram encontradas no fim de DB-Propostas_Valores:\n\n" + missingColumns.join("\n");
    Logger.log(errorMsg);
    try { SpreadsheetApp.getUi().alert(errorMsg); } catch (e) {}
    return;
  }

  // ==============================================================================
  // 4. PROCESS THE DATA IN MEMORY
  // ==============================================================================
  
  let outputData = {};
  for (let map of mapIndexes) {
    outputData[map.writeHeader] = []; 
  }
  
  let rowsUpdated = 0;

  for (let i = 1; i < propData.length; i++) {
    let rowMatched = false;
    
    for (let map of mapIndexes) {
      let textValue = String(propData[i][map.idxRead]).trim().toLowerCase();
      let foundID = map.dict[textValue] || "";
      
      outputData[map.writeHeader].push([foundID]);
      
      if (foundID !== "") rowMatched = true;
    }
    
    if (rowMatched) rowsUpdated++;
  }

  // ==============================================================================
  // 5. BATCH WRITE TO TARGET SHEET
  // ==============================================================================
  
  for (let map of mapIndexes) {
    let writeArray = outputData[map.writeHeader];
    if (writeArray.length > 0) {
      sheetPropostas.getRange(2, map.idxWrite + 1, writeArray.length, 1).setValues(writeArray);
    }
  }

  const successMsg = `✅ Sucesso Total! O script processou ${propData.length - 1} Propostas.\nEncontrou correspondências e preencheu IDs em ${rowsUpdated} linhas.`;
  Logger.log(successMsg);
  
  try {
    SpreadsheetApp.getUi().alert(successMsg);
  } catch (e) {}
}

/**
 * ==============================================================================
 * SCRIPT: DB-Orcamentos_Valores ID Backfill
 * PURPOSE: Maps Technical Quotes to their Master Processo and Engineer
 * ==============================================================================
 */

function runBackfillOrcamentos() {
  // 1. Load the Sheets explicitly by File ID
  const ssCRM = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"); // CRM Master
  const ssFinance = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4"); // Finance Master
  
  const sheetOrcamentos = ssFinance.getSheetByName("DB-Orcamentos_Valores");
  const sheetProjetos = ssCRM.getSheetByName("DB-Projetos");
  const sheetColab = ssCRM.getSheetByName("DB-Colaboradores");
  
  if (!sheetOrcamentos || !sheetProjetos || !sheetColab) {
    SpreadsheetApp.getUi().alert("❌ Erro: Faltam sheets (Orcamentos, Projetos, ou Colaboradores).");
    return;
  }

  // ==============================================================================
  // 2. BUILD THE DICTIONARIES
  // ==============================================================================
  
  const buildDict = (sheet, idHeader, nameHeader) => {
    const data = sheet.getDataRange().getValues();
    const headers = data[0];
    const idxID = headers.indexOf(idHeader);
    const idxName = headers.indexOf(nameHeader);
    const map = {};
    
    if (idxID === -1 || idxName === -1) return map;
    
    for (let i = 1; i < data.length; i++) {
      let id = data[i][idxID];
      let name = String(data[i][idxName]).trim().toLowerCase();
      if (id && name) map[name] = id;
    }
    return map;
  };

  const mapProjetos = buildDict(sheetProjetos, "ID", "Nome do Projeto"); 
  const mapColab = buildDict(sheetColab, "ID", "Nome Completo");

  // ==============================================================================
  // 3. SETUP COLUMN MAPPINGS FOR DB-ORCAMENTOS_VALORES
  // ==============================================================================
  
  const orcRange = sheetOrcamentos.getDataRange();
  const orcData = orcRange.getValues();
  const orcHeaders = orcData[0];
  
  const colMappings = {
    "ID_Processo_Limpo": { read: "Project", dict: mapProjetos },
    "ID_Colaborador_Criador": { read: "Criado por", dict: mapColab }
  };

  let missingColumns = [];
  let mapIndexes = []; 
  
  for (let writeHeader in colMappings) {
    let readHeader = colMappings[writeHeader].read;
    let dict = colMappings[writeHeader].dict;
    
    let idxWrite = orcHeaders.indexOf(writeHeader);
    let idxRead = orcHeaders.indexOf(readHeader);
    
    if (idxWrite === -1) {
      missingColumns.push(writeHeader);
    } else if (idxRead !== -1) {
      mapIndexes.push({ idxWrite: idxWrite, idxRead: idxRead, dict: dict, writeHeader: writeHeader });
    }
  }

  if (missingColumns.length > 0) {
    const errorMsg = "❌ Erro: As seguintes colunas não foram encontradas em DB-Orcamentos_Valores:\n" + missingColumns.join("\n");
    Logger.log(errorMsg);
    try { SpreadsheetApp.getUi().alert(errorMsg); } catch (e) {}
    return;
  }

  // ==============================================================================
  // 4. PROCESS THE DATA IN MEMORY
  // ==============================================================================
  
  let outputData = {};
  for (let map of mapIndexes) {
    outputData[map.writeHeader] = []; 
  }
  
  let rowsUpdated = 0;

  for (let i = 1; i < orcData.length; i++) {
    let rowMatched = false;
    
    for (let map of mapIndexes) {
      let textValue = String(orcData[i][map.idxRead]).trim().toLowerCase();
      let foundID = map.dict[textValue] || "";
      
      outputData[map.writeHeader].push([foundID]);
      
      if (foundID !== "") rowMatched = true;
    }
    
    if (rowMatched) rowsUpdated++;
  }

  // ==============================================================================
  // 5. BATCH WRITE TO TARGET SHEET
  // ==============================================================================
  
  for (let map of mapIndexes) {
    let writeArray = outputData[map.writeHeader];
    if (writeArray.length > 0) {
      sheetOrcamentos.getRange(2, map.idxWrite + 1, writeArray.length, 1).setValues(writeArray);
    }
  }

  const successMsg = `✅ Sucesso Total! O script processou ${orcData.length - 1} Orçamentos.\nEncontrou correspondências e preencheu IDs em ${rowsUpdated} linhas.`;
  Logger.log(successMsg);
  
  try {
    SpreadsheetApp.getUi().alert(successMsg);
  } catch (e) {}
}

/**
 * ==============================================================================
 * SCRIPT: The Engineering Bridge
 * PURPOSE: Maps execution tasks and quote lines to Pillar 3 Master Activities
 * ==============================================================================
 */

function runBackfillEngineering() {
  // 1. Load the Sheets explicitly by File ID
  const ssCRM = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"); // Target DBs
  const ssEng = SpreadsheetApp.openById("1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0"); // Master Dict
  
  const sheetAtivMaster = ssEng.getSheetByName("DB_Atividades_Master");
  const sheetItens = ssCRM.getSheetByName("DB-Itens_Obra");
  const sheetOrcLinhas = ssCRM.getSheetByName("DB-Orcamentos_Linhas");
  
  if (!sheetAtivMaster || !sheetItens || !sheetOrcLinhas) {
    SpreadsheetApp.getUi().alert("❌ Erro: Faltam sheets necessárias (Atividades_Master, Itens_Obra, ou Orcamentos_Linhas).");
    return;
  }

  // ==============================================================================
  // 2. BUILD THE MASTER DICTIONARY
  // ==============================================================================
  
  const masterData = sheetAtivMaster.getDataRange().getValues();
  const masterHeaders = masterData[0];
  
  const idxID = masterHeaders.indexOf("Codigo"); 
  const idxName = masterHeaders.indexOf("Activity");
  
  if (idxID === -1 || idxName === -1) {
    SpreadsheetApp.getUi().alert("❌ Erro: Colunas 'Codigo' ou 'Activity' não encontradas em DB_Atividades_Master.");
    return;
  }
  
  const mapActivities = {};
  for (let i = 1; i < masterData.length; i++) {
    let id = masterData[i][idxID];
    let name = String(masterData[i][idxName]).trim().toLowerCase();
    if (id && name) mapActivities[name] = id;
  }

  // ==============================================================================
  // 3. HELPER FUNCTION TO PROCESS A SHEET
  // ==============================================================================
  
  const processSheet = (sheet, readHeaderStr, writeHeaderStr, mapDict) => {
    const range = sheet.getDataRange();
    const data = range.getValues();
    const headers = data[0];
    
    const idxRead = headers.indexOf(readHeaderStr);
    const idxWrite = headers.indexOf(writeHeaderStr);
    
    if (idxRead === -1 || idxWrite === -1) {
      return { success: false, error: `Colunas em falta na sheet ${sheet.getName()}.` };
    }
    
    let outputData = [];
    let matchCount = 0;
    
    for (let i = 1; i < data.length; i++) {
      let textValue = String(data[i][idxRead]).trim().toLowerCase();
      let foundID = mapDict[textValue] || "";
      
      outputData.push([foundID]);
      
      if (foundID !== "") matchCount++;
    }
    
    if (outputData.length > 0) {
      sheet.getRange(2, idxWrite + 1, outputData.length, 1).setValues(outputData);
    }
    
    return { success: true, processed: data.length - 1, matched: matchCount };
  };

  // ==============================================================================
  // 4. EXECUTE ON BOTH TARGET SHEETS
  // ==============================================================================
  
  // Process DB-Itens_Obra (Reads 'Atividade')
  let resultItens = processSheet(sheetItens, "Atividade", "ID_Atividade", mapActivities);
  
  // Process DB-Orcamentos_Linhas (Reads 'Activity')
  let resultOrcLinhas = processSheet(sheetOrcLinhas, "Activity", "ID_Atividade", mapActivities);
  
  // ==============================================================================
  // 5. REPORT RESULTS
  // ==============================================================================
  
  let finalMsg = "✅ Sucesso do Engineering Bridge!\n\n";
  
  if (resultItens.success) {
    finalMsg += `🛠️ DB-Itens_Obra: ${resultItens.matched} correspondências em ${resultItens.processed} linhas.\n`;
  } else {
    finalMsg += `❌ DB-Itens_Obra: Falhou - ${resultItens.error}\n`;
  }
  
  if (resultOrcLinhas.success) {
    finalMsg += `📄 DB-Orcamentos_Linhas: ${resultOrcLinhas.matched} correspondências em ${resultOrcLinhas.processed} linhas.\n`;
  } else {
    finalMsg += `❌ DB-Orcamentos_Linhas: Falhou - ${resultOrcLinhas.error}\n`;
  }

  Logger.log(finalMsg);
  try { SpreadsheetApp.getUi().alert(finalMsg); } catch (e) {}
}

/**
 * ==============================================================================
 * SCRIPT: Primary Key (UUID) Generator
 * PURPOSE: Fills empty ID columns with unique relational keys
 * ==============================================================================
 */

function runGenerateUUIDs() {
  // 1. Load the CRM Sheet explicitly by File ID
  const ssCRM = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
  
  // ==============================================================================
  // 2. HELPER FUNCTION TO GENERATE IDS
  // ==============================================================================
  const generateForSheet = (sheetName, idColumnHeader, prefix) => {
    const sheet = ssCRM.getSheetByName(sheetName);
    if (!sheet) return `❌ Sheet ${sheetName} não encontrada.`;
    
    const range = sheet.getDataRange();
    const data = range.getValues();
    const headers = data[0];
    const idxID = headers.indexOf(idColumnHeader);
    
    if (idxID === -1) return `❌ Coluna '${idColumnHeader}' não encontrada em ${sheetName}.`;
    
    let writeData = [];
    let generatedCount = 0;
    
    // Loop through rows (skipping header)
    for (let i = 1; i < data.length; i++) {
      let currentID = String(data[i][idxID]).trim();
      
      if (currentID === "") {
        // Generate a random short UUID (e.g., A1B2C3D)
        let shortHash = Utilities.getUuid().split('-')[0].toUpperCase();
        let newID = `${prefix}${shortHash}`;
        writeData.push([newID]);
        generatedCount++;
      } else {
        // If it already has an ID, keep it
        writeData.push([currentID]);
      }
    }
    
    // Batch write back to the specific column
    if (generatedCount > 0) {
      sheet.getRange(2, idxID + 1, writeData.length, 1).setValues(writeData);
    }
    
    return `✅ ${sheetName}: ${generatedCount} novos IDs gerados com sucesso.`;
  };

  // ==============================================================================
  // 3. EXECUTE FOR OUR TARGET TABLES
  // ==============================================================================
  
  let msg1 = generateForSheet("DB-Itens_Obra", "ID_Item_Obra", "ITM-");
  let msg2 = generateForSheet("DB-Orcamentos_Linhas", "ID_Linha_Orcamento", "LIN-");
  
  let finalMsg = "🏁 Geração de Chaves Primárias Concluída!\n\n" + msg1 + "\n" + msg2;
  
  Logger.log(finalMsg);
  try { SpreadsheetApp.getUi().alert(finalMsg); } catch (e) {}
}

/**
 * ==============================================================================
 * SCRIPT: DB_Recipes ID Backfill (BOM Mapping - ZERO DESTRUCTION)
 * PURPOSE: Appends relational System_IDs without touching legacy code dependencies
 * ==============================================================================
 */

function runBackfillRecipesSafe() {
  const ssEng = SpreadsheetApp.openById("1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
  
  const sheetMasterAct = ssEng.getSheetByName("DB_Atividades_Master");
  const sheetRecipes = ssEng.getSheetByName("DB_Recipes");
  
  if (!sheetMasterAct || !sheetRecipes) {
    SpreadsheetApp.getUi().alert("❌ Erro: Faltam sheets (Atividades_Master ou Recipes).");
    return;
  }

  // ==============================================================================
  // 1. BUILD THE MASTER ACTIVITY DICTIONARY (Mapping Codigo -> System_ID)
  // ==============================================================================
  
  const masterData = sheetMasterAct.getDataRange().getValues();
  const masterHeaders = masterData[0];
  
  const idxMasterCod = masterHeaders.indexOf("Codigo");
  const idxMasterSysID = masterHeaders.indexOf("System_ID");
  
  const mapActivities = {};
  for (let i = 1; i < masterData.length; i++) {
    let cod = String(masterData[i][idxMasterCod]).trim();
    let sysID = masterData[i][idxMasterSysID];
    if (cod && sysID) mapActivities[cod] = sysID;
  }

  // ==============================================================================
  // 2. PROCESS DB_RECIPES
  // ==============================================================================
  
  const recipesRange = sheetRecipes.getDataRange();
  const recipesData = recipesRange.getValues();
  const recipesHeaders = recipesData[0];
  
  // Reads from the legacy column, writes to the brand new column
  const idxReadCod = recipesHeaders.indexOf("Activity ID");
  const idxWriteSysID = recipesHeaders.indexOf("System_ID");
  
  if (idxReadCod === -1 || idxWriteSysID === -1) {
    SpreadsheetApp.getUi().alert("❌ Erro: Certifique-se que a coluna 'System_ID' foi criada no fim da tabela.");
    return;
  }
  
  let newSysIDs = [];
  let matchCount = 0;
  
  for (let i = 1; i < recipesData.length; i++) {
    let codVal = String(recipesData[i][idxReadCod]).trim();
    let foundSysID = mapActivities[codVal] || ""; 
    
    newSysIDs.push([foundSysID]);
    if (foundSysID) matchCount++;
  }

  // ==============================================================================
  // 3. BATCH WRITE (Only touches the new column)
  // ==============================================================================
  
  if (newSysIDs.length > 0) {
    sheetRecipes.getRange(2, idxWriteSysID + 1, newSysIDs.length, 1).setValues(newSysIDs);
  }

  const successMsg = `✅ Sucesso Seguro! Processadas ${recipesData.length - 1} linhas na DB_Recipes.\nEncontrou e preencheu o System_ID (ACT-xxx) em ${matchCount} linhas.`;
  Logger.log(successMsg);
  
  try { SpreadsheetApp.getUi().alert(successMsg); } catch (e) {}
}

function generateMissingColaboradorIDs() {
  const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
  const sheet = ss.getSheetByName("DB-Colaboradores");
  if (!sheet) return;

  const data = sheet.getDataRange().getValues();
  let maxId = 0;

  // Find the highest existing COL- ID
  for (let i = 1; i < data.length; i++) {
     let currentIdStr = String(data[i][0]).trim();
     if (currentIdStr.startsWith("COL-")) {
         let num = parseInt(currentIdStr.replace("COL-", ""));
         if (!isNaN(num) && num > maxId) maxId = num;
     }
  }

  let updates = 0;
  // Assign new IDs to empty rows
  for (let i = 1; i < data.length; i++) {
     let idCell = String(data[i][0]).trim();
     let nameCell = String(data[i][1]).trim();

     if (nameCell !== "" && idCell === "") {
         maxId++;
         let newId = "COL-" + String(maxId).padStart(3, '0');
         sheet.getRange(i + 1, 1).setValue(newId);
         updates++;
     }
  }
  Logger.log(updates + " IDs gerados com sucesso!");
}

function runProcessFolderMigrationBot() {
  const SOURCE_ROOT_ID = "10oRNGSAxFDuKbLZT49opFCOj086TAPgT"; // 01.01 - Clientes
  const DEST_ROOT_ID = "1DXrLQsa3S_HowyIoGZddcjGTMqEDzScU";   // 01.04 - Processos
  
  const sourceRoot = DriveApp.getFolderById(SOURCE_ROOT_ID);
  const destRoot = DriveApp.getFolderById(DEST_ROOT_ID);
  
  // Step 1: Get all Client folders (e.g., "000 - Interno", "001 - Client")
  const clientFolders = sourceRoot.getFolders();
  
  while (clientFolders.hasNext()) {
    const clientFolder = clientFolders.next();
    
    // Step 2: Look inside the Client folder for Process folders (e.g., "Miguel Angelo")
    const potentialProcessFolders = clientFolder.getFolders();
    
    while (potentialProcessFolders.hasNext()) {
      const processFolder = potentialProcessFolders.next();
      
      // Step 3: Verify if this is actually a Process folder by checking its subfolders
      const subFolders = processFolder.getFolders();
      let isProcessFolder = false;
      
      while (subFolders.hasNext()) {
        const subName = subFolders.next().getName();
        if (subName === "01_Propostas_Comerciais" || subName === "02_Plantas_e_Medicoes" || subName === "03_Fotos_Terreno" || subName === "04_Autos_e_Termos_Entrega") {
          isProcessFolder = true;
          break; // We found at least one of the standard folders, it's a match!
        }
      }
      
      // Step 4: If verified, move it to the master Processos folder
      if (isProcessFolder) {
        processFolder.moveTo(destRoot);
      }
    }
    
    // Step 5: The Cleanup! If the old Client folder is now completely empty, trash it.
    // This will wipe out all those duplicate "000 - Interno" ghosts.
    if (!clientFolder.getFolders().hasNext() && !clientFolder.getFiles().hasNext()) {
      clientFolder.setTrashed(true);
    }
  }
}