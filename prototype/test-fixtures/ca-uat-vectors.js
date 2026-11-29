// UAT (test environment) California DL/ID barcodes. Fake test persons only (TOM TEST FIVENINE, EERIE TEST ONETWO).
// Source: https://github.com/stateofca/cadmv-dlid-verifier-sdk, file tests/001-main.test.js,
// commit 03c5485513ff6f2de6b46950a159b8f2cd427859 (constants validUatExample and invalidUatExample, copied unchanged).
// Same strings are in the DMV document "Verifying Digital Signatures on California DL/ID Documents" (appendix).
// Signed with the UAT key, so they verify only against test-fixtures/did-uat.json (UAT did.json).
// did-uat.json: fetched once from https://uat-credentials.dmv.ca.gov/.well-known/did.json on 2026-11-25 (23:45 PST),
// 4432 bytes, SHA-256 A2B269CF10581CFA2FF6ABC0D1F7CAA37FB1F042E65C01C6A1DD0265B0E4C74A.
module.exports = {
  valid: '@\n\u001e\rANSI 636014100102DL00410287ZC03280220DLDAQI8887059\nDCSFIVENINE\nDDEU\nDACTOMTEST\nDDFU\nDADNONE\nDDGU\nDCABM1\nDCBL80\nDCDNONE\nDBD08052025\nDBB01011980\nDBA01012030\nDBC1\nDAU070 IN\nDAYBLU\nDAG2415 1ST AVE 051\nDAISACRAMENTO\nDAJCA\nDAK958180000  \nDCF08/05/2025298TL/TLFD/30\nDCGUSA\nDAZBLN\nDAW200\nDCUIV\nDCK25217I88870590401\nDDAN\nDDB05202024\rZCZCABLU\nZCBBLN\nZCC\nZCD\nZCE2csdghoB2QXApgGCAQIYnYIYdhikGK6jGJwYphjEQRUYxhrmdn0HGLCiGJwYoBioRHX/cGAYtEEUGLalGJwYbBjMARjWGNwY2FhBephqE+tbyDCJM7XgRUzmFAY41xQu1cBinSYoLAAx/k6284STfQ0g1arQCtDpTWsqa96BLDbWzvj0R4JIrk/K5AAY2kEW\r',
  // The SDK test calls this "revoked" (appendix B); its signature check itself fails ("Invalid signature.").
  sigInvalid: '@\n\u001e\rANSI 636014100102DL00410281ZC03220220DLDAQI8889812\nDCSONETWO\nDDEU\nDACEERIETEST\nDDFU\nDADVON\nTWOMN\nDDGU\nDCAC\nDCBNONE\nDCDNONE\nDBD09042025\nDBB12121972\nDBA12122029\nDBC9\nDAU075\nIN\nDAYBLU\nDAG2415\n1ST\nAVE\nDAISACRAMENTO\nDAJCA\nDAK958180000  \nDCF09/04/2025796KP/12FD/29\nDCGUSA\nDAZBLN\nDAW159\nDCK25247I88898120401\nDDAN\nDDB05202024\rZCZCABLU\nZCBBLN\nZCC\nZCD\nZCE2csdghoB2QXApgGCAQIYnYIYdhikGK6jGJwYphjEQRUYxhrnDr7YGLCiGJwYoBioRHX/cGAYtEEUGLalGJwYbBjMARjWGNwY2FhBemJvZUdnBf+uJ1kK58r6AsaiKMDVR7OkfSWCdft/LTd9M0sgpUItYaZClwJUeX5s20C/bZJffuxHkFzcdUXRIXsY2kEW\r'
};