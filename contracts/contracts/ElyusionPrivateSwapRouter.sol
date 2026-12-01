// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IShieldedPool} from "./interfaces/IShieldedPool.sol";
import {IUniswapV2Router02} from "./interfaces/IUniswapV2.sol";

interface IPoolRegistry {
    function isPool(address pool) external view returns (bool);
}

/**
 * @title ElyusionPrivateSwapRouter
 * @notice Swaps one shielded asset for another without linking the two.
 *
 *  Flow (a single transaction, usually sent by a relayer):
 *   1. Pool A `transact` withdraws to this router and calls `onShieldedWithdraw(encodedParams)`.
 *      The parameters are part of the proof's ext-data hash, so a relayer cannot alter them.
 *   2. The router swaps through the Uniswap V2 router deployed on Elysium.
 *   3. The router deposits the proceeds into pool B using a proof the user generated in advance
 *      (the deposit amount in that proof is the minimum acceptable output).
 *   4. Any surplus above the minimum goes to `surplusTo`, or to `feeSink` when that is zero.
 */
contract ElyusionPrivateSwapRouter is ReentrancyGuard, Ownable {
    using SafeERC20 for IERC20;

    struct SwapParams {
        address[] path;
        address surplusTo;
        uint256 deadline;
        address poolOut;
        IShieldedPool.Proof proofOut;
        IShieldedPool.ExtData extOut;
    }

    IUniswapV2Router02 public immutable v2Router;
    address public immutable whype;
    /// @notice Pools allow-listed by hand (in addition to every pool created by `registry`).
    mapping(address => bool) public allowedPools;
    /// @notice Pool factory whose pools are all trusted by this router (zero = none).
    IPoolRegistry public registry;
    /// @notice Receives swap surplus when the user did not name a recipient (the fee settler). Zero = owner.
    address public feeSink;

    event PoolUpdated(address indexed pool, bool allowed);
    event RegistryUpdated(address registry);
    event FeeSinkUpdated(address feeSink);
    event PrivateSwap(address indexed poolIn, address indexed poolOut, uint256 amountIn, uint256 amountOut, uint256 deposited);

    constructor(address _v2Router, address _owner) Ownable(_owner) {
        v2Router = IUniswapV2Router02(_v2Router);
        whype = IUniswapV2Router02(_v2Router).WETH();
    }

    receive() external payable {}

    function setPool(address pool, bool allowed) external onlyOwner {
        allowedPools[pool] = allowed;
        emit PoolUpdated(pool, allowed);
    }

    function setRegistry(address _registry) external onlyOwner {
        registry = IPoolRegistry(_registry);
        emit RegistryUpdated(_registry);
    }

    function setFeeSink(address _feeSink) external onlyOwner {
        feeSink = _feeSink;
        emit FeeSinkUpdated(_feeSink);
    }

    function isPool(address pool) public view returns (bool) {
        return allowedPools[pool] || (address(registry) != address(0) && registry.isPool(pool));
    }

    /// @dev Only callable by an allow-listed pool in the middle of its own `transact`.
    function onShieldedWithdraw(bytes calldata encoded) external nonReentrant {
        require(isPool(msg.sender), "caller not pool");
        SwapParams memory p = abi.decode(encoded, (SwapParams));
        require(isPool(p.poolOut) && p.poolOut != msg.sender, "bad output pool");
        require(p.deadline >= block.timestamp, "expired");
        require(p.extOut.extAmount > 0, "output must deposit");

        address tokenIn = IShieldedPool(msg.sender).token();
        address tokenOut = IShieldedPool(p.poolOut).token();
        require(tokenIn != tokenOut, "same asset");
        require(p.path.length >= 2, "bad path");
        require(p.path[0] == (tokenIn == address(0) ? whype : tokenIn), "bad path start");
        require(p.path[p.path.length - 1] == (tokenOut == address(0) ? whype : tokenOut), "bad path end");

        uint256 amountIn = tokenIn == address(0) ? address(this).balance : IERC20(tokenIn).balanceOf(address(this));
        uint256 deposit = uint256(p.extOut.extAmount);

        uint256[] memory amounts;
        if (tokenIn == address(0)) {
            amounts = v2Router.swapExactETHForTokens{value: amountIn}(deposit, p.path, address(this), p.deadline);
        } else {
            IERC20(tokenIn).forceApprove(address(v2Router), amountIn);
            if (tokenOut == address(0)) {
                amounts = v2Router.swapExactTokensForETH(amountIn, deposit, p.path, address(this), p.deadline);
            } else {
                amounts = v2Router.swapExactTokensForTokens(amountIn, deposit, p.path, address(this), p.deadline);
            }
            IERC20(tokenIn).forceApprove(address(v2Router), 0);
        }
        uint256 amountOut = amounts[amounts.length - 1];
        require(amountOut >= deposit, "insufficient output");

        // Deposit into the output pool.
        if (tokenOut == address(0)) {
            IShieldedPool(p.poolOut).transact{value: deposit}(p.proofOut, p.extOut);
        } else {
            IERC20(tokenOut).forceApprove(p.poolOut, deposit);
            IShieldedPool(p.poolOut).transact(p.proofOut, p.extOut);
            IERC20(tokenOut).forceApprove(p.poolOut, 0);
        }

        uint256 surplus = amountOut - deposit;
        if (surplus > 0) {
            address to = p.surplusTo != address(0) ? p.surplusTo : feeSink != address(0) ? feeSink : owner();
            if (tokenOut == address(0)) {
                (bool ok, ) = to.call{value: surplus}("");
                require(ok, "surplus transfer failed");
            } else {
                IERC20(tokenOut).safeTransfer(to, surplus);
            }
        }

        emit PrivateSwap(msg.sender, p.poolOut, amountIn, amountOut, deposit);
    }
}
