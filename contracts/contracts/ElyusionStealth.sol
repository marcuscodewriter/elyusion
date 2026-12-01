// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title ElyusionStealth
 * @notice ERC-5564 style stealth address announcer combined with an ERC-6538 style key registry.
 *
 *  Scheme 1 (secp256k1 with view tags) is used for stealth addresses.
 *  Scheme 4097 (0x1001) is used to publish an Elyusion shielded-pool address (shielded public key + encryption key).
 */
contract ElyusionStealth is ReentrancyGuard {
    using SafeERC20 for IERC20;

    event Announcement(
        uint256 indexed schemeId,
        address indexed stealthAddress,
        address indexed caller,
        bytes ephemeralPubKey,
        bytes metadata
    );
    event KeyRegistered(address indexed registrant, uint256 indexed schemeId, bytes key);

    mapping(address => mapping(uint256 => bytes)) public registered;

    function announce(uint256 schemeId, address stealthAddress, bytes calldata ephemeralPubKey, bytes calldata metadata)
        external
    {
        emit Announcement(schemeId, stealthAddress, msg.sender, ephemeralPubKey, metadata);
    }

    /// @notice Send native HYPE to a stealth address and announce it atomically.
    function sendNative(address stealthAddress, bytes calldata ephemeralPubKey, bytes calldata metadata)
        external
        payable
        nonReentrant
    {
        require(msg.value > 0 && stealthAddress != address(0), "bad transfer");
        (bool ok, ) = stealthAddress.call{value: msg.value}("");
        require(ok, "transfer failed");
        emit Announcement(1, stealthAddress, msg.sender, ephemeralPubKey, metadata);
    }

    /// @notice Send an ERC-20 to a stealth address and announce it atomically. Requires prior approval.
    function sendERC20(
        IERC20 token,
        address stealthAddress,
        uint256 amount,
        bytes calldata ephemeralPubKey,
        bytes calldata metadata
    ) external nonReentrant {
        require(amount > 0 && stealthAddress != address(0), "bad transfer");
        token.safeTransferFrom(msg.sender, stealthAddress, amount);
        emit Announcement(1, stealthAddress, msg.sender, ephemeralPubKey, metadata);
    }

    function registerKey(uint256 schemeId, bytes calldata key) external {
        registered[msg.sender][schemeId] = key;
        emit KeyRegistered(msg.sender, schemeId, key);
    }
}
