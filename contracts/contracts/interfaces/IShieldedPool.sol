// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Shared types and the external surface of an Elyusion shielded pool.
interface IShieldedPool {
    struct Proof {
        uint256[2] a;
        uint256[2][2] b;
        uint256[2] c;
        uint256 root;
        uint256 publicAmount;
        uint256 extDataHash;
        uint256[2] inputNullifiers;
        uint256[2] outputCommitments;
    }

    struct ExtData {
        address recipient; // receives withdrawn funds (or the allow-listed swap router)
        int256 extAmount; // > 0 deposit, < 0 withdraw, 0 private transfer
        address relayer; // receives `fee`
        uint256 fee; // relayer fee, denominated in the pool asset
        bytes data; // optional call executed on `recipient` after paying it (allow-listed targets only)
        bytes encryptedOutput1;
        bytes encryptedOutput2;
    }

    /// @dev address(0) means the pool holds the native gas token (HYPE).
    function token() external view returns (address);

    function transact(Proof calldata args, ExtData calldata extData) external payable;
}
