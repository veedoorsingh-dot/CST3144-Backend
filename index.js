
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

// ======================================
// HOME ROUTE
// ======================================

app.get("/", (req, res) => {
    res.json({
        message: "CST3144 Backend API is running"
    });
});

// ======================================
// GET ALL LESSONS
// ======================================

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

// ======================================
// POST ORDER
// ======================================

app.post("/orders", async (req, res) => {
    try {
        const { name, phone, lessonIds } = req.body || {};

        // Validate customer details
        if (
            typeof name !== "string" ||
            !/^[A-Za-z ]+$/.test(name.trim()) ||
            typeof phone !== "string" ||
            !/^[0-9]+$/.test(phone.trim()) ||
            !Array.isArray(lessonIds) ||
            lessonIds.length === 0 ||
            !lessonIds.every(Number.isInteger)
        ) {
            return res.status(400).json({
                message: "Invalid order information"
            });
        }

        // Find selected lessons
        const lessons = await db
            .collection("lessons")
            .find({
                id: { $in: lessonIds }
            })
            .toArray();

        // Verify that all lessons exist
        if (lessons.length !== new Set(lessonIds).size) {
            return res.status(400).json({
                message: "One or more lessons are invalid"
            });
        }

        // Check availability for each requested lesson
        const quantities = new Map();

        for (const id of lessonIds) {
            quantities.set(id, (quantities.get(id) || 0) + 1);
        }

        for (const lesson of lessons) {
            if (lesson.spaces < quantities.get(lesson.id)) {
                return res.status(400).json({
                    message: "Not enough available spaces"
                });
            }
        }

        // Calculate the total price
        const total = lessonIds.reduce((sum, id) => {
            const lesson = lessons.find(item => item.id === id);

            return sum + lesson.price;
        }, 0);

        // Create the order
        const order = {
            name: name.trim(),
            phone: phone.trim(),
            lessonIds: lessonIds,
            numberOfSpaces: lessonIds.length,
            total: total,
            createdAt: new Date()
        };

        // Save the order to MongoDB
        const result = await db
            .collection("orders")
            .insertOne(order);

        // Return confirmation
        res.status(201).json({
            message: "Order saved successfully",
            orderId: result.insertedId,
            total: total
        });

    } catch (error) {
        console.error("Order error:", error.name);

        res.status(500).json({
            message: "Failed to save order"
        });
    }
});

// ======================================
// CONNECT TO MONGODB AND START SERVER
// ======================================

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
        // Connect to MongoDB Atlas
        await client.connect();

        // Select the database
        db = client.db(dbName);

        // Test database connection
        await db.command({ ping: 1 });

        console.log("MongoDB connected successfully!");

        // Start Express server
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
