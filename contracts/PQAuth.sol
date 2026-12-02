// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

/// @title PQAuth
/// @notice Fail-closed wrappers around QoreChain's post-quantum precompiles and the
/// EIP-712 digest Lifeboat accounts sign with ML-DSA-87.
/// @dev The precompiles exist only on qorechain-diana and have no EVM code
/// (`extcodesize == 0`), so they are reached with a low-level `staticcall` and the
/// raw return data is validated by hand. Any revert, short or over-long return,
/// non-canonical boolean or malformed ABI layout is treated as "not authorised".
/// ABI verified on chain, see docs/NOTES.md:
///   pqcVerify(bytes pubkey, bytes signature, bytes message) returns (bool)
///   pqcKeyStatus(address) returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)
library PQAuth {
    /// @notice `pqcVerify` precompile (ML-DSA-87 / FIPS 204 signature check).
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    /// @notice `pqcKeyStatus` precompile (the ML-DSA-87 key an account registered on chain).
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;

    /// @notice Algorithm id of ML-DSA-87 (Dilithium-5) in the chain's key registry.
    uint8 internal constant ALG_ML_DSA_87 = 1;
    /// @notice ML-DSA-87 public key length in bytes.
    uint256 internal constant PUBKEY_LENGTH = 2592;
    /// @notice ML-DSA-87 signature length in bytes.
    uint256 internal constant SIGNATURE_LENGTH = 4627;

    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 internal constant CALL_TYPEHASH = keccak256("Call(address target,uint256 value,bytes data)");
    bytes32 internal constant BATCH_TYPEHASH = keccak256(
        "Batch(Call[] calls,uint256 nonce,uint256 deadline,uint256 policyVersion)Call(address target,uint256 value,bytes data)"
    );
    bytes32 internal constant NAME_HASH = keccak256("Lifeboat");
    bytes32 internal constant VERSION_HASH = keccak256("1");

    /// @notice One outgoing call of a Lifeboat action.
    struct Call {
        address target;
        uint256 value;
        bytes data;
    }

    /// @notice The key-status precompile call failed or returned data that is not the documented layout.
    error KeyStatusUnavailable();
    /// @notice The account has no ML-DSA-87 key registered on chain.
    error KeyNotRegistered();
    /// @notice The registered key was never proven by a proof of possession.
    error KeyNotProven();
    /// @notice The registered key is not an ML-DSA-87 key of the expected length.
    error WrongKeyAlgorithm();

    /// @notice Read and validate `account`'s registered ML-DSA-87 public key.
    /// @dev Reverts unless the key is registered, possession-proven, ML-DSA-87 and 2592 bytes.
    function registeredKey(address account) internal view returns (bytes memory pubkey) {
        return registeredKey(PQC_KEY_STATUS, account);
    }

    /// @notice `registeredKey` against an explicit key-status precompile address.
    function registeredKey(address keyStatusPrecompile, address account) internal view returns (bytes memory pubkey) {
        (bool ok, bytes memory ret) =
            keyStatusPrecompile.staticcall(abi.encodeWithSelector(bytes4(keccak256("pqcKeyStatus(address)")), account));
        if (!ok) revert KeyStatusUnavailable();
        bool registered;
        uint8 alg;
        bool proven;
        (registered, alg, pubkey, proven) = _decodeKeyStatus(ret);
        if (!registered || pubkey.length == 0) revert KeyNotRegistered();
        if (!proven) revert KeyNotProven();
        if (alg != ALG_ML_DSA_87 || pubkey.length != PUBKEY_LENGTH) revert WrongKeyAlgorithm();
    }

    /// @notice Strict decoder for `(bool, uint8, bytes, bool)`; reverts with `KeyStatusUnavailable` on any deviation.
    function _decodeKeyStatus(bytes memory ret)
        private
        pure
        returns (bool registered, uint8 alg, bytes memory pubkey, bool proven)
    {
        // head: 4 words, then the bytes length word
        if (ret.length < 160) revert KeyStatusUnavailable();
        uint256 w0;
        uint256 w1;
        uint256 off;
        uint256 w3;
        assembly ("memory-safe") {
            w0 := mload(add(ret, 32))
            w1 := mload(add(ret, 64))
            off := mload(add(ret, 96))
            w3 := mload(add(ret, 128))
        }
        if (w0 > 1 || w3 > 1 || w1 > type(uint8).max || off != 128) revert KeyStatusUnavailable();
        uint256 len;
        assembly ("memory-safe") {
            len := mload(add(ret, 160))
        }
        uint256 padded = (len + 31) & ~uint256(31);
        if (len > ret.length || ret.length != 160 + padded) revert KeyStatusUnavailable();
        pubkey = new bytes(len);
        for (uint256 i = 0; i < len; i += 32) {
            assembly ("memory-safe") {
                mstore(add(add(pubkey, 32), i), mload(add(add(ret, 192), i)))
            }
        }
        // the copy may write past `len` into padding of `pubkey`'s last word only; restore exact length
        assembly ("memory-safe") {
            mstore(pubkey, len)
        }
        registered = w0 == 1;
        // casting to uint8 is safe: w1 <= type(uint8).max was checked above
        // forge-lint: disable-next-line(unsafe-typecast)
        alg = uint8(w1);
        proven = w3 == 1;
    }

    /// @notice True only if `pqcVerify` succeeded and returned exactly one canonical `true` word.
    /// @dev A revert, empty return, wrong length or any value other than 1 is `false` (fail closed).
    function verify(bytes memory pubkey, bytes calldata signature, bytes32 digest) internal view returns (bool) {
        return verify(PQC_VERIFY, pubkey, signature, digest);
    }

    /// @notice `verify` against an explicit verify precompile address.
    function verify(address verifyPrecompile, bytes memory pubkey, bytes calldata signature, bytes32 digest)
        internal
        view
        returns (bool)
    {
        if (signature.length != SIGNATURE_LENGTH) return false;
        (bool ok, bytes memory ret) = verifyPrecompile.staticcall(
            abi.encodeWithSelector(
                bytes4(keccak256("pqcVerify(bytes,bytes,bytes)")), pubkey, signature, abi.encodePacked(digest)
            )
        );
        if (!ok || ret.length != 32) return false;
        return abi.decode(ret, (uint256)) == 1;
    }

    /// @notice EIP-712 domain separator for a Lifeboat contract.
    function domainSeparator(address verifyingContract) internal view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, block.chainid, verifyingContract));
    }

    /// @notice EIP-712 struct hash of one call.
    function hashCall(Call calldata c) internal pure returns (bytes32) {
        return keccak256(abi.encode(CALL_TYPEHASH, c.target, c.value, keccak256(c.data)));
    }

    /// @notice The digest an owner signs with ML-DSA-87 for a batch of calls.
    /// @dev `"\x19\x01" || domainSeparator || keccak256(BATCH_TYPEHASH, keccak256(callHashes), nonce, deadline, policyVersion)`.
    function batchDigest(
        address verifyingContract,
        Call[] calldata calls,
        uint256 nonce,
        uint256 deadline,
        uint256 policyVersion
    ) internal view returns (bytes32) {
        bytes32[] memory hashes = new bytes32[](calls.length);
        for (uint256 i = 0; i < calls.length; ++i) {
            hashes[i] = hashCall(calls[i]);
        }
        return digestFromCallHashes(verifyingContract, hashes, nonce, deadline, policyVersion);
    }

    /// @notice Same as `batchDigest`, from precomputed call struct hashes.
    function digestFromCallHashes(
        address verifyingContract,
        bytes32[] memory hashes,
        uint256 nonce,
        uint256 deadline,
        uint256 policyVersion
    ) internal view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(BATCH_TYPEHASH, keccak256(abi.encodePacked(hashes)), nonce, deadline, policyVersion)
        );
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(verifyingContract), structHash));
    }
}
