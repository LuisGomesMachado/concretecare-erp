function syncObrasToPipeline() {
  const dbObrasId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "1p6y-e44T8X78wGIfK7eJqYk4zRlyLqJ9e5Qz4BssF-8";
  const pipelineId = typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";

  const dbObras = SpreadsheetApp.openById(dbObrasId);
  const sheetObras = dbObras.getSheetByName("DB-Obras");
  
  const pipeSs = SpreadsheetApp.openById(pipelineId);
  const pipeSheet = pipeSs.getSheetByName("Pipeline");
  
  if (!sheetObras || !pipeSheet) return "Missing sheets";
  
  const obrasData = sheetObras.getDataRange().getValues();
  const pipeData = pipeSheet.getDataRange().getValues();
  
  let count = 0;
  
  for (let i = 1; i < pipeData.length; i++) {
    let pipePc = String(pipeData[i][4]).trim().toLowerCase();
    let pipeName = String(pipeData[i][5]).trim().toLowerCase();
    if (!pipePc && !pipeName) continue;
    
    // Find matching obra
    let matchEstado = null;
    for (let j = 1; j < obrasData.length; j++) {
      let obraPc = String(obrasData[j][4]).trim().toLowerCase();
      let obraName = String(obrasData[j][3]).trim().toLowerCase();
      
      if ((pipePc && obraPc && obraPc.includes(pipePc)) || (pipeName && obraName && obraName.includes(pipeName))) {
         matchEstado = String(obrasData[j][20]).trim();
         break; // Found match
      }
    }
    
    if (matchEstado) {
      // Map states
      if (matchEstado === "Terminada" || matchEstado === "Concluída") {
          pipeSheet.getRange(i + 1, 9).setValue("Concluída");
          count++;
      } else if (matchEstado === "Em Execução") {
          pipeSheet.getRange(i + 1, 9).setValue("Em Execução");
          count++;
      } else if (matchEstado === "Auto Inicial" || matchEstado === "Em Produção" || matchEstado === "Enviado a Produção") {
          pipeSheet.getRange(i + 1, 9).setValue("Em Produção");
          count++;
      } else if (matchEstado === "Por Planear") {
          pipeSheet.getRange(i + 1, 9).setValue("Adjudicadas");
          count++;
      }
    }
  }
  return "Synced " + count + " cards!";
}
