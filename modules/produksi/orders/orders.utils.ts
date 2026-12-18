/**
 * Generate a deterministic MPS code from production plan period and order ID.
 */
export function generateMpsCode(
  periode: string | null | undefined,
  idOrder: string,
): string {
  const cleanPeriode = String(periode ?? "")
    .trim()
    .replaceAll(/[^A-Za-z0-9]/g, "");
  const suffix = String(idOrder ?? "").trim();
  return cleanPeriode ? `MPS-${cleanPeriode}-${suffix}` : `MPS-${suffix}`;
}
