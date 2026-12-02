# Lifeboat documentation

Lifeboat is a post-quantum account and migration layer for EVM on QoreChain. Funds in a Lifeboat account move only with an ML-DSA-87 signature that the chain's `pqcVerify` precompile checks. A scanner shows how exposed any address is to a quantum attacker and moves its assets into a protected account in one transaction.

This page covers how to use Lifeboat, how it works, the contract reference, the security model, and how to verify every claim yourself on the QoreChain testnet.

- Network: `qorechain-diana` (EVM chain ID 9800)
- Source: https://github.com/lm-2/lifeboat-qorechain
- Licence: Apache-2.0

---

## 1. Why Lifeboat exists

Most blockchain accounts are protected by ECDSA signatures. A large enough quantum computer running Shor's algorithm could derive the private key from a public key and forge signatures. The day that becomes possible is called Q-Day.

Funds are at risk before Q-Day, not after. Anyone can record public keys and signatures today and use them later. The safe move is to put assets under post-quantum control before that date, and to make every later action require a post-quantum signature.

QoreChain adds two things Lifeboat builds on:

- Hybrid transaction signing: a classical secp256k1 signature plus an ML-DSA-87 signature.
- Two EVM precompiles that let a contract verify an ML-DSA-87 signature and read an account's key status.

Lifeboat uses them to give users an account where a stolen or forged classical key is not enough to move funds.

---

## 2. Quick start

You need the QoreX wallet set to the QoreChain testnet and some test QOR from the faucet.

1. **Connect.** Open the app and connect QoreX. The header shows the network `qorechain-diana`.
2. **Register your ML-DSA-87 key.** The app generates the key in your browser and registers it on chain next to your normal account key. The Onboard screen shows the key status read from `pqcKeyStatus`.
3. **Create your Lifeboat account.** The factory deploys a personal account bound to your registered key.
4. **Scan.** Paste any `0x` or `qor1` address in the Scanner. You get a readiness score from 0 to 100 and a list of what is exposed.
5. **Migrate.** One hybrid-signed transaction moves the exposed balances into your Lifeboat account.
6. **Spend.** Every outgoing action is signed with your ML-DSA key in the browser, verified on chain, and checked against your limits.
7. **Inspect.** The Inspector shows any transaction's classical signature, post-quantum signature and the chain's verdict.

Your ML-DSA private key is generated and used only in your browser. It is never sent to a server, because Lifeboat has no server.

---

## 3. How it works

### 3.1 Components

| Component | Role |
| --- | --- |
| `PQAuth` | Library that calls the two precompiles and builds the signed digest |
| `LifeboatAccount` | Per-user smart account that runs actions only with a valid post-quantum signature |
| `LifeboatFactory` | Creates accounts at deterministic addresses and records which account belongs to which owner |
| Frontend | Static single-page app: onboarding, account, scanner, migrate, inspector, docs |
| Chain | Source of truth: keys, nonces, limits and balances all live on chain |

There is no backend. The app reads the chain through the public RPC, and a transaction can be relayed by any funded account.

### 3.2 The signing flow

1. The browser builds the action: the calls to make, a nonce and a deadline.
2. The account's `digest` view returns the exact 32-byte value that must be signed. The app recomputes it independently before signing.
3. The browser signs the digest with the ML-DSA-87 private key.
4. Anyone, including a relayer, sends `execute` or `executeBatch` with the signature.
5. The account asks `pqcKeyStatus` whether the owner's key is registered and proven, checks the key hash, then asks `pqcVerify` to verify the signature. Any failure reverts.
6. The account checks limits and the allowlist, consumes the nonce, runs the calls and emits `ActionExecuted`.

```text
Browser                    Relayer / anyone             Lifeboat account              Chain precompiles
   |                             |                            |                              |
   | build action + digest       |                            |                              |
   | sign with ML-DSA-87 key     |                            |                              |
   |---- action + signature ---->|                            |                              |
   |                             |--- execute(...) ---------->|                              |
   |                             |                            |-- pqcKeyStatus(owner) ------>|
   |                             |                            |-- pqcVerify(pk, sig, digest)>|
   |                             |                            |<----------- true ------------|
   |                             |                            | check limits, use nonce, run |
   |<----------------------- ActionExecuted event ----------|                              |
```

Authority comes only from the signature. Whoever relays the transaction cannot change what it does.

---

## 4. Core concepts

**ML-DSA-87.** The NIST-standardised lattice-based signature scheme (FIPS 204), strongest parameter set. The scheme was formerly called Dilithium.

**Hybrid signing.** A QoreChain transaction carries a secp256k1 signature and an ML-DSA-87 signature. Lifeboat adds a second layer on top: the account itself demands an ML-DSA-87 signature for every action, so a forged classical signature alone moves nothing out of the account.

**Key binding.** An account registers an ML-DSA-87 public key on chain. Registration is proven by a signature from that key. `pqcKeyStatus` reports whether the key is registered and whether possession is proven.

**EVM window.** A time-boxed permission that lets an account send EVM transactions. Opening it requires the account's ML-DSA-87 key to be registered. A window is scoped by `blocks`, `maxTxs` and `maxValue` (value plus fees), plus optional `nativeOnly` and `allowedTargets` (up to 16 addresses). Lifeboat's relayer has its own window.

**Precompiles (diana).**

| Precompile | Address | Signature |
| --- | --- | --- |
| `pqcVerify` | `0x…0a01` | `pqcVerify(bytes pubkey, bytes signature, bytes message) returns (bool)` |
| `pqcKeyStatus` | `0x…0a02` | `pqcKeyStatus(address) returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)` |

`pqcVerify` takes the raw public key, not an address. A malformed signature returns `false`. Malformed calldata reverts. It signs the raw message bytes with no extra hashing, so a 32-byte digest works directly. The precompiles are live on diana only; mainnet needs a chain upgrade and a governance vote.

---

## 5. Contract reference

All contracts are immutable: no proxies, no admin keys, no owner-only escape hatches. They fail closed.

### 5.1 `PQAuth`

Authorisation library used by the account.

1. `staticcall` to `pqcKeyStatus(owner)`. Requires `registered`, `possessionProven`, `algorithmId == 1`, and `keccak256(pubkey) == keyHash`.
2. `staticcall` to `pqcVerify(pubkey, sig, abi.encodePacked(digest))`. Requires a 32-byte return that decodes to `true`. Anything else fails.

Pinning the key hash at account creation means a change in the chain's key registry cannot silently move control of the account. Rotation happens only through a post-quantum-signed `rotateKey`.

### 5.2 `LifeboatAccount`

**Storage**

| Field | Purpose |
| --- | --- |
| `address owner` (immutable) | The address whose key is registered on chain |
| `bytes32 keyHash` | `keccak256` of the owner's public key, pinned at creation |
| `uint256 nonce` | Replay protection |
| `uint256 policyVersion` | Bumped by every policy change; invalidates older signatures |
| `mapping(address => Limit) limits` | Per token; `address(0)` is native QOR. `Limit` holds `uint128 cap`, `uint128 spent`, `uint64 windowStart`, over a 24-hour window |
| `bool allowlistOn`, `mapping(address => bool) allowed` | Optional target allowlist |
| `mapping(address => bool) modules` | Enabled modules |
| Reentrancy lock | Guards every outgoing call |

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

`execute` is a batch of one, so both functions share one digest format and one signing path. The digest covers the chain ID, the account address, the policy version, the calls, the nonce and the deadline. Each call hashes as `keccak256(abi.encode(CALL_TYPEHASH, target, value, keccak256(data)))`. A signature made for one chain, account or policy version is invalid anywhere else.

**Policy**

- QOR value counts against the `address(0)` limit.
- For a token that has a limit, only `transfer` and `approve` are allowed, and both count against it.
- If the allowlist is on, any target not on it is rejected.
- `setLimit`, `setAllowlist`, `enableModule` and `rotateKey` can only be called by the account itself, through a PQ-signed `execute` to `address(this)`. Each one increases `policyVersion`.

**Events and holdings**

```solidity
event ActionExecuted(bytes32 indexed digest, address indexed target, uint256 value, uint256 nonce);
```

The account accepts QOR and implements the ERC-721 and ERC-1155 receiver hooks.

### 5.3 `LifeboatFactory`

- `createAccount(address owner, bytes32 salt)` uses CREATE2. It reads and pins the key hash, so the owner must already have a registered, proven key.
- `accountOf(owner)` returns the account. `predict(owner, salt)` returns the address in advance.
- Emits `AccountCreated`.

### 5.4 Key rotation, guardians and timelock

{{STATUS: write this section only for the features that are deployed and tested on diana. If a feature is not deployed, state "Not deployed in this version" and remove its details.}}

- `rotateKey`: needs a signature from the old key and the new key, then a delay.
- Guardian recovery: n guardian key hashes with threshold k; recovery needs k signatures plus a delay; the owner can cancel with the current key.
- Timelock: transfers above a threshold are queued; the owner's key can cancel; after the delay anyone can execute.

### 5.5 Modules

{{STATUS: same rule. Describe the escrow and DAO treasury modules only if deployed. A module can never move funds without the account's own post-quantum check.}}

---

## 6. The readiness scanner

The scanner works on any address, read-only, so you can check a wallet you do not control. It reads the chain and returns a score from 0 to 100 with its reasoning.

| Signal | Points | How it is read |
| --- | --- | --- |
| ML-DSA-87 key registered | 30 | `pqcKeyStatus` for the address |
| Funds held in a Lifeboat account | 40 | The share of QOR and test-token value already inside an account |
| No open approvals to unknown spenders | 15 | ERC-20 allowance reads for the known tokens |
| Guardians configured | 15 | Read from the account |

Each exposed balance and approval is listed with a button that fixes it. **Migrate** moves the exposed balances into your Lifeboat account in one hybrid-signed transaction. In the recorded demo, an address went from 45 to 85.

---

## 7. Security model

### 7.1 What is protected

- Moving funds out of a Lifeboat account requires a valid ML-DSA-87 signature. A forged ECDSA signature moves nothing.
- A signature is bound to one chain, one account and one policy version, and a nonce can be used once.
- If a precompile is missing, reverts or returns malformed data, the action fails.

### 7.2 Threat model

| Adversary | Capability | Mitigation |
| --- | --- | --- |
| Quantum attacker holding the user's ECDSA key | Forges classical signatures | Assets sit in the account; no action passes without the ML-DSA-87 check |
| Relayer or front-runner | Sees and resubmits a signed action | Nonce, deadline and digest binding; resubmission is a no-op |
| Replay on another chain or account | Reuses a signature | Chain ID and account address in the digest |
| Malicious or lost guardian | Tries to take over or stalls | Threshold, delay, owner cancel (if deployed) |
| Compromised frontend | Asks for a bad signature | The Inspector shows the decoded action; the contracts hold the real limits |

### 7.3 Assumptions and limits

- The precompiles are correct, and the chain enforces hybrid signatures as documented.
- Lifeboat runs on the QoreChain testnet. The precompiles are not live on mainnet yet.
- The QCAI audit is an AI-assisted review, and QoreScan is an inventory aid. Neither is a formal certification, and Lifeboat has not had a third-party audit.
- If you lose your ML-DSA key and have no recovery set up, you cannot move funds out of the account.
- Each `pqcVerify` costs about 312k gas, so a batch of signed actions is limited by the block gas limit.
- Your key is stored in your browser. Anyone with access to your browser profile can access it.

Full details are in `docs/THREAT_MODEL.md` and `docs/AUDIT.md`.

---

## 8. Verify it yourself

Every claim here can be checked on diana.

1. **The contracts use the precompiles.** Fetch each deployed contract's runtime code and search it for the precompile addresses.

   ```bash
   cast code <account-or-factory-address> --rpc-url {{RPC_URL}} | grep -c "0a01"
   ```

   A non-zero count means the runtime code contains the `pqcVerify` address.

2. **A signature check really happens.** Open the Inspector for any transaction hash. It re-runs `pqcVerify` live and confirms the recomputed digest equals the one in the `ActionExecuted` event.

3. **Forged or replayed actions fail.** The test suite and the scripts under `script/` include rejected replays, wrong-chain signatures and expired deadlines.

4. **The home-page numbers are live.** They are read from factory and account events. A number that cannot be read shows "—".

### Deployed contracts

| Contract | Address | Explorer |
| --- | --- | --- |
| `LifeboatFactory` | {{FACTORY_ADDRESS}} | {{LINK}} |
| Demo `LifeboatAccount` | {{ACCOUNT_ADDRESS}} | {{LINK}} |
| {{other deployed contracts}} | | |

### Key transactions

| What | Transaction |
| --- | --- |
| Account created | {{TX_HASH}} |
| PQ-signed `setLimit` (278,331 gas) | {{TX_HASH}} |
| PQ-signed send of 0.5 QOR (260,748 gas) | {{TX_HASH}} |
| Migrate: score 45 to 85 | {{TX_HASH}} |
| Rejected replay | {{TX_HASH}} |

Addresses and hashes are also in `deployments/diana.json`.

---

## 9. Testing

- `forge test` runs the full Foundry suite: {{N}} tests, including fuzz tests and three invariants (funds leave only through a valid signed action, a nonce is never accepted twice, spend in one window never exceeds the limit).
- Unit tests use a mock of the precompiles (`MockPQC`) because the real ones exist only on diana. The mock is a test helper only.
- Integration scripts in `script/` run the real flow against diana: register key, open the EVM window, create account, deposit, PQ-signed send, migrate.
- Run it yourself:

  ```bash
  forge test
  ```

---

## 10. Run it locally

```bash
git clone https://github.com/lm-2/lifeboat-qorechain
cd lifeboat-qorechain
forge test            # contracts
cd app && npm install && npm run dev   # frontend
```

{{Replace with the exact verified commands from the README.}}

The frontend is a static site with no server and no secrets. RPC URL and addresses are in a public config.

---

## 11. Using `PQAuth` in your own contract

Any contract can require a post-quantum signature the same way Lifeboat does: pin the signer's key hash, build a domain-separated digest, then call the two precompiles. See `contracts/PQAuth.sol` for the working implementation and `test/` for how to test against a mock.

{{Add a short, compiled and tested Solidity example taken from the repo.}}

---

## 12. FAQ

**Do I need a server or a login?** No. The wallet is the identity and the chain is the database.

**Where is my private key?** Only in your browser. It is generated and used there and never sent anywhere.

**Can someone else submit my signed action?** Yes, and that is by design. They cannot change it, and a signature works once.

**Is this live on mainnet?** No. The post-quantum precompiles are live on the QoreChain testnet only. Mainnet needs a chain upgrade and a governance vote.

**What if I lose my post-quantum key?** Without a recovery set up, funds in the account cannot be moved. Guardian recovery is described in section 5.4 if it is deployed in your version.

**Is it audited?** It has been through the QCAI AI audit, with findings fixed or documented in `docs/AUDIT.md`. It has not had a third-party audit.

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

---

## 14. Credits and licence

Built for the QoreChain "Build Before Q-Day" developer fest. Uses the QoreChain SDK, `@qorechain/pqc`, QoreSign, the QoreX integrations and QoreScan. Contracts built and tested with Foundry. Fonts: Instrument Serif and Inter. Licensed under Apache-2.0.
