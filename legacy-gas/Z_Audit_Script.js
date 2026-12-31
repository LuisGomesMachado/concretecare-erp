function auditAdjudicadas() {
  const pipeSs = SpreadsheetApp.openById("1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
  const pipeSheet = pipeSs.getSheetByName("Pipeline");
  const pipeData = pipeSheet.getDataRange().getValues();
  
  const crmSs = SpreadsheetApp.openById("1p6y-e44T8X78wGIfK7eJqYk4zRlyLqJ9e5Qz4BssF-8");
  const obrasSheet = crmSs.getSheetByName("DB-Obras");
  const obrasData = obrasSheet.getDataRange().getValues();
  
  let obrasPcs = new Set();
  for (let i = 1; i < obrasData.length; i++) {
    let ref = String(obrasData[i][4]).trim(); // Col E is PC
    if (ref) obrasPcs.add(ref);
  }
  
  let missingCards = [];
  for (let i = 1; i < pipeData.length; i++) {
    let status = String(pipeData[i][8]).trim(); // Col I
    let pc = String(pipeData[i][4]).trim(); // Col E
    let projectName = String(pipeData[i][5]).trim(); // Col F
    
    if (status === "Adjudicadas" || status === "Ganha") {
      if (!obrasPcs.has(pc)) {
        missingCards.push({row: i + 1, pc: pc, project: projectName});
      }
    }
  }
  
  console.log("Missing Cards: " + JSON.stringify(missingCards));
  return missingCards;
}
