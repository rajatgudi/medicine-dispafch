import pg from 'pg'
import {drizzle} from "drizzle-orm/node-postgres";
import config from "../config"

const pool = new pg.Pool({
    connectionString: `postgresql://${config.database.user}:${config.database.password}@${config.database.host}:port/database`
})
console.log("Database Connected!")
export const db = drizzle(pool)