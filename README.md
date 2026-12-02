# Lifeboat

**Get off the old keys before Q-Day.** Lifeboat is a post-quantum account and migration layer for the EVM on QoreChain. Funds in a Lifeboat account move only with an **ML-DSA-87** signature, which the chain's `pqcVerify` precompile checks on chain. A readiness scanner shows any address what a quantum attacker could take, and one transaction moves it to safety.

**Live app:** https://lifeboat-qorechain.vercel.app · **Documentation:** https://lifeboat-qorechain.vercel.app/docs (also in [`docs/DOCUMENTATION.md`](docs/DOCUMENTATION.md)) · [Audit](docs/AUDIT.md) · [Threat model](docs/THREAT_MODEL.md) · [CBOM](docs/cbom/) · [Notes](docs/NOTES.md)

It was built for the QoreChain *Build Before Q-Day* hackathon, Post-Quantum dApp track. It runs on the testnet only: `qorechain-diana`, EVM chain ID 9800.

## Why

A large quantum computer breaks secp256k1. Anyone who recovers an ECDSA key can then sign anything that key can. QoreChain already signs every native transaction twice (secp256k1 plus ML-DSA-87). EVM contracts and wallets, though, still treat an ECDSA signature as full authority. Lifeboat puts assets behind a contract that ignores ECDSA entirely: the only thing that moves funds is an ML-DSA-87 signature over the exact action.

## What is on diana now

| | Address |
|---|---|
| `LifeboatFactory` v2 (rotation, guardians, timelock) | [`0x980CD7058F612D3E3723Fe1147110359F726dC41`](https://dashboard.qorechain.io/explorer/address/0x980CD7058F612D3E3723Fe1147110359F726dC41) |
| `LifeboatFactory` v1 | [`0x08920DD90B12f57248a94721f03374FF738159AE`](https://dashboard.qorechain.io/explorer/address/0x08920DD90B12f57248a94721f03374FF738159AE) |
| `pqcVerify` / `pqcKeyStatus` precompiles | `0x…0a01` / `0x…0a02` (both appear in full in the factories' and accounts' runtime code) |
| v2 account where timelock, recovery and rotation ran | `0x3643857DA2b831c7712b5f832142d8Cb8Ca8EB95` |
| `PQEscrow` module | `0x0843485a3fb82ec3f2a5c5bd3dd295ce85560f91` |
| `PQDao` module | `0x770ab55cc50e1afff1ebc5768d3e181ca5d70867` |
| v1 accounts: deployer, demo (scanner demo), and one created from the browser key | `0x59D480209ffD1c4B599ECCBa0C4CC29906d4135D`, `0x8b72A87F1dd3A258e7873878fAB98D4f4f17E90A`, `0xdDe510c6b2A656C2c8aFa95eFb6a904daBe0E5d7` |

Every transaction is listed with its measured gas in [`deployments/diana.json`](deployments/diana.json), and the [docs page](https://lifeboat-qorechain.vercel.app/docs) links each address and hash to the explorer. Highlights:

| Transaction | Hash | Gas |
|---|---|---|
| PQ-signed withdraw (`executeBatch`, ML-DSA-87 verified by `pqcVerify`) | [`0x5db1f4f9…0ba8`](https://dashboard.qorechain.io/explorer/tx/0x5db1f4f93aeb37fae9974b98fe46ddf18ebc0834a5291f16d1e75d35d2d20ba8) | 260,532 |
| PQ-signed send of 0.5 QOR, signed in the browser | [`0x6c5d3732…46d1`](https://dashboard.qorechain.io/explorer/tx/0x6c5d373286879639b39cc3f31ebeaecc9fe024cc272149cb4c2331fd541f46d1) | 260,748 |
| PQ-signed policy change (`setLimit`) | [`0xd4f0cf01…4e078`](https://dashboard.qorechain.io/explorer/tx/0xd4f0cf012f1b6860ea8430663f8643bbc866e599fb2921d461ee9fbac26e4078) | 278,331 |
| One-transaction migrate (scanner score 45 → 85 at the time; a live scan now reads 78 after later tests sent it 2 QOR) | `B11E5985…02C1` (native, hybrid-signed) | — |
| Timelock: a 2 QOR send is refused, queued with a PQ signature, executed after the delay | [`0x2e4d101f…`](https://dashboard.qorechain.io/explorer/tx/0x2e4d101f2e06ffe9162d794749fb798e809de737492c996e5306f4d9d6dc6ec5), [`0x5c1ad660…`](https://dashboard.qorechain.io/explorer/tx/0x5c1ad660827776e33cd0a331db1098205091786cf6286995004106555edb3eb2) | 291,132, 45,584 |
| Guardian recovery with 2-of-2 PQ signatures, then finalised | [`0xbcc077a0…`](https://dashboard.qorechain.io/explorer/tx/0xbcc077a014744c8b472aab6c0edea3f818387233cbac93d83b93b18e297af0c7), [`0x02eab586…`](https://dashboard.qorechain.io/explorer/tx/0x02eab586f052c8ac421b764480f0978b310596516f71f85894522c648aef010d) | 504,568, 53,714 |
| Key rotation accepted by the new key, then finalised | [`0x69a8f2af…`](https://dashboard.qorechain.io/explorer/tx/0x69a8f2af069a45ab3ff3b86822e3bb3a9f9caf839431e655be9e1bfeda546cb3), [`0x41019458…`](https://dashboard.qorechain.io/explorer/tx/0x41019458fb3fd66232b908811bc6c20f8591595536a47797d6dcaa37d93973ca) | 243,304, 48,328 |
| Timelock cancel: a 2 QOR transfer queued with a PQ signature, then cancelled by the owner (a later `executeQueued` is refused with `NotQueued`) | [`0xc2e34399…`](https://dashboard.qorechain.io/explorer/tx/0xc2e34399d03303ea2e98dfd0d299ceed44ee3f9290e725b5bddac9387dc4a76c), [`0xd60bbb93…`](https://dashboard.qorechain.io/explorer/tx/0xd60bbb93b9afb5801c46b7e3e5916ebb66afbec07c17a89337dbc0f69ca849a2) | 273,960, 241,201 |
| **Replay refused on chain:** the same signed action submitted twice; the second is mined as a reverted transaction (`BadNonce`) | [`0x58f8be8a…`](https://dashboard.qorechain.io/explorer/tx/0x58f8be8a81b66ee493a663d3bdab3bfbeaf026ad821cba7627abec144aca699b) | reverted |
| **Wrong signature refused on chain:** a valid digest signed by a different ML-DSA-87 key is mined as a reverted transaction (`BadSignature`) | [`0x70d63d9a…`](https://dashboard.qorechain.io/explorer/tx/0x70d63d9aa78ebcc64f47a7c834af9b8f680723e2231469748f002084af113d85) | reverted |
| Escrow released by the depositor, the beneficiary was paid 0.5 QOR | [`0xdc3bd2c5…`](https://dashboard.qorechain.io/explorer/tx/0xdc3bd2c5e5fe5e424aec27224eecc8245fea85350afed5fff53e5d6cdb9005dd) | 266,448 |
| DAO proposal executed after two PQ-signed votes | [`0xc5bc938a…`](https://dashboard.qorechain.io/explorer/tx/0xc5bc938a8aab32d39503efd42740c54a67b8ecb38c8680647ca4032ef1dba67e) | 47,923 |

## How it works

```
browser (ML-DSA-87 key) --signs digest--> any relayer --executeBatch--> LifeboatAccount --calls--> targets
                                                                            |
                                              pqcKeyStatus 0x..0a02  +  pqcVerify 0x..0a01   (fail closed)
```

- **`PQAuth`** (`contracts/PQAuth.sol`) reaches the precompiles with a low-level `staticcall` and validates the raw return data by hand. Any revert, empty, short, long or non-canonical return counts as invalid. It also builds the EIP-712 digest:
  - domain `{Lifeboat, 1, chainId, account}`
  - struct `Batch(Call[] calls, nonce, deadline, policyVersion)`
- **`LifeboatAccount`** pins the hash of its owner's registered ML-DSA-87 key at creation. On every action it does the following:
  1. Reads the key from `pqcKeyStatus` and requires registered, possession-proven, algorithm 1, and a matching hash.
  2. Checks the deadline and nonce.
  3. Verifies the signature with `pqcVerify`.
  4. Consumes the nonce.
  5. Enforces per-token daily limits and the optional allowlist.
  6. Executes the calls under a reentrancy guard.

  Anyone may relay. There is no admin, no `ecrecover` and no `tx.origin`. Policy changes are PQ-signed self-calls that bump `policyVersion`, which invalidates older signatures.
- **`LifeboatFactory`** creates accounts with CREATE2 and offers `predict`, `accountOf` and `isLifeboat`.
- **Safety depth (v2 accounts).** Two-key rotation (old and new key, then a delay), k-of-n guardian recovery (a delay and an owner cancel), and a timelock queue for large single calls. All three ran on diana and have tests for every reject.
- **Modules.** `PQEscrow` and `PQDao` accept calls only from Lifeboat accounts, so each escrow or vote action needs that owner's ML-DSA-87 signature. Both ran on diana.
- **EVM windows.** Every EVM transaction on QoreChain needs a window opened by a hybrid-signed native message. Lifeboat scopes relayer windows with `allowedTargets` to the factory and the account. We verified on diana that calls to any other address are refused.

## The app

`app/` is a static Vite + React site with no backend. It was scaffolded with:

```
npx create-qorechain-dapp app --template fullstack-web --network testnet
```

It talks to the public diana endpoints directly; they send CORS headers.

| Screen | What it does |
|---|---|
| Home | Live stats from chain events and precompile reads. A number that can't be read shows "—", and nothing is invented. |
| Scanner | Q-Day readiness score (0–100) for any `0x` or `qor1` address, read-only, with the reasoning and the exposed balances and approvals. |
| Account | Generates the **Lifeboat key** in the browser: a BIP-39 phrase giving secp256k1 + ML-DSA-87, sealed with AES-GCM under a passphrase. From there it registers the key, opens a scoped window, creates the account, deposits from QoreX, and sends with an ML-DSA-87 signature over a reviewed digest. |
| Migrate | One hybrid-signed QoreX `MsgSend` sweeps exposed QOR and test tokens into the account. Revokes open approvals. |
| Inspector | For any transaction it shows the classical signature, the PQ signature and the chain's verdict. For Lifeboat actions it recomputes the digest and **re-runs `pqcVerify` live**. |
| Docs / Recovery | How it works, how to verify, limits. Recovery manages guardians, the security delay, the timelock and key rotation. |

QoreX does not offer arbitrary ML-DSA signing yet (`signArbitrary` is refused). So Lifeboat keeps its own browser-held PQ key, and QoreX funds it and migrates assets to it.

## Quick start

```sh
# contracts
git clone --recurse-submodules https://github.com/Im-2/lifeboat-qorechain && cd lifeboat-qorechain
forge test                       # 98 tests: unit, fuzz, invariant (with MockPQC)

# app
cd app && npm install && npm run dev     # http://localhost:5173
```

### Real-chain flow (scripts)

The keys are throwaway testnet keystores in `%USERPROFILE%/.lifeboat` (a cast keystore plus a password file plus a `.qrc` PQC recovery code). They are never in the repo.

```sh
npm install
npm run lb -- status                      # addresses, QOR, PQC key, window
npm run lb -- register all                # ML-DSA-87 keys with proof of possession
npm run lb -- window deployer 900 3 8000000
forge script script/Deploy.s.sol --rpc-url diana --broadcast --keystore ~/.lifeboat/deployer --password-file ~/.lifeboat/password.txt
npm run lb -- record-deploy
npm run lb -- window relayer 1200 6 4500000 --targets=<factory>,<predicted account>
npm run lb -- create deployer 0
npm run lb -- deposit deployer deployer 5
npm run lb -- pqsend deployer demo 1      # ML-DSA-87 signed, verified by pqcVerify
npm run lb -- attack deployer demo 2      # forged signature: BadSignature
```

## Verify a claim on chain

```sh
cast code 0x08920DD90B12f57248a94721f03374FF738159AE --rpc-url https://evm-testnet.qore.host | grep -o -i "0000000000000000000000000000000000000a0[12]"
cast call 0x59D480209ffD1c4B599ECCBa0C4CC29906d4135D "pqcVerifyPrecompile()(address)" --rpc-url https://evm-testnet.qore.host
```

Or open the Inspector with `#/inspector?tx=0x5db1f4f93aeb37fae9974b98fe46ddf18ebc0834a5291f16d1e75d35d2d20ba8`.

## Tests

- `forge test` runs 98 tests. They cover the happy path, the v2 timelock, rotation and guardian recovery (with every reject), the escrow and DAO modules, replay, wrong chain, wrong account, expiry, other key, unregistered/unproven/rotated keys, every fail-closed path of both precompiles, limits and window reset, allowlist, `policyVersion` invalidation, reentrancy through a malicious receiver and a malicious ERC-20, and digest and limit fuzzing.
- There are three invariants: funds leave only with a valid PQ signature, a nonce is never accepted twice, and window spend never exceeds the limit.
- **Unit tests use `MockPQC`, which is a mock.** It is etched at the precompile addresses. Real ML-DSA-87 verification is exercised only on diana, by the scripts and the app.

## Security

- Threat model: [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md)
- Audit (two-stage QCAI): [`docs/AUDIT.md`](docs/AUDIT.md). Both stages ran on 2 December 2026 on the same frozen source: 85/100, risk MEDIUM, 6 findings each time. Every finding was assessed against the code and backed by a test; no contract was changed, and none was a real bug. Assessments are ours, not independent.
- Recon notes, with every precompile fact and how it was verified: [`docs/NOTES.md`](docs/NOTES.md)

## Limitations

- Testnet only. It assumes the precompiles are correct and that the chain enforces hybrid signatures as documented.
- Daily limits slow a thief holding the PQ key; they do not stop one. The timelock applies per call, so set a daily limit too. Rotating the owner's key in the chain registry without a Lifeboat rotation freezes the account; funds are safe but stuck until a guardian recovery.
- The scanner reads approvals from the last 3 days only, because diana caps log queries at 10,000 blocks. Token prices do not exist on testnet, so each asset counts equally.
- Migrating fUSD/fETH/fBTC through their `erc20:` bank denoms is implemented but not yet exercised on chain.

## Credits

- [`qorechain/build-before-qday`](https://github.com/qorechain/build-before-qday) workshops (Apache-2.0):
  - `script/ts/lib/chain.ts` adapts the window, registration and broadcast helpers from `workshop-2/01-qday-vault/scripts/window.ts`.
  - `app/src/lib/qorex.ts` adapts the `MsgSend` encoder from `workshop-1/03-hybrid-inspector`.
  - The Inspector's native view follows the same inspector.
  - The `MockPQC` idea follows the vault's tests.
- **QoreChain kits:** `create-qorechain-dapp` (the `fullstack-web` template, with the command shown above), `@qorechain/sdk`, `@qorechain/evm`, `@qorechain/qorex-types` (the QoreX wallet provider), and `@qorechain/qorescan` (the CBOM in `docs/cbom/`, run with `npx`). The QoreChain AI auditor at dashboard.qorechain.io produced the two audit reports.
- **Contracts and tests:** [Foundry](https://github.com/foundry-rs/foundry) (`forge`, `cast`; MIT/Apache-2.0) and [forge-std](https://github.com/foundry-rs/forge-std) (MIT/Apache-2.0).
- **Scripts:** [viem](https://viem.sh) (MIT), [ethers](https://github.com/ethers-io/ethers.js) (MIT), [CosmJS](https://github.com/cosmos/cosmjs) (Apache-2.0), [tsx](https://github.com/privatenumber/tsx) (MIT) and TypeScript (Apache-2.0).
- **Frontend:** [React](https://react.dev) and [Vite](https://vitejs.dev) with `@vitejs/plugin-react` (MIT); [marked](https://github.com/markedjs/marked) (MIT), [highlight.js](https://highlightjs.org) (BSD-3-Clause) and `highlightjs-solidity` (BSD-3-Clause) render the docs page at build time; [sharp](https://sharp.pixelplumbing.com) (Apache-2.0) makes the hero images.
- **Fonts:** Instrument Serif and Inter (SIL OFL 1.1), self-hosted from `@fontsource/instrument-serif` and `@fontsource-variable/inter`.
- **Hosting and checks:** the static site runs on Vercel; Lighthouse was used for accessibility and performance checks.

## Licence

Apache-2.0. See [`LICENSE`](LICENSE).
