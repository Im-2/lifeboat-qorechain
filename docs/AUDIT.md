# Audit

## Status

| Stage | Status |
| --- | --- |
| QCAI stage 1 | **Run on 2 December 2026.** Score 85/100, risk MEDIUM, 6 findings. All six were assessed against the code (below). |
| QCAI stage 2 | **Run on 2 December 2026** on the same frozen source. Score 85/100, risk MEDIUM, 6 findings. Four repeat stage 1; two are new in wording or target and were assessed and tested. |
| Third-party audit | None. |

The QCAI auditor is an AI-assisted review. It is not a formal certification, and neither are our assessments of its findings: they are our own reading of the code, backed by the tests listed below. Anyone can re-run those tests with `forge test`.

## Stage 1

- **Run:** 2 December 2026, about 09:41 UTC, on dashboard.qorechain.io (AI Audit, "Ethereum (EVM/Solidity)", network switch on Testnet). Cost 150 QOR.
- **Input:** [`stage1-input-Lifeboat_flat.sol`](audit/stage1-input-Lifeboat_flat.sol), 45,732 characters: `PQAuth`, `LifeboatAccount` (v2 with rotation, guardians and timelock), `LifeboatFactory`, `PQEscrow` and `PQDao`. SHA-256 `ec74c040…defafc`. It is the source at commit `3d13a3e`, which is what is deployed on diana.
- **Result:** security score **85**, risk level **MEDIUM**, quantum readiness **Not scored**. The dashboard shows "Not scored" for Solidity because the ML-DSA-87 check is done by the chain through the `pqcVerify` precompile, not by Solidity code. The post-quantum design is described in `docs/THREAT_MODEL.md`.
- **Raw evidence:** [`audit/stage1-report-2026-12-02.txt`](audit/stage1-report-2026-12-02.txt) (the report text as shown) and three screenshots: [score and summary](audit/stage1-01-score-and-summary.jpg), [summary and first findings](audit/stage1-02-summary-and-first-findings.jpg), [all six findings](audit/stage1-03-all-findings.jpg).

## Findings and how each was handled

All evidence tests are in [`test/LifeboatAuditStage1.t.sol`](../test/LifeboatAuditStage1.t.sol), added in commit `a655204`. **No contract was changed**, because on reading the code none of the six findings describes behaviour that the code has. A change that "fixes" a non-issue would only make the deployed bytecode differ from the audited source.

| # | Severity (QCAI) | Finding | Our assessment | Evidence | Commit |
| --- | --- | --- | --- | --- | --- |
| 1 | HIGH | `PQEscrow.release()` and `refund()` reentrancy: the `nonReentrant` modifier "does not prevent reentrancy" | **Not an issue.** The lock is set to 2 before the function body runs and reset after. `status` is set before the payment (checks-effects-interactions), so a re-entry also finds the deal already settled. | `test_finding1_beneficiaryCannotReenterEscrowOnRelease` and `test_finding1_depositorCannotReenterEscrowOnRefund`: a contract that calls `release` and `refund` from its `receive` hook gets `Reentrancy` for both, is paid exactly once, and the escrow ends at zero | `a655204` |
| 2 | MEDIUM | `LifeboatAccount.setGuardians()` is "marked onlySelf" but has no explicit access control | **Not an issue.** `onlySelf` is the access control: it reverts with `OnlySelf` unless `msg.sender == address(this)`, so the function can run only inside a call the account makes to itself after a valid ML-DSA-87 signature. | `test_finding2_everySelfOnlyFunctionRejectsEveryoneElse`: the owner address, the relayer and a stranger are all refused on every self-only function (`setGuardians`, `setSecurityDelay`, `setLargeThreshold`, `setLimit`, `setAllowlistEnabled`, `setAllowed`, `queue`, `cancelQueued`, `proposeRotation`, `cancelKeyChange`) | `a655204` |
| 3 | LOW | Potential overflow in `_spend()` | **Not an issue.** The code is Solidity 0.8, whose arithmetic is checked. `cap - spent` cannot underflow because `spent <= cap` always holds (`setLimit` clamps `spent`, and `_spend` only adds an amount that is at most `cap - spent`). The `uint128` cast is annotated for the same reason. | `testFuzz_finding3_spendNeverPanicsAndNeverExceedsCap`: 512 runs with amounts up to 2^256-1; an oversized amount is refused with `LimitExceeded`, never an arithmetic panic, and `spent` never exceeds `cap`. The existing invariant `invariant_windowSpendWithinLimit` also holds. | `a655204` |
| 4 | MEDIUM | `execute()` and `executeBatch()` make external calls "without checking the return value" | **Not an issue.** `_call` does `(bool ok, bytes memory ret) = target.call{...}(data); if (!ok) revert CallFailed(index, ret);`. A failing call reverts the whole batch with the callee's reason, and the nonce is not consumed. One standard EVM behaviour remains by design: a call to an address with no code succeeds. The signer chooses every target and sees it in the decoded action before signing. | `test_finding4_failedCallsRevertWithTheirReasonAndKeepTheNonce`, plus the existing `test_failedCallRevertsBatchAndKeepsNonce` | `a655204` |
| 5 | LOW | Potential front-running in `PQDao.execute()` | **Not applicable.** Voting closes at the same timestamp execution opens (`vote` reverts `Closed` from `end` on, `execute` reverts `StillOpen` before it), so the tally is final before anyone can execute. The proposal's target, value and data are fixed at proposal time, and anyone executing runs the same call once. | `test_finding5_outcomeIsFixedWhenVotingEndsSoNothingCanBeFrontRun` | `a655204` |
| 6 | INFO | "`PQDao.vote()` iterates through all members" | **Incorrect.** `vote` reads two mapping slots (`isMember`, `voted`) and does no loop. The member list is walked only once, in the constructor. | `test_finding6_voteGasDoesNotGrowWithTheNumberOfMembers`: vote gas with 3 members and with 120 members differs by less than 2,500 gas | `a655204` |

A limit that remains worth stating: `PQDao`'s constructor loops over the member list once, so a very large member list could make deployment expensive. It cannot affect voting or execution, and membership is fixed at deployment.

## Other checks (ours, not QCAI)

| Check | Result |
| --- | --- |
| Foundry tests | 98 pass: unit, fuzz and three invariants. They use `MockPQC`, a mock of the precompiles. |
| Real-chain runs | Every contract feature, including rotation, guardian recovery, the timelock, the escrow and the DAO, has been run on qorechain-diana. The transactions are in `deployments/diana.json`. |
| Adversarial review | The timelock applies per call, so a holder of the PQ key could split a transfer to avoid it. Only the daily limit counts every call. The documentation and threat model say so; the deployed contract is unchanged. |
| Cryptography inventory | `docs/cbom/` holds a QoreScan CBOM. QoreScan is an inventory aid, not an audit. |

## Stage 2

- **Run:** 2 December 2026, a little after 10:00 UTC (approximate; the dashboard shows no timestamp). Same settings as stage 1: "Ethereum (EVM/Solidity)", network switch on Testnet, 150 QOR.
- **Input:** the same frozen source as stage 1, byte for byte ([`stage1-input-Lifeboat_flat.sol`](audit/stage1-input-Lifeboat_flat.sol), SHA-256 `ec74c040…defafc`). No contract changed between the two runs.
- **Result:** security score **85**, risk level **MEDIUM**, quantum readiness **Not scored**, **6 findings**.
- **Raw evidence:** [`audit/stage2-report-2026-12-02.txt`](audit/stage2-report-2026-12-02.txt) and one screenshot, [`stage2-01-summary-and-first-findings.jpg`](audit/stage2-01-summary-and-first-findings.jpg) (summary and the first three findings). A second screenshot could not be taken because the browser connection dropped; the full text was read from the page before that.
- **Payment note:** two earlier attempts failed at the dashboard's payment step ("No wallet found", then "Send failed") before the wallet connection was fixed; no report was produced and nothing was charged for them. The run above is the one that completed.

### Comparison with stage 1

| | Stage 1 | Stage 2 |
| --- | --- | --- |
| Score | 85 | 85 |
| Risk level | MEDIUM | MEDIUM |
| Quantum readiness | Not scored | Not scored |
| Findings | 6 (1 HIGH, 2 MEDIUM, 2 LOW, 1 INFO) | 6 (1 HIGH, 2 MEDIUM, 2 LOW, 1 INFO) |

| Stage 2 finding | Severity | Relation to stage 1 | Assessment |
| --- | --- | --- | --- |
| 1. Potential reentrancy in `PQEscrow` ("`_pay` makes external calls without proper reentrancy protection") | HIGH | **Repeats stage 1 #1** | Not an issue. `_pay` is `private` and is reached only from `release` and `refund`, which are `nonReentrant`, and the deal status is set before the payment. Covered by the stage 1 tests `test_finding1_*`. |
| 2. Missing access control in `LifeboatAccount` ("`setLimit`, `setAllowlistEnabled` etc. without proper access control") | MEDIUM | **Repeats stage 1 #2** | Not an issue. Those functions have the `onlySelf` modifier. Covered by `test_finding2_everySelfOnlyFunctionRejectsEveryoneElse`, which includes both named functions. |
| 3. Potential overflow in `PQDao` (`uint32` yes/no counters) | LOW | **New** (a different contract from stage 1 #3) | Not an issue. Each member can vote once per proposal (`voted` mapping), so `yes + no` can never exceed the number of members, and `++` on a `uint32` is checked in Solidity 0.8. Reaching 2^32 would need over four billion distinct Lifeboat-account members, which the constructor's loop could not deploy within a block. Test: `testFuzz_stage2finding3_voteCountsNeverExceedTheMemberCount` (512 runs, with double votes refused). |
| 4. Unchecked return values in `PQAuth` ("doesn't fully validate return values beyond basic length checks") | MEDIUM | **New** (stage 1 #4 was about account calls, not the precompile answers) | Not an issue as stated: the validation is strict. `verify` requires a successful call, a 32-byte answer and the value exactly 1. `registeredKey` decodes the answer by hand and refuses wrong boolean words, an algorithm word wider than `uint8`, a wrong offset, a length word that does not match the data, any truncation or trailing byte, plus an unregistered, unproven, wrong-algorithm or wrong-length key. Tests: `test_stage2finding4_everyMalformedKeyStatusAnswerIsRefused` (nine malformed variants), `..._wellFormedButUnacceptableKeysAreRefused`, and a control case showing a well-formed answer is accepted. The stage 1-era tests `test_verify*FailsClosed` and `test_keyStatus*FailsClosed` cover the same for `pqcVerify`. |
| 5. Potential front-running in `PQDao` (execution) | LOW | **Repeats stage 1 #5** | Not applicable: voting closes the instant execution opens, and the call is fixed at proposal time. Covered by `test_finding5_*`. |
| 6. Unbounded loop in `PQDao` ("`vote` iterates through all members") | INFO | **Repeats stage 1 #6** | Incorrect: `vote` has no loop. Covered by `test_finding6_*` (gas with 3 and with 120 members differs by less than 2,500). |

Tests for stage 2 are in [`test/LifeboatAuditStage2.t.sol`](../test/LifeboatAuditStage2.t.sol). **No contract was changed, and none of the findings is a real bug.**

### What the two runs tell us, and what they do not

- The two runs agree on the headline (85, MEDIUM, six findings) and on four of the six findings. The two that differ are new wording or a neighbouring target of the same kind of claim, not new classes of problem. The auditor's wording of the "repeated" findings also changed between runs (for example, stage 1 blamed the `nonReentrant` modifier and stage 2 blames `_pay`), which is typical of AI-generated reports.
- Each finding was checked against the code, and each check is backed by a test. That is our own assessment, not an independent one. An AI review that repeatedly reports behaviour the code does not have is not evidence of a vulnerability, and also not proof of safety.
- Neither run is a formal audit, and Lifeboat has not had a third-party audit.
