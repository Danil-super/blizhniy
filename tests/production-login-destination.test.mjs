import assert from "node:assert/strict";
import { test } from "node:test";
import { productionLoginDestination } from "../src/lib/production-login-destination.ts";

const id = "10000000-0000-4000-8000-000000000001";
const vacancy = `/vakansiya/${id}`;
const query = value => new URLSearchParams({ returnTo: value }).toString();

test("successful login accepts the exact public vacancy return from the application card", () => {
  assert.equal(productionLoginDestination(query(vacancy)), vacancy);
});

test("login keeps the existing payment returns and default homepage behavior", () => {
  for (const suffix of ["", "?type=application", "?resume=1", "?type=vacancy&resume=1", "?type=workRequest", "?type=specialist"]) {
    const path = `/oplata/${id}${suffix}`;
    assert.equal(productionLoginDestination(query(path)), path);
  }
  assert.equal(productionLoginDestination(""), null);
});

test("unlisted, nonexact and duplicate login destinations are ignored", () => {
  for (const value of [`https://example.invalid${vacancy}`, `/rabota/zakazy/${id}`, `/vakansiya/not-a-uuid`, `${vacancy}?city=sochi`, `${vacancy}/more`]) {
    assert.equal(productionLoginDestination(query(value)), null);
  }
  assert.equal(productionLoginDestination(`${query(vacancy)}&${query(vacancy)}`), null);
});
