// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {ILifeboatRegistry} from "./PQEscrow.sol";

/// @title PQDao
/// @notice A small treasury whose members are Lifeboat accounts. Proposals are voted on by the members'
/// accounts and executed by anyone once the vote has passed.
/// @dev Each member votes by calling `vote` from its Lifeboat account, so every vote carries that owner's
/// ML-DSA-87 signature verified on chain by `pqcVerify` (via the account); this contract holds no signature
/// logic. Membership, quorum and voting period are fixed at deployment: no admin and no way to change them.
contract PQDao {
    struct Proposal {
        address target;
        uint256 value;
        bytes data;
        uint64 end;
        uint32 yes;
        uint32 no;
        bool executed;
    }

    /// @notice Lifeboat accounts that may propose and vote.
    address[] public members;
    mapping(address => bool) public isMember;
    /// @notice Minimum yes votes for a proposal to pass.
    uint32 public immutable quorum;
    /// @notice Seconds a proposal stays open.
    uint64 public immutable votingPeriod;

    uint256 public proposalCount;
    mapping(uint256 id => Proposal) public proposals;
    mapping(uint256 id => mapping(address member => bool)) public voted;

    uint256 private _locked = 1;

    event Funded(address indexed from, uint256 amount);
    event Proposed(uint256 indexed id, address indexed proposer, address target, uint256 value, bytes data, uint64 end);
    event Voted(uint256 indexed id, address indexed member, bool support);
    event Executed(uint256 indexed id, bytes result);

    error NotLifeboat(address who);
    error BadConfig();
    error NotMember();
    error Closed();
    error StillOpen();
    error AlreadyVoted();
    error NotPassed();
    error AlreadyExecuted();
    error CallFailed(bytes reason);
    error Reentrancy();

    constructor(ILifeboatRegistry registry, address[] memory members_, uint32 quorum_, uint64 votingPeriod_) {
        uint256 n = members_.length;
        if (n == 0 || quorum_ == 0 || quorum_ > n || votingPeriod_ < 1 minutes || votingPeriod_ > 30 days) {
            revert BadConfig();
        }
        for (uint256 i = 0; i < n; ++i) {
            address m = members_[i];
            if (!registry.isLifeboat(m)) revert NotLifeboat(m);
            if (isMember[m]) revert BadConfig();
            isMember[m] = true;
            members.push(m);
        }
        quorum = quorum_;
        votingPeriod = votingPeriod_;
    }

    receive() external payable {
        emit Funded(msg.sender, msg.value);
    }

    /// @notice Number of members.
    function memberCount() external view returns (uint256) {
        return members.length;
    }

    /// @notice Opens a proposal to call `target` with `value` and `data` from the treasury. Members only.
    function propose(address target, uint256 value, bytes calldata data) external returns (uint256 id) {
        if (!isMember[msg.sender]) revert NotMember();
        if (target == address(this)) revert BadConfig();
        id = proposalCount++;
        uint64 end = uint64(block.timestamp) + votingPeriod;
        proposals[id] = Proposal(target, value, data, end, 0, 0, false);
        emit Proposed(id, msg.sender, target, value, data, end);
    }

    /// @notice Casts the calling member's single vote on a proposal.
    function vote(uint256 id, bool support) external {
        if (!isMember[msg.sender]) revert NotMember();
        Proposal storage p = proposals[id];
        if (p.end == 0 || block.timestamp >= p.end) revert Closed();
        if (voted[id][msg.sender]) revert AlreadyVoted();
        voted[id][msg.sender] = true;
        if (support) ++p.yes;
        else ++p.no;
        emit Voted(id, msg.sender, support);
    }

    /// @notice Executes a passed proposal after voting ends: yes votes reach the quorum and exceed no votes.
    function execute(uint256 id) external returns (bytes memory result) {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        Proposal storage p = proposals[id];
        if (p.end == 0) revert Closed();
        if (block.timestamp < p.end) revert StillOpen();
        if (p.executed) revert AlreadyExecuted();
        if (p.yes < quorum || p.yes <= p.no) revert NotPassed();
        p.executed = true;
        (bool ok, bytes memory ret) = p.target.call{value: p.value}(p.data);
        if (!ok) revert CallFailed(ret);
        emit Executed(id, ret);
        _locked = 1;
        return ret;
    }
}
