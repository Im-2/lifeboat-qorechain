// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {LifeboatBase} from "./LifeboatBase.t.sol";
import {PQAuth} from "../contracts/PQAuth.sol";
import {LifeboatAccount} from "../contracts/LifeboatAccount.sol";
import {PQEscrow, ILifeboatRegistry} from "../contracts/modules/PQEscrow.sol";
import {PQDao} from "../contracts/modules/PQDao.sol";

/// Evidence for the QCAI stage 1 findings (docs/AUDIT.md). Each test targets one finding and shows
/// the claimed behaviour does not occur. None of them changes a contract.

/// Tries to re-enter the escrow from its receive hook and records what happened.
contract ReenteringParty {
    PQEscrow public escrow;
    uint256 public id;
    bytes public releaseError;
    bytes public refundError;
    uint256 public hooks;

    function arm(PQEscrow e, uint256 id_) external {
        escrow = e;
        id = id_;
    }

    function create(address beneficiary, uint64 deadline) external payable returns (uint256) {
        return escrow.create{value: msg.value}(beneficiary, address(0), deadline);
    }

    function call(bytes calldata data) external {
        (bool ok, bytes memory r) = address(escrow).call(data);
        if (!ok) assembly { revert(add(r, 32), mload(r)) }
    }

    receive() external payable {
        ++hooks;
        try escrow.release(id) {} catch (bytes memory e) { releaseError = e; }
        try escrow.refund(id) {} catch (bytes memory e) { refundError = e; }
    }
}

contract Reverter {
    error Nope(uint256 code);

    function boom() external pure {
        revert Nope(42);
    }
}

contract LifeboatAuditStage1Test is LifeboatBase {
    // ---------------------------------------------------------------- finding 1 (HIGH): PQEscrow reentrancy

    function _mockLifeboat(address who) internal {
        vm.mockCall(address(factory), abi.encodeWithSelector(ILifeboatRegistry.isLifeboat.selector, who), abi.encode(true));
    }

    function test_finding1_beneficiaryCannotReenterEscrowOnRelease() public {
        PQEscrow esc = new PQEscrow(ILifeboatRegistry(address(factory)));
        ReenteringParty evil = new ReenteringParty();
        _mockLifeboat(address(evil));
        _mockLifeboat(address(this));
        evil.arm(esc, 0);
        // this contract is the depositor; the re-entering contract is the beneficiary
        uint256 id = esc.create{value: 3 ether}(address(evil), address(0), uint64(block.timestamp + 1 days));
        esc.release(id);
        assertEq(evil.hooks(), 1, "the beneficiary's hook ran once");
        assertEq(bytes4(evil.releaseError()), PQEscrow.Reentrancy.selector, "re-entering release is refused by the lock");
        assertEq(bytes4(evil.refundError()), PQEscrow.Reentrancy.selector, "re-entering refund is refused by the lock");
        assertEq(address(evil).balance, 3 ether, "paid exactly once");
        assertEq(address(esc).balance, 0);
        (,,,,, PQEscrow.Status s) = esc.deals(id);
        assertEq(uint8(s), uint8(PQEscrow.Status.Released));
    }

    function test_finding1_depositorCannotReenterEscrowOnRefund() public {
        PQEscrow esc = new PQEscrow(ILifeboatRegistry(address(factory)));
        ReenteringParty evil = new ReenteringParty();
        _mockLifeboat(address(evil));
        _mockLifeboat(address(this));
        evil.arm(esc, 0);
        uint256 id = evil.create{value: 2 ether}(address(this), uint64(block.timestamp + 1 days));
        esc.refund(id); // this contract is the beneficiary; the refund pays the re-entering depositor
        assertEq(evil.hooks(), 1);
        assertEq(bytes4(evil.releaseError()), PQEscrow.Reentrancy.selector);
        assertEq(bytes4(evil.refundError()), PQEscrow.Reentrancy.selector);
        assertEq(address(evil).balance, 2 ether);
        assertEq(address(esc).balance, 0);
    }

    // ---------------------------------------------------------------- finding 2 (MEDIUM): setGuardians access control

    function test_finding2_everySelfOnlyFunctionRejectsEveryoneElse() public {
        address[] memory none = new address[](0);
        PQAuth.Call[] memory noCalls = new PQAuth.Call[](0);
        address[3] memory callers = [owner, relayer, makeAddr("stranger")];
        for (uint256 i = 0; i < callers.length; ++i) {
            vm.startPrank(callers[i]);
            vm.expectRevert(LifeboatAccount.OnlySelf.selector);
            account.setGuardians(none, 0);
            vm.expectRevert(LifeboatAccount.OnlySelf.selector);
            account.setSecurityDelay(1 hours);
            vm.expectRevert(LifeboatAccount.OnlySelf.selector);
            account.setLargeThreshold(address(0), 1 ether);
            vm.expectRevert(LifeboatAccount.OnlySelf.selector);
            account.setLimit(address(0), 1);
            vm.expectRevert(LifeboatAccount.OnlySelf.selector);
            account.setAllowlistEnabled(true);
            vm.expectRevert(LifeboatAccount.OnlySelf.selector);
            account.setAllowed(callers[i], true);
            vm.expectRevert(LifeboatAccount.OnlySelf.selector);
            account.queue(noCalls);
            vm.expectRevert(LifeboatAccount.OnlySelf.selector);
            account.cancelQueued(bytes32(0));
            vm.expectRevert(LifeboatAccount.OnlySelf.selector);
            account.proposeRotation(callers[i], keccak256("k"));
            vm.expectRevert(LifeboatAccount.OnlySelf.selector);
            account.cancelKeyChange(true);
            vm.stopPrank();
        }
        assertEq(account.guardianThreshold(), 0);
    }

    // ---------------------------------------------------------------- finding 3 (LOW): _spend overflow

    function testFuzz_finding3_spendNeverPanicsAndNeverExceedsCap(uint128 cap, uint256 amount, uint256 second) public {
        cap = uint128(bound(cap, 1, 1_000 ether));
        vm.deal(address(account), 2_000 ether);
        run(selfCall(abi.encodeCall(LifeboatAccount.setLimit, (address(0), cap))));
        uint256 spentBefore;
        for (uint256 i = 0; i < 2; ++i) {
            uint256 a = i == 0 ? amount : second;
            PQAuth.Call[] memory c = one(alice, a, "");
            uint256 n = account.nonce();
            bytes memory sig = sign(c, n, block.timestamp);
            (, uint128 spent,) = account.limits(address(0));
            uint256 avail = uint256(cap) - spent;
            if (a > avail) {
                // an amount of any size, up to 2^256-1, is refused with the custom error, never an arithmetic panic
                vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.LimitExceeded.selector, address(0), a, avail));
                account.executeBatch(c, n, block.timestamp, sig);
            } else {
                account.executeBatch(c, n, block.timestamp, sig);
                spentBefore += a;
            }
        }
        (, uint128 spentAfter,) = account.limits(address(0));
        assertLe(spentAfter, cap);
        assertEq(spentAfter, spentBefore);
    }

    // ---------------------------------------------------------------- finding 4 (MEDIUM): unchecked return values

    function test_finding4_failedCallsRevertWithTheirReasonAndKeepTheNonce() public {
        Reverter r = new Reverter();
        PQAuth.Call[] memory c = one(address(r), 0, abi.encodeCall(Reverter.boom, ()));
        uint256 dl = block.timestamp + 60;
        bytes memory sig = sign(c, 0, dl);
        vm.expectRevert(
            abi.encodeWithSelector(
                LifeboatAccount.CallFailed.selector, 0, abi.encodeWithSelector(Reverter.Nope.selector, 42)
            )
        );
        account.executeBatch(c, 0, dl, sig);
        assertEq(account.nonce(), 0, "a failed call consumes nothing");

        // the same through execute(), and a payment that cannot be made
        bytes memory sig2 = sign(one(alice, 100_000 ether, ""), 0, dl);
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.CallFailed.selector, 0, bytes("")));
        account.execute(PQAuth.Call(alice, 100_000 ether, ""), 0, dl, sig2);
        assertEq(account.nonce(), 0);
        assertEq(alice.balance, 0);
    }

    // ---------------------------------------------------------------- finding 5 (LOW): PQDao.execute front-running

    function _daoWithThreeMembers() internal returns (PQDao d, address[3] memory m) {
        m = [makeAddr("m0"), makeAddr("m1"), makeAddr("m2")];
        address[] memory ms = new address[](3);
        for (uint256 i = 0; i < 3; ++i) {
            _mockLifeboat(m[i]);
            ms[i] = m[i];
        }
        d = new PQDao(ILifeboatRegistry(address(factory)), ms, 2, 1 days);
        vm.deal(address(d), 10 ether);
    }

    function test_finding5_outcomeIsFixedWhenVotingEndsSoNothingCanBeFrontRun() public {
        (PQDao d, address[3] memory m) = _daoWithThreeMembers();
        vm.prank(m[0]);
        uint256 id = d.propose(alice, 1 ether, "");
        vm.prank(m[0]);
        d.vote(id, true);
        vm.prank(m[1]);
        d.vote(id, true);
        // no one can execute early (including by racing the last vote)
        vm.expectRevert(PQDao.StillOpen.selector);
        d.execute(id);
        vm.warp(block.timestamp + 1 days);
        // the last member can no longer swing the result: voting is closed at the same instant execution opens
        vm.prank(m[2]);
        vm.expectRevert(PQDao.Closed.selector);
        d.vote(id, false);
        // whoever executes, the call is the one proposed, once
        vm.prank(makeAddr("searcher"));
        d.execute(id);
        assertEq(alice.balance, 1 ether);
        vm.expectRevert(PQDao.AlreadyExecuted.selector);
        d.execute(id);
    }

    // ---------------------------------------------------------------- finding 6 (INFO): PQDao.vote loop

    function _gasOfVote(uint256 memberCount) internal returns (uint256 used) {
        address[] memory ms = new address[](memberCount);
        for (uint256 i = 0; i < memberCount; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            ms[i] = address(uint160(0x10000 + i)); // small counter, fits
            _mockLifeboat(ms[i]);
        }
        PQDao d = new PQDao(ILifeboatRegistry(address(factory)), ms, 1, 1 days);
        vm.prank(ms[0]);
        uint256 id = d.propose(alice, 0, "");
        vm.prank(ms[memberCount - 1]);
        uint256 g = gasleft();
        d.vote(id, true);
        used = g - gasleft();
    }

    function test_finding6_voteGasDoesNotGrowWithTheNumberOfMembers() public {
        uint256 small = _gasOfVote(3);
        uint256 large = _gasOfVote(120);
        // vote() reads a mapping; the member list is only walked once, in the constructor
        assertApproxEqAbs(large, small, 2_500, "vote gas must not depend on the member count");
    }
}
