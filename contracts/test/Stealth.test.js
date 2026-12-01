const { expect } = require('chai');
const { ethers } = require('hardhat');

const E = ethers.parseEther;

describe('ElyusionStealth', () => {
  it('announces native and ERC-20 transfers and stores registry keys', async () => {
    const [, sender, stealth, other] = await ethers.getSigners();
    const s = await (await ethers.getContractFactory('ElyusionStealth')).deploy();
    const eph = '0x02' + '11'.repeat(32);

    const before = await ethers.provider.getBalance(stealth.address);
    await expect(s.connect(sender).sendNative(stealth.address, eph, '0xab', { value: E('1') }))
      .to.emit(s, 'Announcement')
      .withArgs(1, stealth.address, sender.address, eph, '0xab');
    expect((await ethers.provider.getBalance(stealth.address)) - before).to.equal(E('1'));

    const t = await (await ethers.getContractFactory('MockERC20')).deploy('T', 'T', 6);
    await t.mint(sender.address, 1000n);
    await t.connect(sender).approve(s.target, 1000n);
    await s.connect(sender).sendERC20(t.target, other.address, 400n, eph, '0xcd');
    expect(await t.balanceOf(other.address)).to.equal(400n);

    await s.connect(sender).registerKey(4097, '0x1234');
    expect(await s.registered(sender.address, 4097)).to.equal('0x1234');
    await expect(s.connect(sender).sendNative(ethers.ZeroAddress, eph, '0x', { value: 1 })).to.be.revertedWith('bad transfer');
  });
});
