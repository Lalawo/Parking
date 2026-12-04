import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import {
  runLocalCoreDeploymentAgentOnce,
  signedReleasePayload,
  verifyLocalCoreReleaseSignature,
} from "./deployment-agent.ts";

test("release manifests require a valid Ed25519 signature and HTTPS URL", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const release = { version: "2.1.0", downloadUrl: "https://releases.example.test/local-core.zip", sha256: "a".repeat(64) };
  const signature = sign(null, Buffer.from(signedReleasePayload(release)), privateKey).toString("base64");
  assert.equal(verifyLocalCoreReleaseSignature({ ...release, signature }, publicKey.export({ type: "spki", format: "pem" }).toString()), true);
  assert.equal(verifyLocalCoreReleaseSignature({ ...release, signature, downloadUrl: "http://releases.example.test/a.zip" }, publicKey.export({ type: "spki", format: "pem" }).toString()), false);
  assert.equal(verifyLocalCoreReleaseSignature({ ...release, signature: "invalid" }, publicKey.export({ type: "spki", format: "pem" }).toString()), false);
});

test("agent does not download or install an unverified command", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const release = {
    version: "2.1.0",
    downloadUrl: "https://releases.example.test/local-core.zip",
    sha256: "a".repeat(64),
  };
  const signature = sign(null, Buffer.from(signedReleasePayload(release)), privateKey).toString("base64");
  let downloadCount = 0;
  let installCount = 0;
  const fetchImpl = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/agent/poll")) return Response.json({ command: {
      deploymentInstallationId: 2, lotId: 9, kind: "update", ...release, signature: "invalid", claimedAt: new Date().toISOString(),
    } });
    if (url.endsWith("/agent/report")) return Response.json({ status: "failed", deploymentStatus: "stopped", nextWaveQueued: false });
    downloadCount += 1;
    return new Response("package");
  };
  const result = await runLocalCoreDeploymentAgentOnce({
    cloudBase: "https://cloud.example.test", syncToken: "unit-test-token", lotId: 9, softwareVersion: "1.0.0",
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    executeInstaller: async () => { installCount += 1; },
    fetchImpl,
  });
  assert.equal(result, "failed");
  assert.equal(downloadCount, 0);
  assert.equal(installCount, 0);
});

test("agent installs only a signed package with the declared digest, then reports verified health", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const packageBytes = Buffer.from("signed test release package");
  const release = {
    version: "2.1.0",
    downloadUrl: "https://releases.example.test/local-core.zip",
    sha256: createHash("sha256").update(packageBytes).digest("hex"),
  };
  const signature = sign(null, Buffer.from(signedReleasePayload(release)), privateKey).toString("base64");
  const reports = [];
  let installCount = 0;
  const fetchImpl = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/agent/poll")) return Response.json({ command: {
      deploymentInstallationId: 3, lotId: 9, kind: "update", ...release, signature, claimedAt: new Date().toISOString(),
    } });
    if (url.endsWith("/agent/report")) {
      reports.push(JSON.parse(init.body));
      return Response.json({ status: "healthy", deploymentStatus: "completed", nextWaveQueued: false });
    }
    return new Response(packageBytes);
  };
  const originalVersion = process.env.LOCAL_CORE_VERSION;
  process.env.LOCAL_CORE_VERSION = "2.1.0";
  try {
    const result = await runLocalCoreDeploymentAgentOnce({
      cloudBase: "https://cloud.example.test", syncToken: "unit-test-token", lotId: 9, softwareVersion: "1.0.0",
      publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
      executeInstaller: async () => { installCount += 1; },
      verifyLocalHealth: async () => ({ heartbeatOk: true, syncOk: true }),
      fetchImpl,
    });
    assert.equal(result, "completed");
    assert.equal(installCount, 1);
    assert.equal(reports.length, 2);
    assert.equal(reports[0].outcome, "health_check_started");
    assert.equal(reports[1].outcome, "health_check");
    assert.equal(reports[1].softwareVersion, "2.1.0");
  } finally {
    if (originalVersion === undefined) delete process.env.LOCAL_CORE_VERSION;
    else process.env.LOCAL_CORE_VERSION = originalVersion;
  }
});

test("agent rejects a package whose digest differs from its signed manifest", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const release = {
    version: "2.1.0",
    downloadUrl: "https://releases.example.test/local-core.zip",
    sha256: createHash("sha256").update("expected package").digest("hex"),
  };
  const signature = sign(null, Buffer.from(signedReleasePayload(release)), privateKey).toString("base64");
  let installCount = 0;
  let reportedOutcome;
  const fetchImpl = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/agent/poll")) return Response.json({ command: {
      deploymentInstallationId: 4, lotId: 9, kind: "update", ...release, signature, claimedAt: new Date().toISOString(),
    } });
    if (url.endsWith("/agent/report")) {
      reportedOutcome = JSON.parse(init.body).outcome;
      return Response.json({ status: "rollback_queued", deploymentStatus: "rolling_back", nextWaveQueued: false });
    }
    return new Response("wrong package");
  };
  const result = await runLocalCoreDeploymentAgentOnce({
    cloudBase: "https://cloud.example.test", syncToken: "unit-test-token", lotId: 9, softwareVersion: "1.0.0",
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    executeInstaller: async () => { installCount += 1; },
    fetchImpl,
  });
  assert.equal(result, "failed");
  assert.equal(installCount, 0);
  assert.equal(reportedOutcome, "failed");
});

test("agent resumes a post-restart health check without reinstalling the package", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const release = {
    version: "2.1.0",
    downloadUrl: "https://releases.example.test/local-core.zip",
    sha256: "a".repeat(64),
  };
  const signature = sign(null, Buffer.from(signedReleasePayload(release)), privateKey).toString("base64");
  const reports = [];
  let downloadCount = 0;
  let installCount = 0;
  const fetchImpl = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/agent/poll")) return Response.json({ command: {
      deploymentInstallationId: 5, lotId: 9, kind: "health_check", ...release, signature, claimedAt: new Date().toISOString(),
    } });
    if (url.endsWith("/agent/report")) {
      reports.push(JSON.parse(init.body));
      return Response.json({ status: "healthy", deploymentStatus: "completed", nextWaveQueued: false });
    }
    downloadCount += 1;
    return new Response("unexpected download");
  };
  const originalVersion = process.env.LOCAL_CORE_VERSION;
  process.env.LOCAL_CORE_VERSION = "2.1.0";
  try {
    const result = await runLocalCoreDeploymentAgentOnce({
      cloudBase: "https://cloud.example.test", syncToken: "unit-test-token", lotId: 9, softwareVersion: "2.1.0",
      publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
      executeInstaller: async () => { installCount += 1; },
      verifyLocalHealth: async () => ({ heartbeatOk: true, syncOk: true }),
      fetchImpl,
    });
    assert.equal(result, "completed");
    assert.equal(downloadCount, 0);
    assert.equal(installCount, 0);
    assert.equal(reports[0].outcome, "health_check_started");
    assert.equal(reports[1].outcome, "health_check");
  } finally {
    if (originalVersion === undefined) delete process.env.LOCAL_CORE_VERSION;
    else process.env.LOCAL_CORE_VERSION = originalVersion;
  }
});
