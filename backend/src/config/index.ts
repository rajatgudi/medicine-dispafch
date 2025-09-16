import dotenv from 'dotenv';

// Load environment variables from .env file
dotenv.config();

//postgresql://username:password@host:port/database
// Export configuration
export default {
    port: process.env.PORT || 8000,
    database: {
        host: process.env.DB_HOST || 'localhost',
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD,
        url: process.env.DATABASE_URL,
    }
}