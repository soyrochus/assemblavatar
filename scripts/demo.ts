import { makeHead } from "../apps/studio/rig"
import { encode, decode, hash } from "../packages/avatar-format"
const bytes = await encode(makeHead())
await decode(bytes)
const path = "apps/chat/public/mira.avatar"
const signature = await hash(bytes)
if (!import.meta.main || process.argv.includes("--verify")) {
  if (signature !== (await hash(new Uint8Array(await Bun.file(path).arrayBuffer()))))
    throw Error("Demo drift")
} else await Bun.write(path, bytes)
console.log("Mira", signature)
