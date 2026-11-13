import { test } from "node:test";
import assert from "node:assert/strict";
import { productionConfig } from "./production-config.mjs";

const valid = { FINOS_PUBLIC_ORIGIN: "https://pilot.nomadictech.space", FINOS_DATABASE_URL: "postgresql://finos_app:strong-secret@db/finos", FINOS_AUTH_DATABASE_URL: "postgresql://finos_identity:other-secret@db/finos" };
test("requires explicit separated runtime credentials", () => {
  assert.ok(productionConfig(valid).workspace);
  for (const env of [{}, { ...valid, FINOS_AUTH_DATABASE_URL: valid.FINOS_DATABASE_URL },
    { ...valid, FINOS_DATABASE_URL: "postgresql://postgres:secret@db/finos" },
    { ...valid, FINOS_AUTH_DATABASE_URL: "postgresql://finos_identity:finos@db/finos" },
    { ...valid, FINOS_AUTH_DATABASE_URL: "postgresql://finos_identity:secret@db/other" },
    { ...valid, FINOS_PUBLIC_ORIGIN: "http://public.example" },
    { ...valid, FINOS_PUBLIC_ORIGIN: "https://public.example/path" },
    { ...valid, FINOS_ADMIN_DATABASE_URL: "secret" }, { ...valid, FINOS_OWNER_PASSWORD: "secret" }]) {
    assert.throws(() => productionConfig(env));
  }
});
test("invalid configuration never prints supplied secrets", () => {
  assert.throws(() => productionConfig({ ...valid, FINOS_DATABASE_URL: "secret-not-a-url" }), error => !error.message.includes("secret-not-a-url"));
});
