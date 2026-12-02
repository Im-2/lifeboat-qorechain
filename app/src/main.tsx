import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { WalletProvider } from "./lib/wallet";
import { SessionProvider } from "./lib/session";
import "./styles.css";
import { installLinkInterceptor } from "./lib/nav";

installLinkInterceptor();

const container = document.getElementById("root");
if (!container) throw new Error("Root element #root not found");

createRoot(container).render(
  <React.StrictMode>
    <WalletProvider>
      <SessionProvider>
        <App />
      </SessionProvider>
    </WalletProvider>
  </React.StrictMode>,
);
