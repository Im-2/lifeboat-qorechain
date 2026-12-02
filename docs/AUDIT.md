# Audit

## Status

**The two-stage QCAI audit has not been run yet.** No QCAI score or finding is claimed anywhere in this repository. When both stages are done, this file will list each finding with its severity, the commit that fixed it or the reason it was accepted, and the raw reports will be saved in `docs/audit/`.

The QCAI auditor (dashboard.qorechain.io, AI Audit, "Ethereum (EVM/Solidity)") charges 150 QOR per run, so the two stages are waiting on funding.

## What has been done instead

These are our own checks. They are not a substitute for the QCAI runs or for a third-party audit.

| Check | Result |
| --- | --- |
| Foundry tests | 87 tests pass: unit, fuzz and three invariants. They use `MockPQC`, a mock of the precompiles. |
| Real-chain runs | Every contract feature, including rotation, guardian recovery, the timelock, the escrow and the DAO, has been run on qorechain-diana. The transactions are in `deployments/diana.json`. |
| Adversarial review | A read-through of the contracts found that the timelock applies per call, so a holder of the PQ key could split a transfer to avoid it. Only the daily limit counts every call. The documentation and threat model now say so. The deployed contract is unchanged. |
| Cryptography inventory | `docs/cbom/` holds a QoreScan CBOM. QoreScan is an inventory aid, not an audit. |

## Post-quantum design note

On the EVM, the ML-DSA-87 check is done by the chain through the `pqcVerify` precompile, not by Solidity code, so the QCAI "quantum readiness" rating for Solidity may show "Not scored". The design is described in `docs/THREAT_MODEL.md` and `docs/DOCUMENTATION.md`.
