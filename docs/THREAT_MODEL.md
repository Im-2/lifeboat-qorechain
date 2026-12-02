# Lifeboat threat model

## Scope

This covers the contracts (`PQAuth`, `LifeboatAccount`, `LifeboatFactory`, the `PQEscrow` and `PQDao` modules), the static frontend and the scripts. It runs on the testnet `qorechain-diana` only.

## Assets

- QOR and ERC-20 / ERC-721 / ERC-1155 tokens held by a Lifeboat account, and funds held by a module (escrow deals, the DAO treasury).
- The owner's ML-DSA-87 secret key, which lives encrypted in the browser.
- The integrity of an account's policy: limits, allowlist, timelock threshold, guardians, delay and `policyVersion`.

## Assumptions (stated plainly)

1. The `pqcVerify` precompile (`0x…0a01`) correctly implements ML-DSA-87 (FIPS 204) verification.
2. The `pqcKeyStatus` precompile (`0x…0a02`) returns the key the account registered, and the possession proof it records is genuine.
3. The chain enforces hybrid signatures as documented. `hybrid_signature_mode` is `required` and `allow_classical_fallback` is `false` (read from `/qorechain/pqc/v1/params` on diana).
4. Validators can shift `block.timestamp` by a few seconds, not hours.
5. The user's browser, operating system and extensions are not compromised while the key is unlocked.

## Adversaries

| Adversary | Capability | Mitigation in Lifeboat | Tests |
| --- | --- | --- | --- |
| Quantum attacker holding the owner's ECDSA key | Forges classical signatures. Can send EVM transactions as the owner while a window is open. | Assets sit in the account. Every outflow needs an ML-DSA-87 signature over the exact action, verified by `pqcVerify`. There is no ECDSA, `ecrecover` or `tx.origin` path, and no admin. | `testFuzz_forgedSignatureNeverPays`, `invariant_fundsLeaveOnlyWithValidSignature`; on diana, a forged signature is refused with `BadSignature` |
| Same attacker re-registering or rotating the owner's PQ key in the chain registry | Could swap the key the registry returns, if the chain allowed that with ECDSA alone (unverified) | The account pins `keccak256(pubkey)`. If the registry key no longer matches, every action fails (`KeyChanged`). The account may freeze but control cannot pass to the attacker. A guardian recovery can unfreeze it. | `test_rejectsKeyChangedInRegistry` |
| Relayer or front-runner | Sees a signed action and resubmits, reorders or delays it | Monotonic nonce consumed before any call, deadline, and a digest that binds every call field. A resubmission reverts, and a relayer cannot change any field. | `test_rejectsReplayedNonce`, `test_rejectsTamperedFields`, `test_rejectsExpiredDeadline`, `invariant_nonceNeverReused` |
| Replay on another chain or account | Reuses a signature | The EIP-712 domain binds `chainId` and `verifyingContract`. | `test_rejectsWrongChainId`, `test_rejectsSignatureForAnotherAccount` |
| Stale signature after a policy change | Uses an action signed before limits were tightened | `policyVersion` is part of the digest, and every policy and owner change bumps it. Queued transfers are voided too. | `test_policyBumpInvalidatesOldSignatures`, `test_policyChangeVoidsQueued` |
| Holder of a leaked ML-DSA key | Signs valid actions until noticed | Per-token daily limits are the binding control: they count every call. Also an optional allowlist, a refusal of other calls to limited tokens, a timelock on single large calls that the owner can cancel, and guardian recovery to a new key. | `test_dailyLimitNative`, `test_tokenLimitCountsTransferAndApprove`, `test_limitedTokenRefusesOtherSelectors`, `invariant_windowSpendWithinLimit`, `test_largeTransferNeedsTimelock`, `test_queueWaitExecute`, `test_ownerCancelsQueued` |
| Malicious or lost guardian | Tries a takeover, or stalls recovery | Threshold k of n, each guardian's key hash pinned at setup, a security delay in which the current key can cancel, and single-use signatures (`recoveryNonce`). One guardian cannot act alone. | `test_guardianCannotActAlone`, `test_guardianDuplicateIndexRejected`, `test_nonGuardianSignatureRejected`, `test_ownerCancelsRecoveryAndSignaturesAreSpent`, `test_guardianKeyRotatedInRegistryRejected` |
| Attacker who gets one of two keys during a rotation | Tries to take over through `proposeRotation` or `acceptRotation` | A rotation needs a PQ-signed proposal from the current key and a signature from the new key, then a delay. The new key's signature over `rotationDigest()` is the proof of possession. | `test_rotationNeedsBothKeysAndDelay`, `test_rotationRejectsWrongKeyHash`, `test_rotationProposeIsSelfOnly`, `test_ownerCancelsRotation` |
| Malicious call target (receiver or ERC-20) | Re-enters the account during an outgoing call | Reentrancy lock, checks-effects-interactions, and the nonce consumed first | `test_reentrantReceiverIsBlocked`, `test_reentrantTokenIsBlocked` |
| Broken, missing or upgraded precompile | Returns garbage, nothing, or reverts | Fails closed. A revert, empty return, wrong length or a non-canonical bool means "invalid". The key-status layout is decoded strictly. | `test_verify*FailsClosed`, `test_keyStatus*FailsClosed`, `test_missingPrecompileFailsClosed` |
| Anyone creating an account in your name | Calls `createAccount(owner, salt)` | Harmless: control is the owner's PQ key, and the address is predictable. | `test_createdForSomeoneElseIsStillTheirs` |
| Someone using a module without the PQ signature | Calls `PQEscrow` or `PQDao` as a Lifeboat account | Modules accept only `isLifeboat` accounts, and an account calls out only through `execute` or `executeBatch`, which verify the owner's signature. A forged signature fails at the account. | `test_escrowCallRequiresThePqSignature`, `test_daoForgedSignatureCannotVote`, `test_escrowRejectsPlainAddressesAndBadDeals` |
| Misbehaving escrow or DAO party | Releases or refunds as the wrong party, votes twice, executes early, or double-settles | Role checks per function, single settlement, one vote per member, execution only after the vote and only if the quorum is reached and yes exceeds no. | `test_escrowOnlyRightPartyAndDeadlineGate`, `test_escrowRefundByBeneficiaryAndNoDoubleSpend`, `test_daoDoubleVoteAndNonMemberAndClosed`, `test_daoFailsWithoutQuorumOrMajority` |
| Compromised frontend or RPC | Asks the user to sign a bad action | The app recomputes the EIP-712 digest itself and refuses to sign if the account's `digest()` disagrees. It shows the decoded calls, nonce and deadline first. The contracts hold the real limits. | digest match checked on diana; manual |
| Script injected into the website | Reads the browser-held key | A Content-Security-Policy allows scripts only from the site and network requests only to the three diana endpoints. We tested that an inline script and a request to another origin are refused. | manual test against a local server with the production headers |

## Residual risks and limitations

- **The timelock is per call.** It applies to each call above the threshold. A holder of the PQ key can split one large transfer into smaller calls that all pass under it. Only the daily limit counts every call, so an account should set both.
- **A limit slows a thief; it does not stop one.** The daily limit caps what a stolen PQ key can take per 24 hours. It does not apply to ERC-721 or ERC-1155 transfers, and calls to other contracts are allowed unless the allowlist is on.
- **Key in the browser.** The Lifeboat key is encrypted at rest (AES-GCM under a PBKDF2 key) but sits in memory while unlocked. Malware, a malicious extension or someone with the browser profile and passphrase could use it. Losing both the passphrase and the recovery phrase loses the key, unless guardians are set.
- **Frozen-account risk.** Rotating the owner's key in the chain registry without a Lifeboat rotation freezes the account (`KeyChanged`). The funds stay safe but cannot move until a guardian recovery completes. Use `proposeRotation` first.
- **Guardian trust.** Guardians can together move control to a new key. Choose independent parties, and set a delay long enough to notice and cancel.
- **Modules hold funds.** `PQEscrow` and `PQDao` are immutable, with no admin, but an escrow deal or a DAO proposal is only as trustworthy as the parties' PQ keys. They have unit tests and one run each on diana, and have not had a separate audit.
- **Gas.** A PQ-signed action costs about 250,000 to 400,000 gas on diana, and a guardian recovery with two signatures cost about 505,000.
- **Scanner window.** The scanner reads approvals from the last 3 days only, because diana caps log queries at 10,000 blocks. The UI says so.
- **Mocks.** Unit tests use `MockPQC`, which is a mock. Real ML-DSA-87 verification is exercised only by the diana scripts and the app.
- **TLS and hosting.** The key exchange to the app and to diana is hybrid post-quantum, but the certificate signatures are classical (see `docs/cbom/`). Whoever controls the site's hosting or DNS could serve different code, which is why the app recomputes the digest and why the contracts, not the app, enforce the limits.
- **No third-party audit.** QCAI stage 1 scored the contracts 85/100 (risk MEDIUM) with six findings that we assessed as not applicable to the code; each has a test (`docs/AUDIT.md`). Stage 2 has not been run. An AI review and our own assessment are not a formal audit.
