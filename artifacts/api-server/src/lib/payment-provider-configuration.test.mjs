import assert from "node:assert/strict";
import test from "node:test";
import { buildPaymentProviderReadiness } from "./payment-provider-configuration.ts";

test("provider readiness only reveals whether credentials are present", () => {
  const secret = "do-not-return-this-secret";
  const env = {
    MOMO_PARTNER_CODE: "partner",
    MOMO_ACCESS_KEY: "access",
    MOMO_SECRET_KEY: secret,
    VNPAY_TMN_CODE: "tmn",
    VNPAY_HASH_SECRET: secret,
    SEPAY_BANK_CODE: "bank",
    SEPAY_BANK_ACCOUNT: "account",
    SEPAY_ACCOUNT_NAME: "merchant",
    SEPAY_WEBHOOK_SECRET: secret,
  };

  const providers = buildPaymentProviderReadiness(env, "https://parkos.example/api/transactions/webhooks/momo", true, {});

  assert.deepEqual(providers.map((provider) => provider.configurationStatus), ["complete", "complete", "complete"]);
  assert.equal(providers[0].connectionCheck.available, true);
  assert.equal(providers[1].connectionCheck.available, false);
  assert.equal(providers[2].connectionCheck.available, false);
  assert.equal(JSON.stringify(providers).includes(secret), false);
  assert.equal(JSON.stringify(providers).includes("MOMO_SECRET_KEY"), false);
});

test("missing configuration is named without enabling a provider check", () => {
  const providers = buildPaymentProviderReadiness({}, null, false, {});
  const momo = providers.find((provider) => provider.id === "momo");

  assert.equal(momo.configurationStatus, "incomplete");
  assert.deepEqual(
    momo.settings.filter((setting) => !setting.configured).map((setting) => setting.label),
    ["Partner Code", "Access Key", "Secret Key", "Địa chỉ IPN công khai"],
  );
  assert.equal(momo.connectionCheck.available, false);
  assert.match(momo.connectionCheck.unavailableReason, /Hoàn tất các mục cấu hình/);
});

test("MoMo check is unavailable until a real order exists", () => {
  const env = {
    MOMO_PARTNER_CODE: "partner",
    MOMO_ACCESS_KEY: "access",
    MOMO_SECRET_KEY: "secret",
  };

  const providers = buildPaymentProviderReadiness(env, "https://parkos.example/callback", false, {});
  const momo = providers.find((provider) => provider.id === "momo");
  assert.equal(momo.configurationStatus, "complete");
  assert.equal(momo.connectionCheck.available, false);
  assert.match(momo.connectionCheck.unavailableReason, /order MoMo thật/);
});
