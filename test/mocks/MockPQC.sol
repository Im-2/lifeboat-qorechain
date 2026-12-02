// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

/// @title MockPQC  (TEST MOCK, never deployed)
/// @notice Stand-in for QoreChain's `pqcVerify` (0x..0a01) and `pqcKeyStatus` (0x..0a02)
/// precompiles on Foundry's local EVM, which has neither. Tests `vm.etch` this code at both
/// addresses; each address keeps its own storage, so the verify behaviour is configured on
/// 0x..0a01 and the key registry on 0x..0a02.
/// @dev A MOCK signature is 4627 bytes whose first word is
/// `keccak256("MOCK-ML-DSA-87", keccak256(pubkey), message)`. It proves nothing about ML-DSA;
/// the real verification is exercised only on qorechain-diana.
contract MockPQC {
    enum Mode {
        Normal,
        AlwaysTrue,
        AlwaysFalse,
        Revert,
        Empty,
        ShortReturn,
        NonCanonical,
        LongReturn
    }

    struct Key {
        bool registered;
        uint8 alg;
        bool proven;
        bytes pubkey;
    }

    Mode public mode;
    mapping(address => Key) internal keys;
    uint256 public verifyCalls;

    function setMode(Mode m) external {
        mode = m;
    }

    function setKey(address account, bytes calldata pubkey, bool registered, bool proven, uint8 alg) external {
        keys[account] = Key(registered, alg, proven, pubkey);
    }

    function mockSign(bytes memory pubkey, bytes memory message) public pure returns (bytes memory sig) {
        sig = new bytes(4627);
        bytes32 h = keccak256(abi.encodePacked("MOCK-ML-DSA-87", keccak256(pubkey), message));
        assembly {
            mstore(add(sig, 32), h)
        }
    }

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool)
    {
        _special();
        if (mode == Mode.AlwaysTrue) return true;
        if (mode == Mode.AlwaysFalse) return false;
        if (signature.length != 4627) return false;
        return keccak256(signature) == keccak256(mockSign(pubkey, message));
    }

    function pqcKeyStatus(address account) external view returns (bool, uint8, bytes memory, bool) {
        _special();
        Key storage k = keys[account];
        return (k.registered, k.alg, k.pubkey, k.proven);
    }

    /// Raw-return failure modes shared by both functions.
    function _special() private view {
        Mode m = mode;
        if (m == Mode.Revert) revert("MockPQC: revert");
        if (m == Mode.Empty) {
            assembly {
                return(0, 0)
            }
        }
        if (m == Mode.ShortReturn) {
            assembly {
                mstore(0, 1)
                return(0, 31)
            }
        }
        if (m == Mode.NonCanonical) {
            assembly {
                mstore(0, 2)
                return(0, 32)
            }
        }
        if (m == Mode.LongReturn) {
            assembly {
                mstore(0, 1)
                mstore(32, 0)
                return(0, 64)
            }
        }
    }
}
