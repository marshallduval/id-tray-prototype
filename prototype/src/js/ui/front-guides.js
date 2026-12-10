// Per-issuer and generic front-of-card inspection guidance.

export function renderFrontGuide(facts) {
  const isWA = facts.issuerAbbr === "WA" || (facts.issuer && facts.issuer.indexOf("Washington") !== -1);
  if (isWA) {
    return '<details open class="front-guide">' +
      '<summary>Washington ID Front-Check Guide</summary>' +
      '<ul>' +
      '<li>Compare the exact card type and design with the Washington DOL design guide. Markings vary by card type and design era; a star or its absence alone is not a counterfeit finding.</li>' +
      '<li>Use issuer-published design examples for comparison. This tool does not verify physical features, material, or card authenticity.</li>' +
      '</ul>' +
      '<p class="note guide-source">Full guide: <code>guides/WA_FRONT_CHECK.md</code> · Issuer: <a href="https://dol.wa.gov/driver-licenses-and-permits/driver-license-designs" target="_blank" rel="noopener">WA DOL Design Guide</a></p>' +
      '</details>';
  }
  return '<details class="front-guide front-guide-generic">' +
    '<summary>Issuer-specific front-check guidance</summary>' +
    '<ul>' +
    '<li>Physical features differ by issuer, card type, and design era. Use the issuing authority’s documented examples rather than generic material, sound, UV, or magnification rules.</li>' +
    '<li>A feature mismatch should prompt comparison with an authoritative issuer reference; this prototype cannot authenticate the physical card.</li>' +
    '</ul>' +
    '</details>';
}
