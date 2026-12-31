function getSyncStatus() {
  const crmSs = SpreadsheetApp.openById("1p6y-e44T8X78wGIfK7eJqYk4zRlyLqJ9e5Qz4BssF-8");
  const obrasSheet = crmSs.getSheetByName("DB-Obras");
  const obrasData = obrasSheet.getDataRange().getValues();
  
  const pipeSs = SpreadsheetApp.openById("1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
  const pipeSheet = pipeSs.getSheetByName("Pipeline");
  const pipeData = pipeSheet.getDataRange().getValues();

  let adminAdjudicadas = [];
  let inProdPcs = new Set();
  
  for(let i=1; i<obrasData.length; i++) {
      let pcFull = String(obrasData[i][4]).trim();
      let pcBase = pcFull.split(" - ")[0].trim();
      let obraNo = String(obrasData[i][5]).trim();
      let fallbackPc = obraNo ? obraNo.replace(/OBR(A?)-/i, "PC-").trim() : "";
      let estado = String(obrasData[i][20]).trim().toLowerCase(); 
      
      if (estado === "adjudicadas" || estado === "adjudicada") {
          adminAdjudicadas.push((pcBase || fallbackPc || "NO_PC") + " | " + String(obrasData[i][3]).trim());
      } else if (estado && estado !== "auto inicial" && estado !== "por planear") {
          if (pcBase) inProdPcs.add(pcBase);
          if (fallbackPc) inProdPcs.add(fallbackPc);
      }
  }

  let comercialRaw = [];
  let comercialFiltered = [];

  for(let i=1; i<pipeData.length; i++) {
      let pc = String(pipeData[i][4]).trim();
      let projRaw = String(pipeData[i][5]).trim();
      let estado = String(pipeData[i][8]).trim().toLowerCase(); 
      
      if (estado === "adjudicadas" || estado === "ganha") {
          comercialRaw.push(pc + " | " + projRaw);
          if (!inProdPcs.has(pc)) {
              comercialFiltered.push(pc + " | " + projRaw);
          }
      }
  }
  
  let sheet = crmSs.getSheetByName("DEBUG_LOG");
  if (!sheet) sheet = crmSs.insertSheet("DEBUG_LOG");
  sheet.clear();
  sheet.appendRow(["ADMIN ADJUDICADAS (" + adminAdjudicadas.length + ")"]);
  adminAdjudicadas.forEach(x => sheet.appendRow([x]));
  sheet.appendRow([]);
  sheet.appendRow(["COMERCIAL RAW ADJUDICADAS (" + comercialRaw.length + ")"]);
  comercialRaw.forEach(x => sheet.appendRow([x]));
  sheet.appendRow([]);
  sheet.appendRow(["COMERCIAL DISPLAYED ADJUDICADAS (" + comercialFiltered.length + ")"]);
  comercialFiltered.forEach(x => sheet.appendRow([x]));
}
