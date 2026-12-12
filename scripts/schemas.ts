import { jsonSchemas } from "../packages/avatar-format/schema"
import { format } from "prettier"
export async function schemas(write = false) {
  for (const [name, value] of Object.entries(jsonSchemas())) {
    const file = Bun.file("packages/avatar-format/schemas/1.0/" + name + ".schema.json")
    const output = await format(JSON.stringify(value), { parser: "json", printWidth: 105 })
    if (write) await Bun.write(file, output)
    else if (!(await file.exists()) || output !== (await file.text()))
      throw Error("Schema drift: " + name)
  }
}
if (import.meta.main) await schemas(true)
