import { and, eq } from "drizzle-orm";
import { db, platformAdminConfigsTable } from "@workspace/db";
import type { Request, Response } from "express";
export { findUnregisteredApiPrefixes } from "./api-route-registry";

type RuntimeConfig = {
  id: number;
  category: string;
  configKey: string;
  status: string;
  enabled: boolean;
  configuration: Record<string, unknown>;
};

let cachedConfigs: RuntimeConfig[] | null = null;
let cacheExpiresAt = 0;
let pendingLoad: Promise<RuntimeConfig[]> | null = null;
let cacheGeneration = 0;
const CACHE_TTL_MS = 5_000;
const PORTAL_MODULE_SETTINGS_PATH = "/super-admin/system-config/portal-modules";
const rateWindows = new Map<string, { startedAt: number; count: number }>();

export function invalidatePlatformRuntimePolicy() {
  cacheGeneration += 1;
  cachedConfigs = null;
  cacheExpiresAt = 0;
  pendingLoad = null;
  rateWindows.clear();
}

async function loadRuntimeConfigs(): Promise<RuntimeConfig[]> {
  if (cachedConfigs && cacheExpiresAt > Date.now()) return cachedConfigs;
  if (pendingLoad) return pendingLoad;
  const generation = cacheGeneration;
  const load = db.select({
    id: platformAdminConfigsTable.id,
    category: platformAdminConfigsTable.category,
    configKey: platformAdminConfigsTable.configKey,
    status: platformAdminConfigsTable.status,
    enabled: platformAdminConfigsTable.enabled,
    configuration: platformAdminConfigsTable.configuration,
  }).from(platformAdminConfigsTable)
    .where(and(
      eq(platformAdminConfigsTable.status, "published"),
      eq(platformAdminConfigsTable.enabled, true),
    ))
    .then((rows) => rows as RuntimeConfig[]);
  pendingLoad = load;
  try {
    const configs = await load;
    if (generation === cacheGeneration) {
      cachedConfigs = configs;
      cacheExpiresAt = Date.now() + CACHE_TTL_MS;
    }
    return configs;
  } finally {
    if (pendingLoad === load) pendingLoad = null;
  }
}

function currentEnvironment() {
  if (process.env.PARKOS_ENVIRONMENT === "staging") return "staging";
  return process.env.NODE_ENV === "production" ? "production" : "development";
}

function matchesPrefix(path: string, prefix: unknown): boolean {
  if (typeof prefix !== "string" || !prefix.startsWith("/")) return false;
  return path === prefix || path.startsWith(`${prefix.replace(/\/+$/, "")}/`);
}

function rolloutBucket(userId: number, key: string) {
  let hash = 2166136261;
  for (const char of `${userId}:${key}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 100;
}

function featureEnabledForUser(config: RuntimeConfig, user: NonNullable<Request["auth"]>) {
  const values = config.configuration;
  if (typeof values.moduleKey === "string") {
    if (user.role === "super_admin" && PORTAL_MODULE_SETTINGS_PATH === values.menuPath) return true;
    const portalAccess = values.portalAccess;
    return Boolean(portalAccess && typeof portalAccess === "object" && !Array.isArray(portalAccess) &&
      (portalAccess as Record<string, unknown>)[user.role] === true);
  }
  if (user.role === "super_admin") return true;
  const environments = Array.isArray(values.environments) ? values.environments : [];
  if (environments.length && !environments.includes(currentEnvironment())) return true;
  const targetRoles = Array.isArray(values.targetRoles) ? values.targetRoles : [];
  if (targetRoles.length && !targetRoles.includes(user.role)) return false;
  const percent = Number(values.rolloutPercent ?? 0);
  return Number.isFinite(percent) && percent >= 100
    ? true
    : Number.isFinite(percent) && percent > 0 && rolloutBucket(user.userId, config.configKey) < percent;
}

function featureAppliesToUser(config: RuntimeConfig, user: NonNullable<Request["auth"]>) {
  const values = config.configuration;
  if (typeof values.moduleKey !== "string") return true;
  const access = values.portalAccess;
  return Boolean(
    values.portalRole === user.role ||
    (access && typeof access === "object" && !Array.isArray(access) &&
      Object.prototype.hasOwnProperty.call(access, user.role)),
  );
}

export async function getDisabledMenuPaths(user: NonNullable<Request["auth"]>) {
  const configs = await loadRuntimeConfigs();
  return configs.filter((config) => config.category === "feature_flag" &&
    featureAppliesToUser(config, user) &&
    !featureEnabledForUser(config, user))
    .flatMap((config) => {
      const paths = Array.isArray(config.configuration.menuPaths)
        ? config.configuration.menuPaths
        : [config.configuration.menuPath];
      return paths.filter((path): path is string => typeof path === "string" && path !== PORTAL_MODULE_SETTINGS_PATH);
    });
}

export async function isMenuPathEnabled(user: NonNullable<Request["auth"]>, path: string) {
  if (path === PORTAL_MODULE_SETTINGS_PATH) return true;
  const configs = await loadRuntimeConfigs();
  const applicable = configs.filter((config) => config.category === "feature_flag" &&
    featureAppliesToUser(config, user) &&
    (config.configuration.menuPath === path ||
      (Array.isArray(config.configuration.menuPaths) && config.configuration.menuPaths.includes(path))));
  return applicable.every((config) => featureEnabledForUser(config, user));
}

export async function enforcePlatformRuntimePolicy(req: Request, res: Response): Promise<boolean> {
  if (!req.auth || req.path === "/platform-admin/runtime/features" || req.path.startsWith("/platform-admin/")) return true;
  const user = req.auth;
  const configs = await loadRuntimeConfigs();
  const matchingFeatureModules = configs.filter((config) => {
    if (config.category !== "feature_flag") return false;
    if (!featureAppliesToUser(config, user)) return false;
    const prefixes = Array.isArray(config.configuration.apiPrefixes) ? config.configuration.apiPrefixes : [];
    return prefixes.some((prefix) => matchesPrefix(req.path, prefix));
  });
  const sharedModuleConfigs = matchingFeatureModules.filter((config) => typeof config.configuration.moduleKey === "string");
  const legacyFeatureConfigs = matchingFeatureModules.filter((config) => typeof config.configuration.moduleKey !== "string");
  const featureDisabled = legacyFeatureConfigs.some((config) => !featureEnabledForUser(config, user)) ||
    (sharedModuleConfigs.length > 0 && !sharedModuleConfigs.some((config) => featureEnabledForUser(config, user)));
  if (featureDisabled) {
    res.status(403).json({ error: "Tính năng này hiện chưa được phát hành cho tài khoản hoặc môi trường của bạn.", code: "FEATURE_DISABLED" });
    return false;
  }
  const now = Date.now();
  for (const config of configs) {
    if (config.category !== "rate_limit" || !matchesPrefix(req.path, config.configuration.scope)) continue;
    const rpm = Number(config.configuration.requestsPerMinute);
    const windowSeconds = Number(config.configuration.windowSeconds ?? 60);
    const burst = Number(config.configuration.burst ?? 0);
    if (!Number.isInteger(rpm) || rpm < 1 || !Number.isInteger(windowSeconds) || windowSeconds < 1 || !Number.isInteger(burst) || burst < 0) continue;
    const windowMs = windowSeconds * 1000;
    const key = `${config.id}:${req.auth.userId}:${config.configuration.scope}`;
    let window = rateWindows.get(key);
    if (!window || now - window.startedAt >= windowMs) {
      window = { startedAt: now, count: 0 };
      rateWindows.set(key, window);
    }
    const limit = Math.max(1, Math.ceil(rpm * windowSeconds / 60) + burst);
    if (window.count >= limit) {
      const retryAfter = Math.max(1, Math.ceil((window.startedAt + windowMs - now) / 1000));
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({ error: "Đã vượt giới hạn yêu cầu của API. Vui lòng thử lại sau.", code: "RATE_LIMITED", retryAfterSeconds: retryAfter });
      return false;
    }
    window.count += 1;
  }
  if (rateWindows.size > 10_000) {
    for (const [key, value] of rateWindows) {
      if (now - value.startedAt > 3_600_000) rateWindows.delete(key);
    }
  }
  return true;
}
