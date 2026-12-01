import { test } from "node:test";
import assert from "node:assert/strict";
import { productionConfig } from "./production-config.mjs";
import { DISPOSABLE_RELEASE_TRANSPORT_EXCEPTION } from "@finos/database/transportPolicy";

const valid = {
  FINOS_PUBLIC_ORIGIN: "https://pilot.nomadictech.space",
  FINOS_DATABASE_URL: "postgresql://finos_app:strong-secret@db/finos?sslmode=verify-full",
  FINOS_AUTH_DATABASE_URL: "postgresql://finos_identity:other-secret@db/finos?sslmode=verify-full",
};

test("requires explicit separated runtime credentials", () => {
  assert.ok(productionConfig(valid).workspace);
  for (const env of [{}, { ...valid, FINOS_AUTH_DATABASE_URL: valid.FINOS_DATABASE_URL },
    { ...valid, FINOS_DATABASE_URL: "postgresql://postgres:secret@db/finos?sslmode=verify-full" },
    { ...valid, FINOS_AUTH_DATABASE_URL: "postgresql://finos_identity:finos@db/finos?sslmode=verify-full" },
    { ...valid, FINOS_AUTH_DATABASE_URL: "postgresql://finos_identity:secret@db/other?sslmode=verify-full" },
    { ...valid, FINOS_PUBLIC_ORIGIN: "http://public.example" },
    { ...valid, FINOS_PUBLIC_ORIGIN: "https://public.example/path" },
    { ...valid, FINOS_ADMIN_DATABASE_URL: "secret" }, { ...valid, FINOS_OWNER_PASSWORD: "secret" }]) {
    assert.throws(() => productionConfig(env));
  }
});

test("invalid configuration never prints supplied secrets", () => {
  assert.throws(() => productionConfig({ ...valid, FINOS_DATABASE_URL: "secret-not-a-url" }), error => !error.message.includes("secret-not-a-url"));
});

test("requires verified TLS for remote databases and trusts local transport", () => {
  for (const mode of ["", "disable", "require", "verify-ca"]) {
    const suffix = mode ? `?sslmode=${mode}` : "";
    assert.throws(
      () => productionConfig({ ...valid,
        FINOS_DATABASE_URL: `postgresql://finos_app:strong-secret@db/finos${suffix}`,
        FINOS_AUTH_DATABASE_URL: `postgresql://finos_identity:other-secret@db/finos${suffix}` }),
      /certificate-verified TLS/,
    );
  }
  assert.throws(() => productionConfig({ ...valid,
    FINOS_DATABASE_URL: "postgresql://finos_app:strong-secret@db/finos?sslmode=verify-full&sslmode=require" }),
  /single sslmode/);

  const local = {
    FINOS_PUBLIC_ORIGIN: "http://127.0.0.1:3000",
    FINOS_DATABASE_URL: "postgresql://finos_app:strong-secret@127.0.0.1/finos_test",
    FINOS_AUTH_DATABASE_URL: "postgresql://finos_identity:other-secret@127.0.0.1/finos_test",
  };
  assert.ok(productionConfig(local).workspace);
  for (const option of ["host", "hostaddr", "port"]) {
    const url = new URL(local.FINOS_DATABASE_URL);
    url.searchParams.set(option, option === "port" ? "5432" : "db.example");
    assert.throws(() => productionConfig({ ...local, FINOS_DATABASE_URL: url.toString() }), /URL authority/);
  }
});

test("the disposable release exception is narrow and cannot authorize production", () => {
  const exception = { FINOS_DB_TRANSPORT_EXCEPTION: DISPOSABLE_RELEASE_TRANSPORT_EXCEPTION };
  const remoteWithoutTls = {
    FINOS_DATABASE_URL: "postgresql://finos_app:strong-secret@finos-test-postgres-123/finos_test_abc",
    FINOS_AUTH_DATABASE_URL: "postgresql://finos_identity:other-secret@finos-test-postgres-123/finos_test_abc",
  };
  assert.ok(productionConfig({ ...valid, ...remoteWithoutTls, ...exception }).workspace);

  for (const env of [
    { ...valid, ...remoteWithoutTls },
    { ...valid, ...remoteWithoutTls, FINOS_DB_TRANSPORT_EXCEPTION: "other" },
    { ...valid, ...remoteWithoutTls, ...exception, FINOS_DATABASE_URL: "postgresql://finos_app:strong-secret@db.example/finos_test_abc" },
    { ...valid, ...remoteWithoutTls, ...exception, FINOS_DATABASE_URL: "postgresql://finos_app:strong-secret@finos-test-postgres-123/finos" },
  ]) {
    assert.throws(() => productionConfig(env), /certificate-verified TLS/);
  }
});
