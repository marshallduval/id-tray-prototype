// Design era matching against the open dataset (data/design_eras.csv).

// Find the design rows for an issuer, card kind (licence or ID) and issue date. Dates may be YYYY, YYYY-MM or YYYY-MM-DD.
// status: "match" (one or more rows cover the date), "gap" (issuer has rows, none covers it), "none" (no rows for issuer).
export function matchEra(eras, abbr, isLicence, issued) {
  const mine = (eras || []).filter(e =>
    e.issuer_abbr === abbr && (isLicence ? /licen/.test(e.card_type) : !/licen/.test(e.card_type))
  );
  if (!mine.length || !issued) return { status: "none", rows: [] };
  const lo = s => {
    if (!s) return null;
    const p = s.split("-");
    return Date.UTC(+p[0], p[1] ? +p[1] - 1 : 0, p[2] ? +p[2] : 1);
  };
  const hi = s => {
    if (!s) return Infinity;
    const p = s.split("-");
    return p[2] ? Date.UTC(+p[0], +p[1] - 1, +p[2]) : p[1] ? Date.UTC(+p[0], +p[1], 0) : Date.UTC(+p[0], 11, 31);
  };
  const t = issued.getTime();
  const hit = mine.filter(e => {
    const a = lo(e.first_issue);
    return a !== null && a <= t && t <= hi(e.last_issue);
  });
  return hit.length ? { status: "match", rows: hit } : { status: "gap", rows: [] };
}
