// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title  LightweightIoTPrivacy
 * @notice Privacy-preserving IoT sensor data management on Ethereum.
 *
 * Design goals:
 *  - Device identities are never stored in plain text; only keccak256
 *    commitments are written on-chain.
 *  - Readings are committed with a salt; the plaintext is never visible.
 *  - Nullifiers prevent any reading from being submitted twice.
 *  - An auditor role can register/deactivate devices and submit aggregate
 *    ciphertexts for billing / analysis.
 *
 * Comparison with reference (stanbar/Blockchain-and-IoT-infrastructure-monitoring):
 *  - Reference uses Stellar + Hyperledger Fabric with dependent wallets.
 *  - This contract runs on EVM and adds explicit privacy: commitments,
 *    nullifiers, and domain-separated hashing.
 */
contract LightweightIoTPrivacy {

    // ─────────────────────────── custom errors ───────────────────────────────

    error NotOwner();
    error NotAuditor();
    error ZeroAddress();
    error EmptyCommitment();
    error DeviceAlreadyRegistered();
    error DeviceNotActive();
    error NullifierAlreadyUsed();
    error DuplicateMeterEpochReport();
    error AggregateAlreadySubmitted();
    error InvalidEpochDuration();
    error UnknownReport();

    // ─────────────────────────── events ──────────────────────────────────────

    event OwnershipTransferred(
        address indexed previousOwner,
        address indexed newOwner
    );
    event AuditorUpdated(address indexed auditor, bool enabled);

    event DeviceRegistered(
        bytes32 indexed deviceCommitment,
        bytes32         metadataCommitment,
        address indexed auditor
    );
    event DeviceMetadataUpdated(
        bytes32 indexed deviceCommitment,
        bytes32         metadataCommitment,
        address indexed auditor
    );
    event DeviceDeactivated(
        bytes32 indexed deviceCommitment,
        address indexed auditor
    );

    event ReadingSubmitted(
        bytes32 indexed reportId,
        bytes32 indexed deviceCommitment,
        bytes32         readingCommitment,
        bytes32 indexed nullifier,
        uint64          capturedAt,
        address         submitter
    );
    event MeterReportAccepted(
        bytes32 indexed meterId,
        uint256 indexed epoch,
        bytes32         commitment,
        bytes32         ciphertextTag,
        bytes32 indexed nullifier
    );
    event AggregateSubmitted(
        uint256 indexed epoch,
        bytes32 indexed aggregateId,
        bytes32         aggregateCiphertextTag,
        address indexed auditor
    );

    // ─────────────────────────── types ───────────────────────────────────────

    enum ReportStatus { Unknown, Accepted }

    struct Device {
        bool    active;
        bytes32 metadataCommitment;
        uint64  registeredAt;
    }

    struct PrivateReading {
        bytes32 deviceCommitment;
        bytes32 readingCommitment;
        bytes32 nullifier;
        uint64  capturedAt;
        uint64  submittedAt;
        address submitter;
    }

    struct MeterReport {
        ReportStatus status;
        bytes32 commitment;
        bytes32 ciphertextTag;
        bytes32 nullifier;
        uint64  capturedAt;
        address submitter;
    }

    struct AggregateData {
        bool    submitted;
        bytes32 aggregateId;
        bytes32 ciphertextTag;
        uint64  submittedAt;
        address auditor;
    }

    // ─────────────────────────── state ───────────────────────────────────────

    address public owner;
    uint256 public totalReports;

    mapping(address => bool)          public auditors;
    mapping(bytes32 => Device)        public devices;
    mapping(bytes32 => bool)          public usedNullifiers;
    mapping(uint256 => AggregateData) public aggregateCiphertexts;

    mapping(bytes32 => PrivateReading)                    private _reports;
    mapping(bytes32 => mapping(uint256 => MeterReport))   private _meterReports;

    // ─────────────────────────── modifiers ───────────────────────────────────

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyAuditor() {
        if (!auditors[msg.sender]) revert NotAuditor();
        _;
    }

    // ─────────────────────────── constructor ─────────────────────────────────

    constructor(address initialAuditor) {
        owner = msg.sender;
        auditors[msg.sender] = true;

        if (initialAuditor != address(0)) {
            auditors[initialAuditor] = true;
            emit AuditorUpdated(initialAuditor, true);
        }

        emit OwnershipTransferred(address(0), msg.sender);
        emit AuditorUpdated(msg.sender, true);
    }

    // ─────────────────────────── ownership ───────────────────────────────────

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function setAuditor(address auditor, bool enabled) external onlyOwner {
        if (auditor == address(0)) revert ZeroAddress();
        auditors[auditor] = enabled;
        emit AuditorUpdated(auditor, enabled);
    }

    // ─────────────────────────── device management ───────────────────────────

    /// @notice Register a new device commitment (auditor only).
    function registerDevice(
        bytes32 deviceCommitment,
        bytes32 metadataCommitment
    ) external onlyAuditor {
        _requireNonZero(deviceCommitment);
        if (devices[deviceCommitment].registeredAt != 0) revert DeviceAlreadyRegistered();

        devices[deviceCommitment] = Device({
            active:             true,
            metadataCommitment: metadataCommitment,
            registeredAt:       uint64(block.timestamp)
        });
        emit DeviceRegistered(deviceCommitment, metadataCommitment, msg.sender);
    }

    /// @notice Update the metadata commitment of a registered device (auditor only).
    function updateDeviceMetadata(
        bytes32 deviceCommitment,
        bytes32 metadataCommitment
    ) external onlyAuditor {
        _requireActive(deviceCommitment);
        devices[deviceCommitment].metadataCommitment = metadataCommitment;
        emit DeviceMetadataUpdated(deviceCommitment, metadataCommitment, msg.sender);
    }

    /// @notice Deactivate a device so it can no longer submit readings (auditor only).
    function deactivateDevice(bytes32 deviceCommitment) external onlyAuditor {
        _requireActive(deviceCommitment);
        devices[deviceCommitment].active = false;
        emit DeviceDeactivated(deviceCommitment, msg.sender);
    }

    // ─────────────────────────── reading submission ───────────────────────────

    /**
     * @notice Submit a privacy-preserving sensor reading.
     * @param deviceCommitment  keccak256 commitment of the device identity.
     * @param readingCommitment keccak256 commitment of (deviceCommitment, value, decimals, capturedAt, salt).
     * @param nullifier         One-time value preventing replay.
     * @param capturedAt        UNIX timestamp of the measurement.
     * @return reportId         Unique report identifier.
     */
    function submitReading(
        bytes32 deviceCommitment,
        bytes32 readingCommitment,
        bytes32 nullifier,
        uint64  capturedAt
    ) external returns (bytes32 reportId) {
        _requireActive(deviceCommitment);
        _requireNonZero(readingCommitment);
        _requireNonZero(nullifier);
        if (usedNullifiers[nullifier]) revert NullifierAlreadyUsed();

        reportId = computeReportId(deviceCommitment, nullifier);
        usedNullifiers[nullifier] = true;

        _reports[reportId] = PrivateReading({
            deviceCommitment:  deviceCommitment,
            readingCommitment: readingCommitment,
            nullifier:         nullifier,
            capturedAt:        capturedAt,
            submittedAt:       uint64(block.timestamp),
            submitter:         msg.sender
        });

        unchecked { totalReports++; }

        emit ReadingSubmitted(
            reportId, deviceCommitment, readingCommitment,
            nullifier, capturedAt, msg.sender
        );
    }

    /**
     * @notice Submit a per-epoch meter report (one report per meterId+epoch).
     *         Also stores a PrivateReading so getReport() works too.
     */
    function submitMeterReport(
        bytes32 meterId,
        uint256 epoch,
        bytes32 commitment,
        bytes32 ciphertextTag,
        bytes32 nullifier,
        uint64  capturedAt
    ) external returns (bytes32 reportId) {
        _requireActive(meterId);
        _requireNonZero(commitment);
        _requireNonZero(ciphertextTag);

        if (_meterReports[meterId][epoch].status != ReportStatus.Unknown)
            revert DuplicateMeterEpochReport();
        if (usedNullifiers[nullifier]) revert NullifierAlreadyUsed();

        reportId = computeReportId(meterId, nullifier);
        usedNullifiers[nullifier] = true;

        _meterReports[meterId][epoch] = MeterReport({
            status:        ReportStatus.Accepted,
            commitment:    commitment,
            ciphertextTag: ciphertextTag,
            nullifier:     nullifier,
            capturedAt:    capturedAt,
            submitter:     msg.sender
        });

        _reports[reportId] = PrivateReading({
            deviceCommitment:  meterId,
            readingCommitment: commitment,
            nullifier:         nullifier,
            capturedAt:        capturedAt,
            submittedAt:       uint64(block.timestamp),
            submitter:         msg.sender
        });

        unchecked { totalReports++; }

        emit ReadingSubmitted(reportId, meterId, commitment, nullifier, capturedAt, msg.sender);
        emit MeterReportAccepted(meterId, epoch, commitment, ciphertextTag, nullifier);
    }

    /**
     * @notice Submit the aggregate ciphertext for an epoch (auditor only).
     *         One aggregate per epoch; cannot overwrite.
     */
    function submitAggregate(
        uint256 epoch,
        bytes32 aggregateCiphertextTag
    ) external onlyAuditor returns (bytes32 aggregateId) {
        if (aggregateCiphertexts[epoch].submitted) revert AggregateAlreadySubmitted();

        aggregateId = computeAggregateId(epoch, aggregateCiphertextTag);

        aggregateCiphertexts[epoch] = AggregateData({
            submitted:    true,
            aggregateId:  aggregateId,
            ciphertextTag: aggregateCiphertextTag,
            submittedAt:  uint64(block.timestamp),
            auditor:      msg.sender
        });

        emit AggregateSubmitted(epoch, aggregateId, aggregateCiphertextTag, msg.sender);
    }

    // ─────────────────────────── queries ─────────────────────────────────────

    function getReport(bytes32 reportId)
        external view returns (PrivateReading memory report)
    {
        report = _reports[reportId];
        if (report.submittedAt == 0) revert UnknownReport();
    }

    function getMeterReport(bytes32 meterId, uint256 epoch)
        external view returns (MeterReport memory report)
    {
        report = _meterReports[meterId][epoch];
        if (report.status == ReportStatus.Unknown) revert UnknownReport();
    }

    // ─────────────────────────── pure commitment helpers ─────────────────────

    /// @notice Hash (deviceId, deviceSalt) → device commitment.
    function computeDeviceCommitment(
        string calldata deviceId,
        bytes32         deviceSalt
    ) external pure returns (bytes32) {
        return keccak256(abi.encode("IOT_DEVICE_V1", deviceId, deviceSalt));
    }

    /// @notice Hash (deviceType, region, salt) → metadata commitment.
    function computeMetadataCommitment(
        string calldata deviceType,
        string calldata region,
        bytes32         metadataSalt
    ) external pure returns (bytes32) {
        return keccak256(abi.encode("IOT_METADATA_V1", deviceType, region, metadataSalt));
    }

    /// @notice Hash (deviceCommitment, scaledValue, decimals, capturedAt, salt) → reading commitment.
    function computeReadingCommitment(
        bytes32 deviceCommitment,
        int256  scaledValue,
        uint8   decimals,
        uint64  capturedAt,
        bytes32 readingSalt
    ) external pure returns (bytes32) {
        return keccak256(
            abi.encode(
                "IOT_READING_V1",
                deviceCommitment,
                scaledValue,
                decimals,
                capturedAt,
                readingSalt
            )
        );
    }

    /// @notice Derive the one-time nullifier for a reading.
    function computeNullifier(
        bytes32 deviceCommitment,
        uint64  capturedAt,
        bytes32 nullifierNonce
    ) external pure returns (bytes32) {
        return keccak256(
            abi.encode("IOT_NULLIFIER_V1", deviceCommitment, capturedAt, nullifierNonce)
        );
    }

    /// @notice Derive a globally unique report ID.
    function computeReportId(
        bytes32 deviceCommitment,
        bytes32 nullifier
    ) public pure returns (bytes32) {
        return keccak256(abi.encode("IOT_REPORT_V1", deviceCommitment, nullifier));
    }

    /// @notice Derive the aggregate ID for an epoch.
    function computeAggregateId(
        uint256 epoch,
        bytes32 aggregateCiphertextTag
    ) public pure returns (bytes32) {
        return keccak256(abi.encode("IOT_AGGREGATE_V1", epoch, aggregateCiphertextTag));
    }

    /// @notice Derive the ciphertext tag from a reading commitment (for meter reports).
    function computeCiphertextTag(
        bytes32 readingCommitment,
        bytes32 deviceCommitment,
        uint64  capturedAt
    ) external pure returns (bytes32) {
        return keccak256(
            abi.encode(
                "IOT_CIPHERTEXT_TAG_V1",
                readingCommitment,
                deviceCommitment,
                capturedAt
            )
        );
    }

    /// @notice Compute the epoch index for a given timestamp and epoch duration.
    function computeEpoch(
        uint64 capturedAt,
        uint64 epochDuration
    ) external pure returns (uint256) {
        if (epochDuration == 0) revert InvalidEpochDuration();
        return capturedAt / epochDuration;
    }

    // ─────────────────────────── verification ─────────────────────────────────

    /**
     * @notice Verify that plaintext inputs match a previously submitted report.
     * @dev    Re-derives all commitments from plaintext and compares with chain state.
     *         Never stores plaintext on-chain.
     * @return valid    True if the report exists and all fields match.
     * @return reportId The on-chain report identifier derived from the inputs.
     */
    function verifyPlaintext(
        string calldata deviceId,
        bytes32         deviceSalt,
        int256          scaledValue,
        uint8           decimals,
        uint64          capturedAt,
        bytes32         readingSalt,
        bytes32         nullifierNonce
    ) external view returns (bool valid, bytes32 reportId) {
        bytes32 devC = keccak256(abi.encode("IOT_DEVICE_V1", deviceId, deviceSalt));
        bytes32 nul  = keccak256(abi.encode("IOT_NULLIFIER_V1", devC, capturedAt, nullifierNonce));
        bytes32 rdC  = keccak256(
            abi.encode("IOT_READING_V1", devC, scaledValue, decimals, capturedAt, readingSalt)
        );

        reportId = computeReportId(devC, nul);

        PrivateReading storage r = _reports[reportId];
        valid = r.submittedAt != 0
            && r.deviceCommitment  == devC
            && r.readingCommitment == rdC
            && r.nullifier         == nul
            && r.capturedAt        == capturedAt;
    }

    // ─────────────────────────── internal helpers ─────────────────────────────

    function _requireActive(bytes32 deviceCommitment) internal view {
        if (!devices[deviceCommitment].active) revert DeviceNotActive();
    }

    function _requireNonZero(bytes32 value) internal pure {
        if (value == bytes32(0)) revert EmptyCommitment();
    }
}
