// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

/// @notice The one function modules need from `LifeboatFactory`.
interface ILifeboatRegistry {
    /// @notice Whether `account` is a Lifeboat account created by the factory.
    function isLifeboat(address account) external view returns (bool);
}

/// @title PQEscrow
/// @notice Two-party escrow with an optional arbitrator, where every party is a Lifeboat account.
/// @dev A Lifeboat account calls this contract only through `execute`/`executeBatch`, which require the
/// owner's ML-DSA-87 signature checked by `pqcVerify`. So `msg.sender` being a Lifeboat account means the
/// right post-quantum signature authorised the call; this contract holds no signature logic of its own and
/// cannot move funds for anyone who did not authorise it. Immutable, no admin, no fees.
contract PQEscrow {
    enum Status {
        None,
        Funded,
        Released,
        Refunded
    }

    struct Deal {
        address depositor;
        address beneficiary;
        address arbitrator; // address(0) = none
        uint128 amount;
        uint64 deadline; // after this the depositor may reclaim
        Status status;
    }

    /// @notice The factory whose accounts may take part.
    ILifeboatRegistry public immutable registry;
    /// @notice Number of deals created; ids are 0-based.
    uint256 public dealCount;
    mapping(uint256 id => Deal) public deals;

    uint256 private _locked = 1;

    event Created(
        uint256 indexed id,
        address indexed depositor,
        address indexed beneficiary,
        address arbitrator,
        uint256 amount,
        uint64 deadline
    );
    event Released(uint256 indexed id, address indexed by);
    event Refunded(uint256 indexed id, address indexed by);

    error NotLifeboat(address who);
    error BadDeal();
    error NotFunded();
    error NotAllowed();
    error TransferFailed();
    error Reentrancy();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(ILifeboatRegistry registry_) {
        registry = registry_;
    }

    /// @notice Opens a deal funded with `msg.value`. The caller is the depositor and must be a Lifeboat account.
    /// @param beneficiary Lifeboat account paid on release.
    /// @param arbitrator Optional Lifeboat account that may release or refund (`address(0)` for none).
    /// @param deadline Timestamp after which the depositor may reclaim the funds on their own.
    /// @return id The new deal id.
    function create(address beneficiary, address arbitrator, uint64 deadline) external payable returns (uint256 id) {
        if (!registry.isLifeboat(msg.sender)) revert NotLifeboat(msg.sender);
        if (!registry.isLifeboat(beneficiary)) revert NotLifeboat(beneficiary);
        if (arbitrator != address(0) && !registry.isLifeboat(arbitrator)) revert NotLifeboat(arbitrator);
        if (
            msg.value == 0 || msg.value > type(uint128).max || deadline <= block.timestamp || beneficiary == msg.sender
                || arbitrator == msg.sender || arbitrator == beneficiary
        ) revert BadDeal();
        id = dealCount++;
        // casting to uint128 is safe: msg.value <= type(uint128).max was checked above
        // forge-lint: disable-next-line(unsafe-typecast)
        deals[id] = Deal(msg.sender, beneficiary, arbitrator, uint128(msg.value), deadline, Status.Funded);
        emit Created(id, msg.sender, beneficiary, arbitrator, msg.value, deadline);
    }

    /// @notice Pays the beneficiary. Callable by the depositor or the arbitrator.
    function release(uint256 id) external nonReentrant {
        Deal storage d = deals[id];
        if (d.status != Status.Funded) revert NotFunded();
        if (msg.sender != d.depositor && msg.sender != d.arbitrator) revert NotAllowed();
        d.status = Status.Released;
        emit Released(id, msg.sender);
        _pay(d.beneficiary, d.amount);
    }

    /// @notice Returns the funds to the depositor. Callable by the beneficiary or the arbitrator at any time,
    /// and by the depositor once the deadline has passed.
    function refund(uint256 id) external nonReentrant {
        Deal storage d = deals[id];
        if (d.status != Status.Funded) revert NotFunded();
        bool ok = msg.sender == d.beneficiary || msg.sender == d.arbitrator
            || (msg.sender == d.depositor && block.timestamp >= d.deadline);
        if (!ok) revert NotAllowed();
        d.status = Status.Refunded;
        emit Refunded(id, msg.sender);
        _pay(d.depositor, d.amount);
    }

    function _pay(address to, uint256 amount) private {
        (bool sent,) = to.call{value: amount}("");
        if (!sent) revert TransferFailed();
    }
}
