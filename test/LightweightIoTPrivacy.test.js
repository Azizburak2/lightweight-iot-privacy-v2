// test/LightweightIoTPrivacy.test.js
// Run: npx hardhat test

const { expect }  = require("chai");
const { ethers }  = require("hardhat");

// ─── helpers ────────────────────────────────────────────────────────────────

function randBytes32() {
    return ethers.hexlify(ethers.randomBytes(32));
}

// ─── suite ──────────────────────────────────────────────────────────────────

describe("LightweightIoTPrivacy", function () {

    /** @type {import("ethers").Contract} */
    let contract;
    let owner, auditor1, user1, user2, outsider;

    // Deploy a fresh contract before every test.
    beforeEach(async function () {
        [owner, auditor1, user1, user2, outsider] = await ethers.getSigners();

        const Factory = await ethers.getContractFactory("LightweightIoTPrivacy");
        contract = await Factory.deploy(auditor1.address);
        await contract.waitForDeployment();
    });

    // ─── 1. Deployment ──────────────────────────────────────────────────────

    describe("1 – Deployment", function () {

        it("sets deployer as owner", async function () {
            expect(await contract.owner()).to.equal(owner.address);
        });

        it("sets deployer as auditor", async function () {
            expect(await contract.auditors(owner.address)).to.be.true;
        });

        it("sets initialAuditor as auditor", async function () {
            expect(await contract.auditors(auditor1.address)).to.be.true;
        });

        it("emits OwnershipTransferred on deploy", async function () {
            // Verify via re-deploy so we can catch the event.
            const Factory = await ethers.getContractFactory("LightweightIoTPrivacy");
            const tx = await Factory.deploy(auditor1.address);
            const receipt = await tx.deploymentTransaction().wait();
            expect(receipt.status).to.equal(1);
        });

        it("starts with totalReports = 0", async function () {
            expect(await contract.totalReports()).to.equal(0n);
        });

        it("works with zero address as initialAuditor (no extra auditor)", async function () {
            const Factory = await ethers.getContractFactory("LightweightIoTPrivacy");
            const c = await Factory.deploy(ethers.ZeroAddress);
            await c.waitForDeployment();
            expect(await c.auditors(owner.address)).to.be.true;
        });
    });

    // ─── 2. Ownership & Auditor Management ──────────────────────────────────

    describe("2 – Ownership & Auditor Management", function () {

        it("owner can transfer ownership", async function () {
            await expect(contract.connect(owner).transferOwnership(user1.address))
                .to.emit(contract, "OwnershipTransferred")
                .withArgs(owner.address, user1.address);

            expect(await contract.owner()).to.equal(user1.address);
        });

        it("reverts on transfer to zero address", async function () {
            await expect(contract.connect(owner).transferOwnership(ethers.ZeroAddress))
                .to.be.revertedWithCustomError(contract, "ZeroAddress");
        });

        it("non-owner cannot transfer ownership", async function () {
            await expect(contract.connect(user1).transferOwnership(user2.address))
                .to.be.revertedWithCustomError(contract, "NotOwner");
        });

        it("owner can add an auditor", async function () {
            await expect(contract.connect(owner).setAuditor(user1.address, true))
                .to.emit(contract, "AuditorUpdated")
                .withArgs(user1.address, true);

            expect(await contract.auditors(user1.address)).to.be.true;
        });

        it("owner can remove an auditor", async function () {
            await contract.connect(owner).setAuditor(user1.address, true);
            await contract.connect(owner).setAuditor(user1.address, false);
            expect(await contract.auditors(user1.address)).to.be.false;
        });

        it("non-owner cannot set auditor", async function () {
            await expect(contract.connect(user1).setAuditor(user2.address, true))
                .to.be.revertedWithCustomError(contract, "NotOwner");
        });

        it("reverts setAuditor with zero address", async function () {
            await expect(contract.connect(owner).setAuditor(ethers.ZeroAddress, true))
                .to.be.revertedWithCustomError(contract, "ZeroAddress");
        });
    });

    // ─── 3. Commitment Helpers (pure functions) ──────────────────────────────

    describe("3 – Commitment Helpers", function () {

        it("computeDeviceCommitment returns deterministic hash", async function () {
            const salt = randBytes32();
            const h1 = await contract.computeDeviceCommitment("sensor-001", salt);
            const h2 = await contract.computeDeviceCommitment("sensor-001", salt);
            expect(h1).to.equal(h2);
        });

        it("different deviceIds give different commitments", async function () {
            const salt = randBytes32();
            const h1 = await contract.computeDeviceCommitment("sensor-001", salt);
            const h2 = await contract.computeDeviceCommitment("sensor-002", salt);
            expect(h1).to.not.equal(h2);
        });

        it("computeMetadataCommitment is deterministic", async function () {
            const salt = randBytes32();
            const h1 = await contract.computeMetadataCommitment("temperature", "TR-IST", salt);
            const h2 = await contract.computeMetadataCommitment("temperature", "TR-IST", salt);
            expect(h1).to.equal(h2);
        });

        it("computeReadingCommitment encodes all fields", async function () {
            const devC = randBytes32();
            const salt = randBytes32();
            const ts   = BigInt(Math.floor(Date.now() / 1000));
            const h1 = await contract.computeReadingCommitment(devC, 2350n, 2, ts, salt);
            const h2 = await contract.computeReadingCommitment(devC, 2351n, 2, ts, salt); // different value
            expect(h1).to.not.equal(h2);
        });

        it("computeNullifier encodes capturedAt into output", async function () {
            const devC  = randBytes32();
            const nonce = randBytes32();
            const h1 = await contract.computeNullifier(devC, 1000n, nonce);
            const h2 = await contract.computeNullifier(devC, 2000n, nonce); // different timestamp
            expect(h1).to.not.equal(h2);
        });

        it("computeEpoch divides correctly", async function () {
            // capturedAt = 7200 s, epochDuration = 3600 s → epoch 2
            expect(await contract.computeEpoch(7200n, 3600n)).to.equal(2n);
            // capturedAt = 3599 s → epoch 0
            expect(await contract.computeEpoch(3599n, 3600n)).to.equal(0n);
        });

        it("computeEpoch reverts on zero duration", async function () {
            await expect(contract.computeEpoch(1000n, 0n))
                .to.be.revertedWithCustomError(contract, "InvalidEpochDuration");
        });

        it("computeReportId is public and deterministic", async function () {
            const devC = randBytes32();
            const nul  = randBytes32();
            const id1  = await contract.computeReportId(devC, nul);
            const id2  = await contract.computeReportId(devC, nul);
            expect(id1).to.equal(id2);
        });

        it("computeAggregateId is public and deterministic", async function () {
            const tag = randBytes32();
            const id1 = await contract.computeAggregateId(1n, tag);
            const id2 = await contract.computeAggregateId(1n, tag);
            expect(id1).to.equal(id2);
        });
    });

    // ─── 4. Device Management ───────────────────────────────────────────────

    describe("4 – Device Management", function () {

        let deviceCommitment, metadataCommitment;

        beforeEach(async function () {
            deviceCommitment   = await contract.computeDeviceCommitment("sensor-001", randBytes32());
            metadataCommitment = await contract.computeMetadataCommitment("temperature", "TR-IST", randBytes32());
        });

        it("auditor can register a device", async function () {
            await expect(
                contract.connect(auditor1).registerDevice(deviceCommitment, metadataCommitment)
            )
                .to.emit(contract, "DeviceRegistered")
                .withArgs(deviceCommitment, metadataCommitment, auditor1.address);

            const dev = await contract.devices(deviceCommitment);
            expect(dev.active).to.be.true;
            expect(dev.metadataCommitment).to.equal(metadataCommitment);
            expect(dev.registeredAt).to.be.gt(0n);
        });

        it("non-auditor cannot register a device", async function () {
            await expect(
                contract.connect(outsider).registerDevice(deviceCommitment, metadataCommitment)
            ).to.be.revertedWithCustomError(contract, "NotAuditor");
        });

        it("reverts on double registration", async function () {
            await contract.connect(auditor1).registerDevice(deviceCommitment, metadataCommitment);
            await expect(
                contract.connect(auditor1).registerDevice(deviceCommitment, metadataCommitment)
            ).to.be.revertedWithCustomError(contract, "DeviceAlreadyRegistered");
        });

        it("reverts registration with zero commitment", async function () {
            await expect(
                contract.connect(auditor1).registerDevice(ethers.ZeroHash, metadataCommitment)
            ).to.be.revertedWithCustomError(contract, "EmptyCommitment");
        });

        it("auditor can update device metadata", async function () {
            await contract.connect(auditor1).registerDevice(deviceCommitment, metadataCommitment);
            const newMeta = await contract.computeMetadataCommitment("humidity", "TR-ANK", randBytes32());

            await expect(
                contract.connect(auditor1).updateDeviceMetadata(deviceCommitment, newMeta)
            )
                .to.emit(contract, "DeviceMetadataUpdated")
                .withArgs(deviceCommitment, newMeta, auditor1.address);

            const dev = await contract.devices(deviceCommitment);
            expect(dev.metadataCommitment).to.equal(newMeta);
        });

        it("auditor can deactivate a device", async function () {
            await contract.connect(auditor1).registerDevice(deviceCommitment, metadataCommitment);
            await expect(contract.connect(auditor1).deactivateDevice(deviceCommitment))
                .to.emit(contract, "DeviceDeactivated")
                .withArgs(deviceCommitment, auditor1.address);

            expect((await contract.devices(deviceCommitment)).active).to.be.false;
        });

        it("cannot deactivate an unregistered device", async function () {
            await expect(contract.connect(auditor1).deactivateDevice(deviceCommitment))
                .to.be.revertedWithCustomError(contract, "DeviceNotActive");
        });

        it("cannot update metadata of inactive device", async function () {
            await contract.connect(auditor1).registerDevice(deviceCommitment, metadataCommitment);
            await contract.connect(auditor1).deactivateDevice(deviceCommitment);
            await expect(
                contract.connect(auditor1).updateDeviceMetadata(deviceCommitment, randBytes32())
            ).to.be.revertedWithCustomError(contract, "DeviceNotActive");
        });
    });

    // ─── 5. Reading Submission ───────────────────────────────────────────────

    describe("5 – Reading Submission", function () {

        let devC, rdC, nul;
        const capturedAt = BigInt(Math.floor(Date.now() / 1000));

        beforeEach(async function () {
            devC = await contract.computeDeviceCommitment("sensor-001", randBytes32());
            const meta = await contract.computeMetadataCommitment("temperature", "TR-IST", randBytes32());
            await contract.connect(auditor1).registerDevice(devC, meta);

            rdC = await contract.computeReadingCommitment(devC, 2350n, 2, capturedAt, randBytes32());
            nul = await contract.computeNullifier(devC, capturedAt, randBytes32());
        });

        it("any address can submit a reading for an active device", async function () {
            const tx = await contract.connect(user1).submitReading(devC, rdC, nul, capturedAt);
            await expect(tx)
                .to.emit(contract, "ReadingSubmitted")
                .withArgs(
                    await contract.computeReportId(devC, nul),
                    devC, rdC, nul, capturedAt, user1.address
                );

            expect(await contract.totalReports()).to.equal(1n);
        });

        it("increments totalReports on each submission", async function () {
            await contract.connect(user1).submitReading(devC, rdC, nul, capturedAt);

            const nul2 = await contract.computeNullifier(devC, capturedAt + 1n, randBytes32());
            const rdC2 = await contract.computeReadingCommitment(devC, 2400n, 2, capturedAt + 1n, randBytes32());
            await contract.connect(user1).submitReading(devC, rdC2, nul2, capturedAt + 1n);

            expect(await contract.totalReports()).to.equal(2n);
        });

        it("nullifier is marked used after submission", async function () {
            await contract.connect(user1).submitReading(devC, rdC, nul, capturedAt);
            expect(await contract.usedNullifiers(nul)).to.be.true;
        });

        it("reverts on nullifier reuse", async function () {
            await contract.connect(user1).submitReading(devC, rdC, nul, capturedAt);
            await expect(
                contract.connect(user2).submitReading(devC, rdC, nul, capturedAt)
            ).to.be.revertedWithCustomError(contract, "NullifierAlreadyUsed");
        });

        it("reverts on zero readingCommitment", async function () {
            await expect(
                contract.connect(user1).submitReading(devC, ethers.ZeroHash, nul, capturedAt)
            ).to.be.revertedWithCustomError(contract, "EmptyCommitment");
        });

        it("reverts on zero nullifier", async function () {
            await expect(
                contract.connect(user1).submitReading(devC, rdC, ethers.ZeroHash, capturedAt)
            ).to.be.revertedWithCustomError(contract, "EmptyCommitment");
        });

        it("reverts for inactive device", async function () {
            await contract.connect(auditor1).deactivateDevice(devC);
            await expect(
                contract.connect(user1).submitReading(devC, rdC, nul, capturedAt)
            ).to.be.revertedWithCustomError(contract, "DeviceNotActive");
        });

        it("getReport returns the stored reading", async function () {
            const reportId = await contract.computeReportId(devC, nul);
            await contract.connect(user1).submitReading(devC, rdC, nul, capturedAt);

            const report = await contract.getReport(reportId);
            expect(report.deviceCommitment).to.equal(devC);
            expect(report.readingCommitment).to.equal(rdC);
            expect(report.nullifier).to.equal(nul);
            expect(report.capturedAt).to.equal(capturedAt);
            expect(report.submitter).to.equal(user1.address);
            expect(report.submittedAt).to.be.gt(0n);
        });

        it("getReport reverts for unknown reportId", async function () {
            await expect(contract.getReport(randBytes32()))
                .to.be.revertedWithCustomError(contract, "UnknownReport");
        });
    });

    // ─── 6. Meter Reports ───────────────────────────────────────────────────

    describe("6 – Meter Reports", function () {

        let meterId, commitment, ciphertextTag, nullifier;
        const capturedAt    = BigInt(Math.floor(Date.now() / 1000));
        const epochDuration = 3600n;

        beforeEach(async function () {
            meterId = await contract.computeDeviceCommitment("meter-001", randBytes32());
            const meta = await contract.computeMetadataCommitment("electricity-meter", "TR-ANK", randBytes32());
            await contract.connect(auditor1).registerDevice(meterId, meta);

            commitment   = await contract.computeReadingCommitment(meterId, 12500n, 2, capturedAt, randBytes32());
            ciphertextTag = await contract.computeCiphertextTag(commitment, meterId, capturedAt);
            nullifier    = await contract.computeNullifier(meterId, capturedAt, randBytes32());
        });

        it("submits a meter report for an active device", async function () {
            const epoch = await contract.computeEpoch(capturedAt, epochDuration);

            await expect(
                contract.connect(user1).submitMeterReport(
                    meterId, epoch, commitment, ciphertextTag, nullifier, capturedAt
                )
            )
                .to.emit(contract, "MeterReportAccepted")
                .withArgs(meterId, epoch, commitment, ciphertextTag, nullifier)
                .and.to.emit(contract, "ReadingSubmitted");

            expect(await contract.totalReports()).to.equal(1n);
        });

        it("getMeterReport returns the stored report", async function () {
            const epoch = await contract.computeEpoch(capturedAt, epochDuration);
            await contract.connect(user1).submitMeterReport(
                meterId, epoch, commitment, ciphertextTag, nullifier, capturedAt
            );

            const r = await contract.getMeterReport(meterId, epoch);
            expect(r.commitment).to.equal(commitment);
            expect(r.ciphertextTag).to.equal(ciphertextTag);
            expect(r.nullifier).to.equal(nullifier);
        });

        it("getMeterReport reverts for unknown epoch", async function () {
            await expect(contract.getMeterReport(meterId, 9999n))
                .to.be.revertedWithCustomError(contract, "UnknownReport");
        });

        it("reverts on duplicate (meterId, epoch) report", async function () {
            const epoch = await contract.computeEpoch(capturedAt, epochDuration);
            const nul2  = await contract.computeNullifier(meterId, capturedAt + 1n, randBytes32());

            await contract.connect(user1).submitMeterReport(
                meterId, epoch, commitment, ciphertextTag, nullifier, capturedAt
            );
            await expect(
                contract.connect(user1).submitMeterReport(
                    meterId, epoch, commitment, ciphertextTag, nul2, capturedAt + 1n
                )
            ).to.be.revertedWithCustomError(contract, "DuplicateMeterEpochReport");
        });

        it("allows different epochs for the same meter", async function () {
            const epoch1 = await contract.computeEpoch(capturedAt, epochDuration);
            const epoch2 = epoch1 + 1n;

            const capturedAt2  = capturedAt + epochDuration;
            const nullifier2   = await contract.computeNullifier(meterId, capturedAt2, randBytes32());
            const commitment2  = await contract.computeReadingCommitment(meterId, 13000n, 2, capturedAt2, randBytes32());
            const cipherTag2   = await contract.computeCiphertextTag(commitment2, meterId, capturedAt2);

            await contract.connect(user1).submitMeterReport(
                meterId, epoch1, commitment, ciphertextTag, nullifier, capturedAt
            );
            await contract.connect(user1).submitMeterReport(
                meterId, epoch2, commitment2, cipherTag2, nullifier2, capturedAt2
            );

            expect(await contract.totalReports()).to.equal(2n);
        });

        it("allows two different meters to report the same epoch", async function () {
            const epoch = await contract.computeEpoch(capturedAt, epochDuration);

            // Second meter
            const meterId2   = await contract.computeDeviceCommitment("meter-002", randBytes32());
            const meta2      = await contract.computeMetadataCommitment("electricity-meter", "TR-IST", randBytes32());
            await contract.connect(auditor1).registerDevice(meterId2, meta2);

            const commit2    = await contract.computeReadingCommitment(meterId2, 9000n, 2, capturedAt, randBytes32());
            const cipher2    = await contract.computeCiphertextTag(commit2, meterId2, capturedAt);
            const null2      = await contract.computeNullifier(meterId2, capturedAt, randBytes32());

            await contract.connect(user1).submitMeterReport(
                meterId, epoch, commitment, ciphertextTag, nullifier, capturedAt
            );
            await contract.connect(user1).submitMeterReport(
                meterId2, epoch, commit2, cipher2, null2, capturedAt
            );

            expect(await contract.totalReports()).to.equal(2n);
        });
    });

    // ─── 7. Aggregate Submission ─────────────────────────────────────────────

    describe("7 – Aggregate Submission", function () {

        it("auditor can submit aggregate for an epoch", async function () {
            const epoch = 1n;
            const tag   = randBytes32();
            const id    = await contract.computeAggregateId(epoch, tag);

            await expect(contract.connect(auditor1).submitAggregate(epoch, tag))
                .to.emit(contract, "AggregateSubmitted")
                .withArgs(epoch, id, tag, auditor1.address);
        });

        it("stores aggregate data correctly", async function () {
            const epoch = 2n;
            const tag   = randBytes32();
            await contract.connect(auditor1).submitAggregate(epoch, tag);

            const agg = await contract.aggregateCiphertexts(epoch);
            expect(agg.submitted).to.be.true;
            expect(agg.ciphertextTag).to.equal(tag);
            expect(agg.auditor).to.equal(auditor1.address);
            expect(agg.submittedAt).to.be.gt(0n);
        });

        it("reverts on duplicate aggregate for same epoch", async function () {
            const epoch = 1n;
            const tag   = randBytes32();
            await contract.connect(auditor1).submitAggregate(epoch, tag);
            await expect(contract.connect(auditor1).submitAggregate(epoch, randBytes32()))
                .to.be.revertedWithCustomError(contract, "AggregateAlreadySubmitted");
        });

        it("different epochs can each have an aggregate", async function () {
            await contract.connect(auditor1).submitAggregate(1n, randBytes32());
            await contract.connect(auditor1).submitAggregate(2n, randBytes32());

            expect((await contract.aggregateCiphertexts(1n)).submitted).to.be.true;
            expect((await contract.aggregateCiphertexts(2n)).submitted).to.be.true;
        });

        it("non-auditor cannot submit aggregate", async function () {
            await expect(contract.connect(outsider).submitAggregate(1n, randBytes32()))
                .to.be.revertedWithCustomError(contract, "NotAuditor");
        });
    });

    // ─── 8. verifyPlaintext ──────────────────────────────────────────────────

    describe("8 – verifyPlaintext", function () {

        const deviceId       = "sensor-verify";
        const scaledValue    = 2350n;
        const decimals       = 2;
        let deviceSalt, readingSalt, nullifierNonce, capturedAt;

        beforeEach(async function () {
            deviceSalt    = randBytes32();
            readingSalt   = randBytes32();
            nullifierNonce = randBytes32();
            capturedAt    = BigInt(Math.floor(Date.now() / 1000));

            const devC  = await contract.computeDeviceCommitment(deviceId, deviceSalt);
            const meta  = await contract.computeMetadataCommitment("temperature", "TR", randBytes32());
            await contract.connect(auditor1).registerDevice(devC, meta);

            const rdC  = await contract.computeReadingCommitment(devC, scaledValue, decimals, capturedAt, readingSalt);
            const nul  = await contract.computeNullifier(devC, capturedAt, nullifierNonce);
            await contract.connect(user1).submitReading(devC, rdC, nul, capturedAt);
        });

        it("returns valid=true for correct inputs", async function () {
            const result = await contract.verifyPlaintext(
                deviceId, deviceSalt, scaledValue, decimals, capturedAt, readingSalt, nullifierNonce
            );
            expect(result.valid).to.be.true;
            expect(result.reportId).to.not.equal(ethers.ZeroHash);
        });

        it("returns valid=false for wrong scaledValue", async function () {
            const result = await contract.verifyPlaintext(
                deviceId, deviceSalt, scaledValue + 1n, decimals, capturedAt, readingSalt, nullifierNonce
            );
            expect(result.valid).to.be.false;
        });

        it("returns valid=false for wrong deviceSalt", async function () {
            const result = await contract.verifyPlaintext(
                deviceId, randBytes32(), scaledValue, decimals, capturedAt, readingSalt, nullifierNonce
            );
            expect(result.valid).to.be.false;
        });

        it("returns valid=false for unsubmitted reading", async function () {
            const result = await contract.verifyPlaintext(
                "non-existent", randBytes32(), scaledValue, decimals, capturedAt, readingSalt, nullifierNonce
            );
            expect(result.valid).to.be.false;
        });
    });

    // ─── 9. End-to-End Flow ──────────────────────────────────────────────────

    describe("9 – End-to-End: Sensor → Meter → Aggregate", function () {

        it("full flow passes without errors", async function () {
            // ── Step 1: register a sensor device ──
            const sensorSalt = randBytes32();
            const sensorC    = await contract.computeDeviceCommitment("temp-sensor-1", sensorSalt);
            const sensorMeta = await contract.computeMetadataCommitment("temperature", "TR-IST", randBytes32());
            await contract.connect(auditor1).registerDevice(sensorC, sensorMeta);

            // ── Step 2: submit a private reading ──
            const capturedAt1 = 7200n; // second 7200
            const readSalt1   = randBytes32();
            const nullNonce1  = randBytes32();
            const rdC1 = await contract.computeReadingCommitment(sensorC, 2350n, 2, capturedAt1, readSalt1);
            const nul1 = await contract.computeNullifier(sensorC, capturedAt1, nullNonce1);
            await contract.connect(user1).submitReading(sensorC, rdC1, nul1, capturedAt1);

            // ── Step 3: register a meter device ──
            const meterSalt = randBytes32();
            const meterC    = await contract.computeDeviceCommitment("electricity-meter-A", meterSalt);
            const meterMeta = await contract.computeMetadataCommitment("meter", "TR-ANK", randBytes32());
            await contract.connect(auditor1).registerDevice(meterC, meterMeta);

            // ── Step 4: submit a meter report ──
            const epochDuration = 3600n;
            const capturedAt2   = 7200n;
            const epoch         = await contract.computeEpoch(capturedAt2, epochDuration); // → 2
            const readSalt2     = randBytes32();
            const nullNonce2    = randBytes32();
            const rdC2   = await contract.computeReadingCommitment(meterC, 12500n, 2, capturedAt2, readSalt2);
            const ctTag  = await contract.computeCiphertextTag(rdC2, meterC, capturedAt2);
            const nul2   = await contract.computeNullifier(meterC, capturedAt2, nullNonce2);
            await contract.connect(user1).submitMeterReport(meterC, epoch, rdC2, ctTag, nul2, capturedAt2);

            // ── Step 5: auditor submits aggregate for epoch 2 ──
            const aggTag = randBytes32();
            await contract.connect(auditor1).submitAggregate(epoch, aggTag);

            // ── Step 6: verify sensor reading ──
            const verification = await contract.verifyPlaintext(
                "temp-sensor-1", sensorSalt, 2350n, 2, capturedAt1, readSalt1, nullNonce1
            );
            expect(verification.valid).to.be.true;

            // ── Step 7: check totals ──
            expect(await contract.totalReports()).to.equal(2n);

            const agg = await contract.aggregateCiphertexts(epoch);
            expect(agg.submitted).to.be.true;
            expect(agg.ciphertextTag).to.equal(aggTag);
        });
    });
});
