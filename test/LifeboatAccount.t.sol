// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {LifeboatBase} from "./LifeboatBase.t.sol";
import {MockPQC} from "./mocks/MockPQC.sol";
import {MockERC20, MockERC721} from "./mocks/MockTokens.sol";
import {PQAuth} from "../contracts/PQAuth.sol";
import {LifeboatAccount} from "../contracts/LifeboatAccount.sol";

/// Tries to re-enter the account when it receives QOR, and records what happened.
contract ReentrantReceiver {
    LifeboatAccount public target;
    bytes public lastError;
    bool public attempted;

    function arm(LifeboatAccount t) external {
        target = t;
    }

    receive() external payable {
        if (attempted) return;
        attempted = true;
        PQAuth.Call memory c = PQAuth.Call(address(this), 1 ether, "");
        try target.execute(c, target.nonce(), block.timestamp, new bytes(4627)) {}
        catch (bytes memory e) {
            lastError = e;
        }
    }
}

/// An ERC-20 whose transfer re-enters the account.
contract ReentrantToken is MockERC20 {
    LifeboatAccount public target;
    bytes public lastError;

    constructor() MockERC20("Evil", "EVIL") {}

    function arm(LifeboatAccount t) external {
        target = t;
    }

    function transfer(address to, uint256 amt) public override returns (bool) {
        PQAuth.Call memory c = PQAuth.Call(address(this), 0, "");
        try target.execute(c, target.nonce(), block.timestamp, new bytes(4627)) {}
        catch (bytes memory e) {
            lastError = e;
        }
        return super.transfer(to, amt);
    }
}

contract LifeboatAccountTest is LifeboatBase {
    // ------------------------------------------------------------ happy path

    function test_createDepositWithdraw() public {
        assertEq(address(account).balance, 10 ether);
        assertEq(account.owner(), owner);
        assertEq(account.keyHash(), keccak256(ownerKey));

        (bool ok,) = address(account).call{value: 1 ether}("");
        assertTrue(ok);
        assertEq(address(account).balance, 11 ether);

        run(one(alice, 2 ether, ""));
        assertEq(alice.balance, 2 ether);
        assertEq(account.nonce(), 1);
    }

    function test_executeSingle() public {
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        uint256 dl = block.timestamp + 60;
        bytes memory sig = sign(c, 0, dl);
        vm.prank(relayer);
        account.execute(c[0], 0, dl, sig);
        assertEq(alice.balance, 1 ether);
    }

    function test_erc20TransferAndBatch() public {
        PQAuth.Call[] memory c = new PQAuth.Call[](2);
        c[0] = PQAuth.Call(address(fusd), 0, abi.encodeCall(MockERC20.transfer, (alice, 100e18)));
        c[1] = PQAuth.Call(alice, 3 ether, "");
        run(c);
        assertEq(fusd.balanceOf(alice), 100e18);
        assertEq(alice.balance, 3 ether);
        assertEq(account.nonce(), 1, "one nonce per batch");
    }

    function test_emitsActionExecuted() public {
        PQAuth.Call[] memory c = one(alice, 1, "");
        uint256 dl = block.timestamp + 60;
        bytes32 d = account.digest(c, 0, dl);
        bytes memory sig = sign(c, 0, dl);
        vm.expectEmit(true, true, false, true, address(account));
        emit LifeboatAccount.ActionExecuted(d, alice, 1, 0);
        account.executeBatch(c, 0, dl, sig);
    }

    function test_anyoneMayRelay(address anyone) public {
        vm.assume(anyone != address(account) && anyone != address(0));
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        uint256 dl = block.timestamp + 60;
        bytes memory sig = sign(c, 0, dl);
        vm.prank(anyone);
        account.executeBatch(c, 0, dl, sig);
        assertEq(alice.balance, 1 ether);
    }

    function test_receivesNft() public {
        MockERC721 nft = new MockERC721();
        nft.mint(address(this), 7);
        nft.safeTransferFrom(address(this), address(account), 7);
        assertEq(nft.ownerOf(7), address(account));
        assertTrue(account.supportsInterface(0x150b7a02));
    }

    // ------------------------------------------------------------ signature rejects

    function test_rejectsReplayedNonce() public {
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        uint256 dl = block.timestamp + 60;
        bytes memory sig = sign(c, 0, dl);
        account.executeBatch(c, 0, dl, sig);
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.BadNonce.selector, 1, 0));
        account.executeBatch(c, 0, dl, sig);
    }

    function test_rejectsFutureNonceSignedAtThatNonce() public {
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        uint256 dl = block.timestamp + 60;
        bytes memory sig = sign(c, 5, dl);
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.BadNonce.selector, 0, 5));
        account.executeBatch(c, 5, dl, sig);
    }

    function test_rejectsWrongChainId() public {
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        uint256 dl = block.timestamp + 60;
        bytes memory sig = sign(c, 0, dl);
        vm.chainId(1);
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.executeBatch(c, 0, dl, sig);
    }

    function test_rejectsSignatureForAnotherAccount() public {
        LifeboatAccount other = LifeboatAccount(payable(factory.createAccount{value: 5 ether}(owner, bytes32(uint256(1)))));
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        uint256 dl = block.timestamp + 60;
        bytes memory sigForOther = signWith(ownerKey, other, c, 0, dl);
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.executeBatch(c, 0, dl, sigForOther);
        other.executeBatch(c, 0, dl, sigForOther); // valid where it was meant
        assertEq(alice.balance, 1 ether);
    }

    function test_rejectsExpiredDeadline() public {
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        uint256 dl = block.timestamp + 60;
        bytes memory sig = sign(c, 0, dl);
        vm.warp(dl + 1);
        vm.expectRevert(LifeboatAccount.Expired.selector);
        account.executeBatch(c, 0, dl, sig);
    }

    function test_rejectsOtherKey() public {
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        uint256 dl = block.timestamp + 60;
        bytes memory sig = signWith(otherKey, account, c, 0, dl);
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.executeBatch(c, 0, dl, sig);
    }

    function test_rejectsTamperedFields() public {
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        uint256 dl = block.timestamp + 60;
        bytes memory sig = sign(c, 0, dl);
        PQAuth.Call[] memory more = one(alice, 2 ether, "");
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.executeBatch(more, 0, dl, sig);
        PQAuth.Call[] memory elsewhere = one(relayer, 1 ether, "");
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.executeBatch(elsewhere, 0, dl, sig);
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.executeBatch(c, 0, dl + 1, sig);
    }

    function test_rejectsWrongSignatureLength() public {
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        verifier.setMode(MockPQC.Mode.AlwaysTrue); // even a precompile that says yes is not enough
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.executeBatch(c, 0, block.timestamp, hex"deadbeef");
    }

    function test_rejectsEmptyBatch() public {
        vm.expectRevert(LifeboatAccount.EmptyBatch.selector);
        account.executeBatch(new PQAuth.Call[](0), 0, block.timestamp, new bytes(4627));
    }

    function test_rejectsUnregisteredKey() public {
        registry.setKey(owner, "", false, false, 0);
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        bytes memory sig = verifier.mockSign(ownerKey, abi.encodePacked(account.digest(c, 0, block.timestamp)));
        vm.expectRevert(PQAuth.KeyNotRegistered.selector);
        account.executeBatch(c, 0, block.timestamp, sig);
    }

    function test_rejectsUnprovenKey() public {
        registry.setKey(owner, ownerKey, true, false, 1);
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        bytes memory sig = sign(c, 0, block.timestamp);
        vm.expectRevert(PQAuth.KeyNotProven.selector);
        account.executeBatch(c, 0, block.timestamp, sig);
    }

    function test_rejectsWrongAlgorithm() public {
        registry.setKey(owner, ownerKey, true, true, 2);
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        bytes memory sig = sign(c, 0, block.timestamp);
        vm.expectRevert(PQAuth.WrongKeyAlgorithm.selector);
        account.executeBatch(c, 0, block.timestamp, sig);
    }

    function test_rejectsKeyChangedInRegistry() public {
        registry.setKey(owner, otherKey, true, true, 1);
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        bytes memory sig = signWith(otherKey, account, c, 0, block.timestamp);
        vm.expectRevert(LifeboatAccount.KeyChanged.selector);
        account.executeBatch(c, 0, block.timestamp, sig);
    }

    // ------------------------------------------------------------ precompile failures (fail closed)

    function _verifyMode(MockPQC.Mode m) internal {
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        bytes memory sig = sign(c, 0, block.timestamp); // a signature that WOULD be valid
        verifier.setMode(m);
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.executeBatch(c, 0, block.timestamp, sig);
    }

    function test_verifyRevertFailsClosed() public {
        _verifyMode(MockPQC.Mode.Revert);
    }

    function test_verifyEmptyReturnFailsClosed() public {
        _verifyMode(MockPQC.Mode.Empty);
    }

    function test_verifyShortReturnFailsClosed() public {
        _verifyMode(MockPQC.Mode.ShortReturn);
    }

    function test_verifyNonCanonicalBoolFailsClosed() public {
        _verifyMode(MockPQC.Mode.NonCanonical);
    }

    function test_verifyLongReturnFailsClosed() public {
        _verifyMode(MockPQC.Mode.LongReturn);
    }

    function test_verifyFalse() public {
        _verifyMode(MockPQC.Mode.AlwaysFalse);
    }

    function test_missingPrecompileFailsClosed() public {
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        bytes memory sig = sign(c, 0, block.timestamp);
        vm.etch(PQC_VERIFY, ""); // a chain without the precompile: call "succeeds" with no data
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.executeBatch(c, 0, block.timestamp, sig);
    }

    function _keyMode(MockPQC.Mode m) internal {
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        bytes memory sig = sign(c, 0, block.timestamp);
        registry.setMode(m);
        vm.expectRevert(PQAuth.KeyStatusUnavailable.selector);
        account.executeBatch(c, 0, block.timestamp, sig);
    }

    function test_keyStatusRevertFailsClosed() public {
        _keyMode(MockPQC.Mode.Revert);
    }

    function test_keyStatusEmptyFailsClosed() public {
        _keyMode(MockPQC.Mode.Empty);
    }

    function test_keyStatusMalformedFailsClosed() public {
        _keyMode(MockPQC.Mode.ShortReturn);
    }

    function test_keyStatusMissingPrecompileFailsClosed() public {
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        bytes memory sig = sign(c, 0, block.timestamp);
        vm.etch(PQC_KEYS, "");
        vm.expectRevert(PQAuth.KeyStatusUnavailable.selector);
        account.executeBatch(c, 0, block.timestamp, sig);
    }

    // ------------------------------------------------------------ policy

    function test_dailyLimitNative() public {
        run(selfCall(abi.encodeCall(LifeboatAccount.setLimit, (address(0), 3 ether))));
        run(one(alice, 2 ether, ""));
        assertEq(account.available(address(0)), 1 ether);
        PQAuth.Call[] memory c = one(alice, 2 ether, "");
        uint256 n = account.nonce();
        bytes memory sig = sign(c, n, block.timestamp);
        vm.expectRevert(
            abi.encodeWithSelector(LifeboatAccount.LimitExceeded.selector, address(0), 2 ether, 1 ether)
        );
        account.executeBatch(c, n, block.timestamp, sig);
    }

    function test_limitWindowResets() public {
        run(selfCall(abi.encodeCall(LifeboatAccount.setLimit, (address(0), 3 ether))));
        run(one(alice, 3 ether, ""));
        assertEq(account.available(address(0)), 0);
        vm.warp(block.timestamp + 1 days);
        assertEq(account.available(address(0)), 3 ether);
        run(one(alice, 3 ether, ""));
        assertEq(alice.balance, 6 ether);
    }

    function test_tokenLimitCountsTransferAndApprove() public {
        run(selfCall(abi.encodeCall(LifeboatAccount.setLimit, (address(fusd), uint128(150e18)))));
        run(one(address(fusd), 0, abi.encodeCall(MockERC20.approve, (relayer, 100e18))));
        PQAuth.Call[] memory c = one(address(fusd), 0, abi.encodeCall(MockERC20.transfer, (alice, 60e18)));
        uint256 n = account.nonce();
        bytes memory sig = sign(c, n, block.timestamp);
        vm.expectRevert(
            abi.encodeWithSelector(LifeboatAccount.LimitExceeded.selector, address(fusd), 60e18, 50e18)
        );
        account.executeBatch(c, n, block.timestamp, sig);
    }

    function test_limitedTokenRefusesOtherSelectors() public {
        run(selfCall(abi.encodeCall(LifeboatAccount.setLimit, (address(fusd), uint128(150e18)))));
        PQAuth.Call[] memory c =
            one(address(fusd), 0, abi.encodeCall(MockERC20.transferFrom, (address(account), alice, 1)));
        uint256 n = account.nonce();
        bytes memory sig = sign(c, n, block.timestamp);
        vm.expectRevert(
            abi.encodeWithSelector(LifeboatAccount.TokenCallNotAllowed.selector, address(fusd), MockERC20.transferFrom.selector)
        );
        account.executeBatch(c, n, block.timestamp, sig);
    }

    function test_allowlistMiss() public {
        PQAuth.Call[] memory c = new PQAuth.Call[](2);
        c[0] = PQAuth.Call(address(account), 0, abi.encodeCall(LifeboatAccount.setAllowed, (alice, true)));
        c[1] = PQAuth.Call(address(account), 0, abi.encodeCall(LifeboatAccount.setAllowlistEnabled, (true)));
        run(c);
        run(one(alice, 1 ether, ""));
        PQAuth.Call[] memory bad = one(relayer, 1 ether, "");
        uint256 n = account.nonce();
        bytes memory sig = sign(bad, n, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.TargetNotAllowed.selector, relayer));
        account.executeBatch(bad, n, block.timestamp, sig);
    }

    function test_policyBumpInvalidatesOldSignatures() public {
        // sign nonce 1 ahead of time, then change policy at nonce 0
        PQAuth.Call[] memory later = one(alice, 1 ether, "");
        uint256 dl = block.timestamp + 1 hours;
        bytes32 dOld = account.digest(later, 1, dl);
        bytes memory oldSig = verifier.mockSign(ownerKey, abi.encodePacked(dOld));
        run(selfCall(abi.encodeCall(LifeboatAccount.setLimit, (address(0), 100 ether))));
        assertEq(account.policyVersion(), 1);
        assertTrue(account.digest(later, 1, dl) != dOld);
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.executeBatch(later, 1, dl, oldSig);
    }

    function test_policySettersAreSelfOnly() public {
        vm.prank(owner);
        vm.expectRevert(LifeboatAccount.OnlySelf.selector);
        account.setLimit(address(0), 0);
        vm.expectRevert(LifeboatAccount.OnlySelf.selector);
        account.setAllowlistEnabled(true);
        vm.expectRevert(LifeboatAccount.OnlySelf.selector);
        account.setAllowed(alice, true);
    }

    function test_failedCallRevertsBatchAndKeepsNonce() public {
        PQAuth.Call[] memory c = new PQAuth.Call[](2);
        c[0] = PQAuth.Call(alice, 1 ether, "");
        c[1] = PQAuth.Call(alice, 100 ether, ""); // more than the balance
        uint256 dl = block.timestamp + 60;
        bytes memory sig = sign(c, 0, dl);
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.CallFailed.selector, 1, ""));
        account.executeBatch(c, 0, dl, sig);
        assertEq(account.nonce(), 0);
        assertEq(alice.balance, 0);
    }

    // ------------------------------------------------------------ reentrancy

    function test_reentrantReceiverIsBlocked() public {
        ReentrantReceiver r = new ReentrantReceiver();
        r.arm(account);
        run(one(address(r), 1 ether, ""));
        assertTrue(r.attempted());
        assertEq(bytes4(r.lastError()), LifeboatAccount.Reentrancy.selector);
        assertEq(address(r).balance, 1 ether);
        assertEq(account.nonce(), 1);
    }

    function test_reentrantTokenIsBlocked() public {
        ReentrantToken t = new ReentrantToken();
        t.arm(account);
        t.mint(address(account), 10);
        run(one(address(t), 0, abi.encodeCall(MockERC20.transfer, (alice, 5))));
        assertEq(bytes4(t.lastError()), LifeboatAccount.Reentrancy.selector);
        assertEq(t.balanceOf(alice), 5);
    }

    // ------------------------------------------------------------ fuzz

    function testFuzz_digestBindsEveryField(address target, uint256 value, bytes calldata data, uint256 n, uint256 dl)
        public
        view
    {
        PQAuth.Call[] memory c = one(target, value, data);
        bytes32 d = account.digest(c, n, dl);
        assertTrue(d != account.digest(one(address(uint160(target) ^ 1), value, data), n, dl));
        assertTrue(d != account.digest(one(target, value ^ 1, data), n, dl));
        assertTrue(d != account.digest(one(target, value, abi.encodePacked(data, bytes1(0x01))), n, dl));
        assertTrue(d != account.digest(c, n ^ 1, dl));
        assertTrue(d != account.digest(c, n, dl ^ 1));
    }

    function testFuzz_forgedSignatureNeverPays(bytes32 junk, uint96 amount) public {
        PQAuth.Call[] memory c = one(alice, amount, "");
        bytes memory sig = new bytes(4627);
        assembly {
            mstore(add(sig, 32), junk)
        }
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.executeBatch(c, 0, block.timestamp, sig);
    }

    function testFuzz_limitNeverExceeded(uint128 cap, uint256[5] memory amounts) public {
        cap = uint128(bound(cap, 1, 10 ether));
        run(selfCall(abi.encodeCall(LifeboatAccount.setLimit, (address(0), cap))));
        uint256 spent;
        for (uint256 i = 0; i < amounts.length; ++i) {
            uint256 a = bound(amounts[i], 1, 4 ether);
            PQAuth.Call[] memory c = one(alice, a, "");
            uint256 n = account.nonce();
            bytes memory sig = sign(c, n, block.timestamp);
            try account.executeBatch(c, n, block.timestamp, sig) {
                spent += a;
            } catch {}
        }
        assertLe(spent, cap);
        assertEq(alice.balance, spent);
    }
}
