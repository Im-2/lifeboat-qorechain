# Lifeboat documentation

Lifeboat is a post-quantum account and migration layer for EVM on QoreChain. Funds in a Lifeboat account move only with an ML-DSA-87 signature that the chain's `pqcVerify` precompile checks. A scanner shows how exposed any address is to a quantum attacker. A migrate screen then moves its assets into a protected account in one transaction.

This page covers how to use Lifeboat, how it works, the contract reference, the security model, and how to verify every claim yourself on the QoreChain testnet.

- Network: `qorechain-diana` (EVM chain ID 9800)
- Source: https://github.com/Im-2/lifeboat-qorechain
- Licence: Apache-2.0

---

## 1. Why Lifeboat exists

Most blockchain accounts are protected by ECDSA signatures. A large enough quantum computer running Shor's algorithm could derive the private key from a public key and forge signatures. The day that becomes possible is called Q-Day.

Funds are at risk before Q-Day, not only after it. Anyone can record public keys and signatures today and use them later. The safe move is to put assets under post-quantum control before that date, and to make every later action require a post-quantum signature.

QoreChain adds two things Lifeboat builds on:

- Hybrid transaction signing: a classical secp256k1 signature plus an ML-DSA-87 signature.
- Two EVM precompiles that let a contract verify an ML-DSA-87 signature and read an account's registered key.

Lifeboat uses them to give users an account where a stolen or forged classical key is not enough to move funds.

---

## 2. Quick start

You need the QoreX wallet set to the QoreChain testnet and some test QOR from the faucet (`dashboard.qorechain.io/faucet`).

1. **Create your Lifeboat key.** On the Account screen the app generates a key pair in your browser: a BIP-39 phrase that derives both a secp256k1 key and an ML-DSA-87 key. It is encrypted with your passphrase and kept only in this browser. QoreX cannot sign arbitrary data with its own ML-DSA key yet (`signArbitrary` is refused), so Lifeboat keeps its own post-quantum key.
2. **Fund it.** Connect QoreX and send a few QOR to the key with one hybrid-signed transaction, or use the faucet.
3. **Register the ML-DSA-87 key.** One classical transaction carries a proof of possession. The Account screen then shows the key status read from `pqcKeyStatus`.
4. **Open a scoped EVM window.** A hybrid-signed message from the key opens a window that admits only transactions to the factory and your account.
5. **Create your Lifeboat account.** The factory deploys a personal account bound to your registered key.
6. **Scan.** Paste any `0x` or `qor1` address into the Scanner. You get a readiness score from 0 to 100 and a list of what is exposed.
7. **Migrate.** One hybrid-signed QoreX transaction moves the exposed balances into your Lifeboat account.
8. **Spend.** Every outgoing action is signed with the ML-DSA-87 key in the browser, verified on chain, and checked against your limits.
9. **Protect.** On the Recovery screen, set k-of-n guardians, a security delay and a timelock for large transfers.
10. **Inspect.** The Inspector shows any transaction's classical signature, post-quantum signature and the chain's verdict.

Your ML-DSA private key is generated and used only in your browser. It is never sent anywhere, because Lifeboat has no server.

---

## 3. How it works

### 3.1 Components

| Component | Role |
| --- | --- |
| `PQAuth` | Library that calls the two precompiles, validates their answers and builds the signed digest |
| `LifeboatAccount` | Per-user smart account that runs actions only with a valid post-quantum signature |
| `LifeboatFactory` | Creates accounts at deterministic addresses and records which account belongs to which owner |
| `PQEscrow`, `PQDao` | Modules for escrow and a voted treasury; usable only by Lifeboat accounts |
| Frontend | Static single-page app: home, scanner, account, migrate, inspector, recovery and docs |
| Chain | Source of truth: keys, nonces, limits and balances all live on chain |

There is no backend. The app reads the chain through the public diana endpoints, which send CORS headers. Any funded account with a live EVM window can relay a signed action.

### 3.2 The signing flow

1. The browser builds the action: the calls to make, a nonce and a deadline.
2. The app computes the EIP-712 digest itself and compares it with the account's `digest` view. If the two differ, it refuses to sign.
3. The browser signs the digest with the ML-DSA-87 private key.
4. Anyone, including a relayer, sends `execute` or `executeBatch` with the 4,627-byte signature.
5. The account asks `pqcKeyStatus` for the owner's key. It requires the key to be registered, possession-proven, ML-DSA-87, and to match the pinned hash. It then asks `pqcVerify` to verify the signature. Any failure reverts.
6. The account checks the nonce and deadline, consumes the nonce, applies limits, the allowlist and the timelock threshold, runs the calls and emits `ActionExecuted`.

<!-- live:signing-flow:start -->
```text
Browser                    Relayer / anyone             Lifeboat account              Chain precompiles
   |                             |                            |                              |
   | build action + digest       |                            |                              |
   | sign with ML-DSA-87 key     |                            |                              |
   |---- action + signature ---->|                            |                              |
   |                             |--- executeBatch(...) ----->|                              |
   |                             |                            |-- pqcKeyStatus(owner) ------>|
   |                             |                            |-- pqcVerify(pk, sig, digest)>|
   |                             |                            |<----------- true ------------|
   |                             |                            | nonce, limits, run calls     |
   |<----------------------- ActionExecuted event ------------|                              |
```
<!-- live:signing-flow:end -->

Authority comes only from the signature. Whoever relays the transaction cannot change what it does.

---

## 4. Core concepts

**ML-DSA-87.** The NIST-standardised lattice-based signature scheme (FIPS 204), in its strongest parameter set. It was formerly called Dilithium. Public keys are 2,592 bytes and signatures 4,627 bytes.

**Hybrid signing.** A QoreChain native transaction carries a secp256k1 signature and an ML-DSA-87 signature. Lifeboat adds a second layer on the EVM: the account itself demands an ML-DSA-87 signature for every action, so a forged classical signature alone moves nothing out of the account.

**Key binding.** An account registers an ML-DSA-87 public key on chain with a proof of possession. `pqcKeyStatus` reports the key, its algorithm and whether possession is proven. Registering is the one message the chain accepts signed with the classical key alone.

**EVM window.** A time-boxed permission that lets an account send EVM transactions. It is opened by a hybrid-signed native message, so the ML-DSA-87 key must already be registered. A window is scoped by `blocks`, `maxTxs` and `maxValue` (value plus fees), plus optional `nativeOnly` and `allowedTargets` (up to 16 addresses). We verified on diana that `allowedTargets` is enforced: a send to an address outside the list is refused. The Lifeboat key opens its own window, scoped to the factory and its account.

**Precompiles (diana).**

| Precompile | Address | Signature |
| --- | --- | --- |
| `pqcVerify` | `0x0000000000000000000000000000000000000a01` | `pqcVerify(bytes pubkey, bytes signature, bytes message) returns (bool)` |
| `pqcKeyStatus` | `0x0000000000000000000000000000000000000a02` | `pqcKeyStatus(address) returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)` |

`pqcVerify` takes the raw public key, not an address. Behaviour we verified on diana:

- A malformed signature returns `false`, while malformed calldata reverts.
- The message is raw bytes with no extra hashing, so a 32-byte digest works directly.
- Neither address has EVM code (`eth_getCode` is empty), which is why `PQAuth` uses a low-level `staticcall`.
- On mainnet (chain 9801), a read-only call to `pqcKeyStatus` returns empty data: the precompiles are live on diana only.

---

## 5. Contract reference

The contracts have no proxies, no admin keys and no owner-only escape hatches, and they fail closed. The owner and key of an account can change only through the two-key rotation or the guardian recovery described in section 5.4.

### 5.1 `PQAuth`

The authorisation library used by the account.

1. `staticcall` to `pqcKeyStatus(owner)`. The raw answer is decoded strictly. It must be `registered`, `possessionProven`, `algorithmId == 1`, with a 2,592-byte key. The account then checks `keccak256(pubkey) == keyHash`.
2. `staticcall` to `pqcVerify(pubkey, sig, abi.encodePacked(digest))`. The signature must be 4,627 bytes, and the call must return exactly one 32-byte word equal to 1. A revert, empty, short or long return, or any other value, counts as invalid.

Because the key hash is pinned, a change in the chain's key registry cannot silently move control of the account. Control moves only through a rotation proven by both keys, or a guardian recovery, each with a delay.

### 5.2 `LifeboatAccount`

**Storage**

| Field | Purpose |
| --- | --- |
| `address owner` | The address whose registered key controls the account. Changes only by rotation or recovery |
| `bytes32 keyHash` | `keccak256` of the owner's public key, pinned |
| `uint256 nonce` | Replay protection, one per executed action |
| `uint256 policyVersion` | Bumped by every policy or owner change; part of the digest, so older signatures and queued transfers become invalid |
| `uint64 securityDelay` | Delay for rotation, recovery and queued transfers (default 10 minutes, 1 minute to 30 days) |
| `mapping(address => Limit) limits` | Per token; `address(0)` is native QOR. `Limit` holds `uint128 cap`, `uint128 spent`, `uint64 windowStart`, over a 24-hour window |
| `bool allowlistEnabled`, `mapping(address => bool) allowed` | Optional target allowlist |
| `mapping(address => uint128) largeThreshold` | Calls moving more than this must go through the timelock queue |
| `mapping(bytes32 => Queued) queued`, `queueNonce` | Queued large transfers |
| guardians, `guardianKeyHash`, `guardianThreshold`, `recoveryNonce` | k-of-n guardians with pinned key hashes |
| `pendingRotation`, `pendingRecovery` | Key changes waiting out the delay |
| Reentrancy lock | Guards every execution path |

`factory`, `pqcVerifyPrecompile` and `pqcKeyStatusPrecompile` are immutables. The account calls the precompiles through them, so the full addresses appear in its runtime code.

**Types and functions**

```solidity
struct Call { address target; uint256 value; bytes data; }

function execute(Call calldata c, uint256 nonce, uint256 deadline, bytes calldata pqSig)
    external payable returns (bytes memory);

function executeBatch(Call[] calldata calls, uint256 nonce, uint256 deadline, bytes calldata pqSig)
    external payable returns (bytes[] memory);

function digest(Call[] calldata calls, uint256 nonce, uint256 deadline)
    external view returns (bytes32);
```

`execute` is a batch of one, so both functions share one digest format and one signing path. The digest is EIP-712:

- domain `Lifeboat`, version `1`, the chain ID and the account address;
- struct `Batch(Call[] calls,uint256 nonce,uint256 deadline,uint256 policyVersion)`;
- each call hashes as `keccak256(abi.encode(CALL_TYPEHASH, target, value, keccak256(data)))`.

A signature made for one chain, account or policy version is invalid anywhere else.

**Policy**

- QOR value counts against the `address(0)` limit.
- For a token that has a limit or a timelock threshold, only `transfer` and `approve` are allowed, and both count against it.
- If the allowlist is on, any target other than the account itself must be on it.
- These functions can only be called by the account itself, through a PQ-signed `execute` to `address(this)`:
  - they bump `policyVersion`: `setLimit`, `setAllowlistEnabled`, `setAllowed`, `setSecurityDelay`, `setLargeThreshold`, `setGuardians`;
  - they do not bump it: `queue`, `cancelQueued`, `proposeRotation`, `cancelKeyChange`.

**Events and holdings**

```solidity
event ActionExecuted(bytes32 indexed digest, address indexed target, uint256 value, uint256 nonce);
```

The account accepts QOR and implements the ERC-721 and ERC-1155 receiver hooks. A native `MsgSend` to the account's `qor1` address also credits it, without emitting `Deposited`.

### 5.3 `LifeboatFactory`

- `createAccount(address owner, bytes32 salt)` uses CREATE2. The new account reads and pins the owner's key hash, so the owner must already have a registered, proven key.
- `accountOf(owner)` returns the first account created for an owner. `predict(owner, salt)` returns the address in advance. `isLifeboat(address)` tells whether the factory created an address.
- It emits `AccountCreated`.

### 5.4 Key rotation, guardians and timelock

All three are deployed in `LifeboatAccount` v2 (factory v2), covered by 22 tests and run once each on diana. The transactions are listed under "Key transactions" in section 8.

- **Rotation (two keys plus a delay).**
  1. The current key proposes `proposeRotation(newOwner, newKeyHash)` through a PQ-signed self-call.
  2. The new key proves possession by signing `rotationDigest()`, submitted with `acceptRotation`.
  3. After `securityDelay`, anyone can call `finalizeRotation`.

  The current key can call `cancelKeyChange(false)` until then. For a rotation in the chain registry at the same address, propose first, rotate in the registry, then accept.
- **Guardian recovery (k of n plus a delay).**
  1. `setGuardians(guardians, k)` pins each guardian's registered key hash (up to 8 guardians).
  2. Anyone submits k distinct guardian ML-DSA-87 signatures over `recoveryDigest(newOwner, newKeyHash)` with `startRecovery`.
  3. After the delay, anyone calls `finalizeRecovery`.

  The current key can call `cancelKeyChange(true)` within the delay. `recoveryNonce` makes used signatures single-use. A single guardian cannot act alone.
- **Timelock.**
  1. A call that moves more than `largeThreshold[token]` is refused with `NeedsTimelock`.
  2. The owner queues it through a PQ-signed `queue(calls)`.
  3. After the delay, anyone can call `executeQueued`. The owner can `cancelQueued`.

  Any policy or owner change voids queued items. Queued transfers skip the daily limit but keep the allowlist.

  The threshold applies to each call on its own. A holder of the PQ key could split one large transfer into several calls below the threshold, so the timelock only holds if you also set a daily limit, which counts every call. Set both.

### 5.5 Modules

Two modules are deployed on diana and each ran once for real (see "Key transactions"). Both accept calls only from accounts that `LifeboatFactory.isLifeboat` knows. A Lifeboat account calls a module only through `execute` or `executeBatch`, which need the owner's ML-DSA-87 signature. So a module can never move funds for someone who did not sign with their post-quantum key, and the modules contain no signature code of their own. Both are immutable, with no admin.

- **`PQEscrow`.** `create(beneficiary, arbitrator, deadline)` locks `msg.value` for a deal between three Lifeboat accounts (the arbitrator is optional). The depositor or arbitrator can `release` to the beneficiary. The beneficiary or arbitrator can `refund` to the depositor, and the depositor can reclaim after the deadline. A deal settles once. On diana, a release attempted by the beneficiary was refused, and the depositor's release paid the beneficiary 0.5 QOR.
- **`PQDao`.** Members are Lifeboat accounts fixed at deployment, with a fixed quorum and voting period (here 2 of 3 and 60 seconds). A member proposes a call from the treasury, each member votes once from their account, and after the vote anyone can `execute` a proposal whose yes votes reach the quorum and exceed the no votes. On diana, two PQ-signed yes votes passed a proposal, an early execute was refused (`StillOpen`), and the execution paid 0.2 QOR.

Each vote or escrow action costs a normal PQ-signed action (about 270,000 to 400,000 gas). A vote batch from several members is therefore several transactions, one per member.

---

## 6. The readiness scanner

The scanner works on any address, read-only, so you can check a wallet you do not control. It reads the chain and returns a score from 0 to 100 with its reasoning.

| Signal | Points | How it is read |
| --- | --- | --- |
| ML-DSA-87 key registered and proven | 30 (15 if not proven) | `pqcKeyStatus` for the address |
| Funds held in a Lifeboat account | 40 | Share of QOR, fUSD, fETH and fBTC already inside the account the address owns, averaged per asset (there is no testnet price feed). Up to 1 QOR kept for fees is not counted as exposed |
| No open approvals to unknown spenders | 15 | fUSD, fETH and fBTC `Approval` logs from the last 3 days, then `allowance()` for each spender found. diana caps log queries at 10,000 blocks, so older approvals are not shown |
| Guardians configured | 15 | `guardianThreshold()` of a v2 account; v1 accounts have no guardians |

Each exposed balance and approval is listed with a link to fix it. **Migrate** moves the exposed balances into your Lifeboat account in one hybrid-signed transaction. On diana, the demo address went from 45 to 85 right after one migrate transaction (`B11E5985…`). A live scan of it now reads 78, because the later timelock test sent 2 QOR back to that address, outside its account. Its account is v1, so the guardian points are not available to it.

---

## 7. Security model

### 7.1 What is protected

- Moving funds out of a Lifeboat account requires a valid ML-DSA-87 signature from the owner's pinned key. A forged ECDSA signature moves nothing.
- A signature is bound to one chain, one account and one policy version, and a nonce can be used once.
- If a precompile is missing, reverts or returns malformed data, the action fails.
- Losing the key is not final when guardians are set.
- A single call above the timelock threshold waits out a delay the owner can cancel. Several smaller calls are limited only by the daily limit, so set a daily limit as well.

### 7.2 Threat model

| Adversary | Capability | Mitigation |
| --- | --- | --- |
| Quantum attacker holding the user's ECDSA key | Forges classical signatures | Assets sit in the account; no action passes without the ML-DSA-87 check |
| Relayer or front-runner | Sees and resubmits a signed action | Nonce, deadline and digest binding; resubmission reverts |
| Replay on another chain or account | Reuses a signature | Chain ID and account address in the digest |
| Holder of a leaked ML-DSA key | Signs valid actions | Daily limits (the binding control), allowlist, timelock on single large calls, guardian recovery |
| Script injected into the website | Reads the browser-held key | A Content-Security-Policy allows scripts only from the site itself and network requests only to the three diana endpoints (tested: an inline script and a request to another origin were refused). The key is encrypted at rest and still unlocked in memory while you use it. |
| Malicious or lost guardian | Tries to take over or stalls | Threshold k, security delay, owner cancel, single-use signatures |
| Compromised frontend or RPC | Asks for a bad signature | The app shows the decoded action and recomputes the digest before signing; the contracts hold the real limits |

### 7.3 Assumptions and limits

- The precompiles are correct, and the chain enforces hybrid signatures as documented (`hybrid_signature_mode: required`, `allow_classical_fallback: false` in the chain's PQC parameters).
- Lifeboat runs on the QoreChain testnet. The precompiles are not live on mainnet.
- QoreScan is an inventory aid (its result is in `docs/cbom/`). The QCAI audit is an AI-assisted review: both stages ran on 2 December 2026 on the same source (85/100, risk MEDIUM, 6 findings each), and `docs/AUDIT.md` records each finding, our assessment of it and the test that backs it. Neither tool is a formal certification, and Lifeboat has not had a third-party audit.
- Measured on diana, a PQ-signed action costs about 250,000 to 290,000 gas. A guardian recovery with two signatures cost 504,568.
- Your key is stored encrypted in your browser (AES-GCM under a PBKDF2 passphrase key). Anyone with your browser profile and passphrase can use it, and a compromised browser or extension can read it while it is unlocked.
- Escrow and DAO treasury funds are held by the module contracts. A deal or proposal is only as trustworthy as the parties' PQ keys.
- Rotating the owner's key in the chain registry without a Lifeboat rotation freezes the account. The funds stay safe but cannot move until a guardian recovery completes.

Full details are in `docs/THREAT_MODEL.md` and `docs/AUDIT.md`.

---

## 8. Verify it yourself

Every claim here can be checked on diana.

1. **The contracts use the precompiles.** Fetch a deployed contract's runtime code and search it for the precompile addresses.

<!-- live:verify:start -->
```bash
cast code 0x980CD7058F612D3E3723Fe1147110359F726dC41 --rpc-url https://evm-testnet.qore.host | grep -o -i "0000000000000000000000000000000000000a01"
```
<!-- live:verify:end -->

   A match means the runtime code contains the full `pqcVerify` address.

2. **A signature check really happens.** Open the Inspector for any Lifeboat transaction hash. It recomputes the digest at the previous block, confirms it equals the one in the `ActionExecuted` event, and re-runs `pqcVerify` live.

3. **Forged or replayed actions fail.** The test suite covers replays, wrong-chain and wrong-account signatures, expired deadlines and every precompile failure mode. On diana, both are also mined as real reverted transactions: the same signed action submitted twice reverts with `BadNonce` (`0x58f8be8a81b66ee493a663d3bdab3bfbeaf026ad821cba7627abec144aca699b`), and a valid digest signed by a different ML-DSA-87 key reverts with `BadSignature` (`0x70d63d9aa78ebcc64f47a7c834af9b8f680723e2231469748f002084af113d85`). `npm run lb -- attack` simulates the forged signature without spending gas.

4. **The home-page numbers are live.** They are read from factory and account events and from balances. A number that cannot be read shows "—".

### Deployed contracts

<!-- live:contracts:start -->
| Contract | Address |
| --- | --- |
| `LifeboatFactory` v2 | `0x980CD7058F612D3E3723Fe1147110359F726dC41` |
| `LifeboatFactory` v1 | `0x08920DD90B12f57248a94721f03374FF738159AE` |
| `LifeboatAccount` v2 (timelock, recovery and rotation run) | `0x3643857DA2b831c7712b5f832142d8Cb8Ca8EB95` |
| `LifeboatAccount` v1 (created from the browser key) | `0xdDe510c6b2A656C2c8aFa95eFb6a904daBe0E5d7` |
| `PQEscrow` | `0x0843485a3fb82ec3f2a5c5bd3dd295ce85560f91` |
| `PQDao` | `0x770ab55cc50e1afff1ebc5768d3e181ca5d70867` |
<!-- live:contracts:end -->

### Key transactions

<!-- live:transactions:start -->
| What | Transaction |
| --- | --- |
| PQ-signed send of 0.5 QOR signed in the browser (260,748 gas) | `0x6c5d373286879639b39cc3f31ebeaecc9fe024cc272149cb4c2331fd541f46d1` |
| PQ-signed `setLimit` (278,331 gas) | `0xd4f0cf012f1b6860ea8430663f8643bbc866e599fb2921d461ee9fbac26e4078` |
| Migrate in one hybrid `MsgSend`: score 45 to 85 | `B11E5985405BC5DA83172B9A645DDB23BF1915C3C3DE9D38FAB52E4C1C5F02C1` |
| Recovery started with 2-of-2 guardian signatures | `0xbcc077a014744c8b472aab6c0edea3f818387233cbac93d83b93b18e297af0c7` |
| Timelock: PQ-signed queue, then the owner cancels it | `0xd60bbb93b9afb5801c46b7e3e5916ebb66afbec07c17a89337dbc0f69ca849a2` |
| Replay refused: the same signed action submitted twice reverts (`BadNonce`) | `0x58f8be8a81b66ee493a663d3bdab3bfbeaf026ad821cba7627abec144aca699b` |
| Wrong signature refused: a different ML-DSA-87 key reverts (`BadSignature`) | `0x70d63d9aa78ebcc64f47a7c834af9b8f680723e2231469748f002084af113d85` |
| Escrow released by the depositor, beneficiary paid 0.5 QOR | `0xdc3bd2c5e5fe5e424aec27224eecc8245fea85350afed5fff53e5d6cdb9005dd` |
| DAO proposal executed after two PQ-signed votes | `0xc5bc938a8aab32d39503efd42740c54a67b8ecb38c8680647ca4032ef1dba67e` |
<!-- live:transactions:end -->

Every address and hash is in `deployments/diana.json`. The site reads its tables from that file.

---

## 9. Testing

- `forge test` runs 98 Foundry tests, including fuzz tests and three invariants: funds leave only through a valid signed action, a nonce is never accepted twice, and spend in one window never exceeds the limit.
- Unit tests use a mock of the precompiles (`MockPQC`), because the real ones exist only on diana. The mock is a test helper only.
- The scripts in `script/` run the real flow against diana: register keys, open EVM windows, deploy, create accounts, deposit, PQ-signed sends, migrate, the v2 timelock, recovery and rotation (`script/ts/stretch.ts`), and the escrow and DAO modules (`script/ts/modules.ts`).
- Run it yourself:

```bash
forge test
```

---

## 10. Run it locally

```bash
git clone --recurse-submodules https://github.com/Im-2/lifeboat-qorechain
cd lifeboat-qorechain
forge test                                 # contracts: 98 tests
cd app && npm install && npm run dev       # frontend on http://localhost:5173
```

To run the real-chain flow, use throwaway testnet keystores in `%USERPROFILE%/.lifeboat`, never in the repo:

```bash
npm install
npm run lb -- status
npm run lb -- register all
npm run lb -- window deployer 900 3 8000000
forge script script/Deploy.s.sol --rpc-url diana --broadcast --keystore ~/.lifeboat/deployer --password-file ~/.lifeboat/password.txt
npm run lb -- record-deploy
npm run lb -- create deployer 0
npm run lb -- pqsend deployer demo 1
npx tsx script/ts/stretch.ts setup
npx tsx script/ts/modules.ts setup        # then: escrow, dao
```

The frontend is a static site with no server and no secrets. The RPC URLs and addresses are in a public config (`app/src/config.ts`, `deployments/diana.json`).

---

## 11. Using `PQAuth` in your own contract

Any contract can require a post-quantum signature the same way Lifeboat does: pin the signer's key hash, build a domain-separated digest, then call the two precompiles. `contracts/examples/PQNote.sol` is the smallest working example. It compiles with the repo, and `test/PQNote.t.sol` tests it.

```solidity
// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {PQAuth} from "../PQAuth.sol";

contract PQNote {
    address public immutable author;
    bytes32 public immutable keyHash;
    uint256 public nonce;
    string public note;

    error KeyChanged();
    error BadSignature();

    constructor(address author_) {
        author = author_;
        keyHash = keccak256(PQAuth.registeredKey(author_)); // reverts unless registered + proven ML-DSA-87
    }

    function digestFor(string calldata text) public view returns (bytes32) {
        bytes32 structHash = keccak256(abi.encode(keccak256("SetNote(string text,uint256 nonce)"), keccak256(bytes(text)), nonce));
        return keccak256(abi.encodePacked("\x19\x01", PQAuth.domainSeparator(address(this)), structHash));
    }

    function setNote(string calldata text, bytes calldata sig) external {
        bytes memory pubkey = PQAuth.registeredKey(author);
        if (keccak256(pubkey) != keyHash) revert KeyChanged();
        if (!PQAuth.verify(pubkey, sig, digestFor(text))) revert BadSignature();
        ++nonce;
        note = text;
    }
}
```

---

## 12. FAQ

**Do I need a server or a login?** No. The key in your browser is the identity and the chain is the database.

**Where is my private key?** Only in your browser, encrypted with your passphrase. It is generated and used there and never sent anywhere.

**Can someone else submit my signed action?** Yes, by design. They cannot change it, and a signature works once.

**Is this live on mainnet?** No. The post-quantum precompiles answer on the QoreChain testnet only.

**What if I lose my post-quantum key?** If you set guardians on a v2 account, k of them can move control to a new key after the security delay. Without guardians, the funds in the account cannot be moved. Your recovery phrase restores the key in any browser.

**Is it audited?** Partly. Both stages of the QCAI audit ran on the full contract source and each scored 85/100 (risk MEDIUM, 6 findings). We read every finding against the code, concluded that none describes behaviour the code has, and wrote a test for each (`docs/AUDIT.md`); that assessment is ours, not independent. Lifeboat has not had a third-party audit.

---

## 13. Glossary

| Term | Meaning |
| --- | --- |
| Q-Day | The point when a quantum computer can break elliptic-curve signatures |
| ML-DSA-87 | NIST post-quantum signature scheme, formerly Dilithium |
| Hybrid signature | A classical and a post-quantum signature on the same transaction |
| Precompile | A contract at a fixed address implemented by the chain itself |
| EVM window | A scoped, time-limited permission to send EVM transactions |
| CBOM | Cryptography bill of materials: an inventory of the cryptography a system uses |
| Digest | The 32-byte value that is actually signed |
| Guardian | A trusted account whose ML-DSA-87 signature counts towards a k-of-n recovery |

---

## 14. Credits and licence

Built for the QoreChain "Build Before Q-Day" developer fest. It uses `@qorechain/sdk`, `@qorechain/evm`, `@qorechain/qorex-types` and the QoreX wallet, and was scaffolded with `npx create-qorechain-dapp app --template fullstack-web`. Parts are adapted from the `qorechain/build-before-qday` workshops (Apache-2.0). Contracts are built and tested with Foundry. Fonts: Instrument Serif and Inter. Licensed under Apache-2.0.
