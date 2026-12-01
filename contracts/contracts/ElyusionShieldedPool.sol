// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IShieldedPool} from "./interfaces/IShieldedPool.sol";

interface IHasher {
    function poseidon(uint256[2] calldata inputs) external pure returns (uint256);
}

interface ITransactionVerifier {
    function verifyProof(
        uint256[2] calldata a,
        uint256[2][2] calldata b,
        uint256[2] calldata c,
        uint256[7] calldata input
    ) external view returns (bool);
}

/**
 * @title ElyusionShieldedPool
 * @notice A UTXO-style shielded pool (2 inputs / 2 outputs, Groth16 over BN254, Poseidon Merkle tree).
 *         One pool instance holds exactly one asset: native HYPE (`token == address(0)`) or a single ERC-20.
 *
 *         A single `transact` call can shield (deposit), privately transfer, or unshield (withdraw):
 *           extAmount > 0  -> deposit `extAmount` into the pool
 *           extAmount < 0  -> withdraw `-extAmount` to `recipient`
 *           extAmount == 0 -> private transfer between shielded accounts
 *
 *         Amounts, owners and the link between inputs and outputs are hidden inside the proof. What stays
 *         public: deposit / withdraw amounts, the recipient of a withdrawal, nullifiers and new commitments.
 */
contract ElyusionShieldedPool is IShieldedPool, ReentrancyGuard, Ownable {
    using SafeERC20 for IERC20;

    uint256 public constant FIELD_SIZE =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;
    uint256 public constant ZERO_VALUE = uint256(keccak256("elyusion")) % FIELD_SIZE;
    uint256 public constant MAX_EXT_AMOUNT = 2 ** 248;
    uint256 public constant MAX_FEE = 2 ** 248;
    uint32 public constant ROOT_HISTORY_SIZE = 100;
    uint256 public constant MAX_PROTOCOL_FEE_BPS = 100; // 1%

    address public immutable override token;
    ITransactionVerifier public immutable verifier;
    IHasher public immutable hasher;
    uint32 public immutable levels;

    // --- incremental Merkle tree state ---
    uint256[] public zeros; // zeros[i] = hash of an empty subtree of height i
    mapping(uint256 => uint256) public filledSubtrees;
    mapping(uint256 => uint256) public roots;
    uint32 public currentRootIndex;
    uint32 public nextIndex;

    mapping(uint256 => bool) public nullifierHashes;

    // --- configuration ---
    uint256 public depositLimit;
    bool public depositsPaused;
    uint256 public protocolFeeBps; // charged on withdrawals only
    address public feeRecipient;
    uint256 public accruedProtocolFees;
    mapping(address => bool) public allowedCallTargets; // e.g. the private swap router

    event NewCommitment(uint256 commitment, uint256 index, bytes encryptedOutput);
    event NewNullifier(uint256 nullifier);
    event Withdrawal(address indexed recipient, uint256 amount, uint256 protocolFee, address relayer, uint256 relayerFee);
    event Deposit(address indexed depositor, uint256 amount);
    event DepositLimitUpdated(uint256 limit);
    event DepositsPaused(bool paused);
    event ProtocolFeeUpdated(uint256 bps, address recipient);
    event CallTargetUpdated(address indexed target, bool allowed);

    constructor(
        address _verifier,
        address _hasher,
        address _token,
        uint32 _levels,
        uint256 _depositLimit,
        uint256 _protocolFeeBps,
        address _feeRecipient,
        address _owner
    ) Ownable(_owner) {
        require(_levels > 0 && _levels <= 32, "bad levels");
        require(_protocolFeeBps <= MAX_PROTOCOL_FEE_BPS, "fee too high");
        require(_feeRecipient != address(0), "zero fee recipient");
        verifier = ITransactionVerifier(_verifier);
        hasher = IHasher(_hasher);
        token = _token;
        levels = _levels;
        depositLimit = _depositLimit;
        protocolFeeBps = _protocolFeeBps;
        feeRecipient = _feeRecipient;

        uint256 z = ZERO_VALUE;
        zeros.push(z);
        for (uint32 i = 1; i <= _levels; i++) {
            z = _hash(z, z);
            zeros.push(z);
        }
        roots[0] = zeros[_levels];
    }

    // ------------------------------------------------------------------
    // Core
    // ------------------------------------------------------------------

    function transact(Proof calldata args, ExtData calldata extData) external payable override nonReentrant {
        if (extData.extAmount > 0) {
            require(!depositsPaused, "deposits paused");
            require(uint256(extData.extAmount) <= depositLimit, "deposit limit");
        }
        require(isKnownRoot(args.root), "unknown root");
        require(!nullifierHashes[args.inputNullifiers[0]] && !nullifierHashes[args.inputNullifiers[1]], "spent");
        require(args.inputNullifiers[0] != args.inputNullifiers[1], "duplicate nullifier");
        require(args.extDataHash == uint256(keccak256(abi.encode(extData))) % FIELD_SIZE, "bad ext data hash");
        require(args.publicAmount == calculatePublicAmount(extData.extAmount, extData.fee), "bad public amount");
        require(
            verifier.verifyProof(
                args.a,
                args.b,
                args.c,
                [
                    args.root,
                    args.publicAmount,
                    args.extDataHash,
                    args.inputNullifiers[0],
                    args.inputNullifiers[1],
                    args.outputCommitments[0],
                    args.outputCommitments[1]
                ]
            ),
            "invalid proof"
        );

        nullifierHashes[args.inputNullifiers[0]] = true;
        nullifierHashes[args.inputNullifiers[1]] = true;

        // Insert outputs before any external call (checks-effects-interactions).
        uint32 index = _insert(args.outputCommitments[0], args.outputCommitments[1]);
        emit NewCommitment(args.outputCommitments[0], index, extData.encryptedOutput1);
        emit NewCommitment(args.outputCommitments[1], index + 1, extData.encryptedOutput2);
        emit NewNullifier(args.inputNullifiers[0]);
        emit NewNullifier(args.inputNullifiers[1]);

        if (extData.extAmount > 0) {
            uint256 amount = uint256(extData.extAmount);
            if (token == address(0)) {
                require(msg.value == amount, "bad msg.value");
            } else {
                require(msg.value == 0, "unexpected msg.value");
                uint256 balBefore = IERC20(token).balanceOf(address(this));
                IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
                require(IERC20(token).balanceOf(address(this)) - balBefore == amount, "fee-on-transfer unsupported");
            }
            emit Deposit(msg.sender, amount);
        } else {
            require(msg.value == 0, "unexpected msg.value");
        }

        if (extData.extAmount < 0) {
            require(extData.recipient != address(0), "zero recipient");
            uint256 gross = uint256(-extData.extAmount);
            uint256 protocolFee = (gross * protocolFeeBps) / 10_000;
            accruedProtocolFees += protocolFee;
            _pay(extData.recipient, gross - protocolFee);
            emit Withdrawal(extData.recipient, gross - protocolFee, protocolFee, extData.relayer, extData.fee);

            if (extData.data.length > 0) {
                require(allowedCallTargets[extData.recipient], "call target not allowed");
                (bool ok, bytes memory ret) = extData.recipient.call(extData.data);
                if (!ok) {
                    assembly {
                        revert(add(ret, 32), mload(ret))
                    }
                }
            }
        }

        if (extData.fee > 0) {
            require(extData.relayer != address(0), "zero relayer");
            _pay(extData.relayer, extData.fee);
        }
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    function calculatePublicAmount(int256 extAmount, uint256 fee) public pure returns (uint256) {
        require(fee < MAX_FEE, "invalid fee");
        require(extAmount > -int256(MAX_EXT_AMOUNT) && extAmount < int256(MAX_EXT_AMOUNT), "invalid ext amount");
        int256 publicAmount = extAmount - int256(fee);
        return publicAmount >= 0 ? uint256(publicAmount) : FIELD_SIZE - uint256(-publicAmount);
    }

    function isKnownRoot(uint256 root) public view returns (bool) {
        if (root == 0) return false;
        uint32 i = currentRootIndex;
        do {
            if (root == roots[i]) return true;
            if (i == 0) i = ROOT_HISTORY_SIZE;
            i--;
        } while (i != currentRootIndex);
        return false;
    }

    function getLastRoot() external view returns (uint256) {
        return roots[currentRootIndex];
    }

    function isSpent(uint256 nullifier) external view returns (bool) {
        return nullifierHashes[nullifier];
    }

    function isSpentArray(uint256[] calldata nullifiers) external view returns (bool[] memory spent) {
        spent = new bool[](nullifiers.length);
        for (uint256 i = 0; i < nullifiers.length; i++) {
            spent[i] = nullifierHashes[nullifiers[i]];
        }
    }

    function zeroAt(uint256 level) external view returns (uint256) {
        return zeros[level];
    }

    // ------------------------------------------------------------------
    // Admin
    // ------------------------------------------------------------------

    function setDepositLimit(uint256 limit) external onlyOwner {
        depositLimit = limit;
        emit DepositLimitUpdated(limit);
    }

    /// @notice Pausing only blocks new deposits. Users can always withdraw.
    function setDepositsPaused(bool paused) external onlyOwner {
        depositsPaused = paused;
        emit DepositsPaused(paused);
    }

    function setProtocolFee(uint256 bps, address recipient) external onlyOwner {
        require(bps <= MAX_PROTOCOL_FEE_BPS, "fee too high");
        require(recipient != address(0), "zero recipient");
        protocolFeeBps = bps;
        feeRecipient = recipient;
        emit ProtocolFeeUpdated(bps, recipient);
    }

    function setAllowedCallTarget(address target, bool allowed) external onlyOwner {
        allowedCallTargets[target] = allowed;
        emit CallTargetUpdated(target, allowed);
    }

    function collectProtocolFees() external {
        uint256 amount = accruedProtocolFees;
        accruedProtocolFees = 0;
        if (amount > 0) _pay(feeRecipient, amount);
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    function _pay(address to, uint256 amount) internal {
        if (amount == 0) return;
        if (token == address(0)) {
            (bool ok, ) = to.call{value: amount}("");
            require(ok, "native transfer failed");
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }

    function _hash(uint256 l, uint256 r) internal view returns (uint256) {
        return hasher.poseidon([l, r]);
    }

    /// @dev Inserts two leaves at once (positions `nextIndex` and `nextIndex + 1`).
    function _insert(uint256 leaf1, uint256 leaf2) internal returns (uint32 index) {
        uint32 _nextIndex = nextIndex;
        require(uint256(_nextIndex) < 2 ** uint256(levels), "tree full");
        uint32 currentIndex = _nextIndex / 2;
        uint256 currentLevelHash = _hash(leaf1, leaf2);
        uint256 left;
        uint256 right;

        for (uint32 i = 1; i < levels; i++) {
            if (currentIndex % 2 == 0) {
                left = currentLevelHash;
                right = zeros[i];
                filledSubtrees[i] = currentLevelHash;
            } else {
                left = filledSubtrees[i];
                right = currentLevelHash;
            }
            currentLevelHash = _hash(left, right);
            currentIndex /= 2;
        }

        uint32 newRootIndex = (currentRootIndex + 1) % ROOT_HISTORY_SIZE;
        currentRootIndex = newRootIndex;
        roots[newRootIndex] = currentLevelHash;
        nextIndex = _nextIndex + 2;
        return _nextIndex;
    }
}
