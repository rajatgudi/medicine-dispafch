import express from 'express';
import cors from 'cors';
const app = express();
const BODY_LIMIT = process.env.JSON_BODY_LIMIT || '1mb';
app.use(express.json({ limit: BODY_LIMIT }));
app.use(express.urlencoded({ extended: false, limit: BODY_LIMIT }));
app.use(cors());
app.get('/', (req, res) => {
    res.send('Hello World!');
});
export default app;
