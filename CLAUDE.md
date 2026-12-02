# Lifeboat (QoreChain Build Before Q-Day, Post-Quantum dApp track)

The full build spec is in `LIFEBOAT_SPEC.md`. Read it completely before doing anything, and follow it.

## Always
- Testnet only (`qorechain-diana`, EVM chain ID 9800). No backend, no hosted service, no secrets in the repo.
- Never guess the `pqcVerify` / `pqcKeyStatus` ABI, the EVM window steps or the QCAI audit commands. Read them from `qorechain/build-before-qday` and record verified facts in `docs/NOTES.md`.
- Do not implement post-quantum crypto yourself. Use the precompiles and the `@qorechain/*` kits.
- Label mocks as mocks. Never claim something works on diana until you have run it there.
- Never commit keys, seed phrases or `.env` files. Ask me before anything that spends value, registers an account or needs a login.
- Commit often with substantive messages. Keep `main` working. Core first, stretch last.
- Contracts: Solidity, Foundry, immutable, fail closed, custom errors, natspec on external functions.
