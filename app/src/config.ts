/**
 * Public configuration. No secrets: endpoints are public and contract addresses come
 * from deployments/diana.json, which the deploy scripts write.
 */
import deployments from "../../deployments/diana.json";
import { defineChain, type Hex } from "viem";

export const NETWORK = "qorechain-diana";
export const EVM_CHAIN_ID = 9800;
export const EVM_RPC = "https://evm-testnet.qore.host";
export const REST = "https://api-testnet.qore.host";
export const COMET_RPC = "https://rpc-testnet.qore.host";
export const EXPLORER_TX = "https://explore.qore.network/tx/";
export const DASHBOARD_TX = "https://dashboard.qorechain.io/explorer/tx/";
export const FAUCET = "https://dashboard.qorechain.io/faucet";

export const PQC_VERIFY = "0x0000000000000000000000000000000000000a01" as const;
export const PQC_KEY_STATUS = "0x0000000000000000000000000000000000000a02" as const;

export const diana = defineChain({
  id: EVM_CHAIN_ID,
  name: "QoreChain Testnet (diana)",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC] } },
  blockExplorers: { default: { name: "QoreChain Explorer", url: "https://explore.qore.network" } },
});

type Dep = { contracts: Record<string, string>; txs: { label: string; hash: string }[] };
const dep = deployments as unknown as Dep;

/** Current factory (v2: rotation, guardians, timelock). New accounts are created here. */
export const FACTORY = (dep.contracts.LifeboatFactory ?? null) as Hex | null;
/** Block the factory was deployed in, so log scans start there (filled after deploy). */
export const FACTORY_FROM_BLOCK = BigInt((dep.contracts as Record<string, string>).LifeboatFactoryBlock ?? "0");
/** Every factory still holding accounts, newest first (v1 accounts keep working; they lack the v2 features). */
export const FACTORIES: { address: Hex; fromBlock: bigint; version: 1 | 2 }[] = [
  ...(dep.contracts.LifeboatFactory ? [{ address: dep.contracts.LifeboatFactory as Hex, fromBlock: FACTORY_FROM_BLOCK, version: 2 as const }] : []),
  ...(dep.contracts.LifeboatFactoryV1
    ? [{ address: dep.contracts.LifeboatFactoryV1 as Hex, fromBlock: BigInt(dep.contracts.LifeboatFactoryV1Block ?? "0"), version: 1 as const }]
    : []),
];

/** The fest test tokens on diana (ERC-20s mapped to bank denoms `erc20:0x...`). */
export const TOKENS: { symbol: string; name: string; address: Hex; decimals: number }[] = [
  { symbol: "fUSD", name: "FestUSD", address: "0x97143B771D34ddb9130b807b135Ae675A5a963CA", decimals: 6 },
  { symbol: "fETH", name: "FestETH", address: "0x02292293c13880a26242690eb70a0e42B8E91c28", decimals: 18 },
  { symbol: "fBTC", name: "FestBTC", address: "0x4604e7E45b2ecdbfbDc157103f5B2b62cb16451A", decimals: 8 },
];
