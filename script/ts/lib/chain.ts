/**
 * diana (qorechain-diana, EVM chain id 9800) helpers for Lifeboat's scripts:
 * native-lane key registration, EVM windows and QOR transfers (hybrid-signed with
 * @qorechain/sdk), plus viem clients for the EVM lane.
 * Adapted from qorechain/build-before-qday workshop-2/01-qday-vault/scripts/window.ts (Apache-2.0).
 */
import { StargateClient } from "@cosmjs/stargate";
import {
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  fetchPqcStatus,
  getNetwork,
  isRegisteredPqcKey,
  openEvmWindowMsg,
  signProofOfPossession,
  type UnifiedAccount,
} from "@qorechain/sdk";
import { evmWindowCost, evmWindowStatus } from "@qorechain/evm";
import { createPublicClient, createWalletClient, defineChain, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { LoadedAccount } from "./keys.ts";

const net = getNetwork("testnet");
export const CHAIN_ID = net.chainId; // qorechain-diana
export const REST = process.env.QORE_REST_URL?.trim() || net.endpoints.rest;
export const RPC = process.env.QORE_RPC_URL?.trim() || net.endpoints.rpc;
export const EVM_RPC = process.env.QORE_EVM_RPC_URL?.trim() || "https://evm-testnet.qore.host";
export const EXPLORER_TX = "https://explore.qore.network/tx/";

export const diana = defineChain({
  id: 9800,
  name: "QoreChain Testnet (diana)",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC] } },
});

export const pub = createPublicClient({ chain: diana, transport: http(EVM_RPC, { retryCount: 4, retryDelay: 1500 }) });

export function wallet(a: LoadedAccount) {
  return createWalletClient({ account: privateKeyToAccount(a.privateKey), chain: diana, transport: http(EVM_RPC) });
}

/** Fixed native-lane fee, as in the workshop: hybrid transactions are large. 0.1 QOR. */
const FEE = { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" };

async function accountSequence(address: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const res = await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${address}`);
  if (res.status === 404) throw new Error(`${address} does not exist on chain yet: fund it first`);
  if (!res.ok) throw new Error(`account query failed: HTTP ${res.status}`);
  const body = (await res.json()) as { account?: Record<string, unknown> };
  const acc = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
  return { accountNumber: BigInt(acc.account_number ?? "0"), sequence: BigInt(acc.sequence ?? "0") };
}

type Msgs = Parameters<EthNativeSigner["sign"]>[0]["messages"];

/** Signs (hybrid or classical) and broadcasts native-lane messages; returns the tx hash. */
export async function broadcastNative(acc: UnifiedAccount, mode: "hybrid" | "classical", messages: Msgs): Promise<string> {
  const { accountNumber, sequence } = await accountSequence(acc.cosmos);
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: REST });
  const transport = await StargateClient.connect(RPC);
  try {
    const res = await signer.signAndBroadcast(transport, { chainId: CHAIN_ID, accountNumber, sequence, fee: FEE, messages });
    const r = res as unknown as { code?: number; rawLog?: string; transactionHash: string };
    if (r.code) throw new Error(`native tx failed (code ${r.code}): ${r.rawLog}`);
    return r.transactionHash;
  } finally {
    transport.disconnect();
  }
}

export async function uqorBalance(cosmosAddr: string): Promise<bigint> {
  const r = await fetch(`${REST}/cosmos/bank/v1beta1/balances/${cosmosAddr}`);
  const b = (await r.json()) as { balances?: { denom: string; amount: string }[] };
  return BigInt(b.balances?.find((x) => x.denom === "uqor")?.amount ?? "0");
}

export async function pqcRegistered(acc: UnifiedAccount): Promise<"registered" | "other-key" | "none"> {
  const s = await fetchPqcStatus({ rest: REST, address: acc.cosmos });
  if (!s.registered) return "none";
  return isRegisteredPqcKey(s, acc.pqc.publicKey) === false ? "other-key" : "registered";
}

/** Registers the account's ML-DSA-87 key with a proof of possession (classically signed, once). */
export async function registerKey(acc: UnifiedAccount): Promise<string | null> {
  if ((await pqcRegistered(acc)) !== "none") return null;
  const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: acc.cosmos, keypair: acc.pqc });
  const msg = buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession });
  return broadcastNative(acc, "classical", [msg]);
}

export interface WindowOpts {
  blocks: bigint;
  maxTxs: bigint;
  /** uqor budget for value + fees; default sized from gasPerTx at 250 gwei. */
  maxValueUqor?: bigint;
  gasPerTx?: bigint;
  allowedTargets?: string[];
  nativeOnly?: boolean;
}

/** Opens a hybrid-signed EVM window. Returns the tx hash and the budget used. */
export async function openWindow(acc: UnifiedAccount, o: WindowOpts): Promise<{ hash: string; maxValue: bigint }> {
  const perTx = evmWindowCost({ gas: o.gasPerTx ?? 3_000_000n, maxFeePerGas: 250_000_000_000n });
  const maxValue = o.maxValueUqor ?? perTx * o.maxTxs;
  const msg = openEvmWindowMsg({
    sender: acc.cosmos,
    blocks: o.blocks,
    maxTxs: o.maxTxs,
    maxValue,
    ...(o.allowedTargets?.length ? { allowedTargets: o.allowedTargets } : {}),
    ...(o.nativeOnly ? { nativeOnly: true } : {}),
  });
  const hash = await broadcastNative(acc, "hybrid", [msg]);
  return { hash, maxValue };
}

export async function windowStatus(acc: UnifiedAccount) {
  return evmWindowStatus({ rest: REST, address: acc.cosmos });
}

/** Native QOR transfer on the Cosmos lane, hybrid-signed. */
export async function sendQor(from: UnifiedAccount, toCosmos: string, uqor: bigint): Promise<string> {
  const msg = {
    typeUrl: "/cosmos.bank.v1beta1.MsgSend",
    value: { fromAddress: from.cosmos, toAddress: toCosmos, amount: [{ denom: "uqor", amount: uqor.toString() }] },
  };
  return broadcastNative(from, "hybrid", [msg as Msgs[number]]);
}

/** Waits until the account's next EVM nonce is visible (opening a window advances it). */
export async function settle(addr: Hex, ms = 9000): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
  await pub.getTransactionCount({ address: addr, blockTag: "pending" });
}

export const fmtQor = (uqor: bigint) => (Number(uqor) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 });
