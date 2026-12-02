const { expect } = require('chai');
const { ethers } = require('hardhat');
const S = require('./helpers/shielded');

const E = ethers.parseEther;

const PROOF_TYPE =
  'tuple(uint256[2] a,uint256[2][2] b,uint256[2] c,uint256 root,uint256 publicAmount,uint256 extDataHash,uint256[2] inputNullifiers,uint256[2] outputCommitments)';

describe('ElyusionAggregatorSwapRouter', function () {
  this.timeout(600000);
  let owner, alice, relayer, feeRecipient, sink;
  let hasher, verifier, usdc, whype, v2;

  async function deployPool(token, limit = E('1000000')) {
    const Pool = await ethers.getContractFactory('ElyusionShieldedPool');
    const pool = await Pool.deploy(await verifier.getAddress(), await hasher.getAddress(), token, S.LEVELS, limit, 0, feeRecipient.address, owner.address);
    await pool.waitForDeployment();
    return pool;
  }

  const encodeParams = (p) =>
    ethers.AbiCoder.defaultAbiCoder().encode(
      [`tuple(address target,bytes callData,address surplusTo,uint256 deadline,address poolOut,${PROOF_TYPE} proofOut,${S.EXT_DATA_TYPE} extOut)`],
      [p],
    );

  before(async () => {
    await S.init();
    [owner, alice, relayer, feeRecipient, sink] = await ethers.getSigners();
    hasher = await S.deployPoseidon(owner);
    verifier = await (await ethers.getContractFactory('TransactionVerifier')).deploy();
    usdc = await (await ethers.getContractFactory('MockERC20')).deploy('USD Coin', 'USDC', 6);
    whype = await (await ethers.getContractFactory('MockWHYPE')).deploy();
    const factory = await (await ethers.getContractFactory('MockV2Factory')).deploy();
    v2 = await (await ethers.getContractFactory('MockV2Router')).deploy(await factory.getAddress(), await whype.getAddress());
    await factory.createPair(await usdc.getAddress(), await whype.getAddress());
    const pair = await ethers.getContractAt('MockV2Pair', await factory.getPair(await usdc.getAddress(), await whype.getAddress()));
    await usdc.mint(await pair.getAddress(), 100_000_000_000n);
    await whype.deposit({ value: E('100') });
    await whype.transfer(await pair.getAddress(), E('100'));
    await pair.mint(owner.address);
  });

  async function setup() {
    const poolA = await deployPool(ethers.ZeroAddress);
    const poolB = await deployPool(await usdc.getAddress());
    const router = await (await ethers.getContractFactory('ElyusionAggregatorSwapRouter')).deploy(owner.address, ethers.ZeroAddress, sink.address, [await v2.getAddress()]);
    await router.setPool(await poolA.getAddress(), true);
    await router.setPool(await poolB.getAddress(), true);
    await poolA.setAllowedCallTarget(await router.getAddress(), true);

    const treeA = new S.MerkleTree();
    const noteA = new S.Utxo({ amount: E('2'), index: 0 });
    const p = await S.prove({ tree: treeA, outputs: [noteA], ext: { recipient: ethers.ZeroAddress, extAmount: E('2') } });
    await poolA.connect(alice).transact(p.args, p.extData, { value: E('2') });
    treeA.insert(p.outputs[0].commitment, p.outputs[1].commitment);
    return { poolA, poolB, router, treeA, noteA };
  }

  async function buildSwap({ poolA, poolB, router, treeA, noteA }, { target, minOut, callData }) {
    const treeB = new S.MerkleTree();
    const noteB = new S.Utxo({ amount: minOut, index: 0 });
    const pB = await S.prove({ tree: treeB, outputs: [noteB], ext: { recipient: ethers.ZeroAddress, extAmount: minOut } });
    const latest = await ethers.provider.getBlock('latest');
    const encoded = encodeParams({
      target,
      callData,
      surplusTo: ethers.ZeroAddress,
      deadline: latest.timestamp + 3600,
      poolOut: await poolB.getAddress(),
      proofOut: pB.args,
      extOut: pB.extData,
    });
    const data = router.interface.encodeFunctionData('onShieldedWithdraw', [encoded]);
    const changeA = new S.Utxo({ amount: E('1'), index: 2 });
    const w = await S.prove({
      tree: treeA,
      inputs: [noteA],
      outputs: [changeA],
      ext: { recipient: await router.getAddress(), extAmount: -E('1'), relayer: relayer.address, fee: 0, data },
    });
    return { w, pB, treeB };
  }

  it('swaps through an allow-listed target and re-shields the minimum; surplus goes to the fee sink', async () => {
    const ctx = await setup();
    const latest = await ethers.provider.getBlock('latest');
    const callData = v2.interface.encodeFunctionData('swapExactETHForTokens', [0, [await whype.getAddress(), await usdc.getAddress()], await ctx.router.getAddress(), latest.timestamp + 3600]);
    const minOut = 900_000_000n;
    const { w, pB, treeB } = await buildSwap(ctx, { target: await v2.getAddress(), minOut, callData });

    await expect(ctx.poolA.connect(relayer).transact(w.args, { ...w.extData, data: '0x' })).to.be.revertedWith('bad ext data hash');
    await ctx.poolA.connect(relayer).transact(w.args, w.extData);
    treeB.insert(pB.outputs[0].commitment, pB.outputs[1].commitment);

    expect(await ctx.poolB.getLastRoot()).to.equal(treeB.root);
    expect(await usdc.balanceOf(await ctx.poolB.getAddress())).to.equal(minOut);
    expect(await usdc.balanceOf(sink.address)).to.be.gt(0n);
    expect(await usdc.balanceOf(await ctx.router.getAddress())).to.equal(0n);
    expect(await ethers.provider.getBalance(await ctx.router.getAddress())).to.equal(0n);
  });

  it('rejects targets that are not allow-listed', async () => {
    const ctx = await setup();
    const { w } = await buildSwap(ctx, { target: alice.address, minOut: 1n, callData: '0x' });
    await expect(ctx.poolA.connect(relayer).transact(w.args, w.extData)).to.be.revertedWith('target not allowed');
  });

  it('reverts when the target returns less than the minimum', async () => {
    const ctx = await setup();
    const latest = await ethers.provider.getBlock('latest');
    const callData = v2.interface.encodeFunctionData('swapExactETHForTokens', [0, [await whype.getAddress(), await usdc.getAddress()], await ctx.router.getAddress(), latest.timestamp + 3600]);
    const { w } = await buildSwap(ctx, { target: await v2.getAddress(), minOut: 5_000_000_000n, callData });
    await expect(ctx.poolA.connect(relayer).transact(w.args, w.extData)).to.be.revertedWith('insufficient output');
  });

  it('only pools can call it', async () => {
    const router = await (await ethers.getContractFactory('ElyusionAggregatorSwapRouter')).deploy(owner.address, ethers.ZeroAddress, sink.address, []);
    await expect(router.connect(alice).onShieldedWithdraw('0x')).to.be.revertedWith('caller not pool');
  });
});
