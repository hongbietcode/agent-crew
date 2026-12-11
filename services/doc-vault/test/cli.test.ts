import { expect, it } from "vitest";
import { APP, call } from "./helpers";

it("serves the CLI script without sign-in", async () => {
  const response = await call(`${APP}/cli/doc-vault.sh`);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/x-shellscript");
  const body = await response.text();
  expect(body.startsWith("#!/bin/sh\n")).toBe(true);
  expect(body).toContain("publish <file>");
});

it("serves an installer that fetches the CLI from the app origin", async () => {
  const response = await call(`${APP}/install.sh`);
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body.startsWith("#!/bin/sh\n")).toBe(true);
  expect(body).toContain(`url='${APP}'`);
  expect(body).toContain('"$url/cli/doc-vault.sh"');
});
