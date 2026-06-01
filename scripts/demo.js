// scripts/demo.js
// Full end-to-end demo: deploy → register device → submit reading → verify
//
// Requires a running local node:
//   Terminal 1:  npx hardhat node
//   Terminal 2:  npx hardhat run scripts/demo.js --network localhost

const { ethers } = require("hardhat");

function randBytes32() {
    return ethers.hexlify(ethers.randomBytes(32));
}

function sep(label) {
    console.log();
    console.log(`─── ${label} ${"─".repeat(50 - label.length)}`);
}

async function main() {
    console.log("=".repeat(60));
    console.log("  LightweightIoTPrivacy – End-to-End Demo");
    console.log("=".repeat(60));

    const [owner, auditor, device1, device2] = await ethers.getSigners();

    // ── Deploy ───────────────────────────────────────────────────────────────
    sep("1. Deploy contract");
    const Factory  = await ethers.getContractFactory("LightweightIoTPrivacy");
    const contract = await Factory.deploy(auditor.address);
    await contract.waitForDeployment();

    const addr = await contract.getAddress();
    console.log(`Contract : ${addr}`);
    console.log(`Owner    : ${owner.address}`);
    console.log(`Auditor  : ${auditor.address}`);

    // ── Register devices ─────────────────────────────────────────────────────
    sep("2. Register devices");

    // Sensor
    const sensorId   = "temp-sensor-IST-001";
    const sensorSalt = randBytes32();
    const sensorC    = await contract.computeDeviceCommitment(sensorId, sensorSalt);
    const sensorMeta = await contract.computeMetadataCommitment("temperature", "TR-IST", randBytes32());

    await (await contract.connect(auditor).registerDevice(sensorC, sensorMeta)).wait();
    console.log(`Sensor   commitment : ${sensorC}`);

    // Meter
    const meterId   = "electricity-meter-ANK-A";
    const meterSalt = randBytes32();
    const meterC    = await contract.computeDeviceCommitment(meterId, meterSalt);
    const meterMeta = await contract.computeMetadataCommitment("electricity-meter", "TR-ANK", randBytes32());

    await (await contract.connect(auditor).registerDevice(meterC, meterMeta)).wait();
    console.log(`Meter    commitment : ${meterC}`);

    // ── Submit a sensor reading ───────────────────────────────────────────────
    sep("3. Submit sensor reading (private)");

    const capturedAt1  = BigInt(Math.floor(Date.now() / 1000));
    const readSalt1    = randBytes32();
    const nullNonce1   = randBytes32();

    // The actual temperature is 23.5°C → scaledValue=2350, decimals=2
    const rdC1 = await contract.computeReadingCommitment(sensorC, 2350n, 2, capturedAt1, readSalt1);
    const nul1 = await contract.computeNullifier(sensorC, capturedAt1, nullNonce1);

    const tx1 = await (
        await contract.connect(device1).submitReading(sensorC, rdC1, nul1, capturedAt1)
    ).wait();
    console.log(`Reading tx hash : ${tx1.hash}`);
    console.log(`ReadingCommit   : ${rdC1}`);
    console.log(`Nullifier       : ${nul1}`);

    // ── Submit a meter report ─────────────────────────────────────────────────
    sep("4. Submit meter report (per-epoch)");

    const epochDuration = 3600n; // 1 hour
    const epoch         = await contract.computeEpoch(capturedAt1, epochDuration);
    const readSalt2     = randBytes32();
    const nullNonce2    = randBytes32();

    // Usage: 125.00 kWh → scaledValue=12500, decimals=2
    const rdC2   = await contract.computeReadingCommitment(meterC, 12500n, 2, capturedAt1, readSalt2);
    const ctTag  = await contract.computeCiphertextTag(rdC2, meterC, capturedAt1);
    const nul2   = await contract.computeNullifier(meterC, capturedAt1, nullNonce2);

    const tx2 = await (
        await contract.connect(device2).submitMeterReport(meterC, epoch, rdC2, ctTag, nul2, capturedAt1)
    ).wait();
    console.log(`Meter tx hash   : ${tx2.hash}`);
    console.log(`Epoch           : ${epoch}`);
    console.log(`Ciphertext tag  : ${ctTag}`);

    // ── Submit aggregate ──────────────────────────────────────────────────────
    sep("5. Submit aggregate (auditor only)");

    const aggTag = randBytes32();
    const aggTx  = await (await contract.connect(auditor).submitAggregate(epoch, aggTag)).wait();
    const aggId  = await contract.computeAggregateId(epoch, aggTag);
    console.log(`Aggregate tx    : ${aggTx.hash}`);
    console.log(`Aggregate ID    : ${aggId}`);

    // ── Verify sensor plaintext ───────────────────────────────────────────────
    sep("6. Verify sensor reading (off-chain plaintext check)");

    const verification = await contract.verifyPlaintext(
        sensorId, sensorSalt, 2350n, 2, capturedAt1, readSalt1, nullNonce1
    );
    console.log(`Valid?          : ${verification.valid}`);
    console.log(`Report ID       : ${verification.reportId}`);

    // ── Final stats ───────────────────────────────────────────────────────────
    sep("7. Final state");
    console.log(`Total reports   : ${await contract.totalReports()}`);

    const aggData = await contract.aggregateCiphertexts(epoch);
    console.log(`Agg submitted   : ${aggData.submitted}`);
    console.log(`Agg by          : ${aggData.auditor}`);

    console.log();
    console.log("✅  Demo completed successfully.");
    console.log("=".repeat(60));
}

main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
