require('dotenv').config({ path: '../.env' });
require('dotenv').config();
require('@nomicfoundation/hardhat-toolbox');

// ---------------------------------------------------------------------------
// Network configuration. Everything is overridable from the root `.env` file:
//   DEPLOYER_PRIVATE_KEY, ELYSIUM_RPC_URL, ELYSIUM_TESTNET_RPC_URL, ...
// ---------------------------------------------------------------------------
const accounts = process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [];

const ELYSIUM_RPC = process.env.ELYSIUM_RPC_URL || 'https://rpc.elysium.kinetiq.xyz';
const ELYSIUM_TESTNET_RPC = process.env.ELYSIUM_TESTNET_RPC_URL || 'https://testnet-rpc.elysium.kinetiq.xyz';
const EXPLORER = process.env.ELYSIUM_EXPLORER_URL || 'https://elysium.kinetiq.xyz';

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: '0.8.24',
    settings: {
      optimizer: { enabled: true, runs: 200 },
      // Elysium is an Arbitrum Nitro (Orbit) chain; "paris" avoids any dependency on newer opcodes.
      evmVersion: 'paris',
      viaIR: false,
    },
  },
  networks: {
    hardhat: {
      allowUnlimitedContractSize: false,
      ...(process.env.FORK_ELYSIUM
        ? { forking: { url: ELYSIUM_RPC }, chainId: 99901 }
        : {}),
    },
    elysium: { url: ELYSIUM_RPC, chainId: 99901, accounts },
    elysiumTestnet: { url: ELYSIUM_TESTNET_RPC, chainId: 99801, accounts },
  },
  etherscan: {
    // Elysium's explorer is Blockscout, which accepts any API key string.
    apiKey: { elysium: 'blockscout', elysiumTestnet: 'blockscout' },
    customChains: [
      {
        network: 'elysium',
        chainId: 99901,
        urls: { apiURL: `${EXPLORER}/api`, browserURL: EXPLORER },
      },
      {
        network: 'elysiumTestnet',
        chainId: 99801,
        urls: { apiURL: `${process.env.ELYSIUM_TESTNET_EXPLORER_URL || 'https://testnet.elysium.kinetiq.xyz'}/api`, browserURL: process.env.ELYSIUM_TESTNET_EXPLORER_URL || 'https://testnet.elysium.kinetiq.xyz' },
      },
    ],
  },
  sourcify: { enabled: false },
  mocha: { timeout: 600000 },
};
