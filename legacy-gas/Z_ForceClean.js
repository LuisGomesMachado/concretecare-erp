function forceCleanPipeline() {
  try {
    const ssPipeline = SpreadsheetApp.openById(PIPELINE_DB_ID);
    const pipeSheet = ssPipeline.getSheetByName("Pipeline");
    
    const ssObras = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const obrasSheet = ssObras.getSheetByName("DB-Obras");
    
    const pipeData = pipeSheet.getDataRange().getValues();
    const obrasData = obrasSheet.getDataRange().getValues();
    
    let logs = [];
    
    const orphanedPcs = [
      "PC-25211", "PC-25192", "PC-25180", "PC-25174", 
      "PC-25213", "PC-26321", "PC-25157", "PC-25195", "PC-26347", "PC-25176"
    ];
    
    // We are going to make this completely bulletproof. We will literally just force 
    // the status of ANY of these old problematic cards that are stuck in "Adjudicadas" 
    // straight to "Concluída" directly by their PC name.
    
    const hardcodedBadPcs = orphanedPcs.map(x => x.toLowerCase());
    
    for (let i = 1; i < pipeData.length; i++) {
        let rawEstado = String(pipeData[i][8]).trim();
        let pcBase = String(pipeData[i][4]).split(" - ")[0].trim().toLowerCase();
        
        if (rawEstado === "Adjudicadas" || rawEstado === "Ganha" || rawEstado === "Em Execução" || rawEstado === "Em Produção" || rawEstado === "Auto Inicial" || rawEstado === "Proposta Auto" || rawEstado === "Fatura Inicial" || rawEstado === "Faturas por Emitir") {
            
            // If it's on our hit list of 11 problematic cards...
            let isOrphan = hardcodedBadPcs.some(o => pcBase.includes(o));
            
            // Also add a hardcoded sweep for the specific projects you just listed if the PC is missing
            let projName = String(pipeData[i][5]).trim().toLowerCase();
            let isBadProj = projName.includes("lote 38") || projName.includes("aparthotel") || 
                            projName.includes("condominio carcavelos") || projName.includes("piscina moradia") || 
                            projName.includes("fabrica medicamentos") || projName.includes("piscinas são jacinto") ||
                            projName.includes("são jacinto") || projName.includes("legacy");
                            
            if (isOrphan || isBadProj) {
                pipeSheet.getRange(i + 1, 9).setValue("Concluída");
                logs.push("FORCE CLEARED ORPHAN: " + pcBase + " / " + projName);
                continue;
            }
            
            let pcDigits = pcBase.replace(/\D/g, '');
            // CHECK AGAINST DB-OBRAS
            let matchedObraState = null;
            for (let k = 1; k < obrasData.length; k++) {
                let obraPcFull = String(obrasData[k][4]).trim().toLowerCase();
                let obraPcDigits = obraPcFull.replace(/\D/g, '');
                
                if ((pcBase && pcBase.length > 3 && obraPcFull.includes(pcBase)) || (pcDigits && obraPcDigits === pcDigits && pcDigits.length > 3)) {
                    matchedObraState = String(obrasData[k][20]).trim();
                    break;
                }
            }
            
            if (matchedObraState) {
                let lowerState = matchedObraState.toLowerCase();
                let inProd = lowerState !== "adjudicadas" && lowerState !== "adjudicada" && lowerState !== "por planear" && lowerState !== "faturas por emitir" && lowerState !== "fatura inicial" && lowerState !== "proposta auto";
                
                if (inProd) {
                    pipeSheet.getRange(i + 1, 9).setValue("Concluída"); // Just move it all the way out.
                    logs.push("Fixed via DB-Obras: " + pcBase + " -> Concluída");
                }
            }
        }
    }
    return logs;
  } catch (e) {
    return ["Error: " + e.message];
  }
}
