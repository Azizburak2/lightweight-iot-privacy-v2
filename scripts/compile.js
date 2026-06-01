// scripts/compile.js
// Offline compilation with the bundled JS solc — no network needed.
// Usage: node scripts/compile.js
//
// This mirrors the approach used in the reference implementation:
//   stanbar/Blockchain-and-IoT-infrastructure-monitoring (smartgrid/scripts/compile.js)

const solc = require("solc");
const fs   = require("fs");
const path = require("path");

// ── Read source ──────────────────────────────────────────────────────────────
const contractPath = path.join(__dirname, "..", "contracts", "LightweightIoTPrivacy.sol");
const source       = fs.readFileSync(contractPath, "utf8");

// ── Compile ──────────────────────────────────────────────────────────────────
const input = {
    language: "Solidity",
    sources: {
        "LightweightIoTPrivacy.sol": { content: source },
    },
    settings: {
        optimizer: { enabled: true, runs: 200 },
        outputSelection: {
            "*": { "*": ["abi", "evm.bytecode", "evm.deployedBytecode"] },
        },
    },
};

console.log("Compiling LightweightIoTPrivacy.sol ...");
const output = JSON.parse(solc.compile(JSON.stringify(input)));

// ── Check for errors ─────────────────────────────────────────────────────────
if (output.errors) {
    const errs = output.errors.filter((e) => e.severity === "error");
    if (errs.length) {
        console.error("Compilation errors:");
        errs.forEach((e) => console.error(e.formattedMessage));
        process.exit(1);
    }
    output.errors.forEach((e) => {
        if (e.severity === "warning") console.warn("[warn]", e.message);
    });
}

// ── Write artifact ────────────────────────────────────────────────────────────
const contract = output.contracts["LightweightIoTPrivacy.sol"]["LightweightIoTPrivacy"];

const outDir  = path.join(__dirname, "..", "artifacts", "contracts", "LightweightIoTPrivacy.sol");
fs.mkdirSync(outDir, { recursive: true });

const artifact = {
    _format:              "hh-sol-artifact-1",
    contractName:         "LightweightIoTPrivacy",
    sourceName:           "contracts/LightweightIoTPrivacy.sol",
    abi:                  contract.abi,
    bytecode:             "0x" + contract.evm.bytecode.object,
    deployedBytecode:     "0x" + contract.evm.deployedBytecode.object,
    linkReferences:       {},
    deployedLinkReferences: {},
};

const artifactPath = path.join(outDir, "LightweightIoTPrivacy.json");
fs.writeFileSync(artifactPath, JSON.stringify(artifact, null, 2));
console.log(`Artifact written → ${artifactPath}`);

// dbg file (minimal, required by Hardhat)
const dbgPath = path.join(outDir, "LightweightIoTPrivacy.dbg.json");
fs.writeFileSync(dbgPath, JSON.stringify({ _format: "hh-sol-dbg-1", buildInfo: "" }, null, 2));

console.log("✅  Compilation successful.");
