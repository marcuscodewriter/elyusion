const proof = [
  { name: 'a', type: 'uint256[2]' },
  { name: 'b', type: 'uint256[2][2]' },
  { name: 'c', type: 'uint256[2]' },
  { name: 'root', type: 'uint256' },
  { name: 'publicAmount', type: 'uint256' },
  { name: 'extDataHash', type: 'uint256' },
  { name: 'inputNullifiers', type: 'uint256[2]' },
  { name: 'outputCommitments', type: 'uint256[2]' },
];
const extData = [
  { name: 'recipient', type: 'address' },
  { name: 'extAmount', type: 'int256' },
  { name: 'relayer', type: 'address' },
  { name: 'fee', type: 'uint256' },
  { name: 'data', type: 'bytes' },
  { name: 'encryptedOutput1', type: 'bytes' },
  { name: 'encryptedOutput2', type: 'bytes' },
];

export const poolAbi = [
  {
    type: 'function',
    name: 'transact',
    stateMutability: 'payable',
    inputs: [
      { name: 'args', type: 'tuple', components: proof },
      { name: 'extData', type: 'tuple', components: extData },
    ],
    outputs: [],
  },
  {
    type: 'event',
    name: 'NewCommitment',
    inputs: [
      { name: 'commitment', type: 'uint256', indexed: false },
      { name: 'index', type: 'uint256', indexed: false },
      { name: 'encryptedOutput', type: 'bytes', indexed: false },
    ],
  },
];

export const poolTokenAbi = [{ type: 'function', name: 'token', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'address' }] }];

export const factoryAbi = [
  { type: 'function', name: 'poolCount', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'isPool', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ name: '', type: 'bool' }] },
  {
    type: 'function',
    name: 'listPools',
    stateMutability: 'view',
    inputs: [
      { name: 'from', type: 'uint256' },
      { name: 'count', type: 'uint256' },
    ],
    outputs: [{ name: 'out', type: 'address[]' }],
  },
];

export const poolEventsAbi = [
  {
    type: 'event',
    name: 'Withdrawal',
    inputs: [
      { name: 'recipient', type: 'address', indexed: true },
      { name: 'amount', type: 'uint256', indexed: false },
      { name: 'protocolFee', type: 'uint256', indexed: false },
      { name: 'relayer', type: 'address', indexed: false },
      { name: 'relayerFee', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'Deposit',
    inputs: [
      { name: 'depositor', type: 'address', indexed: true },
      { name: 'amount', type: 'uint256', indexed: false },
    ],
  },
];

export const poolFeeAbi = [{ type: 'function', name: 'accruedProtocolFees', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] }];

export const settlerAbi = [
  {
    type: 'function',
    name: 'settlePool',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'pool', type: 'address' },
      { name: 'path', type: 'address[]' },
      { name: 'minOut', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  { type: 'function', name: 'keepers', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ name: '', type: 'bool' }] },
];

export const v2RouterAbi = [
  {
    type: 'function',
    name: 'getAmountsOut',
    stateMutability: 'view',
    inputs: [
      { name: 'amountIn', type: 'uint256' },
      { name: 'path', type: 'address[]' },
    ],
    outputs: [{ name: 'amounts', type: 'uint256[]' }],
  },
  {
    type: 'function',
    name: 'swapExactTokensForETH',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'amountIn', type: 'uint256' },
      { name: 'amountOutMin', type: 'uint256' },
      { name: 'path', type: 'address[]' },
      { name: 'to', type: 'address' },
      { name: 'deadline', type: 'uint256' },
    ],
    outputs: [{ name: 'amounts', type: 'uint256[]' }],
  },
];
