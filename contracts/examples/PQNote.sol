// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {PQAuth} from "../PQAuth.sol";

/// @title PQNote (example)
/// @notice The smallest useful PQAuth consumer: a public note that only `author`'s registered
/// ML-DSA-87 key can change. Pins the key hash, binds chain, contract and nonce into the
/// signed digest, and fails closed. Not deployed by Lifeboat; compiled and tested in test/PQNote.t.sol.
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

    /// @notice The 32-byte digest `author` signs to set `text` at the current nonce.
    function digestFor(string calldata text) public view returns (bytes32) {
        bytes32 structHash = keccak256(abi.encode(keccak256("SetNote(string text,uint256 nonce)"), keccak256(bytes(text)), nonce));
        return keccak256(abi.encodePacked("\x19\x01", PQAuth.domainSeparator(address(this)), structHash));
    }

    /// @notice Sets the note. Anyone may submit; only the author's ML-DSA-87 signature authorises it.
    function setNote(string calldata text, bytes calldata sig) external {
        bytes memory pubkey = PQAuth.registeredKey(author);
        if (keccak256(pubkey) != keyHash) revert KeyChanged();
        if (!PQAuth.verify(pubkey, sig, digestFor(text))) revert BadSignature();
        ++nonce;
        note = text;
    }
}
