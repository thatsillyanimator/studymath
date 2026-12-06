
"use strict";

const sqlite3 = require("sqlite3").verbose();
const path = require("path");

const databasePath = path.join(__dirname, "durr.sqlite");
const db = new sqlite3.Database(databasePath);

db.ready = new Promise((resolve, reject) => {
    db.serialize(() => {
        db.run(`
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                author TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                reply_to_id INTEGER
            )
        `, (messageError) => {
            if (messageError) {
                reject(messageError);
                return;
            }

            db.all("PRAGMA table_info(messages)", [], (pragmaError, columns) => {
                if (pragmaError) {
                    reject(pragmaError);
                    return;
                }

                const hasReplyColumn = columns.some(
                    column => column.name === "reply_to_id"
                );

                function createUsersTable() {
                    db.run(`
                        CREATE TABLE IF NOT EXISTS users (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            username TEXT NOT NULL COLLATE NOCASE UNIQUE,
                            password_hash TEXT NOT NULL,
                            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                        )
                    `, (userError) => {
                        if (userError) {
                            reject(userError);
                            return;
                        }

                        migrateUserAvatar();
                    });
                }

                function migrateUserAvatar() {
                    db.all("PRAGMA table_info(users)", [], (error, userColumns) => {
                        if (error) {
                            reject(error);
                            return;
                        }

                        const hasAvatarColumn = userColumns.some(
                            column => column.name === "avatar_data"
                        );

                        if (hasAvatarColumn) {
                            console.log("Durr database initialized.");
                            resolve();
                            return;
                        }

                        db.run(
                            "ALTER TABLE users ADD COLUMN avatar_data BLOB",
                            (migrationError) => {
                                if (migrationError) {
                                    reject(migrationError);
                                    return;
                                }

                                console.log("Added profile picture support.");
                                console.log("Durr database initialized.");
                                resolve();
                            }
                        );
                    });
                }

                if (hasReplyColumn) {
                    createUsersTable();
                    return;
                }

                db.run(
                    "ALTER TABLE messages ADD COLUMN reply_to_id INTEGER",
                    (migrationError) => {
                        if (migrationError) {
                            reject(migrationError);
                            return;
                        }

                        console.log("Added message reply support.");
                        createUsersTable();
                    }
                );
            });
        });
    });
});

module.exports = db;
