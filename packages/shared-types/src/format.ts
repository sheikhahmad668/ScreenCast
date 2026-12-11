/** Human readable screen id, e.g. SCR-00000001, derived from the device sequence number. */
export function formatScreenCode(seq: number | bigint): string {
  return `SCR-${String(seq).padStart(8, '0')}`;
}
export function parseScreenCode(code: string): number | null {
  const m = /^SCR-(\d{1,12})$/i.exec(code.trim());
  return m ? Number(m[1]) : null;
}
