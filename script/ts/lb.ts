/**
 * lb.ts: Lifeboat's diana command line. Keys come from %USERPROFILE%/.lifeboat (see lib/keys.ts).
 *
 *   npm run lb -- status                               addresses, QOR, PQC key, EVM window
 *   npm run lb -- register <name|all>                  register ML-DSA-87 key (classical tx, once)
 *   npm run lb -- window <name> <blocks> <txs> [uqor] [--targets=0x..,0x..] [--native]
 *   npm run lb -- fund <from> <to-name|qor1..> <QOR>   hybrid-signed QOR transfer (native lane)
 *   npm run lb -- record-deploy                        copy Foundry's broadcast into deployments/diana.json
 *   npm run lb -- create <owner> [salt] [QOR] [--relayer=name]
 *   npm run lb -- deposit <from> <owner> <QOR>
 *   npm run lb -- pqsend <owner> <to 0x|name> <QOR> [--relayer=name]
 *   npm run lb -- pqtoken <owner> <token> <to> <amount> [--relayer=name]
 *   npm run lb -- setlimit <owner> <qor|token> <amount> [--relayer=name]
 *   npm run lb -- attack <owner> <to> <QOR>            forged ML-DSA signature, simulated only
 *   npm run lb -- migrate <from> <owner>               one hybrid MsgSend: QOR above 1 QOR + fUSD/fETH/fBTC into owner's Lifeboat
 */
import { readFileSync, existsSync } from "node:fs";
import { generatePqcKeypair, pqcSign } from "@qorechain/sdk";
import {
  BaseError,
  ContractFunctionRevertedError,
  encodeFunctionData,
  erc20Abi,
  formatEther,
  parseEther,
  parseUnits,
  toHex,
  type Abi,
  type Hex,
} from "viem";
import { load, NAMES } from "./lib/keys.ts";
import * as chain from "./lib/chain.ts";
import * as dep from "./lib/deployments.ts";

const artifact = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../out/${name}.sol/${name}.json`, import.meta.url), "utf8")) as { abi: Abi };
const ACCOUNT_ABI = artifact("LifeboatAccount").abi;
const FACTORY_ABI = artifact("LifeboatFactory").abi;

const flags = Object.fromEntries(
  process.argv.filter((a) => a.startsWith("--")).map((a) => {
    const [k, v] = a.slice(2).split("=");
    return [k, v ?? "true"];
  }),
);
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));

function why(e: unknown): string {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) return `${r.data?.errorName ?? r.reason ?? r.shortMessage} ${r.data?.args ? JSON.stringify(r.data.args, (_, v) => (typeof v === "bigint" ? v.toString() : v)) : ""}`;
    return e.shortMessage;
  }
  return e instanceof Error ? e.message : String(e);
}

async function resolveAddr(x: string): Promise<Hex> {
  if (/^0x[0-9a-fA-F]{40}$/.test(x)) return x as Hex;
  if ((NAMES as readonly string[]).includes(x)) return (await load(x)).acc.evm as Hex;
  const t = dep.read().tokens[x];
  if (t) return t as Hex;
  throw new Error(`unknown address or name: ${x}`);
}

function factoryAddr(): Hex {
  const f = dep.read().contracts.LifeboatFactory;
  if (!f) throw new Error("no LifeboatFactory in deployments/diana.json (deploy, then npm run lb -- record-deploy)");
  return f as Hex;
}

async function lifeboatOf(owner: string): Promise<Hex> {
  const o = await load(owner);
  const a = (await chain.pub.readContract({ address: factoryAddr(), abi: FACTORY_ABI, functionName: "accountOf", args: [o.acc.evm] })) as Hex;
  if (/^0x0{40}$/.test(a)) throw new Error(`${owner} has no Lifeboat account yet (npm run lb -- create ${owner})`);
  return a;
}

/** Sends an EVM tx from `who`, waits, records label/hash/gas. */
async function sendEvm(label: string, who: string, req: { to: Hex; data?: Hex; value?: bigint }): Promise<Hex> {
  const a = await load(who);
  const w = chain.wallet(a);
  const est = await chain.pub.estimateGas({ account: w.account, ...req });
  const hash = await w.sendTransaction({ ...req, gas: (est * 13n) / 10n, chain: chain.diana });
  const r = await chain.pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  console.log(`  ${r.status === "success" ? "OK" : "REVERTED"} ${label}  tx ${hash}  gas ${r.gasUsed}`);
  console.log(`  ${chain.EXPLORER_TX}${hash}`);
  dep.recordTx({ label, lane: "evm", from: a.acc.cosmos, hash, gasUsed: r.gasUsed.toString() });
  if (r.status !== "success") throw new Error(`${label} reverted`);
  return hash;
}

/** Builds calls, signs the account's digest with the owner's ML-DSA-87 key, relays. */
async function pqExecute(label: string, owner: string, calls: { target: Hex; value: bigint; data: Hex }[]) {
  const o = await load(owner);
  const relayer = flags.relayer ?? "relayer";
  const acct = await lifeboatOf(owner);
  const nonce = (await chain.pub.readContract({ address: acct, abi: ACCOUNT_ABI, functionName: "nonce" })) as bigint;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 30 * 60);
  const digest = (await chain.pub.readContract({ address: acct, abi: ACCOUNT_ABI, functionName: "digest", args: [calls, nonce, deadline] })) as Hex;
  const sig = pqcSign(o.acc.pqc.secretKey, Uint8Array.from(Buffer.from(digest.slice(2), "hex")));
  console.log(`  ${owner} signs digest ${digest} (nonce ${nonce}) with ML-DSA-87: ${sig.length} bytes; relayer ${relayer}`);
  const data = encodeFunctionData({ abi: ACCOUNT_ABI, functionName: "executeBatch", args: [calls, nonce, deadline, toHex(sig)] });
  return sendEvm(label, relayer, { to: acct, data });
}

const commands: Record<string, () => Promise<void>> = {
  async status() {
    const d = dep.read();
    for (const n of NAMES) {
      const { acc } = await load(n);
      const [bal, pqc, w] = await Promise.all([chain.uqorBalance(acc.cosmos), chain.pqcRegistered(acc), chain.windowStatus(acc)]);
      console.log(`${n.padEnd(9)} ${acc.evm}  ${acc.cosmos}`);
      console.log(`          ${chain.fmtQor(bal)} QOR | PQC key: ${pqc} | window: ${w.found ? `${w.live ? "live" : "not usable"}, ${w.remainingBlocks} blocks, ${w.remainingTxs} txs, ${w.remainingValue} uqor` : "none"}`);
      d.accounts[n] = { ...(d.accounts[n] ?? { role: n }), evm: acc.evm, qor: acc.cosmos };
    }
    dep.write(d);
  },

  async register() {
    const who = args[1] === "all" ? [...NAMES] : [args[1]];
    for (const n of who) {
      const { acc } = await load(n);
      const h = await chain.registerKey(acc);
      if (!h) console.log(`${n}: already registered`);
      else {
        console.log(`${n}: registered, tx ${h}`);
        dep.recordTx({ label: `register ML-DSA-87 key (${n})`, lane: "native", from: acc.cosmos, hash: h });
      }
    }
  },

  async window() {
    const [, n, blocks = "600", txs = "3", uqor] = args;
    const { acc } = await load(n);
    const targets = flags.targets ? flags.targets.split(",") : undefined;
    const { hash, maxValue } = await chain.openWindow(acc, {
      blocks: BigInt(blocks),
      maxTxs: BigInt(txs),
      maxValueUqor: uqor ? BigInt(uqor) : undefined,
      allowedTargets: targets,
      nativeOnly: flags.native === "true",
    });
    console.log(`${n}: window opened, tx ${hash}: ${blocks} blocks, ${txs} txs, ${maxValue} uqor${targets ? `, targets ${targets.join(",")}` : ""}${flags.native ? ", nativeOnly" : ""}`);
    dep.recordTx({ label: `open EVM window (${n}${targets ? ", allowedTargets" : ""}${flags.native ? ", nativeOnly" : ""})`, lane: "native", from: acc.cosmos, hash });
    await chain.settle(acc.evm as Hex);
  },

  async fund() {
    const [, from, to, qor] = args;
    const f = await load(from);
    const toCosmos = to.startsWith("qor1") ? to : (await load(to)).acc.cosmos;
    const h = await chain.sendQor(f.acc, toCosmos, BigInt(Math.round(Number(qor) * 1e6)));
    console.log(`sent ${qor} QOR ${from} -> ${toCosmos}, tx ${h}`);
    dep.recordTx({ label: `fund ${to} with ${qor} QOR`, lane: "native", from: f.acc.cosmos, hash: h });
  },

  async "record-deploy"() {
    const f = "broadcast/Deploy.s.sol/9800/run-latest.json";
    if (!existsSync(f)) throw new Error(`${f} not found`);
    const run = JSON.parse(readFileSync(f, "utf8")) as {
      transactions: { contractName?: string; contractAddress?: string; hash: string; transactionType: string }[];
      receipts: { transactionHash: string; gasUsed: string; from: string }[];
    };
    const d = dep.read();
    for (const t of run.transactions.filter((x) => x.transactionType === "CREATE")) {
      const r = run.receipts.find((x) => x.transactionHash === t.hash);
      d.contracts[t.contractName!] = t.contractAddress!;
      d.txs.push({ label: `deploy ${t.contractName}`, lane: "evm", from: r?.from ?? "", hash: t.hash, gasUsed: r ? BigInt(r.gasUsed).toString() : undefined, at: new Date().toISOString() });
      console.log(`${t.contractName} ${t.contractAddress}  tx ${t.hash}`);
    }
    dep.write(d);
  },

  async create() {
    const [, owner, salt = "0", qor = "0"] = args;
    const o = await load(owner);
    const saltHex = toHex(BigInt(salt), { size: 32 });
    const predicted = (await chain.pub.readContract({ address: factoryAddr(), abi: FACTORY_ABI, functionName: "predict", args: [o.acc.evm, saltHex] })) as Hex;
    console.log(`  ${owner}'s Lifeboat account will be ${predicted}`);
    const data = encodeFunctionData({ abi: FACTORY_ABI, functionName: "createAccount", args: [o.acc.evm, saltHex] });
    await sendEvm(`create Lifeboat account for ${owner}`, flags.relayer ?? "relayer", { to: factoryAddr(), data, value: parseEther(qor) });
    const d = dep.read();
    d.accounts[owner] = { ...(d.accounts[owner] ?? { role: owner, evm: o.acc.evm, qor: o.acc.cosmos }), lifeboat: predicted };
    dep.write(d);
  },

  async deposit() {
    const [, from, owner, qor] = args;
    await sendEvm(`deposit ${qor} QOR into ${owner}'s Lifeboat`, from, { to: await lifeboatOf(owner), value: parseEther(qor) });
  },

  async pqsend() {
    const [, owner, to, qor] = args;
    await pqExecute(`PQ-signed send ${qor} QOR from ${owner}'s Lifeboat`, owner, [{ target: await resolveAddr(to), value: parseEther(qor), data: "0x" }]);
  },

  async pqtoken() {
    const [, owner, token, to, amount] = args;
    const t = await resolveAddr(token);
    const dec = (await chain.pub.readContract({ address: t, abi: erc20Abi, functionName: "decimals" })) as number;
    const data = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [await resolveAddr(to), parseUnits(amount, dec)] });
    await pqExecute(`PQ-signed ${amount} ${token} transfer from ${owner}'s Lifeboat`, owner, [{ target: t, value: 0n, data }]);
  },

  async setlimit() {
    const [, owner, token, amount] = args;
    const acct = await lifeboatOf(owner);
    const t = token === "qor" ? ("0x0000000000000000000000000000000000000000" as Hex) : await resolveAddr(token);
    const cap = token === "qor" ? parseEther(amount) : parseUnits(amount, (await chain.pub.readContract({ address: t, abi: erc20Abi, functionName: "decimals" })) as number);
    const data = encodeFunctionData({ abi: ACCOUNT_ABI, functionName: "setLimit", args: [t, cap] });
    await pqExecute(`PQ-signed setLimit(${token}, ${amount})`, owner, [{ target: acct, value: 0n, data }]);
  },

  async attack() {
    const [, owner, to, qor] = args;
    const acct = await lifeboatOf(owner);
    const calls = [{ target: await resolveAddr(to), value: parseEther(qor), data: "0x" as Hex }];
    const nonce = (await chain.pub.readContract({ address: acct, abi: ACCOUNT_ABI, functionName: "nonce" })) as bigint;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    const digest = (await chain.pub.readContract({ address: acct, abi: ACCOUNT_ABI, functionName: "digest", args: [calls, nonce, deadline] })) as Hex;
    const forged = pqcSign(generatePqcKeypair().secretKey, Uint8Array.from(Buffer.from(digest.slice(2), "hex")));
    const relayer = await load(flags.relayer ?? "relayer");
    try {
      await chain.pub.simulateContract({ account: chain.wallet(relayer).account, address: acct, abi: ACCOUNT_ABI, functionName: "executeBatch", args: [calls, nonce, deadline, toHex(forged)] });
      console.log("  UNEXPECTED: forged signature passed simulation");
      process.exitCode = 1;
    } catch (e) {
      console.log(`  BLOCKED by ${owner}'s Lifeboat on diana: ${why(e)}`);
    }
  },

  async migrate() {
    const [, from, owner] = args;
    const f = await load(from);
    const dest = await lifeboatOf(owner);
    const { hexToBech32 } = await import("@qorechain/sdk");
    const coins: { denom: string; amount: string }[] = [];
    const qor = await chain.uqorBalance(f.acc.cosmos);
    if (qor > 1_200_000n) coins.push({ denom: "uqor", amount: (qor - 1_200_000n).toString() });
    for (const [sym, t] of Object.entries({ fUSD: "0x97143B771D34ddb9130b807b135Ae675A5a963CA", fETH: "0x02292293c13880a26242690eb70a0e42B8E91c28", fBTC: "0x4604e7E45b2ecdbfbDc157103f5B2b62cb16451A" })) {
      const b = (await chain.pub.readContract({ address: t as Hex, abi: erc20Abi, functionName: "balanceOf", args: [f.acc.evm as Hex] })) as bigint;
      if (b > 0n) coins.push({ denom: `erc20:${t}`, amount: b.toString() });
      if (b > 0n) console.log(`  ${sym}: ${b}`);
    }
    coins.sort((a, b) => (a.denom < b.denom ? -1 : 1));
    const msg = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: f.acc.cosmos, toAddress: hexToBech32(dest, "qor"), amount: coins } };
    const h = await chain.broadcastNative(f.acc, "hybrid", [msg as never]);
    console.log(`  migrated ${coins.map((c) => `${c.amount} ${c.denom}`).join(", ")} -> ${dest}, tx ${h}`);
    dep.recordTx({ label: `migrate ${from} -> ${owner}'s Lifeboat (one hybrid MsgSend)`, lane: "native", from: f.acc.cosmos, hash: h });
  },

  async balances() {
    const d = dep.read();
    for (const [n, a] of Object.entries(d.accounts)) {
      for (const addr of [a.evm, a.lifeboat].filter(Boolean) as Hex[]) {
        const qor = await chain.pub.getBalance({ address: addr });
        console.log(`${n.padEnd(9)} ${addr} ${formatEther(qor)} QOR`);
      }
    }
  },
};

const cmd = args[0] ?? "status";
const run = commands[cmd];
if (!run) {
  console.error(`unknown command ${cmd}; see the header of script/ts/lb.ts`);
  process.exit(1);
}
run().catch((e) => {
  console.error(why(e));
  process.exitCode = 1;
});
