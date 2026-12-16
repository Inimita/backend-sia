/**
 * Script idempotent untuk membuat jurnal otomatis (status Draft)
 * bagi pembayaran lama yang belum memiliki jurnal (jenis_sumber = 'PEMBAYARAN').
 *
 * Mode default: DRY-RUN (hanya menampilkan rencana tanpa mengubah database).
 * Jalankan dengan flag --apply hanya setelah mendapat persetujuan.
 */

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const applyMode = process.argv.includes("--apply");

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  const raw = fs.readFileSync(envPath, "utf8");
  return Object.fromEntries(
    raw
      .split(/\r?\n/)
      .filter((line) => line.trim() && !line.trim().startsWith("#"))
      .map((line) => {
        const idx = line.indexOf("=");
        return [line.slice(0, idx), line.slice(idx + 1)];
      }),
  );
}

async function main() {
  const env = loadEnvLocal();
  const supabase = createClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  const [{ data: accounts, error: accErr }, { data: payments, error: payErr }, { data: existingJournals, error: jrnErr }] =
    await Promise.all([
      supabase.from("akun").select("akun_id,akun_kode,akun_nama").in("akun_kode", ["1101", "2101"]),
      supabase.from("pembayaran").select("*, alokasi_pembayaran_utang(*)").order("pembayaran_id"),
      supabase.from("jurnal").select("jurnal_id,sumber_id").eq("jenis_sumber", "PEMBAYARAN"),
    ]);

  if (accErr) throw accErr;
  if (payErr) throw payErr;
  if (jrnErr) throw jrnErr;

  const kasBank = accounts?.find((a) => a.akun_kode === "1101");
  const utangUsaha = accounts?.find((a) => a.akun_kode === "2101");
  if (!kasBank || !utangUsaha) {
    throw new Error("Master akun 1101 (Kas/Bank) atau 2101 (Utang Usaha) belum tersedia.");
  }

  const journaledPaymentIds = new Set((existingJournals ?? []).map((j) => j.sumber_id));
  const pending = (payments ?? []).filter((p) => !journaledPaymentIds.has(p.pembayaran_id));

  console.log(`Mode: ${applyMode ? "APPLY" : "DRY-RUN"}`);
  console.log(`Total pembayaran: ${(payments ?? []).length}, belum berjurnal: ${pending.length}`);

  for (const p of pending) {
    const noJurnal = `JRN-${(p.tanggal_pembayaran ?? "2026-12-17").replaceAll("-", "")}-${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
    const total = Number(p.jumlah_pembayaran ?? 0).toFixed(2);
    const deskripsi = `Pembayaran utang ${p.no_pembayaran ?? `#${p.pembayaran_id}`}`;

    console.log(`- Pembayaran #${p.pembayaran_id} (${p.no_pembayaran}): Rp${total} -> ${noJurnal} [Debit 2101, Kredit 1101]`);

    if (!applyMode) continue;

    const { data: createdJurnal, error: insertJrnErr } = await supabase
      .from("jurnal")
      .insert({
        no_jurnal: noJurnal,
        tanggal_jurnal: p.tanggal_pembayaran,
        deskripsi,
        jenis_sumber: "PEMBAYARAN",
        sumber_id: p.pembayaran_id,
        status: "Draft",
        siklus: "pengeluaran",
        dibuat_oleh: p.dibayar_oleh ?? 1,
        diposting_oleh: null,
        tanggal_posting: null,
      })
      .select("jurnal_id")
      .single();

    if (insertJrnErr) throw insertJrnErr;

    const { error: insertDetErr } = await supabase.from("jurnal_detail").insert([
      { jurnal_id: createdJurnal.jurnal_id, akun_id: utangUsaha.akun_id, debit: total, kredit: "0.00" },
      { jurnal_id: createdJurnal.jurnal_id, akun_id: kasBank.akun_id, debit: "0.00", kredit: total },
    ]);

    if (insertDetErr) throw insertDetErr;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
