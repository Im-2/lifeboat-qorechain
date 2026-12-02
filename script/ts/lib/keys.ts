/**
 * Loads the throwaway testnet accounts Lifeboat's scripts use.
 *
 * Secrets live OUTSIDE the repo in %USERPROFILE%/.lifeboat (override with LIFEBOAT_HOME):
 *   <name>          Foundry/cast encrypted JSON keystore (secp256k1)
 *   password.txt    keystore password (random, generated locally)
 *   <name>.qrc      QRC1 recovery code the account's ML-DSA-87 key is derived from
 * Nothing here is ever printed or logged; only addresses leave this module.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { generatePqcRecoveryCode, isValidRecoveryCode, unifiedAccountFromSeed, type UnifiedAccount } from "@qorechain/sdk";

export const HOME = process.env.LIFEBOAT_HOME ?? join(process.env.USERPROFILE ?? homedir(), ".lifeboat");
export const NAMES = ["deployer", "relayer", "demo"] as const;
export type Name = (typeof NAMES)[number];

export interface LoadedAccount {
  name: string;
  acc: UnifiedAccount;
  /** 0x-prefixed secp256k1 private key, kept in memory only. */
  privateKey: `0x${string}`;
}

const cache = new Map<string, LoadedAccount>();

export function recoveryCode(name: string): string {
  const f = join(HOME, `${name}.qrc`);
  if (!existsSync(f)) writeFileSync(f, generatePqcRecoveryCode(), { mode: 0o600 });
  const code = readFileSync(f, "utf8").trim();
  if (!isValidRecoveryCode(code)) throw new Error(`${f} is not a valid QRC1 recovery code`);
  return code;
}

export async function load(name: string): Promise<LoadedAccount> {
  const hit = cache.get(name);
  if (hit) return hit;
  const ks = join(HOME, name);
  if (!existsSync(ks)) throw new Error(`no keystore ${ks}`);
  // cast (Rust scrypt) is far faster than a JS keystore decrypt. The key is captured
  // from cast's stdout into memory and never echoed.
  const out = execFileSync(castBin(), ["wallet", "decrypt-keystore", name, "--keystore-dir", HOME], {
    env: { ...process.env, CAST_UNSAFE_PASSWORD: readFileSync(join(HOME, "password.txt"), "utf8").trim() },
    stdio: ["ignore", "pipe", "ignore"],
  }).toString();
  const m = out.match(/0x[0-9a-fA-F]{64}/);
  if (!m) throw new Error(`could not decrypt keystore ${name}`);
  const privateKey = m[0] as `0x${string}`;
  const acc = unifiedAccountFromSeed(Uint8Array.from(Buffer.from(privateKey.slice(2), "hex")), {
    recoveryCode: recoveryCode(name),
  });
  const loaded = { name, acc, privateKey };
  cache.set(name, loaded);
  return loaded;
}

/** Foundry's cast, from PATH or the default foundryup location. */
export function castBin(): string {
  const local = join(process.env.USERPROFILE ?? homedir(), ".foundry", "bin", process.platform === "win32" ? "cast.exe" : "cast");
  return existsSync(local) ? local : "cast";
}
