'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';

/** Mutation that refreshes the given query keys on success and exposes a readable error. */
export function useAction<TVars, TRes = any>(fn: (v: TVars) => Promise<TRes>, invalidate: string[][] = [], onDone?: (r: TRes) => void) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: fn,
    onSuccess: async (r) => {
      await Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: k })));
      onDone?.(r);
    },
  });
  return { ...m, errorText: m.error ? (m.error as Error).message : null };
}

export async function downloadWithAuth(path: string, filename: string, token: string | null) {
  const r = await fetch(`/api/v1${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!r.ok) throw new Error(`Download failed (${r.status})`);
  const url = URL.createObjectURL(await r.blob());
  Object.assign(document.createElement('a'), { href: url, download: filename }).click();
  URL.revokeObjectURL(url);
}
