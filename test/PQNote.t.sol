// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {LifeboatBase} from "./LifeboatBase.t.sol";
import {PQNote} from "../contracts/examples/PQNote.sol";

contract PQNoteTest is LifeboatBase {
    function test_authorSetsNoteOthersCannot() public {
        PQNote n = new PQNote(owner);
        bytes memory good = verifier.mockSign(ownerKey, abi.encodePacked(n.digestFor("hello, Q-Day")));
        vm.prank(relayer);
        n.setNote("hello, Q-Day", good);
        assertEq(n.note(), "hello, Q-Day");
        // replay fails (nonce moved), another key fails
        vm.expectRevert(PQNote.BadSignature.selector);
        n.setNote("hello, Q-Day", good);
        bytes memory other = verifier.mockSign(otherKey, abi.encodePacked(n.digestFor("x")));
        vm.expectRevert(PQNote.BadSignature.selector);
        n.setNote("x", other);
    }
}
