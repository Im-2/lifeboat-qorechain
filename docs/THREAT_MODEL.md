# Lifeboat threat model

## Scope

This covers the contracts (`PQAuth`, `LifeboatAccount`, `LifeboatFactory`), the static frontend and the scripts. It runs on the testnet `qorechain-diana` only.

## Assets

- QOR and ERC-20 / ERC-721 / ERC-1155 tokens held by a Lifeboat account.
- The owner's ML-DSA-87 secret key.
- The integrity of the account's policy: limits, allowlist and `policyVersion`.

## Assumptions (stated plainly)

1. The `pqcVerify` precompile (`0x…0a01`) correctly implements ML-DSA-87 (FIPS 204) verification.
2. The `pqcKeyStatus` precompile (`0x…0a02`) returns the key the account registered, and the possession proof it records is genuine.
3. The chain enforces hybrid signatures as documented. `hybrid_signature_mode` is `required` and `allow_classical_fallback` is `false` (read from `/qorechain/pqc/v1/params` on diana).
4. Validators can shift `block.timestamp` by a few seconds, not hours.

## Adversaries

| Adversary | Capability | Mitigation in Lifeboat | Test |
|---|---|---|---|
| Quantum attacker holding the owner's ECDSA key | Forges classical signatures. Can send EVM transactions as the owner while a window is open. | Assets sit in the account. Every outflow needs an ML-DSA-87 signature over the exact action, verified by `pqcVerify`. There is no ECDSA, `ecrecover` or `tx.origin` path, and no admin. | `testFuzz_forgedSignatureNeverPays`, `invariant_fundsLeaveOnlyWithValidSignature` |
| Same attacker re-registering or rotating the owner's PQ key on chain | Could swap the key the registry returns, if the chain allowed that with ECDSA alone (unverified) | The account pins `keccak256(pubkey)` at creation and refuses any action if the registry key no longer matches (`KeyChanged`). A registry change can lock the account, but cannot hand control to the attacker. | `test_rejectsKeyChangedInRegistry` |
| Relayer or front-runner | Sees a signed action in the mempool and resubmits, reorders or delays it | Monotonic nonce consumed before any call; deadline; the digest binds every call field. A resubmission is a no-op revert, and a relayer cannot change any field. | `test_rejectsReplayedNonce`, `test_rejectsTamperedFields`, `test_rejectsExpiredDeadline`, `invariant_nonceNeverReused` |
| Replay on another chain or another account | Reuses a signature | The EIP-712 domain binds `chainId` and `verifyingContract`. | `test_rejectsWrongChainId`, `test_rejectsSignatureForAnotherAccount` |
| Stale signature after a policy change | Uses an action signed before limits were tightened | `policyVersion` is part of the digest, and every policy change bumps it. | `test_policyBumpInvalidatesOldSignatures` |
| Holder of a leaked ML-DSA key, or a compromised signing device | Signs valid actions | Per-token daily limits (QOR and ERC-20 `transfer`/`approve`), an optional target allowlist, and a refusal of other calls to limited tokens. This caps the loss per 24 h. (Timelock, rotation and guardian recovery are planned as stretch.) | `test_dailyLimitNative`, `test_tokenLimitCountsTransferAndApprove`, `test_limitedTokenRefusesOtherSelectors`, `invariant_windowSpendWithinLimit` |
| Malicious call target (receiver or ERC-20) | Re-enters the account during an outgoing call | Reentrancy lock, checks-effects-interactions, and nonce consumed first | `test_reentrantReceiverIsBlocked`, `test_reentrantTokenIsBlocked` |
| Broken, missing or upgraded precompile | Returns garbage, nothing, or reverts | Fails closed. A revert, empty return, wrong length or a non-canonical bool means "invalid". The key-status layout is decoded strictly. | `test_verify*FailsClosed`, `test_keyStatus*FailsClosed`, `test_missingPrecompileFailsClosed` |
| Anyone creating an account in your name | Calls `createAccount(owner, salt)` | Harmless. Control is the owner's PQ key, and the account address is predictable. | `test_createdForSomeoneElseIsStillTheirs` |
| Compromised frontend | Asks the user to sign a bad action | The app decodes and shows the exact calls, nonce and deadline before signing. Contracts hold the real limits. The browser never sends the key anywhere. | manual |
| Malicious or lost guardian | Tries a takeover or stalls recovery | Not deployed yet (stretch). The planned design uses threshold k, a delay and an owner cancel. | — |

## Residual risks and limitations

- **Rate limit, not prevention.** The daily limit caps losses from a stolen PQ key; it does not prevent them. Rotation and recovery are stretch items.
- **Limits are per token.** Only tokens with a limit set are restricted to `transfer`/`approve`. Calls to other contracts are allowed unless the allowlist is on. NFTs are not limited.
- **`ActionExecuted` precedes the call.** It is emitted just before each call. If the call fails, the whole batch reverts, event included.
- **The registry key can lock the account.** A key rotation in the chain registry locks the account until a Lifeboat-side rotation exists (stretch). Funds stay safe but are frozen.
- **Gas.** About 300k gas per verify, plus about 74k of calldata for the 4,627-byte signature. A batch amortises it.
- **Readiness scan window.** The scanner reads approvals from a recent window only, because diana caps log queries at 10,000 blocks. Older approvals are not shown, and the UI says so.
- **Mocks.** Unit tests use `MockPQC`, which is a mock. Real ML-DSA verification is exercised only by the diana scripts.
