# Phase 0 recon notes

Sources read on 2026-12-02:

- `qorechain/build-before-qday` at commit `e8e7b93` (27 Nov 2026), cloned outside this repo.
- `@qorechain/sdk@0.14.0` and `@qorechain/evm@0.14.0` type definitions (`dist/index.d.ts`, `dist/window.d.ts`).
- Read-only `eth_call` / `eth_estimateGas` probes against `https://evm-testnet.qore.host` (chain ID 9800, block ~11,119,201). They used a throwaway ML-DSA-87 key generated in memory. Nothing was sent or stored.

Each claim below carries one of these labels:

- **verified on diana**: we observed it on the live chain.
- **verified in source**: it is in workshop or SDK source, but we have not run it ourselves.
- **unverified**: not yet checked.

Paths below are relative to the workshop repo root.

## 1. `pqcVerify` and `pqcKeyStatus`

| | `pqcVerify` | `pqcKeyStatus` |
|---|---|---|
| Address | `0x0000000000000000000000000000000000000a01` | `0x0000000000000000000000000000000000000a02` |
| Solidity | `function pqcVerify(bytes pubkey, bytes signature, bytes message) external view returns (bool valid)` | `function pqcKeyStatus(address account) external view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)` |
| Source | `workshop-2/01-qday-vault/src/QDayVault.sol:5-13`; `@qorechain/evm` `IQORE_PQC_ABI` | same file; SDK `PqcStatus` (`possessionProven` exists from chain v3.2.4) |
| Input encoding | Standard ABI encoding with a 4-byte selector, as for a normal contract call (**verified on diana**) | Same (**verified on diana**) |
| Return | One ABI word, `bool` (**verified on diana**) | A 4-word head plus `bytes`. For an unregistered address we got `(false, 0, 0x, false)`, 160 bytes in total (**verified on diana**) |

### Behaviour observed on diana (eth_call)

| Input | Result |
|---|---|
| Valid sig, 32-byte message | `true` |
| Valid sig, 157-byte message | `true` (so `message` is raw bytes, of any length) |
| Wrong message | `false` |
| Tampered sig (1 bit flipped) | `false` |
| Truncated sig (100 bytes) | `false`, **not** a revert. A malformed signature gives `false`. |
| Garbage calldata (`0xdeadbeef`) | The call **reverts** ("Missing or invalid parameters") |
| `pqcKeyStatus` selector sent to `0x…0a01` | Returns one zero word (`false`) |
| `eth_getCode` at either address | **Empty**. So `extcodesize` is 0, and the library must not require code at these addresses. |

Sizes: the public key is 2,592 bytes, the signature is 4,627 bytes and the secret key is 4,896 bytes (ML-DSA-87, FIPS 204). Source: SDK constants `ML_DSA_87_*`.

Signing in TypeScript uses `pqcSign(secretKey, messageBytes)` from `@qorechain/sdk`. It is deterministic by default, and `{hedged: true}` is also accepted by the chain. It signs the raw message bytes, with no pre-hash and no context string (**verified on diana**: a raw 32-byte keccak digest signed this way verifies).

`algorithmId` for ML-DSA-87 (Dilithium-5) is `1`. **Verified on diana**: `pqcKeyStatus` for an existing registered address (`0xa8C9…7670`) returns `(true, 1, <2592 bytes>, true)`. The chain's own parameters (`GET /qorechain/pqc/v1/params`) report `default_signature_algo: 1` (`dilithium5`), `hybrid_signature_mode: required` and `allow_classical_fallback: false`.

### Raw key or address lookup?

`pqcVerify` takes a **raw public key**. It does not look anything up. To tie a signature to an account, read the key with `pqcKeyStatus(account)` and pass it to `pqcVerify`. This is exactly what QDayVault does (`src/QDayVault.sol:56-61`). It also requires `registered && pubkey.length > 0 && possessionProven`.

### Gas (eth_estimateGas, whole transaction, including the 21k intrinsic cost and calldata)

| Call | Estimate |
|---|---|
| `pqcVerify`, full-size key and sig, 32-byte msg | **~312,000** |
| `pqcVerify`, full-size, 157-byte msg | ~317,000 |
| `pqcVerify`, truncated sig | ~132,000 |
| `pqcKeyStatus` | ~24,000 |

Part of this is calldata: about 7.2 KB of key and signature. When Lifeboat reads the key from `pqcKeyStatus`, only the 4.6 KB signature is calldata. Budget **~300k gas per PQ-signed action** and about 300k per vote. A DAO batch of N votes costs about N × 300k. That works for small committees (≤10 per transaction) but not for large ones. The precompile's own execution cost has not been measured in isolation (**unverified**).

## 2. Scoped EVM window

The source for this section is `workshop-2/01-qday-vault/scripts/window.ts:150-164`, `@qorechain/evm/dist/window.d.ts` and the SDK `OpenEvmWindowScope`.

- Every EVM transaction (deploys included) needs (a) a registered ML-DSA-87 key for the sender and (b) a live window. The window is opened by `MsgOpenEVMWindow`, which must be **hybrid-signed** (secp256k1 + ML-DSA-87) on the native lane.
- Build it with `openEvmWindowMsg({ sender, blocks, maxTxs, maxValue, nativeOnly?, allowedTargets?, validators?, stakingValidators?, ibcReceivers? })` from `@qorechain/sdk`. Broadcast it with `EthNativeSigner(acc, { signMode: "hybrid" }).signAndBroadcast(...)`.

| Parameter | Meaning | Bound |
|---|---|---|
| `blocks` | lifetime | 1 to 17,280 |
| `maxTxs` | EVM transactions admitted | 1 to 1,000 |
| `maxValue` | uqor budget = value **plus max fee** of every admitted tx | > 0 |
| `nativeOnly` | plain QOR transfers only (no calldata, no create) | chain v3.2.3 or later |
| `allowedTargets` | recipient must be one of ≤16 addresses; contract creation is refused | chain v3.2.3 or later |
| `validators` / `stakingValidators` / `ibcReceivers` | scope for signature-check contracts, staking and IBC | chain v3.2.8 or later |

- The workshop "scoped" window is 600 blocks (about 15 min), 3 txs and 2 QOR (`QORE_WINDOW_MAX_UQOR=2000000`) (`package.json:15`). The per-tx cost is `evmWindowCost({gas, maxFeePerGas})`, sized at 3M gas × 250 gwei.
- Opening the window advances the account nonce (the identity is unified, so the Cosmos sequence is the EVM nonce). Wait about 10 s before sending the EVM transaction.
- Rotating, migrating or re-registering the PQC key **closes** the window.
- Status: `evmWindowStatus({ rest, address })` from `@qorechain/evm`. It returns remaining blocks, txs and value.
- QoreX 1.2.5 can open windows manually. They default to QOR transfers only (`workshop-4/03-qorex-developer-mode/README.md:79`).
- **`allowedTargets` works on diana (verified 2026-12-02).** The relayer opened a window with `allowedTargets = [factory, deployer's Lifeboat account]` (native tx `5F5F0BA0…0832`). A 0.001 QOR transfer from the relayer to an address outside the list was refused with "Missing or invalid parameters" and did not use a window slot. Calls to the factory and the account went through. No fallback to `nativeOnly` is needed.
- Plan for Lifeboat: deploy through an untargeted window, then do normal use through `allowedTargets = [factory, account, test tokens]`.

## 3. QCAI two-stage audit

Source: `workshop-2/01-qday-vault/audit/README.md`.

**There are no CLI commands.** The audit is a web flow:

1. Go to `dashboard.qorechain.io`, sign in, and open **AI Audit**.
2. Paste the contract source and pick **Ethereum (EVM/Solidity)**. The QoreChain setting is for CosmWasm.
3. Run it. The output is a score out of 100, a risk level and a list of findings with severities. For example, the vault draft got 45/100, risk HIGH, 6 findings.
4. Stage 1 audits the draft. Fix every finding, add a test for each, then run Stage 2 on the final contract with the same setting.
5. Keep both dated reports in `docs/audit/` and the findings table in `docs/AUDIT.md`. Each row gets a severity, the fix and its test, or a reason it was accepted.
6. For Solidity the quantum-readiness rating shows "Not scored", which is expected. Explain the post-quantum design in `docs/AUDIT.md`.

This needs the user's dashboard login, so the user runs it or drives it in their own browser.

## 4. ML-DSA-87 key registration

Source: `workshop-2/01-qday-vault/scripts/window.ts:136-148` and the README's Part 2 step 3.

- `signProofOfPossession({ chainId, account, keypair })` → `buildRegisterPqcKeyMsg(cosmosAddr, { pqcKeypair, proofOfPossession })`, broadcast **classically** signed. This is the only message the chain accepts with the ECDSA key alone. It happens once per account.
- The key comes from the mnemonic (`deriveUnifiedAccount`), or from `PRIVATE_KEY` plus a separate `QRC1-…` recovery code (`unifiedAccountFromSeed(seed, { recoveryCode })`). Always reuse the same code.
- Check it with `fetchPqcStatus({ rest, address })` or `pqcKeyStatus` on the EVM.
- QoreX registers the key on the account's first send (`workshop-1/03-hybrid-inspector/src/App.tsx:150`). **Verified in source**, not yet observed by us.
- Rotation messages exist (`rotatePqcKeyMsg`, `migratePqcKey*`). Whether an on-chain rotation could be done with the ECDSA key alone is **unverified**. That is why Lifeboat pins the key hash (see the design proposal).

## Answers to the spec's unknowns

| Question | Answer | Status |
|---|---|---|
| Exact signatures and return values | See section 1 | verified on diana |
| Raw key or address lookup? | Raw key; read it via `pqcKeyStatus(addr)` | verified (source and diana) |
| Scoped window parameters | `blocks`, `maxTxs`, `maxValue`, `nativeOnly`, `allowedTargets`(≤16), plus v3.2.8 scope lists | verified in source; diana version unverified |
| Is `pqcVerify` gas-expensive? | Yes: ~300k per verified action | verified on diana (estimate) |
| QCAI audit commands and output | Dashboard web UI, not a CLI; score, risk and findings | verified in source |

## Log queries and block time

- `eth_getLogs` refuses ranges over **10,000 blocks** ("maximum [from, to] blocks distance: 10000"). **Verified on diana.** One 10k-block query takes about 2 s.
- Block time is about **1.46 s** (46,595 blocks in 68,115 s, measured). So 10k blocks is about 4 h, and the scanner's approval scan covers the last 3 days.
- EVM JSON-RPC, REST and Comet RPC all send `Access-Control-Allow-Origin: *`, so the frontend needs no proxy or backend.
- QoreX's `signArbitrary` is refused in current builds (`@qorechain/qorex-types` 0.1.0), so QoreX cannot sign a Lifeboat digest with its ML-DSA-87 key. The Lifeboat owner key is therefore generated and used in the browser, as the spec requires.

## Measured on diana (real transactions, `deployments/diana.json`)

| Operation | Lane | Gas used | Fee |
|---|---|---|---|
| Register ML-DSA-87 key (classical) | native | — | 0.1 QOR fixed fee |
| Open EVM window (hybrid) | native | — | 0.1 QOR |
| QOR transfer (hybrid) | native | — | 0.1 QOR |
| Deploy `LifeboatFactory` | EVM | 2,267,218 | ~0.45 QOR at 200 gwei |
| `createAccount` (reads `pqcKeyStatus`, pins key hash) | EVM | 1,720,485 | ~0.34 QOR |
| Deposit QOR into account | EVM | 22,491 | ~0.005 QOR |
| **PQ-signed withdraw** (`executeBatch`: `pqcKeyStatus` + `pqcVerify` + transfer) | EVM | **260,532** | ~0.05 QOR |
| PQ-signed `setLimit` (self-call, bumps `policyVersion`) | EVM | 278,331 | ~0.06 QOR |

A complete PQ-verified action costs about 260k gas, below the ~312k `eth_estimateGas` figure in section 1, which counted the 2,592-byte key as calldata. A DAO vote batch of 10 is realistic (about 2.6M gas).

**Runtime code.** The compiler inlines the precompile constants as `PUSH2 0x0a01` / `0x0a02`. The full 20-byte addresses therefore did not appear in the first factory's runtime code (`0x90a1EDC7…9b35`, superseded). The factory and every account now also hold them as immutables (`pqcVerifyPrecompile`, `pqcKeyStatusPrecompile`), and the account calls through those immutables. `eth_getCode` on the factory `0x08920DD9…59AE` contains both `…0a01` and `…0a02` as full addresses (verified).

**Native deposit and migrate.** A hybrid-signed `MsgSend` to a Lifeboat account's `qor1…` address credits its EVM balance (verified: 4.0 → 4.5 QOR at `0x59D4…135D`). `receive()` does not run, so there is no `Deposited` event. The migrate screen and `npm run lb -- migrate` build one `MsgSend` with every exposed coin. The QOR path is verified on diana (demo address score 45 → 85, tx `B11E5985…02C1`). Moving fUSD/fETH/fBTC through their `erc20:0x…` bank denoms is **unverified**: none of our accounts holds those tokens yet.

**Faucet budget.** One claim of 100 QOR (2026-12-02, user's sign-in) went to the deployer, which then sent 30 QOR to the relayer and 15 QOR to the demo account. The next claim opens 24 hours later.

## Endpoints

- EVM RPC: `https://evm-testnet.qore.host`
- REST: `https://api-testnet.qore.host` (no CORS, so the frontend needs a dev proxy or must use EVM RPC only)
- Comet RPC: `https://rpc-testnet.qore.host`
- Explorer: `https://explore.qore.network/tx/<hash>`, `https://dashboard.qorechain.io/explorer/tx/<hash>`
- Faucet: `https://dashboard.qorechain.io/faucet`
