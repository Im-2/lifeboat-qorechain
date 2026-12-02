// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {LifeboatFactory} from "../contracts/LifeboatFactory.sol";

/// Deploys the LifeboatFactory to qorechain-diana. The deployer needs a registered
/// ML-DSA-87 key and a live EVM window (npm run lb -- window deployer ...).
///   forge script script/Deploy.s.sol --rpc-url diana --broadcast \
///     --keystore %USERPROFILE%/.lifeboat/deployer --password-file %USERPROFILE%/.lifeboat/password.txt
/// then: npm run lb -- record-deploy
contract Deploy is Script {
    function run() external {
        require(block.chainid == 9800, "diana only");
        vm.startBroadcast();
        LifeboatFactory factory = new LifeboatFactory();
        vm.stopBroadcast();
        console.log("LifeboatFactory", address(factory));
    }
}
