// Evidence level (project/EVIDENCE_STANDARD.md) and overall verdict mapping.

// B0 unreadable; B1 readable, known issuer; B2 self-consistent (no look-closer); B3 design structure matches a graded record;
// B4 issuer signature verified. A look-closer or incomplete check stops the climb at B1.
export function evidenceLevel(result, iins) {
  const c = result.checks;
  const p = result.parsed;
  if (!p || !p.header) return { level: "B0", text: "Barcode not read" };
  const knownIssuer = (result.facts && typeof result.facts.knownIssuer === "boolean")
    ? result.facts.knownIssuer
    : Boolean(iins && iins[p.header.iin]);
  if (!knownIssuer) return { level: "B0", text: "Issuer not known" };
  const look = c.some(x => x.level === "LOOK");
  if (look) return { level: "B1", text: "Readable, known issuer; something needs a closer look" };
  const cant = c.some(x => x.level === "CANT");
  if (cant) return { level: "B1", text: "Readable, known issuer; one or more checks could not be completed" };
  const signed = c.some(x => x.level === "OK" && x.what === "California signature: valid");
  if (signed) return { level: "B4", text: "Issuer signature verified (data unaltered; does not prove the card or the person)" };
  if (result.facts && result.facts.era && result.facts.era.structural) {
    return { level: "B3", text: "Matches a recorded design" };
  }
  return { level: "B2", text: "Self-consistent by AAMVA rules; design not confirmed by data" };
}

export function verdict(result) {
  if (result.checks.some(c => c.level === "LOOK")) return "LOOK CLOSER";
  if (result.checks.some(c => c.level === "CANT")) return "COULD NOT CHECK";
  return "PASS";
}
