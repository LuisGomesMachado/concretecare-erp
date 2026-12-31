function removeOrphansHardcoded() {
  const ssPipeline = SpreadsheetApp.openById(typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
  const pipeSheet = ssPipeline.getSheetByName("Pipeline");
  const data = pipeSheet.getDataRange().getValues();
  
  const orphanedPcs = [
    "pc-25211", "pc-25192", "pc-25180", "pc-25174", 
    "pc-25213", "pc-26321", "pc-25157", "pc-25195", "pc-26347", "pc-25176"
  ];
  
  let changed = 0;
  for (let i = 1; i < data.length; i++) {
    let rawEstado = String(data[i][8]).trim();
    if (rawEstado === "Adjudicadas" || rawEstado === "Ganha") {
        let pcBase = String(data[i][4]).split(" - ")[0].trim().toLowerCase();
        let projName = String(data[i][5]).trim().toLowerCase();
        
        let isOrphan = orphanedPcs.some(o => pcBase.includes(o));
        let isBadProj = projName.includes("lote 38") || projName.includes("aparthotel") || 
                        projName.includes("condominio carcavelos") || projName.includes("piscina moradia") || 
                        projName.includes("fabrica medicamentos") || projName.includes("piscinas são jacinto") ||
                        projName.includes("são jacinto") || projName.includes("legacy");
                        
        if (isOrphan || isBadProj) {
          pipeSheet.getRange(i + 1, 9).setValue("Concluída");
          changed++;
        }
    }
  }
  return "Alterou " + changed + " linhas.";
}
