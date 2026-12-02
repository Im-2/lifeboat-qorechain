/**
 * Q-Day readiness score (0-100) for any address, read-only, straight from diana.
 * Scoring follows LIFEBOAT_SPEC.md:
 *   30  ML-DSA-87 key registered (and proven)          pqcKeyStatus precompile
 *   40  funds held in a Lifeboat account, not the EOA  balances of QOR, fUSD, fETH, fBTC
 *   15  no open ERC-20 approvals to unknown spenders   Approval logs (last 14 days) + allowance()
 *   15  guardians configured                           read from the account (recovery module)
 */
import { erc20Abi, formatUnits, isAddress, parseAbi, getAddress, type Hex } from "viem";
import { to } from "./nav";
import { bech32ToHex } from "@qorechain/sdk";
import { FACTORY, TOKENS } from "../config";
import { BLOCK_SECONDS, keyStatus, lifeboatOf as findLifeboat, pub, scanLogs, type KeyStatus } from "./chain";

const ACCOUNT_PROBE_ABI = parseAbi([
  "function owner() view returns (address)",
  "function keyHash() view returns (bytes32)",
  "function guardians() view returns (address[])",
  "function guardianThreshold() view returns (uint8)",
]);
const APPROVAL = parseAbi(["event Approval(address indexed owner, address indexed spender, uint256 value)"])[0];

/** QOR the owner may keep outside for fees without it counting as exposed. */
export const GAS_RESERVE_WEI = 10n ** 18n;
/** diana answers a 10,000-block log query in ~2 s, so the scan covers a recent window, stated in the UI. */
export const APPROVAL_SCAN_DAYS = 3;

export type Level = "ok" | "warn" | "bad" | "off";

export interface Signal {
  key: "pqkey" | "funds" | "approvals" | "guardians";
  title: string;
  points: number;
  max: number;
  level: Level;
  detail: string;
}

export interface Exposure {
  kind: "balance" | "approval" | "key";
  asset: string;
  amount: string;
  detail: string;
  fix: { label: string; href: string };
  token?: Hex;
  spender?: Hex;
}

export interface Report {
  input: string;
  address: Hex;
  scannedAccount: boolean;
  lifeboat: Hex | null;
  key: KeyStatus | null;
  score: number;
  signals: Signal[];
  exposures: Exposure[];
  assets: { symbol: string; outside: string; inside: string }[];
  scannedBlocks: [bigint, bigint] | null;
}

export function parseAddress(input: string): Hex {
  const s = input.trim();
  if (/^qor1[0-9a-z]{38,}$/.test(s)) return getAddress(bech32ToHex(s)) as Hex;
  if (isAddress(s)) return getAddress(s);
  throw new Error("Enter a 0x… EVM address or a qor1… QoreChain address.");
}

async function lifeboatOf(owner: Hex): Promise<Hex | null> {
  return (await findLifeboat(owner))?.account ?? null;
}

async function asLifeboatAccount(addr: Hex): Promise<Hex | null> {
  const code = await pub.getCode({ address: addr }).catch(() => undefined);
  if (!code || code === "0x") return null;
  try {
    await pub.readContract({ address: addr, abi: ACCOUNT_PROBE_ABI, functionName: "keyHash" });
    return (await pub.readContract({ address: addr, abi: ACCOUNT_PROBE_ABI, functionName: "owner" })) as Hex;
  } catch {
    return null;
  }
}

export async function scan(input: string, onProgress?: (msg: string) => void): Promise<Report> {
  let address = parseAddress(input);
  let scannedAccount = false;
  onProgress?.("Reading the key registry…");
  const owner = await asLifeboatAccount(address);
  if (owner) {
    scannedAccount = true;
    address = getAddress(owner);
  }
  const [key, lifeboat] = await Promise.all([keyStatus(address).catch(() => null), lifeboatOf(address)]);
  const signals: Signal[] = [];
  const exposures: Exposure[] = [];

  // 1. key
  if (!key) {
    signals.push({ key: "pqkey", title: "ML-DSA-87 key", points: 0, max: 30, level: "off", detail: "pqcKeyStatus could not be read." });
  } else if (key.registered && key.proven && key.algorithmId === 1) {
    signals.push({ key: "pqkey", title: "ML-DSA-87 key", points: 30, max: 30, level: "ok", detail: `Registered on chain with a proof of possession (${key.pubkeyBytes.toLocaleString()}-byte public key).` });
  } else if (key.registered) {
    signals.push({ key: "pqkey", title: "ML-DSA-87 key", points: 15, max: 30, level: "warn", detail: "Registered, but without a proof of possession. Lifeboat requires a proven key." });
  } else {
    signals.push({ key: "pqkey", title: "ML-DSA-87 key", points: 0, max: 30, level: "bad", detail: "No post-quantum key registered. This address can only sign with ECDSA." });
    exposures.push({ kind: "key", asset: "Signing key", amount: "ECDSA only", detail: "Register an ML-DSA-87 key next to the classical key.", fix: { label: "Register a key", href: to("account") } });
  }

  // 2. funds
  onProgress?.("Reading balances…");
  const assets: Report["assets"] = [];
  const shares: number[] = [];
  const [qorOut, qorIn] = await Promise.all([
    pub.getBalance({ address }),
    lifeboat ? pub.getBalance({ address: lifeboat }) : Promise.resolve(0n),
  ]);
  const qorExposed = qorOut > GAS_RESERVE_WEI ? qorOut - GAS_RESERVE_WEI : 0n;
  assets.push({ symbol: "QOR", outside: formatUnits(qorOut, 18), inside: formatUnits(qorIn, 18) });
  if (qorExposed + qorIn > 0n) shares.push(Number((qorIn * 10_000n) / (qorExposed + qorIn)) / 10_000);
  if (qorExposed > 0n) {
    exposures.push({ kind: "balance", asset: "QOR", amount: formatUnits(qorExposed, 18), detail: "Held by the ECDSA address (1 QOR kept for fees is not counted).", fix: { label: "Move to Lifeboat", href: to("migrate") } });
  }
  const tokenBalances = await Promise.all(
    TOKENS.map(async (t) => {
      const [out, inside] = await Promise.all([
        pub.readContract({ address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [address] }),
        lifeboat ? pub.readContract({ address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [lifeboat] }) : Promise.resolve(0n),
      ]);
      return { t, out, inside };
    }),
  );
  for (const { t, out, inside } of tokenBalances) {
    assets.push({ symbol: t.symbol, outside: formatUnits(out, t.decimals), inside: formatUnits(inside, t.decimals) });
    if (out + inside > 0n) shares.push(Number((inside * 10_000n) / (out + inside)) / 10_000);
    if (out > 0n) {
      exposures.push({ kind: "balance", asset: t.symbol, amount: formatUnits(out, t.decimals), detail: "Held by the ECDSA address.", fix: { label: "Move to Lifeboat", href: to("migrate") }, token: t.address });
    }
  }
  const share = shares.length ? shares.reduce((a, b) => a + b, 0) / shares.length : 0;
  const fundPts = Math.round(40 * share);
  signals.push({
    key: "funds",
    title: "Funds inside Lifeboat",
    points: fundPts,
    max: 40,
    level: shares.length === 0 ? "off" : share >= 0.999 ? "ok" : share > 0 ? "warn" : "bad",
    detail: !lifeboat
      ? shares.length
        ? "No Lifeboat account yet: every balance sits behind the ECDSA key."
        : "No Lifeboat account and nothing to protect yet."
      : `${Math.round(share * 100)}% inside the Lifeboat account, averaged per asset (no testnet price feed, so each asset counts equally).`,
  });

  // 3. approvals
  onProgress?.(`Scanning ${APPROVAL_SCAN_DAYS} days of approvals…`);
  let scannedBlocks: [bigint, bigint] | null = null;
  try {
    const latest = await pub.getBlockNumber();
    const span = BigInt(Math.round((APPROVAL_SCAN_DAYS * 86_400) / BLOCK_SECONDS));
    const from = latest > span ? latest - span : 0n;
    scannedBlocks = [from, latest];
    const logs = await scanLogs(
      (fromBlock, toBlock) =>
        pub.getLogs({ address: TOKENS.map((t) => t.address), event: APPROVAL, args: { owner: address }, fromBlock, toBlock }),
      from,
      latest,
    );
    const pairs = new Map<string, { token: Hex; spender: Hex }>();
    for (const l of logs) pairs.set(`${l.address}:${l.args.spender}`, { token: getAddress(l.address), spender: getAddress(l.args.spender!) });
    const known = new Set([lifeboat?.toLowerCase(), FACTORY?.toLowerCase()].filter(Boolean));
    let open = 0;
    for (const { token, spender } of pairs.values()) {
      if (known.has(spender.toLowerCase())) continue;
      const allowance = await pub.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [address, spender] });
      if (allowance === 0n) continue;
      open++;
      const t = TOKENS.find((x) => x.address.toLowerCase() === token.toLowerCase())!;
      const unlimited = allowance >= 2n ** 255n;
      exposures.push({
        kind: "approval",
        asset: t.symbol,
        amount: unlimited ? "unlimited" : formatUnits(allowance, t.decimals),
        detail: `Spender ${spender} can move this without any signature from you.`,
        fix: { label: "Revoke", href: to("migrate") },
        token,
        spender,
      });
    }
    signals.push({
      key: "approvals",
      title: "Open approvals",
      points: open === 0 ? 15 : 0,
      max: 15,
      level: open === 0 ? "ok" : "bad",
      detail: open === 0 ? `No open fUSD/fETH/fBTC approvals to unknown spenders in the last ${APPROVAL_SCAN_DAYS} days.` : `${open} open approval${open > 1 ? "s" : ""} to unknown spenders.`,
    });
  } catch {
    signals.push({ key: "approvals", title: "Open approvals", points: 0, max: 15, level: "off", detail: "Approval logs could not be read." });
  }

  // 4. guardians (LifeboatAccount v2)
  let guardianSignal: Signal = { key: "guardians", title: "Guardians", points: 0, max: 15, level: "off", detail: "No Lifeboat account, so no guardians." };
  if (lifeboat) {
    try {
      const [gs, k] = await Promise.all([
        pub.readContract({ address: lifeboat, abi: ACCOUNT_PROBE_ABI, functionName: "guardians" }),
        pub.readContract({ address: lifeboat, abi: ACCOUNT_PROBE_ABI, functionName: "guardianThreshold" }),
      ]);
      if (k > 0) {
        guardianSignal = { key: "guardians", title: "Guardians", points: 15, max: 15, level: "ok", detail: `${k} of ${gs.length} guardians, each with a pinned ML-DSA-87 key, can recover the account after the security delay; the owner can cancel.` };
      } else {
        guardianSignal = { key: "guardians", title: "Guardians", points: 0, max: 15, level: "bad", detail: "No guardians: if the PQ key is lost, the funds are stuck." };
        exposures.push({ kind: "key", asset: "Recovery", amount: "no guardians", detail: "Set k-of-n guardians so a lost key is not a lost account.", fix: { label: "Add guardians", href: to("recovery") } });
      }
    } catch {
      guardianSignal = { key: "guardians", title: "Guardians", points: 0, max: 15, level: "off", detail: "This is a v1 account, which has no guardian recovery. A v2 account adds it." };
    }
  }
  signals.push(guardianSignal);

  const score = signals.reduce((a, s) => a + s.points, 0);
  return { input, address, scannedAccount, lifeboat, key, score, signals, exposures, assets, scannedBlocks };
}
