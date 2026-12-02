/** QoreX connection (native provider, window.qorex.native) shared across pages. */
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { getQorexNative } from "@qorechain/qorex-types";
import { bech32ToHex } from "@qorechain/sdk";
import { NETWORK } from "../config";

export interface WalletState {
  qor: string | null;
  evm: `0x${string}` | null;
  error: string | null;
  connecting: boolean;
  connect: () => Promise<void>;
  disconnect: () => void;
}

const Ctx = createContext<WalletState | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [qor, setQor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const connect = useCallback(async () => {
    setError(null);
    const native = getQorexNative();
    if (!native) {
      setError("QoreX was not found. Install the QoreX extension, switch it to testnet (diana) and reload.");
      return;
    }
    setConnecting(true);
    try {
      await native.enable(NETWORK);
      const key = await native.getKey(NETWORK);
      setQor(key.bech32Address);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setConnecting(false);
    }
  }, []);

  const evm = qor ? (bech32ToHex(qor) as `0x${string}`) : null;
  return (
    <Ctx.Provider value={{ qor, evm, error, connecting, connect, disconnect: () => setQor(null) }}>
      {children}
    </Ctx.Provider>
  );
}

export function useWallet(): WalletState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet outside WalletProvider");
  return v;
}

export const short = (a: string, n = 6) => (a.length > 2 * n + 3 ? `${a.slice(0, n + 2)}…${a.slice(-n)}` : a);
