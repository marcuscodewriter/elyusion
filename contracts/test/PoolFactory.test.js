const { expect } = require('chai');
const { ethers } = require('hardhat');
const S = require('./helpers/shielded');

describe('ElyusionPoolFactory', function () {
  this.timeout(600000);
  let owner, alice, bob, stranger, treasury;
  let factory, router, hasher, verifier;

  before(async () => {
    await S.init();
    [owner, alice, bob, stranger, treasury] = await ethers.getSigners();
    hasher = await S.deployPoseidon(owner);
    verifier = await (await ethers.getContractFactory('TransactionVerifier')).deploy();
    const whype = await (await ethers.getContractFactory('MockWHYPE')).deploy();
    const v2f = await (await ethers.getContractFactory('MockV2Factory')).deploy();
    const v2 = await (await ethers.getContractFactory('MockV2Router')).deploy(await v2f.getAddress(), await whype.getAddress());
    factory = await (await ethers.getContractFactory('ElyusionPoolFactory')).deploy(await verifier.getAddress(), await hasher.getAddress(), S.LEVELS, 25, treasury.address, owner.address);
    router = await (await ethers.getContractFactory('ElyusionPrivateSwapRouter')).deploy(await v2.getAddress(), owner.address);
    await router.setRegistry(await factory.getAddress());
    await factory.setRouter(await router.getAddress());
  });

  it('lets anyone open the pool for any ERC-20, with no deposit limit', async () => {
    const token = await (await ethers.getContractFactory('MockERC20')).deploy('Random Coin', 'RND', 18);
    const tokenAddr = await token.getAddress();
    expect(await factory.poolFor(tokenAddr)).to.equal(ethers.ZeroAddress);

    const tx = await factory.connect(stranger).createPool(tokenAddr);
    const receipt = await tx.wait();
    console.log('      createPool gas:', receipt.gasUsed.toString());
    const poolAddr = await factory.poolFor(tokenAddr);
    await expect(tx).to.emit(factory, 'PoolCreated').withArgs(tokenAddr, poolAddr, 0);

    const pool = await ethers.getContractAt('ElyusionShieldedPool', poolAddr);
    expect(await pool.token()).to.equal(tokenAddr);
    expect(await pool.depositLimit()).to.equal(ethers.MaxUint256);
    expect(await pool.owner()).to.equal(owner.address);
    expect(await pool.feeRecipient()).to.equal(treasury.address);
    expect(await pool.protocolFeeBps()).to.equal(25n);
    expect(await pool.allowedCallTargets(await router.getAddress())).to.equal(true);
    expect(await router.isPool(poolAddr)).to.equal(true);
    expect(await factory.isPool(poolAddr)).to.equal(true);
    expect(await factory.poolCount()).to.equal(1n);
    expect(await factory.listPools(0, 10)).to.deep.equal([poolAddr]);
    expect(await pool.getLastRoot()).to.equal(new S.MerkleTree().root);
  });

  it('opens the native HYPE pool and rejects duplicates and non-contracts', async () => {
    await factory.createPool(ethers.ZeroAddress);
    const hype = await factory.poolFor(ethers.ZeroAddress);
    expect(hype).to.not.equal(ethers.ZeroAddress);
    await expect(factory.createPool(ethers.ZeroAddress)).to.be.revertedWith('pool exists');
    await expect(factory.createPool(stranger.address)).to.be.revertedWith('not a contract');
  });

  it('accepts a very large deposit and withdraws it (no limit)', async () => {
    const token = await (await ethers.getContractFactory('MockERC20')).deploy('Whale Coin', 'WHL', 18);
    await factory.createPool(await token.getAddress());
    const pool = await ethers.getContractAt('ElyusionShieldedPool', await factory.poolFor(await token.getAddress()));
    const big = ethers.parseUnits('1000000000000', 18); // one trillion tokens
    await token.mint(alice.address, big);
    await token.connect(alice).approve(await pool.getAddress(), big);

    const tree = new S.MerkleTree();
    const note = new S.Utxo({ amount: big, index: 0 });
    let p = await S.prove({ tree, outputs: [note], ext: { recipient: ethers.ZeroAddress, extAmount: big } });
    await pool.connect(alice).transact(p.args, p.extData);
    tree.insert(p.outputs[0].commitment, p.outputs[1].commitment);
    expect(await token.balanceOf(await pool.getAddress())).to.equal(big);

    p = await S.prove({ tree, inputs: [note], ext: { recipient: bob.address, extAmount: -big } });
    await pool.connect(stranger).transact(p.args, p.extData);
    expect(await token.balanceOf(bob.address)).to.equal(big - (big * 25n) / 10_000n);
  });

  it('only the owner can change the router or the defaults', async () => {
    await expect(factory.connect(stranger).setRouter(stranger.address)).to.be.revertedWithCustomError(factory, 'OwnableUnauthorizedAccount');
    await expect(factory.connect(stranger).setDefaults(10, stranger.address)).to.be.revertedWithCustomError(factory, 'OwnableUnauthorizedAccount');
    await expect(factory.setDefaults(101, treasury.address)).to.be.revertedWith('fee too high');
  });

  it('the router does not trust pools it does not know', async () => {
    expect(await router.isPool(stranger.address)).to.equal(false);
  });
});
