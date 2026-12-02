/** The unlocked Lifeboat key and its account, shared by Account, Migrate and Inspector. */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { UnifiedAccount } from "@qorechain/sdk";
import { parseAbi, type Hex } from "viem";
import { FACTORY } from "../config";
import { lifeboatOf, pub } from "./chain";
import * as lbkey from "./keystore";

const FACTORY_ABI = parseAbi([
  "function accountOf(address owner) view returns (address)",
  "function predict(address owner, bytes32 salt) view returns (address)",
]);
export const SALT0 = "0x0000000000000000000000000000000000000000000000000000000000000000" as const;

export interface Session {
  stored: { evm: Hex; qor: string } | null;
  acc: UnifiedAccount | null;
  account: Hex | null; // deployed Lifeboat account
  version: 1 | 2 | null;
  predicted: Hex | null;
  setAcc: (a: UnifiedAccount | null) => void;
  refresh: () => Promise<void>;
  forget: () => void;
}

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [stored, setStored] = useState(lbkey.stored());
  const [acc, setAccState] = useState<UnifiedAccount | null>(null);
  const [account, setAccount] = useState<Hex | null>(null);
  const [predicted, setPredicted] = useState<Hex | null>(null);
  const [version, setVersion] = useState<1 | 2 | null>(null);

  const refresh = useCallback(async () => {
    const s = lbkey.stored();
    setStored(s);
    if (!s || !FACTORY) return;
    const [a, p] = await Promise.all([
      lifeboatOf(s.evm),
      pub.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: "predict", args: [s.evm, SALT0] }),
    ]);
    setAccount(a?.account ?? null);
    setVersion(a?.version ?? null);
    setPredicted(p as Hex);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setAcc = (a: UnifiedAccount | null) => {
    setAccState(a);
    void refresh();
  };

  return (
    <Ctx.Provider
      value={{
        stored,
        acc,
        account,
        version,
        predicted,
        setAcc,
        refresh,
        forget: () => {
          lbkey.forget();
          setAccState(null);
          setStored(null);
          setAccount(null);
        },
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useSession(): Session {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}
