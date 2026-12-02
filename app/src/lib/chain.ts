/** Read-only chain access for the static app: EVM JSON-RPC only (CORS-enabled), no backend. */
import { createPublicClient, http, parseAbi, parseAbiItem, type Hex, type Log } from "viem";
import { diana, EVM_RPC, FACTORIES, FACTORY, PQC_KEY_STATUS } from "../config";

const earliest = () => FACTORIES.reduce((m, f) => (f.fromBlock < m ? f.fromBlock : m), FACTORIES[0]?.fromBlock ?? 0n);

export const pub = createPublicClient({ chain: diana, transport: http(EVM_RPC, { retryCount: 3 }) });

export const KEY_STATUS_ABI = parseAbi([
  "function pqcKeyStatus(address account) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)",
]);
export const ACCOUNT_CREATED = parseAbiItem(
  "event AccountCreated(address indexed owner, address indexed account, bytes32 salt, bytes32 keyHash)",
);
export const ACTION_EXECUTED = parseAbiItem(
  "event ActionExecuted(bytes32 indexed digest, address indexed target, uint256 value, uint256 nonce)",
);

export interface KeyStatus {
  registered: boolean;
  algorithmId: number;
  pubkeyBytes: number;
  proven: boolean;
}

/** Reads `pqcKeyStatus` from the precompile at 0x..0a02 (diana only). */
export async function keyStatus(addr: Hex): Promise<KeyStatus> {
  const [registered, algorithmId, pubkey, proven] = await pub.readContract({
    address: PQC_KEY_STATUS,
    abi: KEY_STATUS_ABI,
    functionName: "pqcKeyStatus",
    args: [addr],
  });
  return { registered, algorithmId, pubkeyBytes: (pubkey.length - 2) / 2, proven };
}

/** diana refuses eth_getLogs ranges over 10,000 blocks (verified), so long scans run in parallel chunks. */
export const LOG_RANGE = 10_000n;
/** Measured on diana: ~1.46 s per block. */
export const BLOCK_SECONDS = 1.46;

export async function scanLogs<T extends Log>(
  fetchRange: (from: bigint, to: bigint) => Promise<T[]>,
  fromBlock: bigint,
  toBlock?: bigint,
  concurrency = 8,
): Promise<T[]> {
  const latest = toBlock ?? (await pub.getBlockNumber());
  const ranges: [bigint, bigint][] = [];
  for (let f = fromBlock; f <= latest; f += LOG_RANGE) {
    ranges.push([f, f + LOG_RANGE - 1n > latest ? latest : f + LOG_RANGE - 1n]);
  }
  const out: T[][] = new Array(ranges.length);
  let next = 0;
  const worker = async () => {
    while (next < ranges.length) {
      const i = next++;
      out[i] = await fetchRange(ranges[i][0], ranges[i][1]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, ranges.length) }, worker));
  return out.flat();
}

export interface CreatedAccount {
  owner: Hex;
  account: Hex;
  block: bigint;
  tx: Hex;
}

export async function createdAccounts(): Promise<CreatedAccount[]> {
  if (!FACTORIES.length) return [];
  const logs = await scanLogs(
    (fromBlock, toBlock) => pub.getLogs({ address: FACTORIES.map((f) => f.address), event: ACCOUNT_CREATED, fromBlock, toBlock }),
    earliest(),
  );
  return logs.map((l) => ({
    owner: l.args.owner as Hex,
    account: l.args.account as Hex,
    block: l.blockNumber!,
    tx: l.transactionHash!,
  }));
}

export async function actionLogs(accounts: Hex[]) {
  if (!accounts.length) return [];
  return scanLogs(
    (fromBlock, toBlock) => pub.getLogs({ address: accounts, event: ACTION_EXECUTED, fromBlock, toBlock }),
    earliest(),
  );
}

const LOOKUP_ABI = [
  { type: "function", name: "accountOf", stateMutability: "view", inputs: [{ name: "owner", type: "address" }], outputs: [{ type: "address" }] },
  { type: "function", name: "owner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

/** The owner's Lifeboat account, newest factory first. */
export async function lifeboatOf(owner: Hex): Promise<{ account: Hex; version: 1 | 2 } | null> {
  for (const f of FACTORIES) {
    const a = await pub.readContract({ address: f.address, abi: LOOKUP_ABI, functionName: "accountOf", args: [owner] });
    if (/^0x0{40}$/i.test(a)) continue;
    // accountOf records the owner at creation; after a rotation or recovery the account belongs to someone else
    const current = await pub.readContract({ address: a as Hex, abi: LOOKUP_ABI, functionName: "owner" });
    if (current.toLowerCase() === owner.toLowerCase()) return { account: a as Hex, version: f.version };
  }
  return null;
}

export interface Stats {
  accounts: number | null;
  actions: number | null;
  actionCalls: number | null;
  keys: number | null;
  owners: number | null;
  valueWei: bigint | null;
}

/** Every number on the home page, read live. A failed read stays null and renders as "—". */
export async function readStats(): Promise<Stats> {
  const s: Stats = { accounts: null, actions: null, actionCalls: null, keys: null, owners: null, valueWei: null };
  if (!FACTORY) return s;
  let created: CreatedAccount[];
  try {
    created = await createdAccounts();
    s.accounts = created.length;
  } catch {
    return s;
  }
  const accounts = created.map((c) => c.account);
  const owners = [...new Set(created.map((c) => c.owner.toLowerCase() as Hex))];
  await Promise.all([
    actionLogs(accounts)
      .then((logs) => {
        s.actionCalls = logs.length;
        s.actions = new Set(logs.map((l) => `${l.address}:${l.args.nonce}`)).size;
      })
      .catch(() => undefined),
    Promise.all(owners.map((o) => keyStatus(o)))
      .then((ks) => {
        s.owners = owners.length;
        s.keys = ks.filter((k) => k.registered && k.proven).length;
      })
      .catch(() => undefined),
    Promise.all(accounts.map((a) => pub.getBalance({ address: a })))
      .then((b) => {
        s.valueWei = b.reduce((x, y) => x + y, 0n);
      })
      .catch(() => undefined),
  ]);
  return s;
}

export async function blockHeight(): Promise<bigint | null> {
  try {
    return await pub.getBlockNumber();
  } catch {
    return null;
  }
}
