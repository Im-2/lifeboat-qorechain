/**
 * proofs.ts: the remaining real-chain proofs on diana, recorded in deployments/diana.json.
 *   - timelock: a PQ-signed queue(...) and then a PQ-signed cancelQueued(id), and a refused executeQueued
 *   - replay: a PQ-signed send, then the SAME calldata again, mined as a reverted transaction (BadNonce)
 *   - wrong signature: a valid digest signed with a different ML-DSA-87 key, mined as a reverted transaction (BadSignature)
 * Account: the v2 account that rotation ran on (owner is now `relayer`'s key). The relayer submits everything inside a
 * window scoped with allowedTargets to that account. Rejected actions are real transactions with status "reverted".
 */
import { generatePqcKeypair, pqcSign } from "@qorechain/sdk";
import { BaseError, ContractFunctionRevertedError, encodeAbiParameters, encodeFunctionData, keccak256, parseEther, toHex, type Abi, type Hex } from "viem";
import { readFileSync } from "node:fs";
import { load } from "./lib/keys.ts";
import * as chain from "./lib/chain.ts";
import * as dep from "./lib/deployments.ts";

const ACC = (JSON.parse(readFileSync(new URL("../../out/LifeboatAccount.sol/LifeboatAccount.json", import.meta.url), "utf8")) as { abi: Abi }).abi;
const acct = dep.read().contracts.StretchAccount as Hex;
const bytes = (h: Hex) => Uint8Array.from(Buffer.from(h.slice(2), "hex"));
const read = <T,>(fn: string, args: unknown[] = []) => chain.pub.readContract({ address: acct, abi: ACC, functionName: fn, args }) as Promise<T>;
type Call = { target: Hex; value: bigint; data: Hex };
const callTuple = [{ type: "tuple[]", components: [{ name: "target", type: "address" }, { name: "value", type: "uint256" }, { name: "data", type: "bytes" }] }, { type: "uint256" }] as const;

function why(e: unknown): string {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) return r.data?.errorName ?? r.shortMessage;
    return e.shortMessage;
  }
  return String(e);
}

async function submit(label: string, data: Hex, opts: { expectRevert?: string } = {}): Promise<Hex> {
  const r = await load("relayer");
  const w = chain.wallet(r);
  const gas = opts.expectRevert ? 800_000n : ((await chain.pub.estimateGas({ account: w.account, to: acct, data })) * 13n) / 10n;
  const hash = await w.sendTransaction({ to: acct, data, gas, chain: chain.diana });
  const rc = await chain.pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  const ok = rc.status === "success";
  console.log(`  ${ok ? "OK      " : "REVERTED"} ${label}  ${hash}  gas ${rc.gasUsed}`);
  if (!!opts.expectRevert === ok) throw new Error(`${label}: unexpected status ${rc.status}`);
  const d = dep.read();
  d.txs.push({ label: opts.expectRevert ? `${label} (rejected on chain: ${opts.expectRevert})` : label, lane: "evm", from: r.acc.cosmos, hash, gasUsed: rc.gasUsed.toString(), at: new Date().toISOString(), ...(ok ? {} : { status: "reverted" }) } as never);
  dep.write(d);
  return hash;
}

async function signed(signer: { pqc: { secretKey: Uint8Array } }, calls: Call[]) {
  const nonce = await read<bigint>("nonce");
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1800);
  const digest = await read<Hex>("digest", [calls, nonce, deadline]);
  const sig = toHex(pqcSign(signer.pqc.secretKey, bytes(digest)));
  return { nonce, deadline, sig, data: encodeFunctionData({ abi: ACC, functionName: "executeBatch", args: [calls, nonce, deadline, sig] }) };
}

async function simulate(data: Hex): Promise<string> {
  const r = await load("relayer");
  try {
    await chain.pub.call({ account: r.acc.evm as Hex, to: acct, data });
    return "PASSED (unexpected)";
  } catch {
    /* decode through simulateContract for the error name */
  }
  const dec = (await import("viem")).decodeFunctionData({ abi: ACC, data });
  try {
    await chain.pub.simulateContract({ account: chain.wallet(r).account, address: acct, abi: ACC, functionName: dec.functionName, args: dec.args as never });
    return "PASSED (unexpected)";
  } catch (e) {
    return why(e);
  }
}

const owner = await load("relayer");
const demo = await load("demo");
console.log(`account ${acct}, owner ${await read<Hex>("owner")}, relayer key owns it: ${(await read<Hex>("owner")).toLowerCase() === owner.acc.evm.toLowerCase()}`);

// window: relayer, scoped to the account only
const w = await chain.openWindow(owner.acc, { blocks: 1200n, maxTxs: 8n, maxValueUqor: 1_000_000_000n, allowedTargets: [acct] });
dep.recordTx({ label: "open EVM window (relayer, allowedTargets = the v2 account) for the proof run", lane: "native", from: owner.acc.cosmos, hash: w.hash });
await chain.settle(owner.acc.evm as Hex);

const self = (fn: string, args: unknown[]): Call => ({ target: acct, value: 0n, data: encodeFunctionData({ abi: ACC, functionName: fn, args }) });

// 1. timelock: queue, then cancel
const big: Call = { target: demo.acc.evm as Hex, value: parseEther("2"), data: "0x" };
const qn = await read<bigint>("queueNonce");
const id = keccak256(encodeAbiParameters(callTuple, [[big], qn]));
const q = await signed(owner.acc, [self("queue", [[big]])]);
await submit("timelock: PQ-signed queue of a 2 QOR transfer", q.data);
const [eta] = await read<[bigint, bigint]>("queued", [id]);
console.log(`  queued id ${id}, eta ${eta}`);
const c = await signed(owner.acc, [self("cancelQueued", [id])]);
await submit("timelock: PQ-signed cancelQueued (the owner cancels before the delay ends)", c.data);
const exec = encodeFunctionData({ abi: ACC, functionName: "executeQueued", args: [[big], qn] });
console.log(`  executeQueued after cancel: ${await simulate(exec)}`);

// 2. replay: send, then the same calldata again
const send = await signed(owner.acc, [{ target: demo.acc.evm as Hex, value: parseEther("0.01"), data: "0x" }]);
await submit("replay test: PQ-signed send of 0.01 QOR (first use of the signature)", send.data);
console.log(`  same signature again, simulated: ${await simulate(send.data)}`);
await submit("replay test: the SAME signed action submitted again", send.data, { expectRevert: await simulate(send.data) });

// 3. wrong signature: right digest, signed by a different ML-DSA-87 key
const stranger = generatePqcKeypair();
const bad = await signed({ pqc: stranger }, [{ target: demo.acc.evm as Hex, value: parseEther("0.01"), data: "0x" }]);
await submit("wrong-signature test: a valid digest signed by a different ML-DSA-87 key", bad.data, { expectRevert: await simulate(bad.data) });

// highlights for the docs page and README
const d = dep.read() as ReturnType<typeof dep.read> & { highlights?: { what: string; hash: string; gasUsed?: string | null; lane: string; status?: string }[] };
const pick = (frag: string) => [...d.txs].reverse().find((t) => t.label.startsWith(frag))!;
const add = (what: string, frag: string, status?: string) => {
  const t = pick(frag);
  d.highlights = (d.highlights ?? []).filter((h) => h.what !== what);
  d.highlights.push({ what, hash: t.hash, gasUsed: t.gasUsed ?? null, lane: t.lane, ...(status ? { status } : {}) });
};
add("Timelock: PQ-signed queue, then the owner cancels it", "timelock: PQ-signed cancelQueued");
add("Replay refused: the same signed action submitted twice reverts", "replay test: the SAME", "reverted");
add("Wrong signature refused: a different ML-DSA-87 key reverts", "wrong-signature test", "reverted");
dep.write(d as never);
console.log("done");
