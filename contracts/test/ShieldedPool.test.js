const { expect } = require('chai');
const { ethers } = require('hardhat');
const S = require('./helpers/shielded');

const E = ethers.parseEther;

async function deployPool({ token = ethers.ZeroAddress, hasher, verifier, owner, feeRecipient, feeBps = 0, limit = E('1000') }) {
  const Pool = await ethers.getContractFactory('ElyusionShieldedPool');
  const pool = await Pool.deploy(verifier, hasher, token, S.LEVELS, limit, feeBps, feeRecipient, owner);
  await pool.waitForDeployment();
  return pool;
}

describe('ElyusionShieldedPool', function () {
  this.timeout(600000);
  let owner, alice, bob, relayer, feeRecipient;
  let hasher, verifier;

  before(async () => {
    await S.init();
    [owner, alice, bob, relayer, feeRecipient] = await ethers.getSigners();
    hasher = await S.deployPoseidon(owner);
    verifier = await (await ethers.getContractFactory('TransactionVerifier')).deploy();
  });

  it('on-chain Poseidon matches circomlibjs and the empty root matches the JS tree', async () => {
    expect(await hasher['poseidon(uint256[2])']([1, 2])).to.equal(S.hash([1, 2]));
    const pool = await deployPool({ hasher: await hasher.getAddress(), verifier: await verifier.getAddress(), owner: owner.address, feeRecipient: feeRecipient.address });
    expect(await pool.getLastRoot()).to.equal(new S.MerkleTree().root);
  });

  describe('native HYPE pool: deposit -> transfer -> withdraw', () => {
    let pool, tree;
    const state = {};

    before(async () => {
      pool = await deployPool({
        hasher: await hasher.getAddress(),
        verifier: await verifier.getAddress(),
        owner: owner.address,
        feeRecipient: feeRecipient.address,
      });
      tree = new S.MerkleTree();
    });

    const sync = async (outs) => {
      tree.insert(outs[0].commitment, outs[1].commitment);
      expect(await pool.getLastRoot()).to.equal(tree.root);
    };

    it('shields (deposits) 1 HYPE', async () => {
      const note = new S.Utxo({ amount: E('1'), index: 0 });
      const { args, extData, outputs } = await S.prove({ tree, outputs: [note], ext: { recipient: ethers.ZeroAddress, extAmount: E('1') } });
      await expect(pool.connect(alice).transact(args, extData, { value: E('1') })).to.emit(pool, 'Deposit').withArgs(alice.address, E('1'));
      await sync(outputs);
      state.note = note;
      expect(await ethers.provider.getBalance(await pool.getAddress())).to.equal(E('1'));
    });

    it('rejects a wrong msg.value', async () => {
      const note = new S.Utxo({ amount: E('1') });
      const { args, extData } = await S.prove({ tree, outputs: [note], ext: { recipient: ethers.ZeroAddress, extAmount: E('1') } });
      await expect(pool.connect(alice).transact(args, extData, { value: E('0.5') })).to.be.revertedWith('bad msg.value');
    });

    it('privately transfers between shielded notes', async () => {
      const bobNote = new S.Utxo({ amount: E('0.4'), index: 2 });
      const changeNote = new S.Utxo({ amount: E('0.6'), index: 3 });
      const { args, extData, outputs } = await S.prove({
        tree,
        inputs: [state.note],
        outputs: [bobNote, changeNote],
        ext: { recipient: ethers.ZeroAddress, extAmount: 0 },
      });
      await expect(pool.connect(relayer).transact(args, extData)).to.emit(pool, 'NewCommitment');
      await sync(outputs);
      state.bobNote = bobNote;
      state.changeNote = changeNote;
      expect(await pool.isSpent(state.note.nullifier)).to.equal(true);
    });

    it('rejects replaying a spent note', async () => {
      const { args, extData } = await S.prove({
        tree,
        inputs: [state.note],
        outputs: [new S.Utxo({ amount: E('1') })],
        ext: { recipient: ethers.ZeroAddress, extAmount: 0 },
      });
      await expect(pool.transact(args, extData)).to.be.revertedWith('spent');
    });

    it('withdraws to a recipient with a relayer fee', async () => {
      const change = new S.Utxo({ amount: E('0.09'), index: 4 });
      const withdraw = E('0.3');
      const fee = E('0.01');
      const { args, extData, outputs } = await S.prove({
        tree,
        inputs: [state.bobNote],
        outputs: [change],
        ext: { recipient: bob.address, extAmount: -withdraw, relayer: relayer.address, fee },
      });

      // A relayer must not be able to redirect the funds.
      const tampered = { ...extData, recipient: relayer.address };
      await expect(pool.connect(relayer).transact(args, tampered)).to.be.revertedWith('bad ext data hash');

      const bobBefore = await ethers.provider.getBalance(bob.address);
      const relBefore = await ethers.provider.getBalance(relayer.address);
      const tx = await pool.connect(relayer).transact(args, extData);
      const rc = await tx.wait();
      await sync(outputs);

      expect((await ethers.provider.getBalance(bob.address)) - bobBefore).to.equal(withdraw);
      expect((await ethers.provider.getBalance(relayer.address)) - relBefore + rc.gasUsed * rc.gasPrice).to.equal(fee);
    });

    it('rejects an unknown root', async () => {
      const { args, extData } = await S.prove({
        tree,
        inputs: [state.changeNote],
        outputs: [new S.Utxo({ amount: E('0.6') })],
        ext: { recipient: ethers.ZeroAddress, extAmount: 0 },
      });
      await expect(pool.transact({ ...args, root: 12345n }, extData)).to.be.revertedWith('unknown root');
    });

    it('enforces the deposit limit, pause switch and owner-only admin', async () => {
      await pool.connect(owner).setDepositLimit(E('0.5'));
      const note = new S.Utxo({ amount: E('1') });
      const { args, extData } = await S.prove({ tree, outputs: [note], ext: { recipient: ethers.ZeroAddress, extAmount: E('1') } });
      await expect(pool.transact(args, extData, { value: E('1') })).to.be.revertedWith('deposit limit');
      await pool.connect(owner).setDepositLimit(E('100'));
      await pool.connect(owner).setDepositsPaused(true);
      await expect(pool.transact(args, extData, { value: E('1') })).to.be.revertedWith('deposits paused');
      await pool.connect(owner).setDepositsPaused(false);
      await expect(pool.connect(alice).setDepositLimit(1)).to.be.revertedWithCustomError(pool, 'OwnableUnauthorizedAccount');
      await expect(pool.connect(owner).setProtocolFee(101, owner.address)).to.be.revertedWith('fee too high');
    });
  });

  describe('protocol fee', () => {
    it('charges the configured fee on withdrawals only', async () => {
      const pool = await deployPool({
        hasher: await hasher.getAddress(),
        verifier: await verifier.getAddress(),
        owner: owner.address,
        feeRecipient: feeRecipient.address,
        feeBps: 100,
      });
      const tree = new S.MerkleTree();
      const note = new S.Utxo({ amount: E('1'), index: 0 });
      let p = await S.prove({ tree, outputs: [note], ext: { recipient: ethers.ZeroAddress, extAmount: E('1') } });
      await pool.connect(alice).transact(p.args, p.extData, { value: E('1') });
      tree.insert(p.outputs[0].commitment, p.outputs[1].commitment);

      p = await S.prove({ tree, inputs: [note], ext: { recipient: bob.address, extAmount: -E('1') } });
      const before = await ethers.provider.getBalance(bob.address);
      await pool.connect(relayer).transact(p.args, p.extData);
      expect((await ethers.provider.getBalance(bob.address)) - before).to.equal(E('0.99'));
      expect(await pool.accruedProtocolFees()).to.equal(E('0.01'));

      const feeBefore = await ethers.provider.getBalance(feeRecipient.address);
      await pool.collectProtocolFees();
      expect((await ethers.provider.getBalance(feeRecipient.address)) - feeBefore).to.equal(E('0.01'));
    });
  });

  describe('ERC-20 pool', () => {
    it('shields and unshields a token', async () => {
      const usdc = await (await ethers.getContractFactory('MockERC20')).deploy('USD Coin', 'USDC', 6);
      await usdc.mint(alice.address, 5_000_000n);
      const pool = await deployPool({
        token: await usdc.getAddress(),
        hasher: await hasher.getAddress(),
        verifier: await verifier.getAddress(),
        owner: owner.address,
        feeRecipient: feeRecipient.address,
        limit: 10_000_000n,
      });
      const tree = new S.MerkleTree();
      const note = new S.Utxo({ amount: 2_000_000n, index: 0 });
      let p = await S.prove({ tree, outputs: [note], ext: { recipient: ethers.ZeroAddress, extAmount: 2_000_000n } });
      await usdc.connect(alice).approve(await pool.getAddress(), 2_000_000n);
      await expect(pool.connect(alice).transact(p.args, p.extData, { value: 1 })).to.be.revertedWith('unexpected msg.value');
      await pool.connect(alice).transact(p.args, p.extData);
      tree.insert(p.outputs[0].commitment, p.outputs[1].commitment);
      expect(await usdc.balanceOf(await pool.getAddress())).to.equal(2_000_000n);

      p = await S.prove({ tree, inputs: [note], ext: { recipient: bob.address, extAmount: -2_000_000n } });
      await pool.connect(relayer).transact(p.args, p.extData);
      expect(await usdc.balanceOf(bob.address)).to.equal(2_000_000n);
    });
  });

  describe('private swap router (HYPE pool -> USDC pool)', () => {
    it('withdraws from pool A, swaps on the DEX and re-shields in pool B atomically', async () => {
      const usdc = await (await ethers.getContractFactory('MockERC20')).deploy('USD Coin', 'USDC', 6);
      const whype = await (await ethers.getContractFactory('MockWHYPE')).deploy();
      const factory = await (await ethers.getContractFactory('MockV2Factory')).deploy();
      const v2 = await (await ethers.getContractFactory('MockV2Router')).deploy(await factory.getAddress(), await whype.getAddress());
      await factory.createPair(await usdc.getAddress(), await whype.getAddress());
      const pair = await ethers.getContractAt('MockV2Pair', await factory.getPair(await usdc.getAddress(), await whype.getAddress()));
      await usdc.mint(await pair.getAddress(), 100_000_000_000n); // 100k USDC
      await whype.deposit({ value: E('100') });
      await whype.transfer(await pair.getAddress(), E('100'));
      await pair.mint(owner.address);

      const hasherAddr = await hasher.getAddress();
      const verifierAddr = await verifier.getAddress();
      const poolA = await deployPool({ hasher: hasherAddr, verifier: verifierAddr, owner: owner.address, feeRecipient: feeRecipient.address });
      const poolB = await deployPool({ token: await usdc.getAddress(), hasher: hasherAddr, verifier: verifierAddr, owner: owner.address, feeRecipient: feeRecipient.address, limit: 10n ** 15n });
      const router = await (await ethers.getContractFactory('ElyusionPrivateSwapRouter')).deploy(await v2.getAddress(), owner.address);
      await router.setPool(await poolA.getAddress(), true);
      await router.setPool(await poolB.getAddress(), true);
      await poolA.setAllowedCallTarget(await router.getAddress(), true);

      // fund pool A with 2 HYPE
      const treeA = new S.MerkleTree();
      const treeB = new S.MerkleTree();
      const noteA = new S.Utxo({ amount: E('2'), index: 0 });
      let p = await S.prove({ tree: treeA, outputs: [noteA], ext: { recipient: ethers.ZeroAddress, extAmount: E('2') } });
      await poolA.connect(alice).transact(p.args, p.extData, { value: E('2') });
      treeA.insert(p.outputs[0].commitment, p.outputs[1].commitment);

      // pool-B proof: deposit at least 900 USDC for 1 HYPE
      const minOut = 900_000_000n;
      const noteB = new S.Utxo({ amount: minOut, index: 0 });
      const pB = await S.prove({ tree: treeB, outputs: [noteB], ext: { recipient: ethers.ZeroAddress, extAmount: minOut } });

      const latest = await ethers.provider.getBlock('latest');
      const swapType =
        'tuple(address[] path,address surplusTo,uint256 deadline,address poolOut,tuple(uint256[2] a,uint256[2][2] b,uint256[2] c,uint256 root,uint256 publicAmount,uint256 extDataHash,uint256[2] inputNullifiers,uint256[2] outputCommitments) proofOut,' +
        S.EXT_DATA_TYPE +
        ' extOut)';
      const encoded = ethers.AbiCoder.defaultAbiCoder().encode(
        [swapType],
        [{
          path: [await whype.getAddress(), await usdc.getAddress()],
          surplusTo: bob.address,
          deadline: latest.timestamp + 3600,
          poolOut: await poolB.getAddress(),
          proofOut: pB.args,
          extOut: pB.extData,
        }],
      );
      const data = router.interface.encodeFunctionData('onShieldedWithdraw', [encoded]);

      const changeA = new S.Utxo({ amount: E('1'), index: 2 });
      const w = await S.prove({
        tree: treeA,
        inputs: [noteA],
        outputs: [changeA],
        ext: { recipient: await router.getAddress(), extAmount: -E('1'), relayer: relayer.address, fee: 0, data },
      });

      // relayer cannot swap the calldata for something else
      await expect(poolA.connect(relayer).transact(w.args, { ...w.extData, data: '0x' })).to.be.revertedWith('bad ext data hash');

      await poolA.connect(relayer).transact(w.args, w.extData);
      treeB.insert(pB.outputs[0].commitment, pB.outputs[1].commitment);

      expect(await poolB.getLastRoot()).to.equal(treeB.root);
      expect(await usdc.balanceOf(await poolB.getAddress())).to.equal(minOut);
      // surplus (above the 900 USDC minimum) goes to bob; ~987 USDC out for 1 HYPE
      expect(await usdc.balanceOf(bob.address)).to.be.gt(0n);
      expect(await usdc.balanceOf(await router.getAddress())).to.equal(0n);
      expect(await ethers.provider.getBalance(await router.getAddress())).to.equal(0n);
    });

    it('only allow-listed pools can call the router', async () => {
      const v2 = await (await ethers.getContractFactory('MockWHYPE')).deploy();
      const f = await (await ethers.getContractFactory('MockV2Factory')).deploy();
      const r = await (await ethers.getContractFactory('MockV2Router')).deploy(await f.getAddress(), await v2.getAddress());
      const router = await (await ethers.getContractFactory('ElyusionPrivateSwapRouter')).deploy(await r.getAddress(), owner.address);
      await expect(router.connect(alice).onShieldedWithdraw('0x')).to.be.revertedWith('caller not pool');
    });
  });
});
