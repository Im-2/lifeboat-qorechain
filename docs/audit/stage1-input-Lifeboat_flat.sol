// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

// contracts/PQAuth.sol

/// @title PQAuth
/// @notice Fail-closed wrappers around QoreChain's post-quantum precompiles and the
/// EIP-712 digest Lifeboat accounts sign with ML-DSA-87.
/// @dev The precompiles exist only on qorechain-diana and have no EVM code
/// (`extcodesize == 0`), so they are reached with a low-level `staticcall` and the
/// raw return data is validated by hand. Any revert, short or over-long return,
/// non-canonical boolean or malformed ABI layout is treated as "not authorised".
/// ABI verified on chain, see docs/NOTES.md:
///   pqcVerify(bytes pubkey, bytes signature, bytes message) returns (bool)
///   pqcKeyStatus(address) returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)
library PQAuth {
    /// @notice `pqcVerify` precompile (ML-DSA-87 / FIPS 204 signature check).
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    /// @notice `pqcKeyStatus` precompile (the ML-DSA-87 key an account registered on chain).
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;

    /// @notice Algorithm id of ML-DSA-87 (Dilithium-5) in the chain's key registry.
    uint8 internal constant ALG_ML_DSA_87 = 1;
    /// @notice ML-DSA-87 public key length in bytes.
    uint256 internal constant PUBKEY_LENGTH = 2592;
    /// @notice ML-DSA-87 signature length in bytes.
    uint256 internal constant SIGNATURE_LENGTH = 4627;

    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 internal constant CALL_TYPEHASH = keccak256("Call(address target,uint256 value,bytes data)");
    bytes32 internal constant BATCH_TYPEHASH = keccak256(
        "Batch(Call[] calls,uint256 nonce,uint256 deadline,uint256 policyVersion)Call(address target,uint256 value,bytes data)"
    );
    bytes32 internal constant NAME_HASH = keccak256("Lifeboat");
    bytes32 internal constant VERSION_HASH = keccak256("1");

    /// @notice One outgoing call of a Lifeboat action.
    struct Call {
        address target;
        uint256 value;
        bytes data;
    }

    /// @notice The key-status precompile call failed or returned data that is not the documented layout.
    error KeyStatusUnavailable();
    /// @notice The account has no ML-DSA-87 key registered on chain.
    error KeyNotRegistered();
    /// @notice The registered key was never proven by a proof of possession.
    error KeyNotProven();
    /// @notice The registered key is not an ML-DSA-87 key of the expected length.
    error WrongKeyAlgorithm();

    /// @notice Read and validate `account`'s registered ML-DSA-87 public key.
    /// @dev Reverts unless the key is registered, possession-proven, ML-DSA-87 and 2592 bytes.
    function registeredKey(address account) internal view returns (bytes memory pubkey) {
        return registeredKey(PQC_KEY_STATUS, account);
    }

    /// @notice `registeredKey` against an explicit key-status precompile address.
    function registeredKey(address keyStatusPrecompile, address account) internal view returns (bytes memory pubkey) {
        (bool ok, bytes memory ret) =
            keyStatusPrecompile.staticcall(abi.encodeWithSelector(bytes4(keccak256("pqcKeyStatus(address)")), account));
        if (!ok) revert KeyStatusUnavailable();
        bool registered;
        uint8 alg;
        bool proven;
        (registered, alg, pubkey, proven) = _decodeKeyStatus(ret);
        if (!registered || pubkey.length == 0) revert KeyNotRegistered();
        if (!proven) revert KeyNotProven();
        if (alg != ALG_ML_DSA_87 || pubkey.length != PUBKEY_LENGTH) revert WrongKeyAlgorithm();
    }

    /// @notice Strict decoder for `(bool, uint8, bytes, bool)`; reverts with `KeyStatusUnavailable` on any deviation.
    function _decodeKeyStatus(bytes memory ret)
        private
        pure
        returns (bool registered, uint8 alg, bytes memory pubkey, bool proven)
    {
        // head: 4 words, then the bytes length word
        if (ret.length < 160) revert KeyStatusUnavailable();
        uint256 w0;
        uint256 w1;
        uint256 off;
        uint256 w3;
        assembly ("memory-safe") {
            w0 := mload(add(ret, 32))
            w1 := mload(add(ret, 64))
            off := mload(add(ret, 96))
            w3 := mload(add(ret, 128))
        }
        if (w0 > 1 || w3 > 1 || w1 > type(uint8).max || off != 128) revert KeyStatusUnavailable();
        uint256 len;
        assembly ("memory-safe") {
            len := mload(add(ret, 160))
        }
        uint256 padded = (len + 31) & ~uint256(31);
        if (len > ret.length || ret.length != 160 + padded) revert KeyStatusUnavailable();
        pubkey = new bytes(len);
        for (uint256 i = 0; i < len; i += 32) {
            assembly ("memory-safe") {
                mstore(add(add(pubkey, 32), i), mload(add(add(ret, 192), i)))
            }
        }
        // the copy may write past `len` into padding of `pubkey`'s last word only; restore exact length
        assembly ("memory-safe") {
            mstore(pubkey, len)
        }
        registered = w0 == 1;
        // casting to uint8 is safe: w1 <= type(uint8).max was checked above
        // forge-lint: disable-next-line(unsafe-typecast)
        alg = uint8(w1);
        proven = w3 == 1;
    }

    /// @notice True only if `pqcVerify` succeeded and returned exactly one canonical `true` word.
    /// @dev A revert, empty return, wrong length or any value other than 1 is `false` (fail closed).
    function verify(bytes memory pubkey, bytes calldata signature, bytes32 digest) internal view returns (bool) {
        return verify(PQC_VERIFY, pubkey, signature, digest);
    }

    /// @notice `verify` against an explicit verify precompile address.
    function verify(address verifyPrecompile, bytes memory pubkey, bytes calldata signature, bytes32 digest)
        internal
        view
        returns (bool)
    {
        if (signature.length != SIGNATURE_LENGTH) return false;
        (bool ok, bytes memory ret) = verifyPrecompile.staticcall(
            abi.encodeWithSelector(
                bytes4(keccak256("pqcVerify(bytes,bytes,bytes)")), pubkey, signature, abi.encodePacked(digest)
            )
        );
        if (!ok || ret.length != 32) return false;
        return abi.decode(ret, (uint256)) == 1;
    }

    /// @notice EIP-712 domain separator for a Lifeboat contract.
    function domainSeparator(address verifyingContract) internal view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, block.chainid, verifyingContract));
    }

    /// @notice EIP-712 struct hash of one call.
    function hashCall(Call calldata c) internal pure returns (bytes32) {
        return keccak256(abi.encode(CALL_TYPEHASH, c.target, c.value, keccak256(c.data)));
    }

    /// @notice The digest an owner signs with ML-DSA-87 for a batch of calls.
    /// @dev `"\x19\x01" || domainSeparator || keccak256(BATCH_TYPEHASH, keccak256(callHashes), nonce, deadline, policyVersion)`.
    function batchDigest(
        address verifyingContract,
        Call[] calldata calls,
        uint256 nonce,
        uint256 deadline,
        uint256 policyVersion
    ) internal view returns (bytes32) {
        bytes32[] memory hashes = new bytes32[](calls.length);
        for (uint256 i = 0; i < calls.length; ++i) {
            hashes[i] = hashCall(calls[i]);
        }
        return digestFromCallHashes(verifyingContract, hashes, nonce, deadline, policyVersion);
    }

    /// @notice Same as `batchDigest`, from precomputed call struct hashes.
    function digestFromCallHashes(
        address verifyingContract,
        bytes32[] memory hashes,
        uint256 nonce,
        uint256 deadline,
        uint256 policyVersion
    ) internal view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(BATCH_TYPEHASH, keccak256(abi.encodePacked(hashes)), nonce, deadline, policyVersion)
        );
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(verifyingContract), structHash));
    }
}

// contracts/modules/PQEscrow.sol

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

// contracts/LifeboatAccount.sol

/// @title LifeboatAccount
/// @notice A smart account whose every outgoing action needs an ML-DSA-87 signature,
/// checked on chain by QoreChain's `pqcVerify` precompile. A stolen secp256k1 key
/// cannot move anything held here.
/// @dev No admin, no proxy, no ECDSA path. Authority comes only from the owner's
/// registered ML-DSA-87 key, pinned by hash: the account reads the key from
/// `pqcKeyStatus(owner)` on every action and refuses it unless its hash matches, so a
/// change in the chain's key registry can never silently move control. The owner and
/// the pinned hash change only through (a) a rotation proven by both the old and the
/// new key, or (b) a recovery signed by k of n guardians, each followed by
/// `securityDelay` during which the current key can cancel.
/// Policy (limits, allowlist, timelock threshold, guardians, delay) changes only by
/// PQ-signed calls to the account itself, and each change bumps `policyVersion`,
/// invalidating every signature and queued transfer made under the old policy.
contract LifeboatAccount {
    // ------------------------------------------------------------------ types & constants

    /// @notice Per-token rolling daily spend limit. `cap == 0` means no limit.
    struct Limit {
        uint128 cap;
        uint128 spent;
        uint64 windowStart;
    }

    /// @notice A pending change of the controlling key (rotation or recovery).
    struct KeyChange {
        address newOwner;
        bytes32 newKeyHash;
        uint64 eta; // 0 = proposed but not yet proven by the new key (rotation only)
    }

    /// @notice A large transfer waiting out the timelock.
    struct Queued {
        uint64 eta;
        uint192 policyVersion;
    }

    uint256 public constant LIMIT_WINDOW = 1 days;
    uint64 public constant MIN_DELAY = 1 minutes;
    uint64 public constant MAX_DELAY = 30 days;
    uint256 public constant MAX_GUARDIANS = 8;

    bytes4 private constant ERC20_TRANSFER = 0xa9059cbb; // transfer(address,uint256)
    bytes4 private constant ERC20_APPROVE = 0x095ea7b3; // approve(address,uint256)

    bytes32 internal constant ROTATION_TYPEHASH =
        keccak256("Rotation(address newOwner,bytes32 newKeyHash,uint256 policyVersion)");
    bytes32 internal constant RECOVERY_TYPEHASH =
        keccak256("Recovery(address newOwner,bytes32 newKeyHash,uint256 recoveryNonce)");

    /// @notice The factory that deployed this account.
    address public immutable factory;
    /// @notice The `pqcVerify` precompile this account calls (0x..0a01). Held as an immutable so the
    /// full address is visible in the deployed runtime code.
    address public immutable pqcVerifyPrecompile = PQAuth.PQC_VERIFY;
    /// @notice The `pqcKeyStatus` precompile this account calls (0x..0a02).
    address public immutable pqcKeyStatusPrecompile = PQAuth.PQC_KEY_STATUS;

    // ------------------------------------------------------------------ state

    /// @notice The QoreChain account whose registered ML-DSA-87 key controls this account.
    address public owner;
    /// @notice keccak256 of the owner's ML-DSA-87 public key, pinned.
    bytes32 public keyHash;
    /// @notice Next nonce an action must carry. Increases by one per executed action.
    uint256 public nonce;
    /// @notice Bumped by every policy or key change; part of the signed digest.
    uint256 public policyVersion;
    /// @notice Delay for rotation, recovery and queued large transfers.
    uint64 public securityDelay = 10 minutes;
    /// @notice Whether outgoing calls are restricted to `allowed` targets.
    bool public allowlistEnabled;
    /// @notice Targets allowed while the allowlist is on.
    mapping(address target => bool) public allowed;
    /// @notice Daily limits by token; `address(0)` is native QOR.
    mapping(address token => Limit) public limits;
    /// @notice Per-call amounts above this must go through the timelock queue; 0 = no timelock.
    mapping(address token => uint128) public largeThreshold;
    /// @notice Queued large transfers by id.
    mapping(bytes32 id => Queued) public queued;
    /// @notice Salt for the next queue id.
    uint256 public queueNonce;

    address[] internal _guardians;
    /// @notice Pinned key hash of each guardian (zero if not a guardian).
    mapping(address guardian => bytes32) public guardianKeyHash;
    /// @notice Guardian signatures needed to start a recovery.
    uint8 public guardianThreshold;
    /// @notice Bumped by every recovery start and guardian change; part of the recovery digest.
    uint256 public recoveryNonce;

    /// @notice Pending two-key rotation.
    KeyChange public pendingRotation;
    /// @notice Pending guardian recovery.
    KeyChange public pendingRecovery;

    uint256 private _locked = 1;

    // ------------------------------------------------------------------ events & errors

    event ActionExecuted(bytes32 indexed digest, address indexed target, uint256 value, uint256 nonce);
    event Deposited(address indexed from, uint256 amount);
    event PolicyChanged(uint256 indexed policyVersion);
    event LimitSet(address indexed token, uint256 cap);
    event AllowlistToggled(bool enabled);
    event TargetAllowed(address indexed target, bool allowed);
    event SecurityDelaySet(uint64 delay);
    event LargeThresholdSet(address indexed token, uint256 threshold);
    event TransferQueued(bytes32 indexed id, uint256 queueNonce, uint64 eta, PQAuth.Call[] calls);
    event QueuedCancelled(bytes32 indexed id);
    event QueuedExecuted(bytes32 indexed id);
    event GuardiansSet(address[] guardians, uint8 threshold);
    event RotationProposed(address indexed newOwner, bytes32 newKeyHash);
    event RotationAccepted(address indexed newOwner, uint64 eta);
    event RecoveryStarted(address indexed newOwner, bytes32 newKeyHash, uint64 eta, uint256 guardianBitmap);
    event KeyChangeCancelled(bool recovery);
    event OwnerChanged(address indexed previousOwner, address indexed newOwner, bytes32 newKeyHash, bool viaRecovery);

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
    error NeedsTimelock(address token, uint256 amount, uint256 threshold);
    error CallFailed(uint256 index, bytes reason);
    error BadDelay();
    error NotQueued();
    error TooEarly(uint64 eta);
    error NothingPending();
    error AlreadyAccepted();
    error NewKeyMismatch();
    error BadGuardians();
    error NotEnoughGuardians(uint256 got, uint256 needed);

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
        result = _call(d, 0, c, nonce_, true);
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
            results[i] = _call(d, i, calls[i], nonce_, true);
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

    /// @notice QOR or `token` still spendable in the current window, or `type(uint256).max` if unlimited.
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

    /// @notice Switches the target allowlist on or off. Self-call only; bumps `policyVersion`.
    function setAllowlistEnabled(bool enabled) external onlySelf {
        allowlistEnabled = enabled;
        emit AllowlistToggled(enabled);
        _bumpPolicy();
    }

    /// @notice Adds `target` to or removes it from the allowlist. Self-call only; bumps `policyVersion`.
    function setAllowed(address target, bool isAllowed) external onlySelf {
        allowed[target] = isAllowed;
        emit TargetAllowed(target, isAllowed);
        _bumpPolicy();
    }

    /// @notice Sets the delay used by rotation, recovery and the timelock queue. Self-call only.
    function setSecurityDelay(uint64 delay) external onlySelf {
        if (delay < MIN_DELAY || delay > MAX_DELAY) revert BadDelay();
        securityDelay = delay;
        emit SecurityDelaySet(delay);
        _bumpPolicy();
    }

    /// @notice Calls moving more than `threshold` of `token` (`address(0)` = QOR) must be queued. 0 disables.
    /// @dev Self-call only; bumps `policyVersion`.
    function setLargeThreshold(address token, uint128 threshold) external onlySelf {
        largeThreshold[token] = threshold;
        emit LargeThresholdSet(token, threshold);
        _bumpPolicy();
    }

    /// @notice Sets the guardians (each with a registered, proven ML-DSA-87 key, pinned now) and threshold k.
    /// @dev Self-call only. `guardians_` empty and `k == 0` clears them. Cancels any pending recovery and
    /// bumps `recoveryNonce` and `policyVersion`.
    function setGuardians(address[] calldata guardians_, uint8 k) external onlySelf {
        uint256 n = guardians_.length;
        if (n > MAX_GUARDIANS || k > n || (n > 0 && k == 0)) revert BadGuardians();
        for (uint256 i = 0; i < _guardians.length; ++i) {
            delete guardianKeyHash[_guardians[i]];
        }
        delete _guardians;
        for (uint256 i = 0; i < n; ++i) {
            address g = guardians_[i];
            if (g == address(0) || g == address(this) || guardianKeyHash[g] != bytes32(0)) revert BadGuardians();
            guardianKeyHash[g] = keccak256(PQAuth.registeredKey(pqcKeyStatusPrecompile, g));
            _guardians.push(g);
        }
        guardianThreshold = k;
        ++recoveryNonce;
        delete pendingRecovery;
        emit GuardiansSet(guardians_, k);
        _bumpPolicy();
    }

    /// @notice The current guardians.
    function guardians() external view returns (address[] memory) {
        return _guardians;
    }

    // ------------------------------------------------------------------ timelock queue

    /// @notice Queues calls that exceed the large-transfer threshold. Self-call only (PQ-signed).
    /// @dev They become executable by anyone after `securityDelay`, unless cancelled or the policy changes.
    /// @return id The queue id: keccak256(abi.encode(calls, queueNonce)).
    function queue(PQAuth.Call[] calldata calls) external onlySelf returns (bytes32 id) {
        if (calls.length == 0) revert EmptyBatch();
        uint256 qn = queueNonce++;
        id = keccak256(abi.encode(calls, qn));
        uint64 eta = uint64(block.timestamp) + securityDelay;
        // casting to uint192 is safe: policyVersion counts transactions
        // forge-lint: disable-next-line(unsafe-typecast)
        queued[id] = Queued(eta, uint192(policyVersion));
        emit TransferQueued(id, qn, eta, calls);
    }

    /// @notice Cancels a queued transfer. Self-call only (PQ-signed).
    function cancelQueued(bytes32 id) external onlySelf {
        if (queued[id].eta == 0) revert NotQueued();
        delete queued[id];
        emit QueuedCancelled(id);
    }

    /// @notice Executes a queued transfer after its delay. Anyone may call.
    /// @dev Skips the large-transfer threshold and daily limits (the delay is the control) but keeps the
    /// allowlist. Invalid once the policy (or owner) changed after queuing.
    function executeQueued(PQAuth.Call[] calldata calls, uint256 queueNonce_)
        external
        nonReentrant
        returns (bytes[] memory results)
    {
        bytes32 id = keccak256(abi.encode(calls, queueNonce_));
        Queued memory q = queued[id];
        if (q.eta == 0 || q.policyVersion != policyVersion) revert NotQueued();
        if (block.timestamp < q.eta) revert TooEarly(q.eta);
        delete queued[id];
        emit QueuedExecuted(id);
        results = new bytes[](calls.length);
        for (uint256 i = 0; i < calls.length; ++i) {
            results[i] = _call(id, i, calls[i], queueNonce_, false);
        }
    }

    // ------------------------------------------------------------------ two-key rotation

    /// @notice Step 1 (current key): proposes moving control to `newOwner`'s key with hash `newKeyHash`.
    /// @dev Self-call only (PQ-signed by the current key). `newOwner` may equal `owner` when the key is
    /// rotated in the chain registry; in that case propose first, rotate in the registry, then accept.
    function proposeRotation(address newOwner, bytes32 newKeyHash) external onlySelf {
        if (newOwner == address(0) || newKeyHash == bytes32(0)) revert NewKeyMismatch();
        pendingRotation = KeyChange(newOwner, newKeyHash, 0);
        emit RotationProposed(newOwner, newKeyHash);
    }

    /// @notice Step 2 (new key): the new key proves possession by signing `rotationDigest()`; starts the delay.
    /// @param newKeySig ML-DSA-87 signature by the new key over `rotationDigest()`.
    function acceptRotation(bytes calldata newKeySig) external {
        KeyChange memory p = pendingRotation;
        if (p.newOwner == address(0)) revert NothingPending();
        if (p.eta != 0) revert AlreadyAccepted();
        bytes memory pk = PQAuth.registeredKey(pqcKeyStatusPrecompile, p.newOwner);
        if (keccak256(pk) != p.newKeyHash) revert NewKeyMismatch();
        if (!PQAuth.verify(pqcVerifyPrecompile, pk, newKeySig, rotationDigest())) revert BadSignature();
        uint64 eta = uint64(block.timestamp) + securityDelay;
        pendingRotation.eta = eta;
        emit RotationAccepted(p.newOwner, eta);
    }

    /// @notice Step 3 (anyone): completes an accepted rotation after the delay.
    function finalizeRotation() external {
        KeyChange memory p = pendingRotation;
        if (p.eta == 0) revert NothingPending();
        if (block.timestamp < p.eta) revert TooEarly(p.eta);
        delete pendingRotation;
        _setOwner(p.newOwner, p.newKeyHash, false);
    }

    /// @notice The digest the NEW key signs to accept the pending rotation.
    function rotationDigest() public view returns (bytes32) {
        KeyChange memory p = pendingRotation;
        return _typed(keccak256(abi.encode(ROTATION_TYPEHASH, p.newOwner, p.newKeyHash, policyVersion)));
    }

    // ------------------------------------------------------------------ guardian recovery

    /// @notice The digest each guardian signs to move control to `newOwner` (whose key hash is `newKeyHash`).
    function recoveryDigest(address newOwner, bytes32 newKeyHash) public view returns (bytes32) {
        return _typed(keccak256(abi.encode(RECOVERY_TYPEHASH, newOwner, newKeyHash, recoveryNonce)));
    }

    /// @notice Starts a recovery to `newOwner` with k guardian ML-DSA-87 signatures. Anyone may submit.
    /// @param newOwner The account whose registered, proven key will control this account.
    /// @param guardianIdx Strictly increasing indexes into `guardians()`, at least `guardianThreshold` of them.
    /// @param sigs One ML-DSA-87 signature per index over `recoveryDigest(newOwner, keccak256(newOwner's key))`.
    function startRecovery(address newOwner, uint256[] calldata guardianIdx, bytes[] calldata sigs) external {
        uint256 k = guardianThreshold;
        if (k == 0 || guardianIdx.length != sigs.length) revert BadGuardians();
        if (guardianIdx.length < k) revert NotEnoughGuardians(guardianIdx.length, k);
        bytes32 newKeyHash = keccak256(PQAuth.registeredKey(pqcKeyStatusPrecompile, newOwner));
        bytes32 d = recoveryDigest(newOwner, newKeyHash);
        uint256 bitmap;
        uint256 last;
        for (uint256 i = 0; i < guardianIdx.length; ++i) {
            uint256 idx = guardianIdx[i];
            if (idx >= _guardians.length || (i > 0 && idx <= last)) revert BadGuardians();
            last = idx;
            address g = _guardians[idx];
            bytes memory pk = PQAuth.registeredKey(pqcKeyStatusPrecompile, g);
            if (keccak256(pk) != guardianKeyHash[g]) revert KeyChanged();
            if (!PQAuth.verify(pqcVerifyPrecompile, pk, sigs[i], d)) revert BadSignature();
            // forge-lint: disable-next-line(incorrect-shift)
            bitmap |= 1 << idx; // set bit idx
        }
        ++recoveryNonce; // these signatures are spent
        uint64 eta = uint64(block.timestamp) + securityDelay;
        pendingRecovery = KeyChange(newOwner, newKeyHash, eta);
        emit RecoveryStarted(newOwner, newKeyHash, eta, bitmap);
    }

    /// @notice Completes a recovery after the delay. Anyone may call.
    function finalizeRecovery() external {
        KeyChange memory p = pendingRecovery;
        if (p.eta == 0) revert NothingPending();
        if (block.timestamp < p.eta) revert TooEarly(p.eta);
        delete pendingRecovery;
        delete pendingRotation;
        _setOwner(p.newOwner, p.newKeyHash, true);
    }

    /// @notice Cancels a pending rotation (`recovery == false`) or recovery. Self-call only (current key).
    function cancelKeyChange(bool recovery) external onlySelf {
        if (recovery) {
            if (pendingRecovery.eta == 0) revert NothingPending();
            delete pendingRecovery;
        } else {
            if (pendingRotation.newOwner == address(0)) revert NothingPending();
            delete pendingRotation;
        }
        emit KeyChangeCancelled(recovery);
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

    function _call(bytes32 d, uint256 index, PQAuth.Call calldata c, uint256 n, bool limited)
        private
        returns (bytes memory)
    {
        _enforcePolicy(c, limited);
        emit ActionExecuted(d, c.target, c.value, n);
        (bool ok, bytes memory ret) = c.target.call{value: c.value}(c.data);
        if (!ok) revert CallFailed(index, ret);
        return ret;
    }

    /// @dev `limited` is false for queued transfers: they skip the threshold and daily limits.
    function _enforcePolicy(PQAuth.Call calldata c, bool limited) private {
        if (allowlistEnabled && c.target != address(this) && !allowed[c.target]) {
            revert TargetNotAllowed(c.target);
        }
        if (!limited) return;
        if (c.value > 0) _spend(address(0), c.value);
        if ((limits[c.target].cap != 0 || largeThreshold[c.target] != 0) && c.data.length > 0) {
            bytes4 sel = c.data.length >= 4 ? bytes4(c.data[:4]) : bytes4(0);
            if ((sel != ERC20_TRANSFER && sel != ERC20_APPROVE) || c.data.length < 68) {
                revert TokenCallNotAllowed(c.target, sel);
            }
            (, uint256 amount) = abi.decode(c.data[4:68], (address, uint256));
            _spend(c.target, amount);
        }
    }

    function _spend(address token, uint256 amount) private {
        uint256 big = largeThreshold[token];
        if (big != 0 && amount > big) revert NeedsTimelock(token, amount, big);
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

    function _setOwner(address newOwner, bytes32 newKeyHash, bool viaRecovery) private {
        emit OwnerChanged(owner, newOwner, newKeyHash, viaRecovery);
        owner = newOwner;
        keyHash = newKeyHash;
        ++recoveryNonce;
        _bumpPolicy();
    }

    function _typed(bytes32 structHash) private view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", PQAuth.domainSeparator(address(this)), structHash));
    }

    function _bumpPolicy() private {
        uint256 v = ++policyVersion;
        emit PolicyChanged(v);
    }
}

// contracts/modules/PQDao.sol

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

// contracts/LifeboatFactory.sol

/// @title LifeboatFactory
/// @notice Deterministic (CREATE2) creation of Lifeboat accounts and an owner -> account lookup.
/// @dev Permissionless and immutable. Anyone may create an account for any owner: the
/// account is controlled only by that owner's registered ML-DSA-87 key, so creating it
/// on someone's behalf grants the creator nothing. The account address depends only on
/// the factory, the owner and the salt, so it can be predicted before the key exists.
contract LifeboatFactory {
    /// @notice The `pqcVerify` precompile every account verifies with (0x..0a01).
    address public immutable pqcVerifyPrecompile = PQAuth.PQC_VERIFY;
    /// @notice The `pqcKeyStatus` precompile accounts read owner keys from (0x..0a02).
    address public immutable pqcKeyStatusPrecompile = PQAuth.PQC_KEY_STATUS;

    /// @notice The first account created for each owner.
    mapping(address owner => address account) public accountOf;
    /// @notice Whether an address is a Lifeboat account created by this factory.
    mapping(address account => bool) public isLifeboat;

    /// @notice Emitted when an account is created.
    event AccountCreated(address indexed owner, address indexed account, bytes32 salt, bytes32 keyHash);

    /// @notice Creates a Lifeboat account for `owner` at a deterministic address.
    /// @dev Reverts if `owner` has no registered, proven ML-DSA-87 key, or if the account already exists.
    /// Any QOR sent along is deposited into the new account.
    /// @param owner The QoreChain account (0x form) whose PQ key will control the account.
    /// @param salt Caller-chosen salt; one owner may have several accounts.
    /// @return account The new account's address.
    function createAccount(address owner, bytes32 salt) external payable returns (address account) {
        LifeboatAccount a = new LifeboatAccount{salt: _salt(owner, salt), value: msg.value}(owner);
        account = address(a);
        isLifeboat[account] = true;
        if (accountOf[owner] == address(0)) accountOf[owner] = account;
        emit AccountCreated(owner, account, salt, a.keyHash());
    }

    /// @notice The address `createAccount(owner, salt)` deploys to.
    function predict(address owner, bytes32 salt) external view returns (address) {
        bytes32 h = keccak256(
            abi.encodePacked(
                bytes1(0xff),
                address(this),
                _salt(owner, salt),
                keccak256(abi.encodePacked(type(LifeboatAccount).creationCode, abi.encode(owner)))
            )
        );
        return address(uint160(uint256(h)));
    }

    function _salt(address owner, bytes32 salt) private pure returns (bytes32) {
        return keccak256(abi.encode(owner, salt));
    }
}

