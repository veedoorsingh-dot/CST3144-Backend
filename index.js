
require("dotenv").config({ quiet: true });

const express = require("express");
const { MongoClient } = require("mongodb");

const app = express();
const PORT = process.env.PORT || 3000;

// MongoDB configuration
const uri = process.env.MONGODB_URI;
const dbName = process.env.DB_NAME;

let db;
let mongoClient;

// ======================================
// LOGGER MIDDLEWARE
// ======================================

// Log every incoming HTTP request
app.use((req, res, next) => {
    const timestamp = new Date().toISOString();

    console.log(
        `[${timestamp}] ${req.method} ${req.originalUrl}`
    );

    next();
});

// Allow the server to receive JSON data
app.use(express.json());

// ======================================
// HOME ROUTE
// ======================================

app.get("/", (req, res) => {
    res.json({
        message: "CST3144 Backend API is running"
    });
});

// ======================================
// GET - RETRIEVE ALL LESSONS
// ======================================

app.get("/lessons", async (req, res) => {
    try {
        const lessons = await db
            .collection("lessons")
            .find({}, {
                projection: { _id: 0 }
            })
            .sort({ id: 1 })
            .toArray();

        res.json(lessons);

    } catch (error) {
        console.error(
            "Error loading lessons:",
            error.name
        );

        res.status(500).json({
            message: "Failed to load lessons"
        });
    }
});

// ======================================
// POST - SAVE ORDER AND REDUCE SPACES
// ======================================

app.post("/orders", async (req, res) => {
    let session;

    try {
        const { name, phone, lessonIds } = req.body || {};

        // Validate customer information
        if (
            typeof name !== "string" ||
            !/^[A-Za-z ]+$/.test(name.trim()) ||
            typeof phone !== "string" ||
            !/^[0-9]+$/.test(phone.trim()) ||
            !Array.isArray(lessonIds) ||
            lessonIds.length === 0 ||
            !lessonIds.every(
                id => Number.isSafeInteger(id) && id > 0
            )
        ) {
            return res.status(400).json({
                message: "Invalid order information"
            });
        }

        // Count requested spaces for each lesson
        const quantities = new Map();

        for (const id of lessonIds) {
            quantities.set(
                id,
                (quantities.get(id) || 0) + 1
            );
        }

        // Start MongoDB transaction
        session = mongoClient.startSession();

        let confirmation;

        await session.withTransaction(async () => {
            let total = 0;

            for (const [id, quantity] of quantities) {

                // Find the selected lesson
                const lesson = await db
                    .collection("lessons")
                    .findOne(
                        { id },
                        { session }
                    );

                if (!lesson) {
                    const error = new Error(
                        "One or more lessons are invalid"
                    );

                    error.statusCode = 400;
                    throw error;
                }

                // Check available spaces
                if (
                    !Number.isSafeInteger(lesson.spaces) ||
                    lesson.spaces < quantity
                ) {
                    const error = new Error(
                        "Not enough available spaces"
                    );

                    error.statusCode = 409;
                    throw error;
                }

                // Reduce available spaces
                const updateResult = await db
                    .collection("lessons")
                    .updateOne(
                        {
                            id,
                            spaces: { $gte: quantity }
                        },
                        {
                            $inc: {
                                spaces: -quantity
                            }
                        },
                        { session }
                    );

                if (updateResult.modifiedCount !== 1) {
                    const error = new Error(
                        "Not enough available spaces"
                    );

                    error.statusCode = 409;
                    throw error;
                }

                // Calculate total price
                total += lesson.price * quantity;
            }

            // Create customer order
            const order = {
                name: name.trim(),
                phone: phone.trim(),
                lessonIds,
                numberOfSpaces: lessonIds.length,
                total,
                createdAt: new Date()
            };

            // Save order to MongoDB
            const result = await db
                .collection("orders")
                .insertOne(order, { session });

            confirmation = {
                message: "Order saved successfully",
                orderId: result.insertedId,
                total
            };
        });

        res.status(201).json(confirmation);

    } catch (error) {
        console.error(
            "Booking error:",
            error.name
        );

        res.status(error.statusCode || 500).json({
            message: error.statusCode
                ? error.message
                : "Failed to complete booking"
        });

    } finally {
        if (session) {
            await session.endSession();
        }
    }
});

// ======================================
// PUT - UPDATE LESSON INFORMATION
// ======================================

app.put("/lessons/:id", async (req, res) => {
    try {
        const lessonId = Number(req.params.id);
        const updates = req.body;

        // Validate lesson ID
        if (
            !Number.isSafeInteger(lessonId) ||
            lessonId <= 0
        ) {
            return res.status(400).json({
                message: "Invalid lesson ID"
            });
        }

        // Allowed fields
        const allowedFields = [
            "subject",
            "location",
            "price",
            "spaces",
            "icon"
        ];

        if (
            !updates ||
            typeof updates !== "object" ||
            Array.isArray(updates) ||
            Object.keys(updates).length === 0 ||
            Object.keys(updates).some(
                field => !allowedFields.includes(field)
            )
        ) {
            return res.status(400).json({
                message: "Invalid lesson update"
            });
        }

        // Validate text fields
        for (const field of [
            "subject",
            "location",
            "icon"
        ]) {
            if (
                field in updates &&
                (
                    typeof updates[field] !== "string" ||
                    !updates[field].trim()
                )
            ) {
                return res.status(400).json({
                    message: `Invalid ${field}`
                });
            }
        }

        // Validate price
        if (
            "price" in updates &&
            (
                typeof updates.price !== "number" ||
                !Number.isFinite(updates.price) ||
                updates.price < 0
            )
        ) {
            return res.status(400).json({
                message: "Invalid lesson price"
            });
        }

        // Validate spaces
        if (
            "spaces" in updates &&
            (
                !Number.isSafeInteger(updates.spaces) ||
                updates.spaces < 0
            )
        ) {
            return res.status(400).json({
                message: "Invalid available spaces"
            });
        }

        // Update MongoDB lesson
        const result = await db
            .collection("lessons")
            .updateOne(
                { id: lessonId },
                { $set: updates }
            );

        if (result.matchedCount === 0) {
            return res.status(404).json({
                message: "Lesson not found"
            });
        }

        // Retrieve updated lesson
        const updatedLesson = await db
            .collection("lessons")
            .findOne(
                { id: lessonId },
                {
                    projection: { _id: 0 }
                }
            );

        res.json({
            message: "Lesson updated successfully",
            lesson: updatedLesson
        });

    } catch (error) {
        console.error(
            "Lesson update error:",
            error.name
        );

        res.status(500).json({
            message: "Failed to update lesson"
        });
    }
});

// ======================================
// MONGODB CONNECTION AND SERVER
// ======================================

async function startServer() {
    if (!uri || !dbName) {
        console.error(
            "MongoDB configuration is missing."
        );

        process.exitCode = 1;
        return;
    }

    try {
        // Create MongoDB client
        mongoClient = new MongoClient(uri, {
            serverSelectionTimeoutMS: 10000
        });

        // Connect to MongoDB Atlas
        await mongoClient.connect();

        // Select database
        db = mongoClient.db(dbName);

        // Check database connection
        await db.command({ ping: 1 });

        console.log(
            "MongoDB connected successfully!"
        );

        // Start Express server
        app.listen(PORT, () => {
            console.log(
                `Server running on port ${PORT}`
            );
        });

    } catch (error) {
        console.error(
            "Database connection failed:",
            error.name
        );

        if (mongoClient) {
            await mongoClient.close();
        }

        process.exitCode = 1;
    }
}

// Start the application
startServer();
