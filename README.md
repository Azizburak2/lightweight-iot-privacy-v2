# LightweightIoTPrivacy
### Blockchain-based Privacy-Preserving IoT Data Management

Privacy-preserving IoT sensor data submission on Ethereum.  
Device identities and readings are **never stored in plain text** — only
keccak256 commitments go on-chain. Nullifiers prevent replay attacks.

---

## Branch Information

| Item | Value |
|---|---|
| Repository | `<your-github-username>/lightweight-iot-privacy` |
| **Student branch** | `main` |
| Reference repository | https://github.com/stanbar/Blockchain-and-IoT-infrastructure-monitoring |
| Reference sub-folder | `smartgrid/` |

```bash
git clone <your-repo-url>
cd lightweight-iot-privacy
# already on the correct branch (main)
```

---

## Required Software

| Tool | Version | Download |
|---|---|---|
| Node.js | >= 18 | https://nodejs.org |
| npm | >= 9 (comes with Node.js) | — |
| Git | any | https://git-scm.com |

Check versions:
```
node --version
npm --version
```

---

## Installation

```
npm install
```

---

## Build (Compile the Smart Contract)

No internet connection required — uses the bundled JavaScript Solidity compiler.

```
node scripts/compile.js
```

Expected output:
```
Compiling LightweightIoTPrivacy.sol ...
Artifact written → artifacts/contracts/LightweightIoTPrivacy.sol/LightweightIoTPrivacy.json
✅  Compilation successful.
```

---

## Running the Project

Two terminals are required (keep Terminal 1 open the whole time).

**Terminal 1 — Start the local blockchain node:**
```
npx hardhat node
```
Wait until you see:
```
Started HTTP and WebSocket JSON-RPC server at http://127.0.0.1:8545
```

**Terminal 2 — open a new terminal in the same folder, then choose:**

### Run tests (55 tests)
```
npm test
```

### Run evaluation (instructor inputs)
```
node scripts/evaluate.js
```

### Run side-by-side comparison (reference vs student)
```
node scripts/compare.js
```

### Run end-to-end demo
```
node scripts/demo.js
```

---

## Evaluation Script — Instructor Guide

This is the main script for the 5-input evaluation.

```
node scripts/evaluate.js
```

The script deploys **both** contracts on the local node:
- **Reference:** `SmartGridGW` (stanbar/Blockchain-and-IoT-infrastructure-monitoring)
- **Student:** `LightweightIoTPrivacy`

Then it asks for 5 inputs one by one.

**For each input, choose an operation:**

```
Operations:
  1) register + submit reading      ← register a device, submit a sensor reading
  2) submit reading only            ← submit a reading for an existing device
  3) duplicate submission           ← try to submit twice (must be rejected)
  4) unauthorized access            ← non-admin tries aggregate (must be rejected)
  5) aggregate submission           ← authorized aggregate for an epoch
```

**Sample Input 1 — Register a device and submit a reading:**
```
Instructor choice: 1
Device ID: sensor-001
Reading value: 23.5
```

**Sample Output:**
```
✅ REF  │ status: 1  (Accepted)
✅ MINE │ status: 1  (Accepted)
Result: ✅ PASS (+10 points)
```

**Sample Input 2 — Duplicate rejection:**
```
Instructor choice: 3
Device ID: sensor-001
```

**Sample Output:**
```
✅ REF  │ duplicate rejected: true
✅ MINE │ duplicate rejected: true
Result: ✅ PASS (+10 points)
```

**Sample Input 3 — Unauthorized access:**
```
Instructor choice: 4
```

**Sample Output:**
```
✅ REF  │ unauthorized rejected: true
✅ MINE │ unauthorized rejected: true
Result: ✅ PASS (+10 points)
```

**Sample Input 4 — Aggregate submission:**
```
Instructor choice: 5
Region label: region-A
Epoch number: (press Enter for current epoch)
```

**Sample Output:**
```
✅ REF  │ aggregate stored: 1  (Pending)
✅ MINE │ aggregate stored: true
Result: ✅ PASS (+10 points)
```

**Final score display:**
```
══════════════════════════════════════════════════════════════════
  FINAL SCORE
══════════════════════════════════════════════════════════════════
  Test 1: ✅ PASS  +10
  Test 2: ✅ PASS  +10
  Test 3: ✅ PASS  +10
  Test 4: ✅ PASS  +10
  Test 5: ✅ PASS  +10

  TOTAL: 50 / 50 points
══════════════════════════════════════════════════════════════════
```

---

## Testing

```
npm test
```

Expected output:
```
  LightweightIoTPrivacy
    1 – Deployment
      ✔ sets deployer as owner
      ✔ sets initial auditor
      ... (55 tests total)

  55 passing (2s)
```

Test categories:

| # | Category | Tests |
|---|---|---|
| 1 | Deployment | 6 |
| 2 | Ownership & Auditor Management | 7 |
| 3 | Commitment Helpers | 8 |
| 4 | Device Management | 8 |
| 5 | Reading Submission | 9 |
| 6 | Meter Reports | 6 |
| 7 | Aggregate Submission | 5 |
| 8 | verifyPlaintext | 4 |
| 9 | End-to-End Flow | 1 |
| | **TOTAL** | **55** |

---

## Project Description

### What it does

LightweightIoTPrivacy is a Solidity smart contract for privacy-preserving
IoT sensor data management. It solves the problem of storing sensor readings
on a public blockchain without leaking device identities or measurement values.

### How privacy is achieved

1. **Device commitments** — `keccak256("IOT_DEVICE_V1", deviceId, salt)`  
   The device ID is never on-chain, only its hash.

2. **Reading commitments** — `keccak256("IOT_READING_V1", deviceC, value, decimals, ts, salt)`  
   The actual measurement value is never on-chain, only its hash.

3. **Nullifiers** — `keccak256("IOT_NULLIFIER_V1", deviceC, capturedAt, nonce)`  
   Each reading can only be submitted once (replay protection).

4. **Domain separation** — prefix strings like `"IOT_READING_V1"` prevent
   hash collisions between different commitment types.

5. **verifyPlaintext()** — an authorized party can prove a stored commitment
   matches specific plaintext values, without putting those values on-chain.

### Comparison with Reference

| Aspect | Reference (SmartGridGW) | This project |
|---|---|---|
| Authentication | ECDSA signature per report | Nullifier (no key management needed) |
| Duplicate prevention | Per (meterId, epoch) | Per epoch + global nullifier |
| Plaintext verification | Not available | `verifyPlaintext()` |
| Device metadata | Not tracked | On-chain metadata commitment |
| Threshold decryption | Committee 2-of-3 mock | Out of scope (lightweight design) |

---

## File Structure

```
lightweight-iot-privacy/
├── contracts/
│   └── LightweightIoTPrivacy.sol   ← main smart contract
├── test/
│   └── LightweightIoTPrivacy.test.js  ← 55 unit tests
├── scripts/
│   ├── compile.js    ← offline compilation (no internet needed)
│   ├── evaluate.js   ← INSTRUCTOR EVALUATION SCRIPT (5 inputs)
│   ├── compare.js    ← automated side-by-side comparison
│   ├── demo.js       ← end-to-end demo
│   └── deploy.js     ← deploy to local network
├── artifacts/
│   ├── SmartGridGW.json            ← compiled reference contract
│   └── contracts/LightweightIoTPrivacy.sol/
│       └── LightweightIoTPrivacy.json  ← compiled student contract
├── hardhat.config.js
├── package.json
└── README.md
```

---

## Dependencies

| Package | Version | Purpose |
|---|---|---|
| hardhat | ^2.22.0 | Ethereum development framework |
| @nomicfoundation/hardhat-toolbox | ^4.0.0 | Testing tools (Chai, ethers.js) |
| solc | ^0.8.24 | Offline Solidity compiler |

All installed with one command: `npm install`
