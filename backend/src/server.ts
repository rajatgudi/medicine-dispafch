import express from 'express';
import cors from 'cors'
import {seedUsers} from "./seed/user.seed";

const app = express();

const BODY_LIMIT: any = process.env.JSON_BODY_LIMIT || '1mb';
app.use(express.json({limit: BODY_LIMIT}));
app.use(express.urlencoded({extended: false, limit: BODY_LIMIT}));
app.use(cors())

app.get('/', async (req, res) => {
    const response = await seedUsers()
    if (response) {
        res.send("Successfully seeded users data!")
    }
    res.send('Hello World!');
})

export default app;

// PORT=8000
// DB_HOST=aws-1-ap-southeast-1.pooler.supabase.com:6543
// DB_USER=postgres.xjdyriomzuqkeygnkhft
// DB_PASSWORD=rajat2025
// JWT_SECRET=supersecret2
// DATABASE_URL="postgresql://postgres.xjdyriomzuqkeygnkhft:rajat2025@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres"