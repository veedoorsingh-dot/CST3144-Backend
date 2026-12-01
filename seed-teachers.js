// Run once to add sample teacher details to existing lessons.
// Does not overwrite prices, images, locations, spaces or orders.
require("dotenv").config();
const { MongoClient } = require("mongodb");

const assignments = [
    [1001, "T01", "Maya", "Patel"],
    [1002, "T02", "Raj", "Sharma"],
    [1003, "T03", "Emma", "Chen"],
    [1004, "T04", "Sarah", "Williams"],
    [1005, "T05", "Daniel", "Louis"],
    [1006, "T02", "Raj", "Sharma"],
    [1007, "T04", "Sarah", "Williams"],
    [1008, "T01", "Maya", "Patel"],
    [1009, "T03", "Emma", "Chen"],
    [1010, "T01", "Maya", "Patel"]
];

async function main() {
    if (!process.env.MONGODB_URI) {
        throw new Error("MONGODB_URI is not defined in .env");
    }

    const client = new MongoClient(process.env.MONGODB_URI);
    try {
        await client.connect();
        const lessons = client
            .db(process.env.DB_NAME || "CST3144")
            .collection("lessons");

        for (const [lessonId, id, firstName, lastName] of assignments) {
            const result = await lessons.updateOne(
                { id: lessonId },
                { $set: { teacher: { id, firstName, lastName } } }
            );
            console.log(`Lesson ${lessonId}: ${result.matchedCount ? "teacher saved" : "NOT FOUND"}`);
        }
        console.log("Teacher assignments finished.");
    } finally {
        await client.close();
    }
}

main().catch(error => {
    console.error("Teacher setup failed:", error.message);
    process.exitCode = 1;
});
