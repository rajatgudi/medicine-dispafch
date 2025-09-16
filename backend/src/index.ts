import app from "./server";
import config from "./config";

const PORT = config.port || 5000;
app.listen(PORT, () => {
    console.log(`Server started on port ${PORT}`);
});