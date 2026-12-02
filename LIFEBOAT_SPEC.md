# Lifeboat: Claude Code build spec (QoreChain Post-Quantum dApp)

Date: 2026-12-02

## Mission

Lifeboat is a post-quantum account and migration layer for EVM on QoreChain. Funds in a Lifeboat account move only with an ML-DSA-87 signature that `pqcVerify` checks on chain, and a scanner helps users move there before Q-Day.

The target is the Post-Quantum dApp track (`quantum_safe_dapp`): teams of 1 to 3, prizes of $1,500, $750 and $500. The network is the testnet `qorechain-diana`, EVM chain ID 9800. Everything is on chain plus a static frontend: no backend, no server, no secrets.

The jury scores every project on the same five criteria, so each build decision below is tied to one.

| Criterion | Weight | What Lifeboat must show |
| --- | --- | --- |
| Works as described | 25% | The full flow runs on diana: register key, create account, deposit, PQ-signed withdraw, recover. A video and a live demo agree with the README. |
| QoreChain tech verified in repo and on chain | 25% | Deployed runtime code contains the `pqcVerify` and `pqcKeyStatus` addresses. Many real transactions from every address listed on the project page. Kits used: SDK, PQC, QoreSign, QoreX, QoreScan. |
| Post-quantum correctness and security | 20% | Domain-separated digests, nonces, deadlines, key rotation, a threat model, passing tests and a two-stage QCAI audit with findings fixed. |
| Originality | 15% | An account layer plus a migration scanner, not another vault. Escrow and DAO treasury exist as modules on the same primitive. |
| Clarity, UX, documentation | 15% | A scanner demo anyone gets in 20 seconds, a clear README, `docs/AUDIT.md`, a threat model. |

The Top-Quality award also needs at least 70/100 from the jury and every submission check passed, so finish quality matters even if the top three are out of reach.

## Read first: verify before you build

The public pages do not show the `pqcVerify` ABI, the EVM window steps or the QCAI audit commands. Read them from source, write what you find into `docs/NOTES.md`, and never guess an interface. If the real ABI differs from this spec, adapt the contracts and keep the design.

**Read these, in this order**

1. Clone `github.com/qorechain/build-before-qday` and read `workshop-2/01-qday-vault`: the `pqcVerify` call and input encoding, how the scoped EVM window is opened, Foundry setup, and the two-stage QCAI audit commands.
2. Read `workshop-1/01-qday-counter` for ML-DSA-87 key registration and opening an EVM window, and `workshop-1/03-hybrid-inspector` for how the chain's verdict is displayed.
3. Read the docs pages on post-quantum security, EVM development, key binding and the SDK overview at `docs.qorechain.io`.
4. Run the workshop vault end to end on diana before writing any Lifeboat code.

**Facts already confirmed from the event pages**

- Testnet: Cosmos chain `qorechain-diana`, EVM chain ID 9800. The faucet gives 100 test QOR every 24 hours after sign-in. Test tokens: fUSD, fETH, fBTC.
- `pqcVerify` lives at `0x…0a01` and `pqcKeyStatus` at `0x…0a02`, on diana only. Write them in lowercase in Solidity or the compiler rejects them.
- A PQC contract challenge passes if the deployed runtime code contains one of those two addresses.
- EVM transactions need an open EVM window, and opening one requires the account's ML-DSA-87 key to be registered on chain first.
- The cross-VM bridge sits at `0x…0901`. It is not needed for the core build.
- Hybrid signing is secp256k1 plus ML-DSA-87. Kits: `@qorechain/sdk`, `@qorechain/evm` with viem, `@qorechain/pqc`, `@qorechain/qoresign`, the QoreX integrations, `@qorechain/qorescan`.

**Unknowns to resolve and record in `docs/NOTES.md`**

| Question | Why it matters |
| --- | --- |
| Exact `pqcVerify` and `pqcKeyStatus` signatures and return values | The whole auth library depends on them |
| Does `pqcVerify` take a raw public key, or look up the registered key for an address? | Decides what the account stores: a key hash or an owner address |
| What parameters define a scoped EVM window (targets, value, duration)? | A track requirement, and it shapes the relayer flow |
| Is the `pqcVerify` call gas-expensive? | Decides whether batching votes in the DAO module is realistic |
| Which commands run the two QCAI audit stages, and what do they output? | Audit evidence goes in the repo |

## Product

Lifeboat answers one question: how does a user get off ECDSA-only control before Q-Day, and keep every later action quantum-safe? The pitch is "get off the old keys before Q-Day."

**The user journey**

1. Connect the QoreX wallet on testnet.
2. Register an ML-DSA-87 key next to the normal account key (key binding).
3. Create a Lifeboat account through the factory.
4. Scan any address and get a Q-Day readiness score with a list of what is exposed.
5. Migrate: sweep exposed tokens into the Lifeboat account in one batch.
6. Spend: every outgoing action is PQ-signed in the browser, verified on chain, and checked against limits.
7. Recover: guardians with their own PQ keys can restore access if the main key is lost.
8. Inspect: every transaction shows how it was protected.

**The pieces**

| Piece | What it is | Core or stretch |
| --- | --- | --- |
| `PQAuth` | Solidity library wrapping `pqcVerify` and `pqcKeyStatus`, building domain-separated digests | Core |
| `LifeboatAccount` | Per-user smart account; actions run only with a valid PQ signature | Core |
| `LifeboatFactory` | Deterministic account creation and an `accountOf(owner)` lookup | Core |
| Policy engine | Daily limits, target allowlist, timelock on large transfers | Core: limits. Stretch: timelock |
| Key rotation and recovery | Rotate the PQ key; k-of-n guardian recovery | Stretch (high value) |
| Static frontend | Onboarding, account, scanner, migrate, inspector | Core |
| Readiness scanner | Score and exposure list for any address | Core |
| Escrow module | Two-party escrow released by PQ signatures | Stretch |
| DAO treasury module | Proposals approved by PQ-signed votes | Stretch |
| CBOM and audit evidence | QoreScan export, QCAI reports, threat model | Core |

## Smart contracts

Solidity, built and tested with Foundry. Contracts are immutable: no proxies, no admin keys, no owner-only escape hatches. Do not write your own ML-DSA verification; always call the `pqcVerify` precompile.

**`PQAuth` library**

- Wraps `pqcVerify` (`0x…0a01`) and `pqcKeyStatus` (`0x…0a02`) with a `staticcall`. Treat a failed call, wrong return length or `false` as invalid. Never treat empty return data as success.
- Builds an EIP-712-style digest: domain `{name: "Lifeboat", version, chainId, verifyingContract}` plus the action `{target, value, keccak256(data), nonce, deadline, policyVersion}`. The signature must not be valid on another chain, another account or another version.
- Checks `block.timestamp <= deadline` and consumes the nonce before any external call.

**`LifeboatAccount`**

- Stores the controlling PQ identity as the ABI requires (a public-key hash or a registered address; settle this in `docs/NOTES.md`).
- `execute(Action, pqSig)` and `executeBatch(Action[], pqSig)`: anyone may relay, because authority comes only from the signature. No backend is needed.
- Holds native QOR, ERC-20s and ERC-721s (implement the receiver hooks).
- Reentrancy guard and checks-effects-interactions on every outgoing call.
- Emits an `ActionExecuted(digest, target, value, nonce)` event so the inspector can show each transaction's protection.

**Policy engine (inside the account)**

- Per-token daily limit, tracked in a rolling window.
- Optional target allowlist.
- Stretch: transfers above a threshold are queued with a timelock. The PQ key can cancel; after the delay anyone can execute.
- Any policy change is itself a PQ-signed action and bumps `policyVersion`, which invalidates older signatures.

**Key rotation and recovery (stretch)**

- `rotate(newKey)` needs a signature from the old key and from the new key (proof of possession), then a delay.
- Guardians are n PQ key hashes with threshold k. Recovery needs k valid signatures plus a delay. The owner can cancel with the current PQ key.

**`LifeboatFactory`**

- `createAccount(pqIdentity, salt)` uses CREATE2. `accountOf(owner)` returns the account. Emits `AccountCreated`.

**Modules (stretch, in this order)**

1. Escrow: depositor, beneficiary and optional arbitrator; release needs the right PQ signatures through `execute`.
2. DAO treasury: members' PQ-signed votes tally on chain; a passed proposal is executed by the account.
3. Marketplace: PQ-signed listings. Only if time remains.

Modules are separate contracts that an account enables through a PQ-signed action. A module can never move funds without the account's own PQ check.

**Hard security rules**

- Domain separation on every signature; nonces are monotonic or per-digest, never reusable.
- No `tx.origin`, no `ecrecover`-only paths, no ECDSA fallback that bypasses the PQ check.
- Fail closed: if the precompile is missing or reverts, the action fails.
- Natspec on every external function. Custom errors, not strings.

## Frontend and scanner

A static single-page app, so it hosts free on GitHub Pages, Cloudflare Pages or Vercel with no server. Vite, React and TypeScript, using `@qorechain/sdk`, `@qorechain/evm` with viem, `@qorechain/pqc`, `@qorechain/qoresign` and the QoreX integrations. Scaffold with `npx create-qorechain-dapp`, keep its output in its own folder, and name the command in the README (jurors check this by hand).

**Key handling rules**

- The ML-DSA private key is generated and used only in the browser. Never send it anywhere, never log it, never store it unencrypted, never commit it.
- Signing happens client-side with the PQC kit; the transaction is then relayed by any funded account.
- No `.env` with secrets. RPC URLs and contract addresses live in a public `config.ts` and `deployments/diana.json`.

**Screens**

| Screen | What it does |
| --- | --- |
| Onboard | Connect QoreX, check the testnet, register the ML-DSA-87 key, show key status from `pqcKeyStatus` |
| Account | Create the Lifeboat account, show balances, deposit, send with a PQ signature, show limits used |
| Scanner | Paste any `0x` or `qor1` address and get the readiness score and exposure list |
| Migrate | One batch that sweeps the exposed tokens into the Lifeboat account |
| Inspector | Per-transaction view: classical signature, PQ signature, chain verdict, `ActionExecuted` event |
| Recovery | Add guardians, rotate the key, run a recovery (stretch) |
| Modules | Escrow and DAO treasury (stretch) |

**Readiness score (0 to 100), shown with the reasoning**

| Signal | Points | How it is read |
| --- | --- | --- |
| ML-DSA-87 key registered | 30 | `pqcKeyStatus` for the address |
| Funds held in a Lifeboat account, not in the plain address | 40 | Scaled by the share of QOR and test-token value that is already inside |
| No open approvals to unknown spenders | 15 | ERC-20 allowance reads for the known tokens |
| Guardians configured | 15 | Read from the account |

The list under the score names each exposed balance and approval, with a button that fixes it. The scanner must work on an address the user does not control (read-only), so the demo can scan any wallet.

**Migrate**

The owner's normal hybrid-signed transaction moves tokens into the account. It is the last classical-key action the user needs for those assets. After it, the score rises and the inspector shows the new protection.

**CBOM**

Run `npx @qorechain/qorescan scan --network testnet --out cbom.json` and keep the result in `docs/cbom/`. Show it on a "Cryptography inventory" panel in the app. QoreScan is an inventory aid, not a certification, so the README must say that.

## Tests and audit

The track requires Foundry or Hardhat tests and a two-stage QCAI audit. Jurors score by hand and read the audit reports next to your explanations; the audit score is not fed in automatically. So the evidence has to be easy to read.

**The precompile problem**

The precompiles exist on diana only. In Foundry tests, place a mock at the two precompile addresses with `vm.etch`. The mock accepts a signature only when it matches a value the test registered, so tests can force true, false, revert and malformed return data. Name it clearly (`MockPQC`) and say in the README that unit tests use a mock and integration runs use the real chain.

**Unit and fuzz tests**

- Happy path: create account, deposit, PQ-signed withdraw.
- Rejects: replayed nonce, wrong chain ID, wrong verifying contract, expired deadline, signature from another key, unregistered key (`pqcKeyStatus` false), precompile revert, malformed return data.
- Policy: daily limit exceeded, limit window reset, allowlist miss, `policyVersion` bump invalidates old signatures.
- Stretch: timelock queue, cancel and execute; rotation needs both keys; recovery with k of n; a guardian cannot act alone.
- Reentrancy attempts through a malicious receiver and a malicious ERC-20.
- Fuzz the action fields and the digest builder.

**Invariants (Foundry invariant tests)**

1. Funds leave the account only through a valid PQ-signed action.
2. A nonce is never accepted twice.
3. Spend inside one window never exceeds the configured limit.

**Real-chain integration**

Foundry scripts under `script/` deploy to diana and run the real flow: register key, open the EVM window, create account, deposit, PQ-signed withdraw. Save addresses and transaction hashes in `deployments/diana.json`. Every address used must be added to the project page, because challenges check each `qor1` address listed there plus the linked QoreX address.

**Two-stage QCAI audit**

- Find the commands in the workshop vault README and run both stages on the Solidity setting (not the CosmWasm one).
- Save raw outputs in `docs/audit/` and write `docs/AUDIT.md`: each finding, its severity, the fix commit, or a reason it was accepted. Link it from the README and the project page; there is no separate submission field.
- Re-run after fixes and keep both runs.

**Threat model (`docs/THREAT_MODEL.md`)**

| Adversary | Capability | Mitigation in Lifeboat |
| --- | --- | --- |
| Quantum attacker holding the user's ECDSA key | Forges classical signatures | Assets sit in the account; no action passes without the ML-DSA-87 check |
| Relayer or front-runner | Sees and resubmits a signed action | Nonce, deadline and digest binding; resubmission is a no-op |
| Replay on another chain or account | Reuses a signature | Chain ID and verifying contract in the domain |
| Malicious or lost guardian | Tries to take over or stalls | Threshold k, delay, owner cancel |
| Compromised frontend | Asks for a bad signature | The inspector shows the decoded action before signing; contracts hold the real limits |

State the assumptions plainly: the precompile is correct, and the chain enforces hybrid signatures as documented.

## Build order

Build core first and stretch last. Each phase ends at a gate: a working, committed, deployed state. Never leave `main` broken, and put stretch features behind clear module boundaries so they can be dropped without touching the core.

| Phase | Deliverable | Gate to pass before moving on |
| --- | --- | --- |
| 0. Recon | Clone the workshop repo, read the vault, run it end to end, register your ML-DSA-87 key, fill `docs/NOTES.md` | One real `pqcVerify`-gated transaction succeeds on diana |
| 1. Core contracts | `PQAuth`, `LifeboatAccount`, `LifeboatFactory`, daily limits, Foundry tests with `MockPQC` | `forge test` is green and the contracts are deployed to diana |
| 2. Real-chain flow | Foundry scripts and `deployments/diana.json`; deposit and PQ-signed withdraw on the real chain | The runtime code contains the `0x…0a01` address and the project-page challenge passes |
| 3. Frontend core | Onboard, Account and Inspector screens through QoreX | The full flow works in a browser |
| 4. Scanner and migrate | Readiness score, exposure list, one-batch migrate | A fresh address goes from low score to high score on camera |
| 5. Hardening | Invariants, fuzzing, first QCAI audit stage, fixes | Findings are fixed or documented in `docs/AUDIT.md` |
| 6. Safety depth (stretch) | Timelock, key rotation, guardian recovery | New tests green; core flow unchanged |
| 7. Modules (stretch) | Escrow, then DAO treasury | Each module has tests and a deployed instance |
| 8. Ship | Second audit stage, CBOM, README, video, featured image, project-page addresses, public repo | The submission checklist below is fully ticked |

If something has to be cut, cut from the bottom of phases 6 and 7. Never cut phases 0 to 5, the audit evidence or the README.

## Repo, submission and rules

**Repository**

A fresh public GitHub repo under Apache-2.0 (or MIT), with the licence file in the root. Name it `lifeboat-qorechain`. Do not publish an npm package: the bare name `lifeboat` is already taken on npm by an unrelated library, and the app ships as a static site.

```text
lifeboat-qorechain/
  contracts/          PQAuth, LifeboatAccount, LifeboatFactory, modules/
  test/               unit, fuzz, invariant, MockPQC
  script/             Foundry deploy and real-chain flow scripts
  deployments/        diana.json (addresses, tx hashes)
  app/                Vite + React frontend (create-qorechain-dapp output kept here)
  docs/               NOTES.md, THREAT_MODEL.md, AUDIT.md, audit/, cbom/
  README.md  LICENSE  AI_USAGE.md (optional)
```

**Rules that apply to every commit**

- Only commits from 4 November 2026 count. Use a fresh repo, and make commits substantive and regular; the feed ignores commits marked as no real change.
- Never commit keys, seed phrases or `.env` files. Add them to `.gitignore` first.
- Credit every open-source library, kit and template in the README, and name the `create-qorechain-dapp` command used.
- Testnet only. Never touch mainnet funds, and never ask the user to paste a private key into a chat or a file.
- No backend and no hosted service. If a feature seems to need one, redesign it as on-chain or client-side.
- Do not reimplement post-quantum cryptography. Use the QoreChain kits and the precompiles.
- Do not claim anything that is not verified on diana. Label mocks as mocks.
- Ask the user before any step that spends real value, registers an account, or needs a login, and leave wallet approvals to the user.

**README must contain**

What Lifeboat is and why, a quick start, an architecture overview, deployed addresses with explorer links, how to verify a claim on chain, test commands, the audit summary with a link to `docs/AUDIT.md`, the threat model, limitations, and credits.

**Submission checklist**

- [ ] Public repo, licence file in the root, README complete
- [ ] Featured image added
- [ ] Video of 3 minutes or less: scan, migrate, PQ-signed spend, inspector verdict
- [ ] Every testnet address used is added to the project page, then press Check again
- [ ] Runtime code on diana contains the `pqcVerify` address, and the challenge passes
- [ ] `docs/AUDIT.md` and `docs/audit/` committed, linked from the README and the project page
- [ ] `docs/THREAT_MODEL.md` and the CBOM in `docs/cbom/` committed
- [ ] Category set to Post-Quantum dApp; team members registered individually
- [ ] Optional: the Best AI-Native Build award needs the AI-native option ticked on the project form and an `AI_USAGE.md` describing the workflow and your own contribution. Your call.

The submission deadline is 2 December 2026, 23:59 UTC. After that the project is read-only, except for changes a jury requests from finalists. The organiser can change rules and dates, so recheck `build.qorechain.io/rules` before submitting.
