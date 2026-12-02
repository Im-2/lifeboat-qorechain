// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {LifeboatBase} from "./LifeboatBase.t.sol";
import {PQAuth} from "../contracts/PQAuth.sol";
import {LifeboatFactory} from "../contracts/LifeboatFactory.sol";
import {LifeboatAccount} from "../contracts/LifeboatAccount.sol";

contract LifeboatFactoryTest is LifeboatBase {
    function test_predictMatchesAndLookup() public {
        address bob = makeAddr("bob");
        registry.setKey(bob, otherKey, true, true, 1);
        bytes32 salt = keccak256("s");
        address predicted = factory.predict(bob, salt);
        vm.expectEmit(true, true, false, true, address(factory));
        emit LifeboatFactory.AccountCreated(bob, predicted, salt, keccak256(otherKey));
        address a = factory.createAccount(bob, salt);
        assertEq(a, predicted);
        assertEq(factory.accountOf(bob), a);
        assertEq(LifeboatAccount(payable(a)).factory(), address(factory));
        assertTrue(factory.isLifeboat(a));
        assertFalse(factory.isLifeboat(bob));
    }

    function test_firstAccountStaysInLookup() public {
        address first = factory.accountOf(owner);
        factory.createAccount(owner, bytes32(uint256(9)));
        assertEq(factory.accountOf(owner), first);
    }

    function test_duplicateReverts() public {
        vm.expectRevert();
        factory.createAccount(owner, bytes32(0));
    }

    function test_createRequiresRegisteredKey() public {
        vm.expectRevert(PQAuth.KeyNotRegistered.selector);
        factory.createAccount(makeAddr("nokey"), bytes32(0));
    }

    function test_createRequiresProvenKey() public {
        address carol = makeAddr("carol");
        registry.setKey(carol, otherKey, true, false, 1);
        vm.expectRevert(PQAuth.KeyNotProven.selector);
        factory.createAccount(carol, bytes32(0));
    }

    function test_createdForSomeoneElseIsStillTheirs() public {
        address bob = makeAddr("bob");
        registry.setKey(bob, otherKey, true, true, 1);
        vm.prank(relayer);
        LifeboatAccount a = LifeboatAccount(payable(factory.createAccount{value: 1 ether}(bob, bytes32(0))));
        // the creator's key (or owner's) cannot spend it, only bob's
        PQAuth.Call[] memory c = one(relayer, 1 ether, "");
        bytes memory sig = signWith(ownerKey, a, c, 0, block.timestamp);
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        a.executeBatch(c, 0, block.timestamp, sig);
        sig = signWith(otherKey, a, c, 0, block.timestamp);
        a.executeBatch(c, 0, block.timestamp, sig);
    }
}
