/**
 * stretch.ts: runs the v2 safety features once, for real, on diana, and records every tx.
 *
 *   npx tsx script/ts/stretch.ts setup     create deployer's v2 account, fund it, PQ-signed batch:
 *                                          setSecurityDelay(60s), setLargeThreshold(QOR, 1), setGuardians([relayer, demo], 2)
 *   npx tsx script/ts/stretch.ts timelock  2 QOR direct send is refused (NeedsTimelock, simulated); queue it
 *                                          with a PQ signature; wait the delay; anyone executes it
 *   npx tsx script/ts/stretch.ts recover   guardians relayer + demo sign; recovery to `demo`; wait; finalize;
 *                                          old key now refused (simulated), new owner spends
 *   npx tsx script/ts/stretch.ts rotate    owner demo proposes rotation to `relayer`; relayer's key accepts;
 *                                          wait; finalize; relayer's key spends
 * Every EVM transaction is relayed by `relayer` through its scoped window.
 */
import { pqcSign } from "@qorechain/sdk";
import { BaseError, ContractFunctionRevertedError, encodeFunctionData, parseEther, toHex, type Abi, type Hex } from "viem";
import { readFileSync } from "node:fs";
import { load } from "./lib/keys.ts";
import * as chain from "./lib/chain.ts";
import * as dep from "./lib/deployments.ts";

const art = (n: string) => JSON.parse(readFileSync(new URL(`../../out/${n}.sol/${n}.json`, import.meta.url), "utf8")) as { abi: Abi };
const ACC = art("LifeboatAccount").abi;
const FAC = art("LifeboatFactory").abi;
const ZERO = "0x0000000000000000000000000000000000000000" as Hex;
const SALT = toHex(0n, { size: 32 });

const d = () => dep.read();
const factory = () => d().contracts.LifeboatFactory as Hex;
const acct = () => {
  const a = d().contracts.StretchAccount;
  if (!a) throw new Error("run setup first");
  return a as Hex;
};
const read = <T>(fn: string, args: unknown[] = []) => chain.pub.readContract({ address: acct(), abi: ACC, functionName: fn, args }) as Promise<T>;
const bytes = (h: Hex) => Uint8Array.from(Buffer.from(h.slice(2), "hex"));
const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

function why(e: unknown): string {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) return r.data?.errorName ?? r.shortMessage;
    return e.shortMessage;
  }
  return String(e);
}

async function send(label: string, to: Hex, data: Hex, value = 0n): Promise<Hex> {
  const r = await load("relayer");
  const w = chain.wallet(r);
  const est = await chain.pub.estimateGas({ account: w.account, to, data, value });
  const hash = await w.sendTransaction({ to, data, value, gas: (est * 13n) / 10n, chain: chain.diana });
  const rc = await chain.pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  console.log(`  ${rc.status === "success" ? "OK" : "REVERTED"} ${label}  ${hash}  gas ${rc.gasUsed}`);
  dep.recordTx({ label, lane: "evm", from: r.acc.cosmos, hash, gasUsed: rc.gasUsed.toString() });
  if (rc.status !== "success") throw new Error(`${label} reverted`);
  return hash;
}

type Call = { target: Hex; value: bigint; data: Hex };

/** Owner `signer` signs an executeBatch digest with ML-DSA-87; relayer submits. */
async function pq(label: string, signer: string, calls: Call[]) {
  const s = await load(signer);
  const nonce = await read<bigint>("nonce");
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1800);
  const digest = await read<Hex>("digest", [calls, nonce, deadline]);
  const sig = toHex(pqcSign(s.acc.pqc.secretKey, bytes(digest)));
  return send(label, acct(), encodeFunctionData({ abi: ACC, functionName: "executeBatch", args: [calls, nonce, deadline, sig] }));
}

async function simulatePq(signer: string, calls: Call[]): Promise<string> {
  const s = await load(signer);
  const r = await load("relayer");
  const nonce = await read<bigint>("nonce");
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1800);
  const digest = await read<Hex>("digest", [calls, nonce, deadline]);
  const sig = toHex(pqcSign(s.acc.pqc.secretKey, bytes(digest)));
  try {
    await chain.pub.simulateContract({ account: chain.wallet(r).account, address: acct(), abi: ACC, functionName: "executeBatch", args: [calls, nonce, deadline, sig] });
    return "PASSED (unexpected)";
  } catch (e) {
    return why(e);
  }
}

const self = (fn: string, args: unknown[]): Call => ({ target: acct(), value: 0n, data: encodeFunctionData({ abi: ACC, functionName: fn, args }) });

async function waitUntil(eta: bigint) {
  for (;;) {
    const b = await chain.pub.getBlock();
    if (b.timestamp >= eta) return;
    const left = Number(eta - b.timestamp);
    console.log(`  waiting ${left}s for the security delay…`);
    await sleep(Math.min(left + 3, 30));
  }
}

const stages: Record<string, () => Promise<void>> = {
  async setup() {
    const deployer = await load("deployer");
    const predicted = (await chain.pub.readContract({ address: factory(), abi: FAC, functionName: "predict", args: [deployer.acc.evm, SALT] })) as Hex;
    const code = await chain.pub.getCode({ address: predicted });
    if (!code || code === "0x") {
      await send("v2: create Lifeboat account for deployer", factory(), encodeFunctionData({ abi: FAC, functionName: "createAccount", args: [deployer.acc.evm, SALT] }));
    }
    const x = d();
    x.contracts.StretchAccount = predicted;
    dep.write(x);
    const { hexToBech32 } = await import("@qorechain/sdk");
    const h = await chain.sendQor(deployer.acc, hexToBech32(predicted, "qor"), 6_000_000n);
    console.log(`  funded ${predicted} with 6 QOR (native), ${h}`);
    dep.recordTx({ label: "v2: fund stretch account with 6 QOR", lane: "native", from: deployer.acc.cosmos, hash: h });
    await sleep(7);
    const relayer = await load("relayer");
    const demo = await load("demo");
    await pq("v2: PQ-signed batch setSecurityDelay(60) + setLargeThreshold(QOR, 1) + setGuardians([relayer, demo], 2)", "deployer", [
      self("setSecurityDelay", [60n]),
      self("setLargeThreshold", [ZERO, parseEther("1")]),
      self("setGuardians", [[relayer.acc.evm, demo.acc.evm], 2]),
    ]);
    console.log(`  guardians ${(await read<Hex[]>("guardians")).join(", ")} threshold ${await read<number>("guardianThreshold")} delay ${await read<bigint>("securityDelay")}s`);
  },

  async timelock() {
    const owner = (await read<Hex>("owner")).toLowerCase();
    const signer = await nameOf(owner);
    const demo = await load("demo");
    const big: Call = { target: demo.acc.evm as Hex, value: parseEther("2"), data: "0x" };
    console.log(`  direct 2 QOR send, signed by ${signer}: ${await simulatePq(signer, [big])}`);
    const qn = await read<bigint>("queueNonce");
    await pq("v2: PQ-signed queue(2 QOR to demo) behind the timelock", signer, [self("queue", [[big]])]);
    const id = (await import("viem")).keccak256(
      (await import("viem")).encodeAbiParameters([{ type: "tuple[]", components: [{ name: "target", type: "address" }, { name: "value", type: "uint256" }, { name: "data", type: "bytes" }] }, { type: "uint256" }], [[big], qn]),
    );
    const [eta] = await read<[bigint, bigint]>("queued", [id]);
    console.log(`  queued id ${id} eta ${eta}`);
    try {
      await chain.pub.simulateContract({ account: chain.wallet(await load("relayer")).account, address: acct(), abi: ACC, functionName: "executeQueued", args: [[big], qn] });
      console.log("  early execute: PASSED (unexpected)");
    } catch (e) {
      console.log(`  early execute refused: ${why(e)}`);
    }
    await waitUntil(eta);
    await send("v2: executeQueued after the delay (anyone may call)", acct(), encodeFunctionData({ abi: ACC, functionName: "executeQueued", args: [[big], qn] }));
  },

  async recover() {
    const relayer = await load("relayer");
    const demo = await load("demo");
    const { keccak256 } = await import("viem");
    const { fetchPqcStatus } = await import("@qorechain/sdk");
    void fetchPqcStatus;
    const newKeyHash = keccak256(toHex(demo.acc.pqc.publicKey));
    const rd = await read<Hex>("recoveryDigest", [demo.acc.evm, newKeyHash]);
    const sigs = [relayer, demo].map((g) => toHex(pqcSign(g.acc.pqc.secretKey, bytes(rd))));
    // one guardian alone is refused
    try {
      await chain.pub.simulateContract({ account: chain.wallet(relayer).account, address: acct(), abi: ACC, functionName: "startRecovery", args: [demo.acc.evm, [0n], [sigs[0]]] });
      console.log("  single guardian: PASSED (unexpected)");
    } catch (e) {
      console.log(`  single guardian refused: ${why(e)}`);
    }
    await send("v2: startRecovery to demo with 2-of-2 guardian ML-DSA-87 signatures", acct(), encodeFunctionData({ abi: ACC, functionName: "startRecovery", args: [demo.acc.evm, [0n, 1n], sigs] }));
    const [, , eta] = await read<[Hex, Hex, bigint]>("pendingRecovery");
    await waitUntil(eta);
    await send("v2: finalizeRecovery after the delay", acct(), encodeFunctionData({ abi: ACC, functionName: "finalizeRecovery", args: [] }));
    console.log(`  owner now ${await read<Hex>("owner")}`);
    const tiny: Call = { target: relayer.acc.evm as Hex, value: parseEther("0.1"), data: "0x" };
    console.log(`  old owner (deployer) key now: ${await simulatePq("deployer", [tiny])}`);
    await pq("v2: PQ-signed send 0.1 QOR by the recovered owner (demo key)", "demo", [tiny]);
  },

  async rotate() {
    const relayer = await load("relayer");
    const { keccak256 } = await import("viem");
    const newKeyHash = keccak256(toHex(relayer.acc.pqc.publicKey));
    const owner = await nameOf((await read<Hex>("owner")).toLowerCase());
    await pq(`v2: PQ-signed proposeRotation to relayer (signed by current owner ${owner})`, owner, [self("proposeRotation", [relayer.acc.evm, newKeyHash])]);
    const rdig = await read<Hex>("rotationDigest");
    const newSig = toHex(pqcSign(relayer.acc.pqc.secretKey, bytes(rdig)));
    await send("v2: acceptRotation signed by the NEW key (proof of possession)", acct(), encodeFunctionData({ abi: ACC, functionName: "acceptRotation", args: [newSig] }));
    const [, , eta] = await read<[Hex, Hex, bigint]>("pendingRotation");
    await waitUntil(eta);
    await send("v2: finalizeRotation after the delay", acct(), encodeFunctionData({ abi: ACC, functionName: "finalizeRotation", args: [] }));
    const demo = await load("demo");
    const tiny: Call = { target: demo.acc.evm as Hex, value: parseEther("0.1"), data: "0x" };
    console.log(`  previous owner (${owner}) key now: ${await simulatePq(owner, [tiny])}`);
    await pq("v2: PQ-signed send 0.1 QOR by the rotated key (relayer)", "relayer", [tiny]);
  },
};

async function nameOf(addr: string): Promise<string> {
  for (const n of ["deployer", "relayer", "demo"]) if ((await load(n)).acc.evm.toLowerCase() === addr) return n;
  throw new Error(`no local key for owner ${addr}`);
}

const st = process.argv[2];
if (!stages[st]) {
  console.error("stage: setup | timelock | recover | rotate");
  process.exit(1);
}
stages[st]().catch((e) => {
  console.error(why(e));
  process.exitCode = 1;
});
