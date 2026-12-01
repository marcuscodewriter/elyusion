const { expect } = require('chai');
const { ethers } = require('hardhat');
const S = require('./helpers/shielded');

const E = ethers.parseEther;

describe('ElyusionFeeSettler', function () {
  this.timeout(600000);
  let owner, alice, bob, keeper, stranger, treasury;
  let usdc, whype, v2, settler, factory, router, usdcPool, hypePool;

  before(async () => {
    await S.init();
    [owner, alice, bob, keeper, stranger, treasury] = await ethers.getSigners();
    const hasher = await S.deployPoseidon(owner);
    const verifier = await (await ethers.getContractFactory('TransactionVerifier')).deploy();
    usdc = await (await ethers.getContractFactory('MockERC20')).deploy('USD Coin', 'USDC', 6);
    whype = await (await ethers.getContractFactory('MockWHYPE')).deploy();
    const v2f = await (await ethers.getContractFactory('MockV2Factory')).deploy();
    v2 = await (await ethers.getContractFactory('MockV2Router')).deploy(await v2f.getAddress(), await whype.getAddress());
    await v2f.createPair(await usdc.getAddress(), await whype.getAddress());
    const pair = await ethers.getContractAt('MockV2Pair', await v2f.getPair(await usdc.getAddress(), await whype.getAddress()));
    await usdc.mint(await pair.getAddress(), 100_000_000_000n); // 100k USDC
    await whype.deposit({ value: E('100') });
    await whype.transfer(await pair.getAddress(), E('100'));
    await pair.mint(owner.address);

    settler = await (await ethers.getContractFactory('ElyusionFeeSettler')).deploy(await v2.getAddress(), treasury.address, owner.address);
    await settler.setKeeper(keeper.address, true);
    factory = await (await ethers.getContractFactory('ElyusionPoolFactory')).deploy(await verifier.getAddress(), await hasher.getAddress(), S.LEVELS, 25, await settler.getAddress(), owner.address);
    router = await (await ethers.getContractFactory('ElyusionPrivateSwapRouter')).deploy(await v2.getAddress(), owner.address);
    await router.setRegistry(await factory.getAddress());
    await router.setFeeSink(await settler.getAddress());
    await factory.setRouter(await router.getAddress());
    await factory.createPool(await usdc.getAddress());
    await factory.createPool(ethers.ZeroAddress);
    usdcPool = await ethers.getContractAt('ElyusionShieldedPool', await factory.poolFor(await usdc.getAddress()));
    hypePool = await ethers.getContractAt('ElyusionShieldedPool', await factory.poolFor(ethers.ZeroAddress));
  });

  it('swaps USDC protocol fees to HYPE and forwards them to the treasury', async () => {
    const amount = 1_000_000_000n; // 1,000 USDC
    await usdc.mint(alice.address, amount);
    await usdc.connect(alice).approve(await usdcPool.getAddress(), amount);
    const tree = new S.MerkleTree();
    const note = new S.Utxo({ amount, index: 0 });
    let p = await S.prove({ tree, outputs: [note], ext: { recipient: ethers.ZeroAddress, extAmount: amount } });
    await usdcPool.connect(alice).transact(p.args, p.extData);
    tree.insert(p.outputs[0].commitment, p.outputs[1].commitment);
    p = await S.prove({ tree, inputs: [note], ext: { recipient: bob.address, extAmount: -amount } });
    await usdcPool.connect(stranger).transact(p.args, p.extData);

    const fee = (amount * 25n) / 10_000n;
    expect(await usdcPool.accruedProtocolFees()).to.equal(fee);
    const path = [await usdc.getAddress(), await whype.getAddress()];
    const [, quote] = await v2.getAmountsOut(fee, path);

    await expect(settler.connect(stranger).settlePool(await usdcPool.getAddress(), path, 0)).to.be.revertedWith('not keeper');
    const before = await ethers.provider.getBalance(treasury.address);
    await expect(settler.connect(keeper).settlePool(await usdcPool.getAddress(), path, quote))
      .to.emit(settler, 'Settled')
      .withArgs(await usdc.getAddress(), fee, quote);
    expect((await ethers.provider.getBalance(treasury.address)) - before).to.equal(quote);
    expect(await usdc.balanceOf(await settler.getAddress())).to.equal(0n);
    expect(await usdcPool.accruedProtocolFees()).to.equal(0n);
  });

  it('forwards HYPE pool fees as-is', async () => {
    const tree = new S.MerkleTree();
    const note = new S.Utxo({ amount: E('4'), index: 0 });
    let p = await S.prove({ tree, outputs: [note], ext: { recipient: ethers.ZeroAddress, extAmount: E('4') } });
    await hypePool.connect(alice).transact(p.args, p.extData, { value: E('4') });
    tree.insert(p.outputs[0].commitment, p.outputs[1].commitment);
    p = await S.prove({ tree, inputs: [note], ext: { recipient: bob.address, extAmount: -E('4') } });
    await hypePool.connect(stranger).transact(p.args, p.extData);

    const before = await ethers.provider.getBalance(treasury.address);
    await settler.connect(keeper).settlePool(await hypePool.getAddress(), [], 0);
    expect((await ethers.provider.getBalance(treasury.address)) - before).to.equal((E('4') * 25n) / 10_000n);
  });

  it('enforces the minimum output and the path shape', async () => {
    await usdc.mint(await settler.getAddress(), 5_000_000n);
    const path = [await usdc.getAddress(), await whype.getAddress()];
    await expect(settler.connect(keeper).settle(await usdc.getAddress(), path, E('1000'))).to.be.revertedWith('INSUFFICIENT_OUTPUT_AMOUNT');
    await expect(settler.connect(keeper).settle(await usdc.getAddress(), [await whype.getAddress(), await usdc.getAddress()], 0)).to.be.revertedWith('bad path');
    await settler.connect(keeper).settle(await usdc.getAddress(), path, 0);
    expect(await usdc.balanceOf(await settler.getAddress())).to.equal(0n);
  });

  it('routes swap surplus without a named recipient to the settler', async () => {
    expect(await router.feeSink()).to.equal(await settler.getAddress());
    await expect(router.connect(stranger).setFeeSink(stranger.address)).to.be.revertedWithCustomError(router, 'OwnableUnauthorizedAccount');
  });

  it('lets only the owner sweep, change the treasury or keepers', async () => {
    await usdc.mint(await settler.getAddress(), 7n);
    await expect(settler.connect(keeper).sweep(await usdc.getAddress(), keeper.address, 7n)).to.be.revertedWithCustomError(settler, 'OwnableUnauthorizedAccount');
    await settler.sweep(await usdc.getAddress(), owner.address, 7n);
    await expect(settler.connect(stranger).setTreasury(stranger.address)).to.be.revertedWithCustomError(settler, 'OwnableUnauthorizedAccount');
    await expect(settler.connect(stranger).setKeeper(stranger.address, true)).to.be.revertedWithCustomError(settler, 'OwnableUnauthorizedAccount');
  });
});
