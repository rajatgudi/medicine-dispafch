import {defineConfig} from 'drizzle-kit'
import config from "./src/config"

export default defineConfig({
    out: './drizzle',
    dialect: "postgresql",
    schema: ["./src/db/schema/user.schema.ts"],
    dbCredentials: {
        url: config.database.url,
    }
})