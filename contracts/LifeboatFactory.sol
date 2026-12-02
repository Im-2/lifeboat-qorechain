// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {LifeboatAccount} from "./LifeboatAccount.sol";
import {PQAuth} from "./PQAuth.sol";

/// @title LifeboatFactory
/// @notice Deterministic (CREATE2) creation of Lifeboat accounts and an owner -> account lookup.
/// @dev Permissionless and immutable. Anyone may create an account for any owner: the
/// account is controlled only by that owner's registered ML-DSA-87 key, so creating it
/// on someone's behalf grants the creator nothing. The account address depends only on
/// the factory, the owner and the salt, so it can be predicted before the key exists.
contract LifeboatFactory {
    /// @notice The `pqcVerify` precompile every account verifies with (0x..0a01).
    address public immutable pqcVerifyPrecompile = PQAuth.PQC_VERIFY;
    /// @notice The `pqcKeyStatus` precompile accounts read owner keys from (0x..0a02).
    address public immutable pqcKeyStatusPrecompile = PQAuth.PQC_KEY_STATUS;

    /// @notice The first account created for each owner.
    mapping(address owner => address account) public accountOf;
    /// @notice Whether an address is a Lifeboat account created by this factory.
    mapping(address account => bool) public isLifeboat;

    /// @notice Emitted when an account is created.
    event AccountCreated(address indexed owner, address indexed account, bytes32 salt, bytes32 keyHash);

    /// @notice Creates a Lifeboat account for `owner` at a deterministic address.
    /// @dev Reverts if `owner` has no registered, proven ML-DSA-87 key, or if the account already exists.
    /// Any QOR sent along is deposited into the new account.
    /// @param owner The QoreChain account (0x form) whose PQ key will control the account.
    /// @param salt Caller-chosen salt; one owner may have several accounts.
    /// @return account The new account's address.
    function createAccount(address owner, bytes32 salt) external payable returns (address account) {
        LifeboatAccount a = new LifeboatAccount{salt: _salt(owner, salt), value: msg.value}(owner);
        account = address(a);
        isLifeboat[account] = true;
        if (accountOf[owner] == address(0)) accountOf[owner] = account;
        emit AccountCreated(owner, account, salt, a.keyHash());
    }

    /// @notice The address `createAccount(owner, salt)` deploys to.
    function predict(address owner, bytes32 salt) external view returns (address) {
        bytes32 h = keccak256(
            abi.encodePacked(
                bytes1(0xff),
                address(this),
                _salt(owner, salt),
                keccak256(abi.encodePacked(type(LifeboatAccount).creationCode, abi.encode(owner)))
            )
        );
        return address(uint160(uint256(h)));
    }

    function _salt(address owner, bytes32 salt) private pure returns (bytes32) {
        return keccak256(abi.encode(owner, salt));
    }
}
