import { hitungPPh21Bulanan } from "./modules/perpajakan/pph21/pph21.service";

async function main() {
  const hasil = await hitungPPh21Bulanan({
    statusPTKP: "TK/0",
    penghasilanBruto: 6000000,
    tanggalPerhitungan: "2026-12-01",
  });

  console.log("Hasil perhitungan PPh 21:");
  console.log(hasil);
}

main().catch(console.error);