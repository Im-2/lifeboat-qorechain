// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {LifeboatBase} from "./LifeboatBase.t.sol";
import {PQAuth} from "../contracts/PQAuth.sol";
import {PQDao} from "../contracts/modules/PQDao.sol";
import {ILifeboatRegistry} from "../contracts/modules/PQEscrow.sol";

/// Replies to any call with exactly the bytes the test stored: lets a test hand PQAuth a precompile answer
/// that is malformed in one precise way. Test helper only.
contract RawReturner {
    bytes public data;

    function set(bytes calldata d) external {
        data = d;
    }

    fallback(bytes calldata) external returns (bytes memory) {
        return data;
    }
}

/// Evidence for the two QCAI stage 2 findings that are new relative to stage 1 (docs/AUDIT.md).
/// Stage 2 findings 1, 2, 5 and 6 repeat stage 1 findings 1, 2, 5 and 6, covered by LifeboatAuditStage1.t.sol.
/// None of these tests changes a contract.
contract LifeboatAuditStage2Test is LifeboatBase {
    // ---------------------------------------------------------------- stage 2 finding 4 (MEDIUM): PQAuth return-value validation

    function _validKeyStatus() internal view returns (bytes memory) {
        return abi.encode(true, uint8(1), ownerKey, true);
    }

    function _setRaw(bytes memory answer) internal {
        vm.etch(PQC_KEYS, address(new RawReturner()).code);
        RawReturner(PQC_KEYS).set(answer);
    }

    function _expectRejected(bytes memory answer) internal {
        _setRaw(answer);
        vm.expectRevert(PQAuth.KeyStatusUnavailable.selector);
        factory.createAccount(owner, bytes32(uint256(77)));
    }

    function test_stage2finding4_wellFormedAnswerIsAcceptedControl() public {
        _setRaw(_validKeyStatus());
        address a = factory.createAccount(owner, bytes32(uint256(77)));
        assertTrue(factory.isLifeboat(a));
    }

    function test_stage2finding4_everyMalformedKeyStatusAnswerIsRefused() public {
        bytes memory good = _validKeyStatus();
        assertEq(good.length, 2752, "head (4 words) + length word + 2592-byte key");

        // a boolean word that is neither 0 nor 1
        bytes memory b = _copy(good);
        _put(b, 0, 2);
        _expectRejected(b);
        b = _copy(good);
        _put(b, 3, 2);
        _expectRejected(b);
        // an algorithm word wider than uint8
        b = _copy(good);
        _put(b, 1, 256);
        _expectRejected(b);
        // a wrong offset for the dynamic bytes
        b = _copy(good);
        _put(b, 2, 160);
        _expectRejected(b);
        // a length word that does not match the data that follows
        b = _copy(good);
        _put(b, 4, 2593);
        _expectRejected(b);
        // truncated by one byte, and with a trailing byte
        _expectRejected(abi.encodePacked(good, bytes1(0x00)));
        bytes memory cut = new bytes(good.length - 1);
        for (uint256 i = 0; i < cut.length; ++i) cut[i] = good[i];
        _expectRejected(cut);
        // empty and short answers
        _expectRejected("");
        _expectRejected(hex"01");
    }

    function test_stage2finding4_wellFormedButUnacceptableKeysAreRefused() public {
        _setRaw(abi.encode(true, uint8(1), ownerKey, false)); // not proven
        vm.expectRevert(PQAuth.KeyNotProven.selector);
        factory.createAccount(owner, bytes32(uint256(78)));
        _setRaw(abi.encode(true, uint8(2), ownerKey, true)); // wrong algorithm
        vm.expectRevert(PQAuth.WrongKeyAlgorithm.selector);
        factory.createAccount(owner, bytes32(uint256(79)));
        _setRaw(abi.encode(true, uint8(1), new bytes(2591), true)); // wrong key length
        vm.expectRevert(PQAuth.WrongKeyAlgorithm.selector);
        factory.createAccount(owner, bytes32(uint256(80)));
        _setRaw(abi.encode(false, uint8(0), bytes(""), false)); // not registered
        vm.expectRevert(PQAuth.KeyNotRegistered.selector);
        factory.createAccount(owner, bytes32(uint256(81)));
    }

    /// overwrites 32-byte word `i` of `b`
    function _put(bytes memory b, uint256 i, uint256 v) internal pure {
        assembly {
            mstore(add(add(b, 32), mul(i, 32)), v)
        }
    }

    // ---------------------------------------------------------------- stage 2 finding 3 (LOW): PQDao uint32 vote counters

    function testFuzz_stage2finding3_voteCountsNeverExceedTheMemberCount(uint8 n, uint256 seed) public {
        n = uint8(bound(n, 1, 60));
        address[] memory ms = new address[](n);
        for (uint256 i = 0; i < n; ++i) {
            ms[i] = makeAddr(string(abi.encodePacked("member", vm.toString(i))));
            vm.mockCall(address(factory), abi.encodeWithSelector(ILifeboatRegistry.isLifeboat.selector, ms[i]), abi.encode(true));
        }
        PQDao d = new PQDao(ILifeboatRegistry(address(factory)), ms, 1, 1 days);
        vm.prank(ms[0]);
        uint256 id = d.propose(alice, 0, "");
        uint256 cast;
        for (uint256 i = 0; i < n; ++i) {
            bool vote_ = (uint256(keccak256(abi.encode(seed, i))) & 1) == 1;
            vm.prank(ms[i]);
            d.vote(id, vote_);
            ++cast;
            // a second vote by the same member is refused, so no member can add to either counter twice
            vm.prank(ms[i]);
            vm.expectRevert(PQDao.AlreadyVoted.selector);
            d.vote(id, vote_);
        }
        (,,,, uint32 yes, uint32 no,) = d.proposals(id);
        assertEq(uint256(yes) + uint256(no), cast);
        assertLe(uint256(yes) + uint256(no), n, "yes + no can never exceed the number of members");
        // reaching 2^32 would need over four billion distinct Lifeboat-account members, which the constructor's
        // loop (about 25,000 gas each) cannot even deploy within a block; and ++ on a uint32 is checked in 0.8
        assertLt(uint256(n), uint256(type(uint32).max));
    }

    function _copy(bytes memory a) internal pure returns (bytes memory r) {
        r = new bytes(a.length);
        for (uint256 i = 0; i < a.length; ++i) r[i] = a[i];
    }
}
