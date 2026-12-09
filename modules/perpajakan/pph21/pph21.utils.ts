
export type KategoriTER = "A" | "B" | "C";

export function getKategoriTER(
  statusPTKP: string | null | undefined
): KategoriTER {
  if (!statusPTKP) {
    throw new Error("Status PTKP karyawan belum diisi.");
  }

  const status = statusPTKP.trim().toUpperCase();

  const kategoriA = ["TK/0", "TK/1", "K/0"];
  const kategoriB = ["TK/2", "TK/3", "K/1", "K/2"];
  const kategoriC = ["K/3"];

  if (kategoriA.includes(status)) return "A";
  if (kategoriB.includes(status)) return "B";
  if (kategoriC.includes(status)) return "C";

  throw new Error(`Status PTKP tidak valid: ${statusPTKP}`);
}
