
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const path = require("path");

const { MongoClient, ObjectId } = require("mongodb");

const {
    randomBytes,
    createHash,
    timingSafeEqual
} = require("crypto");

// =========================================
// EDUGO BACKEND CONFIGURATION
// =========================================

const app = express();

const PORT = process.env.PORT || 3000;
const DB_NAME = process.env.DB_NAME || "CST3144";
const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
    console.error("Missing MONGODB_URI in .env");
    process.exit(1);
}

const client = new MongoClient(MONGODB_URI);

let lessonsCollection;
let ordersCollection;

// =========================================
// REQUEST LOGGER
// =========================================

app.use((req, res, next) => {
    const timestamp = new Date().toISOString();

    console.log(
        `[${timestamp}] ${req.method} ${req.originalUrl}`
    );

    next();
});

// =========================================
// CORS
// =========================================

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

app.use(express.json({ limit: "20kb" }));

// =========================================
// STATIC LESSON IMAGES
// =========================================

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

// =========================================
// HELPERS
// =========================================

class BookingError extends Error {
    constructor(message, statusCode = 400) {
        super(message);
        this.name = "BookingError";
        this.statusCode = statusCode;
    }
}

function hashToken(token) {
    return createHash("sha256")
        .update(token)
        .digest("hex");
}

function verifyToken(token, savedHash) {
    if (
        typeof token !== "string" ||
        !/^[a-f0-9]{64}$/i.test(token) ||
        typeof savedHash !== "string" ||
        !/^[a-f0-9]{64}$/i.test(savedHash)
    ) {
        return false;
    }

    const receivedHash = Buffer.from(
        hashToken(token),
        "hex"
    );

    const expectedHash = Buffer.from(
        savedHash,
        "hex"
    );

    return timingSafeEqual(
        receivedHash,
        expectedHash
    );
}

function countQuantities(lessonIds) {
    const quantities = new Map();

    for (const id of lessonIds) {
        quantities.set(
            id,
            (quantities.get(id) || 0) + 1
        );
    }

    return quantities;
}

// Build a cart using real MongoDB lesson prices.
// This is used both when creating an order and
// during the existing one-step booking workflow.

async function buildCart(quantities, session = null) {
    const ids = [...quantities.keys()];

    const options = session ? { session } : {};

    const lessons = await lessonsCollection.find(
        { id: { $in: ids } },
        options
    ).toArray();

    if (lessons.length !== ids.length) {
        throw new BookingError(
            "One or more selected lessons no longer exist",
            404
        );
    }

    const lessonsById = new Map(
        lessons.map(lesson => [lesson.id, lesson])
    );

    let total = 0;
    const items = [];

    for (const [id, quantity] of quantities) {
        const lesson = lessonsById.get(id);

        if (
            !Number.isFinite(lesson.price) ||
            lesson.price < 0 ||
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

        const subtotal = lesson.price * quantity;
        total += subtotal;

        items.push({
            lessonId: id,
            subject: lesson.subject,
            price: lesson.price,
            quantity,
            subtotal
        });
    }

    return {
        items,
        total,
        lessonsById
    };
}

// =========================================
// GET /
// BACKEND STATUS
// =========================================

app.get("/", (req, res) => {
    res.status(200).json({
        message: "EduGo Backend API is running"
    });
});

// =========================================
// GET /lessons
// =========================================

app.get("/lessons", async (req, res) => {
    try {
        const lessons = await lessonsCollection
            .find({}, { projection: { _id: 0 } })
            .sort({ id: 1 })
            .toArray();

        return res.status(200).json(lessons);

    } catch (error) {
        console.error(
            "Error retrieving lessons:",
            error.message
        );

        return res.status(500).json({
            message: "Failed to retrieve lessons"
        });
    }
});

// =========================================
// CHALLENGE 1: SEARCH
// GET /lessons/search?q=art
// =========================================

app.get("/lessons/search", async (req, res) => {
    try {
        const q =
            typeof req.query.q === "string"
                ? req.query.q.trim().toLowerCase()
                : "";

        const teacherId =
            typeof req.query.teacher === "string"
                ? req.query.teacher.trim()
                : "";

        if (q.length > 100 || teacherId.length > 100) {
            return res.status(400).json({
                message: "Search input is too long"
            });
        }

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
                const values = [
                    lesson.subject,
                    lesson.title,
                    lesson.location,
                    lesson.price,
                    lesson.spaces,
                    lesson.teacher?.firstName,
                    lesson.teacher?.lastName
                ];

                return values.some(value =>
                    String(value ?? "")
                        .toLowerCase()
                        .includes(q)
                );
            });
        }

        return res.status(200).json(lessons);

    } catch (error) {
        console.error(
            "Search error:",
            error.message
        );

        return res.status(500).json({
            message: "Failed to search lessons"
        });
    }
});

// =========================================
// CHALLENGE 2: TEACHERS
// GET /teachers
// =========================================

app.get("/teachers", async (req, res) => {
    try {
        const lessons = await lessonsCollection
            .find(
                { "teacher.id": { $exists: true } },
                {
                    projection: {
                        _id: 0,
                        teacher: 1
                    }
                }
            )
            .toArray();

        const uniqueTeachers = new Map();

        for (const lesson of lessons) {
            const teacher = lesson.teacher;

            if (
                teacher?.id &&
                teacher.firstName &&
                teacher.lastName
            ) {
                uniqueTeachers.set(
                    teacher.id,
                    teacher
                );
            }
        }

        const teachers = [
            ...uniqueTeachers.values()
        ];

        teachers.sort((a, b) =>
            `${a.firstName} ${a.lastName}`.localeCompare(
                `${b.firstName} ${b.lastName}`
            )
        );

        return res.status(200).json(teachers);

    } catch (error) {
        console.error(
            "Teachers error:",
            error.message
        );

        return res.status(500).json({
            message: "Failed to retrieve teachers"
        });
    }
});

// =========================================
// CHALLENGE 3: ENROLMENT
// GET /enrolment/:lessonid
// =========================================

app.get("/enrolment/:lessonid", async (req, res) => {
    try {
        const lessonId = Number(req.params.lessonid);

        if (
            !Number.isSafeInteger(lessonId) ||
            lessonId <= 0
        ) {
            return res.status(400).json({
                message: "Invalid lesson ID"
            });
        }

        const lesson = await lessonsCollection.findOne({
            id: lessonId
        });

        if (!lesson) {
            return res.status(404).json({
                message: "Lesson not found"
            });
        }

        // Count only confirmed orders.
        // Older orders without a status field
        // were already completed by the old POST.

        const counts = await ordersCollection.aggregate([
            {
                $match: {
                    lessonIds: lessonId,

                    $or: [
                        { status: "confirmed" },
                        { status: { $exists: false } }
                    ]
                }
            },
            {
                $unwind: "$lessonIds"
            },
            {
                $match: {
                    lessonIds: lessonId
                }
            },
            {
                $count: "enrolment"
            }
        ]).toArray();

        return res.status(200).json({
            lessonId,
            subject: lesson.subject,
            enrolment: counts[0]?.enrolment ?? 0
        });

    } catch (error) {
        console.error(
            "Enrolment error:",
            error.message
        );

        return res.status(500).json({
            message: "Failed to retrieve enrolment"
        });
    }
});

// =========================================
// POST /orders
//
// OLD FRONTEND:
// Saves and confirms an order immediately.
//
// NEW FRONTEND:
// checkoutMode: "put"
// Saves a pending order; PUT confirms it.
//
// Keeping both modes allows the backend
// to be deployed before the frontend.
// =========================================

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

    if (
        !/^[A-Za-z ]+$/.test(name) ||
        name.length > 100
    ) {
        return res.status(400).json({
            message: "Please enter a valid customer name"
        });
    }

    if (
        !/^[0-9]+$/.test(phone) ||
        phone.length > 20
    ) {
        return res.status(400).json({
            message: "Please enter a valid phone number"
        });
    }

    if (
        !Array.isArray(lessonIds) ||
        lessonIds.length === 0 ||
        lessonIds.length > 100 ||
        !lessonIds.every(
            id => Number.isSafeInteger(id) && id > 0
        )
    ) {
        return res.status(400).json({
            message: "Please select valid lessons"
        });
    }

    const quantities = countQuantities(lessonIds);

    // =====================================
    // NEW TWO-STEP CHECKOUT
    // POST CREATES A PENDING ORDER.
    // PUT WILL DECREASE THE SPACES.
    // =====================================

    if (body.checkoutMode === "put") {
        try {
            const { items, total } =
                await buildCart(quantities);

            const bookingToken = randomBytes(32)
                .toString("hex");

            const orderDocument = {
                name,
                phone,
                lessonIds: [...lessonIds],
                items,
                total,

                status: "pending",

                confirmationTokenHash:
                    hashToken(bookingToken),

                createdAt: new Date()
            };

            const result =
                await ordersCollection.insertOne(
                    orderDocument
                );

            return res.status(201).json({
                message: "Order created; awaiting PUT confirmation",
                orderId: result.insertedId.toString(),
                total,
                status: "pending",
                bookingToken
            });

        } catch (error) {
            console.error(
                "Pending order error:",
                error.message
            );

            if (error instanceof BookingError) {
                return res.status(error.statusCode).json({
                    message: error.message
                });
            }

            return res.status(500).json({
                message: "Unable to create order"
            });
        }
    }

    // =====================================
    // EXISTING ONE-STEP CHECKOUT
    // PRESERVED FOR OLD FRONTEND CLIENTS.
    // =====================================

    const session = client.startSession();

    let confirmation;

    try {
        await session.withTransaction(async () => {
            const {
                items,
                total,
                lessonsById
            } = await buildCart(
                quantities,
                session
            );

            for (const item of items) {
                const lesson = lessonsById.get(
                    item.lessonId
                );

                const result =
                    await lessonsCollection.updateOne(
                        {
                            _id: lesson._id,
                            spaces: {
                                $gte: item.quantity
                            }
                        },
                        {
                            $inc: {
                                spaces: -item.quantity
                            }
                        },
                        { session }
                    );

                if (result.modifiedCount !== 1) {
                    throw new BookingError(
                        `Could not reserve ${item.subject}`,
                        409
                    );
                }
            }

            const orderDocument = {
                name,
                phone,
                lessonIds: [...lessonIds],
                items,
                total,
                status: "confirmed",
                createdAt: new Date(),
                confirmedAt: new Date()
            };

            const result =
                await ordersCollection.insertOne(
                    orderDocument,
                    { session }
                );

            confirmation = {
                message: "Order saved successfully",
                orderId: result.insertedId.toString(),
                total,
                status: "confirmed"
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

// =========================================
// FRONTEND PUT REQUIREMENT
// PUT /orders/:orderId/confirm
//
// This PUT performs the actual reduction
// for orders created with checkoutMode "put".
//
// All selected lessons are updated in one
// MongoDB transaction, preventing partial
// bookings and double deductions.
// =========================================

app.put("/orders/:orderId/confirm", async (req, res) => {
    const orderId = req.params.orderId;

    const bookingToken = req.body?.bookingToken;

    if (
        !/^[a-f0-9]{24}$/i.test(orderId) ||
        typeof bookingToken !== "string" ||
        !/^[a-f0-9]{64}$/i.test(bookingToken)
    ) {
        return res.status(400).json({
            message: "Invalid order confirmation request"
        });
    }

    const session = client.startSession();

    let confirmation;

    try {
        await session.withTransaction(async () => {
            const order = await ordersCollection.findOne(
                {
                    _id: new ObjectId(orderId)
                },
                { session }
            );

            if (!order) {
                throw new BookingError(
                    "Order not found",
                    404
                );
            }

            // The customer must have the token
            // returned when their order was created.

            if (!verifyToken(
                bookingToken,
                order.confirmationTokenHash
            )) {
                throw new BookingError(
                    "Invalid booking confirmation token",
                    403
                );
            }

            // Idempotency:
            // Repeating the same PUT must not
            // subtract spaces a second time.

            if (order.status === "confirmed") {
                confirmation = {
                    message: "Booking already confirmed",
                    orderId,
                    total: order.total,
                    status: "confirmed"
                };

                return;
            }

            if (order.status !== "pending") {
                throw new BookingError(
                    "Order cannot be confirmed",
                    409
                );
            }

            if (
                !Array.isArray(order.items) ||
                order.items.length === 0
            ) {
                throw new BookingError(
                    "Order contains no lessons",
                    400
                );
            }

            // Deduct the spaces for every
            // lesson in the same transaction.

            for (const item of order.items) {
                const updateResult =
                    await lessonsCollection.updateOne(
                        {
                            id: item.lessonId,
                            spaces: {
                                $gte: item.quantity
                            }
                        },
                        {
                            $inc: {
                                spaces: -item.quantity
                            }
                        },
                        { session }
                    );

                if (updateResult.modifiedCount !== 1) {
                    throw new BookingError(
                        `Not enough spaces for ${item.subject}`,
                        409
                    );
                }
            }

            // Confirm the order only after
            // all availability updates succeed.

            const statusResult =
                await ordersCollection.updateOne(
                    {
                        _id: order._id,
                        status: "pending"
                    },
                    {
                        $set: {
                            status: "confirmed",
                            confirmedAt: new Date()
                        }
                    },
                    { session }
                );

            if (statusResult.modifiedCount !== 1) {
                throw new BookingError(
                    "Order confirmation conflict",
                    409
                );
            }

            confirmation = {
                message: "Booking confirmed successfully",
                orderId,
                total: order.total,
                status: "confirmed"
            };

        }, {
            readConcern: {
                level: "snapshot"
            },
            writeConcern: {
                w: "majority"
            }
        });

        return res.status(200).json(confirmation);

    } catch (error) {
        console.error(
            "PUT confirmation error:",
            error.message
        );

        if (error instanceof BookingError) {
            return res.status(error.statusCode).json({
                message: error.message
            });
        }

        return res.status(500).json({
            message: "Unable to confirm booking"
        });

    } finally {
        await session.endSession();
    }
});

// =========================================
// EXISTING ADMIN PUT ROUTE
// PUT /lessons/:id
//
// Used for editing lesson attributes.
// Keep ADMIN_API_KEY private.
// =========================================

app.put("/lessons/:id", async (req, res) => {
    try {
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

        if (
            !Number.isSafeInteger(id) ||
            id <= 0
        ) {
            return res.status(400).json({
                message: "Invalid lesson ID"
            });
        }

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

        for (const [field, value] of Object.entries(body)) {
            if (!allowedFields.includes(field)) {
                return res.status(400).json({
                    message: `Field not allowed: ${field}`
                });
            }

            if (
                ["subject", "location", "icon"].includes(field)
            ) {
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
                    !/^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/i
                        .test(value)
                ) {
                    return res.status(400).json({
                        message: "Invalid image filename"
                    });
                }

                updates.image = value;

            } else if (field === "price") {
                if (
                    typeof value !== "number" ||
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
                const keys = [
                    "id",
                    "firstName",
                    "lastName"
                ];

                const validTeacher =
                    value &&
                    typeof value === "object" &&
                    !Array.isArray(value) &&
                    keys.every(key =>
                        typeof value[key] === "string" &&
                        value[key].trim().length > 0 &&
                        value[key].length <= 100
                    ) &&
                    Object.keys(value).every(key =>
                        keys.includes(key)
                    );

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

        const lesson = await lessonsCollection.findOne(
            { id },
            {
                projection: {
                    _id: 0
                }
            }
        );

        return res.status(200).json({
            message: "Lesson updated successfully",
            lesson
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

// =========================================
// 404 HANDLER
// =========================================

app.use((req, res) => {
    res.status(404).json({
        message: "Route not found"
    });
});

// =========================================
// ERROR HANDLER
// =========================================

app.use((error, req, res, next) => {
    console.error(
        "Server error:",
        error.message
    );

    if (error.type === "entity.parse.failed") {
        return res.status(400).json({
            message: "Invalid JSON request"
        });
    }

    return res.status(500).json({
        message: "Internal server error"
    });
});

// =========================================
// CONNECT MONGODB AND START SERVER
// =========================================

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
