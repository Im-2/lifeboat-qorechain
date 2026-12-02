// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {LifeboatBase} from "./LifeboatBase.t.sol";
import {PQAuth} from "../contracts/PQAuth.sol";
import {LifeboatAccount} from "../contracts/LifeboatAccount.sol";
import {PQEscrow, ILifeboatRegistry} from "../contracts/modules/PQEscrow.sol";
import {PQDao} from "../contracts/modules/PQDao.sol";

/// Modules are exercised through real Lifeboat accounts: every module call below is an
/// `executeBatch` that needs the member's (mock) ML-DSA-87 signature, exactly as on diana.
contract LifeboatModulesTest is LifeboatBase {
    struct Party {
        address owner;
        bytes key;
        LifeboatAccount acct;
    }

    Party a;
    Party b;
    Party c;
    Party d;

    function _party(string memory name) internal returns (Party memory p) {
        p.owner = makeAddr(name);
        p.key = fakeKey(name);
        registry.setKey(p.owner, p.key, true, true, 1);
        p.acct = LifeboatAccount(payable(factory.createAccount{value: 20 ether}(p.owner, bytes32(0))));
    }

    function setUp() public override {
        super.setUp();
        a = _party("alice-acct");
        b = _party("bob-acct");
        c = _party("carol-acct");
        d = _party("dave-acct");
    }

    /// Signs and relays one call from `p`'s account.
    function act(Party memory p, address target, uint256 value, bytes memory data) internal returns (bytes[] memory) {
        PQAuth.Call[] memory calls = one(target, value, data);
        uint256 n = p.acct.nonce();
        bytes memory sig = signWith(p.key, p.acct, calls, n, block.timestamp + 1 hours);
        vm.prank(relayer);
        return p.acct.executeBatch(calls, n, block.timestamp + 1 hours, sig);
    }

    function expectActRevert(Party memory p, address target, uint256 value, bytes memory data, bytes memory inner)
        internal
    {
        PQAuth.Call[] memory calls = one(target, value, data);
        uint256 n = p.acct.nonce();
        bytes memory sig = signWith(p.key, p.acct, calls, n, block.timestamp + 1 hours);
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.CallFailed.selector, 0, inner));
        p.acct.executeBatch(calls, n, block.timestamp + 1 hours, sig);
    }

    // ================================================================ escrow

    PQEscrow escrow;

    function _escrow() internal returns (PQEscrow e) {
        e = new PQEscrow(ILifeboatRegistry(address(factory)));
        escrow = e;
    }

    function _deal(address arb) internal returns (uint256 id) {
        PQEscrow e = _escrow();
        id = e.dealCount();
        act(a, address(e), 5 ether, abi.encodeCall(PQEscrow.create, (address(b.acct), arb, uint64(block.timestamp + 1 days))));
    }

    function test_escrowReleaseByDepositor() public {
        uint256 id = _deal(address(0));
        assertEq(address(escrow).balance, 5 ether);
        uint256 before_ = address(b.acct).balance;
        act(a, address(escrow), 0, abi.encodeCall(PQEscrow.release, (id)));
        assertEq(address(b.acct).balance, before_ + 5 ether);
        (,,,,, PQEscrow.Status s) = escrow.deals(id);
        assertEq(uint8(s), uint8(PQEscrow.Status.Released));
    }

    function test_escrowRefundByBeneficiaryAndNoDoubleSpend() public {
        uint256 id = _deal(address(0));
        uint256 before_ = address(a.acct).balance;
        act(b, address(escrow), 0, abi.encodeCall(PQEscrow.refund, (id)));
        assertEq(address(a.acct).balance, before_ + 5 ether);
        expectActRevert(a, address(escrow), 0, abi.encodeCall(PQEscrow.release, (id)), abi.encodeWithSelector(PQEscrow.NotFunded.selector));
    }

    function test_escrowArbitratorDecides() public {
        uint256 id = _deal(address(c.acct));
        uint256 before_ = address(b.acct).balance;
        act(c, address(escrow), 0, abi.encodeCall(PQEscrow.release, (id)));
        assertEq(address(b.acct).balance, before_ + 5 ether);
    }

    function test_escrowOnlyRightPartyAndDeadlineGate() public {
        uint256 id = _deal(address(c.acct));
        // beneficiary cannot release; a stranger account cannot do anything
        expectActRevert(b, address(escrow), 0, abi.encodeCall(PQEscrow.release, (id)), abi.encodeWithSelector(PQEscrow.NotAllowed.selector));
        expectActRevert(d, address(escrow), 0, abi.encodeCall(PQEscrow.refund, (id)), abi.encodeWithSelector(PQEscrow.NotAllowed.selector));
        // depositor cannot reclaim before the deadline, can after
        expectActRevert(a, address(escrow), 0, abi.encodeCall(PQEscrow.refund, (id)), abi.encodeWithSelector(PQEscrow.NotAllowed.selector));
        vm.warp(block.timestamp + 1 days + 1);
        uint256 before_ = address(a.acct).balance;
        act(a, address(escrow), 0, abi.encodeCall(PQEscrow.refund, (id)));
        assertEq(address(a.acct).balance, before_ + 5 ether);
    }

    function test_escrowRejectsPlainAddressesAndBadDeals() public {
        PQEscrow e = _escrow();
        vm.deal(alice, 1 ether);
        // an ECDSA-only caller is not a Lifeboat account
        vm.expectRevert(abi.encodeWithSelector(PQEscrow.NotLifeboat.selector, alice));
        vm.prank(alice);
        e.create{value: 1 ether}(address(b.acct), address(0), uint64(block.timestamp + 1 days));
        // beneficiary must be a Lifeboat account
        expectActRevert(a, address(e), 1 ether, abi.encodeCall(PQEscrow.create, (alice, address(0), uint64(block.timestamp + 1 days))), abi.encodeWithSelector(PQEscrow.NotLifeboat.selector, alice));
        // zero value, past deadline, self-deal
        expectActRevert(a, address(e), 0, abi.encodeCall(PQEscrow.create, (address(b.acct), address(0), uint64(block.timestamp + 1 days))), abi.encodeWithSelector(PQEscrow.BadDeal.selector));
        expectActRevert(a, address(e), 1 ether, abi.encodeCall(PQEscrow.create, (address(b.acct), address(0), uint64(block.timestamp))), abi.encodeWithSelector(PQEscrow.BadDeal.selector));
        expectActRevert(a, address(e), 1 ether, abi.encodeCall(PQEscrow.create, (address(a.acct), address(0), uint64(block.timestamp + 1 days))), abi.encodeWithSelector(PQEscrow.BadDeal.selector));
    }

    function test_escrowCallRequiresThePqSignature() public {
        // the module cannot be driven without the account's own PQ check: a forged signature fails at the account
        PQEscrow e = _escrow();
        PQAuth.Call[] memory calls = one(address(e), 1 ether, abi.encodeCall(PQEscrow.create, (address(b.acct), address(0), uint64(block.timestamp + 1 days))));
        bytes memory forged = signWith(d.key, a.acct, calls, 0, block.timestamp + 1 hours);
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        a.acct.executeBatch(calls, 0, block.timestamp + 1 hours, forged);
    }

    // ================================================================ dao

    PQDao dao;

    function _dao(uint32 quorum) internal returns (PQDao x) {
        address[] memory ms = new address[](3);
        ms[0] = address(a.acct);
        ms[1] = address(b.acct);
        ms[2] = address(c.acct);
        x = new PQDao(ILifeboatRegistry(address(factory)), ms, quorum, 1 days);
        dao = x;
        vm.deal(address(x), 10 ether);
    }

    function _propose() internal returns (uint256 id) {
        id = dao.proposalCount();
        act(a, address(dao), 0, abi.encodeCall(PQDao.propose, (alice, 3 ether, "")));
    }

    function test_daoPassedProposalExecutes() public {
        _dao(2);
        uint256 id = _propose();
        act(a, address(dao), 0, abi.encodeCall(PQDao.vote, (id, true)));
        act(b, address(dao), 0, abi.encodeCall(PQDao.vote, (id, true)));
        act(c, address(dao), 0, abi.encodeCall(PQDao.vote, (id, false)));
        vm.expectRevert(PQDao.StillOpen.selector);
        dao.execute(id);
        vm.warp(block.timestamp + 1 days);
        dao.execute(id);
        assertEq(alice.balance, 3 ether);
        vm.expectRevert(PQDao.AlreadyExecuted.selector);
        dao.execute(id);
    }

    function test_daoFailsWithoutQuorumOrMajority() public {
        _dao(2);
        uint256 id = _propose();
        act(a, address(dao), 0, abi.encodeCall(PQDao.vote, (id, true)));
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(PQDao.NotPassed.selector); // one yes < quorum 2
        dao.execute(id);

        // quorum reached but the no votes win: 2 yes is not more than... 2 yes vs 1 no passes, 2 yes vs 2 no cannot happen
        // with 3 members, so use quorum 1 and a 1-2 split
        _dao(1);
        uint256 id2 = _propose();
        act(a, address(dao), 0, abi.encodeCall(PQDao.vote, (id2, true)));
        act(b, address(dao), 0, abi.encodeCall(PQDao.vote, (id2, false)));
        act(c, address(dao), 0, abi.encodeCall(PQDao.vote, (id2, false)));
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(PQDao.NotPassed.selector);
        dao.execute(id2);
        assertEq(alice.balance, 0);
    }

    function test_daoDoubleVoteAndNonMemberAndClosed() public {
        _dao(1);
        uint256 id = _propose();
        act(a, address(dao), 0, abi.encodeCall(PQDao.vote, (id, true)));
        expectActRevert(a, address(dao), 0, abi.encodeCall(PQDao.vote, (id, true)), abi.encodeWithSelector(PQDao.AlreadyVoted.selector));
        expectActRevert(d, address(dao), 0, abi.encodeCall(PQDao.vote, (id, true)), abi.encodeWithSelector(PQDao.NotMember.selector));
        expectActRevert(d, address(dao), 0, abi.encodeCall(PQDao.propose, (alice, 1, "")), abi.encodeWithSelector(PQDao.NotMember.selector));
        vm.warp(block.timestamp + 1 days);
        expectActRevert(b, address(dao), 0, abi.encodeCall(PQDao.vote, (id, true)), abi.encodeWithSelector(PQDao.Closed.selector));
    }

    function test_daoForgedSignatureCannotVote() public {
        _dao(1);
        uint256 id = _propose();
        PQAuth.Call[] memory calls = one(address(dao), 0, abi.encodeCall(PQDao.vote, (id, true)));
        bytes memory forged = signWith(d.key, b.acct, calls, 0, block.timestamp + 1 hours);
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        b.acct.executeBatch(calls, 0, block.timestamp + 1 hours, forged);
    }

    function test_daoConfigValidation() public {
        address[] memory ms = new address[](2);
        ms[0] = address(a.acct);
        ms[1] = alice; // plain address, not a Lifeboat account
        vm.expectRevert(abi.encodeWithSelector(PQDao.NotLifeboat.selector, alice));
        new PQDao(ILifeboatRegistry(address(factory)), ms, 1, 1 days);
        ms[1] = address(a.acct); // duplicate
        vm.expectRevert(PQDao.BadConfig.selector);
        new PQDao(ILifeboatRegistry(address(factory)), ms, 1, 1 days);
        ms[1] = address(b.acct);
        vm.expectRevert(PQDao.BadConfig.selector); // quorum > members
        new PQDao(ILifeboatRegistry(address(factory)), ms, 3, 1 days);
    }

    function test_daoFailedCallRevertsAndStaysUnexecuted() public {
        _dao(1);
        act(a, address(dao), 0, abi.encodeCall(PQDao.propose, (alice, 100 ether, ""))); // more than the treasury holds
        act(a, address(dao), 0, abi.encodeCall(PQDao.vote, (0, true)));
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(abi.encodeWithSelector(PQDao.CallFailed.selector, bytes("")));
        dao.execute(0);
        (,,,,, , bool executed) = dao.proposals(0);
        assertFalse(executed);
    }
}
