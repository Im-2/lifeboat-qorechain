// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {MockPQC} from "./mocks/MockPQC.sol";
import {MockERC20} from "./mocks/MockTokens.sol";
import {PQAuth} from "../contracts/PQAuth.sol";
import {LifeboatAccount} from "../contracts/LifeboatAccount.sol";
import {LifeboatFactory} from "../contracts/LifeboatFactory.sol";

/// Shared setup. Unit tests run against MockPQC (a MOCK, see test/mocks/MockPQC.sol);
/// the real precompiles are exercised only by the diana integration scripts.
abstract contract LifeboatBase is Test {
    address constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address constant PQC_KEYS = 0x0000000000000000000000000000000000000a02;

    MockPQC verifier;
    MockPQC registry;
    LifeboatFactory factory;
    LifeboatAccount account;
    MockERC20 fusd;

    address owner = makeAddr("owner");
    address relayer = makeAddr("relayer");
    address payable alice = payable(makeAddr("alice"));
    bytes ownerKey;
    bytes otherKey;

    function setUp() public virtual {
        MockPQC impl = new MockPQC();
        vm.etch(PQC_VERIFY, address(impl).code);
        vm.etch(PQC_KEYS, address(impl).code);
        verifier = MockPQC(PQC_VERIFY);
        registry = MockPQC(PQC_KEYS);

        ownerKey = fakeKey("owner");
        otherKey = fakeKey("other");
        registry.setKey(owner, ownerKey, true, true, 1);

        factory = new LifeboatFactory();
        account = LifeboatAccount(payable(factory.createAccount{value: 10 ether}(owner, bytes32(0))));
        fusd = new MockERC20("Faucet USD", "fUSD");
        fusd.mint(address(account), 1_000e18);
        vm.deal(relayer, 1 ether);
    }

    /// A deterministic 2592-byte stand-in public key.
    function fakeKey(string memory seed) internal pure returns (bytes memory k) {
        k = new bytes(2592);
        bytes32 h = keccak256(bytes(seed));
        for (uint256 i = 0; i < 2592; i += 32) {
            h = keccak256(abi.encode(h));
            assembly {
                mstore(add(add(k, 32), i), h)
            }
        }
    }

    function one(address target, uint256 value, bytes memory data) internal pure returns (PQAuth.Call[] memory c) {
        c = new PQAuth.Call[](1);
        c[0] = PQAuth.Call(target, value, data);
    }

    function signWith(bytes memory key, LifeboatAccount acct, PQAuth.Call[] memory calls, uint256 n, uint256 deadline)
        internal
        view
        returns (bytes memory)
    {
        bytes32 d = acct.digest(calls, n, deadline);
        return verifier.mockSign(key, abi.encodePacked(d));
    }

    function sign(PQAuth.Call[] memory calls, uint256 n, uint256 deadline) internal view returns (bytes memory) {
        return signWith(ownerKey, account, calls, n, deadline);
    }

    /// Signs and executes a batch from `relayer`.
    function run(PQAuth.Call[] memory calls) internal returns (bytes[] memory) {
        uint256 n = account.nonce();
        uint256 dl = block.timestamp + 1 hours;
        bytes memory sig = sign(calls, n, dl);
        vm.prank(relayer);
        return account.executeBatch(calls, n, dl, sig);
    }

    function selfCall(bytes memory data) internal view returns (PQAuth.Call[] memory) {
        return one(address(account), 0, data);
    }
}
