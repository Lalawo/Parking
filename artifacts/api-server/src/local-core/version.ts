type ParsedVersion = {
  numbers: bigint[];
  prerelease: string[] | null;
};

function parseVersion(version: string): ParsedVersion | null {
  const match = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(version.trim());
  if (!match) return null;
  return {
    numbers: match[1].split(".").map((part) => BigInt(part)),
    prerelease: match[2] ? match[2].split(".") : null,
  };
}

function comparePrerelease(left: string[] | null, right: string[] | null) {
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    if (left[index] === undefined) return -1;
    if (right[index] === undefined) return 1;
    if (left[index] === right[index]) continue;
    const leftNumeric = /^\d+$/.test(left[index]);
    const rightNumeric = /^\d+$/.test(right[index]);
    if (leftNumeric && rightNumeric) {
      const a = BigInt(left[index]);
      const b = BigInt(right[index]);
      return a < b ? -1 : 1;
    }
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    return left[index] < right[index] ? -1 : 1;
  }
  return 0;
}

export function compareLocalCoreVersions(left: string, right: string): number | null {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return null;
  for (let index = 0; index < Math.max(a.numbers.length, b.numbers.length); index += 1) {
    const leftPart = a.numbers[index] ?? 0n;
    const rightPart = b.numbers[index] ?? 0n;
    if (leftPart !== rightPart) return leftPart < rightPart ? -1 : 1;
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

export function requiresLocalCoreUpgrade(installedVersion: string | null, minimumVersion: string | null) {
  if (!installedVersion || !minimumVersion) return false;
  const comparison = compareLocalCoreVersions(installedVersion, minimumVersion);
  return comparison !== null && comparison < 0;
}
