
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const path = require("path");
const { MongoClient } = require("mongodb");

// ========================================
// EDUGO BACKEND CONFIGURATION
// ========================================

const app = express();

const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.DB_NAME || "CST3144";

if (!MONGODB_URI) {
    console.error("Missing MONGODB_URI in .env");
    process.exit(1);
}

const client = new MongoClient(MONGODB_URI);

let lessonsCollection;
let ordersCollection;

// ========================================
// REQUEST LOGGING MIDDLEWARE
// ========================================

app.use((req, res, next) => {
    const timestamp = new Date().toISOString();

    console.log(
        `[${timestamp}] ${req.method} ${req.originalUrl}`
    );

    next();
});

// ========================================
// CORS CONFIGURATION
// ========================================

const allowedOrigins = [
    "http://localhost:5500",
    "http://127.0.0.1:5500",
    "http://localhost:5501",
    "http://127.0.0.1:5501",
    "https://veedoorsingh-dot.github.io"
];

app.use(cors({
    origin: allowedOrigins,
    methods: ["GET", "POST", "PUT"],
    allowedHeaders: ["Content-Type", "x-admin-key"]
}));

// ========================================
// JSON MIDDLEWARE
// ========================================

app.use(express.json({
    limit: "20kb"
}));

// ========================================
// STATIC LESSON IMAGES
// ========================================

app.use(
    "/images",
    express.static(
        path.join(__dirname, "public", "images")
    ),
    (req, res) => {
        res.status(404).json({
            message: "Image not found"
        });
    }
);

// ========================================
// CUSTOM BOOKING ERROR
// ========================================

class BookingError extends Error {
    constructor(message, statusCode = 400) {
        super(message);
        this.name = "BookingError";
        this.statusCode = statusCode;
    }
}

// ========================================
// GET /
// BACKEND STATUS
// ========================================

app.get("/", (req, res) => {
    res.status(200).json({
        message: "EduGo Backend API is running"
    });
});

// ========================================
// GET /lessons
// RETRIEVE ALL LESSONS
// ========================================

app.get("/lessons", async (req, res) => {
    try {
        const lessons = await lessonsCollection
            .find(
                {},
                {
                    projection: {
                        _id: 0
                    }
                }
            )
            .sort({
                id: 1
            })
            .toArray();

        res.status(200).json(lessons);

    } catch (error) {
        console.error(
            "Error retrieving lessons:",
            error.message
        );

        res.status(500).json({
            message: "Failed to retrieve lessons"
        });
    }
});

// ========================================
// CHALLENGE 1: SEARCH LESSONS (6%)
// GET /lessons/search?q=art&teacher=T01
// Search happens on the backend.
// ========================================

app.get("/lessons/search", async (req, res) => {
    try {
        const q = typeof req.query.q === "string"
            ? req.query.q.trim().toLowerCase()
            : "";
        const teacherId = typeof req.query.teacher === "string"
            ? req.query.teacher.trim()
            : "";

        if (q.length > 100 || teacherId.length > 100) {
            return res.status(400).json({
                message: "Search input is too long"
            });
        }

        // Load from MongoDB in Express, rather than filtering
        // the entire response on the frontend.
        let lessons = await lessonsCollection
            .find({}, { projection: { _id: 0 } })
            .sort({ id: 1 })
            .toArray();

        if (teacherId) {
            lessons = lessons.filter(lesson =>
                lesson.teacher?.id === teacherId
            );
        }

        if (q) {
            lessons = lessons.filter(lesson => {
                const attributes = [
                    lesson.subject,
                    lesson.title,
                    lesson.location,
                    lesson.price,
                    lesson.spaces,
                    lesson.teacher?.firstName,
                    lesson.teacher?.lastName
                ];
                return attributes.some(value =>
                    String(value ?? "").toLowerCase().includes(q)
                );
            });
        }

        return res.status(200).json(lessons);
    } catch (error) {
        console.error("Search error:", error.message);
        return res.status(500).json({
            message: "Failed to search lessons"
        });
    }
});

// ========================================
// CHALLENGE 2: TEACHER DIRECTORY (8%)
// GET /teachers
// ========================================

app.get("/teachers", async (req, res) => {
    try {
        const lessons = await lessonsCollection
            .find({ "teacher.id": { $exists: true } }, {
                projection: { _id: 0, teacher: 1 }
            })
            .toArray();

        const uniqueTeachers = new Map();
        for (const lesson of lessons) {
            const teacher = lesson.teacher;
            if (teacher?.id && teacher.firstName && teacher.lastName) {
                uniqueTeachers.set(teacher.id, teacher);
            }
        }

        const teachers = [...uniqueTeachers.values()].sort((a, b) =>
            `${a.firstName} ${a.lastName}`.localeCompare(
                `${b.firstName} ${b.lastName}`
            )
        );

        return res.status(200).json(teachers);
    } catch (error) {
        console.error("Teachers error:", error.message);
        return res.status(500).json({
            message: "Failed to retrieve teachers"
        });
    }
});

// ========================================
// CHALLENGE 3: ENROLMENT (6%)
// GET /enrolment/:lessonid
// Counts purchased places from saved orders.
// ========================================

app.get("/enrolment/:lessonid", async (req, res) => {
    try {
        const lessonId = Number(req.params.lessonid);
        if (!Number.isSafeInteger(lessonId) || lessonId <= 0) {
            return res.status(400).json({
                message: "Invalid lesson ID"
            });
        }

        const lesson = await lessonsCollection.findOne({ id: lessonId });
        if (!lesson) {
            return res.status(404).json({ message: "Lesson not found" });
        }

        // Existing POST /orders stores one lesson ID per purchased
        // space; e.g. [1001,1001,1002] = two Art + one Maths.
        const counts = await ordersCollection.aggregate([
            { $match: { lessonIds: lessonId } },
            { $unwind: "$lessonIds" },
            { $match: { lessonIds: lessonId } },
            { $count: "enrolment" }
        ]).toArray();

        return res.status(200).json({
            lessonId,
            subject: lesson.subject,
            enrolment: counts[0]?.enrolment ?? 0
        });
    } catch (error) {
        console.error("Enrolment error:", error.message);
        return res.status(500).json({
            message: "Failed to retrieve enrolment"
        });
    }
});

// ========================================
// POST /orders
// SAVE ORDER AND UPDATE SPACES
// ========================================

app.post("/orders", async (req, res) => {
    const body = req.body || {};

    const name =
        typeof body.name === "string"
            ? body.name.trim()
            : "";

    const phone =
        typeof body.phone === "string"
            ? body.phone.trim()
            : "";

    const lessonIds = body.lessonIds;

    // Validate name
    if (
        !/^[A-Za-z ]+$/.test(name) ||
        name.length > 100
    ) {
        return res.status(400).json({
            message: "Please enter a valid customer name"
        });
    }

    // Validate phone
    if (
        !/^[0-9]+$/.test(phone) ||
        phone.length > 20
    ) {
        return res.status(400).json({
            message: "Please enter a valid phone number"
        });
    }

    // Validate selected lesson IDs
    if (
        !Array.isArray(lessonIds) ||
        lessonIds.length === 0 ||
        lessonIds.length > 100 ||
        !lessonIds.every(
            id => Number.isInteger(id) && id > 0
        )
    ) {
        return res.status(400).json({
            message: "Please select valid lessons"
        });
    }

    // Count the quantity of each selected lesson
    const quantities = new Map();

    for (const id of lessonIds) {
        quantities.set(
            id,
            (quantities.get(id) || 0) + 1
        );
    }

    const uniqueIds = [...quantities.keys()];

    const session = client.startSession();

    let confirmation;

    try {
        // Transaction ensures orders and lesson
        // availability are updated together.
        await session.withTransaction(async () => {

            const lessons = await lessonsCollection
                .find(
                    {
                        id: {
                            $in: uniqueIds
                        }
                    },
                    { session }
                )
                .toArray();

            if (lessons.length !== uniqueIds.length) {
                throw new BookingError(
                    "One or more selected lessons no longer exist",
                    404
                );
            }

            const lessonsById = new Map(
                lessons.map(lesson => [
                    lesson.id,
                    lesson
                ])
            );

            let total = 0;
            const items = [];

            for (const [id, quantity] of quantities) {

                const lesson = lessonsById.get(id);

                if (
                    !Number.isFinite(lesson.price) ||
                    !Number.isInteger(lesson.spaces)
                ) {
                    throw new BookingError(
                        "Invalid lesson data",
                        500
                    );
                }

                if (lesson.spaces < quantity) {
                    throw new BookingError(
                        `Not enough spaces available for ${lesson.subject}`,
                        409
                    );
                }

                // Only decrease availability when
                // sufficient spaces remain.
                const updateResult =
                    await lessonsCollection.updateOne(
                        {
                            _id: lesson._id,
                            spaces: {
                                $gte: quantity
                            }
                        },
                        {
                            $inc: {
                                spaces: -quantity
                            }
                        },
                        { session }
                    );

                if (updateResult.modifiedCount !== 1) {
                    throw new BookingError(
                        `Could not reserve ${lesson.subject}`,
                        409
                    );
                }

                const subtotal =
                    lesson.price * quantity;

                total += subtotal;

                items.push({
                    lessonId: id,
                    subject: lesson.subject,
                    price: lesson.price,
                    quantity,
                    subtotal
                });
            }

            // Store the booking in MongoDB
            const orderDocument = {
                name,
                phone,
                lessonIds: [...lessonIds],
                items,
                total,
                createdAt: new Date()
            };

            const result =
                await ordersCollection.insertOne(
                    orderDocument,
                    { session }
                );

            confirmation = {
                message: "Order saved successfully",
                orderId: result.insertedId.toString(),
                total
            };

        }, {
            readConcern: {
                level: "snapshot"
            },
            writeConcern: {
                w: "majority"
            }
        });

        return res.status(201).json(confirmation);

    } catch (error) {
        console.error(
            "Order error:",
            error.message
        );

        if (error instanceof BookingError) {
            return res.status(error.statusCode).json({
                message: error.message
            });
        }

        return res.status(500).json({
            message: "Unable to process order"
        });

    } finally {
        await session.endSession();
    }
});

// ========================================
// PUT /lessons/:id
// UPDATE AN EXISTING LESSON
// ========================================

app.put("/lessons/:id", async (req, res) => {
    try {
        // Prevent public users from changing
        // lesson prices and available spaces.
        const adminKey = process.env.ADMIN_API_KEY;

        if (!adminKey) {
            return res.status(503).json({
                message: "Lesson editing is not configured"
            });
        }

        if (req.get("x-admin-key") !== adminKey) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        const id = Number(req.params.id);

        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({
                message: "Invalid lesson ID"
            });
        }

        const allowedFields = [
            "subject",
            "location",
            "price",
            "spaces",
            "icon",
            "image",
            "teacher"
        ];

        const updates = {};
        const body = req.body;

        if (
            !body ||
            typeof body !== "object" ||
            Array.isArray(body)
        ) {
            return res.status(400).json({
                message: "Invalid update data"
            });
        }

        for (const [field, value] of Object.entries(body)) {

            if (!allowedFields.includes(field)) {
                return res.status(400).json({
                    message: `Field not allowed: ${field}`
                });
            }

            if (["subject", "location", "icon"].includes(field)) {

                if (
                    typeof value !== "string" ||
                    !value.trim() ||
                    value.length > 100
                ) {
                    return res.status(400).json({
                        message: `Invalid ${field}`
                    });
                }

                updates[field] = value.trim();

            } else if (field === "image") {

                if (
                    typeof value !== "string" ||
                    !/^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/i.test(value)
                ) {
                    return res.status(400).json({
                        message: "Invalid image filename"
                    });
                }

                updates.image = value;

            } else if (field === "price") {

                if (
                    !Number.isFinite(value) ||
                    value < 0
                ) {
                    return res.status(400).json({
                        message: "Invalid lesson price"
                    });
                }

                updates.price = value;

            } else if (field === "spaces") {

                if (
                    !Number.isInteger(value) ||
                    value < 0
                ) {
                    return res.status(400).json({
                        message: "Invalid available spaces"
                    });
                }

                updates.spaces = value;

            } else if (field === "teacher") {
                // Expected structure:
                // {id:"T01", firstName:"Maya", lastName:"Patel"}
                const keys = ["id", "firstName", "lastName"];
                const validTeacher = value &&
                    typeof value === "object" &&
                    !Array.isArray(value) &&
                    keys.every(key =>
                        typeof value[key] === "string" &&
                        value[key].trim().length > 0 &&
                        value[key].length <= 100
                    ) &&
                    Object.keys(value).every(key => keys.includes(key));

                if (!validTeacher) {
                    return res.status(400).json({
                        message: "Invalid teacher information"
                    });
                }

                updates.teacher = {
                    id: value.id.trim(),
                    firstName: value.firstName.trim(),
                    lastName: value.lastName.trim()
                };
            }
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                message: "No fields provided for update"
            });
        }

        const result =
            await lessonsCollection.updateOne(
                { id },
                {
                    $set: updates
                }
            );

        if (result.matchedCount === 0) {
            return res.status(404).json({
                message: "Lesson not found"
            });
        }

        const updatedLesson =
            await lessonsCollection.findOne(
                { id },
                {
                    projection: {
                        _id: 0
                    }
                }
            );

        return res.status(200).json({
            message: "Lesson updated successfully",
            lesson: updatedLesson
        });

    } catch (error) {
        console.error(
            "Error updating lesson:",
            error.message
        );

        return res.status(500).json({
            message: "Failed to update lesson"
        });
    }
});

// ========================================
// API 404 HANDLER
// ========================================

app.use((req, res) => {
    res.status(404).json({
        message: "Route not found"
    });
});

// ========================================
// GENERAL ERROR HANDLER
// ========================================

app.use((error, req, res, next) => {
    console.error("Server error:", error.message);

    if (error.type === "entity.parse.failed") {
        return res.status(400).json({
            message: "Invalid JSON request"
        });
    }

    return res.status(500).json({
        message: "Internal server error"
    });
});

// ========================================
// CONNECT MONGODB AND START SERVER
// ========================================

async function startServer() {
    try {
        await client.connect();

        const database = client.db(DB_NAME);

        await database.command({
            ping: 1
        });

        lessonsCollection =
            database.collection("lessons");

        ordersCollection =
            database.collection("orders");

        console.log(
            "MongoDB connected successfully!"
        );

        app.listen(PORT, () => {
            console.log(
                `EduGo backend running at http://localhost:${PORT}`
            );
        });

    } catch (error) {
        console.error(
            "MongoDB connection failed:",
            error.message
        );

        process.exit(1);
    }
}
startServer();
