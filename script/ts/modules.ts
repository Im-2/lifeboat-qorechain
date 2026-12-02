/**
 * modules.ts: deploys PQEscrow and PQDao to diana and runs each once, for real.
 *
 *   npx tsx script/ts/modules.ts setup   three v2 Lifeboat accounts (salt 1) for deployer, demo, relayer; fund them;
 *                                        deploy PQEscrow and PQDao (members = those accounts, quorum 2, 60 s vote);
 *                                        fund the DAO treasury
 *   npx tsx script/ts/modules.ts escrow  A creates a 0.5 QOR deal for B (arbitrator C); B's release is refused;
 *                                        A releases and B is paid
 *   npx tsx script/ts/modules.ts dao     A proposes a 0.2 QOR payout; A and B vote yes (two PQ-signed votes);
 *                                        after the vote window anyone executes it
 * Every module call is an executeBatch of the member's Lifeboat account, signed with the owner's ML-DSA-87 key
 * and relayed by `relayer` inside an allowedTargets-scoped EVM window.
 */
import { hexToBech32, pqcSign } from "@qorechain/sdk";
import { BaseError, ContractFunctionRevertedError, encodeFunctionData, parseEther, toHex, type Abi, type Hex } from "viem";
import { readFileSync } from "node:fs";
import { load } from "./lib/keys.ts";
import * as chain from "./lib/chain.ts";
import * as dep from "./lib/deployments.ts";

const art = (n: string, f = n) => JSON.parse(readFileSync(new URL(`../../out/${f}.sol/${n}.json`, import.meta.url), "utf8")) as { abi: Abi; bytecode: { object: Hex } };
const ACC = art("LifeboatAccount").abi;
const FAC = art("LifeboatFactory").abi;
const ESC = art("PQEscrow");
const DAO = art("PQDao");
const SALT1 = toHex(1n, { size: 32 });
const OWNERS = ["deployer", "demo", "relayer"] as const; // accounts A, B, C
const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
const bytes = (h: Hex) => Uint8Array.from(Buffer.from(h.slice(2), "hex"));
const d = () => dep.read();
const c = (k: string) => d().contracts[k] as Hex;

function why(e: unknown): string {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) return `${r.data?.errorName ?? r.shortMessage}${r.data?.args?.length ? "(" + r.data.args.map((a) => (typeof a === "string" ? a.slice(0, 18) : String(a))).join(",") + ")" : ""}`;
    return e.shortMessage;
  }
  return String(e);
}

async function relayerSend(label: string, to: Hex, data: Hex, value = 0n): Promise<Hex> {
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

const acct = (i: number) => d().contracts[`ModuleAccount${"ABC"[i]}`] as Hex;

type Call = { target: Hex; value: bigint; data: Hex };

async function signedBatch(i: number, calls: Call[]) {
  const owner = await load(OWNERS[i]);
  const a = acct(i);
  const read = <T,>(fn: string, args: unknown[] = []) => chain.pub.readContract({ address: a, abi: ACC, functionName: fn, args }) as Promise<T>;
  const nonce = await read<bigint>("nonce");
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1800);
  const digest = await read<Hex>("digest", [calls, nonce, deadline]);
  const sig = toHex(pqcSign(owner.acc.pqc.secretKey, bytes(digest)));
  return { a, args: [calls, nonce, deadline, sig] as const };
}

async function act(label: string, i: number, target: Hex, data: Hex, value = 0n) {
  const { a, args } = await signedBatch(i, [{ target, value, data }]);
  return relayerSend(label, a, encodeFunctionData({ abi: ACC, functionName: "executeBatch", args }));
}

async function simulateAct(i: number, target: Hex, data: Hex): Promise<string> {
  const { a, args } = await signedBatch(i, [{ target, value: 0n, data }]);
  const r = await load("relayer");
  try {
    await chain.pub.simulateContract({ account: chain.wallet(r).account, address: a, abi: ACC, functionName: "executeBatch", args });
    return "PASSED (unexpected)";
  } catch (e) {
    const m = why(e);
    const inner = /CallFailed\([^)]*\)/.test(m) ? m : m;
    return inner;
  }
}

async function windowFor(targets: Hex[], txs: bigint) {
  const r = await load("relayer");
  const { hash } = await chain.openWindow(r.acc, { blocks: 2400n, maxTxs: txs, maxValueUqor: 1_000_000_000n, allowedTargets: targets });
  dep.recordTx({ label: `open EVM window (relayer, allowedTargets x${targets.length})`, lane: "native", from: r.acc.cosmos, hash });
  console.log(`  relayer window opened ${hash}`);
  await chain.settle(r.acc.evm as Hex);
}

const stages: Record<string, () => Promise<void>> = {
  async setup() {
    const factory = c("LifeboatFactory");
    const x = d();
    // 1. three v2 accounts, created by the relayer inside a window scoped to the factory
    const owners = await Promise.all(OWNERS.map(load));
    const predicted = (await Promise.all(owners.map((o) => chain.pub.readContract({ address: factory, abi: FAC, functionName: "predict", args: [o.acc.evm, SALT1] })))) as Hex[];
    predicted.forEach((p, i) => (x.contracts[`ModuleAccount${"ABC"[i]}`] = p));
    dep.write(x);
    const missing = [];
    for (let i = 0; i < 3; i++) {
      const code = await chain.pub.getCode({ address: predicted[i] });
      if (!code || code === "0x") missing.push(i);
    }
    if (missing.length) {
      await windowFor([factory], BigInt(missing.length + 1));
      for (const i of missing) await relayerSend(`modules: create v2 Lifeboat account ${"ABC"[i]} for ${OWNERS[i]}`, factory, encodeFunctionData({ abi: FAC, functionName: "createAccount", args: [owners[i].acc.evm, SALT1] }));
    }
    // 2. deploy PQEscrow and PQDao from the deployer in an unscoped window
    const dpl = await load("deployer");
    if (!d().contracts.PQEscrow || !d().contracts.PQDao) {
      const w = await chain.openWindow(dpl.acc, { blocks: 600n, maxTxs: 3n, maxValueUqor: 1_500_000_000n });
      dep.recordTx({ label: "open EVM window (deployer, unscoped, for module deploys)", lane: "native", from: dpl.acc.cosmos, hash: w.hash });
      await chain.settle(dpl.acc.evm as Hex);
      const wc = chain.wallet(dpl);
      const deploy = async (name: string, a: { abi: Abi; bytecode: { object: Hex } }, args: unknown[]) => {
        const hash = await wc.deployContract({ abi: a.abi, bytecode: a.bytecode.object, args, chain: chain.diana, gas: 6_000_000n });
        const rc = await chain.pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
        console.log(`  deploy ${name} ${rc.contractAddress} gas ${rc.gasUsed}  ${hash}`);
        dep.recordTx({ label: `deploy ${name}`, lane: "evm", from: dpl.acc.cosmos, hash, gasUsed: rc.gasUsed.toString() });
        const y = d();
        y.contracts[name] = rc.contractAddress!;
        dep.write(y);
      };
      if (!d().contracts.PQEscrow) await deploy("PQEscrow", ESC, [factory]);
      if (!d().contracts.PQDao) await deploy("PQDao", DAO, [factory, predicted, 2, 60n]);
    }
    // 3. fund the accounts and the DAO treasury (native, hybrid-signed)
    for (let i = 0; i < 3; i++) {
      const h = await chain.sendQor(dpl.acc, hexToBech32(predicted[i], "qor"), 1_500_000n);
      dep.recordTx({ label: `modules: fund account ${"ABC"[i]} with 1.5 QOR`, lane: "native", from: dpl.acc.cosmos, hash: h });
      await sleep(7);
    }
    const t = await chain.sendQor(dpl.acc, hexToBech32(c("PQDao"), "qor"), 1_000_000n);
    dep.recordTx({ label: "modules: fund the PQDao treasury with 1 QOR", lane: "native", from: dpl.acc.cosmos, hash: t });
    console.log(`  accounts ${predicted.join(", ")}\n  escrow ${c("PQEscrow")}\n  dao ${c("PQDao")}`);
  },

  async escrow() {
    const esc = c("PQEscrow");
    await windowFor([esc, acct(0), acct(1), acct(2)], 6n);
    const id = (await chain.pub.readContract({ address: esc, abi: ESC.abi, functionName: "dealCount" })) as bigint;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
    await act("escrow: PQ-signed create (A deposits 0.5 QOR for B, arbitrator C)", 0, esc, encodeFunctionData({ abi: ESC.abi, functionName: "create", args: [acct(1), acct(2), deadline] }), parseEther("0.5"));
    console.log(`  B tries to release its own payout: ${await simulateAct(1, esc, encodeFunctionData({ abi: ESC.abi, functionName: "release", args: [id] }))}`);
    const before = await chain.pub.getBalance({ address: acct(1) });
    await act("escrow: PQ-signed release by A", 0, esc, encodeFunctionData({ abi: ESC.abi, functionName: "release", args: [id] }));
    const after = await chain.pub.getBalance({ address: acct(1) });
    console.log(`  B's account balance ${before} -> ${after} (+${after - before})`);
    console.log(`  second release: ${await simulateAct(0, esc, encodeFunctionData({ abi: ESC.abi, functionName: "release", args: [id] }))}`);
  },

  async dao() {
    const dao = c("PQDao");
    await windowFor([dao, acct(0), acct(1), acct(2)], 8n);
    const id = (await chain.pub.readContract({ address: dao, abi: DAO.abi, functionName: "proposalCount" })) as bigint;
    const payee = (await load("deployer")).acc.evm as Hex;
    await act("dao: PQ-signed propose (pay 0.2 QOR to deployer)", 0, dao, encodeFunctionData({ abi: DAO.abi, functionName: "propose", args: [payee, parseEther("0.2"), "0x"] }));
    await act("dao: PQ-signed vote YES by member A", 0, dao, encodeFunctionData({ abi: DAO.abi, functionName: "vote", args: [id, true] }));
    console.log(`  member A votes again: ${await simulateAct(0, dao, encodeFunctionData({ abi: DAO.abi, functionName: "vote", args: [id, true] }))}`);
    await act("dao: PQ-signed vote YES by member B", 1, dao, encodeFunctionData({ abi: DAO.abi, functionName: "vote", args: [id, true] }));
    const r = await load("relayer");
    try {
      await chain.pub.simulateContract({ account: chain.wallet(r).account, address: dao, abi: DAO.abi, functionName: "execute", args: [id] });
      console.log("  early execute: PASSED (unexpected)");
    } catch (e) {
      console.log(`  early execute refused: ${why(e)}`);
    }
    const p = (await chain.pub.readContract({ address: dao, abi: DAO.abi, functionName: "proposals", args: [id] })) as readonly [Hex, bigint, Hex, bigint, number, number, boolean];
    for (;;) {
      const b = await chain.pub.getBlock();
      if (b.timestamp >= p[3]) break;
      console.log(`  voting open for ${p[3] - b.timestamp}s more…`);
      await sleep(Math.min(Number(p[3] - b.timestamp) + 3, 20));
    }
    const before = await chain.pub.getBalance({ address: payee });
    await relayerSend("dao: execute the passed proposal (anyone may call)", dao, encodeFunctionData({ abi: DAO.abi, functionName: "execute", args: [id] }));
    console.log(`  payee balance ${before} -> ${await chain.pub.getBalance({ address: payee })}`);
  },
};

const s = process.argv[2];
if (!stages[s]) {
  console.error("stage: setup | escrow | dao");
  process.exit(1);
}
stages[s]().catch((e) => {
  console.error(why(e));
  process.exitCode = 1;
});
