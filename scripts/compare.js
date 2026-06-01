/**
 * compare.js — Side-by-side comparison of Reference (SmartGridGW) vs Student (LightweightIoTPrivacy)
 *
 * Usage:
 *   Terminal 1:  npx hardhat node
 *   Terminal 2:  node scripts/compare.js
 */

const { ethers } = require("ethers");
const fs   = require("fs");
const path = require("path");

const refArtifact = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "artifacts", "SmartGridGW.json"), "utf8")
);
const myArtifact = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "artifacts", "contracts",
                              "LightweightIoTPrivacy.sol", "LightweightIoTPrivacy.json"), "utf8")
);

function r32() { return ethers.hexlify(ethers.randomBytes(32)); }
function sep(t) {
    console.log("\n" + "═".repeat(66));
    console.log("  TEST " + t);
    console.log("═".repeat(66));
}

async function signReport(signer, meterId, epoch, commitment) {
    const msgHash = ethers.keccak256(
        ethers.solidityPacked(["bytes32","uint256","bytes32"], [meterId, epoch, commitment])
    );
    return signer.signMessage(ethers.getBytes(msgHash));
}

async function main() {
    console.log("═".repeat(66));
    console.log("  Reference: SmartGridGW  vs  Student: LightweightIoTPrivacy");
    console.log("  Topic: Privacy-Preserving IoT Monitoring on Blockchain");
    console.log("═".repeat(66));

    const provider = new ethers.JsonRpcProvider("http://127.0.0.1:8545");
    const accounts = [];
    for (let i = 0; i < 8; i++) accounts.push(await provider.getSigner(i));
    const [admin, meter1, meter2, c0, c1, c2, user, stranger] = accounts;

    // ── Deploy Reference ─────────────────────────────────────────────────────
    const refFactory = new ethers.ContractFactory(refArtifact.abi, refArtifact.bytecode, admin);
    const REF = await refFactory.deploy(
        ethers.keccak256(ethers.toUtf8Bytes("meter-root-v1")),
        3, 2,
        ethers.keccak256(ethers.toUtf8Bytes("committee-key-v1")),
        [c0.address, c1.address, c2.address],
        ethers.parseEther("0.001"),
        3600n,   // epochDuration
        1800n,   // reportDeadline
        7200n    // decryptionDeadline
    );
    await REF.waitForDeployment();

    // ── Deploy Student ───────────────────────────────────────────────────────
    const myFactory = new ethers.ContractFactory(myArtifact.abi, myArtifact.bytecode, admin);
    const MY = await myFactory.deploy(admin.address);
    await MY.waitForDeployment();

    console.log(`\nReference  : ${await REF.getAddress()}`);
    console.log(`Student    : ${await MY.getAddress()}`);

    // Get the current epoch from reference (uses deploy-relative timing)
    const refEpoch = await REF.currentEpoch();
    // Student uses capturedAt / epochDuration — use same epoch number
    const capturedAt = BigInt(Math.floor(Date.now() / 1000));
    const epochDuration = 3600n;
    // Align capturedAt so that capturedAt/epochDuration == refEpoch
    const alignedCapturedAt = refEpoch * epochDuration + 10n;

    // Meter IDs
    const refMeterId = ethers.keccak256(await meter1.getAddress());  // reference style
    const myMeterId  = await MY.computeDeviceCommitment("meter-001", r32()); // student style

    // Register device in student contract
    const meta = await MY.computeMetadataCommitment("electricity-meter", "TR-ANK", r32());
    await (await MY.connect(admin).registerDevice(myMeterId, meta)).wait();

    // ────────────────────────────────────────────────────────────────────────
    // TEST 1 — Device/Meter Registration
    // ────────────────────────────────────────────────────────────────────────
    sep("1 — Device / Meter Registration");

    console.log("  REF  │ Meter ID = keccak256(meterAddress) — implicit, no tx needed");
    console.log(`        │ meterId  = ${refMeterId.slice(0,22)}...`);

    const dev = await MY.devices(myMeterId);
    console.log("  MINE │ registerDevice(commitment, metadataCommitment) — explicit on-chain");
    console.log(`        │ active=${dev.active}, registeredAt=${dev.registeredAt}`);

    console.log("\n  ─ RESULT ─────────────────────────────────────────────────");
    console.log("  REF  active: implicit (any bytes32 accepted as meter id)");
    console.log(`  MINE active: ${dev.active}   ← both report-ready ✅`);

    // ────────────────────────────────────────────────────────────────────────
    // TEST 2 — Private Report Submission
    // ────────────────────────────────────────────────────────────────────────
    sep("2 — Private Report Submission");

    // Reference
    const refCommit  = ethers.keccak256(ethers.toUtf8Bytes("reading-23.5C"));
    const refCipher  = r32();
    const sig        = await signReport(meter1, refMeterId, refEpoch, refCommit);
    await (await REF.connect(meter1).submitReport(
        refMeterId, refEpoch, refCommit, refCipher, sig, "0x"
    )).wait();
    const refStatus = await REF.getReportStatus(refMeterId, refEpoch);
    console.log("  REF  │ submitReport(meterId, epoch, commitment, cipherTag, ECDSA_sig, proof)");
    console.log(`        │ status = ${refStatus}  (1 = Accepted)`);

    // Student
    const readSalt  = r32();
    const nonce     = r32();
    const myRdC     = await MY.computeReadingCommitment(myMeterId, 2350n, 2, alignedCapturedAt, readSalt);
    const myCipher  = await MY.computeCiphertextTag(myRdC, myMeterId, alignedCapturedAt);
    const myNul     = await MY.computeNullifier(myMeterId, alignedCapturedAt, nonce);
    await (await MY.connect(user).submitMeterReport(
        myMeterId, refEpoch, myRdC, myCipher, myNul, alignedCapturedAt
    )).wait();
    const myReport  = await MY.getMeterReport(myMeterId, refEpoch);
    console.log("  MINE │ submitMeterReport(meterId, epoch, commitment, cipherTag, nullifier, capturedAt)");
    console.log(`        │ status = ${myReport.status}  (1 = Accepted)`);

    console.log("\n  ─ RESULT ─────────────────────────────────────────────────");
    console.log(`  REF  status: ${refStatus}  |  MINE status: ${myReport.status}`);
    if (refStatus === 1n && myReport.status === 1n)
        console.log("  Both accepted the private commitment-based report ✅");

    // ────────────────────────────────────────────────────────────────────────
    // TEST 3 — Duplicate Rejection
    // ────────────────────────────────────────────────────────────────────────
    sep("3 — Duplicate Report Rejection (same epoch)");

    let refRej = false, myRej = false;

    try {
        const sig2 = await signReport(meter1, refMeterId, refEpoch, refCommit);
        await (await REF.connect(meter1).submitReport(
            refMeterId, refEpoch, refCommit, refCipher, sig2, "0x"
        )).wait();
    } catch(e) { refRej = true; }

    try {
        await (await MY.connect(user).submitMeterReport(
            myMeterId, refEpoch, myRdC, myCipher, myNul, alignedCapturedAt
        )).wait();
    } catch(e) { myRej = true; }

    console.log("  REF  │ Second submitReport for same (meterId, epoch) → rejected: " + refRej);
    console.log("  MINE │ Second submitMeterReport same (meterId, epoch) → rejected: " + myRej);
    console.log("\n  ─ RESULT ─────────────────────────────────────────────────");
    console.log(`  REF  rejected: ${refRej}  |  MINE rejected: ${myRej}`);
    if (refRej && myRej) console.log("  Both systems prevent duplicate epoch submissions ✅");

    // ────────────────────────────────────────────────────────────────────────
    // TEST 4 — Access Control
    // ────────────────────────────────────────────────────────────────────────
    sep("4 — Access Control (unauthorized aggregate)");

    const regionId = r32();
    let refACRej = false, myACRej = false;

    try {
        await (await REF.connect(stranger).submitAggregate(regionId, refEpoch, r32())).wait();
    } catch { refACRej = true; }

    try {
        await (await MY.connect(stranger).submitAggregate(refEpoch, r32())).wait();
    } catch { myACRej = true; }

    console.log("  REF  │ stranger calls submitAggregate → rejected: " + refACRej);
    console.log("  MINE │ stranger calls submitAggregate → rejected: " + myACRej);
    console.log("\n  ─ RESULT ─────────────────────────────────────────────────");
    if (refACRej && myACRej) console.log("  Both enforce role-based access control ✅");

    // ────────────────────────────────────────────────────────────────────────
    // TEST 5 — Authorized Aggregate Submission
    // ────────────────────────────────────────────────────────────────────────
    sep("5 — Aggregate Submission (authorized)");

    // Reference: admin
    const aggRef = r32();
    await (await REF.connect(admin).submitAggregate(regionId, refEpoch, aggRef)).wait();
    const refItemId = await REF.computeAggregateItemId(regionId, refEpoch);
    const [refItemStatus] = await REF.getItem(refItemId);
    console.log("  REF  │ admin.submitAggregate(regionId, epoch, ciphertextRef)");
    console.log(`        │ item status = ${refItemStatus}  (1 = Pending)`);

    // Student: auditor
    const myAggTag = r32();
    await (await MY.connect(admin).submitAggregate(refEpoch, myAggTag)).wait();
    const myAgg = await MY.aggregateCiphertexts(refEpoch);
    console.log("  MINE │ auditor.submitAggregate(epoch, ciphertextTag)");
    console.log(`        │ submitted = ${myAgg.submitted}`);

    console.log("\n  ─ RESULT ─────────────────────────────────────────────────");
    if (refItemStatus >= 1n && myAgg.submitted) console.log("  Both stored aggregate for the epoch ✅");

    // ── FINAL SUMMARY ────────────────────────────────────────────────────────
    console.log("\n" + "═".repeat(66));
    console.log("  FINAL COMPARISON SUMMARY");
    console.log("═".repeat(66));
    const all = [
        ["Device/Meter Registration",       true,       dev.active],
        ["Private Report Submission",        refStatus===1n, myReport.status===1n],
        ["Duplicate Report Rejection",       refRej,    myRej],
        ["Access Control",                   refACRej,  myACRej],
        ["Aggregate Submission",             refItemStatus>=1n, myAgg.submitted],
    ];
    let score = 0;
    all.forEach(([name, r, m]) => {
        const ok = r && m;
        if (ok) score++;
        console.log(`  ${ok?"✅":"❌"} ${name.padEnd(36)} REF=${r} MINE=${m}`);
    });
    console.log(`\n  Score: ${score}/5 test cases functionally equivalent`);
    console.log("═".repeat(66));
}

main().catch(e => { console.error(e.message || e); process.exit(1); });
