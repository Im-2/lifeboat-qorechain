/** Read/append deployments/diana.json: addresses, transaction hashes and measured gas. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export const FILE = new URL("../../../deployments/diana.json", import.meta.url);

export interface TxRecord {
  label: string;
  lane: "evm" | "native";
  from: string;
  hash: string;
  gasUsed?: string;
  at: string;
}

export interface Deployments {
  network: "qorechain-diana";
  evmChainId: 9800;
  contracts: Record<string, string>;
  accounts: Record<string, { evm: string; qor: string; role: string; lifeboat?: string }>;
  tokens: Record<string, string>;
  txs: TxRecord[];
}

export function read(): Deployments {
  if (!existsSync(FILE)) {
    return { network: "qorechain-diana", evmChainId: 9800, contracts: {}, accounts: {}, tokens: {}, txs: [] };
  }
  return JSON.parse(readFileSync(FILE, "utf8")) as Deployments;
}

export function write(d: Deployments): void {
  writeFileSync(FILE, JSON.stringify(d, null, 2) + "\n");
}

export function recordTx(t: Omit<TxRecord, "at">): void {
  const d = read();
  d.txs.push({ ...t, at: new Date().toISOString() });
  write(d);
}
