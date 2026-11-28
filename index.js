
require("dotenv").config({ quiet: true });

const express = require("express");
const { MongoClient } = require("mongodb");

const app = express();
const PORT = process.env.PORT || 3000;

// MongoDB configuration
const uri = process.env.MONGODB_URI;
const dbName = process.env.DB_NAME;

app.use(express.json());

let db;

// Home route
app.get("/", (req, res) => {
    res.send("CST3144 Backend is running!");
});

// GET all lessons from MongoDB
app.get("/lessons", async (req, res) => {
    try {
        const lessons = await db
            .collection("lessons")
            .find({}, { projection: { _id: 0 } })
            .sort({ id: 1 })
            .toArray();

        res.json(lessons);

    } catch (error) {
        console.error("Error loading lessons:", error.name);

        res.status(500).json({
            message: "Failed to load lessons"
        });
    }
});

// Connect to MongoDB and start the server
async function startServer() {
    if (!uri || !dbName) {
        console.error("MongoDB configuration is missing.");
        process.exitCode = 1;
        return;
    }

    const client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 10000
    });

    try {
        await client.connect();

        db = client.db(dbName);

        await db.command({ ping: 1 });

        console.log("MongoDB connected successfully!");

        app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
        });

    } catch (error) {
        console.error("Database connection failed:", error.name);
        await client.close();
        process.exitCode = 1;
    }
}

startServer();
