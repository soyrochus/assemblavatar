import { test, expect } from "bun:test"
import registry from "../../models/assets.json"
import { verifyAssets } from "../../scripts/check"
test("distribution requires a complete register, notices, reviewed digests and export permission", async () => {
  await verifyAssets()
  await expect(verifyAssets(registry.slice(1))).rejects.toThrow("Incomplete asset register")
  for (const invalid of [
    { notice: "" },
    { notice: "missing.txt" },
    { sha256: "0".repeat(64) },
    { distribution: "denied" },
    { commercial: "unknown" },
    { export: "unknown" },
  ]) {
    const assets = structuredClone(registry)
    Object.assign(assets[0], invalid)
    await expect(verifyAssets(assets)).rejects.toThrow("Asset audit failed")
  }
})
