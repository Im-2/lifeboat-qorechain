# Cryptography inventory (CBOM)

`cbom.json` is a CycloneDX 1.6 cryptography bill of materials for Lifeboat on `qorechain-diana`, generated on 2 December 2026 with the QoreChain kit `@qorechain/qorescan` 0.1.0.

```bash
npx @qorechain/qorescan scan --network testnet --name "Lifeboat (qorechain-diana)" \
  --solidity contracts \
  --address qor1e6elvy07undn9wjshznsp9u3c77ks9sa0zleas \
  --address qor1d06nk37pepd4fxmhmcnkw4k0zd8rd2fg085qpe \
  --address qor1ggdxgq96rp2lzta50frpskjm2y270gukle3srv \
  --address qor1p59py8tl6eqqyzjwxktdxaeqkkynf68de2r5cz \
  --tls lifeboat-qorechain.vercel.app:443 --tls evm-testnet.qore.host:443 \
  --tls api-testnet.qore.host:443 --tls rpc-testnet.qore.host:443 \
  --out docs/cbom/cbom.json
```

On first use the launcher downloads the `qorescan` release binary from GitHub and checks its SHA-256 against digests shipped in the npm package before running it.

**QoreScan is an inventory aid, not a certification or a legal opinion.** It lists the cryptography it can see; it does not prove the code uses it correctly.

## What the scan found

It recorded 40 cryptographic assets: 15 algorithms, 15 pieces of key material, 6 certificates and 4 TLS protocols.

| Area | Finding |
| --- | --- |
| Contracts (`contracts/`) | **ML-DSA-87** (NIST level 5) through the `pqcVerify` (`0x…0a01`) and `pqcKeyStatus` (`0x…0a02`) precompiles, located in `PQAuth.sol`, plus **Keccak-256** for digests and key hashes. The contracts implement no cryptography themselves. |
| Our four accounts | Each shows a classical secp256k1 public key and a registered ML-DSA-87 public key, read live from the chain. |
| Chain | Validator consensus keys are **Ed25519**, which is classical. |
| TLS to the app and to diana's RPC, REST and Comet endpoints | All four negotiate **TLS 1.3 with `X25519MLKEM768`** (a hybrid post-quantum key exchange), `TLS_AES_128_GCM_SHA256` and HKDF-SHA256. |
| TLS certificates | The certificate chains use classical **RSA-2048, RSA-4096, ECDSA P-256 and P-384** signatures. |

## What this means for Lifeboat

- The asset-control path is post-quantum: funds move only with ML-DSA-87.
- The connection path is partly post-quantum: the key exchange is hybrid, so recorded traffic is protected against a future quantum attacker. The certificate signatures are classical, so a quantum attacker could impersonate a server at the time of the attack. That is a property of the web's certificate infrastructure, not something Lifeboat controls.
- The chain's consensus keys are classical (Ed25519). Lifeboat relies on the chain's own hybrid transaction signing and on the precompiles; it does not change either.
- The frontend can be altered by whoever controls its hosting or DNS. That is why the app recomputes the EIP-712 digest itself and shows it before signing, and why the contracts, not the app, enforce the limits.
