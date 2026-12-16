type PayrollSummarySource = {
  bulan_periode: number;
  tahun_periode: number;
  gaji_pokok: number | string | null;
  upah_lembur: number | string | null;
  total_tunjangan: number | string | null;
  total_potongan: number | string | null;
  gaji_bersih: number | string | null;
};

type PayrollJournalSource = {
  debit: number | string | null;
  kredit: number | string | null;
  status_posting: string | null;
  penggajian:
    | { bulan_periode: number; tahun_periode: number }
    | Array<{ bulan_periode: number; tahun_periode: number }>
    | null;
};

function amount(value: number | string | null): number {
  const parsed = Number(value ?? 0);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error("Nominal laporan penggajian tidak valid.");
  }
  return parsed;
}

function addAmount(current: number, next: number): number {
  const total = current + next;
  if (!Number.isSafeInteger(total)) {
    throw new Error("Total laporan penggajian melebihi batas aman.");
  }
  return total;
}

function periodOf(row: { bulan_periode: number; tahun_periode: number }) {
  if (
    !Number.isInteger(row.tahun_periode) ||
    row.tahun_periode < 2000 ||
    row.tahun_periode > 2100 ||
    !Number.isInteger(row.bulan_periode) ||
    row.bulan_periode < 1 ||
    row.bulan_periode > 12
  ) {
    throw new Error("Periode laporan penggajian tidak valid.");
  }
  return `${row.tahun_periode}-${String(row.bulan_periode).padStart(2, "0")}`;
}

export function summarizePayrollRows(rows: readonly PayrollSummarySource[]) {
  const periods = new Map<
    string,
    {
      bulan_periode: number;
      tahun_periode: number;
      total_karyawan: number;
      total_gaji_kotor: number;
      total_potongan: number;
      total_gaji_bersih: number;
    }
  >();

  for (const row of rows) {
    const period = periodOf(row);
    const totals = periods.get(period) ?? {
      bulan_periode: row.bulan_periode,
      tahun_periode: row.tahun_periode,
      total_karyawan: 0,
      total_gaji_kotor: 0,
      total_potongan: 0,
      total_gaji_bersih: 0,
    };

    totals.total_karyawan += 1;
    totals.total_gaji_kotor = addAmount(
      totals.total_gaji_kotor,
      addAmount(
        amount(row.gaji_pokok),
        addAmount(amount(row.upah_lembur), amount(row.total_tunjangan)),
      ),
    );
    totals.total_potongan = addAmount(
      totals.total_potongan,
      amount(row.total_potongan),
    );
    totals.total_gaji_bersih = addAmount(
      totals.total_gaji_bersih,
      amount(row.gaji_bersih),
    );
    periods.set(period, totals);
  }

  return [...periods.entries()]
    .sort(([left], [right]) => right.localeCompare(left))
    .map(([, summary]) => summary);
}

export function summarizePayrollJournalRows(
  rows: readonly PayrollJournalSource[],
) {
  const journals = new Map<
    string,
    {
      id_jurnal: string;
      periode: string;
      debit: number;
      kredit: number;
      status_posting: string;
    }
  >();

  for (const row of rows) {
    const payroll = Array.isArray(row.penggajian)
      ? row.penggajian[0]
      : row.penggajian;
    if (!payroll) {
      throw new Error("Jurnal penggajian tidak memiliki periode.");
    }

    const periode = periodOf(payroll);
    const status_posting = row.status_posting || "Tidak diketahui";
    const key = `${periode}:${status_posting}`;
    const totals = journals.get(key) ?? {
      id_jurnal: `ringkasan-${key}`,
      periode,
      debit: 0,
      kredit: 0,
      status_posting,
    };
    totals.debit = addAmount(totals.debit, amount(row.debit));
    totals.kredit = addAmount(totals.kredit, amount(row.kredit));
    journals.set(key, totals);
  }

  return [...journals.values()].sort(
    (left, right) =>
      right.periode.localeCompare(left.periode) ||
      left.status_posting.localeCompare(right.status_posting),
  );
}
