// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {LifeboatBase} from "./LifeboatBase.t.sol";
import {MockERC20} from "./mocks/MockTokens.sol";
import {PQAuth} from "../contracts/PQAuth.sol";
import {LifeboatAccount} from "../contracts/LifeboatAccount.sol";

contract LifeboatStretchTest is LifeboatBase {
    address bob = makeAddr("bob");
    bytes bobKey;
    address[] gs;
    bytes[] gKeys;

    function setUp() public override {
        super.setUp();
        bobKey = fakeKey("bob");
        registry.setKey(bob, bobKey, true, true, 1);
        for (uint256 i = 0; i < 3; ++i) {
            address g = makeAddr(string(abi.encodePacked("guardian", vm.toString(i))));
            bytes memory k = fakeKey(string(abi.encodePacked("gkey", vm.toString(i))));
            registry.setKey(g, k, true, true, 1);
            gs.push(g);
            gKeys.push(k);
        }
    }

    function sig(bytes memory key, bytes32 d) internal view returns (bytes memory) {
        return verifier.mockSign(key, abi.encodePacked(d));
    }

    // ================================================================ timelock

    function _threshold(address token, uint128 t) internal {
        run(selfCall(abi.encodeCall(LifeboatAccount.setLargeThreshold, (token, t))));
    }

    function _queue(PQAuth.Call[] memory calls) internal returns (uint256 qn) {
        qn = account.queueNonce();
        run(selfCall(abi.encodeCall(LifeboatAccount.queue, (calls))));
    }

    function test_largeTransferNeedsTimelock() public {
        _threshold(address(0), 2 ether);
        run(one(alice, 2 ether, "")); // at the threshold: fine
        PQAuth.Call[] memory c = one(alice, 3 ether, "");
        uint256 n = account.nonce();
        bytes memory s = sign(c, n, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.NeedsTimelock.selector, address(0), 3 ether, 2 ether));
        account.executeBatch(c, n, block.timestamp, s);
    }

    function test_largeTokenTransferNeedsTimelock() public {
        _threshold(address(fusd), uint128(100e18));
        PQAuth.Call[] memory c = one(address(fusd), 0, abi.encodeCall(MockERC20.transfer, (alice, 500e18)));
        uint256 n = account.nonce();
        bytes memory s = sign(c, n, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.NeedsTimelock.selector, address(fusd), 500e18, 100e18));
        account.executeBatch(c, n, block.timestamp, s);
    }

    function test_queueWaitExecute() public {
        _threshold(address(0), 2 ether);
        PQAuth.Call[] memory big = one(alice, 5 ether, "");
        uint256 qn = _queue(big);
        bytes32 id = keccak256(abi.encode(big, qn));
        (uint64 eta,) = account.queued(id);
        assertEq(eta, block.timestamp + account.securityDelay());

        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.TooEarly.selector, eta));
        account.executeQueued(big, qn);

        vm.warp(eta);
        vm.prank(relayer); // anyone may execute after the delay
        account.executeQueued(big, qn);
        assertEq(alice.balance, 5 ether);

        vm.expectRevert(LifeboatAccount.NotQueued.selector); // single use
        account.executeQueued(big, qn);
    }

    function test_ownerCancelsQueued() public {
        PQAuth.Call[] memory big = one(alice, 5 ether, "");
        uint256 qn = _queue(big);
        bytes32 id = keccak256(abi.encode(big, qn));
        run(selfCall(abi.encodeCall(LifeboatAccount.cancelQueued, (id))));
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(LifeboatAccount.NotQueued.selector);
        account.executeQueued(big, qn);
    }

    function test_policyChangeVoidsQueued() public {
        PQAuth.Call[] memory big = one(alice, 5 ether, "");
        uint256 qn = _queue(big);
        _threshold(address(0), 1 ether); // any policy change
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(LifeboatAccount.NotQueued.selector);
        account.executeQueued(big, qn);
    }

    function test_queueIsSelfOnly() public {
        vm.expectRevert(LifeboatAccount.OnlySelf.selector);
        account.queue(one(alice, 5 ether, ""));
        vm.expectRevert(LifeboatAccount.OnlySelf.selector);
        account.cancelQueued(bytes32(0));
    }

    function test_tamperedQueuedCallsRejected() public {
        PQAuth.Call[] memory big = one(alice, 5 ether, "");
        uint256 qn = _queue(big);
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(LifeboatAccount.NotQueued.selector);
        account.executeQueued(one(relayer, 5 ether, ""), qn);
    }

    function test_securityDelayBounds() public {
        PQAuth.Call[] memory c = selfCall(abi.encodeCall(LifeboatAccount.setSecurityDelay, (30)));
        uint256 n = account.nonce();
        bytes memory s = sign(c, n, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.CallFailed.selector, 0, abi.encodeWithSelector(LifeboatAccount.BadDelay.selector)));
        account.executeBatch(c, n, block.timestamp, s);
        run(selfCall(abi.encodeCall(LifeboatAccount.setSecurityDelay, (2 minutes))));
        assertEq(account.securityDelay(), 2 minutes);
    }

    // ================================================================ rotation

    function _propose(address newOwner, bytes32 h) internal {
        run(selfCall(abi.encodeCall(LifeboatAccount.proposeRotation, (newOwner, h))));
    }

    function test_rotationNeedsBothKeysAndDelay() public {
        _propose(bob, keccak256(bobKey));
        // old key cannot accept for the new one
        bytes32 rd = account.rotationDigest();
        bytes memory wrong = sig(ownerKey, rd); // sign first: expectRevert applies to the next call
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.acceptRotation(wrong);
        // nothing to finalize before acceptance
        vm.expectRevert(LifeboatAccount.NothingPending.selector);
        account.finalizeRotation();

        bytes memory good = sig(bobKey, rd);
        account.acceptRotation(good);
        (,, uint64 eta) = account.pendingRotation();
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.TooEarly.selector, eta));
        account.finalizeRotation();
        vm.expectRevert(LifeboatAccount.AlreadyAccepted.selector);
        account.acceptRotation(good);

        vm.warp(eta);
        account.finalizeRotation();
        assertEq(account.owner(), bob);
        assertEq(account.keyHash(), keccak256(bobKey));

        // the old key is dead, the new one works
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        uint256 n = account.nonce();
        bytes memory oldSig = signWith(ownerKey, account, c, n, block.timestamp);
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.executeBatch(c, n, block.timestamp, oldSig);
        account.executeBatch(c, n, block.timestamp, signWith(bobKey, account, c, n, block.timestamp));
        assertEq(alice.balance, 1 ether);
    }

    function test_rotationRejectsWrongKeyHash() public {
        _propose(bob, keccak256(otherKey));
        bytes memory s = sig(bobKey, account.rotationDigest());
        vm.expectRevert(LifeboatAccount.NewKeyMismatch.selector);
        account.acceptRotation(s);
    }

    function test_rotationProposeIsSelfOnly() public {
        vm.prank(bob);
        vm.expectRevert(LifeboatAccount.OnlySelf.selector);
        account.proposeRotation(bob, keccak256(bobKey));
    }

    function test_ownerCancelsRotation() public {
        _propose(bob, keccak256(bobKey));
        account.acceptRotation(sig(bobKey, account.rotationDigest()));
        run(selfCall(abi.encodeCall(LifeboatAccount.cancelKeyChange, (false))));
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(LifeboatAccount.NothingPending.selector);
        account.finalizeRotation();
        assertEq(account.owner(), owner);
    }

    function test_sameAddressRotationAfterRegistryChange() public {
        bytes memory newKey = fakeKey("owner-rotated");
        _propose(owner, keccak256(newKey));
        registry.setKey(owner, newKey, true, true, 1); // the chain-side rotation
        account.acceptRotation(sig(newKey, account.rotationDigest()));
        vm.warp(block.timestamp + account.securityDelay());
        account.finalizeRotation();
        PQAuth.Call[] memory c = one(alice, 1 ether, "");
        uint256 n = account.nonce();
        account.executeBatch(c, n, block.timestamp, signWith(newKey, account, c, n, block.timestamp));
        assertEq(alice.balance, 1 ether);
    }

    // ================================================================ guardians

    function _setGuardians(uint8 k) internal {
        run(selfCall(abi.encodeCall(LifeboatAccount.setGuardians, (gs, k))));
    }

    function _recoverySigs(uint256[] memory idx, address newOwner, bytes memory newKey)
        internal
        view
        returns (bytes[] memory s)
    {
        bytes32 d = account.recoveryDigest(newOwner, keccak256(newKey));
        s = new bytes[](idx.length);
        for (uint256 i = 0; i < idx.length; ++i) {
            s[i] = sig(gKeys[idx[i]], d);
        }
    }

    function _idx(uint256 a, uint256 b) internal pure returns (uint256[] memory r) {
        r = new uint256[](2);
        (r[0], r[1]) = (a, b);
    }

    function test_guardianRecoveryKofN() public {
        _setGuardians(2);
        assertEq(account.guardians().length, 3);
        uint256[] memory idx = _idx(0, 2);
        account.startRecovery(bob, idx, _recoverySigs(idx, bob, bobKey));
        (address no,, uint64 eta) = account.pendingRecovery();
        assertEq(no, bob);
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.TooEarly.selector, eta));
        account.finalizeRecovery();
        vm.warp(eta);
        account.finalizeRecovery();
        assertEq(account.owner(), bob);
        assertEq(account.keyHash(), keccak256(bobKey));
    }

    function test_guardianCannotActAlone() public {
        _setGuardians(2);
        uint256[] memory idx = new uint256[](1);
        idx[0] = 1;
        bytes[] memory s = _recoverySigs(idx, bob, bobKey);
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.NotEnoughGuardians.selector, 1, 2));
        account.startRecovery(bob, idx, s);
    }

    function test_guardianDuplicateIndexRejected() public {
        _setGuardians(2);
        uint256[] memory idx = _idx(1, 1);
        bytes[] memory s = _recoverySigs(idx, bob, bobKey);
        vm.expectRevert(LifeboatAccount.BadGuardians.selector);
        account.startRecovery(bob, idx, s);
    }

    function test_nonGuardianSignatureRejected() public {
        _setGuardians(2);
        uint256[] memory idx = _idx(0, 1);
        bytes[] memory s = _recoverySigs(idx, bob, bobKey);
        s[1] = sig(otherKey, account.recoveryDigest(bob, keccak256(bobKey)));
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.startRecovery(bob, idx, s);
    }

    function test_ownerCancelsRecoveryAndSignaturesAreSpent() public {
        _setGuardians(2);
        uint256[] memory idx = _idx(0, 1);
        bytes[] memory s = _recoverySigs(idx, bob, bobKey);
        account.startRecovery(bob, idx, s);
        run(selfCall(abi.encodeCall(LifeboatAccount.cancelKeyChange, (true))));
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(LifeboatAccount.NothingPending.selector);
        account.finalizeRecovery();
        // replaying the same guardian signatures fails: recoveryNonce moved
        vm.expectRevert(LifeboatAccount.BadSignature.selector);
        account.startRecovery(bob, idx, s);
        assertEq(account.owner(), owner);
    }

    function test_guardianKeyRotatedInRegistryRejected() public {
        _setGuardians(2);
        registry.setKey(gs[0], otherKey, true, true, 1);
        uint256[] memory idx = _idx(0, 1);
        bytes32 d = account.recoveryDigest(bob, keccak256(bobKey));
        bytes[] memory s = new bytes[](2);
        s[0] = sig(otherKey, d);
        s[1] = sig(gKeys[1], d);
        vm.expectRevert(LifeboatAccount.KeyChanged.selector);
        account.startRecovery(bob, idx, s);
    }

    function test_setGuardiansValidation() public {
        address[] memory none = new address[](0);
        // k > n
        PQAuth.Call[] memory c = selfCall(abi.encodeCall(LifeboatAccount.setGuardians, (gs, 4)));
        uint256 n = account.nonce();
        bytes memory s = sign(c, n, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.CallFailed.selector, 0, abi.encodeWithSelector(LifeboatAccount.BadGuardians.selector)));
        account.executeBatch(c, n, block.timestamp, s);
        // guardian without a key
        address[] memory nokey = new address[](1);
        nokey[0] = makeAddr("nokey");
        c = selfCall(abi.encodeCall(LifeboatAccount.setGuardians, (nokey, 1)));
        s = sign(c, n, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(LifeboatAccount.CallFailed.selector, 0, abi.encodeWithSelector(PQAuth.KeyNotRegistered.selector)));
        account.executeBatch(c, n, block.timestamp, s);
        // clearing works
        _setGuardians(2);
        run(selfCall(abi.encodeCall(LifeboatAccount.setGuardians, (none, 0))));
        assertEq(account.guardianThreshold(), 0);
        assertEq(account.guardianKeyHash(gs[0]), bytes32(0));
    }

    function test_recoveryWithoutGuardiansRejected() public {
        vm.expectRevert(LifeboatAccount.BadGuardians.selector);
        account.startRecovery(bob, new uint256[](0), new bytes[](0));
    }

    function test_recoveryVoidsQueuedTransfers() public {
        PQAuth.Call[] memory big = one(alice, 5 ether, "");
        uint256 qn = _queue(big);
        _setGuardians(2); // also a policy change, but check owner change specifically below
        uint256[] memory idx = _idx(0, 1);
        account.startRecovery(bob, idx, _recoverySigs(idx, bob, bobKey));
        vm.warp(block.timestamp + 1 days);
        account.finalizeRecovery();
        vm.expectRevert(LifeboatAccount.NotQueued.selector);
        account.executeQueued(big, qn);
    }
}
