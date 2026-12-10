// Made-up test data. Fictional people and numbers. Not copied from any card.

const LF = "\n";
const RS = "\u001e";
const CR = "\r";

export function sample(iin, ver, jv, subtype, fields) {
  const body = subtype + fields.join(LF) + CR;
  return "@" + LF + RS + CR + "ANSI " + iin + ver + jv + "01" + subtype + "0031" + ("0000" + body.length).slice(-4) + body;
}

export const SAMPLES = {
  good: sample("636045", "10", "00", "DL", [
    "DAQWDLTEST0000X1", "DCSSAMPLE", "DACTESTCARD", "DADNONE", "DBB01151990", "DBD03012026", "DBA01152034",
    "DBC9", "DAYBRO", "DAU068 in", "DAG123 EXAMPLE ST", "DAISPRINGFIELD", "DAJWA", "DAK981010000",
    "DCFTEST000000000001", "DCGUSA", "DDEN", "DDFN", "DDGN", "DCAC", "DCBNONE", "DCDNONE",
    "DDAN", "DDB09152017", "DDJ01152011"
  ]),
  era: sample("636045", "04", "00", "DL", [
    "DAQWDLTEST0000X2", "DCSSAMPLE", "DACERA", "DADNONE", "DBB06301995", "DBD02102026", "DBA06302034",
    "DBC9", "DAYBLU", "DAU070 in", "DAG1 TEST AVE", "DAITESTVILLE", "DAJWA", "DAK981010000",
    "DCFTEST000000000002", "DCGUSA", "DDEN", "DDFN", "DDGN", "DCAC", "DCBNONE", "DCDNONE",
    "DDAM", "DDB01012008"
  ]),
  future: sample("636029", "12", "00", "DL", [
    "DAQ0000000", "DCSSAMPLE", "DACYOUNG", "DADNONE", "DBB08202008", "DBD05012024", "DBA08202032",
    "DBC9", "DAYGRN", "DAU065 in", "DAG9 FAKE RD", "DAIEXAMPLE", "DAJOR", "DAK970000000",
    "DCFTEST3", "DCGUSA", "DDEN", "DDFN", "DDGN", "DCAC", "DCBNONE", "DCDNONE",
    "DDAF", "DDJ08202029"
  ]),
  canada: sample("636028", "10", "00", "DL", [
    "DAQTEST0000004", "DCSSAMPLE", "DACMAPLE", "DADNONE", "DBB19880404", "DBD20250110", "DBA20300404",
    "DBC9", "DAYBRO", "DAU175 cm", "DAG10 TEST WAY", "DAIVICTORIA", "DAJBC", "DAKV0V 0V0",
    "DCFTEST4", "DCGCAN", "DDEN", "DDFN", "DDGN", "DCA5", "DCBNONE", "DCDNONE"
  ]),
  broken: sample("999999", "10", "00", "DL", [
    "DAQ1", "DCSSAMPLE", "DBB13451990", "DBD03012026", "DBA03011990", "DCGUSA", "DDAX", "DDO1"
  ])
};
