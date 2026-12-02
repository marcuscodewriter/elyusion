// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IShieldedPool} from "./interfaces/IShieldedPool.sol";

interface IPoolRegistryAgg {
    function isPool(address pool) external view returns (bool);
}

/**
 * @title ElyusionAggregatorSwapRouter
 * @notice Private swaps routed through any allow-listed swap contract (a DEX aggregator such as KyberSwap,
 *         or a plain Uniswap V2 router), so every token with on-chain liquidity on Elysium can be swapped.
 *
 *  Flow (a single transaction, usually sent by a relayer):
 *   1. Pool A `transact` withdraws to this router and calls `onShieldedWithdraw(encodedParams)`.
 *      The parameters, including the aggregator calldata, are part of the proof's ext-data hash.
 *   2. The router hands the input to `target` with `callData`. The calldata must send the output back here.
 *   3. The router measures what it received and deposits the minimum (from the user's pre-made proof) into pool B.
 *   4. Anything above the minimum, and any input the target did not use, goes to `surplusTo` / `feeSink`.
 */
contract ElyusionAggregatorSwapRouter is ReentrancyGuard, Ownable {
    using SafeERC20 for IERC20;

    struct SwapParams {
        address target;
        bytes callData;
        address surplusTo;
        uint256 deadline;
        address poolOut;
        IShieldedPool.Proof proofOut;
        IShieldedPool.ExtData extOut;
    }

    mapping(address => bool) public allowedPools;
    mapping(address => bool) public allowedTargets;
    IPoolRegistryAgg public registry;
    address public feeSink;

    event PoolUpdated(address indexed pool, bool allowed);
    event TargetUpdated(address indexed target, bool allowed);
    event RegistryUpdated(address registry);
    event FeeSinkUpdated(address feeSink);
    event PrivateSwap(address indexed poolIn, address indexed poolOut, address indexed target, uint256 amountIn, uint256 amountOut, uint256 deposited);

    constructor(address _owner, address _registry, address _feeSink, address[] memory targets) Ownable(_owner) {
        registry = IPoolRegistryAgg(_registry);
        feeSink = _feeSink;
        for (uint256 i; i < targets.length; i++) {
            allowedTargets[targets[i]] = true;
            emit TargetUpdated(targets[i], true);
        }
    }

    receive() external payable {}

    function setPool(address pool, bool allowed) external onlyOwner {
        allowedPools[pool] = allowed;
        emit PoolUpdated(pool, allowed);
    }

    function setTarget(address target, bool allowed) external onlyOwner {
        allowedTargets[target] = allowed;
        emit TargetUpdated(target, allowed);
    }

    function setRegistry(address _registry) external onlyOwner {
        registry = IPoolRegistryAgg(_registry);
        emit RegistryUpdated(_registry);
    }

    function setFeeSink(address _feeSink) external onlyOwner {
        feeSink = _feeSink;
        emit FeeSinkUpdated(_feeSink);
    }

    function isPool(address pool) public view returns (bool) {
        return allowedPools[pool] || (address(registry) != address(0) && registry.isPool(pool));
    }

    function _balance(address token) internal view returns (uint256) {
        return token == address(0) ? address(this).balance : IERC20(token).balanceOf(address(this));
    }

    function _send(address token, address to, uint256 amount) internal {
        if (amount == 0) return;
        if (token == address(0)) {
            (bool ok, ) = to.call{value: amount}("");
            require(ok, "native transfer failed");
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }

    /// @dev Only callable by an allow-listed pool in the middle of its own `transact`.
    function onShieldedWithdraw(bytes calldata encoded) external nonReentrant {
        require(isPool(msg.sender), "caller not pool");
        SwapParams memory p = abi.decode(encoded, (SwapParams));
        require(allowedTargets[p.target], "target not allowed");
        require(isPool(p.poolOut) && p.poolOut != msg.sender, "bad output pool");
        require(p.deadline >= block.timestamp, "expired");
        require(p.extOut.extAmount > 0, "output must deposit");

        address tokenIn = IShieldedPool(msg.sender).token();
        address tokenOut = IShieldedPool(p.poolOut).token();
        require(tokenIn != tokenOut, "same asset");

        uint256 amountIn = _balance(tokenIn);
        uint256 outBefore = _balance(tokenOut);
        bool ok;
        bytes memory ret;
        if (tokenIn == address(0)) {
            (ok, ret) = p.target.call{value: amountIn}(p.callData);
        } else {
            IERC20(tokenIn).forceApprove(p.target, amountIn);
            (ok, ret) = p.target.call(p.callData);
            IERC20(tokenIn).forceApprove(p.target, 0);
        }
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }

        uint256 amountOut = _balance(tokenOut) - outBefore;
        uint256 deposit = uint256(p.extOut.extAmount);
        require(amountOut >= deposit, "insufficient output");

        if (tokenOut == address(0)) {
            IShieldedPool(p.poolOut).transact{value: deposit}(p.proofOut, p.extOut);
        } else {
            IERC20(tokenOut).forceApprove(p.poolOut, deposit);
            IShieldedPool(p.poolOut).transact(p.proofOut, p.extOut);
            IERC20(tokenOut).forceApprove(p.poolOut, 0);
        }

        address to = p.surplusTo != address(0) ? p.surplusTo : feeSink != address(0) ? feeSink : owner();
        _send(tokenOut, to, amountOut - deposit);
        _send(tokenIn, to, _balance(tokenIn));

        emit PrivateSwap(msg.sender, p.poolOut, p.target, amountIn, amountOut, deposit);
    }
}
