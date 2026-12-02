// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {LifeboatBase} from "./LifeboatBase.t.sol";
import {MockPQC} from "./mocks/MockPQC.sol";
import {PQAuth} from "../contracts/PQAuth.sol";
import {LifeboatAccount} from "../contracts/LifeboatAccount.sol";

/// Drives the account with valid, forged, replayed and expired actions, and with time jumps.
contract Handler is Test {
    LifeboatAccount public account;
    MockPQC public verifier;
    bytes public ownerKey;
    bytes public otherKey;
    address payable public sink;

    uint256 public paidValid; // value moved out by actions that carried a valid owner signature
    uint256 public okExecutions;
    uint256 public replaySuccesses;
    uint256 public forgedSuccesses;
    uint256 public windowSpent; // ghost of QOR spent in the current limit window
    uint256 public windowStart;
    uint256 public cap;

    PQAuth.Call[] internal lastCalls;
    uint256 internal lastNonce;
    uint256 internal lastDeadline;
    bytes internal lastSig;
    bool internal haveLast;

    constructor(LifeboatAccount a, MockPQC v, bytes memory k, bytes memory other, uint256 cap_) {
        account = a;
        verifier = v;
        ownerKey = k;
        otherKey = other;
        sink = payable(makeAddr("sink"));
        cap = cap_;
    }

    function _sig(bytes memory key, PQAuth.Call[] memory c, uint256 n, uint256 dl) internal view returns (bytes memory) {
        return verifier.mockSign(key, abi.encodePacked(account.digest(c, n, dl)));
    }

    function _track(uint256 v) internal {
        if (block.timestamp >= windowStart + 1 days) {
            windowStart = block.timestamp;
            windowSpent = 0;
        }
        windowSpent += v;
    }

    function validSend(uint256 amount) external {
        amount = bound(amount, 1, 2 ether);
        PQAuth.Call[] memory c = new PQAuth.Call[](1);
        c[0] = PQAuth.Call(sink, amount, "");
        uint256 n = account.nonce();
        uint256 dl = block.timestamp + 1 hours;
        bytes memory s = _sig(ownerKey, c, n, dl);
        try account.executeBatch(c, n, dl, s) {
            paidValid += amount;
            okExecutions++;
            _track(amount);
            delete lastCalls;
            lastCalls.push(c[0]);
            (lastNonce, lastDeadline, lastSig, haveLast) = (n, dl, s, true);
        } catch {}
    }

    function forgedSend(uint256 amount, bool otherKeyOrJunk, bytes32 junk) external {
        amount = bound(amount, 1, 2 ether);
        PQAuth.Call[] memory c = new PQAuth.Call[](1);
        c[0] = PQAuth.Call(sink, amount, "");
        uint256 n = account.nonce();
        uint256 dl = block.timestamp + 1 hours;
        bytes memory s;
        if (otherKeyOrJunk) {
            s = _sig(otherKey, c, n, dl);
        } else {
            s = new bytes(4627);
            assembly {
                mstore(add(s, 32), junk)
            }
        }
        try account.executeBatch(c, n, dl, s) {
            forgedSuccesses++;
        } catch {}
    }

    function replay() external {
        if (!haveLast) return;
        try account.executeBatch(lastCalls, lastNonce, lastDeadline, lastSig) {
            replaySuccesses++;
        } catch {}
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 2 days));
    }
}

contract LifeboatInvariants is LifeboatBase {
    Handler handler;
    uint256 initialBalance;
    uint256 constant CAP = 5 ether;

    function setUp() public override {
        super.setUp();
        vm.deal(address(account), 1_000 ether);
        run(selfCall(abi.encodeCall(LifeboatAccount.setLimit, (address(0), uint128(CAP)))));
        initialBalance = address(account).balance;
        handler = new Handler(account, verifier, ownerKey, otherKey, CAP);
        // start the limit window ghost aligned with the account's (no spend yet)
        targetContract(address(handler));
    }

    /// 1. Funds leave only through valid PQ-signed actions.
    function invariant_fundsLeaveOnlyWithValidSignature() public view {
        assertEq(address(account).balance, initialBalance - handler.paidValid());
        assertEq(handler.forgedSuccesses(), 0);
    }

    /// 2. A nonce is never accepted twice.
    function invariant_nonceNeverReused() public view {
        assertEq(handler.replaySuccesses(), 0);
        assertEq(account.nonce(), 1 + handler.okExecutions()); // 1 = the setLimit in setUp
    }

    /// 3. Spend inside one window never exceeds the limit.
    function invariant_windowSpendWithinLimit() public view {
        (uint128 cap, uint128 spent,) = account.limits(address(0));
        assertEq(cap, CAP);
        assertLe(spent, cap);
        assertLe(handler.windowSpent(), CAP);
    }
}
