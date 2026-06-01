// scripts/deploy.js
// Usage: npx hardhat run scripts/deploy.js --network localhost

const { ethers } = require("hardhat");

async function main() {
    const [deployer, auditor] = await ethers.getSigners();

    console.log("=".repeat(60));
    console.log("  LightweightIoTPrivacy – Deployment");
    console.log("=".repeat(60));
    console.log(`Deployer  : ${deployer.address}`);
    console.log(`Auditor   : ${auditor.address}`);
    console.log();

    const Factory  = await ethers.getContractFactory("LightweightIoTPrivacy");
    const contract = await Factory.deploy(auditor.address);
    await contract.waitForDeployment();

    const address = await contract.getAddress();
    console.log(`Contract deployed at: ${address}`);
    console.log();
    console.log("Run the demo with:");
    console.log(`  npx hardhat run scripts/demo.js --network localhost`);
}

main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
