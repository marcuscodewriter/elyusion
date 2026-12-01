// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ElyusionShieldedPool} from "./ElyusionShieldedPool.sol";

/**
 * @title ElyusionPoolFactory
 * @notice Permissionless registry of shielded pools. Anyone can open the pool for any ERC-20 (or native HYPE,
 *         `token == address(0)`); there is exactly one pool per asset. Pools are created with no deposit limit.
 *
 *         Every pool shares the same verifier, hasher and tree depth. The pool's admin (fees, deposit pause,
 *         limit) is the factory owner. If a swap router is configured, each new pool is allow-listed to call it.
 */
contract ElyusionPoolFactory is Ownable {
    address public immutable verifier;
    address public immutable hasher;
    uint32 public immutable levels;

    uint256 public protocolFeeBps;
    address public feeRecipient;
    /// @notice Swap router that every new pool allows as a call target (zero = none).
    address public router;

    mapping(address token => address pool) public poolFor;
    mapping(address pool => bool) public isPool;
    address[] private _pools;

    event PoolCreated(address indexed token, address indexed pool, uint256 index);
    event RouterUpdated(address router);
    event DefaultsUpdated(uint256 protocolFeeBps, address feeRecipient);

    constructor(
        address _verifier,
        address _hasher,
        uint32 _levels,
        uint256 _protocolFeeBps,
        address _feeRecipient,
        address _owner
    ) Ownable(_owner) {
        require(_feeRecipient != address(0), "zero fee recipient");
        verifier = _verifier;
        hasher = _hasher;
        levels = _levels;
        protocolFeeBps = _protocolFeeBps;
        feeRecipient = _feeRecipient;
    }

    function poolCount() external view returns (uint256) {
        return _pools.length;
    }

    function pools(uint256 index) external view returns (address) {
        return _pools[index];
    }

    /// @notice Pools in the range [from, from + count), clamped to the end of the list.
    function listPools(uint256 from, uint256 count) external view returns (address[] memory out) {
        uint256 total = _pools.length;
        if (from >= total) return new address[](0);
        uint256 end = from + count > total ? total : from + count;
        out = new address[](end - from);
        for (uint256 i = from; i < end; i++) out[i - from] = _pools[i];
    }

    /// @notice Opens the shielded pool for `token`. Reverts if it already exists.
    function createPool(address token) external returns (address pool) {
        require(poolFor[token] == address(0), "pool exists");
        if (token != address(0)) require(token.code.length > 0, "not a contract");

        ElyusionShieldedPool p = new ElyusionShieldedPool(
            verifier,
            hasher,
            token,
            levels,
            type(uint256).max, // no deposit limit
            protocolFeeBps,
            feeRecipient,
            address(this)
        );
        pool = address(p);
        if (router != address(0)) p.setAllowedCallTarget(router, true);
        p.transferOwnership(owner());

        poolFor[token] = pool;
        isPool[pool] = true;
        _pools.push(pool);
        emit PoolCreated(token, pool, _pools.length - 1);
    }

    function setRouter(address _router) external onlyOwner {
        router = _router;
        emit RouterUpdated(_router);
    }

    /// @notice Fee settings applied to pools created from now on. Existing pools keep their own settings.
    function setDefaults(uint256 bps, address recipient) external onlyOwner {
        require(bps <= 100, "fee too high");
        require(recipient != address(0), "zero recipient");
        protocolFeeBps = bps;
        feeRecipient = recipient;
        emit DefaultsUpdated(bps, recipient);
    }
}
