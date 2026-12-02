/** localStorage access for the sealed Lifeboat key. No cryptography here, so it is safe to load on the first page. */
import type { Hex } from "viem";

export const STORE = "lifeboat.key.v1";

/** What is kept in localStorage: the public addresses and the AES-GCM sealed recovery phrase. */
export interface Sealed {
  v: 1;
  evm: string;
  qor: string;
  salt: string;
  iv: string;
  ct: string;
}

export function stored(): { evm: Hex; qor: string } | null {
  const raw = localStorage.getItem(STORE);
  if (!raw) return null;
  const s = JSON.parse(raw) as Sealed;
  return { evm: s.evm as Hex, qor: s.qor };
}

export function forget(): void {
  localStorage.removeItem(STORE);
}
