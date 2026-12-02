/**
 * QoreX native transactions (hybrid secp256k1 + ML-DSA-87, signed and broadcast by the wallet).
 * The minimal MsgSend protobuf encoder is adapted from qorechain/build-before-qday
 * workshop-1/03-hybrid-inspector (Apache-2.0), extended to several coins in one message.
 */
import { qorexSignAndBroadcast } from "@qorechain/qorex-types";
import { NETWORK } from "../config";

const varint = (n: number): number[] => {
  const o: number[] = [];
  while (n > 0x7f) {
    o.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  o.push(n);
  return o;
};
const field = (no: number, b: number[]): number[] => [(no << 3) | 2, ...varint(b.length), ...b];
const utf8 = (s: string): number[] => [...new TextEncoder().encode(s)];

export interface Coin {
  denom: string; // "uqor" or "erc20:0x…"
  amount: string; // integer string in base units
}

export const msgSendBytes = (from: string, to: string, coins: Coin[]): number[] => [
  ...field(1, utf8(from)),
  ...field(2, utf8(to)),
  ...coins.flatMap((c) => field(3, [...field(1, utf8(c.denom)), ...field(2, utf8(c.amount))])),
];

/** One hybrid-signed QoreX transaction moving every coin listed from `from` to `to`. */
export async function qorexSend(from: string, to: string, coins: Coin[], memo: string) {
  // bank coins must be sorted by denom
  const sorted = [...coins].filter((c) => c.amount !== "0").sort((a, b) => (a.denom < b.denom ? -1 : 1));
  if (!sorted.length) throw new Error("Nothing to send.");
  const r = await qorexSignAndBroadcast({
    chainId: NETWORK,
    messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: msgSendBytes(from, to, sorted) }],
    memo,
  });
  if (r.code !== 0) throw new Error(`QoreX transaction failed with code ${r.code}`);
  return r;
}
