// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {PQAuth} from "./PQAuth.sol";

/// @title LifeboatAccount
/// @notice A smart account whose every outgoing action needs an ML-DSA-87 signature,
/// checked on chain by QoreChain's `pqcVerify` precompile. A stolen secp256k1 key
/// cannot move anything held here.
/// @dev Immutable, no admin, no ECDSA path. Authority comes only from the owner's
/// registered ML-DSA-87 key, pinned by hash at creation: the account reads the key
/// from `pqcKeyStatus(owner)` on every action and refuses it unless its hash still
/// matches, so a change in the chain's key registry can never silently move control.
/// Anyone may relay a signed action. Policy (daily limits, allowlist) is changed
/// only by PQ-signed calls to the account itself, and each change bumps
/// `policyVersion`, which invalidates every signature made under the old policy.
contract LifeboatAccount {
    /// @notice Per-token rolling daily spend limit. `cap == 0` means no limit.
    struct Limit {
        uint128 cap;
        uint128 spent;
        uint64 windowStart;
    }

    /// @notice Length of a limit window.
    uint256 public constant LIMIT_WINDOW = 1 days;

    bytes4 private constant ERC20_TRANSFER = 0xa9059cbb; // transfer(address,uint256)
    bytes4 private constant ERC20_APPROVE = 0x095ea7b3; // approve(address,uint256)

    /// @notice The QoreChain account whose registered ML-DSA-87 key controls this account.
    address public immutable owner;
    /// @notice keccak256 of the owner's ML-DSA-87 public key at creation.
    bytes32 public immutable keyHash;
    /// @notice The factory that deployed this account.
    address public immutable factory;
    /// @notice The `pqcVerify` precompile this account calls (0x..0a01). Held as an immutable so the
    /// full address is visible in the deployed runtime code.
    address public immutable pqcVerifyPrecompile = PQAuth.PQC_VERIFY;
    /// @notice The `pqcKeyStatus` precompile this account calls (0x..0a02).
    address public immutable pqcKeyStatusPrecompile = PQAuth.PQC_KEY_STATUS;

    /// @notice Next nonce an action must carry. Increases by one per executed action.
    uint256 public nonce;
    /// @notice Bumped by every policy change; part of the signed digest.
    uint256 public policyVersion;
    /// @notice Whether outgoing calls are restricted to `allowed` targets.
    bool public allowlistEnabled;
    /// @notice Targets allowed while the allowlist is on.
    mapping(address target => bool) public allowed;
    /// @notice Daily limits by token; `address(0)` is native QOR.
    mapping(address token => Limit) public limits;

    uint256 private _locked = 1;

    /// @notice Emitted for every call an authorised action performs.
    event ActionExecuted(bytes32 indexed digest, address indexed target, uint256 value, uint256 nonce);
    /// @notice Emitted when the account receives native QOR.
    event Deposited(address indexed from, uint256 amount);
    /// @notice Emitted when a policy setting changes.
    event PolicyChanged(uint256 indexed policyVersion);
    /// @notice Emitted when a daily limit is set.
    event LimitSet(address indexed token, uint256 cap);
    /// @notice Emitted when the allowlist is switched on or off.
    event AllowlistToggled(bool enabled);
    /// @notice Emitted when a target is added to or removed from the allowlist.
    event TargetAllowed(address indexed target, bool allowed);

    error Reentrancy();
    error OnlySelf();
    error EmptyBatch();
    error Expired();
    error BadNonce(uint256 expected, uint256 got);
    error KeyChanged();
    error BadSignature();
    error TargetNotAllowed(address target);
    error TokenCallNotAllowed(address token, bytes4 selector);
    error LimitExceeded(address token, uint256 requested, uint256 available);
    error CallFailed(uint256 index, bytes reason);

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    modifier onlySelf() {
        if (msg.sender != address(this)) revert OnlySelf();
        _;
    }

    /// @notice Creates an account for `owner_`, pinning the hash of its registered ML-DSA-87 key.
    /// @dev Reverts unless `owner_` has a registered, possession-proven ML-DSA-87 key.
    /// @param owner_ The QoreChain account (0x form) whose PQ key will control this account.
    constructor(address owner_) payable {
        owner = owner_;
        keyHash = keccak256(PQAuth.registeredKey(owner_));
        factory = msg.sender;
        if (msg.value > 0) emit Deposited(msg.sender, msg.value);
    }

    /// @notice Accepts native QOR deposits.
    receive() external payable {
        emit Deposited(msg.sender, msg.value);
    }

    // ------------------------------------------------------------------ execution

    /// @notice Executes one call authorised by the owner's ML-DSA-87 signature.
    /// @param c The call (target, value, data).
    /// @param nonce_ Must equal `nonce`.
    /// @param deadline Last timestamp at which the signature is valid.
    /// @param pqSig ML-DSA-87 signature (4627 bytes) over `digest([c], nonce_, deadline)`.
    /// @return result The call's return data.
    function execute(PQAuth.Call calldata c, uint256 nonce_, uint256 deadline, bytes calldata pqSig)
        external
        payable
        nonReentrant
        returns (bytes memory result)
    {
        bytes32[] memory hashes = new bytes32[](1);
        hashes[0] = PQAuth.hashCall(c);
        bytes32 d = _authorise(hashes, nonce_, deadline, pqSig);
        result = _call(d, 0, c, nonce_);
    }

    /// @notice Executes a batch of calls atomically under one ML-DSA-87 signature.
    /// @param calls The calls, executed in order; any failure reverts the whole batch.
    /// @param nonce_ Must equal `nonce`.
    /// @param deadline Last timestamp at which the signature is valid.
    /// @param pqSig ML-DSA-87 signature (4627 bytes) over `digest(calls, nonce_, deadline)`.
    /// @return results Each call's return data.
    function executeBatch(PQAuth.Call[] calldata calls, uint256 nonce_, uint256 deadline, bytes calldata pqSig)
        external
        payable
        nonReentrant
        returns (bytes[] memory results)
    {
        if (calls.length == 0) revert EmptyBatch();
        bytes32[] memory hashes = new bytes32[](calls.length);
        for (uint256 i = 0; i < calls.length; ++i) {
            hashes[i] = PQAuth.hashCall(calls[i]);
        }
        bytes32 d = _authorise(hashes, nonce_, deadline, pqSig);
        results = new bytes[](calls.length);
        for (uint256 i = 0; i < calls.length; ++i) {
            results[i] = _call(d, i, calls[i], nonce_);
        }
    }

    /// @notice The EIP-712 digest the owner signs for `calls` at `nonce_` and `deadline`.
    /// @dev Binds chain id, this account's address, the current `policyVersion`, every call field and the nonce.
    function digest(PQAuth.Call[] calldata calls, uint256 nonce_, uint256 deadline) external view returns (bytes32) {
        return PQAuth.batchDigest(address(this), calls, nonce_, deadline, policyVersion);
    }

    /// @notice This account's EIP-712 domain separator.
    function domainSeparator() external view returns (bytes32) {
        return PQAuth.domainSeparator(address(this));
    }

    /// @notice Native QOR or `token` still spendable in the current window, or `type(uint256).max` if unlimited.
    function available(address token) external view returns (uint256) {
        Limit memory l = limits[token];
        if (l.cap == 0) return type(uint256).max;
        if (block.timestamp >= uint256(l.windowStart) + LIMIT_WINDOW) return l.cap;
        return l.cap - l.spent;
    }

    // ------------------------------------------------------------------ policy (PQ-signed self-calls only)

    /// @notice Sets the daily limit for `token` (`address(0)` = QOR). `cap == 0` removes the limit.
    /// @dev Only callable by the account itself, i.e. through a PQ-signed action. Bumps `policyVersion`.
    function setLimit(address token, uint128 cap) external onlySelf {
        Limit storage l = limits[token];
        l.cap = cap;
        if (l.spent > cap) l.spent = cap;
        emit LimitSet(token, cap);
        _bumpPolicy();
    }

    /// @notice Switches the target allowlist on or off.
    /// @dev Only callable by the account itself, i.e. through a PQ-signed action. Bumps `policyVersion`.
    function setAllowlistEnabled(bool enabled) external onlySelf {
        allowlistEnabled = enabled;
        emit AllowlistToggled(enabled);
        _bumpPolicy();
    }

    /// @notice Adds `target` to or removes it from the allowlist.
    /// @dev Only callable by the account itself, i.e. through a PQ-signed action. Bumps `policyVersion`.
    function setAllowed(address target, bool isAllowed) external onlySelf {
        allowed[target] = isAllowed;
        emit TargetAllowed(target, isAllowed);
        _bumpPolicy();
    }

    // ------------------------------------------------------------------ token receivers

    /// @notice ERC-721 receiver hook.
    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    /// @notice ERC-1155 single receiver hook.
    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC1155Received.selector;
    }

    /// @notice ERC-1155 batch receiver hook.
    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return this.onERC1155BatchReceived.selector;
    }

    /// @notice ERC-165: ERC-165, ERC-721 receiver and ERC-1155 receiver.
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x150b7a02 || id == 0x4e2312e0;
    }

    // ------------------------------------------------------------------ internals

    function _authorise(bytes32[] memory hashes, uint256 nonce_, uint256 deadline, bytes calldata pqSig)
        private
        returns (bytes32 d)
    {
        if (block.timestamp > deadline) revert Expired();
        uint256 n = nonce;
        if (nonce_ != n) revert BadNonce(n, nonce_);
        bytes memory pubkey = PQAuth.registeredKey(pqcKeyStatusPrecompile, owner);
        if (keccak256(pubkey) != keyHash) revert KeyChanged();
        d = PQAuth.digestFromCallHashes(address(this), hashes, n, deadline, policyVersion);
        if (!PQAuth.verify(pqcVerifyPrecompile, pubkey, pqSig, d)) revert BadSignature();
        nonce = n + 1; // consumed before any outgoing call
    }

    function _call(bytes32 d, uint256 index, PQAuth.Call calldata c, uint256 n) private returns (bytes memory) {
        _enforcePolicy(c);
        emit ActionExecuted(d, c.target, c.value, n);
        (bool ok, bytes memory ret) = c.target.call{value: c.value}(c.data);
        if (!ok) revert CallFailed(index, ret);
        return ret;
    }

    function _enforcePolicy(PQAuth.Call calldata c) private {
        if (allowlistEnabled && c.target != address(this) && !allowed[c.target]) {
            revert TargetNotAllowed(c.target);
        }
        if (c.value > 0) _spend(address(0), c.value);
        if (limits[c.target].cap != 0 && c.data.length > 0) {
            bytes4 sel = c.data.length >= 4 ? bytes4(c.data[:4]) : bytes4(0);
            if ((sel != ERC20_TRANSFER && sel != ERC20_APPROVE) || c.data.length < 68) {
                revert TokenCallNotAllowed(c.target, sel);
            }
            (, uint256 amount) = abi.decode(c.data[4:68], (address, uint256));
            _spend(c.target, amount);
        }
    }

    function _spend(address token, uint256 amount) private {
        Limit storage l = limits[token];
        if (l.cap == 0) return;
        if (block.timestamp >= uint256(l.windowStart) + LIMIT_WINDOW) {
            l.windowStart = uint64(block.timestamp);
            l.spent = 0;
        }
        uint256 avail = uint256(l.cap) - l.spent;
        if (amount > avail) revert LimitExceeded(token, amount, avail);
        // casting to uint128 is safe: amount <= avail <= cap, and cap is a uint128
        // forge-lint: disable-next-line(unsafe-typecast)
        l.spent += uint128(amount);
    }

    function _bumpPolicy() private {
        uint256 v = ++policyVersion;
        emit PolicyChanged(v);
    }
}
