// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IUniswapV2Router02} from "./interfaces/IUniswapV2.sol";

interface IFeePool {
    function token() external view returns (address);
    function collectProtocolFees() external;
}

/**
 * @title ElyusionFeeSettler
 * @notice Fee recipient of every shielded pool and of private-swap surplus. Whatever it receives is
 *         swapped to native HYPE through the Elysium Uniswap V2 router and forwarded to the treasury,
 *         so the treasury only ever holds HYPE.
 *
 *  Settling is restricted to keepers (the relayer) and the owner because the caller picks the minimum
 *  output. A token without liquidity simply stays here until the owner sweeps it.
 */
contract ElyusionFeeSettler is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IUniswapV2Router02 public immutable v2Router;
    address public immutable whype;
    address public treasury;
    mapping(address => bool) public keepers;

    event Settled(address indexed token, uint256 amountIn, uint256 hypeOut);
    event Forwarded(address indexed treasury, uint256 amount);
    event TreasuryUpdated(address treasury);
    event KeeperUpdated(address indexed keeper, bool allowed);

    modifier onlyKeeper() {
        require(keepers[msg.sender] || msg.sender == owner(), "not keeper");
        _;
    }

    constructor(address _v2Router, address _treasury, address _owner) Ownable(_owner) {
        require(_treasury != address(0), "zero treasury");
        v2Router = IUniswapV2Router02(_v2Router);
        whype = IUniswapV2Router02(_v2Router).WETH();
        treasury = _treasury;
    }

    receive() external payable {}

    /// @notice Pulls the pool's accrued protocol fees, swaps the pool token to HYPE and forwards all HYPE.
    function settlePool(address pool, address[] calldata path, uint256 minOut) external onlyKeeper nonReentrant returns (uint256) {
        IFeePool(pool).collectProtocolFees();
        return _settle(IFeePool(pool).token(), path, minOut);
    }

    /// @notice Swaps this contract's whole balance of `token` to HYPE (skip with address(0)) and forwards all HYPE.
    function settle(address token, address[] calldata path, uint256 minOut) external onlyKeeper nonReentrant returns (uint256) {
        return _settle(token, path, minOut);
    }

    function setTreasury(address _treasury) external onlyOwner {
        require(_treasury != address(0), "zero treasury");
        treasury = _treasury;
        emit TreasuryUpdated(_treasury);
    }

    function setKeeper(address keeper, bool allowed) external onlyOwner {
        keepers[keeper] = allowed;
        emit KeeperUpdated(keeper, allowed);
    }

    /// @notice Escape hatch for tokens that cannot be swapped (no pair, transfer restrictions).
    function sweep(address token, address to, uint256 amount) external onlyOwner {
        IERC20(token).safeTransfer(to, amount);
    }

    function _settle(address token, address[] calldata path, uint256 minOut) internal returns (uint256 out) {
        if (token != address(0) && token != whype) {
            uint256 bal = IERC20(token).balanceOf(address(this));
            if (bal > 0) {
                require(path.length >= 2 && path[0] == token && path[path.length - 1] == whype, "bad path");
                IERC20(token).forceApprove(address(v2Router), bal);
                uint256[] memory amounts = v2Router.swapExactTokensForETH(bal, minOut, path, address(this), block.timestamp);
                IERC20(token).forceApprove(address(v2Router), 0);
                out = amounts[amounts.length - 1];
                emit Settled(token, bal, out);
            }
        } else if (token == whype) {
            uint256 bal = IERC20(whype).balanceOf(address(this));
            if (bal > 0) {
                (bool unwrapped, ) = whype.call(abi.encodeWithSignature("withdraw(uint256)", bal));
                require(unwrapped, "unwrap failed");
                out = bal;
                emit Settled(token, bal, bal);
            }
        }
        uint256 native = address(this).balance;
        if (native > 0) {
            (bool ok, ) = treasury.call{value: native}("");
            require(ok, "forward failed");
            emit Forwarded(treasury, native);
        }
    }
}
