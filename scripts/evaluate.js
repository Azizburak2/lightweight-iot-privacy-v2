/**
 * evaluate.js — Interactive evaluation script
 *
 * The instructor provides 5 test inputs.
 * For each input this script runs the operation on BOTH contracts
 * (Reference: SmartGridGW  and  Student: LightweightIoTPrivacy)
 * and prints the results side by side.
 *
 * Usage:
 *   Terminal 1:  npx hardhat node
 *   Terminal 2:  node scripts/evaluate.js
 */

const { ethers } = require("ethers");
const fs      = require("fs");
const path    = require("path");
const readline = require("readline");

// ── Load artifacts ────────────────────────────────────────────────────────────
const refArtifact = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "artifacts", "SmartGridGW.json"), "utf8")
);
const myArtifact = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "artifacts", "contracts",
        "LightweightIoTPrivacy.sol", "LightweightIoTPrivacy.json"), "utf8")
);

// ── Helpers ───────────────────────────────────────────────────────────────────
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise(res => rl.question(q, res));

function r32()    { return ethers.hexlify(ethers.randomBytes(32)); }
function line()   { console.log("─".repeat(66)); }
function dline()  { console.log("═".repeat(66)); }

async function signReport(signer, meterId, epoch, commitment) {
    const h = ethers.keccak256(
        ethers.solidityPacked(["bytes32","uint256","bytes32"], [meterId, epoch, commitment])
    );
    return signer.signMessage(ethers.getBytes(h));
}

// ── Operations ────────────────────────────────────────────────────────────────

// 1. Register a device (student only — reference uses implicit IDs)
async function opRegister(MY, admin, deviceId) {
    const salt = r32();
    const devC = await MY.computeDeviceCommitment(deviceId, salt);
    const meta = await MY.computeMetadataCommitment("sensor", "TR", r32());
    await (await MY.connect(admin).registerDevice(devC, meta)).wait();
    return { devC, salt };
}

// 2. Submit a reading
async function opSubmitReading(REF, MY, admin, meter1, devC, epoch, deviceId, value) {
    const epochDur = 3600n;

    // Reference
    const refMeterId = ethers.keccak256(await meter1.getAddress());
    const refCommit  = ethers.keccak256(ethers.toUtf8Bytes(`${deviceId}:${value}`));
    const refCipher  = ethers.keccak256(ethers.toUtf8Bytes(`enc:${deviceId}:${value}`));
    const sig = await signReport(meter1, refMeterId, epoch, refCommit);
    let refOk = false, refStatus = "—";
    try {
        await (await REF.connect(meter1).submitReport(
            refMeterId, epoch, refCommit, refCipher, sig, "0x"
        )).wait();
        refStatus = String(await REF.getReportStatus(refMeterId, epoch));
        refOk = true;
    } catch(e) { refStatus = "REJECTED: " + (e.reason || e.shortMessage || "err"); }

    // Student
    const capturedAt = epoch * epochDur + 30n;
    const rdC  = await MY.computeReadingCommitment(devC, BigInt(Math.round(value * 100)), 2, capturedAt, r32());
    const ctag = await MY.computeCiphertextTag(rdC, devC, capturedAt);
    const nul  = await MY.computeNullifier(devC, capturedAt, r32());
    let myOk = false, myStatus = "—";
    try {
        await (await MY.connect(meter1).submitMeterReport(
            devC, epoch, rdC, ctag, nul, capturedAt
        )).wait();
        const rep = await MY.getMeterReport(devC, epoch);
        myStatus = String(rep.status);
        myOk = true;
    } catch(e) { myStatus = "REJECTED: " + (e.reason || e.shortMessage || "err"); }

    return { refOk, refStatus, myOk, myStatus, refMeterId };
}

// 3. Try duplicate submission (should be rejected)
async function opDuplicate(REF, MY, admin, meter1, devC, epoch) {
    const epochDur = 3600n;
    const refMeterId = ethers.keccak256(await meter1.getAddress());
    const capturedAt = epoch * epochDur + 30n;

    // Reference duplicate
    const refCommit = ethers.keccak256(ethers.toUtf8Bytes("dup-test"));
    const refCipher = r32();
    const sig = await signReport(meter1, refMeterId, epoch, refCommit);
    let refRej = false;
    try {
        await (await REF.connect(meter1).submitReport(
            refMeterId, epoch, refCommit, refCipher, sig, "0x"
        )).wait();
    } catch { refRej = true; }

    // Student duplicate (same epoch — will fail with DuplicateMeterEpochReport)
    let myRej = false;
    try {
        const nul2 = await MY.computeNullifier(devC, capturedAt + 1n, r32());
        const rdC2 = await MY.computeReadingCommitment(devC, 999n, 2, capturedAt + 1n, r32());
        const ct2  = await MY.computeCiphertextTag(rdC2, devC, capturedAt + 1n);
        await (await MY.connect(meter1).submitMeterReport(
            devC, epoch, rdC2, ct2, nul2, capturedAt + 1n
        )).wait();
    } catch { myRej = true; }

    return { refRej, myRej };
}

// 4. Unauthorized access (should be rejected)
async function opUnauthorized(REF, MY, stranger, epoch) {
    let refRej = false, myRej = false;
    try {
        await (await REF.connect(stranger).submitAggregate(r32(), epoch, r32())).wait();
    } catch { refRej = true; }
    try {
        await (await MY.connect(stranger).submitAggregate(epoch, r32())).wait();
    } catch { myRej = true; }
    return { refRej, myRej };
}

// 5. Submit aggregate
async function opAggregate(REF, MY, admin, regionLabel, epoch) {
    const regionId = ethers.keccak256(ethers.toUtf8Bytes(regionLabel));

    let refOk = false, refStatus = "—";
    try {
        await (await REF.connect(admin).submitAggregate(regionId, epoch, r32())).wait();
        const itemId = await REF.computeAggregateItemId(regionId, epoch);
        const [s] = await REF.getItem(itemId);
        refStatus = String(s);
        refOk = true;
    } catch(e) { refStatus = "ERR: " + (e.reason || e.shortMessage); }

    let myOk = false, myStatus = "—";
    try {
        await (await MY.connect(admin).submitAggregate(epoch, r32())).wait();
        const agg = await MY.aggregateCiphertexts(epoch);
        myStatus = String(agg.submitted);
        myOk = true;
    } catch(e) { myStatus = "ERR: " + (e.reason || e.shortMessage); }

    return { refOk, refStatus, myOk, myStatus };
}

// ── Print result row ──────────────────────────────────────────────────────────
function result(label, refVal, myVal, refOk, myOk) {
    const rIcon = refOk ? "✅" : "❌";
    const mIcon = myOk  ? "✅" : "❌";
    console.log(`  ${rIcon} REF  │ ${label}: ${String(refVal).slice(0,40)}`);
    console.log(`  ${mIcon} MINE │ ${label}: ${String(myVal).slice(0,40)}`);
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
    dline();
    console.log("  EVALUATION SCRIPT");
    console.log("  Reference: SmartGridGW  vs  Student: LightweightIoTPrivacy");
    dline();
    console.log("  The instructor provides 5 test inputs.");
    console.log("  Both contracts are tested for each input.\n");

    // Connect
    const provider = new ethers.JsonRpcProvider("http://127.0.0.1:8545");
    const accounts = [];
    for (let i = 0; i < 6; i++) accounts.push(await provider.getSigner(i));
    const [admin, meter1, meter2, c0, c1, c2] = accounts;
    const stranger = meter2; // will use as unauthorized user

    // Deploy Reference
    process.stdout.write("Deploying Reference (SmartGridGW)... ");
    const refFactory = new ethers.ContractFactory(refArtifact.abi, refArtifact.bytecode, admin);
    const REF = await refFactory.deploy(
        ethers.keccak256(ethers.toUtf8Bytes("meter-root-v1")),
        3, 2,
        ethers.keccak256(ethers.toUtf8Bytes("committee-key-v1")),
        [c0.address, c1.address, c2.address],
        ethers.parseEther("0.001"), 3600n, 1800n, 7200n
    );
    await REF.waitForDeployment();
    console.log("OK  →", await REF.getAddress());

    // Deploy Student
    process.stdout.write("Deploying Student (LightweightIoTPrivacy)... ");
    const myFactory = new ethers.ContractFactory(myArtifact.abi, myArtifact.bytecode, admin);
    const MY = await myFactory.deploy(admin.address);
    await MY.waitForDeployment();
    console.log("OK  →", await MY.getAddress());

    const refEpoch = await REF.currentEpoch();
    console.log(`\nCurrent epoch: ${refEpoch}`);

    const scores = [];

    // ── 5 test inputs ─────────────────────────────────────────────────────────
    for (let i = 1; i <= 5; i++) {
        dline();
        console.log(`  INPUT ${i} OF 5`);
        dline();
        console.log("  Operations:");
        console.log("    1) register + submit reading");
        console.log("    2) submit reading only");
        console.log("    3) duplicate submission (rejected)");
        console.log("    4) unauthorized access (rejected)");
        console.log("    5) aggregate submission");
        console.log();

        const opChoice = (await ask(`  Instructor choice (1-5): `)).trim();
        console.log();

        let passed = false;

        if (opChoice === "1" || opChoice === "2") {
            const deviceId = (await ask("  Device ID (e.g. sensor-001): ")).trim();
            const valueStr = (await ask("  Reading value (e.g. 23.5):   ")).trim();
            const value    = parseFloat(valueStr);

            // Register device in student contract
            const { devC } = await opRegister(MY, admin, deviceId);

            const r = await opSubmitReading(REF, MY, admin, meter1, devC, refEpoch, deviceId, value);
            line();
            console.log(`  Input:  deviceId="${deviceId}"  value=${value}`);
            line();
            result(`status`, r.refStatus, r.myStatus, r.refOk, r.myOk);
            passed = r.refOk && r.myOk;

        } else if (opChoice === "3") {
            const deviceId = (await ask("  Device ID for duplicate test: ")).trim();
            const { devC } = await opRegister(MY, admin, deviceId);
            // First submit
            await opSubmitReading(REF, MY, admin, meter1, devC, refEpoch, deviceId, 10.0);
            // Then duplicate
            const r = await opDuplicate(REF, MY, admin, meter1, devC, refEpoch);
            line();
            console.log(`  Input:  Duplicate submission for epoch ${refEpoch}`);
            line();
            result("duplicate rejected", r.refRej, r.myRej, r.refRej, r.myRej);
            passed = r.refRej && r.myRej;

        } else if (opChoice === "4") {
            const r = await opUnauthorized(REF, MY, stranger, refEpoch);
            line();
            console.log(`  Input:  Unauthorized aggregate by non-admin account`);
            line();
            result("unauthorized rejected", r.refRej, r.myRej, r.refRej, r.myRej);
            passed = r.refRej && r.myRej;

        } else if (opChoice === "5") {
            const region = (await ask("  Region label (e.g. region-A): ")).trim();
            const epochInput = BigInt((await ask(`  Epoch number (Enter for ${refEpoch}): `)).trim() || String(refEpoch));
            const r = await opAggregate(REF, MY, admin, region, epochInput);
            line();
            console.log(`  Input:  region="${region}"  epoch=${epochInput}`);
            line();
            result("aggregate stored", r.refStatus, r.myStatus, r.refOk, r.myOk);
            passed = r.refOk && r.myOk;

        } else {
            console.log("  Invalid choice, skipping.");
        }

        scores.push(passed);
        console.log(`\n  Result: ${passed ? "✅ PASS (+10 points)" : "❌ FAIL (0 points)"}`);
    }

    // ── Final score ───────────────────────────────────────────────────────────
    dline();
    console.log("  FINAL SCORE");
    dline();
    scores.forEach((ok, i) => console.log(`  Test ${i+1}: ${ok ? "✅ PASS  +10" : "❌ FAIL   +0"}`));
    const total = scores.filter(Boolean).length * 10;
    console.log(`\n  TOTAL: ${total} / 50 points`);
    dline();

    rl.close();
}

main().catch(e => { console.error(e.message || e); rl.close(); process.exit(1); });
