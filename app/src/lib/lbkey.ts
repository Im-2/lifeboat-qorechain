/**
 * The Lifeboat key: a QoreChain account (secp256k1 + ML-DSA-87) generated and used only in
 * this browser. It owns the user's Lifeboat account, signs every action with ML-DSA-87, and
 * relays its own transactions through a scoped EVM window it opens itself (hybrid-signed),
 * so no QoreX prompt is needed after funding.
 *
 * Storage: the BIP-39 phrase is encrypted with AES-GCM under a key derived from the user's
 * passphrase (PBKDF2-SHA-256, 600k iterations) and kept in localStorage. It is never sent
 * anywhere and never logged. The unlocked account lives in memory only.
 */
import { StargateClient } from "@cosmjs/stargate";
import {
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  deriveUnifiedAccount,
  generateMnemonic,
  openEvmWindowMsg,
  pqcSign,
  signProofOfPossession,
  validateMnemonic,
  type UnifiedAccount,
} from "@qorechain/sdk";
import { evmWindowCost, evmWindowStatus } from "@qorechain/evm";
import { createWalletClient, encodeFunctionData, hashTypedData, http, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { COMET_RPC, diana, EVM_RPC, NETWORK, REST } from "../config";
import { pub } from "./chain";

const STORE = "lifeboat.key.v1";
const ITER = 600_000;

interface Sealed {
  v: 1;
  evm: string;
  qor: string;
  salt: string;
  iv: string;
  ct: string;
}

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function aesKey(pass: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITER },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export function stored(): { evm: Hex; qor: string } | null {
  const raw = localStorage.getItem(STORE);
  if (!raw) return null;
  const s = JSON.parse(raw) as Sealed;
  return { evm: s.evm as Hex, qor: s.qor };
}

export async function create(pass: string, phrase?: string): Promise<{ acc: UnifiedAccount; mnemonic: string }> {
  if (pass.length < 10) throw new Error("Use a passphrase of at least 10 characters.");
  const mnemonic = phrase?.trim() || generateMnemonic(256);
  if (!validateMnemonic(mnemonic)) throw new Error("That recovery phrase is not valid.");
  const acc = await deriveUnifiedAccount(mnemonic, 0);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(pass, salt), new TextEncoder().encode(mnemonic)),
  );
  const sealed: Sealed = { v: 1, evm: acc.evm, qor: acc.cosmos, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
  localStorage.setItem(STORE, JSON.stringify(sealed));
  return { acc, mnemonic };
}

export async function unlock(pass: string): Promise<UnifiedAccount> {
  const raw = localStorage.getItem(STORE);
  if (!raw) throw new Error("No Lifeboat key in this browser.");
  const s = JSON.parse(raw) as Sealed;
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(s.iv) }, await aesKey(pass, unb64(s.salt)), unb64(s.ct));
  } catch {
    throw new Error("Wrong passphrase.");
  }
  return deriveUnifiedAccount(new TextDecoder().decode(plain), 0);
}

export function forget(): void {
  localStorage.removeItem(STORE);
}

// ------------------------------------------------------------------ native lane (browser)

const FEE = { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" };

async function sequence(addr: string) {
  const r = await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${addr}`);
  if (r.status === 404) throw new Error("This key has no QOR yet. Fund it first.");
  const b = (await r.json()) as { account?: Record<string, unknown> };
  const a = (b.account?.base_account ?? b.account ?? {}) as Record<string, string>;
  return { accountNumber: BigInt(a.account_number ?? "0"), sequence: BigInt(a.sequence ?? "0") };
}

type Msgs = Parameters<EthNativeSigner["sign"]>[0]["messages"];

async function broadcast(acc: UnifiedAccount, mode: "hybrid" | "classical", messages: Msgs): Promise<string> {
  const { accountNumber, sequence: seq } = await sequence(acc.cosmos);
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: REST });
  const t = await StargateClient.connect(COMET_RPC);
  try {
    const r = (await signer.signAndBroadcast(t, { chainId: NETWORK, accountNumber, sequence: seq, fee: FEE, messages })) as unknown as {
      code?: number;
      rawLog?: string;
      transactionHash: string;
    };
    if (r.code) throw new Error(`Transaction failed (code ${r.code}): ${r.rawLog}`);
    return r.transactionHash;
  } finally {
    t.disconnect();
  }
}

/** Registers the key's ML-DSA-87 public key with a proof of possession (the one classical tx). */
export async function registerKey(acc: UnifiedAccount): Promise<string> {
  const proofOfPossession = signProofOfPossession({ chainId: NETWORK, account: acc.cosmos, keypair: acc.pqc });
  return broadcast(acc, "classical", [buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession })]);
}

/** Opens a hybrid-signed EVM window scoped to `targets` (or unscoped when empty). */
export async function openWindow(acc: UnifiedAccount, targets: Hex[], maxTxs = 4n, blocks = 1200n): Promise<string> {
  const perTx = evmWindowCost({ gas: 2_500_000n, maxFeePerGas: 250_000_000_000n });
  const msg = openEvmWindowMsg({
    sender: acc.cosmos,
    blocks,
    maxTxs,
    maxValue: perTx * maxTxs,
    ...(targets.length ? { allowedTargets: targets } : {}),
  });
  const h = await broadcast(acc, "hybrid", [msg]);
  await new Promise((r) => setTimeout(r, 7000)); // opening advanced the nonce; let it land
  return h;
}

export async function windowStatus(acc: { cosmos: string }) {
  return evmWindowStatus({ rest: REST, address: acc.cosmos });
}

// ------------------------------------------------------------------ EVM lane (browser)

export function evmWallet(acc: UnifiedAccount) {
  return createWalletClient({ account: privateKeyToAccount(acc.privateKey as Hex), chain: diana, transport: http(EVM_RPC) });
}

export async function sendEvm(acc: UnifiedAccount, req: { to: Hex; data?: Hex; value?: bigint }) {
  const w = evmWallet(acc);
  const est = await pub.estimateGas({ account: w.account, ...req });
  const hash = await w.sendTransaction({ ...req, gas: (est * 13n) / 10n, chain: diana });
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success") throw new Error(`Transaction reverted: ${hash}`);
  return { hash, receipt };
}

/** ML-DSA-87 over the account's EIP-712 digest. Runs locally; the secret key never leaves memory. */
export function signDigest(acc: UnifiedAccount, digest: Hex): Hex {
  return toHex(pqcSign(acc.pqc.secretKey, Uint8Array.from(digest.slice(2).match(/../g)!.map((h) => parseInt(h, 16)))));
}

// ------------------------------------------------------------------ PQ-signed actions

export interface PqCall {
  target: Hex;
  value: bigint;
  data: Hex;
}

const ACCOUNT_VIEW = [
  { type: "function", name: "nonce", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "policyVersion", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  {
    type: "function",
    name: "digest",
    stateMutability: "view",
    inputs: [
      { name: "calls", type: "tuple[]", components: [{ name: "target", type: "address" }, { name: "value", type: "uint256" }, { name: "data", type: "bytes" }] },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ type: "bytes32" }],
  },
  {
    type: "function",
    name: "executeBatch",
    stateMutability: "payable",
    inputs: [
      { name: "calls", type: "tuple[]", components: [{ name: "target", type: "address" }, { name: "value", type: "uint256" }, { name: "data", type: "bytes" }] },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
      { name: "pqSig", type: "bytes" },
    ],
    outputs: [{ type: "bytes[]" }],
  },
] as const;

/** The Lifeboat EIP-712 digest, computed here independently of the chain. */
export function localDigest(account: Hex, calls: PqCall[], nonce: bigint, deadline: bigint, policyVersion: bigint): Hex {
  return hashTypedData({
    domain: { name: "Lifeboat", version: "1", chainId: diana.id, verifyingContract: account },
    types: {
      Batch: [
        { name: "calls", type: "Call[]" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
        { name: "policyVersion", type: "uint256" },
      ],
      Call: [
        { name: "target", type: "address" },
        { name: "value", type: "uint256" },
        { name: "data", type: "bytes" },
      ],
    },
    primaryType: "Batch",
    message: { calls, nonce, deadline, policyVersion },
  });
}

export interface Prepared {
  calls: PqCall[];
  nonce: bigint;
  deadline: bigint;
  policyVersion: bigint;
  digest: Hex;
}

/** Reads nonce and policy version, recomputes the digest locally and refuses if the chain disagrees. */
export async function prepare(account: Hex, calls: PqCall[], ttlSeconds = 15 * 60): Promise<Prepared> {
  const [nonce, policyVersion] = await Promise.all([
    pub.readContract({ address: account, abi: ACCOUNT_VIEW, functionName: "nonce" }),
    pub.readContract({ address: account, abi: ACCOUNT_VIEW, functionName: "policyVersion" }),
  ]);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + ttlSeconds);
  const local = localDigest(account, calls, nonce, deadline, policyVersion);
  const onchain = await pub.readContract({ address: account, abi: ACCOUNT_VIEW, functionName: "digest", args: [calls, nonce, deadline] });
  if (local.toLowerCase() !== onchain.toLowerCase()) {
    throw new Error(`Digest mismatch: computed ${local}, the account says ${onchain}. Not signing.`);
  }
  return { calls, nonce, deadline, policyVersion, digest: local };
}

/** Signs a prepared action with ML-DSA-87 and relays it from the key's own address (needs a live window). */
export async function pqExecute(acc: UnifiedAccount, account: Hex, p: Prepared) {
  const sig = signDigest(acc, p.digest);
  const data = encodeFunctionData({ abi: ACCOUNT_VIEW, functionName: "executeBatch", args: [p.calls, p.nonce, p.deadline, sig] });
  return sendEvm(acc, { to: account, data });
}
