import { createHash, verify } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type SignedLocalCoreRelease = {
  version: string;
  downloadUrl: string;
  sha256: string;
  signature: string;
};

export function signedReleasePayload(release: Pick<SignedLocalCoreRelease, "version" | "downloadUrl" | "sha256">) {
  return JSON.stringify([release.version, release.downloadUrl, release.sha256.toLowerCase()]);
}

export function verifyLocalCoreReleaseSignature(
  release: SignedLocalCoreRelease,
  publicKeyPem = process.env.LOCAL_CORE_RELEASE_PUBLIC_KEY,
) {
  if (!publicKeyPem || !/^[a-f0-9]{64}$/i.test(release.sha256)) return false;
  try {
    const url = new URL(release.downloadUrl);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    return verify(
      null,
      Buffer.from(signedReleasePayload(release)),
      publicKeyPem,
      Buffer.from(release.signature, "base64"),
    );
  } catch {
    return false;
  }
}

type AgentCommand = SignedLocalCoreRelease & {
  deploymentInstallationId: number;
  lotId: number;
  kind: "update" | "rollback" | "health_check";
  claimedAt: string;
};

type AgentFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

type AgentOptions = {
  cloudBase: string;
  syncToken: string;
  lotId: number;
  softwareVersion: string | null;
  publicKeyPem?: string;
  installerCommand?: string;
  localHealthUrl?: string;
  fetchImpl?: AgentFetch;
  executeInstaller?: (packagePath: string, version: string, kind: string) => Promise<void>;
  verifyLocalHealth?: () => Promise<{ heartbeatOk: boolean; syncOk: boolean }>;
};

function splitConfiguredCommand(value: string, packagePath: string, version: string, kind: string) {
  if (!value.includes("{package}")) {
    throw new Error("LOCAL_CORE_INSTALL_COMMAND must include the {package} argument placeholder.");
  }
  const parts = value.match(/(?:[^\s"]+|"[^"]*")+/g)?.map((part) => part.replace(/^"|"$/g, "")) ?? [];
  if (!parts.length) throw new Error("LOCAL_CORE_INSTALL_COMMAND is empty.");
  return {
    executable: parts[0],
    args: parts.slice(1).map((arg) => arg
      .replaceAll("{package}", packagePath)
      .replaceAll("{version}", version)
      .replaceAll("{kind}", kind)),
  };
}

async function readPackageBytes(response: Response) {
  const maxBytes = 200 * 1024 * 1024;
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (declaredLength > maxBytes) throw new Error("The signed package exceeds the 200 MB limit.");
  if (!response.body) throw new Error("The package response did not contain a readable body.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw new Error("The signed package exceeds the 200 MB limit.");
    }
    chunks.push(value);
  }
  if (totalBytes === 0) throw new Error("The package is empty.");
  return Buffer.concat(chunks, totalBytes);
}

async function executeConfiguredInstaller(packagePath: string, version: string, kind: string, configured = process.env.LOCAL_CORE_INSTALL_COMMAND) {
  if (!configured) throw new Error("LOCAL_CORE_INSTALL_COMMAND is not configured on this Local Core host.");
  const { executable, args } = splitConfiguredCommand(configured, packagePath, version, kind);
  await execFileAsync(executable!, args, { timeout: 15 * 60_000, windowsHide: true, maxBuffer: 2_000_000 });
}

export async function runLocalCoreDeploymentAgentOnce(options: AgentOptions): Promise<"idle" | "completed" | "failed"> {
  const base = options.cloudBase.replace(/\/+$/, "");
  const fetcher = options.fetchImpl ?? fetch;
  const authHeaders = { authorization: `Bearer ${options.syncToken}`, "content-type": "application/json" };
  const poll = await fetcher(`${base}/api/local-core/agent/poll`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ lotId: options.lotId, softwareVersion: options.softwareVersion }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!poll.ok) throw new Error(`Deployment poll returned HTTP ${poll.status}.`);
  const { command } = await poll.json() as { command: AgentCommand | null };
  if (!command) return "idle";

  const report = async (payload: Record<string, unknown>) => {
    const response = await fetcher(`${base}/api/local-core/agent/report`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        deploymentInstallationId: command.deploymentInstallationId,
        lotId: command.lotId,
        ...payload,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`Deployment result report returned HTTP ${response.status}.`);
  };

  let tempDirectory: string | undefined;
  try {
    if (!verifyLocalCoreReleaseSignature(command, options.publicKeyPem)) {
      throw new Error("The package signature is invalid or the trusted release public key is not configured.");
    }
    if (command.kind !== "health_check") {
      if (!options.executeInstaller && (!options.installerCommand || !options.installerCommand.includes("{package}"))) {
        throw new Error("LOCAL_CORE_INSTALL_COMMAND is not configured on this Local Core host.");
      }
      const packageResponse = await fetcher(command.downloadUrl, {
        redirect: "error",
        signal: AbortSignal.timeout(120_000),
      });
      if (!packageResponse.ok) throw new Error(`Package download returned HTTP ${packageResponse.status}.`);
      const bytes = await readPackageBytes(packageResponse);
      const digest = createHash("sha256").update(bytes).digest("hex");
      if (digest !== command.sha256.toLowerCase()) throw new Error("The package SHA-256 does not match the signed release.");
      tempDirectory = await mkdtemp(join(tmpdir(), "parkos-local-core-"));
      const packagePath = join(tempDirectory, "release.package");
      await writeFile(packagePath, bytes, { flag: "wx", mode: 0o600 });
      if (options.executeInstaller) await options.executeInstaller(packagePath, command.version, command.kind);
      else await executeConfiguredInstaller(packagePath, command.version, command.kind, options.installerCommand);
    }

    await report({ outcome: "health_check_started", softwareVersion: process.env.LOCAL_CORE_VERSION ?? null });
    const localHealth = options.verifyLocalHealth
      ? await options.verifyLocalHealth()
      : {
          heartbeatOk: (await fetcher(options.localHealthUrl ?? "http://127.0.0.1:5000/api/healthz", {
            cache: "no-store",
            signal: AbortSignal.timeout(10_000),
          })).ok,
          syncOk: (await fetcher(`${base}/api/healthz`, { cache: "no-store", signal: AbortSignal.timeout(10_000) })).ok,
        };
    const reportedVersion = process.env.LOCAL_CORE_VERSION ?? null;
    const healthConfirmed = localHealth.heartbeatOk && localHealth.syncOk && reportedVersion === command.version;
    await report({
      outcome: healthConfirmed ? "health_check" : "failed",
      softwareVersion: reportedVersion,
      heartbeatOk: localHealth.heartbeatOk,
      syncOk: localHealth.syncOk,
      ...(!healthConfirmed ? {
        errorMessage: reportedVersion !== command.version
          ? `The running Local Core reported version ${reportedVersion ?? "unknown"}, expected ${command.version}.`
          : "Post-update heartbeat or cloud sync health check failed.",
      } : {}),
    });
    return healthConfirmed ? "completed" : "failed";
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message.slice(0, 2000) : "Unknown installation error.";
    await report({ outcome: "failed", softwareVersion: options.softwareVersion, errorMessage });
    return "failed";
  } finally {
    if (tempDirectory) {
      const ignored = await rm(tempDirectory, { recursive: true, force: true }).catch(() => undefined);
      void ignored;
    }
  }
}
